'use strict';

const cents = n => Math.max(0, Math.round((Number(n) || 0) * 100));
const journal = db => db.collection('admin/entryRake/hands');

function percent(value, fallback) {
  const rate = Number(value ?? fallback);
  return Math.max(0, Math.min(100, Number.isFinite(rate) ? rate : fallback));
}

function checkSettlement(fees, results, agentCuts) {
  const units = n => {
    const amount = Math.round(n * 100);
    if (!Number.isSafeInteger(amount) || amount / 100 !== n) throw Error('Invalid chip amount');
    return amount;
  };
  const sum = values => Object.values(values).reduce((total, n) => total + units(n), 0);
  if (sum(results) + units(fees.total) !== 0 || sum(fees.perSeat) !== units(fees.total) ||
      units(fees.human) + units(fees.bots) !== units(fees.total) || sum(agentCuts) > units(fees.human))
    throw Error('Unbalanced Rami settlement');
}

function calculate(table, club, seats, funded) {
  const rate = percent(table.rakePct ?? club.rakePct, 10);
  const base = cents(table.minBuyIn);
  const multiplier = require('./ramiFresh').units(table.freshMult);
  const entry = base * multiplier;
  const perSeat = {};
  let human = 0, bots = 0;
  for (const [uid, seat] of Object.entries(seats)) {
    const fee = Math.round(Math.min(entry, cents(funded[uid])) * rate / 100);
    perSeat[uid] = fee / 100;
    if (seat.isBot) bots += fee;
    else human += fee;
  }
  return {perSeat, human:human / 100, bots:bots / 100, total:(human + bots) / 100};
}

function record(db, tx, tableId, clubId, seats, fees, results, winnerName, winHand, agentCuts, table = {}, seatResults) {
  if (seatResults) checkSettlement(fees, seatResults, agentCuts);
  const at = Date.now();
  const entries = {};
  for (const [uid, result] of Object.entries(results)) {
    if (!seats[uid].isBot) entries[uid] = fees.perSeat[uid] || 0;
    tx.set(db.collection('gameLog').doc(), {uid, username:seats[uid].username || '', clubId, tableId, game:'rami',
      profit:result, entryJournal:true, at, winnerName, winHand});
  }
  if (Object.keys(entries).length) tx.set(journal(db).doc(), {at, tableId, clubId, entries,
    base: Number(table.minBuyIn) || 0, units: require('./ramiFresh').units(table.freshMult),
    freshRequestIds:table.freshRequestIds || [], total:fees.total, human:fees.human, bots:fees.bots,
    perSeat:fees.perSeat, results:seatResults || results});
  if (fees.human > 0) tx.set(db.collection('agentLog').doc(), {at, clubId, agentUid:'club', kind:'club', amount:fees.human});
  for (const [agentUid,amount] of Object.entries(agentCuts)) tx.set(db.collection('agentLog').doc(), {at, clubId, agentUid, amount});
}

function reportHandler(db, HttpsError, isOwner) {
  return async request => {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated','צריך להתחבר');
    if (!isOwner(request.auth)) throw new HttpsError('permission-denied','אין הרשאה');
    const start = request.data?.start, end = Date.now();
    if (!Number.isSafeInteger(start) || start > end || end-start > 9*86400000)
      throw new HttpsError('invalid-argument','מחזור לא תקין');
    const during = q => q.where('at','>=',start).where('at','<=',end);
    const [hands,history,adjustments] = await Promise.all([
      during(journal(db)).get(), during(db.collection('gameLog')).select('uid','clubId','game','rake','entryJournal').get(),
      db.collection('admin/rake-adjustments/receipts').select('uid','clubId').get()
    ]);
    // A corrected row and its immutable adjustment receipt were committed atomically.
    const stamp = time => time.seconds + '.' + time.nanoseconds;
    const adjusted = new Set(adjustments.docs.filter(d=>d.get('clubId')==='main').map(d=>d.get('uid')+'@'+stamp(d.createTime)));
    const totals = new Map(), incomplete = new Set();
    const add = (uid,n) => totals.set(uid,(totals.get(uid)||0)+cents(n));
    for (const doc of hands.docs) {
      if (doc.get('clubId')==='main') for (const [uid,fee] of Object.entries(doc.get('entries'))) add(uid,fee);
    }
    for (const doc of history.docs) {
      const r = doc.data();
      if (r.clubId !== 'main' || r.game !== 'rami' || r.entryJournal || !r.uid || r.uid.startsWith('bot_')) continue;
      if (adjusted.has(r.uid+'@'+stamp(doc.updateTime))) add(r.uid,r.rake);
      else incomplete.add(r.uid); // Old winner rows may contain the entire table fee.
    }
    return {byUid:Object.fromEntries([...totals].map(([uid,n])=>[uid,n/100])), incomplete:[...incomplete]};
  };
}
module.exports = {percent, calculate, record, reportHandler};

