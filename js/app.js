// Dashboard: filters -> graphs, summary, object list, object viewer.

// ---------------------------------------------------------------- settings (change these)
const DENSITY_BARS = 16;       // bars in the density chart (width scales with the filter range)
const SIZE_BARS = 14;          // max bars in the size chart (fewer if the range has fewer sizes)
const HEAT_DENSITY_BINS = 16;  // heatmap columns
const HEAT_SIZE_BINS = 14;     // heatmap rows (max; fewer if the range has fewer sizes)
const HEAT_MIN_RUNS = 10;      // heatmap cells with fewer runs are greyed out
const ROW_H = 52;              // object list row height (px)
const THUMB = 44;              // thumbnail size (px)
const THUMB_PAD = 4;           // padding inside a thumbnail (px)
const GENS_PER_SEC = 6;        // viewer animation speed
const VIEW_PAD = 1;            // cells of padding around still lifes / oscillators in the viewer
const VIEW_MAX_CELL = 28;      // largest cell size in the viewer (px)
const SHIP_SPAN = 8;           // ship field is about this many ship-lengths across

const KIND = {
  still: { label: 'Still life', color: '#7cc7ff' },
  osc: { label: 'Oscillator', color: '#ffb35c' },
  ship: { label: 'Ship', color: '#ff6f91' },
};

// ---------------------------------------------------------------- state
const S = {
  meta: null, runs: null, grid: null, cells: null, objects: [],
  dbin: null,                         // per-run density bin
  sLo: 0, sHi: 0, bLo: 0, bHi: 0,      // filter: sizes inclusive, density bins [bLo, bHi)
  tab: 'all', mode: 'list', sel: null,
  res: null,                          // last computed result
  shapes: new Map(),                  // object index -> {cells, box}
};
const $ = id => document.getElementById(id);
const fmtInt = n => Math.round(n).toLocaleString('en-US');
const dens = b => S.meta.density_min + b * S.meta.density_step;
const fmtD = v => v.toFixed(2);

// ---------------------------------------------------------------- dual sliders
function dualSlider(el, min, max, step, onInput) {
  const [a, b] = el.querySelectorAll('input');
  const fill = document.createElement('div');
  fill.className = 'fill';
  el.prepend(fill);
  for (const i of [a, b]) { i.min = min; i.max = max; i.step = step; }
  const paint = () => {
    const lo = +a.value, hi = +b.value, span = max - min || 1;
    fill.style.left = `${((lo - min) / span) * 100}%`;
    fill.style.width = `${((hi - lo) / span) * 100}%`;
    a.style.zIndex = lo > max - (max - min) * 0.1 ? 3 : 2;   // keep the low thumb grabbable at the far right
  };
  const fix = which => () => {
    if (+a.value > +b.value) { if (which === a) a.value = b.value; else b.value = a.value; }
    paint();
    onInput(+a.value, +b.value);
  };
  a.addEventListener('input', fix(a));
  b.addEventListener('input', fix(b));
  return {
    set(lo, hi) { a.value = lo; b.value = hi; paint(); },
  };
}

