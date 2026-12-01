/* tab-ask.js — 7. Ask & export */
(function () {
  'use strict';
  const { S, esc } = App;
  App.ui.chat = []; App.ui.summary = null;

  const stateKey = () => JSON.stringify([S.file && S.file.name, S.steps.map((s) => s.enabled), S.settings, Adapter.status.current]);
  const SUGGEST = ['Summarise this dataset', 'Which samples are outliers?', 'Is there a significant difference between groups?', 'When does the trend change?', 'How much data is missing?', 'What was cleaned?'];

  async function fillSummary(el) {
    const box = el.querySelector('#summary'); const key = stateKey();
    if (App.ui.summary && App.ui.summary.key === key) return paintSummary(box);
    box.innerHTML = '<p class="loading">Writing summary…</p>';
    try {
      await S.analyze();
      const out = await Adapter.run('explain', S.ctx());
      App.ui.summary = { key, paragraphs: out.result.paragraphs, engine: out.engine, fellBack: out.fellBack, error: out.error };
    } catch (e) { App.ui.summary = { key, paragraphs: ['Summary failed: ' + e.message], engine: 'placeholder' }; }
    paintSummary(box);
  }
  function paintSummary(box) {
    const s = App.ui.summary;
    box.innerHTML = (s.fellBack ? App.note('mid', 'Custom endpoint failed (' + esc(s.error) + '); showing the placeholder summary.') : '') + s.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('');
  }
  function paintChat(el) {
    const box = el.querySelector('#chat');
    box.innerHTML = App.ui.chat.length ? App.ui.chat.map((m) => m.role === 'user' ? `<div class="msg user">${esc(m.text)}</div>` : `<div class="msg bot">${esc(m.text)}${m.table ? App.table(m.table.columns, m.table.rows) : ''}<div class="small muted" style="margin-top:.3rem">${App.chip(m.engine === 'placeholder' ? 'ph' : 'ai', m.engine === 'placeholder' ? 'placeholder answer' : 'custom endpoint')}${m.fellBack ? ' endpoint failed, used placeholder' : ''}</div></div>`).join('') : '<p class="small muted" style="margin:.5rem">Ask something about the loaded data. Answers are computed from the data; the wording is the placeholder’s.</p>';
    box.scrollTop = box.scrollHeight;
  }
  async function ask(el, q) {
    q = q.trim(); if (!q) return;
    App.ui.chat.push({ role: 'user', text: q }); paintChat(el);
    try {
      await S.analyze();
      const out = await Adapter.run('answer', q, S.ctx());
      const a = out.result;
      App.ui.chat.push({ role: 'bot', text: a.text, table: a.table, engine: out.engine, fellBack: out.fellBack });
      if (a.followups && a.followups.length) App.ui.followups = a.followups;
    } catch (e) { App.ui.chat.push({ role: 'bot', text: 'Sorry, that failed: ' + e.message, engine: 'placeholder' }); }
    paintChat(el);
  }

  function render(el) {
    const ctx = S.ctx();
    el.innerHTML = `
      <h2>7. Ask, summarise and export</h2>
      <div class="card"><h3>Summary ${App.chip()}</h3><div id="summary"></div>
        <details><summary>What a real AI would receive</summary><p class="small muted">The app does not send raw data to a model by default. It builds this compact, structured findings object from computed results, and an LLM would turn it into prose. Every number in the placeholder summary above comes from the same object.</p><pre id="findings" style="max-height:260px">${esc(JSON.stringify(Report.findingsSummary(ctx), null, 1).slice(0, 6000))}</pre></details></div>
      <div class="card"><h3>Ask a question ${App.chip()}</h3>
        <div class="chat" id="chat" aria-live="polite"></div>
        <div class="chips" id="sugg">${SUGGEST.map((s) => `<button type="button">${esc(s)}</button>`).join('')}</div>
        <form id="ask-form" class="row"><label class="sr-only" for="ask-in">Question</label><input type="text" id="ask-in" style="flex:1;min-width:220px" placeholder="e.g. Which well grows fastest?" autocomplete="off"><button class="primary" type="submit">Ask</button></form>
        <p class="small muted">Placeholder behaviour: matches keywords (outliers, difference, trend, missing, correlation, growth, cluster, average, highest/lowest) to the analyses above. A language model would handle free-form questions.</p></div>
      <div class="card"><h3>Export ${App.chip('real', 'computed')}</h3>
        <div class="row">
          <button class="primary" id="x-report">Report (.md)</button>
          <button id="x-py">Reproducible Python script (.py)</button>
          <button id="x-csv">Cleaned data (.csv)</button>
          <button id="x-json">Pipeline settings (.json)</button>
        </div>
        <p class="small muted">The Python script re-creates the cleaning and the statistical tests with pandas and SciPy, so results can be re-checked without this app. Charts have their own SVG/PNG buttons.</p>
        <h3>Methods paragraph (for a lab report)</h3>
        <p id="methods">${esc(Report.methodsParagraph(ctx))}</p>
        <div class="row"><button data-copy="methods">Copy paragraph</button></div>
      </div>
      <div class="row"><button id="back">← Back</button><button id="again">Start over with another file</button></div>`;
    fillSummary(el); paintChat(el);
    const form = el.querySelector('#ask-form'), inp = el.querySelector('#ask-in');
    form.addEventListener('submit', (e) => { e.preventDefault(); const q = inp.value; inp.value = ''; ask(el, q); });
    el.querySelectorAll('#sugg button').forEach((b) => b.addEventListener('click', () => ask(el, b.textContent)));
    const base = App.baseName();
    el.querySelector('#x-report').addEventListener('click', () => App.download(base + '_report.md', Report.markdownReport(S.ctx()), 'text/markdown'));
    el.querySelector('#x-py').addEventListener('click', () => App.download(base + '_analysis.py', Report.pythonScript(S.ctx()), 'text/x-python'));
    el.querySelector('#x-csv').addEventListener('click', () => App.download(base + '_cleaned.csv', Report.cleanedCsv(S.ctx()), 'text/csv'));
    el.querySelector('#x-json').addEventListener('click', () => App.download(base + '_pipeline.json', JSON.stringify(Report.pipelineJson(S.ctx()), null, 2), 'application/json'));
    el.querySelector('#back').addEventListener('click', () => App.go('stats'));
    el.querySelector('#again').addEventListener('click', () => App.go('load'));
  }
  App.addTab({ id: 'ask', label: 'Ask & export', render });
})();