// Surrender distributes only the departing seat's loss. Remaining entries are
// charged when their hand ends. The final survivor is settled at the same time.
async function surrender({db, tx, tRef, t, uid, club, memRef, mem, newP, bank, freshCap, split, increment}) {
  const clubId = t.clubId, stake = cents(t.minBuyIn), stack = cents(t.bank[uid]);
  const lost = Math.min(stack, Math.round(stake * Math.max(1,Math.min(freshCap,Number(t.freshMult)||1))));
  const remaining = Object.keys(newP), last = remaining.length === 1;
  if (!remaining.length) throw Error('Cannot settle a surrender without a remaining seat');
  const billed = last ? t.players : {[uid]:t.players[uid]};
  const fees = calculate(t,club,billed,t.bank);
  const isBot = Object.fromEntries(remaining.map(u=>[u,!!newP[u].isBot]));
  const distributed = split(lost / 100 - fees.total,remaining,isBot);
  const agentCuts = {}, results = {[uid]:-lost / 100};
  const winnerUid = last ? remaining[0] : null;
  const memberRefs = {}, deltas = {};
  for (const u of remaining) {
    if (!newP[u].isBot) memberRefs[u] = db.doc('memberships/'+u+'_'+clubId);
    deltas[u] = distributed.per[u];
  }
  const members = Object.fromEntries(await Promise.all(Object.entries(memberRefs).map(async ([u,ref])=>[u,(await tx.get(ref)).data()])));
  members[uid] = mem;
  for (const [u,fee] of Object.entries(fees.perSeat)) {
    const m = members[u];
    if (!m?.agentUid || m.agentUid === u || !m.agentPct || !fee) continue;
    const ref = db.doc('memberships/'+m.agentUid+'_'+clubId);
    if (!(await tx.get(ref)).exists) continue;
    const cut = Math.round(cents(fee)*Math.min(100,Math.max(0,Number(m.agentPct)||0))/100);
    if (cut) agentCuts[m.agentUid] = ((cents(agentCuts[m.agentUid]) + cut) / 100);
  }
  const ownerRef = club.ownerUid ? db.doc('memberships/'+club.ownerUid+'_'+clubId) : null;
  const ownerExists = ownerRef && (await tx.get(ownerRef)).exists;
  tx.update(memRef,{balance:increment((stack-lost)/100),'stats.gamesPlayed':increment(1),'stats.totalProfit':increment(-lost/100),'stats.streak':0});
  for (const u of remaining) {
    bank[u] = (cents(bank[u]) + Math.round(deltas[u]*100))/100;
    newP[u].stack = bank[u];
    if (members[u]) {
      const stats = {'stats.totalProfit':increment(deltas[u])};
      if (last) Object.assign(stats,{'stats.gamesPlayed':increment(1),'stats.gamesWon':increment(1)});
      tx.update(memberRefs[u],stats);
    }
    // A partial distribution is a credit, not an additional game played.
    if (last) results[u] = deltas[u];
    else if (members[u] && deltas[u]) tx.set(db.collection('gameLog').doc(),{uid:u,username:newP[u].username||'',clubId,tableId:tRef.id,game:'rami-share',profit:deltas[u],at:Date.now()});
  }
  const botNet = Math.round((distributed.botDelta + fees.bots)*100)/100;
  const cuts = Object.values(agentCuts).reduce((sum,n)=>sum+cents(n),0)/100;
  if (ownerExists) tx.update(ownerRef,{balance:increment(botNet+fees.human-cuts),clubProfits:increment(fees.human),botVsHumanNet:increment(botNet)});
  for (const [u,cut] of Object.entries(agentCuts)) tx.update(db.doc('memberships/'+u+'_'+clubId),{balance:increment(cut),agentProfits:increment(cut)});
  const upd = {bank,players:newP};
  if (last) Object.assign(upd,{phase:'showdown',currentTurn:null,turnPhase:null,winner:winnerUid,
    lastResults:{winnerName:newP[winnerUid].username||'',totalPot:lost/100,winnerProfit:deltas[winnerUid],rake:fees.total,
      details:{[uid]:{username:mem.username||'',pay:lost/100}},endedAt:Date.now()}});
  else if (t.currentTurn===uid) Object.assign(upd,{currentTurn:[...remaining].sort()[0],turnPhase:'draw',drawnThisTurn:false,turnStartedAt:Date.now()});
  tx.update(tRef,upd);
  record(db,tx,tRef.id,clubId,t.players,fees,results,last?newP[winnerUid].username||'':'',[],agentCuts,t,{...deltas,[uid]:-lost/100});
  return {surrender:true,entryJournal:true,clubId,myStack:lost/100};
}
module.exports.surrender = surrender;

function recordOpen(db, tx, tableId, clubId, players, changes, winnerUid, rake, agentCuts, shares = []) {
  const sum = Object.values(changes).reduce((n,v)=>n + Math.round(v * 100),0);
  if (!Number.isSafeInteger(sum) || sum + Math.round(rake * 100) !== 0) throw Error('Unbalanced open table settlement');
  const at = Date.now();
  for (const [uid,profit] of Object.entries(changes)) {
    const partial = shares.includes(uid);
    if (players[uid].isBot && (uid === winnerUid || partial)) continue;
    if (partial) {
      if (!profit) continue;
      tx.update(db.doc('memberships/'+uid+'_'+clubId), {
        'stats.totalProfit':require('firebase-admin/firestore').FieldValue.increment(profit)
      });
    }
    tx.set(db.collection('gameLog').doc(), {uid, username:players[uid].username || '', tableId, clubId, at,
      game:partial ? 'rami-share' : 'rummikub', baseGame:'rummikub', profit, rake:uid === winnerUid ? rake : 0});
  }
  if (rake > 0) tx.set(db.collection('agentLog').doc(), {at, clubId, agentUid:'club', kind:'club', amount:rake});
  for (const [agentUid,amount] of Object.entries(agentCuts)) tx.set(db.collection('agentLog').doc(), {at,clubId,agentUid,amount});
}
module.exports.recordOpen = recordOpen;
