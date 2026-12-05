"use strict";

const VERSION = "club-2026-12-06-v1";
const receipt = (db, uid) => db.doc(`admin/clubTerms/receipts/${VERSION}_${uid}`);

function createTermsHandler(db, HttpsError, mayManage = () => false) {
    return async request => {
        const uid = request.auth?.uid;
        if (!uid) throw new HttpsError("unauthenticated", "יש להתחבר לחשבון");
        const {action, version, accepted} = request.data || {};
        if (action === "getTarget" || action === "setTarget")
            return require("./ramiDifficulty").manage(db,request,HttpsError,mayManage);
        if (version !== VERSION) throw new HttpsError("failed-precondition", "יש לרענן את האתר לקריאת התקנון העדכני");
        const ref = receipt(db, uid);
        if (action === "status") return {version, accepted:(await ref.get()).exists};
        if (action !== "accept" || accepted !== true) throw new HttpsError("invalid-argument", "נדרש אישור מפורש של התקנון");
        await db.runTransaction(async tx => {
            if (!(await tx.get(ref)).exists) tx.create(ref, {uid, clubId:"main", version, acceptedAt:Date.now()});
        });
        return {version, accepted:true};
    };
}

async function allHumansAccepted(db, tx, players) {
    const humans = Object.entries(players).filter(([, p]) => !p.isBot);
    if (!humans.length) return false;
    const policy = await tx.get(db.doc("admin/ramiBotPolicy"));
    if (policy.data()?.enabled === false) return false;
    const records = await Promise.all(humans.map(([uid]) => tx.get(receipt(db, uid))));
    return records.every(record => record.exists);
}

module.exports = {VERSION, createTermsHandler, allHumansAccepted, receipt};
