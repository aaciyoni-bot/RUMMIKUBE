"use strict";

const VOTE_MS = 15_000;
// Results from before the feature went live keep their existing cash-out flow.
const START_AT = Date.parse("2026-12-03T21:10:00Z");
const seatsAt = (table) => Object.keys(table.bank || {}).sort();
const voteRound = (table) => table?.lastResults?.endedAt;

function isVoteResult(table) {
  return table?.type === "rami" && !table.tournamentId && table.phase === "showdown" &&
    Number.isSafeInteger(voteRound(table)) && voteRound(table) >= START_AT &&
    seatsAt(table).some(uid => !table.players?.[uid]?.isBot);
}

function makeBotTimes(count, now, deadline, random) {
  // Each bot gets its own interval, so equal random samples still produce separate votes.
  const interval = Math.min(11_000, deadline - now) / (count + 1);
  return Array.from({length: count}, (_, index) => now + interval * (index + 0.25 + random() * 0.65));
}

function createRamiRematch({db, ramiDeal, dealSplit, round2, HttpsError, now = Date.now, random = Math.random}) {
  const fail = (code, message) => { throw new HttpsError(code, message); };

  async function finish(tx, ref, table, ballot, start) {
    const players = table.players || {};
    const bank = table.bank || {};
    const humans = ballot.humans.filter(uid => Object.hasOwn(bank, uid));
    const members = new Map(await Promise.all(humans.map(async uid => {
      const member = db.doc(`memberships/${uid}_${table.clubId}`);
      const snapshot = await tx.get(member);
      return [uid, {ref: member, data: snapshot.exists ? snapshot.data() : null}];
    })));
    const buyIn = round2(Number(table.minBuyIn) || 0);
    const nextBank = {...bank};
    const walletDebits = new Map();
    if (start) {
      for (const uid of ballot.seats) {
        const stack = round2(Number(bank[uid]) || 0);
        if (!ballot.humans.includes(uid)) {
          if (stack < buyIn) nextBank[uid] = round2(Math.max(buyIn * 25, 2500));
          continue;
        }
        const member = members.get(uid)?.data;
        const wallet = Number(member?.balance) || 0;
        const need = round2(Math.max(0, buyIn - stack));
        if (!member || member.status === "banned" || member.mergedInto || (need > wallet && stack <= 0)) {
          start = false;
          break;
        }
        if (need > 0 && wallet >= need) {
          walletDebits.set(uid, need);
          nextBank[uid] = buyIn;
        }
      }
    }
    if (start) {
      for (const [uid, amount] of walletDebits) {
        const member = members.get(uid);
        tx.update(member.ref, {balance:round2(Number(member.data.balance) - amount)});
      }
      const lineup = Object.fromEntries(ballot.seats.map(uid => [uid, {...players[uid], isBot:!ballot.humans.includes(uid)}]));
      const next = ramiDeal(lineup, nextBank, table.timeBank, table.timeBankUses);
      tx.update(ref, {...dealSplit(tx, ref.id, next, table.srvAuth), bank:nextBank, ramiRematch:null, settlePending:null});
      return {state:"started"};
    }
    for (const [uid, member] of members) {
      const stack = round2(Number(bank[uid]) || 0);
      if (!(stack > 0)) continue;
      if (!member.data) fail("failed-precondition", "לא ניתן להחזיר את הצ׳יפים לאחד השחקנים");
      tx.update(member.ref, {balance:round2((Number(member.data.balance) || 0) + stack)});
    }
    tx.update(ref, {phase:"closed", bank:{}, ramiRematch:null, closedAt:now(),
      players:Object.fromEntries(Object.entries(players).map(([uid, player]) => [uid, {...player, stack:0}]))});
    return {state:"closed"};
  }

  async function transition(tx, ref, table, {uid, decision, round}) {
    if (!isVoteResult(table) || voteRound(table) !== round) return {state:"inactive"};
    const at = now();
    const deadline = round + VOTE_MS;
    const ballotRef = db.doc(`tables/${ref.id}/server/rematch`);
    const snapshot = await tx.get(ballotRef);
    const saved = snapshot.exists && snapshot.data().round === round ? snapshot.data() : null;
    const seats = seatsAt(table);
    const humans = saved?.humans || (await Promise.all(seats.map(async seat => {
      const profile = await tx.get(db.doc(`users/${seat}`));
      return profile.exists && profile.data().isBot === true ? null : seat;
    }))).filter(Boolean);
    if (uid && (!Object.hasOwn(table.bank || {}, uid) || !humans.includes(uid))) fail("permission-denied", "רק שחקן שיושב בשולחן יכול להצביע");
    if (!humans.length) return {state:"inactive"};
    const ballot = saved || {round, seats, humans, approvals:[], botTimes:[]};
    const rosterChanged = seats.length !== ballot.seats.length || seats.some((seat, i) => seat !== ballot.seats[i] || !table.players?.[seat]);
    if (rosterChanged || decision === "no" || seats.length < 2) return finish(tx, ref, table, ballot, false);

    let changed = !saved;
    if (decision === "yes" && at < deadline && !ballot.approvals.includes(uid)) {
      if (!ballot.approvals.length) ballot.botTimes = makeBotTimes(seats.length - humans.length, at, deadline, random);
      ballot.approvals = [...ballot.approvals, uid];
      changed = true;
    }
    const unanimous = humans.every(human => ballot.approvals.includes(human));
    if (unanimous && ballot.botTimes.every(time => time <= at)) return finish(tx, ref, table, ballot, true);
    if (at >= deadline) return finish(tx, ref, table, ballot, false);

    if (changed) tx.set(ballotRef, ballot);
    const approved = ballot.approvals.length + ballot.botTimes.filter(time => time <= at).length;
    const nextUpdateAt = ballot.botTimes.find(time => time > at) || deadline;
    if (table.ramiRematch?.round !== round || table.ramiRematch.approved !== approved || table.ramiRematch.nextUpdateAt !== nextUpdateAt) {
      // This projection drives the display. The server-only ballot records each decision.
      tx.update(ref, {ramiRematch:{round, approved, nextUpdateAt, seats:seats.length}});
    }
    return {state:"voting", serverNow:at, deadline, voted:ballot.approvals.includes(uid)};
  }

  async function vote(request) {
    const uid = request.auth?.uid;
    if (!uid) fail("unauthenticated", "צריך להתחבר");
    const {tableId, decision, round} = request.data || {};
    if (typeof tableId !== "string" || !tableId || tableId.includes("/") || !Number.isSafeInteger(round) ||
      !["yes", "no", "sync"].includes(decision)) fail("invalid-argument", "הצבעת המשך לא תקינה");
    const ref = db.doc(`tables/${tableId}`);
    return db.runTransaction(async tx => {
      const snapshot = await tx.get(ref);
      return snapshot.exists ? transition(tx, ref, snapshot.data(), {uid, decision, round}) : {state:"inactive"};
    });
  }

  async function advance(ref, expected) {
    const result = await db.runTransaction(async tx => {
      const snapshot = await tx.get(ref);
      return snapshot.exists ? transition(tx, ref, snapshot.data(), {decision:"sync", round:voteRound(expected)}) : null;
    });
    return result?.state === "closed" || result?.state === "started" ? "rematch-" + result.state : undefined;
  }

  return {transition, vote, advance};
}

module.exports = {VOTE_MS, isVoteResult, createRamiRematch};
