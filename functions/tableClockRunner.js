"use strict";

const TableClock = require("./tableClock");
const {isVoteResult, VOTE_MS} = require("./tableClockRematch");
const {canAutoFill, trainingRestartDue} = require("./tableClockAutoBots");
const RUMMY_ENGINE = require("./rummyEngine");
const RAMI_ENGINE = require("./ramiEngine");
const {setTimeout: waitForSweep} = require("node:timers/promises");

function createTableClock({db, readHands, hydratePlayers, writeHand, validateGroup, groupPointsSrv,
  RUMMY_FIRST_MELD_MIN, settleRummyTx, settleRamiTx, logRamiSettle, histPush, advanceRematch, autoFill, botStepTx}) {
  async function advanceClockTable(ref, expected) {
    if (expected.type === "rami" && expected.freshReq?.id && Date.now() >= expected.freshReq.at + 40000) {
      return db.runTransaction(async tx => {
        const t = (await tx.get(ref)).data();
        if (!t || t.freshReq?.id !== expected.freshReq.id) return null;
        const log = db.doc("admin/ramiFresh/tables/"+ref.id+"/requests/"+t.freshReq.id);
        const pending = (await tx.get(log)).data();
        if (pending?.status === "pending") tx.update(log,{status:"expired",endedAt:Date.now()});
        tx.update(ref,{freshReq:null});
        return "fresh-expired";
      });
    }
    if (botStepTx && expected.type === "rami" && expected.players?.[expected.currentTurn]?.isBot && !expected.settlePending) {
      await botStepTx(ref.id,{turn:expected.currentTurn,stamp:expected.turnStartedAt,phase:expected.turnPhase});
      return;
    }
    const result = await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const table = snap.data();
      const uid = table.currentTurn;
      const now = Date.now();
      if (uid !== expected.currentTurn || table.turnStartedAt !== expected.turnStartedAt) return null;
      const due = TableClock.deadline(table, now);
      if (due === null || now < due) return null;

      const players = table.srvAuth ? hydratePlayers(table.players, await readHands(tx, ref.id, table.players)) : table.players;
      const current = players[uid];
      const rawCards = current.cards || [];
      const deck = table.deck || [];
      const groups = table.board || [];
      const boardTiles = table.type === "rummikub" ? RUMMY_ENGINE.boardTiles(groups) : (table.discard || []);
      const tiles = [...deck, ...boardTiles, ...Object.values(players).flatMap(p => (p.cards || []).filter(Boolean))];
      if (!TableClock.inventoryIsPlayable(table, players, tiles)) return {kind:"invalid-inventory"};
      const stamp = Math.max(now, Number(table.turnStartedAt) + 1);
      const nextSeats = Object.keys(players).sort();
      const nextUid = nextSeats[(nextSeats.indexOf(uid) + 1) % nextSeats.length];
      const putHand = (cards) => table.srvAuth ? writeHand(tx, ref.id, uid, cards, current.isBot) : {[ `players.${uid}.cards` ]:cards};

      if (table.type === "rummikub") {
        const move = TableClock.planOpenTurn(table, rawCards, {validateGroup, groupPoints:groupPointsSrv, firstMeldMin:RUMMY_FIRST_MELD_MIN});
        if (!move) return {kind:"invalid-turn"};
        if (current.isBot && ["move","won"].includes(move.kind)) {
          const dueAt = require("./botPace").due(table,"move");
          if (Date.now() < dueAt) return {dueAt};
        }
        if (move.kind === "won") {
          const finalPlayers = {...players, [uid]:{...current, cards:[]}};
          const out = await settleRummyTx(tx, ref, {...table, board:move.board, players:finalPlayers}, uid);
          return {kind:"open-won", uid, out};
        }
        const passes = move.kind === "pass" ? move.emptyPasses : null;
        const update = {
          board:move.board, ...putHand(move.rack), turnStartedAt:stamp,
          [`players.${uid}.missed`]:move.kind === "move" || current.isBot ? 0 : (Number(current.missed) || 0) + 1,
          clockEmptyPasses:passes, currentTurn:nextUid, turnSnapBoard:move.board,
          turnSnapRack:table.srvAuth ? [] : (players[nextUid].cards || []),
        };
        if (move.deck) update.deck = move.deck;
        if (move.kind === "move") update[`players.${uid}.hasDropped`] = true;
        if (move.kind === "draw") Object.assign(update, {phase:"showdown", winner:null, currentTurn:null, lastResults:{draw:true,potDraw:true,endedAt:now}});
        tx.update(ref, update);
        return {kind:move.kind === "draw" ? "open-draw" : "open-turn"};
      }

      if (table.settlePending && table.settlePending !== uid) return {kind:"invalid-turn"};
      if (table.settlePending === uid) {
        if (rawCards.filter(Boolean).length !== 14 || !RAMI_ENGINE.canGoOut(rawCards, "")) return {kind:"invalid-turn"};
        const out = await settleRamiTx(tx, ref, {...table, players}, uid);
        return {kind:"closed-won", uid, out};
      }
      // Identify the physical deck so a previous round's shuffle count cannot end this hand.
      const deckKey = TableClock.fingerprint(tiles);
      const reshuffles = table.clockClosedStock?.deckKey === deckKey ? Number(table.clockClosedStock.reshuffles) || 0 : 0;
      const fullInfo = require("./ramiFullInfo").isClubGame(table) &&
        await require("./clubTerms").allHumansAccepted(db, tx, players);
      const difficulty = fullInfo && require("./ramiDifficulty");
      const selected = fullInfo && await difficulty.pick(db, tx, ref.id, deckKey, require("./ramiFullInfo").matchup(table));
      const {state, plays} = TableClock.planClosedTurn({...table, players}, rawCards, reshuffles, selected);
      const recordDecision = () => {
        if (!selected) return;
        difficulty.remember(db, tx, ref.id, selected);
        require("./ramiFullInfo").recordDecision(db, tx, ref.id, {...table, players}, plays, state, selected.level);
      };
      if (state.winner) {
        const out = await settleRamiTx(tx, ref, {...table, ...state, players:{...players, [uid]:state.players[uid]}}, uid, selected);
        recordDecision();
        tx.update(ref, {deck:state.deck, discard:state.discard});
        return {kind:"closed-won", uid, out};
      }
      const prior = Object.values(players).find(p => p.recentThrows?.turn === table.turnStartedAt)?.recentThrows?.tiles;
      const recent = prior || (table.discard || []).slice(1).slice(-6);
      const tile = plays.dropped;
      const update = {
        ...putHand(state.players[uid].cards), turnStartedAt:stamp, deck:state.deck, discard:state.discard,
        [`players.${uid}.recentThrows`]:{turn:stamp,tiles:tile ? histPush(recent, {val:tile.val,color:tile.color}, 6) : recent},
        currentTurn:state.currentTurn, turnPhase:state.turnPhase, drawnThisTurn:state.drawnThisTurn,
        [`players.${uid}.missed`]:current.isBot ? 0 : (Number(current.missed) || 0) + 1,
      };
      recordDecision();
      if (state.reshuffles !== reshuffles) update.clockClosedStock = {deckKey, reshuffles:state.reshuffles};
      if (plays.dropped) update[`players.${uid}.threw`] = histPush(current.threw, plays.dropped, 6);
      if (plays.picked) update[`players.${uid}.picked`] = histPush(current.picked, plays.picked, 8);
      if (plays.passed) update[`players.${uid}.passed`] = histPush(current.passed, plays.passed, 8);
      if (table.freshReq) update.freshReq = null;
      if (state.phase === "showdown") Object.assign(update, {phase:"showdown",winner:null,lastResults:{draw:true,potDraw:true,endedAt:now}});
      tx.update(ref, update);
      return {kind:state.phase === "showdown" ? "closed-draw" : "closed-turn"};
    });
    if (result?.kind === "closed-won") await logRamiSettle(result.out, result.uid, ref.id);
    return result?.dueAt ? result : result?.kind;
  }

  // Browser drivers can still move sooner. This worker applies any overdue turns even
  // with no clients, and compares the turn snapshot again inside its transaction.
  async function runSweep() {
    const end = Date.now() + 59500;
    const totals = {};
    let hadTables = false;
    let oldestAdvancedSeconds = 0;
    const skipped = new Set();
    const moveDeadlines = new Map();
    const loadBots = autoFill?.botPool();
    do {
      const now = Date.now();
      const active = await db.collection("tables").where("phase", "in", ["playing", "showdown", "waiting"]).get();
      const tasks = active.docs.flatMap(doc => {
        const table = doc.data();
        if (skipped.has(doc.id)) return [];
        if (autoFill && canAutoFill(table)) return [{doc, table, due:now, fill:true}];
        const restart=autoFill?.renewTraining ? trainingRestartDue(table) : null;
        if (restart!==null) return [{doc,table,due:restart,training:true}];
        if (advanceRematch && isVoteResult(table)) {
          const endedAt = table.lastResults.endedAt;
          const next = table.ramiRematch?.round === endedAt ? table.ramiRematch.nextUpdateAt : null;
          const due = Math.min(Number(next) || endedAt + VOTE_MS, endedAt + VOTE_MS);
          return [{doc, table, due, rematch:true}];
        }
        let due = TableClock.deadline(table, now);
        const pending = moveDeadlines.get(doc.id);
        if (due !== null && pending?.turn === table.turnStartedAt && pending.uid === table.currentTurn) due = Math.max(due,pending.dueAt);
        return due === null ? [] : [{doc, table, due}];
      });
      if (!tasks.length) break;
      hadTables = true;
      const due = tasks.filter(task => task.due <= now).sort((a,b) => a.due - b.due);
      for (let i = 0; i < due.length && Date.now() < end; i += 8) {
        const results = await Promise.allSettled(due.slice(i,i+8).map(task => {
          if (task.training) return autoFill.renewTraining(task.doc.ref,task.table);
          if (task.fill) return autoFill.fill(task.doc.ref, loadBots);
          if (task.rematch) return advanceRematch(task.doc.ref, task.table);
          return advanceClockTable(task.doc.ref, task.table);
        }));
        results.forEach((result,index) => {
          const kind = result.status === "fulfilled" ? result.value : "failed";
          if (kind?.dueAt) {
            const task = due[i+index];
            moveDeadlines.set(task.doc.id,{turn:task.table.turnStartedAt,uid:task.table.currentTurn,dueAt:kind.dueAt});
            return;
          }
          if (kind) totals[kind] = (totals[kind] || 0) + 1;
          if (kind === "failed" || (typeof kind === "string" && kind.startsWith("invalid"))) skipped.add(due[i+index].doc.id);
          else if (kind && !due[i+index].rematch && !due[i+index].fill && !due[i+index].training) oldestAdvancedSeconds = Math.max(oldestAdvancedSeconds, Math.floor((now - due[i+index].table.turnStartedAt) / 1000));
        });
      }
      // Wake at the next known action, including the second half of a closed turn.
      const next = tasks.reduce((earliest,t) => t.due > now ? Math.min(earliest,t.due) : earliest, end);
      const sleepMs = Math.min(due.length ? 350 : 4000, Math.max(50,next-Date.now()), end-Date.now());
      if (sleepMs <= 0) break;
      await waitForSweep(sleepMs);
    } while (Date.now() < end);
    if (hadTables) console.info("table-clock sweep", {totals, oldestAdvancedSeconds});
  }
  return {advanceClockTable, runSweep};
}

module.exports = {createTableClock};
