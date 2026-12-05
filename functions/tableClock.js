"use strict";

const {createHash} = require("node:crypto");
const OpenRules = require("./rummyEngine");
const Solver = require("./rummySolver");
const Closed = require("./ramiEngine");
const Brain = require("./ramiBrain");
const closedBot = Brain.create({});

function deadline(table, now) {
  if (table.clubId !== "main" || table.phase !== "playing" || table.tournamentId ||
      !["rami", "rummikub"].includes(table.type)) return null;
  const players = Object.values(table.players || {});
  const player = table.players?.[table.currentTurn];
  if (players.length < 2 || !player || player.out ||
      (table.type === "rummikub" && !players.some(p => p.isBot))) return null;
  const start = Number(table.turnStartedAt);
  if (!Number.isFinite(start) || start <= 0 || start > now) return null;
  if (table.freshReq && now - Number(table.freshReq.at || 0) < 40000) return null;
  if (player.isBot) return require("./botPace").due(table);
  if (table.type === "rummikub") {
    const seconds = Number(player.missed) >= 2 ? 10 : Number(table.turnSeconds) || 60;
    return start + (seconds + 6) * 1000;
  }
  const bonus = Number(player.tbBonusAt) === start ? Math.max(0, Number(player.tbBonus) || 0) : 0;
  return start + ((Number(table.turnSeconds) || 40) + bonus + 5) * 1000;
}

function boardIsValid(board, validateGroup) {
  return Array.isArray(board) && board.every(group => Array.isArray(group?.tiles) && validateGroup(group.tiles));
}

function sameInventory(a, b) {
  const key = tiles => tiles.filter(Boolean).map(t => JSON.stringify([t.id, t.val, t.color])).sort();
  const x = key(a), y = key(b);
  return x.length === y.length && x.every((value, i) => value === y[i]);
}

function inventoryIsPlayable(table, players, tiles) {
  if (tiles.length > 106 || tiles.some(t => !t || typeof t.id !== "string" || !t.id)) return false;
  if (new Set(tiles.map(t => t.id)).size !== tiles.length) return false;
  const faces = new Map();
  for (const tile of tiles) {
    const joker = tile.val === "☻";
    if (!joker && (!Closed.COLORS.includes(tile.color) || !Number.isInteger(tile.val) || tile.val < 1 || tile.val > 13)) return false;
    const face = joker ? "joker" : tile.val + "/" + tile.color;
    const count = (faces.get(face) || 0) + 1;
    if (count > 2) return false;
    faces.set(face, count);
  }
  if (tiles.length === 106) return true;

  // A closed-table surrender removes the departing player's entire rack from
  // play. Accept that state only when the missing count and every
  // remaining rack are consistent with a normal departure.
  if (table.type !== "rami") return false;
  const seats = Object.entries(players);
  const capacity = Number(table.maxPlayers);
  const vacant = capacity - seats.length;
  const missing = 106 - tiles.length;
  const departures = Math.floor(missing / 14);
  if (!Number.isInteger(capacity) || capacity > 4 || seats.length < 2 ||
      departures < 1 || departures > vacant || missing > 15 * departures) return false;
  return seats.every(([uid, player]) => {
    const hasDrawn = uid === table.currentTurn && table.turnPhase === "discard" && !table.settlePending;
    return (player.cards || []).filter(Boolean).length === (hasDrawn ? 15 : 14);
  });
}

