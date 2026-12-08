'use strict';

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
function bounds(input, now) {
  const today = localDate(now);
  if (!input.from && !input.to) {
    const t = Date.parse(today+'T00:00:00Z');
    const offset = (new Date(t).getUTCDay()+5)%7;
    let since = new Date(t-day*offset).toISOString().slice(0,10);
    if (midnight(since)+60000>now) since = new Date(t-day*(offset+7)).toISOString().slice(0,10);
    return {start:midnight(since)+60000, end:now+1};
  }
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
function createSummary(db,HttpsError,isOwner) {
  return async request=>{
    const auth=request.auth;
    if (!auth?.uid || auth.token?.email_verified!==true || !isOwner(String(auth.token.email||'').trim().toLowerCase()))
      throw new HttpsError('permission-denied','הסיכום זמין לבעלי המועדון');
    const stamp=t=>t.seconds+'.'+t.nanoseconds;
    return db.runTransaction(async tx=>{
      const roster=await tx.get(db.collection('memberships').where('clubId','==','main').select('uid','username','role','isBot','playerId','agentUid'));
      const asOf=roster.readTime.toMillis();
      let range;
      try { range=bounds(request.data||{},asOf); } catch { throw new HttpsError('invalid-argument','יש לבחור טווח תקין של עד שנה'); }
      const during=q=>q.where('at','>=',range.start).where('at','<',range.end);
      const [logs,hands,adjust]=await Promise.all([
        tx.get(during(db.collection('gameLog')).select('uid','game','profit','rake','entryJournal','clubId')),
        tx.get(during(db.collection('admin/entryRake/hands')).select('entries','clubId')),
        tx.get(db.collection('admin/rake-adjustments/receipts').select('uid','clubId'))
      ]);
      const main=s=>s.docs.filter(d=>d.get('clubId')==='main');
      const corrections=new Set(main(adjust).map(d=>d.get('uid')+'@'+stamp(d.createTime)));
      return {...range,asOf,...buildSummary(roster.docs.map(d=>d.data()),main(logs).map(d=>({...d.data(),stamp:stamp(d.updateTime)})),main(hands).map(d=>d.get('entries')),corrections)};
    },{readOnly:true});
  };
}
module.exports={buildSummary,bounds,createSummary};
