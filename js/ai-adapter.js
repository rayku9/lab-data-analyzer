/* ai-adapter.js — THE place where real AI plugs in.
 *
 * Every "smart" task in the app goes through an engine with the same async interface:
 *
 *   detectOutliers(table, roles, opts)  -> { method, threshold, flags:[{row,rowId,col,value,score,expected,reason,...}] }
 *   explain(ctx)                        -> { paragraphs: string[] }
 *   answer(question, ctx)               -> { text, table?:{columns,rows}, followups?:string[] }
 *   segmentImage(img, opts)             -> { objects:[{cx,cy,area,minX,minY,maxX,maxY,...}], ... }   (same shape as Images.analyze)
 *
 * Two engines ship with the demo:
 *   "placeholder"  – classical statistics and rules (analyze.js, report.js, images.js). No machine learning.
 *   "endpoint"     – POSTs the same tasks as JSON to a URL you provide (a model server, a cloud function, a local
 *                    Ollama/vLLM wrapper …). If the call fails it falls back to the placeholder and says so.
 *
 * To add a new engine, register it with Adapter.register({...}). docs/ADDING-REAL-AI.md has the JSON contract
 * and a worked example. Nothing in the UI needs to change.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./analyze.js'), require('./report.js'), require('./images.js'));
  else root.Adapter = factory(root.Analyze, root.Report, root.Images);
})(typeof self !== 'undefined' ? self : this, function (A, R, I) {
  'use strict';

  const engines = {};
  const status = { current: 'placeholder', endpoint: { url: '', apiKey: '', timeoutMs: 20000 }, lastCall: null, log: [] };

  function register(e) { engines[e.id] = e; return e; }
  function note(task, engineId, ok, detail) {
    const entry = { time: new Date().toISOString().slice(11, 19), task, engine: engineId, ok, detail: detail || '' };
    status.lastCall = entry; status.log.unshift(entry); status.log.length = Math.min(status.log.length, 30);
    if (typeof status.onChange === 'function') status.onChange(entry);
    return entry;
  }

  // ------------------------------------------------------------------ placeholder engine
  const placeholder = register({
    id: 'placeholder',
    name: 'Placeholder engine (rules and statistics, no AI)',
    kind: 'placeholder',
    describe: {
      outliers: 'Hampel filter / robust z-score / IQR fences',
      explain: 'Template sentences filled with computed numbers',
      answer: 'Keyword matching to pre-written analyses',
      image: 'Otsu threshold + connected components',
    },
    async detectOutliers(table, roles, opts) { return A.detectOutliers(table, roles, opts); },
    async explain(ctx) { return R.explain(ctx); },
    async answer(question, ctx) { return R.answer(question, ctx); },
    async segmentImage(img, opts) { return I.analyze(img, opts); },
  });

  // ------------------------------------------------------------------ remote endpoint engine
  async function post(task, payload) {
    const cfg = status.endpoint;
    if (!cfg.url) throw new Error('no endpoint URL set');
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), cfg.timeoutMs || 20000) : null;
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
      const res = await fetch(cfg.url, { method: 'POST', headers, body: JSON.stringify({ task, version: 1, payload }), signal: ctl ? ctl.signal : undefined });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } finally { if (timer) clearTimeout(timer); }
  }
  // Only a compact, serialisable view of the data leaves the browser (and only when this engine is selected).
  function tablePayload(table, roles, maxRows) {
    const colName = (j) => (j >= 0 ? table.columns[j].name : null);
    return {
      columns: table.columns.map((c) => ({ name: c.name, type: c.type, unit: c.unit || null })),
      roles: { time: colName(roles.time), series: colName(roles.series), group: colName(roles.group), values: roles.values.map(colName) },
      rowIds: table.rowIds.slice(0, maxRows), rows: table.rows.slice(0, maxRows), truncated: table.rows.length > maxRows,
    };
  }
  const endpoint = register({
    id: 'endpoint',
    name: 'Custom endpoint (your model server)',
    kind: 'remote',
    describe: {
      outliers: 'POST task="outliers" → flags[]',
      explain: 'POST task="explain" → paragraphs[]',
      answer: 'POST task="answer" → text',
      image: 'POST task="segment_image" → objects[]',
    },
    async detectOutliers(table, roles, opts) {
      const out = await post('outliers', { table: tablePayload(table, roles, 20000), options: opts || {} });
      if (!out || !Array.isArray(out.flags)) throw new Error('response has no "flags" array');
      const colIdx = (name) => table.columns.findIndex((c) => c.name === name);
      const flags = out.flags.map((f) => {
        const col = typeof f.column === 'string' ? colIdx(f.column) : f.col;
        const row = table.rowIds.indexOf(f.rowId);
        if (col < 0 || row < 0) return null;
        return { row, rowId: f.rowId, col, value: table.rows[row][col], score: Number(f.score) || 0, expected: f.expected, method: out.method || 'remote', reason: f.reason || 'flagged by remote model' };
      }).filter(Boolean);
      return { method: out.method || 'remote model', threshold: out.threshold || '', flags };
    },
    async explain(ctx) {
      const out = await post('explain', { findings: R.findingsSummary(ctx) });
      if (!out || !Array.isArray(out.paragraphs)) throw new Error('response has no "paragraphs" array');
      return { paragraphs: out.paragraphs.map(String) };
    },
    async answer(question, ctx) {
      const out = await post('answer', { question, findings: R.findingsSummary(ctx) });
      if (!out || typeof out.text !== 'string') throw new Error('response has no "text" string');
      return { text: out.text, table: out.table, followups: out.followups || [] };
    },
    async segmentImage(img, opts) {
      if (typeof document === 'undefined') throw new Error('image upload needs a browser');
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); const id = g.createImageData(img.width, img.height); id.data.set(img.data); g.putImageData(id, 0, 0);
      const out = await post('segment_image', { width: img.width, height: img.height, png: c.toDataURL('image/png'), options: opts || {} });
      if (!out || !Array.isArray(out.objects)) throw new Error('response has no "objects" array');
      return remoteObjectsToResult(img, out.objects);
    },
  });
  function remoteObjectsToResult(img, objs) {
    const S = (typeof self !== 'undefined' ? self : globalThis).Stats || require('./stats.js');
    const kept = objs.map((o, i) => Object.assign({ index: i + 1, flag: null, estimate: 1, minX: o.cx - 1, maxX: o.cx + 1, minY: o.cy - 1, maxY: o.cy + 1 }, o));
    const areas = kept.map((o) => o.area), med = areas.length ? S.median(areas) : 0;
    return { width: img.width, height: img.height, threshold: NaN, invert: false, minArea: 0, objects: kept, mask: null, nRemovedSmall: 0, remote: true, stats: { count: kept.length, estimatedCount: kept.reduce((s, o) => s + (o.estimate || 1), 0), medianArea: med, meanArea: areas.length ? S.mean(areas) : NaN, sdArea: areas.length > 1 ? S.sd(areas) : NaN, minArea: areas.length ? S.min(areas) : NaN, maxArea: areas.length ? S.max(areas) : NaN }, flags: kept.filter((o) => o.flag) };
  }

  // ------------------------------------------------------------------ dispatcher with fallback
  function current() { return engines[status.current] || placeholder; }
  /** Run a task on the selected engine; on any failure fall back to the placeholder and report it (never fails silently). */
  async function run(task, ...args) {
    const eng = current();
    try {
      const out = await eng[task](...args);
      note(task, eng.id, true);
      return { result: out, engine: eng.id, fellBack: false };
    } catch (err) {
      if (eng.id === 'placeholder') { note(task, eng.id, false, String(err && err.message || err)); throw err; }
      note(task, eng.id, false, `${err && err.message || err} — used the placeholder engine instead`);
      const out = await placeholder[task](...args);
      return { result: out, engine: 'placeholder', fellBack: true, error: String(err && err.message || err) };
    }
  }
  function setEngine(id, cfg) {
    if (!engines[id]) throw new Error('unknown engine ' + id);
    status.current = id;
    if (cfg) Object.assign(status.endpoint, cfg);
  }
  async function testEndpoint() {
    try {
      const out = await post('ping', {});
      return { ok: true, detail: out && out.name ? String(out.name) : 'responded' };
    } catch (e) { return { ok: false, detail: String(e && e.message || e) }; }
  }

  return { register, engines, status, current, run, setEngine, testEndpoint, placeholder, endpoint };
});
