"use strict";

const WINDOW_MS = 40000;
// Historical settlements can contain up to eight units. New hands allow one redeal.
const MAX_UNITS = 8;
const alreadyRedealt = t => units(t.freshMult) > 1 || (t.freshRequestIds || []).length > 0;
const units = value => Math.max(1, Math.min(MAX_UNITS, Math.floor(Number(value) || 1)));

// Each request document belongs to one table. Creating it in the deal
// transaction makes transport retries harmless, including immediate bot assent.
async function vote({db,tx,ref,t,uid,data,deal,HttpsError,now=Date.now()}) {
  const fail = message => { throw new HttpsError("failed-precondition",message); };
  if (!t.players?.[uid] || t.players[uid].isBot) fail("הפעולה זמינה לשחקן היושב בשולחן");
  const {requestId,action} = data;
  if (!/^[a-zA-Z0-9_-]{12,80}$/.test(requestId || "") || !["propose","approve","decline","expire","botVote"].includes(action))
    fail("יש לרענן את האתר ולנסות שוב");
  const log = db.doc("admin/ramiFresh/tables/"+ref.id+"/requests/"+requestId);
  const previous = (await tx.get(log)).data();
  if (previous && (action === "propose" || previous.status !== "pending")) return;
  if (t.phase !== "playing" || t.settlePending) fail("היד הסתיימה");
  const pending = t.freshReq;
  const seats = Object.keys(t.players);
  let info;
  if (action === "propose") {
    if (alreadyRedealt(t)) fail("כבר בוצע פריש במשחק הזה");
    if (pending || data.turnStartedAt !== t.turnStartedAt)
      fail("מצב השולחן השתנה");
    const before = units(t.freshMult);
    const voters = Object.fromEntries(seats.map(id=>[id,{name:t.players[id].username || "",isBot:!!t.players[id].isBot}]));
    const votes = {[uid]:{choice:true,source:"player",at:now}};
    info = {tableId:ref.id,requestId,by:uid,at:now,expiresAt:now+WINDOW_MS,base:t.minBuyIn,
      before,after:before+1,voters,votes,status:"pending"};
  } else {
    if (!previous || pending?.id !== requestId) fail("הבקשה כבר אינה פעילה");
    info = {...previous,votes:{...previous.votes}};
    if (alreadyRedealt(t)) info.status = "limitReached";
    else if (now >= info.expiresAt) info.status = "expired";
    else if (action === "expire") return;
    else if (action === "decline") {
      info.votes[uid] = {choice:false,source:"player",at:now};
      info.status = uid===info.by ? "cancelled" : "declined";
    } else if (action === "approve" && !info.votes[uid]) {
      info.votes[uid] = {choice:true,source:"player",at:now};
    }
    if (seats.length!==Object.keys(info.voters).length || seats.some(id=>!info.voters[id])) info.status="seatsChanged";
  }
  if (info.status === "pending") {
    for (const id of seats) {
      if (!t.players[id].isBot || info.votes[id]) continue;
      const hand = (t.players[id].cards || []).filter(Boolean);
      const part = require("./ramiBrain").bestPartition(hand);
      const choice = hand.length > 0 && !part.complete && part.leftoverPoints > 30 && part.melds.length < 2;
      info.votes[id] = {choice, source:"botDecision", at:now};
    }
    if (seats.some(id => info.votes[id]?.choice === false)) info.status = "declined";
    else if (seats.every(id => info.votes[id]?.choice === true)) info.status = "accepted";
  }
  if (info.status==="accepted") {
    const freshRequestIds = [...(t.freshRequestIds || []),requestId];
    tx.update(ref,{...deal(),freshMult:info.after,freshReq:null,freshRequestIds});
  } else if (info.status==="pending") {
    const approvals = Object.fromEntries(Object.keys(info.votes).map(id=>[id,true]));
    tx.update(ref,{freshReq:{id:requestId,by:info.by,byName:info.voters[info.by].name,at:info.at,approvals}});
  } else tx.update(ref,{freshReq:null});
  tx.set(log,info.status==="pending" ? info : {...info,endedAt:now});
}
module.exports = {units,vote};