// ---------------------------------------------------------------- compute everything for the filter
function compute() {
  const { runs, meta } = S;
  const nT = meta.settle_types.length;
  const { sLo, sHi, bLo, bHi } = S;
  const dLo = dens(bLo), dHi = dens(bHi), dSpan = dHi - dLo || 1;
  const nS = sHi - sLo + 1;
  const nSize = Math.min(SIZE_BARS, nS), nHS = Math.min(HEAT_SIZE_BINS, nS);

  const typeCount = new Float64Array(nT);
  const dBars = Array.from({ length: DENSITY_BARS }, () => new Float64Array(nT));
  const sBars = Array.from({ length: nSize }, () => new Float64Array(nT));
  const heatN = new Int32Array(nHS * HEAT_DENSITY_BINS);
  const cellOf = new Int32Array(runs.length).fill(-1);
  let n = 0;

  const S_ = runs.s, D = runs.d, T = runs.t, dbin = S.dbin;
  for (let i = 0; i < runs.length; i++) {
    const s = S_[i], b = dbin[i];
    if (s < sLo || s > sHi || b < bLo || b >= bHi) continue;
    const t = T[i];
    n++;
    typeCount[t]++;
    const x = Math.min(DENSITY_BARS - 1, Math.max(0, Math.floor(((D[i] - dLo) / dSpan) * DENSITY_BARS)));
    dBars[x][t]++;
    sBars[Math.floor(((s - sLo) * nSize) / nS)][t]++;
    const hx = Math.min(HEAT_DENSITY_BINS - 1, Math.max(0, Math.floor(((D[i] - dLo) / dSpan) * HEAT_DENSITY_BINS)));
    const hy = Math.floor(((s - sLo) * nHS) / nS);
    const cell = hy * HEAT_DENSITY_BINS + hx;
    heatN[cell]++;
    cellOf[i] = cell;
  }

  // medians: runs are sorted by settle gen, so walk once and pick the middle element(s)
  const G = runs.g;
  const seen = new Int32Array(heatN.length), lowV = new Float64Array(heatN.length), med = new Float64Array(heatN.length);
  let all = 0, allLow = 0, allMed = 0, sum = 0;
  for (let i = 0; i < runs.length; i++) {
    const c = cellOf[i];
    if (c < 0) continue;
    const g = G[i];
    sum += g;
    const k = seen[c]++, m = heatN[c];
    if (k === (m - 1) >> 1) lowV[c] = g;
    if (k === m >> 1) med[c] = (lowV[c] + g) / 2;
    if (all === (n - 1) >> 1) allLow = g;
    if (all === n >> 1) allMed = (allLow + g) / 2;
    all++;
  }

  // objects in range
  const nO = S.objects.length;
  const oRuns = new Float64Array(nO), oCount = new Float64Array(nO);
  const gr = S.grid;
  for (let i = 0; i < gr.length; i++) {
    const s = gr.s[i], b = gr.d[i];
    if (s < sLo || s > sHi || b < bLo || b >= bHi) continue;
    const o = gr.o[i];
    oRuns[o] += gr.r[i];
    oCount[o] += gr.c[i];
  }
  let objs = 0;
  const ce = S.cells;
  for (let i = 0; i < ce.length; i++) {
    const s = ce.s[i], b = ce.d[i];
    if (s >= sLo && s <= sHi && b >= bLo && b < bHi) objs += ce.objs[i];
  }

  // labels
  const sizeLabel = (i, nb) => {
    const a = sLo + Math.ceil((i * nS) / nb), z = sLo + Math.ceil(((i + 1) * nS) / nb) - 1;
    return a === z ? `${a}` : `${a}–${z}`;
  };
  const dEdge = i => dLo + (i / DENSITY_BARS) * dSpan;

  S.res = {
    n, typeCount, sum, median: n ? allMed : null, objs, oRuns, oCount,
    dBars: dBars.map((c, i) => ({ label: `${fmtD(dEdge(i))}–${fmtD(dEdge(i + 1))}`, n: c.reduce((a, b) => a + b, 0), counts: c })),
    sBars: sBars.map((c, i) => ({ label: sizeLabel(i, nSize), n: c.reduce((a, b) => a + b, 0), counts: c })),
    heat: { nHS, heatN, med, sizeLabel: i => sizeLabel(i, nHS) },
    dLo, dHi,
  };
}

// ---------------------------------------------------------------- graphs
function drawCharts() {
  const R = S.res, M = S.meta;
  const types = M.settle_types, colors = M.settle_colors;
  const dTicks = [0, .25, .5, .75, 1].map(at => ({ at, text: fmtD(R.dLo + at * (R.dHi - R.dLo)) }));
  Charts.stacked($('c-density'), { bins: R.dBars, types, colors, ticks: dTicks, xLabel: 'Initial density', tipTitle: 'Density' });

  const nb = R.sBars.length;
  const sTicks = R.sBars.map((b, i) => ({ at: (i + 0.5) / nb, text: b.label }));
  Charts.stacked($('c-size'), { bins: R.sBars, types, colors, ticks: sTicks, xLabel: 'Board size', tipTitle: 'Size' });

  const H = R.heat, values = [], counts = [];
  for (let r = 0; r < H.nHS; r++) {
    values.push([]); counts.push([]);
    for (let c = 0; c < HEAT_DENSITY_BINS; c++) {
      const k = r * HEAT_DENSITY_BINS + c, m = H.heatN[k];
      counts[r].push(m);
      values[r].push(m >= HEAT_MIN_RUNS ? H.med[k] : null);
    }
  }
  const span = R.dHi - R.dLo;
  const edge = c => R.dLo + (c / HEAT_DENSITY_BINS) * span;
  Charts.heatmap($('c-heat'), {
    values, counts, minCount: HEAT_MIN_RUNS,
    rowLabels: Array.from({ length: H.nHS }, (_, r) => H.sizeLabel(r)),
    colTicks: [0, .25, .5, .75, 1].map(at => ({ at, text: fmtD(R.dLo + at * span) })),
    xLabel: 'Initial density', yLabel: 'Size',
    cellTip: (r, c) => {
      const k = r * HEAT_DENSITY_BINS + c, m = H.heatN[k];
      return `<b>Size ${H.sizeLabel(r)} · density ${fmtD(edge(c))}–${fmtD(edge(c + 1))}</b>`
        + `<div class="tr"><span>runs</span><span>${fmtInt(m)}</span></div>`
        + `<div class="tr"><span>median settle gen</span><span>${m >= HEAT_MIN_RUNS ? fmtInt(H.med[k]) : m ? `< ${HEAT_MIN_RUNS} runs` : '–'}</span></div>`;
    },
  });
}

