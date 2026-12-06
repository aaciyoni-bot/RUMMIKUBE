"use strict";

const {randomInt} = require("node:crypto");
const policyRef = db => db.doc("admin/ramiBotPolicy");
const handRef = (db,id) => db.doc(`tables/${id}/server/clubPolicy`);

// The original top-level counters contain only three-bot games.
function stats(data, count, humans = 1) {
    if (humans > 1) return data.byMatchup?.[count + "v" + humans] || {};
    return count === 3 ? data : data.byBotCount?.[count] || {};
}
function totals(group) {
    return {played:(group.advancedGames || 0)+(group.basicGames || 0)+(group.unplayedGames || 0),
        wins:(group.advancedWins || 0)+(group.basicWins || 0)+(group.unplayedWins || 0)};
}
function view(data = {}) {
    const target = Number.isInteger(data.targetPct) ? data.targetPct : 80;
    const groups = [1,2,3].map(count => ({count, ...totals(stats(data,count))}));
    const matchups = [];
    for (let count = 1; count <= 3; count++) {
        for (let humans = 1; count + humans <= 4; humans++) {
            matchups.push({count, humans, ...totals(stats(data,count,humans))});
        }
    }
    return {target, ...totals(data), groups, matchups};
}

function chooseLevel(data, sample) {
    const target = data.targetPct ?? 80;
    if (target >= 99) return "advanced";
    // Seed the two rates from independent difficulty benchmarks, with 20 games
    // of prior weight so completed club games gradually replace the estimates.
    const low = ((data.basicWins || 0)+20*.57)/((data.basicGames || 0)+20);
    const high = ((data.advancedWins || 0)+20*.99)/((data.advancedGames || 0)+20);
    const weight = Math.min(1, Math.max(0, (target/100-low)/Math.max(.05,high-low)));
    return sample < weight ? "advanced" : "basic";
}

async function pick(db, tx, id, deckKey, {count,humans} = {count:3,humans:1}) {
    const ref = handRef(db,id);
    const previous = (await tx.get(ref)).data();
    if (previous?.deckKey === deckKey) return previous;
    const config = (await tx.get(policyRef(db))).data() || {};
    const target = view(config).target;
    const level = chooseLevel({...stats(config,count,humans),targetPct:target}, randomInt(1000000)/1000000);
    return {deckKey, target, level, count, humans};
}

function remember(db, tx, id, selected) {
    tx.set(handRef(db,id), selected);
}

async function previous(db, tx, id, key) {
    const data = (await tx.get(handRef(db,id))).data();
    return data?.deckKey === key ? data : null;
}

function recordResult(db, tx, selected, won) {
    if (!selected || !["advanced","basic","unplayed"].includes(selected.level)) return;
    const {FieldValue} = require("firebase-admin/firestore");
    const updates = {[`${selected.level}Games`]:FieldValue.increment(1)};
    if (won) updates[`${selected.level}Wins`] = FieldValue.increment(1);
    const count = selected.count ?? 3;
    const humans = selected.humans ?? 1;
    let patch = updates;
    if (humans > 1) patch = {byMatchup:{[count + "v" + humans]:updates}};
    else if (count !== 3) patch = {byBotCount:{[count]:updates}};
    tx.set(policyRef(db), patch, {merge:true});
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
