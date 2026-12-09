'use strict';

const {randomInt} = require('node:crypto');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newId = () => Array.from({length:6}, () => alphabet[randomInt(alphabet.length)]).join('');
const validUid = uid => typeof uid === 'string' && uid.length > 0 && uid.length <= 128 && !uid.includes('/') && !['.','..'].includes(uid);
const current = (m, uid) => m && (!m.uid || m.uid === uid) && m.clubId === 'main' && !m.isBot && !m.mergedInto;
const staff = new Set(['manager','club_owner','super_admin']);

function createMembershipDecision(db, HttpsError, isPrimary) {
  const member = uid => db.doc('memberships/' + uid + '_main');
  function fail(code, message) { throw new HttpsError(code, message); }
  async function allocate(tx) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const id = newId();
      const ref = db.doc('admin/membershipApproval/playerIds/' + id);
      const [reserved, profiles, memberships] = await Promise.all([
        tx.get(ref), ...['users','memberships'].map(c => tx.get(db.collection(c).where('playerId','==',id).limit(1)))
      ]);
      if (!reserved.exists && profiles.empty && memberships.empty) return {id,ref};
    }
    fail('aborted','לא הוקצה מזהה שחקן. נסה שוב');
  }

  return async function decide(request) {
    const actor = request.auth?.uid;
    if (!actor) fail('unauthenticated','יש להתחבר מחדש');
    const {targetUid, decision, agentUid} = request.data || {};
    if (!validUid(targetUid) || !['approve','reject'].includes(decision) ||
        (agentUid != null && (!validUid(agentUid) || decision !== 'approve')))
      fail('invalid-argument','פרטי הבקשה אינם תקינים');
    if (actor === targetUid) fail('permission-denied','אין אפשרות לאשר או לדחות את הבקשה של עצמך');
    const primary = request.auth.token?.email_verified === true && isPrimary(String(request.auth.token.email || '').toLowerCase());
    const target = member(targetUid), profile = db.doc('users/' + targetUid);
    return db.runTransaction(async tx => {
      const [by, pending, user, suspension] = await tx.getAll(member(actor), target, profile,
        db.doc('admin/guestAccess/suspensions/' + targetUid));
      const a = by.data(), m = pending.data(), u = user.data();
      const active = current(a, actor) && a.status === 'approved';
      const referred = active && a.role === 'agent' && m?.agentUid === actor;
      if (!primary && !(active && staff.has(a.role)) && !referred)
        fail('permission-denied','אין לך הרשאה לטפל בבקשה הזו');
      if (!current(m,targetUid) || !u || u.isBot || u.mergedInto || (m.role && m.role !== 'player') ||
          (u.role && u.role !== 'player') || ['banned','suspended'].includes(u.status) || suspension.data()?.managed)
        fail('failed-precondition','חשבון השחקן אינו זמין לטיפול בבקשה');
      const status = decision === 'approve' ? 'approved' : 'rejected';
      if (agentUid && m.agentUid && m.agentUid !== agentUid)
        fail('failed-precondition','השחקן כבר משויך לסוכן אחר');
      if (m.status === status) return {status, playerId:m.playerId || ''};
      if (m.status !== 'pending') fail('failed-precondition','הבקשה אינה ממתינה לאישור');
      const at = Date.now();
      const patch = {status};
      if (decision === 'reject') {
        tx.update(target,{status,rejectedBy:actor,rejectedAt:at});
        return {status};
      }
      const phones = new Set([m.phone,u.phone].map(p => String(p || '').replace(/\D/g,'')
        .replace(/^972(?=\d{8,}$)/,'0').replace(/^(5\d{8})$/,'0$1')).filter(p => p.length >= 6 && p.length <= 20));
      for (const phone of phones) {
        const ban = await tx.get(db.doc('clubBans/main__' + phone));
        if (ban.exists && ban.data().banned !== false) fail('failed-precondition','המספר של השחקן חסום במועדון');
      }
      const assigned = agentUid || m.agentUid;
      if (assigned) {
        if (!validUid(assigned) || assigned === targetUid) fail('failed-precondition','שיוך הסוכן אינו תקין');
        const ag = (await tx.get(member(assigned))).data();
        if (!current(ag,assigned) || ag.status !== 'approved' || ag.role !== 'agent')
          fail('failed-precondition','הסוכן אינו פעיל במועדון');
        const pct = Number(ag.agentSharePct ?? 50);
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) fail('failed-precondition','אחוז הסוכן אינו תקין');
        patch.agentUid = assigned;
        patch.agentPct = pct;
      }
      if (u.playerId && m.playerId && u.playerId !== m.playerId)
        fail('failed-precondition','קיימת אי התאמה במזהה השחקן');
      let playerId = u.playerId || m.playerId;
      if (!playerId) {
        const fresh = await allocate(tx);
        playerId = fresh.id;
        tx.create(fresh.ref,{uid:targetUid});
      }
      tx.update(target,{...patch, playerId, approvedBy:actor, approvedAt:at});
      tx.update(profile,{playerId,status});
      return {status,playerId};
    });
  };
}
module.exports = {createMembershipDecision};
