/* stats.js — small, dependency-free statistics toolkit.
 * Everything the "Statistics" tab reports is computed here, locally and deterministically
 * (no AI involved), so every number can be audited and reproduced in the exported Python script. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Stats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const finite = (a) => a.filter(isNum);
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  const mean = (a) => (a.length ? sum(a) / a.length : NaN);
  const variance = (a) => {
    const n = a.length; if (n < 2) return NaN;
    const m = mean(a); let s = 0;
    for (let i = 0; i < n; i++) s += (a[i] - m) * (a[i] - m);
    return s / (n - 1);
  };
  const sd = (a) => Math.sqrt(variance(a));
  const sortedCopy = (a) => a.slice().sort((x, y) => x - y);
  const quantileSorted = (s, p) => {
    if (!s.length) return NaN;
    const h = (s.length - 1) * p, lo = Math.floor(h), hi = Math.ceil(h);
    return s[lo] + (h - lo) * (s[hi] - s[lo]);
  };
  const quantile = (a, p) => quantileSorted(sortedCopy(a), p);
  const median = (a) => quantile(a, 0.5);
  const mad = (a) => { const m = median(a); return median(a.map((v) => Math.abs(v - m))); };
  const min = (a) => { let m = Infinity; for (const v of a) if (v < m) m = v; return m; };
  const max = (a) => { let m = -Infinity; for (const v of a) if (v > m) m = v; return m; };

  // ---------- special functions ----------
  function lgamma(x) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) ser += c[j] / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  function betacf(a, b, x) {
    const MAXIT = 500, EPS = 3e-16, FPMIN = 1e-300;
    const qab = a + b, qap = a + 1, qam = a - 1;
    let c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    let h = d;
    for (let m = 1; m <= MAXIT; m++) {
      const m2 = 2 * m;
      let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c; h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return h;
  }
  // regularized incomplete beta I_x(a,b)
  function betai(x, a, b) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    if (x < (a + 1) / (a + b + 2)) return bt * betacf(a, b, x) / a;
    return 1 - bt * betacf(b, a, 1 - x) / b;
  }
  function gser(a, x) {
    let ap = a, del = 1 / a, s = del;
    for (let n = 0; n < 1000; n++) { ap++; del *= x / ap; s += del; if (Math.abs(del) < Math.abs(s) * 1e-16) break; }
    return s * Math.exp(-x + a * Math.log(x) - lgamma(a));
  }
  function gcf(a, x) {
    const FPMIN = 1e-300;
    let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (let i = 1; i < 1000; i++) {
      const an = -i * (i - a);
      b += 2; d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; const del = d * c; h *= del;
      if (Math.abs(del - 1) < 1e-16) break;
    }
    return Math.exp(-x + a * Math.log(x) - lgamma(a)) * h;
  }
  const gammaP = (a, x) => (x <= 0 ? 0 : x < a + 1 ? gser(a, x) : 1 - gcf(a, x));
  const gammaQ = (a, x) => (x <= 0 ? 1 : x < a + 1 ? 1 - gser(a, x) : gcf(a, x));

  const erfc = (x) => (x >= 0 ? gammaQ(0.5, x * x) : 1 + gammaP(0.5, x * x));
  const normCDF = (z) => 0.5 * erfc(-z / Math.SQRT2);
  const normSF = (z) => 0.5 * erfc(z / Math.SQRT2);
  function normQuantile(p) {
    let lo = -40, hi = 40;
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (normCDF(mid) < p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  // two-sided tail probability P(|T| > |t|)
  const tTwoSided = (t, df) => betai(df / (df + t * t), df / 2, 0.5);
  function tCDF(t, df) { const p = 0.5 * tTwoSided(t, df); return t > 0 ? 1 - p : p; }
  function tQuantile(p, df) {
    let lo = -1e4, hi = 1e4;
    for (let i = 0; i < 300; i++) { const mid = (lo + hi) / 2; if (tCDF(mid, df) < p) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  }
  const fSF = (F, d1, d2) => (F <= 0 ? 1 : betai(d2 / (d2 + d1 * F), d2 / 2, d1 / 2));
  const chi2SF = (x, df) => gammaQ(df / 2, x / 2);

  // ---------- ranks ----------
  function ranks(a) {
    const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
    const r = new Array(a.length);
    const ties = [];
    let i = 0;
    while (i < idx.length) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      if (j > i) ties.push(j - i + 1);
      i = j + 1;
    }
    return { ranks: r, ties };
  }

  // ---------- shape / normality ----------
  function skewKurt(a) {
    const n = a.length, m = mean(a);
    let m2 = 0, m3 = 0, m4 = 0;
    for (const v of a) { const d = v - m; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
    m2 /= n; m3 /= n; m4 /= n;
    return { skew: m3 / Math.pow(m2, 1.5), kurt: m4 / (m2 * m2) };
  }
  // Jarque–Bera normality test (chi-square, 2 df). Unreliable for small n; callers should warn.
  function jarqueBera(a) {
    const n = a.length;
    if (n < 4 || sd(a) === 0) return { JB: NaN, p: NaN, n, skew: NaN, kurt: NaN };
    const { skew, kurt } = skewKurt(a);
    const JB = n / 6 * (skew * skew + (kurt - 3) * (kurt - 3) / 4);
    return { JB, p: Math.exp(-JB / 2), n, skew, kurt };
  }

  // ---------- two groups ----------
  function welch(a, b, conf) {
    conf = conf || 0.95;
    const n1 = a.length, n2 = b.length, m1 = mean(a), m2 = mean(b), v1 = variance(a), v2 = variance(b);
    const se2 = v1 / n1 + v2 / n2, se = Math.sqrt(se2), diff = m1 - m2;
    const t = diff / se;
    const df = se2 * se2 / ((v1 / n1) * (v1 / n1) / (n1 - 1) + (v2 / n2) * (v2 / n2) / (n2 - 1));
    const p = tTwoSided(Math.abs(t), df);
    const tq = tQuantile(1 - (1 - conf) / 2, df);
    const sp = Math.sqrt(((n1 - 1) * v1 + (n2 - 1) * v2) / (n1 + n2 - 2));
    const d = diff / sp;
    const g = d * (1 - 3 / (4 * (n1 + n2) - 9));
    const seD = Math.sqrt((n1 + n2) / (n1 * n2) + d * d / (2 * (n1 + n2)));
    const zq = normQuantile(1 - (1 - conf) / 2);
    return {
      test: 'welch', n1, n2, mean1: m1, mean2: m2, sd1: Math.sqrt(v1), sd2: Math.sqrt(v2),
      diff, se, t, df, p, ci: [diff - tq * se, diff + tq * se],
      cohenD: d, hedgesG: g, dCI: [d - zq * seD, d + zq * seD], conf,
    };
  }
  function mannWhitney(a, b) {
    const n1 = a.length, n2 = b.length, N = n1 + n2;
    const { ranks: r, ties } = ranks(a.concat(b));
    let R1 = 0; for (let i = 0; i < n1; i++) R1 += r[i];
    const U1 = R1 - n1 * (n1 + 1) / 2;
    const mu = n1 * n2 / 2;
    const tieTerm = ties.reduce((s, t) => s + (t * t * t - t), 0);
    const sigma2 = n1 * n2 / 12 * ((N + 1) - tieTerm / (N * (N - 1)));
    const z = (Math.abs(U1 - mu) - 0.5) / Math.sqrt(sigma2);
    const p = Math.min(1, 2 * normSF(Math.max(0, z)));
    return { test: 'mannwhitney', n1, n2, U: U1, z, p, rankBiserial: 2 * U1 / (n1 * n2) - 1 };
  }

  // ---------- k groups ----------
  function anova(groups) {
    const gs = groups.filter((g) => g.length > 0);
    const k = gs.length, N = gs.reduce((s, g) => s + g.length, 0);
    const all = [].concat(...gs), gm = mean(all);
    let ssb = 0, ssw = 0;
    for (const g of gs) {
      const m = mean(g);
      ssb += g.length * (m - gm) * (m - gm);
      for (const v of g) ssw += (v - m) * (v - m);
    }
    const df1 = k - 1, df2 = N - k;
    const msb = ssb / df1, msw = ssw / df2;
    const F = msb / msw;
    const p = fSF(F, df1, df2);
    const sst = ssb + ssw;
    return { test: 'anova', k, N, F, df1, df2, p, ssb, ssw, etaSq: ssb / sst, omegaSq: Math.max(0, (ssb - df1 * msw) / (sst + msw)) };
  }
  // Brown–Forsythe (median-centred Levene) test for equal variances
  function levene(groups) {
    const z = groups.filter((g) => g.length > 0).map((g) => { const m = median(g); return g.map((v) => Math.abs(v - m)); });
    const r = anova(z);
    return { W: r.F, df1: r.df1, df2: r.df2, p: r.p };
  }
  function kruskal(groups) {
    const gs = groups.filter((g) => g.length > 0);
    const N = gs.reduce((s, g) => s + g.length, 0);
    const { ranks: r, ties } = ranks([].concat(...gs));
    let pos = 0, H = 0;
    for (const g of gs) {
      let R = 0; for (let i = 0; i < g.length; i++) R += r[pos + i];
      pos += g.length; H += R * R / g.length;
    }
    H = 12 / (N * (N + 1)) * H - 3 * (N + 1);
    const tie = 1 - ties.reduce((s, t) => s + (t * t * t - t), 0) / (N * N * N - N);
    H /= tie;
    const df = gs.length - 1;
    return { test: 'kruskal', k: gs.length, N, H, df, p: chi2SF(H, df), epsilonSq: H * (N + 1) / (N * N - 1) };
  }

  // ---------- multiple comparisons ----------
  function holm(ps) {
    const m = ps.length;
    const order = ps.map((p, i) => [p, i]).sort((x, y) => x[0] - y[0]);
    const adj = new Array(m);
    let prev = 0;
    order.forEach(([p, i], j) => {
      const v = Math.min(1, (m - j) * p);
      prev = Math.max(prev, v);
      adj[i] = prev;
    });
    return adj;
  }
  const bonferroni = (ps) => ps.map((p) => Math.min(1, p * ps.length));

  // ---------- regression / correlation ----------
  function linreg(x, y) {
    const n = x.length, mx = mean(x), my = mean(y);
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = 0; i < n; i++) { sxx += (x[i] - mx) * (x[i] - mx); sxy += (x[i] - mx) * (y[i] - my); syy += (y[i] - my) * (y[i] - my); }
    const slope = sxy / sxx, intercept = my - slope * mx;
    const r = sxy / Math.sqrt(sxx * syy);
    let sse = 0;
    for (let i = 0; i < n; i++) { const e = y[i] - (intercept + slope * x[i]); sse += e * e; }
    return { n, slope, intercept, r, r2: r * r, sse, sxx, syy, mx, my };
  }
  function pearson(x, y, conf) {
    conf = conf || 0.95;
    const L = linreg(x, y), n = L.n;
    const r = L.r, df = n - 2;
    const t = r * Math.sqrt(df / (1 - r * r));
    const p = Math.abs(r) >= 1 ? 0 : tTwoSided(Math.abs(t), df);
    let ci = [NaN, NaN];
    if (n > 3 && Math.abs(r) < 1) {
      const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3), zq = normQuantile(1 - (1 - conf) / 2);
      ci = [Math.tanh(z - zq * se), Math.tanh(z + zq * se)];
    }
    const seSlope = Math.sqrt(L.sse / df / L.sxx);
    const tq = tQuantile(1 - (1 - conf) / 2, df);
    return {
      test: 'pearson', n, r, r2: L.r2, t, df, p, ci, slope: L.slope, intercept: L.intercept,
      slopeSE: seSlope, slopeCI: [L.slope - tq * seSlope, L.slope + tq * seSlope], conf,
    };
  }
  function spearman(x, y) {
    const rx = ranks(x).ranks, ry = ranks(y).ranks;
    const r = pearson(rx, ry);
    return { test: 'spearman', n: r.n, rho: r.r, p: r.p };
  }

  // ---------- change point (single break, piecewise linear) ----------
  function bestBreakpoint(x, y, minSeg) {
    minSeg = minSeg || 5;
    const n = x.length;
    if (n < 2 * minSeg) return null;
    const cx = [0], cy = [0], cxx = [0], cxy = [0], cyy = [0];
    for (let i = 0; i < n; i++) {
      cx.push(cx[i] + x[i]); cy.push(cy[i] + y[i]); cxx.push(cxx[i] + x[i] * x[i]);
      cxy.push(cxy[i] + x[i] * y[i]); cyy.push(cyy[i] + y[i] * y[i]);
    }
    const sse = (a, b) => { // [a,b)
      const m = b - a; if (m < 2) return 0;
      const sx = cx[b] - cx[a], sy = cy[b] - cy[a];
      const sxx = cxx[b] - cxx[a] - sx * sx / m, syy = cyy[b] - cyy[a] - sy * sy / m, sxy = cxy[b] - cxy[a] - sx * sy / m;
      return sxx > 0 ? Math.max(0, syy - sxy * sxy / sxx) : syy;
    };
    const sse1 = sse(0, n);
    let best = null;
    for (let k = minSeg; k <= n - minSeg; k++) {
      const s = sse(0, k) + sse(k, n);
      if (!best || s < best.sse2) best = { index: k, sse2: s };
    }
    if (!best) return null;
    const L = linreg(x.slice(0, best.index), y.slice(0, best.index));
    const R = linreg(x.slice(best.index), y.slice(best.index));
    return {
      index: best.index, x: x[best.index], sse1, sse2: best.sse2,
      reduction: sse1 > 0 ? 1 - best.sse2 / sse1 : 0,
      slopeBefore: L.slope, slopeAfter: R.slope,
    };
  }

  // ---------- clustering ----------
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const dist2 = (p, q) => { let s = 0; for (let i = 0; i < p.length; i++) { const d = p[i] - q[i]; s += d * d; } return s; };
  function standardize(rows) {
    const d = rows[0].length, mu = [], sg = [];
    for (let j = 0; j < d; j++) { const col = rows.map((r) => r[j]); mu.push(mean(col)); const s = sd(col); sg.push(s > 0 ? s : 1); }
    return { z: rows.map((r) => r.map((v, j) => (v - mu[j]) / sg[j])), mu, sg };
  }
  function kmeans(pts, k, opts) {
    opts = opts || {};
    const nInit = opts.nInit || 8, seed = opts.seed == null ? 42 : opts.seed;
    const R = rng(seed);
    let best = null;
    for (let run = 0; run < nInit; run++) {
      const centers = [pts[Math.floor(R() * pts.length)].slice()];
      while (centers.length < k) {
        const d = pts.map((p) => Math.min(...centers.map((c) => dist2(p, c))));
        const tot = sum(d); let r = R() * tot, i = 0;
        for (; i < d.length - 1; i++) { r -= d[i]; if (r <= 0) break; }
        centers.push(pts[i].slice());
      }
      let labels = new Array(pts.length).fill(0);
      for (let it = 0; it < 100; it++) {
        let changed = false;
        for (let i = 0; i < pts.length; i++) {
          let bi = 0, bd = Infinity;
          for (let c = 0; c < k; c++) { const dd = dist2(pts[i], centers[c]); if (dd < bd) { bd = dd; bi = c; } }
          if (labels[i] !== bi) { labels[i] = bi; changed = true; }
        }
        const dim = pts[0].length, acc = centers.map(() => new Array(dim).fill(0)), cnt = new Array(k).fill(0);
        for (let i = 0; i < pts.length; i++) { cnt[labels[i]]++; for (let j = 0; j < dim; j++) acc[labels[i]][j] += pts[i][j]; }
        for (let c = 0; c < k; c++) if (cnt[c]) centers[c] = acc[c].map((v) => v / cnt[c]);
        if (!changed) break;
      }
      let inertia = 0;
      for (let i = 0; i < pts.length; i++) inertia += dist2(pts[i], centers[labels[i]]);
      if (!best || inertia < best.inertia) best = { labels: labels.slice(), centers: centers.map((c) => c.slice()), inertia };
    }
    return best;
  }
  function silhouette(pts, labels) {
    const n = pts.length, ks = [...new Set(labels)];
    if (ks.length < 2) return 0;
    let tot = 0;
    for (let i = 0; i < n; i++) {
      const sums = {}, cnts = {};
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const l = labels[j];
        sums[l] = (sums[l] || 0) + Math.sqrt(dist2(pts[i], pts[j]));
        cnts[l] = (cnts[l] || 0) + 1;
      }
      const own = labels[i];
      const a = cnts[own] ? sums[own] / cnts[own] : 0;
      let b = Infinity;
      for (const l of ks) if (l !== own && cnts[l]) b = Math.min(b, sums[l] / cnts[l]);
      tot += cnts[own] ? (b - a) / Math.max(a, b) : 0;
    }
    return tot / n;
  }

  return {
    isNum, finite, sum, mean, variance, sd, median, mad, quantile, quantileSorted, sortedCopy, min, max,
    lgamma, betai, gammaP, gammaQ, erfc, normCDF, normSF, normQuantile, tCDF, tQuantile, tTwoSided, fSF, chi2SF,
    ranks, skewKurt, jarqueBera, welch, mannWhitney, anova, levene, kruskal, holm, bonferroni,
    linreg, pearson, spearman, bestBreakpoint, rng, standardize, kmeans, silhouette,
  };
});
