#!/usr/bin/env node
/* End-to-end tests in Node (no browser): parse → clean → analyse → report on the bundled samples, adapter fallback,
 * and (if python3 + pandas + scipy are installed) the exported Python script reproduces the app's numbers.
 *   node tests/run.js */
const path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const J = (f) => path.join(__dirname, '..', 'js', f);
global.window = {}; require(J('samples.js'));
const SAMPLES = global.window.SAMPLES;
const P = require(J('parse.js')), Sess = require(J('session.js')), R = require(J('report.js')), Adapter = require(J('ai-adapter.js')), I = require(J('images.js'));

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.error('  FAIL: ' + m); } };
const near = (a, b, tol, m) => ok(Math.abs(a - b) <= tol, `${m}: got ${a}, expected ${b} ± ${tol}`);

async function load(key, tweak) {
  const sm = SAMPLES[key], s = Sess.create();
  s.load(P.parseText(sm.text, sm.filename), { name: sm.filename, filename: sm.filename });
  if (tweak) tweak(s);
  await s.analyze(); return s;
}

(async () => {
  console.log('growth sample');
  let s = await load('growth');
  ok(s.file.rawRows === 302 && s.clean.rows.length === 300, 'two duplicate rows removed');
  ok(s.analyses.outlier.result.flags.length === 1 && s.analyses.outlier.result.flags[0].rowId === 37, 'spike at file row 38 flagged');
  const g = s.analyses.groupStats; ok(g && g.unit === 'series' && g.results.primary.test === 'anova', 'ANOVA on per-well means');
  near(g.results.primary.F, 9.596, 0.01, 'ANOVA F'); near(g.results.primary.p, 0.0050, 0.0005, 'ANOVA p');
  ok(g.advice.warnings.some((w) => w.code === 'small_n'), 'small-n warning');
  s.settings.group.unit = 'row'; await s.analyze();
  ok(s.analyses.groupStats.advice.warnings.some((w) => w.code === 'pseudoreplication'), 'pseudoreplication warning when treating rows as units');
  s.settings.group.unit = 'auto';
  // reversibility
  s.toggleStep('dup_rows', false); ok(s.clean.rows.length === 302, 'switching a step off restores the rows');
  s.toggleStep('dup_rows', true); ok(s.clean.rows.length === 300, 'and back on');
  ok(s.cleanLog.length === 2, 'change log records toggles');

  console.log('water sample');
  s = await load('water');
  ok(s.file.rawRows === 339 && s.clean.rows.length === 336, 'water duplicates removed');
  ok(s.analyses.outlier.result.flags.length === 2, 'two spikes flagged');
  ok(s.steps.find((x) => x.id === 'stuck').effect.count === 11, 'stuck sensor run found');
  ok(s.steps.find((x) => x.id === 'drift'), 'drift step offered');
  ok(!s.analyses.groupStats, 'no group comparison without a group column');

  console.log('plate export sample (preamble, semicolons, decimal commas)');
  s = await load('plate');
  ok(s.file.preambleLines === 5 && s.file.decimalComma === true, 'preamble skipped, decimal comma detected');
  ok(s.raw.rows.length === 180 && s.roles.series >= 0 && s.roles.group >= 0, 'roles guessed');
  const w = s.analyses.groupStats.results.primary; ok(w.test === 'welch', 'Welch for two groups'); near(w.t, 19.756, 0.01, 'Welch t');

  console.log('report text');
  const ctx = s.ctx(), ex = R.explain(ctx).paragraphs.join(' ');
  ok(/Welch/.test(ex) && /12 series/.test(ex), 'summary mentions the test and 12 series');
  ok(R.answer('Is there a significant difference between groups?', ctx).intent === 'compare', 'Q&A routes comparison questions');
  ok(R.answer('which well grows fastest', ctx).intent === 'growth', 'Q&A routes growth questions');
  ok(R.answer('qwerty zzz', ctx).intent === 'help', 'Q&A falls back to help');
  ok(R.cleanedCsv(ctx).split('\n').length === 182, 'CSV has header + rows');
  ok(typeof R.pipelineJson(ctx).app === 'string', 'pipeline json');

  console.log('adapter');
  let r = await Adapter.run('explain', ctx); ok(r.engine === 'placeholder' && !r.fellBack, 'placeholder by default');
  Adapter.setEngine('endpoint', { url: 'http://example.invalid/x' });
  global.fetch = async () => { throw new Error('network down'); };
  r = await Adapter.run('explain', ctx); ok(r.fellBack && r.engine === 'placeholder' && /network down/.test(r.error), 'endpoint failure falls back and reports');
  global.fetch = async (url, o) => ({ ok: true, json: async () => ({ paragraphs: ['from remote ' + JSON.parse(o.body).task] }) });
  r = await Adapter.run('explain', ctx); ok(r.engine === 'endpoint' && r.result.paragraphs[0] === 'from remote explain', 'endpoint result is used');
  global.fetch = async (url, o) => ({ ok: true, json: async () => ({ flags: [{ rowId: 5, column: 'OD600 (AU)', score: 9, reason: 'remote says so' }] }) });
  s.settings.outlier.method = 'auto'; await s.analyze();
  ok(s.analyses.outlier.engine === 'endpoint' && s.analyses.outlier.result.flags.length === 1 && s.analyses.outlier.result.flags[0].reason === 'remote says so', 'remote outlier flags are mapped back to the table');
  global.fetch = async () => ({ ok: true, json: async () => ({ nonsense: 1 }) });
  r = await Adapter.run('explain', ctx); ok(r.fellBack, 'malformed response falls back');
  Adapter.setEngine('placeholder');

  console.log('image analysis');
  const img = I.generateSample(640, 480, 5), res = I.analyze(img, {});
  ok(res.stats.count >= 60 && res.stats.count <= 70, 'image count is near the truth (' + res.stats.count + ' vs ' + img.truth + ')');
  ok(res.flags.some((f) => f.flag === 'clump') && res.flags.some((f) => f.flag === 'small'), 'clumps and debris flagged');

  console.log('exported Python script vs the app');
  const have = cp.spawnSync('python3', ['-c', 'import pandas, scipy']).status === 0;
  if (!have) console.log('  (skipped: python3 with pandas and scipy not available)');
  else for (const [key, check] of [['growth', (o) => /ANOVA F = 9\.5961, p = 0\.00500/.test(o)], ['plate', (o) => /Welch t = 19\.7558/.test(o) && /Pearson r = 0\.0169/.test(o)], ['water', (o) => /2 flagged readings/.test(o)]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lda-')), sm = SAMPLES[key];
    const ss = await load(key); fs.writeFileSync(path.join(dir, sm.filename), sm.text); fs.writeFileSync(path.join(dir, 'a.py'), R.pythonScript(ss.ctx()));
    const out = cp.spawnSync('python3', ['-I', 'a.py'], { cwd: dir, encoding: 'utf8' });
    ok(out.status === 0 && check(out.stdout), `python script reproduces ${key}` + (out.status ? ': ' + out.stderr.slice(-200) : ''));
  }
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
