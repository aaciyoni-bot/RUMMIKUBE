// Temporary club test speed. Both stages share the server's turn-start timestamp.
(function(root) {
  function action(table) {
    if (table.type === 'rummikub' || table.tournamentId || (table.clubId && table.clubId !== 'main')) return 'move';
    return table.turnPhase === 'discard' ? 'discard' : 'draw';
  }
  function due(table, kind = action(table)) {
    const start = Number(table.turnStartedAt) || 0;
    return start + (kind === 'draw' || kind === 'forced-draw' ? 800 : 2000);
  }
  const api = {action,due};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RamiBotPace = api;
})(typeof window === 'undefined' ? null : window);