// ---------------------------------------------------------------- summary
function drawSummary() {
  const R = S.res, M = S.meta, n = R.n;
  $('v-runs').textContent = fmtInt(n);
  const pct = v => (n ? Charts.fmtPct((v / n) * 100) : '–');
  const idx = t => M.settle_types.indexOf(t);
  const shipTypes = M.settle_types.map((t, i) => (t.includes('ships') ? i : -1)).filter(i => i >= 0);
  const withShips = shipTypes.reduce((a, i) => a + R.typeCount[i], 0);
  const types = R.oRuns.reduce((a, r) => a + (r > 0 ? 1 : 0), 0);
  const kpis = [
    ['Median settle gen', n ? fmtInt(R.median) : '–'],
    ['Mean settle gen', n ? fmtInt(R.sum / n) : '–'],
    ['Avg objects left', n ? (R.objs / n).toFixed(1) : '–'],
    ['Extinct', idx('extinct') >= 0 ? pct(R.typeCount[idx('extinct')]) : '–'],
    ['Ends with ships', pct(withShips)],
    ['Object types', fmtInt(types)],
  ];
  $('kpis').innerHTML = kpis.map(([k, v]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div></div>`).join('');
}

function drawLegend() {
  const M = S.meta;
  $('legend').innerHTML = M.settle_types.map((t, i) => `<li><i style="background:${M.settle_colors[i]}"></i>${t}</li>`).join('');
}

// ---------------------------------------------------------------- shapes + thumbnails
function shape(o) {
  let sh = S.shapes.get(o.i);
  if (!sh) {
    const cells = Life.parseRLE(o.rle);
    sh = { cells, box: Life.bbox(cells) };
    S.shapes.set(o.i, sh);
  }
  return sh;
}

function drawThumb(canvas, o) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = THUMB * dpr; canvas.height = THUMB * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { cells, box } = shape(o);
  const room = THUMB - 2 * THUMB_PAD, span = Math.max(box.w, box.h, 1);
  let cs = room / span;
  if (cs >= 2) cs = Math.floor(cs);                  // whole pixels when possible: crisp
  const ox = (THUMB - box.w * cs) / 2, oy = (THUMB - box.h * cs) / 2;
  ctx.fillStyle = KIND[o.kind]?.color || '#e4e8e1';
  const g = cs >= 4 ? 1 : 0;
  for (const [x, y] of cells) ctx.fillRect(ox + (x - box.x0) * cs, oy + (y - box.y0) * cs, Math.max(cs - g, 0.6), Math.max(cs - g, 0.6));
}

// ---------------------------------------------------------------- object list (virtualized)
let listItems = [];
function buildList() {
  const R = S.res;
  const items = [];
  const counts = { all: 0, still: 0, osc: 0, ship: 0 };
  for (const o of S.objects) {
    const r = R.oRuns[o.i];
    if (!(r > 0)) continue;
    counts.all++; counts[o.kind] = (counts[o.kind] || 0) + 1;
    if (S.tab !== 'all' && o.kind !== S.tab) continue;
    items.push({ o, r, c: R.oCount[o.i] });
  }
  items.sort((a, b) => b.r - a.r || b.c - a.c);
  listItems = items;
  for (const btn of $('tabs').querySelectorAll('button')) {
    const k = btn.dataset.k;
    btn.title = `${counts[k] || 0} object types`;
  }
  $('list-count').textContent = `· ${fmtInt(items.length)} types`;
  $('list-inner').style.height = `${items.length * ROW_H}px`;
  renderRows(true);
}

function renderRows(force) {
  const list = $('list'), inner = $('list-inner');
  const n = S.res.n, top = listItems.length ? listItems[0].r / (n || 1) * 100 : 0;
  const first = Math.max(0, Math.floor(list.scrollTop / ROW_H) - 4);
  const last = Math.min(listItems.length, Math.ceil((list.scrollTop + list.clientHeight) / ROW_H) + 4);
  if (!force && inner._range === `${first}:${last}`) return;
  inner._range = `${first}:${last}`;
  inner.innerHTML = '';
  if (!listItems.length) {
    inner.innerHTML = `<div class="empty">No objects in this range</div>`;
    return;
  }
  const frag = document.createDocumentFragment();
  for (let k = first; k < last; k++) {
    const { o, r, c } = listItems[k];
    const p = (r / (n || 1)) * 100;
    const row = document.createElement('div');
    row.className = 'row' + (S.sel === o.i ? ' sel' : '');
    row.style.top = `${k * ROW_H}px`;
    row.style.height = `${ROW_H}px`;
    row.tabIndex = 0;
    row.setAttribute('role', 'button');
    row.setAttribute('aria-label', `${KIND[o.kind]?.label || o.kind}, ends in ${Charts.fmtPct(p)} of runs`);
    row.title = `Seen ${fmtInt(c)} times in ${fmtInt(r)} runs`;
    const cv = document.createElement('canvas');
    drawThumb(cv, o);
    const track = document.createElement('div');
    track.className = 'track';
    track.innerHTML = `<div class="fill" style="width:${top ? (p / top) * 100 : 0}%;background:${KIND[o.kind]?.color}"></div>`;
    const pct = document.createElement('span');
    pct.className = 'pct';
    pct.textContent = p > 0 && p < 0.01 ? '<0.01%' : `${p >= 10 ? p.toFixed(1) : p.toFixed(2)}%`;
    row.append(cv, track, pct);
    const open = () => select(o.i, true);
    row.addEventListener('click', open);
    row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    frag.append(row);
  }
  inner.append(frag);
}

// ---------------------------------------------------------------- detail
function select(i, openDetail) {
  S.sel = i;
  if (openDetail) S.mode = 'detail';
  showMode();
  drawDetail();
  Viewer.show(S.objects[i]);
  renderRows(true);
}

function showMode() {
  $('list-mode').hidden = S.mode !== 'list';
  $('detail-mode').hidden = S.mode !== 'detail';
}

function drawDetail() {
  if (S.sel == null) return;
  const o = S.objects[S.sel], R = S.res, n = R.n;
  const k = KIND[o.kind] || { label: o.kind, color: '#e4e8e1' };
  const chip = $('d-kind');
  chip.textContent = k.label;
  chip.style.color = k.color;
  $('d-apg').textContent = o.apgcode;
  const r = R.oRuns[o.i], c = R.oCount[o.i];
  const rows = [
    ['Period', o.kind === 'still' ? '1 (still)' : `${o.period}`],
  ];
  if (o.kind === 'ship') {
    rows.push(['Speed', o.speed || '–'], ['Direction', o.direction || '–']);
  }
  rows.push(
    ['Population', o.min_pop === o.max_pop ? `${o.min_pop} cells` : `${o.min_pop}–${o.max_pop} cells`],
    ['Bounding box', `${o.bbox_w} × ${o.bbox_h}`],
    ['Runs it ends in', n ? Charts.fmtPct((r / n) * 100) : '–'],
    ['Runs containing', fmtInt(r)],
    ['Total seen', fmtInt(c)],
    ['Avg per run (when present)', r ? (c / r).toFixed(2) : '–'],
  );
  if (o.kind === 'ship' && o.remained + o.escaped > 0) {
    rows.push(['Escaped (all data)', Charts.fmtPct((o.escaped / (o.remained + o.escaped)) * 100)]);
  }
  $('d-stats').innerHTML = rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
}

// ---------------------------------------------------------------- viewer
const Viewer = (() => {
  const canvas = $('c-viewer');
  let v = null, playing = true, last = 0, acc = 0;

  function layout() {
    if (!v) return;
    const r = canvas.getBoundingClientRect();
    const W = Math.max(1, r.width), H = Math.max(1, r.height);
    v.W = W; v.H = H;
    if (v.o.kind === 'ship') {
      const span = Math.max(v.box.w, v.box.h, 1);
      v.cs = Math.max(3, Math.min(VIEW_MAX_CELL, Math.floor(Math.min(W, H) / (span * SHIP_SPAN))));
      v.fw = Math.max(1, Math.floor(W / v.cs));
      v.fh = Math.max(1, Math.floor(H / v.cs));
      v.ox = (W - v.fw * v.cs) / 2; v.oy = (H - v.fh * v.cs) / 2;
    } else {
      const bw = v.box.w + 2 * VIEW_PAD, bh = v.box.h + 2 * VIEW_PAD;
      v.cs = Math.max(1, Math.min(VIEW_MAX_CELL, Math.floor(Math.min(W / bw, H / bh))));
      v.fw = bw; v.fh = bh;
      v.ox = Math.round((W - bw * v.cs) / 2); v.oy = Math.round((H - bh * v.cs) / 2);
      v.sx = v.box.x0 - VIEW_PAD; v.sy = v.box.y0 - VIEW_PAD;
    }
  }

  function show(o) {
    const cells = Life.parseRLE(o.rle);
    let set = Life.toSet(cells);
    let box = Life.bbox(cells);
    if (o.kind === 'osc') {                       // union box over the whole period
      let s = set;
      for (let g = 0; g < o.period; g++) {
        s = Life.step(s);
        const b = Life.bbox(Life.toList(s));
        box = { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) };
      }
      box.w = box.x1 - box.x0 + 1; box.h = box.y1 - box.y0 + 1;
    }
    v = { o, set, box, gen: 0 };
    layout();
    if (o.kind === 'ship') {                      // start lower-left for diagonal, left-middle for orthogonal
      const diag = o.direction !== 'orthogonal';
      const tx = Math.floor(v.fw * 0.12), ty = diag ? Math.floor(v.fh * 0.78) : Math.floor(v.fh / 2 - box.h / 2);
      const shifted = Life.toList(set).map(([x, y]) => [x - box.x0 + tx, y - box.y0 + ty]);
      v.set = Life.toSet(shifted);
    }
    const k = KIND[o.kind] || { label: o.kind };
    let title = k.label;
    if (o.kind === 'osc') title += ` · p${o.period}`;
    if (o.kind === 'ship') title += ` · ${o.speed || ''} ${o.direction || ''}`.trimEnd();
    $('v-title').textContent = title;
    $('v-play').hidden = o.kind === 'still';
    draw();
  }

  function normalize() {
    // keep coordinates small; shifting by whole fields does not change what is drawn
    const b = Life.bbox(Life.toList(v.set));
    const sx = Math.floor(b.x0 / v.fw) * v.fw, sy = Math.floor(b.y0 / v.fh) * v.fh;
    if (sx || sy) v.set = Life.toSet(Life.toList(v.set).map(([x, y]) => [x - sx, y - sy]));
  }

  function draw() {
    if (!v) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(v.W), h = Math.round(v.H);
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cs = v.cs, color = KIND[v.o.kind]?.color || '#e4e8e1';
    // field
    ctx.fillStyle = '#0e110f';
    ctx.fillRect(v.ox, v.oy, v.fw * cs, v.fh * cs);
    if (cs >= 6) {
      ctx.strokeStyle = '#1a201c'; ctx.lineWidth = 1; ctx.beginPath();
      for (let x = 0; x <= v.fw; x++) { ctx.moveTo(v.ox + x * cs + .5, v.oy); ctx.lineTo(v.ox + x * cs + .5, v.oy + v.fh * cs); }
      for (let y = 0; y <= v.fh; y++) { ctx.moveTo(v.ox, v.oy + y * cs + .5); ctx.lineTo(v.ox + v.fw * cs, v.oy + y * cs + .5); }
      ctx.stroke();
    }
    ctx.fillStyle = color;
    const gap = cs >= 4 ? 1 : 0;
    for (const [x, y] of Life.toList(v.set)) {
      let cx, cy;
      if (v.o.kind === 'ship') { cx = ((x % v.fw) + v.fw) % v.fw; cy = ((y % v.fh) + v.fh) % v.fh; }
      else { cx = x - v.sx; cy = y - v.sy; }
      ctx.fillRect(v.ox + cx * cs + gap, v.oy + cy * cs + gap, cs - gap, cs - gap);
    }
    const p = v.o.period || 1;
    $('v-phase').textContent = v.o.kind === 'still' ? 'period 1'
      : v.o.kind === 'osc' ? `phase ${(v.gen % p) + 1}/${p}` : `gen ${fmtInt(v.gen)}`;
  }

  function tick(t) {
    requestAnimationFrame(tick);
    if (!v || !playing || v.o.kind === 'still' || document.hidden) { last = t; return; }
    acc += Math.min(500, t - last);
    last = t;
    const dt = 1000 / GENS_PER_SEC;
    if (acc < dt) return;
    acc %= dt;
    v.set = Life.step(v.set);
    v.gen++;
    if (v.o.kind === 'ship') normalize();
    draw();
  }
  requestAnimationFrame(tick);

  $('v-play').addEventListener('click', () => {
    playing = !playing;
    $('v-play').textContent = playing ? 'Pause' : 'Play';
    $('v-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  });
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { playing = false; $('v-play').textContent = 'Play'; }

  return { show, resize() { if (v) { const o = v.o; show(o); } } };
})();

// ---------------------------------------------------------------- update loop
let pending = false;
function update() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    compute();
    $('v-size').textContent = S.sLo === S.sHi ? `${S.sLo}` : `${S.sLo}–${S.sHi}`;
    $('v-density').textContent = `${fmtD(dens(S.bLo))}–${fmtD(dens(S.bHi))}`;
    drawCharts();
    drawSummary();
    buildList();
    if (S.mode === 'detail') drawDetail();
  });
}

// ---------------------------------------------------------------- start
async function start() {
  const msg = $('overlay-msg');
  try {
    const d = await Data.load(p => { msg.textContent = `Loading data… ${Math.round(p * 100)}%`; });
    Object.assign(S, d);
  } catch (e) {
    const local = location.protocol === 'file:';
    $('overlay').querySelector('.spinner').hidden = true;
    msg.innerHTML = local
      ? 'Browsers block data files opened straight from disk. In the <code>site</code> folder run <code>python3 -m http.server</code>, then open <code>localhost:8000</code>.'
      : `Could not load the data files (${e.message}). Run <code>prep_data.py</code> and upload <code>site/data/</code>.`;
    console.error(e);
    return;
  }
  const M = S.meta;
  document.title = M.title;
  $('title').textContent = M.title;
  $('authors').textContent = M.authors || '';
  $('authors').hidden = !M.authors;

  // per-run density bin (same rule as prep_data.py)
  const nb = M.density_bins;
  S.dbin = new Int16Array(S.runs.length);
  for (let i = 0; i < S.runs.length; i++) {
    S.dbin[i] = Math.min(nb - 1, Math.max(0, Math.floor((S.runs.d[i] - M.density_min) / M.density_step + 1e-9)));
  }

  const sizeSl = dualSlider($('f-size'), M.size_min, M.size_max, 1, (lo, hi) => { S.sLo = lo; S.sHi = hi; update(); });
  const densSl = dualSlider($('f-density'), 0, nb, 1, (lo, hi) => {
    if (hi === lo) { if (hi < nb) hi = lo + 1; else lo = hi - 1; densSl.set(lo, hi); }
    S.bLo = lo; S.bHi = hi; update();
  });
  const reset = () => {
    S.sLo = M.size_min; S.sHi = M.size_max; S.bLo = 0; S.bHi = nb;
    sizeSl.set(S.sLo, S.sHi); densSl.set(S.bLo, S.bHi);
    update();
  };
  $('btn-reset').addEventListener('click', reset);

  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    S.tab = b.dataset.k;
    for (const x of $('tabs').querySelectorAll('button')) { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); }
    $('list').scrollTop = 0;
    buildList();
  });
  $('list').addEventListener('scroll', () => renderRows(false), { passive: true });
  $('d-close').addEventListener('click', () => { S.mode = 'list'; showMode(); renderRows(true); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.mode === 'detail') $('d-close').click(); });

  drawLegend();
  reset();
  compute();
  // default selection: most common object overall
  if (S.objects.length) { S.sel = 0; Viewer.show(S.objects[0]); }
  showMode();

  let rt = 0;
  new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(() => { Charts.hideTip(); if (S.res) { drawCharts(); renderRows(true); } Viewer.resize(); }, 60);
  }).observe($('p-heat').parentElement);

  $('overlay').hidden = true;
}
start();
