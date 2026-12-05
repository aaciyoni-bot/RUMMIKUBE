"use strict";

const {randomInt} = require("node:crypto");
const policyRef = db => db.doc("admin/ramiBotPolicy");
const handRef = (db,id) => db.doc(`tables/${id}/server/clubPolicy`);

function view(data = {}) {
    const target = Number.isInteger(data.targetPct) ? data.targetPct : 80;
    return {target, played:(data.advancedGames || 0)+(data.basicGames || 0),
        wins:(data.advancedWins || 0)+(data.basicWins || 0)};
}

function chooseLevel(data, sample) {
    const {target} = view(data);
    // Seed the two rates from independent difficulty benchmarks, with 20 games
    // of prior weight so completed club games gradually replace the estimates.
    const low = ((data.basicWins || 0)+20*.57)/((data.basicGames || 0)+20);
    const high = ((data.advancedWins || 0)+20*.99)/((data.advancedGames || 0)+20);
    const weight = Math.min(1, Math.max(0, (target/100-low)/Math.max(.05,high-low)));
    return sample < weight ? "advanced" : "basic";
}

async function pick(db, tx, id, deckKey) {
    const ref = handRef(db,id);
    const previous = (await tx.get(ref)).data();
    if (previous?.deckKey === deckKey) return previous;
    const config = (await tx.get(policyRef(db))).data() || {};
    return {deckKey, target:view(config).target, level:chooseLevel(config, randomInt(1000000)/1000000)};
}

function remember(db, tx, id, selected) {
    tx.set(handRef(db,id), selected);
}

async function previous(db, tx, id, key) {
    const data = (await tx.get(handRef(db,id))).data();
    return data?.deckKey === key ? data : null;
}

function recordResult(db, tx, selected, won) {
    if (!selected || !["advanced","basic"].includes(selected.level)) return;
    const {FieldValue} = require("firebase-admin/firestore");
    const updates = {[`${selected.level}Games`]:FieldValue.increment(1)};
    if (won) updates[`${selected.level}Wins`] = FieldValue.increment(1);
    tx.set(policyRef(db), updates,{merge:true});
}

async function manage(db, request, HttpsError, mayManage) {
    if (!mayManage(request.auth)) throw new HttpsError("permission-denied","נדרשת הרשאת בעלים");
    const ref = policyRef(db);
    if (request.data.action === "setTarget") {
        const target = request.data.target;
        if (!Number.isInteger(target) || target < 0 || target > 100)
            throw new HttpsError("invalid-argument","יש לבחור מספר שלם בין 0 ל־100");
        await ref.set({targetPct:target,updatedAt:Date.now(),updatedBy:request.auth.uid},{merge:true});
    }
    return view((await ref.get()).data());
}

module.exports = {pick,remember,previous,recordResult,manage,chooseLevel};
