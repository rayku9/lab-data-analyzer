/* analyze.js — the PLACEHOLDER analysis core.
 * Everything here is classical, rule-based statistics (robust z-scores, rolling medians, k-means, hypothesis-test rules).
 * No machine learning is involved. ai-adapter.js wraps these functions behind an interface, so a real model
 * (Isolation Forest, an LLM, Cellpose …) can replace any of them without touching the UI. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'), require('./clean.js'));
  else root.Analyze = factory(root.Stats, root.Clean);
})(typeof self !== 'undefined' ? self : this, function (S, C) {
  'use strict';

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const sig = (v, d) => (isNum(v) ? Number(v.toPrecision(d || 3)) : v);
  const colName = (t, j) => t.columns[j].name;
  const letter = (i) => String.fromCharCode(65 + (i % 26));

  // ============================================================ outliers
  function detectOutliers(table, roles, opts) {
    opts = opts || {};
    const cols = opts.cols && opts.cols.length ? opts.cols : roles.values;
    const method = opts.method === 'auto' || !opts.method ? (roles.time >= 0 ? 'hampel' : 'mad') : opts.method;
    const threshold = opts.threshold || (method === 'iqr' ? 1.5 : method === 'mad' ? 3.5 : 4);
    const flags = [];
    cols.forEach((j) => {
      if (method === 'hampel') {
        C.seriesOrder(table, roles).forEach((s) => {
          const pos = s.idx.filter((i) => isNum(table.rows[i][j]));
          const y = pos.map((i) => table.rows[i][j]);
          if (y.length < 7) return;
          const nz = C.robustNoise(y), half = 3;
          y.forEach((v, k) => {
            const w = y.slice(Math.max(0, k - half), Math.min(y.length, k + half + 1));
            const med = S.median(w), sc = Math.max(1.4826 * S.mad(w), nz || 0, 1e-12);
            const score = Math.abs(v - med) / sc;
            if (score > threshold) flags.push({ row: pos[k], rowId: table.rowIds[pos[k]], col: j, value: v, score, expected: med, series: s.key, method: 'hampel',
              reason: `${sig(v)} is ${score.toFixed(1)} robust SDs from the local median (${sig(med)}) of the neighbouring readings` });
          });
        });
      } else {
        const idx = [], y = [];
        table.rows.forEach((r, i) => { if (isNum(r[j])) { idx.push(i); y.push(r[j]); } });
        if (y.length < 8) return;
        if (method === 'mad') {
          const med = S.median(y); let m = S.mad(y);
          const alt = S.mean(y.map((v) => Math.abs(v - med)));
          const useMean = m === 0;
          const denom = useMean ? 1.253314 * alt : m / 0.6745;
          if (!(denom > 0)) return;
          y.forEach((v, k) => {
            const z = Math.abs(v - med) / denom;
            if (z > threshold) flags.push({ row: idx[k], rowId: table.rowIds[idx[k]], col: j, value: v, score: z, expected: med, method: 'mad',
              reason: `${sig(v)} is ${z.toFixed(1)} robust SDs from the column median (${sig(med)})` });
          });
        } else {
          const q1 = S.quantile(y, 0.25), q3 = S.quantile(y, 0.75), iqr = q3 - q1;
          const lo = q1 - threshold * iqr, hi = q3 + threshold * iqr;
          y.forEach((v, k) => {
            if (v < lo || v > hi) flags.push({ row: idx[k], rowId: table.rowIds[idx[k]], col: j, value: v, score: iqr > 0 ? (v < lo ? lo - v : v - hi) / iqr : Infinity, expected: S.median(y), method: 'iqr',
              reason: `${sig(v)} is outside the ${threshold}×IQR fences [${sig(lo)}, ${sig(hi)}]` });
          });
        }
      }
    });
    flags.sort((a, b) => b.score - a.score);
    return { method, threshold, flags };
  }

  // ============================================================ per-series summaries & replicate-level outliers
  function seriesSummary(table, roles, col, stat) {
    stat = stat || 'mean';
    const out = [];
    C.seriesOrder(table, roles).forEach((s) => {
      const x = C.seriesAxis(table, roles, s.idx);
      const pts = s.idx.map((i, k) => [x[k], table.rows[i][col], i]).filter((q) => isNum(q[1]));
      if (!pts.length) return;
      const y = pts.map((q) => q[1]);
      let v;
      if (stat === 'mean') v = S.mean(y);
      else if (stat === 'median') v = S.median(y);
      else if (stat === 'max') v = S.max(y);
      else if (stat === 'last') v = y[y.length - 1];
      else if (stat === 'auc') { v = 0; for (let k = 1; k < pts.length; k++) v += (pts[k][0] - pts[k - 1][0]) * (pts[k][1] + pts[k - 1][1]) / 2; }
      else if (stat === 'rate') { const g = maxGrowthRate(pts.map((q) => q[0]), y); v = g ? g.rate : NaN; }
      else v = S.mean(y);
      const g = roles.group >= 0 ? table.rows[pts[0][2]][roles.group] : null;
      out.push({ key: s.key, group: g == null ? null : String(g), value: v, n: pts.length, rowIds: s.idx.map((i) => table.rowIds[i]) });
    });
    return out;
  }
  const STAT_LABEL = { mean: 'mean', median: 'median', max: 'maximum', last: 'final value', auc: 'area under the curve', rate: 'maximum growth rate (ln-units per time unit)' };

  function sampleLevelOutliers(table, roles, col, stat) {
    if (roles.series < 0) return { items: [], flags: [], stat: stat || 'mean', skipped: 'No series/sample column is set, so replicate-level comparison is not possible.' };
    const items = seriesSummary(table, roles, col, stat).filter((o) => isNum(o.value));
    const byG = new Map();
    items.forEach((o) => { const k = o.group == null ? '(all)' : o.group; if (!byG.has(k)) byG.set(k, []); byG.get(k).push(o); });
    const flags = [];
    byG.forEach((arr, g) => {
      if (arr.length < 3) { arr.forEach((o) => { o.z = NaN; }); return; }
      const vals = arr.map((o) => o.value), med = S.median(vals);
      let scale = S.mad(vals) / 0.6745;
      const floor = 0.05 * Math.abs(med) + 1e-12; // replicates are expected to agree to ~5%; also avoids infinite z when they agree to the last digit
      scale = Math.max(scale, floor);
      arr.forEach((o) => {
        o.z = (o.value - med) / scale;
        if (Math.abs(o.z) > 3.5) flags.push({ key: o.key, group: o.group, value: o.value, z: o.z, groupMedian: med, col, stat: stat || 'mean',
          reason: `${STAT_LABEL[stat || 'mean']} of ${o.key} (${sig(o.value)}) is ${Math.abs(o.z).toFixed(1)} robust SDs ${o.z < 0 ? 'below' : 'above'} the median of its group${g === '(all)' ? '' : ' ' + g} (${sig(med)})` });
      });
    });
    flags.sort((a, b) => Math.abs(b.z) - Math.abs(a.z));
    return { items, flags, stat: stat || 'mean' };
  }

  function maxGrowthRate(x, y, win) {
    win = win || 5;
    const pts = x.map((v, i) => [v, y[i]]).filter((q) => q[1] > 0);
    if (pts.length < win) return null;
    let best = null;
    for (let i = 0; i + win <= pts.length; i++) {
      const seg = pts.slice(i, i + win);
      const L = S.linreg(seg.map((q) => q[0]), seg.map((q) => Math.log(q[1])));
      if (isFinite(L.slope) && (!best || L.slope > best.rate)) best = { rate: L.slope, at: (seg[0][0] + seg[win - 1][0]) / 2, r2: L.r2, doublingTime: Math.log(2) / L.slope };
    }
    return best;
  }

  // ============================================================ trend change (single break point)
  function changePoint(table, roles, col, opts) {
    opts = opts || {};
    const order = C.seriesOrder(table, roles);
    let x, y;
    if (order.length === 1) {
      const idx = order[0].idx.filter((i) => isNum(table.rows[i][col]));
      const xa = C.seriesAxis(table, roles, order[0].idx);
      const pos = new Map(order[0].idx.map((i, k) => [i, xa[k]]));
      x = idx.map((i) => pos.get(i)); y = idx.map((i) => table.rows[i][col]);
    } else { // several series: use the mean curve at each time point
      if (roles.time < 0) return { error: 'A time column is needed to compare several series.' };
      const m = new Map();
      table.rows.forEach((r) => { if (isNum(r[roles.time]) && isNum(r[col])) { if (!m.has(r[roles.time])) m.set(r[roles.time], []); m.get(r[roles.time]).push(r[col]); } });
      const ks = [...m.keys()].sort((a, b) => a - b);
      x = ks; y = ks.map((k) => S.mean(m.get(k)));
    }
    let useLog = !!opts.log;
    if (useLog && y.some((v) => !(v > 0))) useLog = false;
    const yy = useLog ? y.map(Math.log) : y;
    const bp = S.bestBreakpoint(x, yy, opts.minSeg || 5);
    if (!bp) return { error: 'Too few readings to look for a trend change (need at least 10).' };
    const verdict = bp.reduction >= 0.5 ? 'strong' : bp.reduction >= 0.2 ? 'moderate' : 'weak';
    return { x, y, yy, usedLog: useLog, bp, verdict, col, nPoints: x.length, aggregated: order.length > 1 };
  }

  // ============================================================ clustering
  function clusterAnalysis(table, roles, opts) {
    opts = opts || {};
    const level = opts.level || (roles.series >= 0 ? 'series' : 'row');
    const cols = opts.cols && opts.cols.length ? opts.cols : roles.values;
    let items = [], feats = [], featNames = [];
    if (level === 'series') {
      cols.forEach((j) => { featNames.push(colName(table, j) + ' (mean)', colName(table, j) + ' (max)', colName(table, j) + ' (slope)'); });
      C.seriesOrder(table, roles).forEach((s) => {
        const row = [];
        let ok = true;
        cols.forEach((j) => {
          const x = C.seriesAxis(table, roles, s.idx);
          const pts = s.idx.map((i, k) => [x[k], table.rows[i][j]]).filter((q) => isNum(q[1]));
          if (pts.length < 3) { ok = false; return; }
          const y = pts.map((q) => q[1]);
          row.push(S.mean(y), S.max(y), S.linreg(pts.map((q) => q[0]), y).slope);
        });
        if (ok) { items.push({ key: s.key, group: roles.group >= 0 ? String(table.rows[s.idx[0]][roles.group]) : null }); feats.push(row); }
      });
    } else {
      featNames = cols.map((j) => colName(table, j));
      table.rows.forEach((r, i) => {
        if (cols.every((j) => isNum(r[j]))) { items.push({ key: 'row ' + (table.rowIds[i] + 1), rowId: table.rowIds[i] }); feats.push(cols.map((j) => r[j])); }
      });
    }
    if (feats.length < 6) return { error: 'Too few complete observations to cluster (need at least 6).' };
    const { z } = S.standardize(feats);
    const R = S.rng(7);
    let sample = z; if (z.length > 1200) { sample = []; const used = new Set(); while (sample.length < 1200) { const k = Math.floor(R() * z.length); if (!used.has(k)) { used.add(k); sample.push(z[k]); } } }
    const kMax = Math.max(2, Math.min(6, Math.floor(z.length / 3)));
    const sampleIdx = [];
    if (z.length > 1200) { const used = new Set(); while (sampleIdx.length < 1200) { const q = Math.floor(R() * z.length); if (!used.has(q)) { used.add(q); sampleIdx.push(q); } } }
    else for (let q = 0; q < z.length; q++) sampleIdx.push(q);
    const sampleZ = sampleIdx.map((q) => z[q]);
    const tried = [];
    const ks = opts.k && opts.k !== 'auto' ? [Number(opts.k)] : Array.from({ length: kMax - 1 }, (_, i) => i + 2);
    ks.forEach((k) => {
      const km = S.kmeans(z, k, { seed: 11, nInit: 6 });
      const sl = S.silhouette(sampleZ, sampleIdx.map((q) => km.labels[q]));
      tried.push({ k, silhouette: sl, km });
    });
    // parsimony: the smallest k whose silhouette is within 0.05 of the best
    const topSil = Math.max(...tried.map((t) => t.silhouette));
    const pick = tried.find((t) => t.silhouette >= topSil - 0.05);
    const best = { k: pick.k, km: pick.km, sl: pick.silhouette };
    // relabel clusters by size, largest first (A, B, C…)
    const counts = new Array(best.k).fill(0); best.km.labels.forEach((l) => counts[l]++);
    const rank = counts.map((c, i) => [c, i]).sort((a, b) => b[0] - a[0]).map((p) => p[1]);
    const remap = {}; rank.forEach((old, nw) => { remap[old] = nw; });
    const labels = best.km.labels.map((l) => remap[l]);
    labels.forEach((l, i) => { items[i].cluster = 'Cluster ' + letter(l); items[i].label = l; items[i].features = feats[i]; });
    const overall = featNames.map((_, f) => S.mean(feats.map((r) => r[f]))), overallSd = featNames.map((_, f) => S.sd(feats.map((r) => r[f])) || 1);
    const clusters = [];
    for (let c = 0; c < best.k; c++) {
      const members = items.filter((o) => o.label === c);
      const means = featNames.map((_, f) => S.mean(members.map((o) => o.features[f])));
      const dz = means.map((m, f) => (m - overall[f]) / overallSd[f]);
      const top = dz.map((d, f) => [d, f]).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0])).slice(0, 2).filter((p) => Math.abs(p[0]) >= 0.4);
      clusters.push({ name: 'Cluster ' + letter(c), size: members.length, means, description: top.length ? top.map((p) => `${p[0] > 0 ? 'higher' : 'lower'} ${featNames[p[1]]}`).join(', ') : 'close to the overall average on every feature' });
    }
    return { level, k: best.k, silhouette: best.sl, tried, items, clusters, featNames, feats, weak: best.sl < 0.25 };
  }

  // ============================================================ test advisor (rule-based placeholder for "which test should I use?")
  const MIN_N_NORMALITY = 8;
  function adviseGroups(groups, opts) {
    opts = opts || {};
    const names = Object.keys(groups).filter((k) => groups[k].length > 0);
    const arrs = names.map((k) => groups[k]);
    const warnings = [], why = [];
    const k = names.length;
    if (k < 2) return { error: 'At least two groups with data are needed.' };
    const ns = arrs.map((a) => a.length);
    const unit = opts.unit === 'series' ? 'series (e.g. wells)' : 'rows';
    if (opts.unit === 'row' && opts.hasSeries) warnings.push({ level: 'high', code: 'pseudoreplication', text: 'Pseudoreplication risk: each row is one reading from a series (e.g. one well measured many times). Treating repeated readings as independent samples inflates n and makes p-values look far smaller than they should be. Switch the unit of analysis to “each series”.' });
    const tiny = names.filter((nm, i) => ns[i] < 5), small = names.filter((nm, i) => ns[i] >= 5 && ns[i] < 10);
    if (tiny.length) warnings.push({ level: 'high', code: 'small_n', text: `Small sample: ${tiny.map((nm) => `“${nm}” (n = ${ns[names.indexOf(nm)]})`).join(', ')} ${tiny.length === 1 ? 'has' : 'have'} fewer than 5 observations. Tests have little power, normality cannot be checked, and effect-size estimates will be imprecise.` });
    if (small.length) warnings.push({ level: 'mid', code: 'small_n', text: `${small.map((nm) => `“${nm}” (n = ${ns[names.indexOf(nm)]})`).join(', ')} ${small.length === 1 ? 'has' : 'have'} fewer than 10 observations: treat results as exploratory.` });
    const maxN = Math.max(...ns), minN = Math.min(...ns);
    if (maxN / minN > 2) warnings.push({ level: 'low', code: 'unbalanced', text: `Group sizes are unbalanced (${names.map((nm, i) => nm + ' n=' + ns[i]).join(', ')}).` });
    const zeroVar = arrs.some((a) => S.variance(a) === 0);
    if (zeroVar) warnings.push({ level: 'mid', code: 'zero_variance', text: 'At least one group has zero variance (all values identical); test statistics may be undefined.' });
    const normal = names.map((nm, i) => {
      if (ns[i] < MIN_N_NORMALITY) return { group: nm, assessable: false, n: ns[i] };
      const jb = S.jarqueBera(arrs[i]);
      return { group: nm, assessable: true, n: ns[i], p: jb.p, skew: jb.skew, nonNormal: jb.p < 0.05 };
    });
    const anyNonNormal = normal.some((o) => o.assessable && o.nonNormal);
    const notAssessable = normal.some((o) => !o.assessable);
    let lev = null;
    if (!zeroVar && arrs.every((a) => a.length >= 2)) lev = S.levene(arrs);
    if (lev && lev.p < 0.05) warnings.push({ level: 'mid', code: 'unequal_var', text: `Variances differ between groups (Brown–Forsythe p = ${fmtP(lev.p)}). ${k === 2 ? 'Welch’s t-test is used because it does not assume equal variances.' : 'Welch-based pairwise tests are used for the follow-up comparisons.'}` });
    if (anyNonNormal) warnings.push({ level: 'mid', code: 'non_normal', text: 'At least one group departs from normality (Jarque–Bera p < 0.05), so a rank-based test is recommended.' });
    if (notAssessable) warnings.push({ level: 'low', code: 'normality_unknown', text: `Normality cannot be assessed in groups with n < ${MIN_N_NORMALITY}; the rank-based result is shown as a sensitivity check.` });

    let primary, secondary;
    if (k === 2) {
      primary = anyNonNormal ? 'mannwhitney' : 'welch'; secondary = anyNonNormal ? 'welch' : 'mannwhitney';
      why.push(anyNonNormal ? 'Two groups, and at least one is clearly non-normal → Mann–Whitney U (rank-based).' : 'Two independent groups → Welch’s t-test (compares means, does not assume equal variances).');
    } else {
      primary = anyNonNormal ? 'kruskal' : 'anova'; secondary = anyNonNormal ? 'anova' : 'kruskal';
      why.push(anyNonNormal ? `${k} groups, and at least one is clearly non-normal → Kruskal–Wallis (rank-based).` : `${k} independent groups → one-way ANOVA, followed by pairwise Welch tests with Holm correction.`);
    }
    why.push(`The unit of analysis is ${unit}; observations are treated as independent.`);
    return { names, ns, k, primary, secondary, why, warnings, normal, levene: lev };
  }

  function runTests(groups, advice) {
    const names = advice.names, arrs = names.map((n) => groups[n]);
    const out = { primary: null, secondary: null, pairwise: null };
    const run = (id) => {
      if (id === 'welch') return S.welch(arrs[0], arrs[1]);
      if (id === 'mannwhitney') return S.mannWhitney(arrs[0], arrs[1]);
      if (id === 'anova') return S.anova(arrs);
      if (id === 'kruskal') return S.kruskal(arrs);
      return null;
    };
    out.primary = run(advice.primary); out.secondary = run(advice.secondary);
    if (advice.k > 2) {
      const pairs = [];
      for (let a = 0; a < advice.k; a++) for (let b = a + 1; b < advice.k; b++) {
        const w = arrs[a].length > 1 && arrs[b].length > 1 ? S.welch(arrs[a], arrs[b]) : null;
        pairs.push({ a: names[a], b: names[b], res: w });
      }
      const valid = pairs.filter((p) => p.res && isNum(p.res.p));
      const adj = S.holm(valid.map((p) => p.res.p));
      valid.forEach((p, i) => { p.pAdj = adj[i]; });
      out.pairwise = pairs;
      if (pairs.length > 1) advice.warnings.push({ level: 'low', code: 'multiple_comparisons', text: `${pairs.length} pairwise comparisons were made, so p-values are Holm-adjusted for multiple comparisons. Compare the adjusted column, not the raw p.` });
    }
    return out;
  }

  function adviseRelationship(x, y, opts) {
    opts = opts || {};
    const n = x.length, warnings = [];
    if (n < 3) return { error: 'At least 3 paired observations are needed.' };
    const pr = S.pearson(x, y), sp = S.spearman(x, y);
    if (n < 10) warnings.push({ level: 'high', code: 'small_n', text: `Only ${n} paired observations: the correlation estimate is very imprecise (see the confidence interval).` });
    else if (n < 30) warnings.push({ level: 'mid', code: 'small_n', text: `${n} paired observations: a correlation can be driven by a few points; inspect the scatter plot.` });
    if (opts.timeOrdered) {
      const L = S.linreg(x, y); const e = x.map((v, i) => y[i] - (L.intercept + L.slope * v));
      let num = 0, den = 0; for (let i = 0; i < e.length; i++) { den += e[i] * e[i]; if (i) num += e[i] * e[i - 1]; }
      const r1 = den ? num / den : 0;
      if (r1 > 0.3) warnings.push({ level: 'high', code: 'autocorrelation', text: `Residuals of consecutive readings are correlated (lag-1 autocorrelation ${r1.toFixed(2)}). Readings in a time series are not independent, so the p-value is too optimistic; the CI and p understate the uncertainty.` });
    }
    if (Math.abs(Math.abs(pr.r) - Math.abs(sp.rho)) > 0.25) warnings.push({ level: 'mid', code: 'nonlinear_or_outlier', text: `Pearson r (${pr.r.toFixed(2)}) and Spearman ρ (${sp.rho.toFixed(2)}) disagree noticeably, which suggests a non-linear relationship or influential outliers.` });
    warnings.push({ level: 'low', code: 'correlation_not_causation', text: 'Correlation does not establish that one variable causes the other.' });
    return { pearson: pr, spearman: sp, warnings, n };
  }

  function fmtP(p) { return !isNum(p) ? 'n/a' : p < 0.001 ? '<0.001' : p.toFixed(3); }

  return { detectOutliers, seriesSummary, sampleLevelOutliers, maxGrowthRate, changePoint, clusterAnalysis, adviseGroups, runTests, adviseRelationship, STAT_LABEL, fmtP, sig, letter, MIN_N_NORMALITY };
});
