'use strict';

const staffRoles = new Set(['manager', 'club_owner', 'super_admin']);
const requestKey = /^(?:cash-)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createCashier(db, HttpsError) {
  function fail(code, message) { throw new HttpsError(code, message); }
  function cents(value) {
    const n = Math.round(value * 100);
    if (typeof value !== 'number' || !Number.isSafeInteger(n) || Math.abs(value - n / 100) > 1e-8)
      fail('failed-precondition', 'יתרת הצ׳יפים דורשת בדיקה');
    return n;
  }
  function requireStaff(m) {
    if (m?.clubId !== 'main' || m.status !== 'approved' || m.isBot || m.mergedInto || !staffRoles.has(m.role))
      fail('permission-denied', 'הפעולה זמינה למנהלי המועדון בלבד');
  }
  const member = uid => db.doc('memberships/' + uid + '_main');
  const receipts = db.collection('clubOffice/main/receipts');
  return async function cashier(request) {
    const actor = request.auth?.uid;
    if (!actor) fail('unauthenticated', 'יש להתחבר מחדש');
    const {op, requestId, targetUid, amount, cursor} = request.data || {};
    if (op === 'history') {
      requireStaff((await member(actor).get()).data());
      let q = receipts.orderBy('__name__').limit(201);
      if (cursor) {
        if (typeof cursor !== 'string' || cursor.includes('/') || cursor.length > 150)
          fail('invalid-argument', 'מזהה עמוד לא תקין');
        q = q.startAfter(cursor);
      }
      const {docs} = await q.get();
      const page = docs.slice(0, 200);
      const records = page.filter(d => d.get('game') === 'cashier' && d.get('clubId') === 'main')
        .map(d => ({id:d.id, targetUid:d.get('uid'), amount:d.get('profit'), at:d.get('at')}));
      return {records, hasMore:docs.length > 200, nextCursor:page.at(-1)?.id || null};
    }
    if (op !== 'transfer' || typeof requestId !== 'string' || !requestKey.test(requestId) ||
        typeof targetUid !== 'string' || !targetUid || targetUid.includes('/') || targetUid.length > 128 ||
        typeof amount !== 'number' || !Number.isFinite(amount) || !amount ||
        Math.abs(amount) > 10000000 || Math.round(amount * 100) / 100 !== amount)
      fail('invalid-argument', 'פרטי ההעברה אינם תקינים');
    const ref = receipts.doc(requestId);
    return db.runTransaction(async tx => {
      requireStaff((await tx.get(member(actor))).data());
      const old = await tx.get(ref);
      if (old.exists) {
        const r = old.data();
        if (r.game !== 'cashier' || r.clubId !== 'main' || r.uid !== targetUid || r.by !== actor || r.profit !== amount)
          fail('failed-precondition', 'הקבלה שייכת להעברה אחרת');
        return {ok:true, requestId};
      }
      // An interrupted request from an earlier release may have been resolved manually.
      if (!requestId.startsWith('cash-'))
        fail('failed-precondition', 'לא נמצאה קבלה לבקשה הישנה. בדוק בהיסטוריה אם השחקן זוכה לפני פתיחת העברה חדשה.');
      const ownerUid = (await tx.get(db.doc('clubs/main'))).get('ownerUid');
      if (!ownerUid || ownerUid === targetUid || actor === targetUid)
        fail('failed-precondition', 'בחר שחקן להעברה מול קופת המועדון');
      const treasury = member(ownerUid), wallet = member(targetUid);
      const [bankDoc, playerDoc] = await tx.getAll(treasury, wallet);
      const p = playerDoc.data();
      if (!bankDoc.exists || !p || (p.uid && p.uid !== targetUid) || p.clubId !== 'main' || p.isBot || p.mergedInto ||
          !['approved','banned'].includes(p.status) || (amount > 0 && p.status !== 'approved'))
        fail('failed-precondition', 'החשבון אינו זמין להעברה');
      const delta = cents(amount);
      const bank = cents(bankDoc.get('balance')), available = cents(p.balance);
      const reserved = Math.min(available, Math.max(0, cents(p.bonusOpen ?? p.bonusTotal ?? 0)));
      if (delta > bank) fail('failed-precondition', 'אין מספיק צ׳יפים בקופת המועדון');
      if (delta < 0 && -delta > available - reserved)
        fail('failed-precondition', 'אין מספיק צ׳יפים זמינים למשיכה');
      if (!Number.isSafeInteger(bank - delta) || !Number.isSafeInteger(available + delta))
        fail('failed-precondition', 'היתרה חורגת מהטווח הנתמך');
      const record = {uid:targetUid, username:p.username || '', by:actor, clubId:'main',
        game:'cashier', profit:amount, rake:0, tableId:'', walletId:null, requestId, at:Date.now()};
      tx.update(treasury, {balance:(bank - delta) / 100});
      tx.update(wallet, {balance:(available + delta) / 100});
      tx.create(ref, record);
      tx.create(db.collection('gameLog').doc(), record);
      return {ok:true, requestId};
    });
  };
}
module.exports = {createCashier};
