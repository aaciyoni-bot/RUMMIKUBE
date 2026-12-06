"use strict";

const Brain = require("./ramiBrain");
const Engine = require("./ramiEngine");

// Every winning partition splits into sets or runs of 3–5 tiles.
// Count stock copies that permit a finish after each possible discard.
function stockOuts(rack, stock) {
    const wins = rack.map(() => new Set());
    if (!stock.length || rack.length !== 15) return wins.map(() => 0);
    const groups = [];
    function visit(start, mask, group) {
        if (group.length >= 3 && Brain.validateGroup(group)) groups.push(mask);
        if (group.length === 5) return;
        for (let i = start; i < rack.length; i++) {
            const t = rack[i];
            const next = group.concat(t);
            const regs = next.filter(v => v.val !== "☻");
            if (!regs.every(v => v.val === regs[0].val) && !regs.every(v => v.color === regs[0].color)) continue;
            visit(i+1, mask | (1<<i), next);
        }
    }
    visit(0, 0, []);
    const full = (1 << rack.length) - 1;
    const reached = new Set([0]);
    const stockFaces = new Map();
    for (const t of stock) {
        const key = t.val === "☻" ? "J" : t.val + "/" + t.color;
        const face = stockFaces.get(key) || {tile:t, count:0};
        face.count++;
        stockFaces.set(key, face);
    }
    const completions = new Map();
    for (const covered of reached) {
        for (const group of groups) if (!(covered & group)) reached.add(covered | group);
        const loose = [];
        for (let i = 0; i < rack.length; i++) if (!(covered & (1<<i))) loose.push(i);
        if (loose.length < 4 || loose.length > 6) continue;
        for (let a = 0; a < loose.length; a++) for (let b = a + 1; b < loose.length; b++) {
            const first = loose[a], second = loose[b];
            const partial = full ^ covered ^ (1<<first) ^ (1<<second);
            let faces = completions.get(partial);
            if (!faces) {
                const pieces = loose.filter(i => i !== first && i !== second).map(i => rack[i]);
                faces = [...stockFaces.values()].filter(face => Brain.validateGroup([...pieces, face.tile]));
                completions.set(partial, faces);
            }
            for (const face of faces) {
                wins[first].add(face);
                wins[second].add(face);
            }
        }
    }
    return wins.map(faces => [...faces].reduce((n, f) => n + f.count, 0));
}

// Compare the legal draws and discards. The deck and other racks are read-only.
function chooseMove(table) {
    const uid = table.currentTurn;
    const hand = table.players[uid].cards.filter(Boolean);
    const next = table.players[Engine.nextUid(table, uid)];
    const danger = new Map();
    const nextHand = next.cards.filter(Boolean);
    function allowsFinish(tile) {
        if (!tile || next.isBot) return false;
        const key = tile.val + "/" + tile.color;
        if (!danger.has(key)) danger.set(key, !!Brain.goOutTile(nextHand.concat(tile)));
        return danger.get(key);
    }
    const choices = table.turnPhase === "discard" ? [["held", null]] :
        [["deck", table.deck.at(-1)], ["discard", table.discard.at(-1)]].filter(([, tile]) => tile);
    let best = null;
    for (const [source, tile] of choices) {
        const rack = tile ? hand.concat(tile) : hand;
        const win = Brain.goOutTile(rack);
        if (win) return {source, drop:win, goOut:true};
        const stock = source === "deck" ? table.deck.slice(0, -1) : table.deck;
        const stockWinsForNext = allowsFinish(stock.at(-1));
        const outs = stockOuts(rack, stock);
        const pairs = new Map();
        function supportFor(a, b) {
            const key = [a.id, b.id].sort().join("|");
            if (!pairs.has(key)) pairs.set(key, stock.filter(draw => Brain.validateGroup([a, b, draw])).length);
            return pairs.get(key);
        }
        for (const [i, drop] of rack.entries()) {
            if (source === "discard" && drop === tile && table.deck.length) continue;
            const rest = rack.filter(t => t.id !== drop.id);
            const partition = Brain.bestPartition(rest);
            const stranded = partition.leftover;
            // Reward partially built groups in the unmelded rack. Tiles in the
            // stock still available to complete them are counted by physical copy.
            let support = 0;
            for (let i = 0; i < stranded.length; i++) {
                for (let j = 0; j < i; j++) {
                    support += supportFor(stranded[i], stranded[j]);
                }
            }
            const risk = stockWinsForNext || allowsFinish(drop);
            const score = 12 * stranded.length + 0.12 * partition.leftoverPoints - Math.min(10, support * 0.45);
            if (!best || Number(risk) < Number(best.risk) || (risk === best.risk &&
                (outs[i] > best.outs || (outs[i] === best.outs && score < best.score)))) {
                best = {source, drop, risk, outs:outs[i], score, goOut:false};
            }
        }
    }
    return best;
}

// This difficulty only looks at the bot's rack and the visible discard.
function basicMove(t) {
    const rack = t.players[t.currentTurn].cards.filter(Boolean);
    const pile = t.discard.at(-1);
    const held = t.turnPhase === "discard";
    const fromPile = !held && pile && (!t.deck.length || Brain.goOutTile([...rack,pile]));
    const source = held ? "held" : fromPile ? "discard" : "deck";
    const hand = held ? rack : [...rack,fromPile ? pile : t.deck.at(-1)];
    const win = Brain.goOutTile(hand);
    if (win) return {source, drop:win, goOut:true};
    const {leftover} = Brain.bestPartition(hand);
    const options = leftover.length ? leftover : hand;
    const drop = options.reduce((first,t) => Number(t.val) > Number(first.val) ? t : first);
    return {source,drop,goOut:false};
}

function matchup(t) {
    const seats = Object.values(t.players || {});
    if (t.type !== "rami" || t.clubId !== "main" || t.tournamentId || seats.length < 2 || seats.length > 4) return null;
    const count = seats.filter(p => p.isBot).length;
    const humans = seats.length - count;
    return count && humans ? {count,humans} : null;
}
function isClubGame(t) {
    return !!matchup(t) && !!t.players?.[t.currentTurn]?.isBot;
}
// One private record per committed turn, including reshuffles and the actual offered tiles.
function recordDecision(db, tx, tableId, table, plays, state, level, continuation = false) {
    const uid = table.currentTurn;
    const ref = db.doc(`admin/ramiReview/tables/${tableId}/turns/${table.turnStartedAt}_${uid}`);
    if (continuation) {
        tx.set(ref, {finishedAt:Date.now(),dropped:plays.dropped || null,winner:state.winner || null}, {merge:true});
        return;
    }
    tx.set(ref, {
        policy:level || "advanced", at:Date.now(), turnStartedAt:table.turnStartedAt, uid,
        phase:table.turnPhase, deck:table.deck || [], pile:table.discard || [],
        hands:Object.fromEntries(Object.entries(table.players).map(([id, p]) => [id, (p.cards || []).filter(Boolean)])),
        offeredStock:plays.offeredStock || null, source:plays.source || "held",
        drawn:plays.drawn || null, dropped:plays.dropped || null, winner:state.winner || null,
    });
}
module.exports = {chooseMove, basicMove, matchup, isClubGame, recordDecision};
