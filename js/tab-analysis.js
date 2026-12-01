/* tab-analysis.js — 3. Explore  4. Detect  5. Statistics */
(function () {
  'use strict';
  const { S, esc, isNum } = App;
  const PAL = Charts.PALETTE;
  const TEST_NAME = { welch: 'Welch’s t-test', mannwhitney: 'Mann–Whitney U test', anova: 'one-way ANOVA', kruskal: 'Kruskal–Wallis test' };
  const STATS = [['mean', 'mean'], ['median', 'median'], ['max', 'maximum'], ['last', 'final value'], ['auc', 'area under curve'], ['rate', 'max growth rate']];

  const timeIsDate = () => S.roles.time >= 0 && S.clean.columns[S.roles.time].type === 'datetime';
  const chartCol = () => { const v = S.roles.values; if (!v.length) return -1; if (!v.includes(App.ui.chartCol)) App.ui.chartCol = v[0]; return App.ui.chartCol; };

  function groupColors() {
    const t = S.clean, r = S.roles, map = new Map();
    if (r.group >= 0) t.rows.forEach((row) => { const g = row[r.group]; if (g != null && !map.has(String(g))) map.set(String(g), PAL[map.size % PAL.length]); });
    return map;
  }
  /** build line-chart series for a column, plus a map from table row index → x for placing flags */
  function lineData(col, flagsFor) {
    const t = S.clean, r = S.roles, gc = groupColors(), rowX = new Map();
    const order = Clean.seriesOrder(t, r);
    const series = order.map((s, i) => {
      const x = Clean.seriesAxis(t, r, s.idx), y = s.idx.map((ix) => t.rows[ix][col]);
      s.idx.forEach((ix, k) => rowX.set(ix, x[k]));
      const g = r.group >= 0 ? String(t.rows[s.idx[0]][r.group]) : null;
      const color = g != null && gc.has(g) ? gc.get(g) : PAL[(r.series >= 0 ? i : 0) % PAL.length];
      return { name: r.series >= 0 ? s.key : t.columns[col].name, group: g, color, x, y };
    });
    const flags = [];
    (flagsFor || []).forEach((f) => { if (f.col === col && rowX.has(f.row) && isNum(f.value)) flags.push({ x: rowX.get(f.row), y: f.value, tip: `row ${f.rowId + 1}: ${f.reason}` }); });
    return { series, flags };
  }
  function outlierFlags() { const a = S.analyses.outlier; return a ? a.result.flags : []; }
  const yMin0 = (series) => { let m = Infinity; series.forEach((q) => q.y.forEach((v) => { if (isNum(v) && v < m) m = v; })); return m >= 0 ? 0 : undefined; };
  const xLabel = () => (S.roles.time >= 0 ? S.clean.columns[S.roles.time].name + (S.clean.columns[S.roles.time].unit ? ` (${S.clean.columns[S.roles.time].unit})` : '') : 'reading number');
  const yLabel = (col) => S.clean.columns[col].name + (S.clean.columns[col].unit ? ` (${S.clean.columns[col].unit})` : '');

  function colPicker(id, label) { return App.select(id, S.roles.values.map((j) => ({ value: j, label: S.clean.columns[j].name })), chartCol(), label || 'Column'); }

  // ============================================================ 3. Explore
  function renderExplore(el) {
    const t = S.clean, r = S.roles, col = chartCol();
    if (col < 0) { el.innerHTML = '<h2>3. Explore</h2>' + App.note('mid', 'This file has no numeric value columns to plot. Check the column roles on the Load tab.'); return; }
    const ld = lineData(col, outlierFlags());
    const nPts = ld.series.reduce((s, x) => s + x.x.length, 0);
    const vals = t.rows.map((row) => row[col]).filter(isNum);
    let html = `<h2>3. Explore ${App.chip('real', 'computed')}</h2>
      <p>Plots of the cleaned data. Red rings are outlier flags from the next step (hover for the reason).</p>
      <div class="row">${colPicker('xcol', 'Column to plot')}</div>`;
    html += App.chartCard('line', Charts.lineChart({ title: `${yLabel(col)} over ${S.roles.time >= 0 ? 'time' : 'readings'}`, series: ld.series, flags: ld.flags, xTime: timeIsDate(), xLabel: xLabel(), yLabel: yLabel(col), points: nPts <= 400, yMin: yMin0(ld.series) }));
    html += '<div class="grid g2"><div>' + App.chartCard('hist', Charts.histogram({ title: `Distribution of ${S.clean.columns[col].name}`, values: vals, xLabel: yLabel(col) })) + '</div>';
    // box plot per group (per-series mean when series exist: one point per well, not one per reading)
    if (r.group >= 0) {
      const gs = new Map(); let unitTxt;
      if (r.series >= 0) { unitTxt = 'one point per ' + App.colName(r.series) + ' (series mean)'; Analyze.seriesSummary(t, r, col, 'mean').filter((o) => isNum(o.value) && o.group != null).forEach((o) => { if (!gs.has(o.group)) gs.set(o.group, { values: [], labels: [] }); gs.get(o.group).values.push(o.value); gs.get(o.group).labels.push(o.key); }); }
      else { unitTxt = 'one point per row'; t.rows.forEach((row, i) => { if (isNum(row[col]) && row[r.group] != null) { const g = String(row[r.group]); if (!gs.has(g)) gs.set(g, { values: [], labels: [] }); gs.get(g).values.push(row[col]); gs.get(g).labels.push('row ' + (t.rowIds[i] + 1)); } }); }
      const gcol = groupColors();
      html += '<div>' + App.chartCard('box', Charts.boxPlot({ title: `${S.clean.columns[col].name} by ${App.colName(r.group)}`, yLabel: yLabel(col), groups: [...gs.entries()].map(([name, o]) => ({ name, values: o.values, labels: o.labels, color: gcol.get(name) })) })) + `<p class="small muted" style="margin-top:-.5rem">${esc(unitTxt)}</p></div>`;
    } else html += '<div></div>';
    html += '</div>';
    if (r.values.length >= 2) {
      const labels = r.values.map((j) => t.columns[j].name), n = r.values.length;
      const matrix = [], counts = [];
      r.values.forEach((a) => { const row = [], cr = []; r.values.forEach((b) => { const xs = [], ys = []; t.rows.forEach((rw) => { if (isNum(rw[a]) && isNum(rw[b])) { xs.push(rw[a]); ys.push(rw[b]); } }); cr.push(xs.length); row.push(a === b ? 1 : xs.length >= 3 ? Stats.pearson(xs, ys).r : NaN); }); matrix.push(row); counts.push(cr); });
      html += App.chartCard('heat', Charts.heatmap({ title: 'Correlation between numeric columns (Pearson r)', labels, matrix, counts }));
      html += App.note('low', 'Readings from a time series are not independent, so treat these correlations as descriptive. Inference is on the Statistics tab.');
    }
    html += '<div class="row"><button id="back">← Back</button><button class="primary" id="next">Next: detect problems →</button></div>';
    el.innerHTML = html;
    el.querySelector('#xcol').addEventListener('change', (e) => { App.ui.chartCol = Number(e.target.value); App.render(); });
    el.querySelector('#back').addEventListener('click', () => App.go('clean')); el.querySelector('#next').addEventListener('click', () => App.go('detect'));
  }

  // ============================================================ 4. Detect
  function renderDetect(el) {
    const t = S.clean, r = S.roles, st = S.settings, a = S.analyses;
    if (!a.outlier) { el.innerHTML = '<h2>4. Detect</h2>' + App.note('mid', 'No numeric data to analyse.'); return; }
    const o = a.outlier, flags = o.result.flags;
    let html = `<h2>4. Detect problems and patterns</h2>
      <div class="card"><h3>Outlier flags ${App.chip()}</h3>
      <p class="small muted">A flag means “this reading differs from its surroundings”, not “this reading is wrong”. Nothing is removed automatically.</p>
      <div class="row">
        ${App.select('o-method', [{ value: 'auto', label: 'Automatic (time series → Hampel, otherwise robust z)' }, { value: 'hampel', label: 'Hampel filter (neighbouring readings)' }, { value: 'mad', label: 'Robust z-score (median / MAD)' }, { value: 'iqr', label: 'IQR fences' }], st.outlier.method, 'Method')}
        <label class="field"><span>Threshold (blank = default)</span><input type="number" id="o-thr" step="0.1" min="0.5" style="width:7rem" value="${st.outlier.threshold || ''}" placeholder="${o.result.threshold}"></label>
      </div>
      <p>${flags.length ? `<strong>${flags.length}</strong> reading${flags.length === 1 ? '' : 's'} flagged (${esc(o.result.method)}, threshold ${esc(o.result.threshold)})` : 'No readings flagged.'}${o.engine === 'placeholder' ? '' : ' ' + App.chip('ai', 'from custom endpoint')}</p>
      ${S.engineNote ? App.note('mid', esc(S.engineNote)) : ''}
      ${flags.length ? App.table(['row in file', 'column', 'value', 'expected', 'score', 'why flagged'], flags.slice(0, 15).map((f) => [f.rowId + 1, t.columns[f.col].name, App.fmt(f.value), App.fmt(f.expected), App.fmt(f.score, 3), f.reason]), { num: [0, 2, 3, 4], wrap: [5] }) : ''}
      ${flags.length > 15 ? `<p class="small muted">Showing 15 of ${flags.length}. All flags are in the cleaned-data CSV export.</p>` : ''}
      ${flags.length ? '<p class="small muted">Not sure whether to exclude one? Check the instrument log first. The exported CSV keeps flagged rows and marks them in an <code>outlier_flag</code> column.</p>' : ''}
      </div>`;
    if (r.series >= 0 && a.sample) {
      const sres = a.sample.result, stat = st.group.stat;
      html += `<div class="card"><h3>Replicate check ${App.chip()}</h3>
        <p class="small muted">Each ${esc(App.colName(r.series))} is summarised by one number, then compared with the others in its group. This catches a whole failed well even when no single reading looks odd.</p>
        <div class="row">${App.select('s-col', S.roles.values.map((j) => ({ value: j, label: t.columns[j].name })), st.group.col, 'Column')}${App.select('s-stat', STATS.map((s) => ({ value: s[0], label: s[1] })), stat, 'Summary per series')}</div>
        ${sres.flags.length ? sres.flags.map((f) => App.note('mid', esc(f.reason))).join('') : App.note('low', 'All series agree with their group within the expected spread.')}
        ${App.table(['series', 'group', Analyze.STAT_LABEL[stat] || stat, 'robust z', 'n'], sres.items.slice().sort((x, y) => Math.abs(y.z || 0) - Math.abs(x.z || 0)).slice(0, 12).map((x) => [x.key, x.group || '', App.fmt(x.value), isNum(x.z) ? x.z.toFixed(1) : 'n/a', x.n]), { num: [2, 3, 4], rowClass: (i) => '' })}
        <p class="small muted">Groups with fewer than 3 series are not screened (no spread to compare against).</p></div>`;
    }
    if (a.change) {
      const cp = a.change.result, col = a.change.col;
      html += `<div class="card"><h3>Trend change ${App.chip()}</h3>
        <div class="row">${App.select('c-col', S.roles.values.map((j) => ({ value: j, label: t.columns[j].name })), st.change.col, 'Column')}<label><input type="checkbox" id="c-log" ${st.change.log ? 'checked' : ''}> natural-log scale (for growth curves)</label></div>`;
      const ld = lineData(col, []);
      const vl = [{ x: cp.bp.x, label: timeIsDate() ? Parse.fmtDateISO(cp.bp.x) : 'change ≈ ' + App.fmt(cp.bp.x, 3) }];
      html += App.chartCard('change', Charts.lineChart({ title: `Best single trend change in ${yLabel(col)}`, series: ld.series, vlines: vl, yMin: yMin0(ld.series), xTime: timeIsDate(), xLabel: xLabel(), yLabel: yLabel(col) }));
      html += `<p>${Report.explain(S.ctx()).paragraphs.find((p) => p.startsWith('Trend:')) || ''}</p>${App.note('low', 'The break position is searched for, so the p-value of a naive test would be too optimistic. Treat this as a prompt to look, not as a finding.')}</div>`;
    }
    if (a.cluster) {
      const c = a.cluster.result;
      html += `<div class="card"><h3>Clusters ${App.chip()}</h3>
        <div class="row">${App.select('k-sel', [{ value: 'auto', label: 'automatic (by silhouette)' }].concat([2, 3, 4, 5, 6].map((k) => ({ value: k, label: k + ' clusters' }))), st.cluster.k, 'Number of clusters')}</div>
        <p class="small muted">k-means on standardised features of each ${c.level === 'series' ? esc(App.colName(r.series) || 'series') + ' (mean, max and slope per column)' : 'row'}. Silhouette ${c.silhouette.toFixed(2)}${c.weak ? ' – weak separation, so the groups overlap and should not be over-interpreted' : ''}.</p>`;
      const pts = c.items.map((it) => ({ x: it.features[0], y: it.features[1] != null ? it.features[1] : it.features[0], color: PAL[it.label % PAL.length], tip: `${it.key} · ${it.cluster}${it.group ? ' · ' + it.group : ''}` }));
      html += App.chartCard('cluster', Charts.scatter({ title: `Clusters: ${c.featNames[0]} vs ${c.featNames[1] || c.featNames[0]}`, points: pts, xLabel: c.featNames[0], yLabel: c.featNames[1] || c.featNames[0], legend: c.clusters.map((k, i) => ({ name: `${k.name} (${k.size})`, color: PAL[i % PAL.length] })) }));
      html += App.table(['cluster', 'size', 'what distinguishes it'], c.clusters.map((k) => [k.name, k.size, k.description]), { wrap: [2] }) + '</div>';
    } else if (a.cluster === undefined) html += '';
    html += '<div class="row"><button id="back">← Back</button><button class="primary" id="next">Next: statistics →</button></div>';
    el.innerHTML = html;
    const reo = async (fn) => { fn(); await S.analyze(); const y = window.scrollY; App.render(); window.scrollTo({ top: y }); };
    const q = (id) => el.querySelector(id);
    q('#o-method').addEventListener('change', (e) => reo(() => { st.outlier.method = e.target.value; }));
    q('#o-thr').addEventListener('change', (e) => reo(() => { st.outlier.threshold = e.target.value ? Number(e.target.value) : null; }));
    if (q('#s-col')) { q('#s-col').addEventListener('change', (e) => reo(() => { st.group.col = Number(e.target.value); })); q('#s-stat').addEventListener('change', (e) => reo(() => { st.group.stat = e.target.value; })); }
    if (q('#c-col')) { q('#c-col').addEventListener('change', (e) => reo(() => { st.change.col = Number(e.target.value); })); q('#c-log').addEventListener('change', (e) => reo(() => { st.change.log = e.target.checked; })); }
    if (q('#k-sel')) q('#k-sel').addEventListener('change', (e) => reo(() => { st.cluster.k = e.target.value; }));
    q('#back').addEventListener('click', () => App.go('explore')); q('#next').addEventListener('click', () => App.go('stats'));
  }

  // ============================================================ 5. Statistics
  const warnNote = (w) => App.note(w.level === 'high' ? 'high' : w.level === 'mid' ? 'mid' : 'low', `<strong>${w.level === 'high' ? 'Caution' : w.level === 'mid' ? 'Note' : 'FYI'}:</strong> ${esc(w.text)}`);
  function shortResult(r) {
    const p = Analyze.fmtP(r.p), pp = p.startsWith('<') ? p : '= ' + p;
    if (r.test === 'welch') return `t(${App.fmt(r.df, 3)}) = ${App.fmt(r.t, 3)}, p ${pp}`;
    if (r.test === 'mannwhitney') return `U = ${App.fmt(r.U, 4)}, p ${pp}`;
    if (r.test === 'anova') return `F(${r.df1}, ${r.df2}) = ${App.fmt(r.F, 3)}, p ${pp}`;
    return `H(${r.df}) = ${App.fmt(r.H, 3)}, p ${pp}`;
  }
  function renderStats(el) {
    const t = S.clean, r = S.roles, st = S.settings, a = S.analyses;
    let html = '<h2>5. Statistics with guardrails ' + App.chip('real', 'computed') + '</h2><p>The app picks a test from the data, explains why, and warns about the usual mistakes (pseudoreplication, tiny groups, multiple comparisons). Tests and effect sizes are computed exactly and checked against SciPy; the <em>choice</em> of test is a rule-based placeholder an AI advisor could replace.</p>';
    if (r.group < 0) html += App.note('mid', 'No group column is set, so there is nothing to compare between groups. You can set one on the Load tab. A relationship analysis is available below.');
    else if (!a.groupStats) html += App.note('mid', 'Group comparison needs at least two groups with data in the chosen column.');
    else {
      const g = a.groupStats, adv = g.advice, res = g.results, p = res.primary;
      html += `<div class="card"><h3>Compare groups</h3><div class="row">
        ${App.select('g-col', r.values.map((j) => ({ value: j, label: t.columns[j].name })), st.group.col, 'Column')}
        ${r.series >= 0 ? App.select('g-stat', STATS.map((s) => ({ value: s[0], label: s[1] })), st.group.stat, 'Summary per series') : ''}
        ${r.series >= 0 ? App.select('g-unit', [{ value: 'auto', label: 'each series (recommended)' }, { value: 'row', label: 'each row (pseudoreplication!)' }], st.group.unit, 'Unit of analysis') : ''}</div>`;
      html += App.chartCard('groupbox', Charts.boxPlot({ title: `${t.columns[g.col].name} by ${App.colName(r.group)} (${g.unit === 'series' ? 'one point per ' + App.colName(r.series) : 'one point per row'})`, yLabel: yLabel(g.col), groups: adv.names.map((n, i) => ({ name: n, values: g.groups[n], labels: g.items.filter((x) => x.group === n).map((x) => x.key), color: PAL[i % PAL.length] })) }));
      html += `<h3>Test advisor ${App.chip('ph', 'rule-based advisor')}</h3><p><strong>Recommended: ${esc(TEST_NAME[adv.primary])}.</strong></p><ul>${adv.why.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
      html += adv.warnings.map(warnNote).join('');
      html += `<h3>Result ${App.chip('real', 'computed')}</h3><p>${esc(Report.groupTestSentence(S.ctx(), g))}</p>`;
      html += App.table(['group', 'n', 'mean', 'SD', 'median'], adv.names.map((n, i) => [n, adv.ns[i], App.fmt(Stats.mean(g.groups[n])), adv.ns[i] > 1 ? App.fmt(Stats.sd(g.groups[n])) : '–', App.fmt(Stats.median(g.groups[n]))]), { num: [1, 2, 3, 4] });
      if (res.secondary) html += `<p class="small muted" style="margin-top:.5rem">Sensitivity check with ${esc(TEST_NAME[adv.secondary])}: ${esc(shortResult(res.secondary))}. If the two disagree, trust neither strongly.</p>`;
      if (res.pairwise) html += '<h3>Pairwise comparisons (Welch, Holm-adjusted)</h3>' + App.table(['pair', 'mean difference', '95% CI', 'Cohen’s d', 'p (raw)', 'p (Holm)'], res.pairwise.filter((q) => q.res).map((q) => [`${q.a} vs ${q.b}`, App.fmt(q.res.diff), `${App.fmt(q.res.ci[0])} to ${App.fmt(q.res.ci[1])}`, App.fmt(q.res.cohenD, 3), Analyze.fmtP(q.res.p), Analyze.fmtP(q.pAdj)]), { num: [1, 3, 4, 5], rowClass: (i) => '' });
      html += '</div>';
    }
    // relationship
    if (r.values.length >= 2) {
      html += `<div class="card"><h3>Relationship between two columns</h3><div class="row">${App.select('r-x', r.values.map((j) => ({ value: j, label: t.columns[j].name })), st.rel.x, 'X')}${App.select('r-y', r.values.map((j) => ({ value: j, label: t.columns[j].name })), st.rel.y, 'Y')}</div>`;
      if (!a.relationship) html += App.note('mid', 'Choose two different columns with at least 3 rows that have both values.');
      else {
        const rel = a.relationship, pr = rel.result.pearson, sp = rel.result.spearman, gc = groupColors();
        const pts = []; t.rows.forEach((row, i) => { if (isNum(row[rel.x]) && isNum(row[rel.y])) pts.push({ x: row[rel.x], y: row[rel.y], color: r.group >= 0 && row[r.group] != null ? gc.get(String(row[r.group])) : PAL[0], tip: `row ${t.rowIds[i] + 1}: ${App.fmt(row[rel.x])}, ${App.fmt(row[rel.y])}` }); });
        html += App.chartCard('scatter', Charts.scatter({ title: `${t.columns[rel.y].name} vs ${t.columns[rel.x].name}`, points: pts, fit: { slope: pr.slope, intercept: pr.intercept }, xLabel: yLabel(rel.x), yLabel: yLabel(rel.y), note: `r = ${pr.r.toFixed(2)}, n = ${pr.n}` }));
        html += `<p>${esc(Report.explain(S.ctx()).paragraphs.find((q) => q.includes('linear association')) || '')}</p><p class="small muted">Spearman ρ = ${App.fmt(sp.rho, 3)} (rank-based check).</p>` + rel.result.warnings.map(warnNote).join('');
      }
      html += '</div>';
    }
    html += '<div class="row"><button id="back">← Back</button><button class="primary" id="next">Next: ask &amp; export →</button></div>';
    el.innerHTML = html;
    const reo = async (fn) => { fn(); await S.analyze(); const y = window.scrollY; App.render(); window.scrollTo({ top: y }); };
    const q = (id) => el.querySelector(id);
    if (q('#g-col')) q('#g-col').addEventListener('change', (e) => reo(() => { st.group.col = Number(e.target.value); }));
    if (q('#g-stat')) q('#g-stat').addEventListener('change', (e) => reo(() => { st.group.stat = e.target.value; }));
    if (q('#g-unit')) q('#g-unit').addEventListener('change', (e) => reo(() => { st.group.unit = e.target.value; }));
    if (q('#r-x')) { q('#r-x').addEventListener('change', (e) => reo(() => { st.rel.x = Number(e.target.value); })); q('#r-y').addEventListener('change', (e) => reo(() => { st.rel.y = Number(e.target.value); })); }
    q('#back').addEventListener('click', () => App.go('detect')); q('#next').addEventListener('click', () => App.go('ask'));
  }

  App.addTab({ id: 'explore', label: 'Explore', render: renderExplore });
  App.addTab({ id: 'detect', label: 'Detect', render: renderDetect });
  App.addTab({ id: 'stats', label: 'Statistics', render: renderStats });
})();
