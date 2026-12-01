/* images.js — PLACEHOLDER image analysis: Otsu threshold + connected-component counting.
 * Classical image processing, no machine learning. A deep-learning segmenter (Cellpose, StarDist …)
 * would replace analyze() through the same adapter interface and return the same {objects, ...} shape. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'));
  else root.Images = factory(root.Stats);
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';

  function toGray(img) {
    const { width: w, height: h, data } = img, g = new Float32Array(w * h);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) g[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    return g;
  }
  function blur3(g, w, h) {
    const o = new Float32Array(g.length);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) { s += g[yy * w + xx]; n++; }
      }
      o[y * w + x] = s / n;
    }
    return o;
  }
  function otsu(g) {
    const hist = new Array(256).fill(0);
    for (let i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, Math.round(g[i])))]++;
    const total = g.length;
    let sum = 0; for (let t = 0; t < 256; t++) sum += t * hist[t];
    let sB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sB += t * hist[t];
      const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  /** @param img {width,height,data(RGBA)}  @param opts {threshold:'otsu'|number, invert:'auto'|boolean, minArea:number, blur:boolean} */
  function analyze(img, opts) {
    opts = opts || {};
    const w = img.width, h = img.height;
    let g = toGray(img);
    if (opts.blur !== false) g = blur3(g, w, h);
    const thr = opts.threshold === 'otsu' || opts.threshold == null ? otsu(g) : Number(opts.threshold);
    let brightCount = 0; for (let i = 0; i < g.length; i++) if (g[i] > thr) brightCount++;
    const invert = opts.invert === 'auto' || opts.invert == null ? brightCount / g.length > 0.5 : !!opts.invert;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) mask[i] = (invert ? g[i] <= thr : g[i] > thr) ? 1 : 0;

    const minArea = opts.minArea == null ? 12 : opts.minArea;
    const labels = new Int32Array(w * h), objs = [], stack = [];
    for (let s = 0; s < mask.length; s++) {
      if (!mask[s] || labels[s]) continue;
      const id = objs.length + 1;
      let area = 0, sx = 0, sy = 0, minX = w, minY = h, maxX = 0, maxY = 0;
      stack.push(s); labels[s] = id;
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p / w) | 0;
        area++; sx += x; sy += y;
        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (mask[q] && !labels[q]) { labels[q] = id; stack.push(q); }
        }
      }
      objs.push({ id, area, cx: sx / area, cy: sy / area, minX, minY, maxX, maxY });
    }
    const kept = objs.filter((o) => o.area >= minArea);
    const areas = kept.map((o) => o.area);
    const med = areas.length ? S.median(areas) : 0;
    let estimated = 0;
    kept.forEach((o, i) => {
      o.index = i + 1; o.flag = null; o.estimate = 1;
      if (med && o.area > 1.8 * med) { o.estimate = Math.max(2, Math.round(o.area / med)); o.flag = 'clump'; o.reason = `area ${o.area}px is ${(o.area / med).toFixed(1)}× the median object (${Math.round(med)}px): probably ${o.estimate} touching objects`; }
      else if (med && o.area < 0.35 * med) { o.flag = 'small'; o.reason = `area ${o.area}px is only ${(o.area / med * 100).toFixed(0)}% of the median object: possible debris or a fragment`; o.estimate = 0; }
      estimated += o.estimate;
    });
    return {
      width: w, height: h, threshold: thr, invert, minArea, objects: kept, mask, nRemovedSmall: objs.length - kept.length,
      stats: { count: kept.length, estimatedCount: estimated, medianArea: med, meanArea: S.mean(areas), sdArea: areas.length > 1 ? S.sd(areas) : NaN, minArea: areas.length ? S.min(areas) : NaN, maxArea: areas.length ? S.max(areas) : NaN },
      flags: kept.filter((o) => o.flag),
    };
  }

  /** Synthetic microscopy-like image: bright round cells on a noisy dark background, a few touching pairs and some debris. */
  function generateSample(width, height, seed) {
    width = width || 640; height = height || 480;
    const R = S.rng(seed == null ? 5 : seed);
    const gauss = () => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
    const cells = [];
    let guard = 0;
    while (cells.length < 62 && guard++ < 5000) {
      const r = 9 + R() * 5, x = r + 6 + R() * (width - 2 * r - 12), y = r + 6 + R() * (height - 2 * r - 12);
      if (cells.every((c) => Math.hypot(c.x - x, c.y - y) > c.r + r + 6)) cells.push({ x, y, r, peak: 190 + R() * 50 });
    }
    for (let k = 0; k < 4; k++) { // deliberately touching pairs
      const a = cells[Math.floor(R() * cells.length)], ang = R() * Math.PI * 2, r = 9 + R() * 4;
      const x = a.x + Math.cos(ang) * (a.r + r) * 0.85, y = a.y + Math.sin(ang) * (a.r + r) * 0.85;
      if (x > r && y > r && x < width - r && y < height - r) cells.push({ x, y, r, peak: 190 + R() * 50 });
    }
    for (let k = 0; k < 5; k++) cells.push({ x: 10 + R() * (width - 20), y: 10 + R() * (height - 20), r: 2.2 + R() * 1.4, peak: 150 + R() * 60 }); // debris
    const data = new Uint8ClampedArray(width * height * 4);
    const bg = new Float32Array(width * height).fill(34);
    for (const c of cells) {
      const x0 = Math.max(0, Math.floor(c.x - c.r - 3)), x1 = Math.min(width - 1, Math.ceil(c.x + c.r + 3));
      const y0 = Math.max(0, Math.floor(c.y - c.r - 3)), y1 = Math.min(height - 1, Math.ceil(c.y + c.r + 3));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x - c.x, y - c.y), cover = Math.max(0, Math.min(1, (c.r + 0.8 - d) / 1.6));
        if (cover > 0) { const v = 34 + (c.peak - 34) * cover * (0.85 + 0.15 * (1 - d / c.r)); if (v > bg[y * width + x]) bg[y * width + x] = v; }
      }
    }
    for (let i = 0; i < width * height; i++) {
      const v = Math.max(0, Math.min(255, bg[i] + gauss() * 5));
      data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v; data[i * 4 + 3] = 255;
    }
    return { width, height, data, truth: cells.length - 5 }; // truth counts cells (incl. touching pairs), not debris
  }

  return { toGray, blur3, otsu, analyze, generateSample };
});
