/* clean.js — automated, transparent, reversible data cleaning.
 * Each problem the detector finds becomes a "step". The cleaned table is always rebuilt from the RAW table by
 * running the enabled steps in order, so switching a step off fully reverts it, and every change can be listed. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./stats.js'), require('./parse.js'));
  else root.Clean = factory(root.Stats, root.Parse);
})(typeof self !== 'undefined' ? self : this, function (S, P) {
  'use strict';

  const isNum = (v) => typeof v === 'number' && isFinite(v);
  const SENTINELS = [-999, -9999, -99999, 9999, 99999];
  const STUCK_MIN_RUN = 8;

  function cloneTable(t) {
    return { name: t.name, columns: t.columns, rows: t.rows.map((r) => r.slice()), rowIds: t.rowIds.slice(), meta: t.meta };
  }

  /** Rows grouped by series (one group per well / sensor / sample), ordered by time when a time column exists. */
  function seriesOrder(table, roles) {
    const map = new Map();
    for (let i = 0; i < table.rows.length; i++) {
      const k = roles.series >= 0 ? String(table.rows[i][roles.series]) : '(all)';
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    }
    const out = [];
    map.forEach((arr, key) => {
      if (roles.time >= 0) {
        arr.sort((a, b) => {
          const ta = table.rows[a][roles.time], tb = table.rows[b][roles.time];
          return (isNum(ta) ? ta : Infinity) - (isNum(tb) ? tb : Infinity) || a - b;
        });
      }
      out.push({ key, idx: arr });
    });
    return out;
  }
  /** x-axis for a series: the time column if every value is numeric, otherwise the position 0..n-1. */
  function seriesAxis(table, roles, idx) {
    if (roles.time >= 0 && idx.every((i) => isNum(table.rows[i][roles.time]))) return idx.map((i) => table.rows[i][roles.time]);
    return idx.map((_, k) => k);
  }
  const robustNoise = (y) => { // SD of point-to-point noise, insensitive to slow trends and spikes
    const d = []; for (let i = 1; i < y.length; i++) d.push(y[i] - y[i - 1]);
    return d.length >= 3 ? 1.4826 * S.mad(d) / Math.SQRT2 : NaN;
  };

  // ---------- applying one step ----------
  function applyStep(table, step, roles) {
    const t = cloneTable(table);
    const cells = [], removed = [];
    const setNull = (i, j) => { cells.push({ rowId: t.rowIds[i], col: j }); t.rows[i][j] = null; };
    const keepRows = (keep) => {
      const nr = [], ni = [];
      t.rows.forEach((r, i) => { if (keep[i]) { nr.push(r); ni.push(t.rowIds[i]); } else removed.push(t.rowIds[i]); });
      t.rows = nr; t.rowIds = ni;
    };
    const p = step.params || {};
    switch (step.kind) {
      case 'dup_rows': {
        const seen = new Set(), keep = t.rows.map((r) => { const k = JSON.stringify(r); if (seen.has(k)) return false; seen.add(k); return true; });
        keepRows(keep); break;
      }
      case 'dup_time': {
        if (roles.time < 0) break;
        const seen = new Set(), keep = t.rows.map((r) => {
          if (r[roles.time] == null) return true;
          const k = (roles.series >= 0 ? r[roles.series] : '') + '|' + r[roles.time];
          if (seen.has(k)) return false; seen.add(k); return true;
        });
        keepRows(keep); break;
      }
      case 'non_numeric':
        t.columns.forEach((c, j) => {
          if (c.type !== 'numeric' && c.type !== 'datetime') return;
          t.rows.forEach((r, i) => { if (typeof r[j] === 'string') setNull(i, j); });
        });
        break;
      case 'sentinel':
        (p.cols || []).forEach((o) => t.rows.forEach((r, i) => { if (isNum(r[o.col]) && o.values.includes(r[o.col])) setNull(i, o.col); }));
        break;
      case 'implausible':
        (p.cols || []).forEach((o) => t.rows.forEach((r, i) => { const v = r[o.col]; if (isNum(v) && (v < o.min || v > o.max)) setNull(i, o.col); }));
        break;
      case 'stuck':
        roles.values.forEach((j) => {
          if (distinctCount(t, j) < 10) return;
          seriesOrder(t, roles).forEach((s) => {
            let a = 0;
            while (a < s.idx.length) {
              let b = a;
              const v = t.rows[s.idx[a]][j];
              while (b + 1 < s.idx.length && isNum(v) && t.rows[s.idx[b + 1]][j] === v) b++;
              if (isNum(v) && b - a + 1 >= (p.minRun || STUCK_MIN_RUN)) for (let k = a + 1; k <= b; k++) setNull(s.idx[k], j);
              a = b + 1;
            }
          });
        });
        break;
      case 'interpolate': {
        const maxGap = p.maxGap || 3;
        roles.values.forEach((j) => {
          seriesOrder(t, roles).forEach((s) => {
            const x = seriesAxis(t, roles, s.idx), y = s.idx.map((i) => t.rows[i][j]);
            let a = 0;
            while (a < y.length) {
              if (y[a] != null) { a++; continue; }
              let b = a; while (b + 1 < y.length && y[b + 1] == null) b++;
              if (a > 0 && b < y.length - 1 && isNum(y[a - 1]) && isNum(y[b + 1]) && b - a + 1 <= maxGap) {
                for (let k = a; k <= b; k++) {
                  const f = (x[k] - x[a - 1]) / (x[b + 1] - x[a - 1]);
                  const v = y[a - 1] + f * (y[b + 1] - y[a - 1]);
                  cells.push({ rowId: t.rowIds[s.idx[k]], col: j }); t.rows[s.idx[k]][j] = v;
                }
              }
              a = b + 1;
            }
          });
        });
        break;
      }
      case 'drop_missing': {
        const keep = t.rows.map((r) => roles.values.every((j) => r[j] != null));
        keepRows(keep); break;
      }
      case 'drift':
        (p.cols || []).forEach((o) => {
          const s = seriesOrder(t, roles)[0]; if (!s) return;
          const x = seriesAxis(t, roles, s.idx);
          const pts = s.idx.map((i, k) => [x[k], t.rows[i][o.col], i]).filter((q) => isNum(q[1]));
          if (pts.length < 5) return;
          const L = S.linreg(pts.map((q) => q[0]), pts.map((q) => q[1]));
          const x0 = pts[0][0];
          s.idx.forEach((i, k) => {
            if (isNum(t.rows[i][o.col])) { t.rows[i][o.col] -= L.slope * (x[k] - x0); cells.push({ rowId: t.rowIds[i], col: o.col }); }
          });
        });
        break;
      default: break;
    }
    return { table: t, cells, removed };
  }
  function distinctCount(t, j) { const s = new Set(); t.rows.forEach((r) => { if (isNum(r[j])) s.add(r[j]); }); return s.size; }

  /** Runs the enabled steps in order. Disabled steps are still evaluated (as a preview) against the current state. */
  function runPipeline(raw, steps, roles) {
    let cur = raw;
    const effects = {};
    for (const st of steps) {
      const r = applyStep(cur, st, roles);
      effects[st.id] = { cells: r.cells, removed: r.removed, count: r.cells.length + r.removed.length, applied: !!st.enabled };
      if (st.enabled) cur = r.table;
    }
    return { table: cur, effects };
  }

  // ---------- detection ----------
  function detectSteps(table, roles) {
    const steps = [];
    const add = (o) => steps.push(Object.assign({ enabled: false, params: {} }, o));
    const vals = roles.values;

    add({ id: 'dup_rows', kind: 'dup_rows', title: 'Remove exact duplicate rows', detail: 'Rows identical in every column to an earlier row (for example a record logged twice). The first occurrence is kept.', enabled: true, severity: 'warn' });
    if (roles.time >= 0) add({ id: 'dup_time', kind: 'dup_time', title: 'Remove repeated timestamps', detail: 'Rows that reuse a timestamp already used in the same series but with different values. Ambiguous, so this is off by default; the first reading is kept if you turn it on.', severity: 'info' });
    add({ id: 'non_numeric', kind: 'non_numeric', title: 'Convert text in numeric columns to missing', detail: 'Entries such as “OVRFLW” or “ERR” where a number is expected. They are set to missing, not guessed.', enabled: true, severity: 'warn' });

    const sentinelCols = [];
    vals.forEach((j) => {
      const nums = table.rows.map((r) => r[j]).filter(isNum);
      SENTINELS.forEach((sv) => {
        const hits = nums.filter((v) => v === sv).length;
        if (!hits) return;
        const others = nums.filter((v) => v !== sv).map(Math.abs);
        const q = others.length ? S.quantile(others, 0.99) : 0;
        if (others.length && Math.abs(sv) > 5 * Math.max(q, 1e-9)) {
          let o = sentinelCols.find((c) => c.col === j);
          if (!o) { o = { col: j, values: [] }; sentinelCols.push(o); }
          o.values.push(sv);
        }
      });
    });
    add({ id: 'sentinel', kind: 'sentinel', title: 'Treat placeholder codes (−999, 9999 …) as missing', detail: 'Values such as −999 that instruments write when a reading fails. They are far outside the range of the real data.', enabled: true, severity: 'warn', params: { cols: sentinelCols } });

    const implCols = [];
    vals.forEach((j) => {
      const rng = P.plausibleRange(table.columns[j].name, table.columns[j].unit);
      if (rng) implCols.push({ col: j, min: rng.min, max: rng.max, why: rng.why });
    });
    add({ id: 'implausible', kind: 'implausible', title: 'Set physically impossible values to missing', detail: 'Values outside what the quantity can physically take (' + (implCols.map((o) => table.columns[o.col].name + ': ' + o.why).join('; ') || 'no rules matched these columns') + ').', enabled: true, severity: 'warn', params: { cols: implCols } });
    add({ id: 'stuck', kind: 'stuck', title: 'Treat a flat-lined (stuck) sensor as missing', detail: `${STUCK_MIN_RUN} or more consecutive identical readings in a column that otherwise varies. The first reading of the run is kept; the repeats are set to missing.`, enabled: true, severity: 'warn', params: { minRun: STUCK_MIN_RUN } });
    add({ id: 'interpolate', kind: 'interpolate', title: 'Fill short gaps (≤ 3 readings) by linear interpolation', detail: 'Only gaps of 1–3 consecutive missing readings that have a valid reading on both sides. Longer gaps stay missing. Off by default because it adds estimated values.', severity: 'info', params: { maxGap: 3 } });
    add({ id: 'drop_missing', kind: 'drop_missing', title: 'Drop rows that still have a missing value', detail: 'Removes any row with a missing value in a numeric analysis column. Off by default because it can remove data points from a series.', severity: 'info' });

    // drift: judged on the data as it would look after the default cleaning, and only for single continuous records
    const sim = runPipeline(table, steps, roles).table;
    const order = seriesOrder(sim, roles);
    const nSeries = order.length;
    const drift = [], noise = [];
    vals.forEach((j) => {
      const perSeries = [];
      order.forEach((s) => {
        const x = seriesAxis(sim, roles, s.idx);
        const pts = s.idx.map((i, k) => [x[k], sim.rows[i][j]]).filter((q) => isNum(q[1]));
        if (pts.length < 8) return;
        const y = pts.map((q) => q[1]);
        perSeries.push(robustNoise(y));
        if (nSeries === 1) {
          const L = S.linreg(pts.map((q) => q[0]), y);
          const total = L.slope * (pts[pts.length - 1][0] - pts[0][0]);
          if (L.r2 >= 0.5 && Math.abs(total) >= 5 * perSeries[0]) drift.push({ col: j, slope: L.slope, total, r2: L.r2, noise: perSeries[0] });
        }
      });
      const nz = S.median(perSeries.filter(isNum));
      const all = sim.rows.map((r) => r[j]).filter(isNum);
      if (isNum(nz)) noise.push({ col: j, noise: nz, sd: S.sd(all), snr: nz > 0 ? S.sd(all) / nz : Infinity });
    });
    if (drift.length) add({ id: 'drift', kind: 'drift', title: 'Remove linear baseline drift', detail: 'A steady linear trend over the whole record that is large compared with the point-to-point noise (' + drift.map((d) => `${table.columns[d.col].name}: ${d.total >= 0 ? '+' : ''}${d.total.toPrecision(2)} over the record, R² ${d.r2.toFixed(2)}`).join('; ') + '). Review before applying: a real trend in the quantity you are studying is not drift. Off by default.', severity: 'warn', params: { cols: drift.map((d) => ({ col: d.col })) }, info: drift });
    else if (nSeries > 1) steps.driftSkipped = 'Drift check skipped: with several series per file (e.g. wells), trends over time are usually the signal being studied.';
    steps.noise = noise;
    return steps;
  }

  function describeEffect(table, step, eff) {
    const colName = (j) => table.columns[j].name;
    if (!eff) return '';
    const byCol = {};
    eff.cells.forEach((c) => { byCol[colName(c.col)] = (byCol[colName(c.col)] || 0) + 1; });
    const cols = Object.entries(byCol).map(([k, v]) => `${k} ×${v}`).join(', ');
    if (eff.removed.length) return `${eff.removed.length} row${eff.removed.length === 1 ? '' : 's'} removed`;
    if (eff.cells.length) return `${eff.cells.length} cell${eff.cells.length === 1 ? '' : 's'} changed (${cols})`;
    return 'nothing to change';
  }

  function tokenSummary(table) { // for the non_numeric step detail
    const tokens = {};
    table.columns.forEach((c, j) => {
      if (c.type !== 'numeric') return;
      table.rows.forEach((r) => { if (typeof r[j] === 'string') tokens[r[j]] = (tokens[r[j]] || 0) + 1; });
    });
    return tokens;
  }
  function missingCounts(table, roles) {
    return roles.values.map((j) => ({ col: j, missing: table.rows.filter((r) => r[j] == null || typeof r[j] === 'string').length }));
  }

  return { SENTINELS, cloneTable, seriesOrder, seriesAxis, robustNoise, applyStep, runPipeline, detectSteps, describeEffect, tokenSummary, missingCounts, distinctCount };
});
