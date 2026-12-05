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
    if (table.turnPhase === 'discard') return 'discard';
    const pile = table.discard?.length || 0;
    return !pile || (!table.deck?.length && pile === 1) ? 'forced-draw' : 'draw';
  }
  function due(table, kind = action(table)) {
    const start = Number(table.turnStartedAt) || 0;
    const afterDraw = kind === 'discard' && Number(table.botDrewAt) >= start && table.botDrewAt;
    const anchor = afterDraw || start;
    const quick = kind === 'pass' || kind === 'forced-draw';
    const sample = fraction([table.currentTurn,start,table.type,kind].join('|'));
    const duration = quick ? 1700 + 700*sample : 5000 + 10000*sample;
    const seconds = Number(table.players?.[table.currentTurn]?.missed) >= 2 ? 10 : Number(table.turnSeconds) || 40;
    const reserve = kind === 'draw' || kind === 'forced-draw' ? Math.min(5000,seconds*400) : 750;
    const budget = start + seconds*1000 - reserve - anchor;
    // Give a late-arriving draw its own visible pause even after a disconnected clock.
    return anchor + Math.round(Math.min(duration,Math.max(1700,budget)));
  }
  const api = {action,due};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.RamiBotPace = api;
})(typeof window === 'undefined' ? null : window);
