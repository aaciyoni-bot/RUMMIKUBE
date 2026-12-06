'use strict';

// Only the server-maintained table bank can fund wallet refunds.
module.exports = function createCloseTileTable(db, HttpsError, isOwner) {
  return async function closeTileTable(request) {
    if (!request.auth?.uid) throw new HttpsError('unauthenticated','צריך להתחבר');
    if (!isOwner(request.auth)) throw new HttpsError('permission-denied','נדרשת הרשאת בעלים');
    const {tableId,type} = request.data || {};
    if (typeof tableId !== 'string' || !tableId || tableId.includes('/') || !['rami','rummikub'].includes(type))
      throw new HttpsError('invalid-argument','שולחן לא תקין');
    const ref = db.collection('tables').doc(tableId);
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return {closed:true};
      const table = snap.data();
      if ((table.clubId ?? 'main') !== 'main' || table.type !== type || table.tournamentId)
        throw new HttpsError('failed-precondition','אפשר לסגור רק שולחן רמי רגיל של המועדון');
      if (table.phase === 'closed') return {closed:true};
      const bank = table.bank || {}, seats = table.players || {};
      const refunds = [];
      for (const uid of new Set([...Object.keys(bank), ...Object.keys(seats)])) {
        if (!uid || uid.includes('/')) throw new HttpsError('failed-precondition','מזהה מושב לא תקין');
        const amount = bank[uid];
        if (amount === undefined && !seats[uid]?.stack) continue;
        if (!Number.isFinite(amount) || amount < 0)
          throw new HttpsError('failed-precondition','יתרת השולחן אינה מאומתת');
        if (!amount) continue;
        const member = db.collection('memberships').doc(uid+'_main');
        const wallet = await tx.get(member);
        if (wallet.data()?.isBot) continue;
        // Older bot seats may have a user profile but no membership wallet.
        if (!wallet.exists || seats[uid]?.isBot || uid.startsWith('bot_')) {
          const profile = await tx.get(db.collection('users').doc(uid));
          if (profile.data()?.isBot === true) continue;
        }
        if (!wallet.exists || wallet.data().mergedInto || !Number.isFinite(wallet.data().balance))
          throw new HttpsError('failed-precondition','חסר ארנק תקין להחזר. השולחן נשאר פתוח');
        refunds.push([member,Math.round((wallet.data().balance+amount)*100)/100]);
      }
      for (const [member,balance] of refunds) tx.update(member,{balance});
      tx.delete(ref);
      return {closed:true};
    });
  };
};
