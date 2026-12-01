#!/usr/bin/env node
/* Mock "AI" endpoint for the Lab Data Analyzer demo.
 *
 *   node tools/mock-ai-server.js [port]        (default 8787)
 *   then in the app: Engine → Custom endpoint → http://localhost:8787/analyze → Test connection
 *
 * It is NOT a model. It returns canned, clearly labelled answers so you can see the request/response contract working
 * end to end. Replace the bodies of the four handlers below with calls to your real model (see docs/ADDING-REAL-AI.md).
 * No dependencies; Node 16+.
 */
const http = require('http');
const port = Number(process.argv[2]) || 8787;

const handlers = {
  ping: () => ({ name: 'mock-ai-server (not a real model)' }),

  // payload: { table: { columns:[{name,type,unit}], roles:{time,series,group,values[]}, rowIds[], rows[][] }, options }
  outliers: ({ table }) => {
    const flags = [];
    table.roles.values.forEach((name) => {
      const j = table.columns.findIndex((c) => c.name === name);
      const vals = table.rows.map((r, i) => [r[j], table.rowIds[i]]).filter((p) => typeof p[0] === 'number');
      if (vals.length < 8) return;
      const s = vals.map((p) => p[0]).sort((a, b) => a - b), med = s[Math.floor(s.length / 2)];
      const mad = vals.map((p) => Math.abs(p[0] - med)).sort((a, b) => a - b)[Math.floor(vals.length / 2)] || 1e-9;
      vals.forEach(([v, rowId]) => { const z = Math.abs(v - med) / (1.4826 * mad); if (z > 6) flags.push({ rowId, column: name, score: z, reason: `mock model: ${v} looks unusual for ${name} (score ${z.toFixed(1)})` }); });
    });
    return { method: 'mock model', threshold: 6, flags };
  },

  // payload: { findings } — the same compact object the placeholder summary is built from
  explain: ({ findings }) => ({ paragraphs: [
    `[mock LLM] I received findings for “${findings.file.name}” with ${findings.rows} rows after cleaning.`,
    `[mock LLM] ${(findings.analyses.outliers || {}).count || 0} outlier(s) and ${findings.cleaning.length} cleaning step(s) were reported. A real language model would write the narrative here.`,
  ] }),

  // payload: { question, findings }
  answer: ({ question, findings }) => ({ text: `[mock LLM] You asked “${question}”. I only have the findings summary (${Object.keys(findings.analyses).join(', ') || 'none'}); a real model would answer from it.`, followups: [] }),

  // payload: { width, height, png (data URL), options }
  segment_image: ({ width, height }) => ({ objects: [
    { cx: width * 0.3, cy: height * 0.4, area: 310 }, { cx: width * 0.55, cy: height * 0.5, area: 290 }, { cx: width * 0.75, cy: height * 0.3, area: 640, flag: 'clump', estimate: 2, reason: 'mock model: looks like two touching cells' },
  ] }),
};

http.createServer((req, res) => {
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
  let body = '';
  req.on('data', (c) => { body += c; if (body.length > 60e6) req.destroy(); });
  req.on('end', () => {
    try {
      const { task, payload } = JSON.parse(body || '{}');
      if (!handlers[task]) { res.writeHead(400, cors); return res.end(JSON.stringify({ error: 'unknown task ' + task })); }
      const out = handlers[task](payload || {});
      console.log(new Date().toISOString().slice(11, 19), 'task', task, 'ok');
      res.writeHead(200, Object.assign({ 'Content-Type': 'application/json' }, cors)); res.end(JSON.stringify(out));
    } catch (e) { res.writeHead(500, cors); res.end(JSON.stringify({ error: String(e) })); }
  });
}).listen(port, () => console.log(`mock AI endpoint on http://localhost:${port}/analyze (not a real model)`));
