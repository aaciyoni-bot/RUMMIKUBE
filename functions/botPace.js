// All turn drivers derive the same delay from the turn identity.
(function(root) {
  function fraction(key) {
    let n = 2166136261;
    for (let i = 0; i < key.length; i++) n = Math.imul(n ^ key.charCodeAt(i), 16777619);
    n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
    return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
  }
  function action(table) {
    if (table.type === 'rummikub' || table.tournamentId || (table.clubId && table.clubId !== 'main')) return 'move';
    return table.turnPhase === 'discard' ? 'discard' : 'draw';
  }
  function due(table, kind = action(table)) {
    const start = Number(table.turnStartedAt) || 0;
    const key = [table.currentTurn, start, table.type].join('|');
    const duration = 9000 + Math.round(2000 * fraction(key));
    const draw = kind === 'draw' || kind === 'forced-draw';
    return start + (draw ? Math.round(duration * (0.36 + 0.16 * fraction(key + '|draw'))) : duration);
  }
  const api = {action,due};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RamiBotPace = api;
})(typeof window === 'undefined' ? null : window);
