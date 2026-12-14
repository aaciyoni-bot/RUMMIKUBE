"use strict";

const FIRST_FILL_MS = 20_000;
const NEXT_FILL_MS = 5_000;
const TRAINING_RESTART_MS = 4_000;
function fourBotRoster(players, bank, capacity) {
  const seats=Object.keys(players || {});
  return Number(capacity) === 4 && seats.length === 4 && Object.keys(bank || {}).length === 4 &&
    seats.every(uid => uid !== "bot_bank" && players[uid]?.isBot === true && !players[uid].out && Object.hasOwn(bank || {},uid));
}
function trainingRestartDue(table) {
  if (!table || table.clubId !== "main" || table.tournamentId || !["rami","rummikub"].includes(table.type) ||
      table.botTable !== true || table.botKind !== "bots" || table.phase !== "showdown" ||
      !fourBotRoster(table.players,table.bank,table.maxPlayers)) return null;
  const ended=Number(table.lastResults?.endedAt);
  return Number.isSafeInteger(ended)&&ended>0 ? ended+TRAINING_RESTART_MS : null;
}

function canAutoFill(table) {
  if (!table || table.phase !== "waiting" || table.tournamentId ||
    !["rami", "rummikub"].includes(table.type)) return false;
  const seats = Object.keys(table.players || {});
  const capacity = Number(table.maxPlayers);
  return capacity >= 2 && capacity <= 4 && seats.length < capacity &&
    seats.some(uid => Object.hasOwn(table.bank || {}, uid) && table.players[uid] && !table.players[uid].isBot);
}

function createTileAutoFill({db, ramiDeal, dealFields, dealSplit, round2, canSet, HttpsError, now = Date.now, random = Math.random}) {
  async function setEnabled(request) {
    if (!request.auth?.uid) throw new HttpsError("unauthenticated", "צריך להתחבר");
    if (!canSet(request.auth)) throw new HttpsError("permission-denied", "אין הרשאה לשנות מילוי אוטומטי");
    const enabled = request.data?.enabled;
    if (typeof enabled !== "boolean") throw new HttpsError("invalid-argument", "יש לבחור ON או OFF");
    await db.doc("clubs/main").update({botsActive:enabled});
    return {enabled};
  }

  async function fill(ref, loadBots) {
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const table = snap.data();
      if (!canAutoFill(table) || table.clubId !== "main") return false;
      const settings = await tx.get(db.doc("clubs/main"));
      if (!settings.exists || settings.data().botsActive === false) return false;
      const stateRef = db.doc(`tables/${ref.id}/server/autoFill`);
      const saved = await tx.get(stateRef);
      const stamp = now();
      const crowd = Object.keys(table.players).filter(uid => !table.players[uid].isBot).sort();
      const state = saved.exists ? saved.data() : null;
      if (!state || state.humans.length !== crowd.length || crowd.some((uid, i) => uid !== state.humans[i])) {
        tx.set(stateRef,{humans:crowd,nextAt:stamp+FIRST_FILL_MS});
        return false;
      }
      if (stamp < state.nextAt) return false;
      const pool = (await loadBots()).filter(bot => !Object.hasOwn(table.players, bot.id));
      if (!pool.length) return false;
      const bot = pool[Math.floor(random() * pool.length)];
      const buyIn = round2(Number(table.minBuyIn) || 0);
      const stack = table.type === "rami" ? round2(Math.max(buyIn * 25, 2500)) : buyIn;
      const players = {...table.players,[bot.id]:{username:bot.username || "בוט",cards:[],stack,isBot:true,missed:0,hasDropped:false}};
      const bank = {...table.bank,[bot.id]:stack};
      const full = Object.keys(players).length === Number(table.maxPlayers);
      const dealt = full ? (table.type === "rami" ? ramiDeal(players,bank,table.timeBank,table.timeBankUses) : dealFields(players,bank)) : null;
      tx.update(ref,{...(dealt ? {...dealSplit(tx,ref.id,dealt,table.srvAuth),autoFilledAt:stamp} : {players}),bank});
      tx.set(stateRef,{humans:crowd,nextAt:stamp+NEXT_FILL_MS});
      return full ? "auto-fill-started" : "auto-fill-seated";
    });
  }

  // An ordinary table is promoted to practice only when an authorized manual bot addition fills all
  // four seats. Confirm the bot identities against the server-owned profiles, not the table fields.
  async function markTraining(tx, table, players, bank) {
    if (table.clubId !== "main" || table.tournamentId || table.phase !== "waiting" ||
        !["rami","rummikub"].includes(table.type) || !fourBotRoster(players,bank,table.maxPlayers)) return {};
    const profiles=await Promise.all(Object.keys(players).map(uid=>tx.get(db.doc(`users/${uid}`))));
    if (!profiles.every(s=>s.exists && s.data().isBot===true)) return {};
    return {botTable:true,botKind:"bots",botRun:true};
  }
  async function renewTraining(ref, expected) {
    return db.runTransaction(async tx=>{
      const snap=await tx.get(ref);
      if (!snap.exists) return null;
      const table=snap.data(), due=trainingRestartDue(table);
      if (due===null || due>now() || table.lastResults.endedAt!==expected?.lastResults?.endedAt) return null;
      const seats=Object.keys(table.players);
      const profiles=await Promise.all(seats.map(uid=>tx.get(db.doc(`users/${uid}`))));
      if (!profiles.every(s=>s.exists&&s.data().isBot===true)) return null;
      // These are table-local practice chips. Never debit player wallets, owner funds or rake.
      const buyIn=round2(Number(table.minBuyIn)||1);
      const base=table.type==="rami"?round2(Math.max(buyIn*25,2500)):Math.max(buyIn,1);
      const bank=Object.fromEntries(seats.map(uid=>[uid,base]));
      const players=Object.fromEntries(seats.map(uid=>[uid,{username:table.players[uid].username,isBot:true,cards:[],stack:bank[uid],missed:0,hasDropped:false}]));
      const dealt=table.type==="rami"?ramiDeal(players,bank,table.timeBank,table.timeBankUses):dealFields(players,bank);
      tx.update(ref,{...dealSplit(tx,ref.id,dealt,table.srvAuth),bank,botTable:true,botKind:"bots",botRun:true,
        clockClosedStock:null,clockEmptyPasses:null,botDrewAt:null,settlePending:null,ramiRematch:null,
        freshReq:null,freshMult:1,freshRequestIds:[],openFinish:null});
      return "training-restarted";
    });
  }

  function botPool() {
    let snapshot;
    return () => {
      snapshot ||= db.collection("users").where("isBot","==",true).get().then(result =>
        result.docs.filter(doc => doc.id !== "bot_bank").map(doc => ({id:doc.id,username:doc.data().username})));
      return snapshot;
    };
  }

  return {setEnabled, fill, botPool, markTraining, renewTraining};
}

module.exports = {canAutoFill, createTileAutoFill, fourBotRoster, trainingRestartDue};
