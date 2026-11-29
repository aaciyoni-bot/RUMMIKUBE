/* Row-local meld recognition. Layout changes never change the player's hand. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MeldLayout = api;
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';
  function partition(ids, tiles, validate) {
    const dp = Array(ids.length + 1);
    dp[ids.length] = {covered: 0, count: 0, groups: []};
    for (let i = ids.length - 1; i >= 0; i--) {
      const tail = dp[i + 1];
      let best = {covered: tail.covered, count: tail.count, groups: [{start:i,end:i+1,valid:false}, ...tail.groups]};
      for (let end = i + 3; end <= Math.min(ids.length, i + 13); end++) {
        const group = ids.slice(i, end).map(id => tiles[id]);
        if (group.some(t => !t) || !validate(group)) continue;
        const next = dp[end], covered = end - i + next.covered, count = next.count + 1;
        // Cover the most tiles; keep a valid long run intact on ties.
        if (covered > best.covered || (covered === best.covered && count <= best.count))
          best = {covered, count, groups:[{start:i,end,valid:true}, ...next.groups]};
      }
      dp[i] = best;
    }
    return dp[0].groups;
  }
  function recognize(slots, cols, tiles, validate) {
    const valid = Array(slots.length).fill(false), boundaries = Array(slots.length).fill(false), groups = [], combos = [];
    for (let base = 0; base < slots.length; base += cols) {
      const limit = Math.min(base + cols, slots.length);
      for (let start = base; start < limit;) {
        if (slots[start] == null) { start++; continue; }
        let end = start + 1;
        while (end < limit && slots[end] != null) end++;
        const parts = partition(slots.slice(start,end), tiles, validate);
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p], from = start + part.start, to = start + part.end;
          const ids = slots.slice(from, to);
          groups.push({start:from,end:to,ids,valid:part.valid});
          if (p > 0 && (part.valid || parts[p-1].valid)) boundaries[from] = true;
          if (part.valid) {
            for (let k = from; k < to; k++) valid[k] = true;
            const numbers = ids.map(id => tiles[id].val).filter(v => v !== '☻');
            const set = numbers.length > 0 && numbers.every(v => v === numbers[0]);
            combos.push({label:set ? (ids.length === 4 ? 'רביעייה' : 'שלישייה') : 'רצף', n:ids.length});
          }
        }
        start = end;
      }
    }
    return {valid,boundaries,groups,combos};
  }
  function separate(slots, cols, tiles, validate) {
    const out = slots.slice(), rec = recognize(slots,cols,tiles,validate);
    // Right-to-left insertion preserves earlier indices and existing spacing.
    for (let i = slots.length - 1; i > 0; i--) {
      if (!rec.boundaries[i]) continue;
      const limit = Math.min((Math.floor(i / cols) + 1) * cols, out.length);
      let gap = limit - 1;
      while (gap > i && out[gap] != null) gap--;
      if (gap <= i) continue; // A full row gets a visible boundary instead.
      out.splice(gap,1); out.splice(i,0,null);
    }
    return out.every((id,i) => id === slots[i]) ? slots : out;
  }
  function translateGroup(points, ids, dx, dy, width, height) {
    const selected = ids.map(id => points[id]);
    const clamp = (v,min,max) => Math.max(min,Math.min(max,v));
    const x = clamp(dx, width/2-Math.min(...selected.map(p=>p.x)), 1-width/2-Math.max(...selected.map(p=>p.x)));
    const y = clamp(dy, height/2-Math.min(...selected.map(p=>p.y)), 1-height/2-Math.max(...selected.map(p=>p.y)));
    return Object.fromEntries(ids.map(id=>[id,{x:points[id].x+x,y:points[id].y+y}]));
  }
  function freeGroups(points, width, height, tiles, validate) {
    const rows = [];
    const ids = Object.keys(points).sort((a,b)=>points[a].y-points[b].y || points[a].x-points[b].x);
    ids.forEach(id=>{
      const row=rows.find(line=>Math.abs(points[line[0]].y-points[id].y)<=height*.36);
      if(row)row.push(id);else rows.push([id]);
    });
    const melds=[];
    for(const row of rows){
      row.sort((a,b)=>points[a].x-points[b].x);
      let sequence=[];
      const flush=()=>{
        for(const part of partition(sequence,tiles,validate))if(part.valid)melds.push(sequence.slice(part.start,part.end));
        sequence=[];
      };
      for(const id of row){
        if(sequence.length && points[id].x-points[sequence[sequence.length-1]].x>width*1.28)flush();
        sequence.push(id);
      }
      flush();
    }
    return melds;
  }
  // Persist centers in viewport units. Older tables have placeholder x/y fields,
  // so only groups with a placement participate in the anchored pass.
  function sharedBoard(groups, width, height, tileWidth, tileHeight) {
    const boxes = new Map();
    if (width < 1 || height < 1) return {boxes, height};
    const margin = Math.min(4, width / 4);
    const space = 5;
    const groupHeight = Math.min(height, tileHeight + 8);
    const pinned = group => Number.isFinite(group.placement?.x) && Number.isFinite(group.placement?.y);
    const ordered = [...groups.filter(pinned), ...groups.filter(group => !pinned(group))];
    const clamp = (v,low,high) => Math.max(low, Math.min(high,v));
    let bottom = 0;
    for (const group of ordered) {
      const w = Math.min(width - 2 * margin, group.tiles.length * tileWidth + 8);
      const maxX = width - margin - w;
      const maxY = Math.max(0, height - groupHeight);
      const x = pinned(group) ? clamp(group.placement.x * width - w / 2, margin, maxX) : margin;
      const y = pinned(group) ? clamp(group.placement.y * height - groupHeight / 2, 0,
        maxY + groups.length * (groupHeight + space)) : 0;
      const occupied = [...boxes.values()];
      const fits = (left,top) => occupied.every(b =>
        left + w + space <= b.left || b.left + b.width + space <= left ||
        top + groupHeight + space <= b.top || b.top + b.height + space <= top);
      let bestX = x, bestY = y;
      if (!fits(x,y)) {
        const xs = new Set([x, margin, maxX]);
        const ys = new Set([y, 0, bottom + space]);
        for (const b of occupied) {
          xs.add(clamp(b.left + b.width + space, margin, maxX));
          xs.add(clamp(b.left - w - space, margin, maxX));
          ys.add(b.top + b.height + space);
          ys.add(Math.max(0, b.top - groupHeight - space));
        }
        let bestScore = Infinity;
        for (const top of ys) for (const left of xs) {
          const score = pinned(group) ? Math.hypot(left - x, top - y) : top * (width + 1) + left;
          if (score < bestScore && fits(left,top)) {
            bestX = left; bestY = top; bestScore = score;
          }
        }
      }
      boxes.set(group.id, {left:bestX, top:bestY, width:w, height:groupHeight});
      bottom = Math.max(bottom, bestY + groupHeight);
    }
    return {boxes, height:Math.max(height, bottom)};
  }
  return {recognize,separate,translateGroup,freeGroups,sharedBoard};
});
