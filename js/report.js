/* report.js — plain-language summaries, rule-based Q&A, and exports (report, methods paragraph, Python script, CSV, pipeline JSON).
 * explain() and answer() are the PLACEHOLDER versions of the two language tasks an LLM would normally do:
 * they fill templates / match keywords but every number they print is computed from the actual data. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'), require('./parse.js'), require('./clean.js'), require('./analyze.js'));
  else root.Report = factory(root.Stats, root.Parse, root.Clean, root.Analyze);
})(typeof self !== 'undefined' ? self : this, function (S, P, C, A) {
  'use strict';

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const sig = (v, d) => (isNum(v) ? String(Number(v.toPrecision(d || 3))) : 'n/a');
  const fmtP = A.fmtP;
  const APP_NAME = 'Lab Data Analyzer (prototype)';
  const today = () => new Date().toISOString().slice(0, 10);
  const cname = (ctx, j) => ctx.clean.columns[j].name;
  const plural = (n, w, pl) => `${n} ${n === 1 ? w : pl || w + 's'}`;
  const DAY = 86400000;
  // slope of a trend per sensible time unit: datetime axes are stored in ms, so show per day
  function slopeTxt(ctx, v) { const tm = ctx.clean.columns[ctx.roles.time] && ctx.clean.columns[ctx.roles.time].type === 'datetime'; return tm ? sig(v * DAY) + ' per day' : sig(v) + ' per ' + (ctx.roles.time >= 0 && ctx.clean.columns[ctx.roles.time].unit ? ctx.clean.columns[ctx.roles.time].unit : 'unit of time'); }

  const dLabel = (d) => { d = Math.abs(d); return d < 0.2 ? 'negligible' : d < 0.5 ? 'small' : d < 0.8 ? 'medium' : 'large'; };
  const etaLabel = (e) => (e < 0.01 ? 'negligible' : e < 0.06 ? 'small' : e < 0.14 ? 'medium' : 'large');
  const rLabel = (r) => { r = Math.abs(r); return r < 0.1 ? 'negligible' : r < 0.3 ? 'weak' : r < 0.5 ? 'moderate' : 'strong'; };

  // ============================================================ findings (serialisable summary — also what a remote engine receives)
  function describeColumns(ctx) {
    return ctx.clean.columns.map((c, j) => ({ name: c.name, type: c.type, unit: c.unit || null, role: ctx.roles.time === j ? 'time' : ctx.roles.series === j ? 'series' : ctx.roles.group === j ? 'group' : ctx.roles.values.includes(j) ? 'value' : 'other' }));
  }
  function findingsSummary(ctx) {
    const f = { file: ctx.file, columns: describeColumns(ctx), rows: ctx.clean.rows.length, cleaning: [], analyses: {} };
    ctx.steps.forEach((s) => { if (s.effect && s.effect.count) f.cleaning.push({ step: s.title, enabled: s.enabled, count: s.effect.count }); });
    const a = ctx.analyses || {};
    if (a.outlier) f.analyses.outliers = { method: a.outlier.result.method, threshold: a.outlier.result.threshold, count: a.outlier.result.flags.length, top: a.outlier.result.flags.slice(0, 10).map((x) => ({ rowId: x.rowId, column: cname(ctx, x.col), value: x.value, score: x.score, reason: x.reason })) };
    if (a.sample && a.sample.result.flags) f.analyses.replicateFlags = a.sample.result.flags.map((x) => x.reason);
    if (a.change && a.change.result && a.change.result.bp) f.analyses.changePoint = { column: cname(ctx, a.change.col), at: a.change.result.bp.x, reduction: a.change.result.bp.reduction, verdict: a.change.result.verdict };
    if (a.cluster && a.cluster.result && a.cluster.result.clusters) f.analyses.clusters = a.cluster.result.clusters.map((c) => ({ name: c.name, size: c.size, description: c.description }));
    if (a.groupStats) f.analyses.groupComparison = { column: cname(ctx, a.groupStats.col), unit: a.groupStats.unit, test: a.groupStats.advice.primary, result: a.groupStats.results.primary, warnings: a.groupStats.advice.warnings.map((w) => w.text) };
    if (a.relationship) f.analyses.relationship = { x: cname(ctx, a.relationship.x), y: cname(ctx, a.relationship.y), pearson: a.relationship.result.pearson };
    return f;
  }

  // ============================================================ sentences
  function groupTestSentence(ctx, gs) {
    const col = cname(ctx, gs.col), r = gs.results.primary, adv = gs.advice;
    const statTxt = gs.unit === 'series' ? `${A.STAT_LABEL[gs.stat] || gs.stat} of ${col} per ${ctx.roles.series >= 0 ? cname(ctx, ctx.roles.series) : 'series'}` : col + ' per row';
    const ns = adv.names.map((n, i) => `${n} n = ${adv.ns[i]}`).join(', ');
    const u = col && C ? '' : '';
    if (r.test === 'welch') {
      return `Welch’s t-test compared the ${statTxt} between ${adv.names[0]} (mean ${sig(r.mean1)}, SD ${sig(r.sd1)}, n = ${adv.ns[0]}) and ${adv.names[1]} (mean ${sig(r.mean2)}, SD ${sig(r.sd2)}, n = ${adv.ns[1]}): difference ${sig(r.diff)} (95% CI ${sig(r.ci[0])} to ${sig(r.ci[1])}), t(${sig(r.df, 3)}) = ${sig(r.t)}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}. The standardised effect (Hedges’ g) is ${sig(r.hedgesG)}, ${dLabel(r.hedgesG)}.${r.p < 0.05 ? '' : ' The difference is not statistically distinguishable from zero at α = 0.05.'}`;
    }
    if (r.test === 'mannwhitney') return `A Mann–Whitney U test compared ${statTxt} between ${adv.names[0]} and ${adv.names[1]} (${ns}): U = ${sig(r.U)}, z = ${sig(r.z)}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}; rank-biserial correlation ${sig(r.rankBiserial)}.`;
    if (r.test === 'anova') return `A one-way ANOVA compared the ${statTxt} across ${r.k} groups (${ns}): F(${r.df1}, ${r.df2}) = ${sig(r.F)}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}, η² = ${sig(r.etaSq)} (${etaLabel(r.etaSq)} effect). ${r.p < 0.05 ? 'At least one group mean differs from the others; the Holm-adjusted pairwise comparisons below show which pairs.' : 'The group means are not statistically distinguishable at α = 0.05.'}`;
    if (r.test === 'kruskal') return `A Kruskal–Wallis test compared ${statTxt} across ${r.k} groups (${ns}): H(${r.df}) = ${sig(r.H)}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}, ε² = ${sig(r.epsilonSq)}.`;
    return u;
  }

  // ============================================================ explain (PLACEHOLDER for an LLM summary)
  function explain(ctx) {
    const P1 = [], t = ctx.clean, roles = ctx.roles, a = ctx.analyses || {};
    const numCols = t.columns.filter((c) => c.type === 'numeric').length;
    let s = `The file “${ctx.file.name}” (${ctx.file.format || 'table'}) contains ${plural(ctx.file.rawRows, 'row')} and ${plural(ctx.file.rawCols, 'column')} (${numCols} numeric).`;
    if (ctx.file.preambleLines) s += ` ${plural(ctx.file.preambleLines, 'instrument header line')} before the table ${ctx.file.preambleLines === 1 ? 'was' : 'were'} skipped.`;
    if (roles.series >= 0) { const n = new Set(ctx.raw.rows.map((r) => r[roles.series])).size; s += ` Observations belong to ${plural(n, 'series', 'series')} (“${cname(ctx, roles.series)}”)${roles.group >= 0 ? `, arranged in ${new Set(ctx.raw.rows.map((r) => r[roles.group])).size} groups (“${cname(ctx, roles.group)}”)` : ''}.`; }
    P1.push(s);

    const applied = ctx.steps.filter((x) => x.enabled && x.effect && x.effect.count);
    const suggested = ctx.steps.filter((x) => !x.enabled && x.effect && x.effect.count && x.kind !== 'dup_time');
    let q = applied.length ? 'Data quality: ' + applied.map((x) => `${x.title.charAt(0).toLowerCase() + x.title.slice(1)} (${x.effect.count} ${x.effect.removed.length ? 'rows' : 'cells'})`).join('; ') + '.' : 'Data quality: no automatic cleaning step changed the data.';
    const miss = C.missingCounts(t, roles), totMiss = miss.reduce((s2, m) => s2 + m.missing, 0), totCells = t.rows.length * roles.values.length;
    if (totCells) q += ` After cleaning, ${totMiss} of ${totCells} numeric cells (${(100 * totMiss / totCells).toFixed(1)}%) are missing${totMiss ? '; the largest gaps are in ' + miss.filter((m) => m.missing).sort((x, y) => y.missing - x.missing).slice(0, 2).map((m) => `${cname(ctx, m.col)} (${m.missing})`).join(' and ') : ''}.`;
    if (suggested.length) q += ` Available but not applied: ${suggested.map((x) => x.title.charAt(0).toLowerCase() + x.title.slice(1)).join('; ')}.`;
    const drift = ctx.steps.find((x) => x.kind === 'drift');
    if (drift) q += ` A steady drift was detected in ${drift.params.cols.map((c) => cname(ctx, c.col)).join(', ')}${drift.enabled ? ' and corrected' : ' (not corrected)'}.`;
    P1.push(q);

    if (a.outlier) {
      const fl = a.outlier.result.flags;
      let o = `Outlier screening (${a.outlier.result.method === 'hampel' ? 'Hampel filter on neighbouring readings' : a.outlier.result.method === 'mad' ? 'robust z-score' : 'IQR fences'}, threshold ${a.outlier.result.threshold}) flagged ${plural(fl.length, 'reading')}.`;
      if (fl.length) o += ' The strongest: ' + fl.slice(0, 3).map((x) => `${cname(ctx, x.col)} = ${sig(x.value)} (row ${x.rowId + 1}, ${x.score.toFixed(1)} robust SDs)`).join('; ') + '. Flags mark readings that deviate from their surroundings; they are not evidence of error and should be checked against lab notes before any exclusion.';
      P1.push(o);
    }
    if (a.sample && a.sample.result.flags && a.sample.result.flags.length) {
      const withSpike = a.outlier ? a.outlier.result.flags.map((x) => String(x.series)) : [];
      P1.push('Replicate agreement: ' + a.sample.result.flags.map((x) => x.reason + (withSpike.includes(x.key) ? ' (this series also contains a flagged reading, which may account for part of the difference)' : '')).join('; ') + '.');
    }
    if (a.change && a.change.result && a.change.result.bp) {
      const c = a.change.result, tm = ctx.clean.columns[roles.time] && ctx.clean.columns[roles.time].type === 'datetime';
      P1.push(`Trend: ${cname(ctx, a.change.col)}${c.usedLog ? ' (natural-log scale)' : ''} is described better by two straight lines than one, with the break at ${tm ? P.fmtDateISO(c.bp.x) : sig(c.bp.x)}. The slope changes from ${slopeTxt(ctx, c.bp.slopeBefore)} to ${slopeTxt(ctx, c.bp.slopeAfter)}, and the two-line fit reduces the squared error by ${(100 * c.bp.reduction).toFixed(0)}% (${c.verdict} evidence of a shift; exploratory, since the break position was searched for).`);
    }
    if (a.cluster && a.cluster.result && a.cluster.result.clusters) {
      const c = a.cluster.result;
      P1.push(`Clustering (k-means, ${c.k} clusters chosen by silhouette ${c.silhouette.toFixed(2)}${c.weak ? ', which is weak: the groups overlap' : ''}): ${c.clusters.map((x) => `${x.name} (${x.size}) – ${x.description}`).join('; ')}.`);
    }
    if (a.groupStats) {
      let g = groupTestSentence(ctx, a.groupStats);
      const pw = a.groupStats.results.pairwise;
      if (pw) { const sg = pw.filter((p) => p.res && p.pAdj < 0.05); g += ` Holm-adjusted pairwise comparisons: ${sg.length ? sg.map((p) => `${p.a} vs ${p.b} (p = ${fmtP(p.pAdj)})`).join('; ') + ' differ' : 'no pair differs'} at α = 0.05.`; }
      P1.push(g);
      const hi = a.groupStats.advice.warnings.filter((w) => w.level === 'high');
      if (hi.length) P1.push('Cautions: ' + hi.map((w) => w.text).join(' '));
    }
    if (a.relationship) {
      const r = a.relationship.result.pearson;
      P1.push(`${cname(ctx, a.relationship.x)} and ${cname(ctx, a.relationship.y)} show a ${rLabel(r.r)} ${r.r >= 0 ? 'positive' : 'negative'} linear association: r = ${sig(r.r)} (95% CI ${sig(r.ci[0])} to ${sig(r.ci[1])}), n = ${r.n}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}. Each unit of ${cname(ctx, a.relationship.x)} is associated with a change of ${sig(r.slope)} in ${cname(ctx, a.relationship.y)} (95% CI ${sig(r.slopeCI[0])} to ${sig(r.slopeCI[1])}).`);
    }
    P1.push('These are automated statistical flags and summaries, not conclusions. Interpretation depends on the experimental design, and flagged points should be checked before they are excluded.');
    return { paragraphs: P1 };
  }

  // ============================================================ answer (PLACEHOLDER for an LLM Q&A)
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function resolveColumns(q, ctx) {
    const nq = ' ' + norm(q) + ' ', hits = [];
    ctx.clean.columns.forEach((c, j) => {
      const toks = norm(c.name).split(' ').filter((t) => t.length >= 2 && !/^(c|au|ntu|min|h)$/.test(t));
      const full = norm(c.name);
      let score = nq.includes(' ' + full + ' ') ? 10 : 0;
      toks.forEach((t) => { if (nq.includes(' ' + t + ' ') || nq.includes(' ' + t)) score += 2; });
      if (score) hits.push({ j, score });
    });
    hits.sort((a, b) => b.score - a.score);
    return hits.map((h) => h.j);
  }
  function resolveLevels(q, ctx, colIdx) {
    if (colIdx < 0) return [];
    const nq = ' ' + norm(q) + ' ';
    const lv = [...new Set(ctx.clean.rows.map((r) => r[colIdx]).filter((v) => v != null))].map(String);
    return lv.filter((l) => nq.includes(' ' + norm(l) + ' '));
  }
  function tableOf(columns, rows) { return { columns, rows }; }

  function answer(question, ctx) {
    const q = norm(question), t = ctx.clean, roles = ctx.roles;
    const cols = resolveColumns(question, ctx).filter((j) => roles.values.includes(j) || j === roles.time);
    const valCol = cols.find((j) => roles.values.includes(j)) != null ? cols.find((j) => roles.values.includes(j)) : roles.values[0];
    const has = (re) => re.test(q);
    const follow = ['Which samples are outliers?', 'Is there a significant difference between groups?', 'When does the trend change?', 'How much data is missing?'];
    if (!t.rows.length) return { text: 'There is no data loaded yet. Load a sample or upload a file first.', followups: [] };
    if (valCol == null) return { text: 'There are no numeric columns to analyse in this file.', followups: [] };
    const vn = cname(ctx, valCol), unit = t.columns[valCol].unit ? ' ' + t.columns[valCol].unit : '';

    if (has(/\b(how many|number of|count)\b.*\b(row|reading|measurement|observation|sample|well|series|column|group)/)) {
      const ns = roles.series >= 0 ? new Set(t.rows.map((r) => r[roles.series])).size : null;
      return { intent: 'counts', text: `After cleaning there are ${t.rows.length} rows (${ctx.file.rawRows} in the original file) and ${t.columns.length} columns${ns ? `, covering ${ns} series (“${cname(ctx, roles.series)}”)` : ''}${roles.group >= 0 ? ` in ${new Set(t.rows.map((r) => r[roles.group])).size} groups (“${cname(ctx, roles.group)}”)` : ''}.`, followups: follow };
    }
    if (has(/\b(missing|null|gap|blank|empty|incomplete)\b/)) {
      const miss = C.missingCounts(t, roles);
      return { intent: 'missing', text: `Missing numeric values after cleaning: ${miss.map((m) => `${cname(ctx, m.col)} ${m.missing} of ${t.rows.length}`).join('; ')}. ${ctx.steps.find((s) => s.id === 'interpolate' && !s.enabled && s.effect.count) ? 'Short gaps can be filled by switching on interpolation in the Clean tab.' : ''}`, table: tableOf(['column', 'missing', 'of rows'], miss.map((m) => [cname(ctx, m.col), m.missing, t.rows.length])), followups: follow };
    }
    if (has(/\b(clean|removed|changed|cleaning|changes|log)\b/) && !has(/\bcluster/)) {
      const ap = ctx.steps.filter((s) => s.enabled && s.effect && s.effect.count);
      return { intent: 'cleaning', text: ap.length ? 'Applied cleaning steps: ' + ap.map((s) => `${s.title} (${C.describeEffect(t, s, s.effect)})`).join('; ') + '. Every step can be reverted from the Clean tab.' : 'No cleaning step changed the data.', followups: follow };
    }
    if (has(/\b(fast|slow|quick)\w*\b.*\b(grow|rate|doubl)|\bgrow\w*\b.*\b(fast|slow|quick)|growth rate|doubling/)) {
      if (roles.series < 0) return { intent: 'growth', text: 'Growth rates are computed per series (for example per well), and this file has no series column. Set one on the Data tab.', followups: follow };
      const items = A.seriesSummary(t, roles, valCol, 'rate').filter((o) => isNum(o.value)).sort((a, b) => b.value - a.value);
      if (!items.length) return { text: `A growth rate could not be computed for ${vn} (needs positive values over time).`, followups: follow };
      const slow = has(/\bslow/);
      const ord = slow ? items.slice().reverse() : items;
      return { intent: 'growth', text: `By maximum exponential growth rate (largest slope of ln ${vn} over a 5-reading window), ${ord[0].key}${ord[0].group ? ' (' + ord[0].group + ')' : ''} is ${slow ? 'slowest' : 'fastest'} at ${sig(ord[0].value)} per unit time (doubling time ${sig(Math.log(2) / ord[0].value)}).`, table: tableOf(['series', 'group', 'max growth rate', 'doubling time'], ord.slice(0, 8).map((o) => [o.key, o.group || '', sig(o.value), sig(Math.log(2) / o.value)])), followups: follow };
    }
    if (has(/\b(outlier|anomal|suspicious|unusual|odd|weird|flag|bad)\w*/)) {
      const o = A.detectOutliers(t, roles, { method: 'auto' }), s = roles.series >= 0 ? A.sampleLevelOutliers(t, roles, valCol, 'mean') : { flags: [] };
      if (!o.flags.length && !s.flags.length) return { intent: 'outliers', text: 'No readings or replicate series were flagged with the default settings (Hampel filter on neighbouring readings, threshold 4; replicate check on series means).', followups: follow };
      return { intent: 'outliers', text: `${plural(o.flags.length, 'reading')} flagged by the ${o.method === 'hampel' ? 'Hampel filter' : 'robust z-score'}${o.flags.length ? ': ' + o.flags.slice(0, 3).map((x) => `${cname(ctx, x.col)} = ${sig(x.value)} (row ${x.rowId + 1})`).join('; ') : ''}.${s.flags.length ? ' Replicate check: ' + s.flags.map((x) => x.reason).join('; ') + '.' : ''}`, table: tableOf(['row', 'column', 'value', 'why'], o.flags.slice(0, 10).map((x) => [x.rowId + 1, cname(ctx, x.col), sig(x.value), x.reason])), followups: follow };
    }
    if (has(/\b(compare|differ|difference|significant|significance|effect|versus|vs|between groups|treatment)\b/)) {
      if (roles.group < 0) return { text: 'This file has no group column, so there is nothing to compare. Set a group column on the Data tab.', followups: follow };
      const stat = has(/\bmax|peak/) ? 'max' : has(/\bfinal|last|end/) ? 'last' : has(/\bauc|area/) ? 'auc' : 'mean';
      const items = roles.series >= 0 ? A.seriesSummary(t, roles, valCol, stat).filter((o) => isNum(o.value)) : t.rows.map((r, i) => ({ group: r[roles.group] == null ? null : String(r[roles.group]), value: r[valCol] })).filter((o) => isNum(o.value) && o.group != null);
      const groups = {}; items.forEach((o) => { (groups[o.group] = groups[o.group] || []).push(o.value); });
      const adv = A.adviseGroups(groups, { unit: roles.series >= 0 ? 'series' : 'row', hasSeries: roles.series >= 0 });
      if (adv.error) return { text: adv.error, followups: follow };
      const res = A.runTests(groups, adv);
      const gs = { col: valCol, unit: roles.series >= 0 ? 'series' : 'row', stat, advice: adv, results: res };
      return { intent: 'compare', text: groupTestSentence(ctx, gs) + (adv.warnings.some((w) => w.level === 'high') ? ' Caution: ' + adv.warnings.filter((w) => w.level === 'high').map((w) => w.text).join(' ') : ''), table: tableOf(['group', 'n', 'mean', 'SD'], adv.names.map((n, i) => [n, adv.ns[i], sig(S.mean(groups[n])), sig(S.sd(groups[n]))])), followups: follow };
    }
    if (has(/\b(correlat|relationship|related|associat|depend)\w*/)) {
      const vs = cols.filter((j) => roles.values.includes(j));
      if (vs.length < 2) return { text: roles.values.length < 2 ? 'This file has only one numeric column, so there is nothing to correlate it with.' : `Name two numeric columns to correlate, for example “correlation between ${cname(ctx, roles.values[0])} and ${cname(ctx, roles.values[1])}”.`, followups: follow };
      const pairs = []; t.rows.forEach((r) => { if (isNum(r[vs[0]]) && isNum(r[vs[1]])) pairs.push([r[vs[0]], r[vs[1]]]); });
      if (pairs.length < 3) return { text: 'Fewer than 3 rows have both values, so no correlation can be computed.', followups: follow };
      const adv = A.adviseRelationship(pairs.map((p) => p[0]), pairs.map((p) => p[1]), { timeOrdered: roles.time >= 0 });
      const r = adv.pearson;
      return { intent: 'correlation', text: `${cname(ctx, vs[0])} and ${cname(ctx, vs[1])}: Pearson r = ${sig(r.r)} (95% CI ${sig(r.ci[0])} to ${sig(r.ci[1])}), n = ${r.n}, p ${fmtP(r.p).startsWith('<') ? fmtP(r.p) : '= ' + fmtP(r.p)}; Spearman ρ = ${sig(adv.spearman.rho)}. ${adv.warnings.filter((w) => w.level !== 'low').map((w) => w.text).join(' ')}`, followups: follow };
    }
    if (has(/\b(trend|shift|change point|changepoint|when did|when does|breakpoint|turning|event)\b/)) {
      const cp = A.changePoint(t, roles, valCol, { log: has(/\blog|exponential|growth/) });
      if (cp.error) return { text: cp.error, followups: follow };
      const tm = t.columns[roles.time] && t.columns[roles.time].type === 'datetime';
      return { intent: 'trend', text: `The strongest single change in the trend of ${vn} is at ${tm ? P.fmtDateISO(cp.bp.x) : sig(cp.bp.x)}: the slope changes from ${slopeTxt(ctx, cp.bp.slopeBefore)} to ${slopeTxt(ctx, cp.bp.slopeAfter)}, and two lines reduce the squared error by ${(100 * cp.bp.reduction).toFixed(0)}% (${cp.verdict} evidence; exploratory).`, followups: follow };
    }
    if (has(/\b(cluster|segment|similar|pattern)\w*/)) {
      const c = A.clusterAnalysis(t, roles, {});
      if (c.error) return { text: c.error, followups: follow };
      return { intent: 'cluster', text: `K-means found ${c.k} clusters (silhouette ${c.silhouette.toFixed(2)}${c.weak ? ', weak separation' : ''}): ${c.clusters.map((x) => `${x.name} has ${x.size} ${c.level === 'series' ? 'series' : 'rows'}, ${x.description}`).join('; ')}.`, followups: follow };
    }
    if (has(/\b(high|low|max|min|large|small|best|worst|top|bottom|peak|biggest|most|least|greatest|smallest)\w*/)) {
      const stat = has(/\bfinal|last|end/) ? 'last' : has(/\bmean|average/) ? 'mean' : (has(/\bmin|low|small|least|bottom/) ? 'min' : 'max');
      const low = has(/\bmin|low|small|least|bottom|worst|slow/);
      if (roles.series >= 0) {
        const items = A.seriesSummary(t, roles, valCol, stat === 'min' ? 'max' : stat).filter((o) => isNum(o.value)).sort((a, b) => (low ? a.value - b.value : b.value - a.value));
        const lab = { max: 'peak', last: 'final value', mean: 'mean' }[stat === 'min' ? 'max' : stat];
        return { intent: 'rank', text: `By ${lab} of ${vn}, ${low ? 'lowest' : 'highest'} is ${items[0].key}${items[0].group ? ' (' + items[0].group + ')' : ''} at ${sig(items[0].value)}${unit}, ${low ? 'highest' : 'lowest'} is ${items[items.length - 1].key} at ${sig(items[items.length - 1].value)}${unit}.`, table: tableOf(['series', 'group', lab], items.slice(0, 10).map((o) => [o.key, o.group || '', sig(o.value)])), followups: follow };
      }
      let bi = -1; t.rows.forEach((r, i) => { if (isNum(r[valCol]) && (bi < 0 || (low ? r[valCol] < t.rows[bi][valCol] : r[valCol] > t.rows[bi][valCol]))) bi = i; });
      const tm = roles.time >= 0 && isNum(t.rows[bi][roles.time]) ? (t.columns[roles.time].type === 'datetime' ? P.fmtDateISO(t.rows[bi][roles.time]) : sig(t.rows[bi][roles.time])) : null;
      return { intent: 'rank', text: `The ${low ? 'lowest' : 'highest'} ${vn} is ${sig(t.rows[bi][valCol])}${unit} at row ${t.rowIds[bi] + 1}${tm ? ' (' + tm + ')' : ''}.`, followups: follow };
    }
    if (has(/\b(average|mean|median|typical|sd|std|deviation|variance|spread)\b/)) {
      const stat = has(/\bmedian/) ? 'median' : 'mean';
      let rows;
      if (roles.group >= 0) {
        const items = roles.series >= 0 ? A.seriesSummary(t, roles, valCol, stat) : t.rows.map((r) => ({ group: String(r[roles.group]), value: r[valCol] })).filter((o) => isNum(o.value));
        const g = {}; items.forEach((o) => { (g[o.group] = g[o.group] || []).push(o.value); });
        rows = Object.keys(g).map((k) => [k, g[k].length, sig(S.mean(g[k])), sig(S.sd(g[k]))]);
        return { intent: 'mean', text: `${stat === 'median' ? 'Median' : 'Mean'} of ${vn} by ${cname(ctx, roles.group)}${roles.series >= 0 ? ' (each series summarised first, so n counts series)' : ''}: ${rows.map((r) => `${r[0]} ${r[2]}${unit} (SD ${r[3]}, n = ${r[1]})`).join('; ')}.`, table: tableOf(['group', 'n', 'mean', 'SD'], rows), followups: follow };
      }
      const v = t.rows.map((r) => r[valCol]).filter(isNum);
      return { intent: 'mean', text: `${vn}: mean ${sig(S.mean(v))}${unit}, median ${sig(S.median(v))}${unit}, SD ${sig(S.sd(v))}, range ${sig(S.min(v))} to ${sig(S.max(v))} (n = ${v.length}).`, followups: follow };
    }
    if (has(/\b(summary|summarise|summarize|overview|describe|tell me|findings|report)\b/)) {
      return { intent: 'summary', text: explain(ctx).paragraphs.join('\n\n'), followups: follow };
    }
    return { intent: 'help', text: 'I can answer questions about this dataset’s size, missing values, cleaning, outliers, group differences, correlations, trend changes, clusters, growth rates, and highest/lowest series. Try one of the suggestions below. (This placeholder matches keywords; a connected language model would handle free-form questions.)', followups: follow };
  }

  // ============================================================ exports
  function methodsParagraph(ctx) {
    const a = ctx.analyses || {}, parts = [];
    parts.push(`Data were imported from “${ctx.file.name}” (${ctx.file.rawRows} rows × ${ctx.file.rawCols} columns) and processed with ${APP_NAME}.`);
    const done = ctx.steps.filter((s) => s.enabled && s.effect && s.effect.count);
    if (done.length) parts.push('Automatic cleaning was applied in this order: ' + done.map((s) => `${s.title.charAt(0).toLowerCase() + s.title.slice(1)} (${s.effect.count} ${s.effect.removed.length ? 'rows' : 'cells'})`).join('; ') + '.'); else parts.push('No automatic cleaning step modified the data.');
    if (a.outlier) parts.push(`Outliers were flagged with ${a.outlier.result.method === 'hampel' ? 'a Hampel filter (rolling median, window of 7 readings)' : a.outlier.result.method === 'mad' ? 'a robust z-score (median/MAD)' : 'Tukey IQR fences'} using a threshold of ${a.outlier.result.threshold}; flagged readings were reviewed and ${a.outlier.result.flags.length ? 'not removed automatically' : 'none were found'}.`);
    if (a.change && a.change.result && a.change.result.bp) parts.push('Trend changes were located by the best single break point of a two-segment least-squares line (exploratory).');
    if (a.cluster && a.cluster.result && a.cluster.result.clusters) parts.push(`Observations were grouped by k-means clustering on standardised features (k = ${a.cluster.result.k}, chosen by silhouette).`);
    if (a.groupStats) {
      const g = a.groupStats, r = g.results.primary;
      parts.push(`${g.unit === 'series' ? 'Each series was summarised by its ' + (A.STAT_LABEL[g.stat] || g.stat) + ' before testing, so that the unit of analysis was the series. ' : ''}Groups were compared with ${{ welch: 'Welch’s t-test', mannwhitney: 'the Mann–Whitney U test', anova: 'one-way ANOVA', kruskal: 'the Kruskal–Wallis test' }[r.test]}${g.results.pairwise ? ', with Holm-adjusted pairwise Welch tests' : ''}. Normality was screened with the Jarque–Bera test and equal variances with the Brown–Forsythe test.`);
    }
    if (a.relationship) parts.push('Associations were quantified with Pearson’s r (95% confidence interval from Fisher’s z) and Spearman’s ρ as a robustness check.');
    parts.push('Every step is logged and can be reproduced with the exported Python script. Automated flags were treated as suggestions for review; no data point was excluded on the strength of a flag alone.');
    return parts.join(' ');
  }

  function cleanedCsv(ctx) {
    const t = ctx.clean, flagged = new Map();
    const a = ctx.analyses || {};
    if (a.outlier) a.outlier.result.flags.forEach((f) => { const k = f.rowId; flagged.set(k, (flagged.get(k) || []).concat(cname(ctx, f.col))); });
    const q = (v) => { const s = v == null ? '' : String(v); return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = t.columns.map((c) => q(c.name)).concat(['row_in_original_file', 'outlier_flag']);
    const lines = [head.join(',')];
    t.rows.forEach((r, i) => {
      const cells = r.map((v, j) => (v == null ? '' : t.columns[j].type === 'datetime' && isNum(v) ? q(P.fmtDateISO(v)) : q(v)));
      cells.push(String(t.rowIds[i] + 1), q((flagged.get(t.rowIds[i]) || []).join('|')));
      lines.push(cells.join(','));
    });
    return lines.join('\n') + '\n';
  }

  function statsTable(ctx) {
    const a = ctx.analyses || {};
    if (!a.groupStats) return '';
    const gs = a.groupStats, adv = gs.advice;
    let md = '| group | n | mean | SD |\n|---|---|---|---|\n';
    adv.names.forEach((n, i) => { md += `| ${n} | ${adv.ns[i]} | ${sig(S.mean(gs.groups[n]))} | ${sig(S.sd(gs.groups[n]))} |\n`; });
    if (gs.results.pairwise) {
      md += '\n| pair | mean difference | 95% CI | Cohen’s d | p (raw) | p (Holm) |\n|---|---|---|---|---|---|\n';
      gs.results.pairwise.forEach((p) => { if (p.res) md += `| ${p.a} vs ${p.b} | ${sig(p.res.diff)} | ${sig(p.res.ci[0])} to ${sig(p.res.ci[1])} | ${sig(p.res.cohenD)} | ${fmtP(p.res.p)} | ${fmtP(p.pAdj)} |\n`; });
    }
    return md;
  }
  function markdownReport(ctx) {
    const ex = explain(ctx), a = ctx.analyses || {};
    let md = `# Analysis report: ${ctx.file.name}\n\n_Generated by ${APP_NAME} on ${today()}. Placeholder analysis engine: rule-based statistics, no AI model was used._\n\n## Summary\n\n${ex.paragraphs.join('\n\n')}\n\n`;
    md += '## Cleaning steps\n\n| step | applied | cells/rows affected |\n|---|---|---|\n';
    ctx.steps.forEach((s) => { md += `| ${s.title} | ${s.enabled ? 'yes' : 'no'} | ${s.effect ? s.effect.count : 0} |\n`; });
    if (ctx.cleanLog && ctx.cleanLog.length) md += '\n### Change log\n\n' + ctx.cleanLog.map((l) => `- ${l.time} – ${l.text}`).join('\n') + '\n';
    if (a.groupStats) md += '\n## Group comparison\n\n' + statsTable(ctx) + '\n' + a.groupStats.advice.warnings.map((w) => `> **${w.level === 'high' ? 'Caution' : 'Note'}:** ${w.text}`).join('\n') + '\n';
    md += `\n## Methods paragraph\n\n${methodsParagraph(ctx)}\n`;
    return md;
  }

  // ---------- python script ----------
  const py = (v) => (v === null || v === undefined ? 'None' : v === true ? 'True' : v === false ? 'False' : Array.isArray(v) ? '[' + v.map(py).join(', ') + ']' : typeof v === 'object' ? '{' + Object.keys(v).map((k) => JSON.stringify(k) + ': ' + py(v[k])).join(', ') + '}' : JSON.stringify(v));
  function pythonScript(ctx) {
    const t = ctx.raw, roles = ctx.roles, f = ctx.file, a = ctx.analyses || {};
    const colN = (j) => t.columns[j].name;
    const L = [];
    const timeName = roles.time >= 0 ? colN(roles.time) : null, seriesName = roles.series >= 0 ? colN(roles.series) : null, groupName = roles.group >= 0 ? colN(roles.group) : null;
    const valNames = roles.values.map(colN);
    L.push('#!/usr/bin/env python3', `"""Generated by ${APP_NAME} on ${today()} — reproduces the cleaning and statistics run in the app.`, 'Requires: pandas, numpy, scipy.  Usage: python3 analysis.py  (edit DATA_FILE to point at your original file).',
      'Parts of the app that are NOT reproduced here: change-point search, clustering and image analysis (they use the app\'s built-in code).', '"""', 'import numpy as np', 'import pandas as pd', 'from scipy import stats', '', `DATA_FILE = ${py(f.filename || f.name)}`, `SEP = ${py(f.delimiter || ',')}`, `DECIMAL_COMMA = ${f.decimalComma ? 'True' : 'False'}`, `COLUMNS = ${py(t.columns.map((c) => c.name))}`, `FOOTER_LINES = ${f.footerLines || 0}`, `VALUE_COLS = ${py(valNames)}`, `TIME = ${py(timeName)}`, `TIME_IS_DATETIME = ${roles.time >= 0 && t.columns[roles.time].type === 'datetime' ? 'True' : 'False'}`, `SERIES = ${py(seriesName)}`, `GROUP = ${py(groupName)}`, '');
    L.push('# ---------------------------------------------------------------- 1. load',
      `raw = pd.read_csv(DATA_FILE, sep=SEP, header=None, dtype=str, keep_default_na=False, skip_blank_lines=True, engine="python", names=range(${Math.max(f.maxWidth || t.columns.length, t.columns.length)}))`,
      'raw = raw.fillna("")',
      'start = next(i for i in range(len(raw)) if [str(c).strip() for c in raw.iloc[i, :len(COLUMNS)]] == COLUMNS)  # header row (skips instrument preamble)',
      'df = raw.iloc[start + 1: len(raw) - FOOTER_LINES, :len(COLUMNS)].copy()',
      'df.columns = COLUMNS',
      'df = df.apply(lambda c: c.str.strip())',
      'df["_row"] = range(len(df))  # position in the original table, for reporting',
      'print(f"loaded {len(df)} rows x {len(COLUMNS)} columns from {DATA_FILE}")', '');
    L.push('# ---------------------------------------------------------------- 2. cleaning (same order as the app; steps that were switched off are commented out)');
    const step = (id) => ctx.steps.find((s) => s.id === id);
    const en = (id) => step(id) && step(id).enabled;
    const hash = (id) => (en(id) ? '' : '# ');
    L.push(`${hash('dup_rows')}df = df[~df.duplicated(subset=COLUMNS)]  # remove exact duplicate rows (first kept)`);
    L.push('', '# convert types (text such as "OVRFLW" or "ERR" becomes NaN: it cannot be analysed either way)');
    t.columns.forEach((c) => {
      if (c.type === 'numeric') L.push(`df[${py(c.name)}] = pd.to_numeric(df[${py(c.name)}].str.replace(",", ".", regex=False) if DECIMAL_COMMA else df[${py(c.name)}], errors="coerce")`);
      if (c.type === 'datetime') L.push(`df[${py(c.name)}] = (pd.to_datetime(df[${py(c.name)}], utc=True, errors="coerce") - pd.Timestamp(0, tz="UTC")) / pd.Timedelta(milliseconds=1)  # milliseconds since 1970`);
    });
    L.push('');
    if (step('dup_time')) L.push(`${hash('dup_time')}df = df[~df.duplicated(subset=[c for c in [SERIES, TIME] if c]) | df[TIME].isna()]  # repeated timestamp within a series`);
    const sen = step('sentinel');
    if (sen && sen.params.cols && sen.params.cols.length) sen.params.cols.forEach((o) => L.push(`${hash('sentinel')}df.loc[df[${py(colN(o.col))}].isin(${py(o.values)}), ${py(colN(o.col))}] = np.nan  # placeholder codes`));
    const imp = step('implausible');
    if (imp && imp.params.cols) imp.params.cols.forEach((o) => {
      const conds = []; if (isFinite(o.min)) conds.push(`(df[${py(colN(o.col))}] < ${o.min})`); if (isFinite(o.max)) conds.push(`(df[${py(colN(o.col))}] > ${o.max})`);
      if (conds.length) L.push(`${hash('implausible')}df.loc[${conds.join(' | ')}, ${py(colN(o.col))}] = np.nan  # ${o.why}`);
    });
    L.push('', 'def series_groups(frame):', '    """yield one frame per series, sorted by time (stable)"""', '    parts = [g for _, g in frame.groupby(SERIES, sort=False)] if SERIES else [frame]', '    return [g.sort_values(TIME, kind="stable") if TIME else g for g in parts]', '');
    L.push('def null_stuck_runs(frame, col, min_run=8):', '    """flat-lined sensor: keep the first reading of a run of identical values, blank the repeats"""', '    if frame[col].nunique() < 10:', '        return', '    for g in series_groups(frame):', '        v, idx, a = g[col].to_numpy(), g.index.to_numpy(), 0', '        while a < len(v):', '            b = a', '            while b + 1 < len(v) and not np.isnan(v[a]) and v[b + 1] == v[a]:', '                b += 1', '            if not np.isnan(v[a]) and b - a + 1 >= min_run:', '                frame.loc[idx[a + 1:b + 1], col] = np.nan', '            a = b + 1', '');
    L.push('def fill_short_gaps(frame, col, max_gap=3):', '    """linear interpolation of gaps of at most max_gap readings that have a valid reading on both sides"""', '    for g in series_groups(frame):', '        y, idx = g[col].to_numpy().copy(), g.index.to_numpy()', '        x = g[TIME].to_numpy() if TIME and g[TIME].notna().all() else np.arange(len(y), dtype=float)', '        a = 0', '        while a < len(y):', '            if not np.isnan(y[a]):', '                a += 1', '                continue', '            b = a', '            while b + 1 < len(y) and np.isnan(y[b + 1]):', '                b += 1', '            if a > 0 and b < len(y) - 1 and b - a + 1 <= max_gap:', '                for k in range(a, b + 1):', '                    y[k] = y[a - 1] + (x[k] - x[a - 1]) / (x[b + 1] - x[a - 1]) * (y[b + 1] - y[a - 1])', '                frame.loc[idx[a:b + 1], col] = y[a:b + 1]', '            a = b + 1', '');
    L.push(`${hash('stuck')}for col in VALUE_COLS:\n${hash('stuck')}    null_stuck_runs(df, col)`);
    L.push(`${hash('interpolate')}for col in VALUE_COLS:\n${hash('interpolate')}    fill_short_gaps(df, col)`);
    L.push(`${hash('drop_missing')}df = df.dropna(subset=VALUE_COLS)  # drop rows that still have a missing value`);
    const dr = step('drift');
    if (dr) {
      L.push(`${hash('drift')}for col in ${py(dr.params.cols.map((c) => colN(c.col)))}:  # remove linear baseline drift (single continuous record)`, `${hash('drift')}    x = df[TIME].to_numpy(dtype=float) if TIME else np.arange(len(df), dtype=float)`, `${hash('drift')}    ok = df[col].notna().to_numpy()`, `${hash('drift')}    fit = stats.linregress(x[ok], df[col].to_numpy()[ok])`, `${hash('drift')}    df.loc[ok, col] = df[col].to_numpy()[ok] - fit.slope * (x[ok] - x[ok].min())`);
    }
    L.push('print(f"after cleaning: {len(df)} rows; missing numeric cells: {int(df[VALUE_COLS].isna().sum().sum())}")', '');

    if (a.outlier) {
      const o = a.outlier, cols = o.cols.map(colN), thr = o.result.threshold, m = o.result.method;
      L.push('# ---------------------------------------------------------------- 3. outlier screening', `OUTLIER_COLS = ${py(cols)}`, `THRESHOLD = ${thr}`);
      if (m === 'hampel') {
        L.push('def robust_noise(y):', '    d = np.diff(y)', '    return 1.4826 * np.median(np.abs(d - np.median(d))) / np.sqrt(2) if len(d) >= 3 else np.nan', '',
          'flags = []', 'for col in OUTLIER_COLS:', '    for g in series_groups(df):', '        g = g[g[col].notna()]', '        y, rows = g[col].to_numpy(), g["_row"].to_numpy()', '        if len(y) < 7:', '            continue', '        nz = robust_noise(y)', '        for k, v in enumerate(y):', '            w = y[max(0, k - 3):k + 4]', '            med = np.median(w)', '            scale = max(1.4826 * np.median(np.abs(w - med)), 0 if np.isnan(nz) else nz, 1e-12)', '            score = abs(v - med) / scale', '            if score > THRESHOLD:', '                flags.append((int(rows[k]) + 1, col, v, round(float(score), 1)))');
      } else if (m === 'mad') {
        L.push('flags = []', 'for col in OUTLIER_COLS:', '    s = df[col].dropna()', '    if len(s) < 8:', '        continue', '    med = s.median()', '    mad = (s - med).abs().median()', '    denom = mad / 0.6745 if mad > 0 else 1.253314 * (s - med).abs().mean()', '    z = (s - med).abs() / denom', '    flags += [(int(df.loc[i, "_row"]) + 1, col, s[i], round(float(z[i]), 1)) for i in s.index[z > THRESHOLD]]');
      } else {
        L.push('flags = []', 'for col in OUTLIER_COLS:', '    s = df[col].dropna()', '    if len(s) < 8:', '        continue', '    q1, q3 = s.quantile(0.25), s.quantile(0.75)', '    lo, hi = q1 - THRESHOLD * (q3 - q1), q3 + THRESHOLD * (q3 - q1)', '    flags += [(int(df.loc[i, "_row"]) + 1, col, s[i], None) for i in s.index[(s < lo) | (s > hi)]]');
      }
      L.push('print(f"{len(flags)} flagged readings (row in cleaned table, column, value, score):")', 'for f in sorted(flags, key=lambda f: -(f[3] or 0))[:20]:', '    print("  ", f)', '');
    }

    function seriesStatFn() {
      return ['def series_stat(g, col, stat):', '    g = g[g[col].notna()]', '    y = g[col].to_numpy()', '    x = g[TIME].to_numpy(dtype=float) if TIME and g[TIME].notna().all() else np.arange(len(y), dtype=float)', '    if len(y) == 0:', '        return np.nan', '    if stat == "mean": return float(np.mean(y))', '    if stat == "median": return float(np.median(y))', '    if stat == "max": return float(np.max(y))', '    if stat == "last": return float(y[-1])', '    if stat == "auc": return float(np.sum(np.diff(x) * (y[1:] + y[:-1]) / 2))', '    if stat == "rate":', '        m = y > 0', '        x, y = x[m], np.log(y[m])', '        best = np.nan', '        for i in range(len(x) - 4):', '            s = stats.linregress(x[i:i + 5], y[i:i + 5]).slope', '            best = s if np.isnan(best) or s > best else best', '        return float(best)', '    raise ValueError(stat)', ''];
    }
    if (a.groupStats) {
      const g = a.groupStats, col = colN(g.col), adv = g.advice;
      L.push('# ---------------------------------------------------------------- 4. group comparison');
      if (g.unit === 'series') {
        L.push(...seriesStatFn());
        L.push(`rows = [(g[GROUP].iloc[0], series_stat(g, ${py(col)}, ${py(g.stat)})) for g in series_groups(df)]  # unit of analysis = one value per series`, 'groups = {}', 'for name, v in rows:', '    if not np.isnan(v):', '        groups.setdefault(str(name), []).append(v)');
      } else L.push(`groups = {str(k): v[${py(col)}].dropna().to_numpy() for k, v in df.groupby(GROUP)}  # unit of analysis = one value per row`);
      L.push('names = [n for n in groups if len(groups[n]) > 0]', `names = [n for n in ${py(adv.names)} if n in groups]  # same order as the app`, 'arrs = [np.asarray(groups[n], dtype=float) for n in names]', 'print({n: (len(a), round(float(a.mean()), 4), round(float(a.std(ddof=1)), 4)) for n, a in zip(names, arrs)})', '');
      const r = g.results.primary;
      if (r.test === 'welch') L.push('r = stats.ttest_ind(arrs[0], arrs[1], equal_var=False)', 'ci = r.confidence_interval(0.95)', 'print(f"Welch t = {r.statistic:.4f}, df = {r.df:.3f}, p = {r.pvalue:.6g}, diff = {arrs[0].mean() - arrs[1].mean():.4f}, 95% CI [{ci.low:.4f}, {ci.high:.4f}]")');
      if (r.test === 'mannwhitney') L.push('r = stats.mannwhitneyu(arrs[0], arrs[1], method="asymptotic", use_continuity=True, alternative="two-sided")', 'print(f"Mann-Whitney U = {r.statistic:.4f}, p = {r.pvalue:.6g}")');
      if (r.test === 'anova') L.push('r = stats.f_oneway(*arrs)', 'print(f"ANOVA F = {r.statistic:.4f}, p = {r.pvalue:.6g}")');
      if (r.test === 'kruskal') L.push('r = stats.kruskal(*arrs)', 'print(f"Kruskal-Wallis H = {r.statistic:.4f}, p = {r.pvalue:.6g}")');
      if (g.results.pairwise) L.push('', 'def holm(ps):', '    order = sorted(range(len(ps)), key=lambda i: ps[i])', '    adj, prev = [0.0] * len(ps), 0.0', '    for j, i in enumerate(order):', '        prev = max(prev, min(1.0, (len(ps) - j) * ps[i]))', '        adj[i] = prev', '    return adj', '',
        'pairs = [(a, b) for a in range(len(names)) for b in range(a + 1, len(names)) if len(arrs[a]) > 1 and len(arrs[b]) > 1]', 'raw_p = [stats.ttest_ind(arrs[a], arrs[b], equal_var=False).pvalue for a, b in pairs]', 'for (a, b), p, pa in zip(pairs, raw_p, holm(raw_p)):', '    print(f"  {names[a]} vs {names[b]}: p = {p:.6g}, Holm-adjusted p = {pa:.6g}")');
      L.push('');
    }
    if (a.relationship) {
      const r = a.relationship;
      L.push('# ---------------------------------------------------------------- 5. relationship', `pair = df[[${py(colN(r.x))}, ${py(colN(r.y))}]].dropna()`, `pr = stats.pearsonr(pair[${py(colN(r.x))}], pair[${py(colN(r.y))}])`, 'ci = pr.confidence_interval(0.95)', `sr = stats.spearmanr(pair[${py(colN(r.x))}], pair[${py(colN(r.y))}])`, 'print(f"Pearson r = {pr.statistic:.4f} (95% CI [{ci.low:.4f}, {ci.high:.4f}]), p = {pr.pvalue:.6g}, n = {len(pair)}; Spearman rho = {sr.statistic:.4f}")', '');
    }
    return L.join('\n') + '\n';
  }

  // ---------- pipeline json ----------
  function pipelineJson(ctx) {
    const colN = (j) => (j >= 0 ? ctx.raw.columns[j].name : null);
    const a = ctx.analyses || {};
    return {
      app: 'lab-data-analyzer', version: 1, created: new Date().toISOString(), engine: 'placeholder',
      file: { name: ctx.file.name, rows: ctx.file.rawRows, columns: ctx.raw.columns.map((c) => c.name) },
      roles: { time: colN(ctx.roles.time), series: colN(ctx.roles.series), group: colN(ctx.roles.group), values: ctx.roles.values.map(colN) },
      cleaning: ctx.steps.map((s) => ({ id: s.id, enabled: !!s.enabled, affected: s.effect ? s.effect.count : 0 })),
      analyses: {
        outlier: a.outlier ? { method: a.outlier.method, threshold: a.outlier.threshold, cols: a.outlier.cols.map(colN) } : null,
        groupStats: a.groupStats ? { col: colN(a.groupStats.col), unit: a.groupStats.unit, stat: a.groupStats.stat } : null,
        relationship: a.relationship ? { x: colN(a.relationship.x), y: colN(a.relationship.y) } : null,
      },
      log: ctx.cleanLog || [],
    };
  }

  return { findingsSummary, explain, answer, methodsParagraph, markdownReport, cleanedCsv, pythonScript, pipelineJson, groupTestSentence, dLabel, etaLabel, rLabel, APP_NAME };
});
