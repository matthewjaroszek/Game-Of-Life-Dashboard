// Tiny Game of Life helpers for drawing objects (RLE parsing + one-step update on a sparse set).
const Life = (() => {
  const OFF = 32768, W = 65536;
  const key = (x, y) => (x + OFF) * W + (y + OFF);
  const kx = k => Math.floor(k / W) - OFF;
  const ky = k => (k % W) - OFF;

  // RLE body ("2o$2o!") -> [[x, y], ...]
  function parseRLE(rle) {
    const cells = [];
    let x = 0, y = 0, n = '';
    for (const ch of String(rle).trim()) {
      if (ch >= '0' && ch <= '9') { n += ch; continue; }
      const k = n ? parseInt(n, 10) : 1;
      n = '';
      if (ch === 'b') x += k;
      else if (ch === 'o') { for (let i = 0; i < k; i++) cells.push([x + i, y]); x += k; }
      else if (ch === '$') { y += k; x = 0; }
      else if (ch === '!') break;
    }
    return cells;
  }

  function toSet(cells) { const s = new Set(); for (const [x, y] of cells) s.add(key(x, y)); return s; }
  function toList(set) { const out = []; for (const k of set) out.push([kx(k), ky(k)]); return out; }

  function step(set) {
    const counts = new Map();
    for (const k of set) {
      const x = kx(k), y = ky(k);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (dx || dy) { const n = key(x + dx, y + dy); counts.set(n, (counts.get(n) || 0) + 1); }
      }
    }
    const next = new Set();
    for (const [k, c] of counts) if (c === 3 || (c === 2 && set.has(k))) next.add(k);
    return next;
  }

  function bbox(cells) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of cells) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    return cells.length ? { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 } : { x0: 0, y0: 0, x1: 0, y1: 0, w: 0, h: 0 };
  }

  return { parseRLE, toSet, toList, step, bbox };
})();
