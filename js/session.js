/* session.js — DOM-free application state: load a file, detect + apply cleaning steps, run the analyses.
 * app.js only renders this state; tests/run.js drives it in Node. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'), require('./parse.js'), require('./clean.js'), require('./analyze.js'), require('./report.js'), require('./ai-adapter.js'));
  else root.Session = factory(root.Stats, root.Parse, root.Clean, root.Analyze, root.Report, root.Adapter);
})(typeof self !== 'undefined' ? self : this, function (S, P, C, A, R, Adapter) {
  'use strict';

  const isNum = (v) => typeof v === 'number' && isFinite(v);

  function create() {
    const s = {
      file: null, raw: null, roles: null, steps: [], clean: null, cleanLog: [], analyses: {},
      settings: { outlier: { method: 'auto', threshold: null, cols: [] }, group: { col: -1, stat: 'mean', unit: 'auto' }, rel: { x: -1, y: -1 }, change: { col: -1, log: false }, cluster: { k: 'auto' } },
      noise: [], driftSkipped: null, engineNote: null,
    };

    s.load = function (table, fileInfo) {
      s.raw = table;
      s.file = Object.assign({ name: table.name, filename: table.name, format: table.meta.format, rawRows: table.rows.length, rawCols: table.columns.length, delimiter: table.meta.delimiter, decimalComma: table.meta.decimalComma, footerLines: table.meta.footerLines, preambleLines: table.meta.preambleLines, maxWidth: table.columns.length }, fileInfo || {});
      s.roles = P.guessRoles(table);
      s.cleanLog = [];
      s.analyses = {};
      s.redetect();
    };

    s.redetect = function () {
      const found = C.detectSteps(s.raw, s.roles);
      s.steps = found.slice();
      s.noise = found.noise || [];
      s.driftSkipped = found.driftSkipped || null;
      s.recompute();
      s.resetSettings();
    };

    s.resetSettings = function () {
      const r = s.roles, st = s.settings;
      st.outlier.cols = r.values.slice(); st.outlier.method = 'auto'; st.outlier.threshold = null;
      st.group.col = r.values.length ? r.values[0] : -1; st.group.stat = 'mean'; st.group.unit = 'auto';
      st.rel.x = r.values[0] != null ? r.values[0] : -1; st.rel.y = r.values[1] != null ? r.values[1] : -1;
      st.change.col = r.values.length ? r.values[0] : -1; st.change.log = false;
    };

    /** The cleaned table is always rebuilt from the RAW table, so any step can be switched off again. */
    s.recompute = function () {
      const out = C.runPipeline(s.raw, s.steps, s.roles);
      s.clean = out.table;
      s.steps.forEach((st) => { st.effect = out.effects[st.id]; });
    };

    s.toggleStep = function (id, on) {
      const st = s.steps.find((x) => x.id === id);
      if (!st || st.enabled === on) return;
      st.enabled = on;
      s.recompute();
      s.cleanLog.push({ time: new Date().toISOString().slice(11, 19), text: `${on ? 'Applied' : 'Reverted'}: ${st.title}${on && st.effect ? ' (' + C.describeEffect(s.raw, st, st.effect) + ')' : ''}` });
      s.analyses = {};
    };

    s.setRoles = function (patch) {
      Object.assign(s.roles, patch);
      s.roles.values = s.roles.values.filter((j) => j !== s.roles.time && s.raw.columns[j].type === 'numeric');
      s.cleanLog.push({ time: new Date().toISOString().slice(11, 19), text: 'Column roles changed; cleaning steps re-detected' });
      s.analyses = {};
      s.redetect();
    };

    s.ctx = function () { return { file: s.file, raw: s.raw, clean: s.clean, roles: s.roles, steps: s.steps, cleanLog: s.cleanLog, analyses: s.analyses }; };

    /** Run (or re-run) all analyses with the current settings. Outliers go through the engine adapter. */
    s.analyze = async function () {
      const t = s.clean, r = s.roles, st = s.settings, a = {};
      s.engineNote = null;
      if (!t.rows.length || !r.values.length) { s.analyses = a; return a; }
      const o = st.outlier;
      const run = await Adapter.run('detectOutliers', t, r, { cols: o.cols, method: o.method, threshold: o.threshold || undefined });
      a.outlier = { method: run.result.method, threshold: run.result.threshold, cols: o.cols.slice(), result: run.result, engine: run.engine };
      if (run.fellBack) s.engineNote = `Custom endpoint failed (${run.error}); the placeholder engine was used for outliers.`;
      if (r.series >= 0) {
        const col = st.group.col >= 0 ? st.group.col : r.values[0];
        a.sample = { col, stat: st.group.stat, result: A.sampleLevelOutliers(t, r, col, st.group.stat) };
      }
      if (st.change.col >= 0) {
        const cp = A.changePoint(t, r, st.change.col, { log: st.change.log });
        a.change = { col: st.change.col, result: cp.error ? null : cp, error: cp.error || null };
      }
      const cl = A.clusterAnalysis(t, r, { k: st.cluster.k });
      a.cluster = { result: cl.error ? null : cl, error: cl.error || null };
      if (r.group >= 0 && st.group.col >= 0) {
        const unit = st.group.unit === 'auto' ? (r.series >= 0 ? 'series' : 'row') : st.group.unit;
        let items;
        if (unit === 'series' && r.series >= 0) items = A.seriesSummary(t, r, st.group.col, st.group.stat).filter((x) => isNum(x.value) && x.group != null);
        else items = t.rows.map((row, i) => ({ group: row[r.group] == null ? null : String(row[r.group]), value: row[st.group.col], key: 'row ' + (t.rowIds[i] + 1) })).filter((x) => isNum(x.value) && x.group != null);
        const groups = {}; items.forEach((x) => { (groups[x.group] = groups[x.group] || []).push(x.value); });
        const advice = A.adviseGroups(groups, { unit: unit === 'series' ? 'series' : 'row', hasSeries: r.series >= 0 });
        if (advice.error) a.groupStats = { error: advice.error, col: st.group.col };
        else a.groupStats = { col: st.group.col, unit: unit === 'series' ? 'series' : 'row', stat: st.group.stat, groups, items, advice, results: A.runTests(groups, advice) };
      }
      if (st.rel.x >= 0 && st.rel.y >= 0 && st.rel.x !== st.rel.y) {
        const xs = [], ys = [];
        t.rows.forEach((row) => { if (isNum(row[st.rel.x]) && isNum(row[st.rel.y])) { xs.push(row[st.rel.x]); ys.push(row[st.rel.y]); } });
        const adv = xs.length >= 3 ? A.adviseRelationship(xs, ys, { timeOrdered: r.time >= 0 }) : { error: 'At least 3 paired observations are needed.' };
        a.relationship = adv.error ? { x: st.rel.x, y: st.rel.y, error: adv.error } : { x: st.rel.x, y: st.rel.y, result: adv, xs, ys };
      }
      // report.js expects result objects only
      if (a.groupStats && a.groupStats.error) delete a.groupStats;
      if (a.relationship && a.relationship.error) delete a.relationship;
      if (a.change && !a.change.result) delete a.change;
      if (a.cluster && !a.cluster.result) delete a.cluster;
      s.analyses = a;
      return a;
    };

    return s;
  }

  return { create };
});
