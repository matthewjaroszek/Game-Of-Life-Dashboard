// Loads the files written by prep_data.py into typed arrays.
const Data = (() => {
  async function fetchText(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.text();
  }

  // Numeric CSV parts (same header) -> {col: Float64Array, length}.
  function parseNumeric(texts) {
    let header = null;
    const lines = [];
    for (const t of texts) {
      const ls = t.split('\n');
      const h = ls.shift().trim().split(',');
      header = header || h;
      for (const l of ls) if (l.trim()) lines.push(l);
    }
    header = header || [];
    const cols = header.map(() => new Float64Array(lines.length));
    let row = 0;
    for (const l of lines) {
      const f = l.split(',');
      if (f.length !== header.length) continue;
      for (let j = 0; j < f.length; j++) cols[j][row] = +f[j];
      row++;
    }
    const out = { length: row };
    header.forEach((h, j) => { out[h] = cols[j].subarray(0, row); });
    return out;
  }

  // General CSV (quoted fields allowed) -> array of objects.
  function parseCSV(text) {
    const rows = [];
    let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(f); f = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(f); f = '';
        if (row.length > 1 || row[0] !== '') rows.push(row);
        row = [];
      } else f += ch;
    }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    const head = rows.shift() || [];
    return rows.map(r => Object.fromEntries(head.map((h, j) => [h, r[j] ?? ''])));
  }

  async function load(onProgress = () => {}) {
    const meta = JSON.parse(await fetchText('data/meta.json'));
    const files = [...meta.run_files, ...meta.grid_files, 'cells.csv', 'objects.csv'];
    let done = 0;
    const get = async f => { const t = await fetchText(`data/${f}`); onProgress(++done / files.length); return t; };
    const [runTexts, gridTexts, cellsText, objText] = await Promise.all([
      Promise.all(meta.run_files.map(get)),
      Promise.all(meta.grid_files.map(get)),
      get('cells.csv'),
      get('objects.csv'),
    ]);
    const runs = parseNumeric(runTexts);       // s, d, t, g (sorted by g)
    const grid = parseNumeric(gridTexts);      // s, d, o, r, c
    const cells = parseNumeric([cellsText]);   // s, d, objs
    const objects = parseCSV(objText).map(o => ({
      i: +o.i, apgcode: o.apgcode, kind: o.kind, period: +o.period || 1, dx: +o.dx || 0, dy: +o.dy || 0,
      speed: o.speed, direction: o.direction, min_pop: +o.min_pop, max_pop: +o.max_pop,
      bbox_w: +o.bbox_w, bbox_h: +o.bbox_h, runs: +o.runs, count: +o.count,
      remained: +o.remained, escaped: +o.escaped, rle: o.rle,
    }));
    objects.sort((a, b) => a.i - b.i);
    return { meta, runs, grid, cells, objects };
  }

  return { load };
})();
