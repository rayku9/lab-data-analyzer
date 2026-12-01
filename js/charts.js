/* charts.js — tiny dependency-free SVG chart library (line, scatter, box, heatmap, histogram).
 * Charts are plain SVG with inline attributes (no external CSS), so "Download SVG/PNG" produces standalone figures.
 * Hover any mark for its value (data-tip attributes + one shared tooltip element). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'));
  else root.Charts = factory(root.Stats);
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';

  const FONT = "'Source Sans 3', 'Segoe UI', Arial, sans-serif";
  const PALETTE = ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#7A5195', '#4D4D4D', '#8C564B', '#17BECF'];
  const FLAG = '#C41E3A';
  const W = 760, H = 380, M = { l: 62, r: 20, t: 38, b: 52 };

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  function niceNum(range, round) {
    const exp = Math.floor(Math.log10(range)), f = range / Math.pow(10, exp);
    let nf;
    if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10; else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return nf * Math.pow(10, exp);
  }
  function niceTicks(min, max, count) {
    count = count || 6;
    if (!isFinite(min) || !isFinite(max)) return { ticks: [0, 1], min: 0, max: 1, step: 1 };
    if (min === max) { const d = Math.abs(min) * 0.1 || 1; min -= d; max += d; }
    const step = niceNum(niceNum(max - min, false) / (count - 1), true);
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, ticks = [];
    for (let v = lo; v <= hi + step * 1e-9; v += step) ticks.push(Math.abs(v) < step * 1e-9 ? 0 : v);
    return { ticks, min: lo, max: hi, step };
  }
  function numFmt(step) {
    const dec = step >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(step)));
    return (v) => (Math.abs(v) >= 1e6 || (v !== 0 && Math.abs(v) < 1e-4) ? v.toExponential(1) : v.toFixed(dec));
  }
  const pad2 = (n) => String(n).padStart(2, '0');
  function timeFmt(spanMs) {
    return (ms) => {
      const d = new Date(ms);
      if (spanMs < 3 * 864e5) return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
      return `${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    };
  }
  const fmtVal = (v) => (isNum(v) ? (Math.abs(v) >= 1000 || (v !== 0 && Math.abs(v) < 0.01) ? v.toPrecision(3) : String(Number(v.toPrecision(4)))) : String(v));

  function frame(title, inner, h) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h || H}" width="100%" role="img" aria-label="${esc(title || 'chart')}" font-family="${FONT}" font-size="12" style="max-width:100%;height:auto;display:block;background:#fff">` +
      `<rect width="${W}" height="${h || H}" fill="#ffffff"/>` +
      (title ? `<text x="${W / 2}" y="22" text-anchor="middle" font-size="15" font-weight="600" fill="#1c1c1c">${esc(title)}</text>` : '') + inner + '</svg>';
  }
  function axes(o) { // o: {xScale,yScale,xTicks,yTicks,xFmt,yFmt,xLabel,yLabel,h}
    const h = o.h || H;
    let s = '';
    o.yTicks.forEach((t) => { const y = o.yScale(t); s += `<line x1="${M.l}" x2="${W - M.r}" y1="${y}" y2="${y}" stroke="#e6e6e6"/><text x="${M.l - 8}" y="${y + 4}" text-anchor="end" fill="#555">${esc(o.yFmt(t))}</text>`; });
    o.xTicks.forEach((t) => { const x = o.xScale(t); s += `<line x1="${x}" x2="${x}" y1="${M.t}" y2="${h - M.b}" stroke="#f1f1f1"/><text x="${x}" y="${h - M.b + 18}" text-anchor="middle" fill="#555">${esc(o.xFmt(t))}</text>`; });
    s += `<line x1="${M.l}" x2="${W - M.r}" y1="${h - M.b}" y2="${h - M.b}" stroke="#888"/><line x1="${M.l}" x2="${M.l}" y1="${M.t}" y2="${h - M.b}" stroke="#888"/>`;
    if (o.xLabel) s += `<text x="${(M.l + W - M.r) / 2}" y="${h - 10}" text-anchor="middle" fill="#333" font-size="13">${esc(o.xLabel)}</text>`;
    if (o.yLabel) s += `<text transform="translate(16 ${(M.t + h - M.b) / 2}) rotate(-90)" text-anchor="middle" fill="#333" font-size="13">${esc(o.yLabel)}</text>`;
    return s;
  }
  function legend(items, yTop) {
    let x = M.l, y = yTop, s = '';
    items.forEach((it) => {
      const w = 22 + it.name.length * 6.6;
      if (x + w > W - M.r) { x = M.l; y += 16; }
      s += `<rect x="${x}" y="${y - 8}" width="10" height="10" rx="2" fill="${it.color}"/><text x="${x + 14}" y="${y + 1}" fill="#333">${esc(it.name)}</text>`;
      x += w;
    });
    return s;
  }
  function scales(xmin, xmax, ymin, ymax, h) {
    const xt = niceTicks(xmin, xmax, 7), yt = niceTicks(ymin, ymax, 6);
    h = h || H;
    return {
      xt, yt,
      xScale: (v) => M.l + (v - xt.min) / (xt.max - xt.min || 1) * (W - M.l - M.r),
      yScale: (v) => h - M.b - (v - yt.min) / (yt.max - yt.min || 1) * (h - M.t - M.b),
    };
  }

  // ---------------------------------------------------------------- line chart
  /** series: [{name, color, x[], y[], group?}]  flags: [{x,y,tip}]  vlines: [{x,label}] */
  function lineChart(o) {
    const all = o.series;
    let xs = [], ys = [];
    all.forEach((s) => s.x.forEach((v, i) => { if (isNum(v) && isNum(s.y[i])) { xs.push(v); ys.push(s.y[i]); } }));
    (o.flags || []).forEach((f) => { if (isNum(f.y)) ys.push(f.y); });
    if (!xs.length) return frame(o.title, `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#777">No numeric data to plot</text>`);
    const xmin = S.min(xs), xmax = S.max(xs);
    const ymin = o.yMin != null ? o.yMin : S.min(ys), ymax = S.max(ys);
    const pad = (ymax - ymin) * 0.05 || 1;
    const sc = scales(xmin, xmax, ymin - (o.yMin != null ? 0 : pad), ymax + pad);
    const spanX = sc.xt.max - sc.xt.min;
    let s = axes({ xScale: sc.xScale, yScale: sc.yScale, xTicks: sc.xt.ticks, yTicks: sc.yt.ticks, xFmt: o.xTime ? timeFmt(spanX) : numFmt(sc.xt.step), yFmt: numFmt(sc.yt.step), xLabel: o.xLabel, yLabel: o.yLabel });
    all.forEach((ser) => {
      let d = '', pen = false;
      ser.x.forEach((xv, i) => {
        const yv = ser.y[i];
        if (!isNum(xv) || !isNum(yv)) { pen = false; return; }
        d += (pen ? 'L' : 'M') + sc.xScale(xv).toFixed(1) + ' ' + sc.yScale(yv).toFixed(1); pen = true;
      });
      s += `<path d="${d}" fill="none" stroke="${ser.color}" stroke-width="${all.length > 6 ? 1.2 : 1.8}" stroke-opacity="${all.length > 6 ? 0.75 : 1}" stroke-linejoin="round"/>`;
      if (o.points) ser.x.forEach((xv, i) => { if (isNum(xv) && isNum(ser.y[i])) s += `<circle cx="${sc.xScale(xv).toFixed(1)}" cy="${sc.yScale(ser.y[i]).toFixed(1)}" r="2.4" fill="${ser.color}" data-tip="${esc(ser.name)}: ${esc(o.xTime ? timeFmt(spanX)(xv) : fmtVal(xv))}, ${fmtVal(ser.y[i])}"/>`; });
    });
    (o.vlines || []).forEach((v) => {
      const x = sc.xScale(v.x);
      s += `<line x1="${x}" x2="${x}" y1="${M.t}" y2="${H - M.b}" stroke="#222" stroke-dasharray="5 4" stroke-width="1.4"/><text x="${x + 5}" y="${M.t + 12}" fill="#222" font-size="12">${esc(v.label || '')}</text>`;
    });
    (o.flags || []).forEach((f) => {
      s += `<circle cx="${sc.xScale(f.x).toFixed(1)}" cy="${sc.yScale(f.y).toFixed(1)}" r="6.5" fill="rgba(196,30,58,0.15)" stroke="${FLAG}" stroke-width="2" data-tip="${esc(f.tip || 'flagged')}"/>`;
    });
    const groups = []; all.forEach((x) => { if (!groups.find((g) => g.name === (x.group || x.name))) groups.push({ name: x.group || x.name, color: x.color }); });
    if (groups.length > 1 || (o.flags || []).length) s += legend(groups.concat((o.flags || []).length ? [{ name: 'flagged', color: FLAG }] : []), 36);
    return frame(o.title, s);
  }

  // ---------------------------------------------------------------- scatter
  /** points: [{x,y,color,tip,flagged}]  fit: {slope,intercept}  */
  function scatter(o) {
    const pts = o.points.filter((p) => isNum(p.x) && isNum(p.y));
    if (!pts.length) return frame(o.title, `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#777">No numeric data to plot</text>`);
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const px = (S.max(xs) - S.min(xs)) * 0.05 || 1, py = (S.max(ys) - S.min(ys)) * 0.05 || 1;
    const sc = scales(S.min(xs) - px, S.max(xs) + px, S.min(ys) - py, S.max(ys) + py);
    let s = axes({ xScale: sc.xScale, yScale: sc.yScale, xTicks: sc.xt.ticks, yTicks: sc.yt.ticks, xFmt: o.xTime ? timeFmt(sc.xt.max - sc.xt.min) : numFmt(sc.xt.step), yFmt: numFmt(sc.yt.step), xLabel: o.xLabel, yLabel: o.yLabel });
    if (o.fit && isNum(o.fit.slope)) {
      const x0 = sc.xt.min, x1 = sc.xt.max;
      s += `<line x1="${sc.xScale(x0)}" y1="${sc.yScale(o.fit.intercept + o.fit.slope * x0)}" x2="${sc.xScale(x1)}" y2="${sc.yScale(o.fit.intercept + o.fit.slope * x1)}" stroke="#222" stroke-width="1.6" stroke-dasharray="6 4"/>`;
    }
    pts.forEach((p) => {
      s += `<circle cx="${sc.xScale(p.x).toFixed(1)}" cy="${sc.yScale(p.y).toFixed(1)}" r="${p.flagged ? 5.5 : 4}" fill="${p.color || PALETTE[0]}" fill-opacity="0.8" stroke="${p.flagged ? FLAG : '#fff'}" stroke-width="${p.flagged ? 2 : 0.8}" data-tip="${esc(p.tip || `${fmtVal(p.x)}, ${fmtVal(p.y)}`)}"/>`;
    });
    if (o.legend && o.legend.length) s += legend(o.legend, 36);
    if (o.note) s += `<text x="${W - M.r - 4}" y="${H - M.b - 8}" text-anchor="end" fill="#333" font-size="12">${esc(o.note)}</text>`;
    return frame(o.title, s);
  }

  // ---------------------------------------------------------------- box plot
  /** groups: [{name, values[], color}] */
  function boxPlot(o) {
    const gs = o.groups.filter((g) => g.values.length);
    if (!gs.length) return frame(o.title, `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#777">No numeric data to plot</text>`);
    const all = [].concat(...gs.map((g) => g.values));
    const py = (S.max(all) - S.min(all)) * 0.06 || 1;
    const sc = scales(0, 1, S.min(all) - py, S.max(all) + py);
    const bandW = (W - M.l - M.r) / gs.length;
    let s = axes({ xScale: () => -1000, yScale: sc.yScale, xTicks: [], yTicks: sc.yt.ticks, xFmt: () => '', yFmt: numFmt(sc.yt.step), yLabel: o.yLabel });
    gs.forEach((g, i) => {
      const cx = M.l + bandW * (i + 0.5), bw = Math.min(70, bandW * 0.5), col = g.color || PALETTE[i % PALETTE.length];
      const v = S.sortedCopy(g.values), q1 = S.quantileSorted(v, 0.25), q2 = S.quantileSorted(v, 0.5), q3 = S.quantileSorted(v, 0.75), iqr = q3 - q1;
      const lo = v.find((x) => x >= q1 - 1.5 * iqr), hi = [...v].reverse().find((x) => x <= q3 + 1.5 * iqr);
      const Y = sc.yScale;
      s += `<line x1="${cx}" x2="${cx}" y1="${Y(lo)}" y2="${Y(hi)}" stroke="#444"/><line x1="${cx - bw / 4}" x2="${cx + bw / 4}" y1="${Y(lo)}" y2="${Y(lo)}" stroke="#444"/><line x1="${cx - bw / 4}" x2="${cx + bw / 4}" y1="${Y(hi)}" y2="${Y(hi)}" stroke="#444"/>`;
      s += `<rect x="${cx - bw / 2}" y="${Y(q3)}" width="${bw}" height="${Math.max(1, Y(q1) - Y(q3))}" fill="${col}" fill-opacity="0.28" stroke="${col}" stroke-width="1.6" data-tip="${esc(g.name)}: median ${fmtVal(q2)}, Q1 ${fmtVal(q1)}, Q3 ${fmtVal(q3)}, n=${v.length}"/>`;
      s += `<line x1="${cx - bw / 2}" x2="${cx + bw / 2}" y1="${Y(q2)}" y2="${Y(q2)}" stroke="${col}" stroke-width="3"/>`;
      g.values.forEach((val, k) => {
        const jit = ((k * 37) % 17) / 17 - 0.5, out = val < q1 - 1.5 * iqr || val > q3 + 1.5 * iqr;
        s += `<circle cx="${(cx + jit * bw * 0.7).toFixed(1)}" cy="${Y(val).toFixed(1)}" r="${out ? 4.5 : 3}" fill="${out ? FLAG : col}" fill-opacity="0.75" stroke="#fff" stroke-width="0.6" data-tip="${esc(g.name)}${g.labels && g.labels[k] ? ' · ' + esc(g.labels[k]) : ''}: ${fmtVal(val)}${out ? ' (outside 1.5×IQR whiskers)' : ''}"/>`;
      });
      s += `<text x="${cx}" y="${H - M.b + 18}" text-anchor="middle" fill="#333" font-size="13">${esc(g.name)}</text><text x="${cx}" y="${H - M.b + 33}" text-anchor="middle" fill="#777" font-size="11">n = ${g.values.length}</text>`;
    });
    return frame(o.title, s);
  }

  // ---------------------------------------------------------------- heatmap
  function heatColor(v) { // −1 blue … 0 white … +1 cardinal
    const t = Math.max(-1, Math.min(1, v));
    const a = t >= 0 ? [196, 30, 58] : [33, 102, 172], k = Math.abs(t);
    return `rgb(${Math.round(255 + (a[0] - 255) * k)},${Math.round(255 + (a[1] - 255) * k)},${Math.round(255 + (a[2] - 255) * k)})`;
  }
  function heatmap(o) {
    const n = o.labels.length;
    if (!n) return frame(o.title, `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#777">Need at least two numeric columns</text>`);
    const left = 130, top = 70, size = Math.min(70, Math.floor(Math.min(W - left - 30, 300) / n)), hh = top + n * size + 30;
    let s = '';
    o.labels.forEach((l, i) => {
      const short = l.length > 18 ? l.slice(0, 17) + '…' : l;
      s += `<text x="${left - 8}" y="${top + i * size + size / 2 + 4}" text-anchor="end" fill="#333">${esc(short)}</text>`;
      s += `<text transform="translate(${left + i * size + size / 2} ${top - 8}) rotate(-35)" fill="#333">${esc(short)}</text>`;
    });
    o.matrix.forEach((row, i) => row.forEach((v, j) => {
      const bg = isNum(v) ? heatColor(v) : '#eee', dark = isNum(v) && Math.abs(v) > 0.6;
      s += `<rect x="${left + j * size}" y="${top + i * size}" width="${size - 1}" height="${size - 1}" fill="${bg}" data-tip="${esc(o.labels[i])} × ${esc(o.labels[j])}: r = ${isNum(v) ? v.toFixed(3) : 'n/a'}${o.counts ? ' (n=' + o.counts[i][j] + ')' : ''}"/>`;
      s += `<text x="${left + j * size + size / 2}" y="${top + i * size + size / 2 + 4}" text-anchor="middle" font-size="12" fill="${dark ? '#fff' : '#222'}" pointer-events="none">${isNum(v) ? v.toFixed(2) : '–'}</text>`;
    }));
    // colour bar
    const bx = left + n * size + 24;
    for (let k = 0; k <= 20; k++) s += `<rect x="${bx}" y="${top + (20 - k) * (n * size / 21)}" width="14" height="${n * size / 21 + 0.5}" fill="${heatColor(-1 + k / 10)}"/>`;
    s += `<text x="${bx + 20}" y="${top + 8}" fill="#555" font-size="11">+1</text><text x="${bx + 20}" y="${top + n * size}" fill="#555" font-size="11">−1</text>`;
    return frame(o.title, s, hh);
  }

  // ---------------------------------------------------------------- histogram
  function histogram(o) {
    const v = o.values.filter(isNum);
    if (v.length < 2) return frame(o.title, `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#777">Not enough numeric data</text>`);
    const lo = S.min(v), hi = S.max(v);
    const iqr = S.quantile(v, 0.75) - S.quantile(v, 0.25);
    let nb = o.bins || (iqr > 0 ? Math.ceil((hi - lo) / (2 * iqr * Math.pow(v.length, -1 / 3))) : Math.ceil(Math.log2(v.length) + 1));
    nb = Math.max(5, Math.min(40, nb || 10));
    const step = (hi - lo) / nb || 1, counts = new Array(nb).fill(0);
    v.forEach((x) => { counts[Math.min(nb - 1, Math.floor((x - lo) / step))]++; });
    const sc = scales(lo, hi, 0, S.max(counts) * 1.08);
    let s = axes({ xScale: sc.xScale, yScale: sc.yScale, xTicks: sc.xt.ticks, yTicks: sc.yt.ticks, xFmt: numFmt(sc.xt.step), yFmt: (t) => String(Math.round(t)), xLabel: o.xLabel, yLabel: 'count' });
    counts.forEach((c, i) => {
      const x0 = sc.xScale(lo + i * step), x1 = sc.xScale(lo + (i + 1) * step);
      s += `<rect x="${x0 + 0.5}" y="${sc.yScale(c)}" width="${Math.max(1, x1 - x0 - 1)}" height="${sc.yScale(0) - sc.yScale(c)}" fill="${PALETTE[0]}" fill-opacity="0.75" data-tip="${fmtVal(lo + i * step)} – ${fmtVal(lo + (i + 1) * step)}: ${c}"/>`;
    });
    const med = S.median(v);
    s += `<line x1="${sc.xScale(med)}" x2="${sc.xScale(med)}" y1="${M.t}" y2="${H - M.b}" stroke="${FLAG}" stroke-dasharray="5 4" stroke-width="1.6"/><text x="${sc.xScale(med) + 5}" y="${M.t + 12}" fill="${FLAG}" font-size="12">median ${fmtVal(med)}</text>`;
    return frame(o.title, s);
  }

  // ---------------------------------------------------------------- image-analysis bar (area distribution) re-uses histogram

  // ---------------------------------------------------------------- tooltip + export helpers (browser only)
  function attachTooltips(container) {
    if (typeof document === 'undefined') return;
    let tip = document.getElementById('chart-tip');
    if (!tip) { tip = document.createElement('div'); tip.id = 'chart-tip'; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip); }
    container.querySelectorAll('[data-tip]').forEach((n) => {
      n.addEventListener('mousemove', (e) => { tip.textContent = n.getAttribute('data-tip'); tip.style.display = 'block'; tip.style.left = Math.min(window.innerWidth - 260, e.clientX + 14) + 'px'; tip.style.top = e.clientY + 14 + 'px'; });
      n.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    });
  }
  function svgToBlobUrl(svgString) { return URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' })); }
  function svgToPng(svgString, scale) {
    return new Promise((resolve, reject) => {
      const m = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(svgString);
      const w = m ? +m[1] : W, h = m ? +m[2] : H;
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = w * (scale || 2); c.height = h * (scale || 2);
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => resolve(b), 'image/png');
      };
      img.onerror = reject;
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgString.replace('width="100%"', `width="${w}" height="${h}"`));
    });
  }

  return { PALETTE, FLAG, lineChart, scatter, boxPlot, heatmap, histogram, attachTooltips, svgToBlobUrl, svgToPng, niceTicks, esc, fmtVal };
});
