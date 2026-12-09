'use strict';

function createRedealHistory(db, HttpsError, isOwner) {
  const valid = v => typeof v === 'string' && v.length > 0 && v.length <= 128 && !v.includes('/');
  return async request => {
    const actor = request.auth?.uid;
    if (!actor) throw new HttpsError('unauthenticated','יש להתחבר מחדש');
    const {targetUid,tableId,at} = request.data || {};
    if (!valid(targetUid) || !valid(tableId) || !Number.isSafeInteger(at) || at <= 0)
      throw new HttpsError('invalid-argument','מזהה היד אינו תקין');
    const owner = request.auth.token?.email_verified === true && isOwner(String(request.auth.token.email || '').toLowerCase());
    if (actor !== targetUid && !owner) {
      const [a,p] = await db.getAll(db.doc('memberships/'+actor+'_main'),db.doc('memberships/'+targetUid+'_main'));
      const m=a.data(), player=p.data();
      if (!m || m.clubId !== 'main' || m.status !== 'approved' || m.isBot || m.mergedInto ||
          !(['super_admin','club_owner','manager'].includes(m.role) || (m.role === 'agent' && player?.agentUid === actor)))
        throw new HttpsError('permission-denied','אין הרשאה לצפות בפירוט היד');
    }
    const docs = await db.collection('admin/entryRake/hands').where('at','==',at).get();
    const matches = docs.docs.map(d=>d.data()).filter(h=>h.clubId === 'main' && h.tableId === tableId &&
      Object.hasOwn(h.results || {},targetUid));
    if (matches.length !== 1 || !Array.isArray(matches[0].freshRequestIds)) return {recorded:false};
    const hand = matches[0];
    const refs = hand.freshRequestIds;
    if (refs.length > 7 || !refs.every(valid)) throw new HttpsError('data-loss','רשומת הפריש דורשת בדיקה');
    const records = refs.length ? await db.getAll(...refs.map(id=>db.doc('admin/ramiFresh/tables/'+tableId+'/requests/'+id))) : [];
    const deals = records.map(s=>{
      const v=s.data();
      if (!v || v.tableId !== tableId || v.status !== 'accepted') return null;
      return {at:v.endedAt || v.at, proposer:v.voters?.[v.by]?.name || '',before:v.before,after:v.after,
        ...(owner ? {automatic:Object.values(v.votes || {}).filter(p=>p.source==='automatic').length} : {})};
    });
    return {recorded:true, count:refs.length, base:hand.base, units:hand.units,deals,
      ...(owner ? {playerRake:hand.perSeat?.[targetUid] ?? null, tableRake:hand.total ?? null} : {})};
  };
}
module.exports = {createRedealHistory};
