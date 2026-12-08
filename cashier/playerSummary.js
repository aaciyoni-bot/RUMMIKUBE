'use strict';

const {officeRows,scopeReport}=require('./officeReport');
const {resetCycleWallets}=require('./cycleWallets');
const day = 86400000;
const israel = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Jerusalem', year:'numeric', month:'2-digit', day:'2-digit'});
function localDate(at) {
  const parts = Object.fromEntries(israel.formatToParts(at).map(({type,value})=>[type,value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
function midnight(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error('invalid date');
  const utc = Date.parse(date+'T00:00:00Z');
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0,10)!==date) throw Error('invalid date');
  // Israel midnight is two or three hours ahead of UTC, including on changeover dates.
  for (const hours of [3,2]) {
    const t = utc-hours*3600000;
    if (localDate(t)===date && localDate(t-1)!==date) return t;
  }
  throw Error('invalid date');
}
function bounds(input, now, cycleStart=0) {
  if (!input.from && !input.to) return {start:cycleStart, end:now+1};
  const start = midnight(input.from), last = midnight(input.to);
  if (last<start || start>now || last-start>366*day) throw Error('invalid range');
  const next = new Date(Date.parse(input.to+'T00:00:00Z')+day).toISOString().slice(0,10);
  return {start,end:Math.min(now+1,midnight(next))};
}
function cents(value) {
  if (typeof value!=='number' || !Number.isSafeInteger(Math.round(value*100))) throw Error('Invalid journal amount');
  return Math.round(value*100);
}
function buildSummary(members, logs, hands, corrections) {
  const rows = new Map(), agents = new Map(), incomplete = new Set();
  for (const m of members) {
    if (!m.uid || m.isBot || m.uid==='bot_bank' || m.uid.startsWith('bot_')) continue;
    if (m.role==='agent') agents.set(m.uid,m.username || m.playerId || m.uid);
    rows.set(m.uid,{uid:m.uid,name:m.username || m.playerId || m.uid,agent:m.agentUid || (m.role==='agent'?m.uid:''),wins:0,losses:0,won:0,lost:0,net:0,rake:0,active:false});
  }
  for (const {uid,game,profit,rake,entryJournal,stamp} of logs) {
    const r = rows.get(uid);
    if (!r || !['rami','rummikub','rami-share'].includes(game)) continue;
    const n = cents(profit);
    r.active=true;
    if (n>0) r.won+=n;
    if (n<0) r.lost-=n;
    r.net+=n;
    if (game==='rami-share') continue;
    if (n>0) r.wins++;
    if (n<0) r.losses++;
    if (!entryJournal) {
      if (game==='rami' && corrections.has(uid+'@'+stamp)) r.rake+=cents(rake);
      else incomplete.add(uid);
    }
  }
  for (const entries of hands) for (const [uid,fee] of Object.entries(entries)) {
    const r=rows.get(uid);
    if (r) {r.rake+=cents(fee);r.active=true;}
  }
  const active=[...rows.values()].filter(r=>r.active);
  return {rows:active.map(({active,...r})=>({...r,rake:incomplete.has(r.uid)?null:r.rake})),
    agents:[...new Set(active.map(r=>r.agent).filter(Boolean))].map(uid=>({uid,name:agents.get(uid)||rows.get(uid)?.name||uid}))};
}
function createSummary(db,HttpsError,isOwner,serverTimestamp) {
  return async request=>{
    const auth=request.auth;
    const input=request.data||{}, office=input.op==='report';
    const owner=!!(auth?.uid && auth.token?.email_verified===true && isOwner(String(auth.token.email||'').trim().toLowerCase()));
    if (!owner && !(office && auth?.uid)) throw new HttpsError('permission-denied','אין הרשאה לדוח');
    const stamp=t=>t.seconds+'.'+t.nanoseconds;
    const stateRef=db.doc('admin/manualSettlement');
    const archive=stateRef.collection('cycles');
    if (input.op==='closePlayerCycle') throw new HttpsError('failed-precondition','יש לרענן את האתר ולאשר את איפוס היתרות במסך הסיכום.');
    const closing=input.op==='closePlayerCycleWithReset';
    if (closing && (!Number.isSafeInteger(input.number) || input.number<1 || input.from || input.to || input.cycle))
      throw new HttpsError('invalid-argument','אפשר לסגור רק את המחזור הנוכחי');
    return db.runTransaction(async tx=>{
      const member=office&&!owner?(await tx.get(db.doc('memberships/'+auth.uid+'_main'))).data():null;
      if (office&&!owner && (!member||member.clubId!=='main'||member.status!=='approved'||member.mergedInto||member.isBot))
        throw new HttpsError('permission-denied','הדוח זמין לחברים מאושרים');
      const state=await tx.get(stateRef);
      const number=state.get('number') || 1;
      const periods=(await tx.get(archive.orderBy('number','desc').select('number','start','end'))).docs.map(d=>d.data());
      if (input.cycle!=null && input.cycle!=='') {
        if (!Number.isSafeInteger(Number(input.cycle)) || !periods.some(p=>p.number===Number(input.cycle)))
          throw new HttpsError('not-found','המחזור לא נמצא');
        const ref=archive.doc(String(input.cycle));
        const [meta,items]=await Promise.all([tx.get(ref),tx.get(ref.collection(office?'accounts':'players'))]);
        if (office) {
          let accounts=items.docs.map(d=>d.data());
          if (!meta.get('hasAccounts')) {
            const old=await tx.get(ref.collection('players'));
            accounts=old.docs.map(d=>{const r=d.data();return {uid:r.uid,id:r.uid,name:r.name,agent:r.agent,role:'player',result:r.net/100,cash:r.net/100,rake:r.rake===null?null:r.rake/100};});
          }
          return {number:meta.get('number'),start:meta.get('start'),end:meta.get('end'),periods,...scopeReport(accounts,owner,member,auth.uid)};
        }
        return {...meta.data(),rows:items.docs.map(d=>d.data()),periods};
      }
      if (closing && input.number!==number) {
        if (periods.some(p=>p.number===input.number)) return {alreadyClosed:true,number:input.number};
        throw new HttpsError('failed-precondition','המחזור השתנה. יש לרענן');
      }
      const asOf=Math.floor(state.readTime.toMillis());
      const cutoff=state.get('cutoff');
      let start=cutoff?Math.floor(cutoff.toMillis()):0;
      const club=(!cutoff || closing) ? await tx.get(db.doc('clubs/main')) : null;
      if (!cutoff) {
        for (const past of Object.values(club.get('closedWeeks')||{}))
          if (Number.isSafeInteger(past?.at) && past.at<=asOf) start=Math.max(start,past.at);
      }
      const custom=!!(input.from||input.to);
      let range;
      try {range=bounds(input,asOf,start);} catch {throw new HttpsError('invalid-argument','יש לבחור טווח תקין של עד שנה');}
      // For manual cycles use the record's Firestore commit time. A hand whose
      // transaction finishes after the close belongs in the next cycle, even if
      // the game generated its timestamp before the owner pressed close.
      const during=q=>custom?q.where('at','>=',range.start).where('at','<',range.end):q.where('clubId','==','main');
      const [roster,logs,hands,adjust]=await Promise.all([
        tx.get(db.collection('memberships').where('clubId','==','main').select('uid','username','role','isBot','playerId','agentUid','balance','bonusOpen','bonusTotal','mergedInto')),
        tx.get(during(db.collection('gameLog')).select('uid','game','profit','rake','entryJournal','clubId','at')),
        tx.get(during(db.collection('admin/entryRake/hands')).select('entries','clubId','at')),
        tx.get(db.collection('admin/rake-adjustments/receipts').select('uid','clubId'))
      ]);
      const main=s=>s.docs.filter(d=>d.get('clubId')==='main');
      const included=d=>custom || (cutoff ? afterCutoff(d.createTime,cutoff) : d.get('at')>=start);
      const games=main(logs).filter(included);
      const receipts=main(hands).filter(included);
      const corrections=new Set(main(adjust).map(d=>d.get('uid')+'@'+stamp(d.createTime)));
      const members=roster.docs.map(d=>({...d.data(),uid:d.get('uid')||d.id.replace(/_main$/,'')}));
      const summary=buildSummary(members,games.map(d=>({...d.data(),stamp:stamp(d.updateTime)})),receipts.map(d=>d.get('entries')),corrections);
      let accounts,tables;
      if (office||closing) {
        const [agentLog,tableDocs]=await Promise.all([
          tx.get(during(db.collection('agentLog')).select('at','clubId','agentUid','amount')),
          tx.get(db.collection('tables').where('clubId','==','main').select(...(closing?['bank','tournamentId','players','phase','settlePending']:['bank','tournamentId'])))]);
        tables=tableDocs;
        accounts=officeRows(members,summary,games.map(d=>d.data()),main(agentLog).filter(included).map(d=>d.data()),tables.docs.map(d=>d.data()));
      }
      if (!range.start) {
        const players=new Set(summary.rows.map(r=>r.uid));
        range.start=games.filter(d=>players.has(d.get('uid')) && ['rami','rummikub','rami-share'].includes(d.get('game')))
          .reduce((first,d)=>Math.min(first,d.get('at')||asOf),asOf);
      }
      if (office) return {...range,asOf,number,periods,...scopeReport(accounts,owner,member,auth.uid)};
      if (!closing) return {...range,asOf,number,periods,...summary};
      const tournaments=await tx.get(db.collection('tournaments').where('clubId','==','main').select('status','players','prizePool','feeTotal'));
      const ref=archive.doc(String(number));
      const reset=resetCycleWallets(tx,db,HttpsError,ref,club.get('ownerUid'),roster,tables,tournaments,
        {cycle:number,clubId:'main',at:asOf,by:auth.uid});
      tx.create(ref,{...range,asOf,number,agents:summary.agents,hasAccounts:true,closedBy:auth.uid,reset});
      for (const row of summary.rows) tx.create(ref.collection('players').doc(row.uid),row);
      for (const row of accounts) tx.create(ref.collection('accounts').doc(row.uid),row);
      tx.set(stateRef,{number:number+1,cutoff:serverTimestamp()});
      return {closed:true,number};
    },closing ? {readOnly:false} : {readOnly:true});
  };
}
function afterCutoff(time,cutoff) {
  return time.seconds>cutoff.seconds || (time.seconds===cutoff.seconds && time.nanoseconds>cutoff.nanoseconds);
}
module.exports={buildSummary,bounds,createSummary,afterCutoff};
