// A turn keeps the same delay across reconnects, scheduler passes and retries.
(function(root) {
  function fraction(key) {
    let n = 2166136261;
    for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 16777619);
    n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
    return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
  }
  function action(table) {
    if (table.type === 'rummikub') return 'pass';
    if (table.tournamentId || (table.clubId && table.clubId !== 'main')) return 'move';
    if (table.turnPhase === 'discard') return 'discard';
    const pile = table.discard?.length || 0;
    return !pile || (!table.deck?.length && pile === 1) ? 'forced-draw' : 'draw';
  }
  function due(table, kind = action(table)) {
    const start = Number(table.turnStartedAt) || 0;
    if (kind === 'pass' || kind === 'forced-draw') return start + 2000;

    // One deadline for the complete turn. Drawing, retrying or reconnecting
    // never starts a new thinking interval.
    const key = [table.currentTurn,start,table.type].join('|');
    const seconds = Number(table.players?.[table.currentTurn]?.missed) >= 2 ? 10 : Number(table.turnSeconds) || 40;
    const turnMs = Math.min(9000 + Math.round(6000*fraction(key)), Math.max(2000,seconds*1000-500));
    if (kind === 'draw') {
      const drawShare = 0.36 + 0.16*fraction(key+'|draw');
      return start + Math.round(turnMs*drawShare);
    }
    return start + turnMs;
  }
  const api = {action,due};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RamiBotPace = api;
})(typeof window === 'undefined' ? null : window);
