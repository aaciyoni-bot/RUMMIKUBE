'use strict';

const openingTreasury = 10000000;

// Called inside the same transaction as the cycle archive, after all its reads.
function resetCycleWallets(tx, db, HttpsError, cycleRef, ownerUid, roster, tables, tournaments, audit) {
  const fail = message => { throw new HttpsError('failed-precondition', message); };
  function minor(value) {
    const n = Math.round(value * 100);
    if (typeof value !== 'number' || !Number.isSafeInteger(n) || Math.abs(value - n / 100) > 1e-8)
      fail('נמצאה יתרת צ׳יפים לא תקינה. המחזור נשאר פתוח.');
    return n;
  }
  const wallets = new Map();
  for (const doc of roster.docs) {
    const uid = doc.get('uid') || doc.id.replace(/_main$/, '');
    if (doc.id !== uid + '_main' || wallets.has(uid)) fail('מזהה ארנק לא תקין. המחזור נשאר פתוח.');
    wallets.set(uid, {doc, tableCents:0});
  }
  const treasury = wallets.get(ownerUid)?.doc;
  if (!treasury || treasury.get('isBot') || treasury.get('mergedInto') || treasury.get('balance') == null)
    fail('קופת בעל המועדון לא זוהתה. המחזור נשאר פתוח.');
  for (const doc of tournaments.docs) {
    const t = doc.data();
    if (!['done','cancelled','finished','closed'].includes(t.status) &&
        (t.prizePool || t.feeTotal || Object.values(t.players || {}).some(p => !p.isBot)))
      fail('יש טורניר שטרם הסתיים. יש לסיים אותו לפני סגירת המחזור.');
  }
  for (const doc of tables.docs) {
    const t = doc.data();
    if (t.tournamentId) continue;
    const seats = t.players || {}, bank = {...t.bank}, players = {...seats};
    let changed = false;
    for (const uid of new Set([...Object.keys(bank), ...Object.keys(seats)])) {
      const wallet = wallets.get(uid), seat = seats[uid];
      if (wallet?.doc.get('isBot') || (!wallet && (seat?.isBot || uid.startsWith('bot_')))) continue;
      if (!['waiting','showdown','closed'].includes(t.phase) || t.settlePending)
        fail('יש יד שטרם הסתיימה. יש להשלים אותה לפני סגירת המחזור.');
      if (bank[uid] == null && seat?.stack) fail('חסרה יתרת שולחן מאומתת. המחזור נשאר פתוח.');
      const n = minor(bank[uid] ?? 0);
      if (n < 0 || (n && (!wallet || wallet.doc.get('mergedInto'))))
        fail('לא ניתן לשייך את יתרת השולחן לארנק. המחזור נשאר פתוח.');
      if (n || seat?.stack) {
        if (wallet) wallet.tableCents += n;
        bank[uid] = 0;
        if (seat) players[uid] = {...seat, stack:0};
        changed = true;
      }
    }
    if (changed) tx.update(doc.ref, {bank, players});
  }
  let returned = 0, ownerClosing = 0;
  for (const [uid, {doc, tableCents}] of wallets) {
    const balance = minor(doc.get('balance') ?? 0);
    const bonusOpen = minor(doc.get('bonusOpen') ?? 0);
    const bonusTotal = minor(doc.get('bonusTotal') ?? 0);
    const opening = uid === ownerUid ? openingTreasury : 0;
    const total = balance + tableCents;
    if (uid === ownerUid) ownerClosing = total;
    else returned += total;
    if (balance !== opening * 100 || bonusOpen || bonusTotal || doc.get('balance') == null)
      tx.update(doc.ref, {balance:opening, bonusOpen:0, bonusTotal:0});
    if (total || bonusOpen || bonusTotal || uid === ownerUid) {
      tx.create(cycleRef.collection('wallets').doc(uid), {uid, balance:balance/100, onTables:tableCents/100,
        bonusOpen:bonusOpen/100, bonusTotal:bonusTotal/100, opening});
    }
    const delta = opening * 100 - total;
    if (delta) tx.create(db.collection('gameLog').doc(), {...audit, game:'cycle-reset', uid, cycleWalletDelta:delta/100, profit:0, rake:0});
  }
  return {ownerUid, ownerClosing:ownerClosing/100, returned:returned/100, openingTreasury,
    capitalAdjustment:(openingTreasury*100-ownerClosing-returned)/100};
}

module.exports = {resetCycleWallets};