function planOpenTurn(table, savedRack, {validateGroup, groupPoints, firstMeldMin}) {
  const uid = table.currentTurn;
  const player = table.players[uid];
  const observed = {board:table.board || [], rack:savedRack};
  const options = {hasDropped:!!player.hasDropped, groupPoints, firstMeldMin};
  const validMove = (old, next) => boardIsValid(next.board, validateGroup) &&
    OpenRules.validateMove(old.board, old.rack, next.board, next.rack, options).ok;
  let base = observed;
  if (!table.srvAuth && Array.isArray(table.turnSnapBoard) && Array.isArray(table.turnSnapRack) &&
      table.turnSnapRack.some(Boolean)) {
    const snapshot = {board:table.turnSnapBoard, rack:table.turnSnapRack};
    const flatten = state => [...OpenRules.boardTiles(state.board), ...state.rack];
    if (!boardIsValid(snapshot.board, validateGroup) || !sameInventory(flatten(snapshot), flatten(observed))) return null;
    base = snapshot;
  }
  if (!observed.rack.some(Boolean) && observed.board.length && boardIsValid(observed.board, validateGroup)) {
    // A winning move may already have been committed by a client that then disconnected.
    if (!table.srvAuth && !validMove(base, observed)) return null;
    return {kind:"won", ...observed};
  }
  if (!player.isBot && base !== observed && validMove(base, observed)) return {kind:"move", ...observed};
  if (!boardIsValid(base.board, validateGroup)) return null;

  if (player.isBot) {
    const boardTiles = player.hasDropped ? OpenRules.boardTiles(base.board) : [];
    const result = Solver.solve(boardTiles, base.rack.filter(Boolean));
    if (result?.placed.length) {
      const ids = new Set(result.placed.map(t => t.id));
      const groups = result.groups.map((tiles,index) => ({id:`clock-${table.turnStartedAt}-${index}`, x:50, y:50, tiles}));
      const next = {
        rack:base.rack.map(t => t && ids.has(t.id) ? null : t),
        board:player.hasDropped ? groups : [...base.board, ...groups],
      };
      if (validMove(base, next)) return {kind:next.rack.some(Boolean) ? "move" : "won", ...next};
    }
  }

  const deck = [...(table.deck || [])];
  const tile = deck.pop();
  const rack = [...base.rack];
  if (tile) {
    const slot = rack.indexOf(null);
    if (slot < 0) rack.push(tile); else rack[slot] = tile;
    return {kind:"pass", board:base.board, rack, deck, emptyPasses:null};
  }
  // A full pass around the table with an empty stock and no tile played is a draw.
  const signature = OpenRules.boardTiles(base.board).map(t => t.id).sort().join("|");
  const prior = table.clockEmptyPasses;
  const passed = new Set(prior?.signature === signature ? prior.uids : []);
  passed.add(uid);
  const stuck = Object.keys(table.players).every(key => passed.has(key));
  return {kind:stuck ? "draw" : "pass", board:base.board, rack, deck, emptyPasses:{signature, uids:[...passed]}};
}

function fingerprint(tiles) {
  return createHash("sha256").update(tiles.map(t => t.id).sort().join("|")).digest("hex");
}

function planClosedTurn(table, cards, reshuffles = 0, fullInfo = false, step = {}) {
  const uid = table.currentTurn;
  const player = table.players[uid];
  const state = {
    phase:"playing", currentTurn:uid, players:{...table.players, [uid]:{...player,cards:cards.filter(Boolean)}},
    turnPhase:table.turnPhase === "discard" ? "discard" : "draw",
    drawnThisTurn:table.turnPhase === "discard", deck:[...(table.deck || [])], discard:[...(table.discard || [])], reshuffles,
  };
  const plays = {};
  if (player.isBot) {
    const hand = state.players[uid].cards;
    if (fullInfo && state.turnPhase === "draw" && !state.deck.length) Closed.reshuffleIfNeeded(state);
    const policy = require("./ramiFullInfo");
    const saved = step.plannedId && hand.find(tile => tile.id === step.plannedId);
    const known = saved ? {drop:saved} : fullInfo === "basic" ? policy.basicMove(state) : fullInfo ? policy.chooseMove(state) : null;
    const ctx = {hand, discard:state.discard, players:Brain.publicHistory(table.players), me:uid, budgetMs:650};
    if (state.turnPhase === "draw") {
      const top = state.discard.at(-1);
      const take = top && (!state.deck.length && state.discard.length === 1 || (known ? known.source === "discard" : closedBot.decideDraw(ctx).take === "discard"));
      plays.source = take ? "discard" : "deck";
      plays.offeredStock = state.deck.at(-1) || null;
      Closed.applyDraw(state, uid, plays.source);
      plays.drawn = state.players[uid].cards.at(-1);
      if (take) plays.picked = top; else if (top) plays.passed = top;
    }
    if (state.phase === "playing") {
      const turnHand = state.players[uid].cards;
      const choice = known || closedBot.decideDiscard(ctx, turnHand);
      if (step.oneAction && plays.drawn) {
        plays.plannedId = (choice?.drop || turnHand[0]).id;
        return {state, plays};
      }
      plays.dropped = choice?.drop || turnHand[0];
      if (Closed.canGoOut(turnHand, plays.dropped.id)) Closed.applyGoOut(state, uid, plays.dropped.id);
      else Closed.applyDiscard(state, uid, plays.dropped.id);
    }
  } else {
    plays.dropped = Closed.applyTimeout(state).dropped;
  }
  return {state, plays};
}

module.exports = {deadline, planOpenTurn, planClosedTurn, boardIsValid, inventoryIsPlayable, fingerprint};
