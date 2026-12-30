// Ranges in the connectivity report use offsets from the least significant end.
function traceBitRanges(page, netID, start, end) {
  const links = new Map();
  const add = (net, range, target, targetRange) => {
    if (!links.has(net)) links.set(net, []);
    links.get(net).push({lo:range.right, hi:range.left, target, offset:targetRange.right - range.right});
  };
  for (const link of page.mappings) {
    add(link.from, link.fromOffsets, link.to, link.toOffsets);
    add(link.to, link.toOffsets, link.from, link.fromOffsets);
  }
  const ranges = new Map();
  const queue = [[netID, Math.min(start,end), Math.max(start,end)]];
  for (let i = 0; i < queue.length; i++) {
    const [id, lo, hi] = queue[i];
    const old = ranges.get(id) || [];
    if (old.some(([min,max]) => lo >= min && hi <= max)) continue;
    const merged = [];
    for (const [min,max] of [...old, [lo,hi]].sort((a,b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (!last || last[1] + 1 < min) merged.push([min,max]);
      else last[1] = Math.max(last[1],max);
    }
    ranges.set(id, merged);
    for (const link of links.get(id) || []) {
      const overlapStart = Math.max(lo,link.lo), overlapEnd = Math.min(hi,link.hi);
      if (overlapStart <= overlapEnd) queue.push([link.target,overlapStart + link.offset,overlapEnd + link.offset]);
    }
  }
  return ranges;
}

function portOffsets(signal, value) {
  if (!signal.width) return null;
  const left = signal.range?.left ?? signal.width - 1;
  const right = signal.range?.right ?? 0;
  const range = /^\s*\[?\s*(-?\d+)\s*(?::\s*(-?\d+)\s*)?\]?\s*$/.exec(value);
  if (!range) return null;
  const first = Number(range[1]), last = Number(range[2] ?? range[1]);
  if ([first,last].some(bit => bit < Math.min(left,right) || bit > Math.max(left,right))) return null;
  return [Math.abs(first - right), Math.abs(last - right)];
}
