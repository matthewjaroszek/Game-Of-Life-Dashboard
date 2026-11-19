// Canvas charts: 100% stacked bars and a log-scale heatmap, with hover tooltips.
const Charts = (() => {
  const css = getComputedStyle(document.documentElement);
  const C = {
    text: css.getPropertyValue('--text').trim() || '#e4e8e1',
    muted: css.getPropertyValue('--muted').trim() || '#8d978f',
    line: css.getPropertyValue('--line').trim() || '#2a312d',
    bg: css.getPropertyValue('--bg').trim() || '#0e110f',
    empty: '#262c28',
  };
  const MONO = "11px 'IBM Plex Mono', ui-monospace, monospace";
  const SANS = "11px 'IBM Plex Sans', system-ui, sans-serif";
  const tip = document.getElementById('tooltip');

  function setup(canvas) {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) { canvas.width = w * dpr; canvas.height = h * dpr; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    return { ctx, w, h };
  }

  // ---- tooltip
  function showTip(html, ev) {
    tip.innerHTML = html;
    tip.hidden = false;
    const pad = 14, r = tip.getBoundingClientRect();
    let x = ev.clientX + pad, y = ev.clientY + pad;
    if (x + r.width > innerWidth - 4) x = ev.clientX - r.width - pad;
    if (y + r.height > innerHeight - 4) y = ev.clientY - r.height - pad;
    tip.style.left = `${Math.max(4, x)}px`;
    tip.style.top = `${Math.max(4, y)}px`;
  }
  function hideTip() { tip.hidden = true; }

  function attachHover(canvas) {
    if (canvas._hover) return;
    canvas._hover = true;
    canvas.addEventListener('mousemove', ev => {
      const r = canvas.getBoundingClientRect();
      const x = ev.clientX - r.left, y = ev.clientY - r.top;
      const hit = (canvas._hits || []).find(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h);
      if (hit) showTip(hit.html(), ev); else hideTip();
    });
    canvas.addEventListener('mouseleave', hideTip);
  }

  function noData(ctx, w, h, msg) {
    ctx.fillStyle = C.muted;
    ctx.font = SANS;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, w / 2, h / 2);
  }

  const fmtInt = n => Math.round(n).toLocaleString('en-US');
  const fmtPct = p => (p >= 10 ? p.toFixed(0) : p >= 1 ? p.toFixed(1) : p > 0 ? p.toFixed(2) : '0') + '%';

  // ---- 100% stacked bars
  // bins: [{label, n, counts: [per type]}], ticks: [{at: 0..1, text}]
  function stacked(canvas, { bins, types, colors, ticks, xLabel, tipTitle }) {
    const { ctx, w, h } = setup(canvas);
    attachHover(canvas);
    canvas._hits = [];
    const L = 40, R = 6, T = 8, B = 34;
    const pw = w - L - R, ph = h - T - B;
    if (pw < 20 || ph < 20) return;

    // y grid + labels
    ctx.font = MONO; ctx.fillStyle = C.muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    for (const p of [0, 25, 50, 75, 100]) {
      const y = T + ph - (p / 100) * ph;
      ctx.fillText(`${p}%`, L - 6, y);
    }
    const total = bins.reduce((a, b) => a + b.n, 0);
    if (!total) { noData(ctx, w, h, 'No runs in this range'); return; }

    const bw = pw / bins.length;
    bins.forEach((b, i) => {
      const x = L + i * bw;
      if (!b.n) {
        ctx.fillStyle = C.empty;
        ctx.fillRect(x + 0.5, T, Math.max(1, bw - 1), ph);
      } else {
        let y = T + ph;
        b.counts.forEach((c, j) => {
          const hh = (c / b.n) * ph;
          ctx.fillStyle = colors[j];
          ctx.fillRect(x, y - hh, bw + 0.5, hh + 0.5);
          y -= hh;
        });
      }
      canvas._hits.push({
        x, y: T, w: bw, h: ph,
        html: () => {
          let s = `<b>${tipTitle} ${b.label}</b><div class="tr"><span>runs</span><span>${fmtInt(b.n)}</span></div>`;
          for (let j = types.length - 1; j >= 0; j--) {
            s += `<div class="tr"><span><i style="background:${colors[j]}"></i>${types[j]}</span>`
              + `<span>${b.n ? fmtPct((b.counts[j] / b.n) * 100) : '–'}</span></div>`;
          }
          return s;
        },
      });
    });

    // thin separators between bars so bins read as bins
    ctx.fillStyle = 'rgba(14,17,15,.55)';
    for (let i = 1; i < bins.length; i++) ctx.fillRect(Math.round(L + i * bw), T, 1, ph);

    // x ticks
    ctx.fillStyle = C.muted; ctx.textAlign = 'center'; ctx.textBaseline = 'top'; ctx.font = MONO;
    let lastRight = -Infinity;
    ticks.forEach((t, i) => {
      const x = L + t.at * pw;
      const tw = ctx.measureText(t.text).width;
      let align = 'center', left = x - tw / 2;
      if (i === 0 && t.at === 0) { align = 'left'; left = x; }
      if (t.at === 1) { align = 'right'; left = x - tw; }
      if (left < lastRight + 6) return;
      ctx.textAlign = align;
      ctx.fillText(t.text, x, T + ph + 5);
      lastRight = left + tw;
    });
    ctx.font = SANS; ctx.textAlign = 'center'; ctx.fillStyle = C.muted;
    ctx.fillText(xLabel, L + pw / 2, T + ph + 20);
  }

  // ---- viridis
  const VIR = ['#440154', '#482878', '#3e4a89', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725']
    .map(hx => [1, 3, 5].map(i => parseInt(hx.slice(i, i + 2), 16)));
  function viridis(t) {
    t = Math.min(1, Math.max(0, t)) * (VIR.length - 1);
    const i = Math.min(VIR.length - 2, Math.floor(t)), f = t - i;
    const c = VIR[i].map((v, k) => Math.round(v + (VIR[i + 1][k] - v) * f));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  // ---- heatmap; values[r][c] (r = 0 is the bottom row), null = greyed out
  function heatmap(canvas, { values, counts, rowLabels, colTicks, xLabel, yLabel, cellTip, minCount }) {
    const { ctx, w, h } = setup(canvas);
    attachHover(canvas);
    canvas._hits = [];
    const L = 66, R = 56, T = 8, B = 34;
    const pw = w - L - R, ph = h - T - B;
    if (pw < 20 || ph < 20) return;
    const nr = values.length, nc = nr ? values[0].length : 0;
    let lo = Infinity, hi = -Infinity;
    for (const row of values) for (const v of row) if (v != null) { lo = Math.min(lo, Math.max(1, v)); hi = Math.max(hi, Math.max(1, v)); }
    if (!isFinite(lo)) { noData(ctx, w, h, `No cells with ${minCount}+ runs`); return; }
    if (hi <= lo) hi = lo * 1.0001 + 1;
    const lLo = Math.log10(lo), lHi = Math.log10(hi);
    const norm = v => (Math.log10(Math.max(1, v)) - lLo) / (lHi - lLo);

    const cw = pw / nc, ch = ph / nr;
    for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
      const x = L + c * cw, y = T + ph - (r + 1) * ch, v = values[r][c];
      ctx.fillStyle = v == null ? C.empty : viridis(norm(v));
      ctx.fillRect(x, y, cw + 0.5, ch + 0.5);
      canvas._hits.push({ x, y, w: cw, h: ch, html: () => cellTip(r, c) });
    }
    ctx.strokeStyle = 'rgba(14,17,15,.5)'; ctx.lineWidth = 1;
    for (let c = 1; c < nc; c++) { ctx.beginPath(); ctx.moveTo(Math.round(L + c * cw) + .5, T); ctx.lineTo(Math.round(L + c * cw) + .5, T + ph); ctx.stroke(); }
    for (let r = 1; r < nr; r++) { ctx.beginPath(); ctx.moveTo(L, Math.round(T + r * ch) + .5); ctx.lineTo(L + pw, Math.round(T + r * ch) + .5); ctx.stroke(); }

    // y labels (skip some if crowded)
    ctx.font = MONO; ctx.fillStyle = C.muted; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    const every = Math.max(1, Math.ceil(14 / ch));
    rowLabels.forEach((t, r) => { if (r % every === 0) ctx.fillText(t, L - 6, T + ph - (r + 0.5) * ch); });
    // x ticks
    ctx.textBaseline = 'top';
    let lastRight = -Infinity;
    colTicks.forEach(t => {
      const x = L + t.at * pw, tw = ctx.measureText(t.text).width;
      let left = x - tw / 2, align = 'center';
      if (t.at === 0) { left = x; align = 'left'; }
      if (t.at === 1) { left = x - tw; align = 'right'; }
      if (left < lastRight + 6) return;
      ctx.textAlign = align; ctx.fillText(t.text, x, T + ph + 5); lastRight = left + tw;
    });
    ctx.font = SANS; ctx.textAlign = 'center';
    ctx.fillText(xLabel, L + pw / 2, T + ph + 20);
    ctx.save(); ctx.translate(10, T + ph / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(yLabel, 0, 0); ctx.restore();

    // colorbar
    const bx = L + pw + 10, bwid = 9;
    for (let i = 0; i < ph; i++) { ctx.fillStyle = viridis(1 - i / ph); ctx.fillRect(bx, T + i, bwid, 1.5); }
    ctx.font = MONO; ctx.fillStyle = C.muted; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    const ticks = [];
    for (let e = Math.floor(lLo); e <= Math.ceil(lHi); e++) for (const m of [1, 2, 5]) {
      const v = m * 10 ** e; if (v >= lo * 0.999 && v <= hi * 1.001) ticks.push(v);
    }
    if (ticks.length < 2) ticks.splice(0, ticks.length, lo, ...ticks.filter(v => v > lo * 1.15 && v < hi / 1.15), hi);
    const thin = ticks.length > Math.max(2, Math.floor(ph / 16)) ? ticks.filter((_, i) => i % 2 === 0) : ticks;
    for (const v of thin) {
      const y = T + ph - norm(v) * ph;
      ctx.fillRect(bx + bwid, y, 3, 1);
      ctx.fillText(v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${Math.round(v)}`, bx + bwid + 5, y);
    }
  }

  return { stacked, heatmap, hideTip, fmtInt, fmtPct };
})();
