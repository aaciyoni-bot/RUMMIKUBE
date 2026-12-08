'use strict';

const {resetCycleWallets} = require('./cycleWallets');

// One-time correction of the first cycle opened before wallet resets were available.
module.exports = async function repairOpening(db, HttpsError, request, isOwner, serverTimestamp) {
  const {auth, data} = request;
  if (!auth?.uid || auth.token?.email_verified !== true || !isOwner(String(auth.token.email || '').trim().toLowerCase()))
    throw new HttpsError('permission-denied','נדרשת הרשאת בעלים');
  if (data.number !== 2 || !['check','apply'].includes(data.action))
    throw new HttpsError('invalid-argument','פעולה לא תקינה');
  const stateRef = db.doc('admin/manualSettlement');
  const receipt = stateRef.collection('repairs').doc('cycle-2-opening');
  return db.runTransaction(async tx => {
    const [state, existing, club, roster, tables, tournaments] = await Promise.all([
      tx.get(stateRef), tx.get(receipt), tx.get(db.doc('clubs/main')),
      tx.get(db.collection('memberships').where('clubId','==','main').select('uid','balance','bonusOpen','bonusTotal','isBot','mergedInto')),
      tx.get(db.collection('tables').where('clubId','==','main').select('bank','players','phase','settlePending','tournamentId')),
      tx.get(db.collection('tournaments').where('clubId','==','main').select('status','players','prizePool','feeTotal'))
    ]);
    if (state.get('number') !== 2 || !state.get('cutoff'))
      throw new HttpsError('failed-precondition','מחזור 2 אינו המחזור הפתוח');
    const ownerUid = club.get('ownerUid');
    const owner = roster.docs.find(d=>d.id===ownerUid+'_main');
    if (!owner) throw new HttpsError('failed-precondition','קופת הבעלים חסרה');
    const others = roster.docs.filter(d=>d.id!==owner.id);
    const check = {number:2, start:state.get('cutoff').toMillis(), applied:existing.exists,
      ownerBalance:owner.get('balance'), otherWallets:others.length,
      nonzero:others.filter(d=>d.get('balance')!==0).length,
      otherBalance:others.reduce((sum,d)=>sum+Math.round((d.get('balance')??0)*100),0)/100};
    if (existing.exists || data.action==='check') return check;
    const reset = resetCycleWallets(tx,db,HttpsError,receipt,ownerUid,roster,tables,tournaments,
      {cycle:2,clubId:'main',at:state.readTime.toMillis(),by:auth.uid});
    tx.create(receipt,{...reset,cycle:2,cutoff:state.get('cutoff'),at:serverTimestamp(),by:auth.uid});
    return {applied:true,number:2};
  }, {readOnly:data.action==='check'});
};
