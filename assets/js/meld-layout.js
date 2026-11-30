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
  // Holding may collect an unfinished pair without counting it as a meld.
  function heldShelfGroup(slots, columns, tiles, layout, index) {
    const meld = layout.groups.find(g => g.valid && g.start <= index && index < g.end);
    if (meld) return meld;
    const tile = tiles[slots[index]];
    if (!tile || tile.val === '☻') return null;
    const first = index - index % columns, end = Math.min(first + columns,slots.length);
    const loose = i => i >= first && i < end && slots[i] != null && !layout.valid[i] && tiles[slots[i]];
    let left = index, right = index + 1;
    while (loose(left-1)?.val === tile.val) left--;
    while (loose(right)?.val === tile.val) right++;
    if (right-left > 1) return {start:left,end:right};
    for (const i of [index-1,index+1]) {
      const other = loose(i);
      if (!other || other.color !== tile.color || other.val === '☻') continue;
      const distance = Math.abs(Number(tile.val)-Number(other.val));
      if (distance === 1 || distance === 12) return {start:Math.min(index,i),end:Math.max(index,i)+1};
    }
    return null;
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
  function moveOnShelves(slots, fromIndex, count, toIndex, columns) {
    if (!Array.isArray(slots) || ![fromIndex, count, toIndex, columns].every(Number.isSafeInteger)) return slots;
    if (columns < 1 || count < 1 || fromIndex < 0 || fromIndex >= slots.length || toIndex < 0 || toIndex >= slots.length) return slots;

    const sourceRowEnd = Math.min(slots.length, fromIndex - fromIndex % columns + columns);
    const targetRowStart = toIndex - toIndex % columns;
    const targetRowEnd = Math.min(slots.length, targetRowStart + columns);
    if (count > sourceRowEnd - fromIndex || count > targetRowEnd - targetRowStart) return slots;
    const target = Math.min(toIndex, targetRowEnd - count);
    if (target === fromIndex) return slots;

    const ids = new Set();
    for (const id of slots) {
      if (id == null) continue;
      if (!(typeof id === 'string' && id.length > 0) && !Number.isSafeInteger(id)) return slots;
      if (ids.has(id)) return slots;
      ids.add(id);
    }
    const displaced = [];
    for (let offset = 0; offset < count; offset++) {
      if (slots[fromIndex + offset] == null) return slots;
      const cell = target + offset;
      if (cell < fromIndex || cell >= fromIndex + count) displaced.push(slots[cell]);
    }
    // Overlapping moves can vacate fewer cells than the number of tiles moved.
    // Move only the uncovered occupants back into the vacated cells, in order.
    const result = slots.slice();
    let nextDisplaced = 0;
    for (let offset = 0; offset < count; offset++) {
      const source = fromIndex + offset;
      if (source < target || source >= target + count) result[source] = displaced[nextDisplaced++];
      result[target + offset] = slots[source];
    }
    return result;
  }
  // Insert at the chosen edge of a tile, opening the nearest space on this shelf.
  function insertOnShelf(slots, from, target, columns, after = false) {
    if (!Array.isArray(slots) || ![from, target, columns].every(Number.isSafeInteger) ||
        columns < 1 || from < 0 || from >= slots.length || target < 0 || target >= slots.length ||
        slots[from] == null || from === target) return slots;
    const result = slots.slice();
    const moving = result[from];
    result[from] = null;
    if (result[target] == null) {
      result[target] = moving;
      return result;
    }
    const first = target - target % columns;
    const end = Math.min(first + columns, result.length);
    const boundary = target + (after ? 1 : 0);
    let left = boundary - 1, right = boundary;
    while (left >= first && result[left] != null) left--;
    while (right < end && result[right] != null) right++;
    if (left < first && right === end) {
      // A full destination shelf can use the newly vacated source cell for an end tile.
      if (boundary - first > end - boundary) left = first;
      else right = end - 1;
      result[from] = result[left >= first ? left : right];
    }
    if (left >= first && (right >= end || boundary - 1 - left < right - boundary)) {
      result.copyWithin(left, left + 1, boundary);
      result[boundary - 1] = moving;
    } else {
      result.copyWithin(boundary + 1, boundary, right);
      result[boundary] = moving;
    }
    return result;
  }
  // A run's joker has a position on the shelf. The hand validator also accepts
  // unordered tiles, so validation alone cannot tell which number it represents.
  function matchesJoker(group, index, moving, tiles, validate, atJoker) {
    const meld = group.map((id,i) => i === index ? moving : tiles[id]);
    if (!validate(meld)) return false;
    const natural = meld.filter(t => t.val !== '☻');
    if (atJoker && natural.every(t => t.val === moving.val) && meld.length <= 4 &&
        new Set(natural.map(t => t.color)).size === natural.length) return true;
    if (natural.length < 2 || natural.some(t => t.color !== moving.color)) return false;
    // 1 can sit at the low end or directly after 13.
    const anchors = Number(moving.val) === 1 ? [1,14] : [Number(moving.val)];
    return anchors.some(anchor => [1,-1].some(step => meld.every((t,i) => {
      const n = anchor + step * (i - index);
      return n >= 1 && n <= 14 && (t.val === '☻' || Number(t.val) === (n === 14 ? 1 : n));
    })));
  }

  function arrangeOnShelf(slots, from, target, columns, after, tiles, groups, validate) {
    const moving = tiles[slots[from]];
    const group = groups.find(g => g.valid && target >= g.start && target < g.end);
    if (!moving || moving.val === '☻' || !group || from === target)
      return insertOnShelf(slots,from,target,columns,after);

    const ids = group.ids.filter(id => id !== slots[from]);
    const neighbor = target + (after ? 1 : -1);
    const jokers = ids.filter(id => tiles[id].val === '☻');
    const candidates = [...new Set([slots[target],slots[neighbor],...jokers])].filter(id => jokers.includes(id));
    for (const joker of candidates) {
      const index = ids.indexOf(joker);
      if (ids.length < 3 || !matchesJoker(ids,index,moving,tiles,validate,
          joker === slots[target] || joker === slots[neighbor])) continue;
      const result = slots.slice();
      result[from] = null;
      result.fill(null,group.start,group.end);
      ids[index] = slots[from];
      ids.forEach((id,i) => { result[group.start+i] = id; });
      // Keep the released joker visibly free, even when the source was directly
      // beside the run. Prefer its vacated slot when both neighbours are clear.
      const free = i => result[i] == null &&
        (i % columns === 0 || result[i-1] == null) &&
        ((i+1) % columns === 0 || result[i+1] == null);
      let dest = free(from) ? from : result.findIndex((_,i) => free(i));
      if (dest < 0) {
        dest = result.length;
        result.push(...Array(columns).fill(null));
      }
      result[dest] = joker;
      return result;
    }
    return insertOnShelf(slots,from,target,columns,after);
  }

  // Each block is an ordered list of IDs. Prefer its requested gap; omit
  // optional gaps from the end first when keeping them would add a shelf.
  function packShelves(blocks, columns, capacity) {
    const gaps = blocks.map(block => block.gap ?? 1);
    function place() {
      const result = [];
      for (const [index,block] of blocks.entries()) {
        if (!block.ids.length) continue;
        let start = result.length;
        const col = start % columns;
        if (block.nextShelf && gaps[index] > 0 && col) start += columns - col;
        else if (block.gap != null || col) start += gaps[index];
        const remainder = start % columns;
        if (block.keep !== false && block.ids.length <= columns && remainder && remainder + block.ids.length > columns) {
          start += columns - remainder;
        }
        while (result.length < start) result.push(null);
        result.push(...block.ids);
      }
      return result;
    }
    let result = place();
    for (let i = gaps.length - 1; result.length > capacity && i >= 0; i--) {
      if (!gaps[i]) continue;
      gaps[i] = 0;
      result = place();
    }
    const length = Math.max(capacity, Math.ceil(result.length / columns) * columns);
    while (result.length < length) result.push(null);
    return result;
  }
  function reflowShelves(slots, oldColumns, columns, capacity, tiles, validate) {
    const blocks = [];
    let end = 0;
    for (const group of recognize(slots,oldColumns,tiles,validate).groups) {
      const empty = group.start - end;
      const gap = Math.floor(empty / oldColumns) * columns + Math.min(empty % oldColumns, columns - 1);
      blocks.push({ids:group.ids, gap, keep:group.valid});
      end = group.end;
    }
    return packShelves(blocks,columns,capacity);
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
  // Measure whole melds, including the group's border and padding. The same
  // rectangles drive painting and hit testing. Never reorder stones within a meld.
  function fitSharedBoard(groups, width, height, baseWidth, baseHeight) {
    if (!width || !height || !groups.length) return {boxes:new Map(), height, width, scale:1};
    const margin = 4, gap = 5;
    const ordered = [...groups].sort((a,b) => b.tiles.length - a.tiles.length);
    const minScale = Math.min(1, 24 / baseWidth);
    const widest = ordered[0].tiles.length;
    function pack(scale) {
      const stone = baseWidth * scale, rowHeight = Math.ceil(baseHeight * scale) + 8;
      const contentWidth = Math.max(width, 2 * margin + Math.ceil(widest * stone) + 8);
      const rows = [], boxes = new Map();
      for (const group of ordered) {
        const w = Math.ceil(group.tiles.length * stone) + 8;
        let row = rows.findIndex(end => end + w <= contentWidth - margin);
        if (row < 0) { row = rows.length; rows.push(margin); }
        boxes.set(group.id, {left:rows[row], top:row * (rowHeight + gap), width:w, height:rowHeight});
        rows[row] += w + gap;
      }
      return {boxes, width:contentWidth, height:Math.max(height, rows.length * (rowHeight + gap) - gap), scale};
    }
    // A fixed set of scale steps avoids size oscillation during dragging or resize.
    let layout;
    for (let step = 0; ; step++) {
      const scale = Math.max(minScale, (100 - 4 * step) / 100);
      layout = pack(scale);
      if ((layout.width <= width && layout.height <= height) || scale === minScale) break;
    }
    if (groups.some(g => Number.isFinite(g.placement?.x) && Number.isFinite(g.placement?.y))) {
      const anchored = sharedBoard(groups, layout.width, height, baseWidth * layout.scale,
        Math.ceil(baseHeight * layout.scale));
      if (anchored.height <= layout.height && height >= Math.ceil(baseHeight * layout.scale) + 8)
        return {...layout, boxes:anchored.boxes};
    }
    return layout;
  }
  return {recognize,heldShelfGroup,separate,moveOnShelves,insertOnShelf,arrangeOnShelf,packShelves,reflowShelves,sharedBoard,fitSharedBoard};
});
