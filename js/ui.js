/* ui.js — shared UI helpers, tab shell, engine dialog. Tab content lives in tab-*.js (each registers with App.addTab). */
(function () {
  'use strict';
  const S = Session.create();
  const esc = Charts.esc;
  const isNum = (v) => typeof v === 'number' && isFinite(v);

  const App = {
    S, esc, isNum, tabs: [], current: 'load', svgs: {}, ui: { chartCol: -1, imageResult: null },
    addTab(t) { App.tabs.push(t); },
  };
  window.App = App;

  // ------------------------------------------------------------ small helpers
  App.fmt = (v, d) => (isNum(v) ? String(Number(v.toPrecision(d || 4))) : v == null ? '' : String(v));
  App.colName = (j) => (j >= 0 && S.clean ? S.clean.columns[j].name : '');
  App.chip = (kind, text) => {
    const k = kind || (Adapter.status.current === 'placeholder' ? 'ph' : 'ai');
    const label = text || (k === 'ph' ? 'placeholder · rules, no AI' : k === 'ai' ? 'custom endpoint' : 'computed');
    const tip = k === 'ph' ? 'Rule-based placeholder. A real model would replace this through the engine adapter.' : k === 'ai' ? 'Result came from your custom endpoint.' : 'Ordinary computation (checked against SciPy). Not a model.';
    return `<span class="chip chip-${k}" title="${esc(tip)}">${esc(label)}</span>`;
  };
  App.download = (name, data, mime) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
  App.copy = async (text, btn) => {
    try { await navigator.clipboard.writeText(text); } catch (e) { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e2) { /* ignore */ } ta.remove(); }
    if (btn) { const old = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = old; }, 1200); }
  };
  App.baseName = () => ((S.file && (S.file.filename || S.file.name)) || 'data').replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');

  App.table = (cols, rows, opts) => {
    opts = opts || {};
    const head = cols.map((c, i) => `<th class="${opts.num && opts.num.includes(i) ? 'num' : ''}">${esc(c)}</th>`).join('');
    const body = rows.map((r, ri) => `<tr class="${opts.rowClass ? opts.rowClass(ri) : ''}">` + r.map((c, i) => `<td class="${opts.num && opts.num.includes(i) ? 'num' : ''}${opts.wrap && opts.wrap.includes(i) ? ' wrap' : ''}${opts.cellClass ? ' ' + (opts.cellClass(ri, i) || '') : ''}">${esc(c == null ? '' : c)}</td>`).join('') + '</tr>').join('');
    return `<div class="tbl-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  };
  App.note = (level, html) => `<div class="note ${level || 'low'}" role="note">${html}</div>`;
  App.select = (id, options, value, label) => `<label class="field"><span>${esc(label)}</span><select id="${id}">${options.map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(value) ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  App.colOptions = (idxs, withNone) => (withNone ? [{ value: -1, label: '(none)' }] : []).concat(idxs.map((j) => ({ value: j, label: S.raw.columns[j].name })));

  App.chartCard = (id, svg, title) => {
    App.svgs[id] = { svg, title: title || id };
    return `<figure class="chart" data-chart="${esc(id)}" style="margin:0 0 1rem">${svg}<div class="chart-actions"><button data-act="svg">Download SVG</button><button data-act="png">Download PNG</button></div></figure>`;
  };
  App.wire = (root) => {
    Charts.attachTooltips(root);
    root.querySelectorAll('figure.chart').forEach((fig) => {
      fig.addEventListener('click', async (e) => {
        const act = e.target && e.target.getAttribute && e.target.getAttribute('data-act'); if (!act) return;
        const o = App.svgs[fig.getAttribute('data-chart')]; if (!o) return;
        const name = App.baseName() + '_' + fig.getAttribute('data-chart');
        if (act === 'svg') App.download(name + '.svg', o.svg, 'image/svg+xml');
        else { try { App.download(name + '.png', await Charts.svgToPng(o.svg, 2)); } catch (err) { alert('PNG export failed in this browser; use the SVG instead.'); } }
      });
    });
    root.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => App.copy(b.getAttribute('data-copy-text') || document.getElementById(b.getAttribute('data-copy')).textContent, b)));
  };

  // ------------------------------------------------------------ analysis runner + rendering
  App.busy = (on, msg) => { const v = document.getElementById('view'); v.setAttribute('aria-busy', on ? 'true' : 'false'); if (on && msg) { const d = document.createElement('p'); d.className = 'loading'; d.id = 'busy-msg'; d.textContent = msg; v.prepend(d); } else { const d = document.getElementById('busy-msg'); if (d) d.remove(); } };
  App.reanalyze = async () => {
    try { await S.analyze(); } catch (e) { console.error(e); }
    App.render();
  };
  App.go = (id) => { App.current = id; App.render(); const v = document.getElementById('view'); v.focus({ preventScroll: true }); window.scrollTo({ top: 0 }); };
  App.hasData = () => !!(S.raw && S.clean);

  App.render = () => {
    const nav = document.getElementById('tabs');
    nav.innerHTML = App.tabs.map((t, i) => `<button role="tab" id="tab-${t.id}" aria-selected="${t.id === App.current}" ${t.id !== 'load' && !t.noData && !App.hasData() ? 'disabled' : ''} data-tab="${t.id}">${i + 1}. ${esc(t.label)}</button>`).join('');
    nav.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => App.go(b.getAttribute('data-tab'))));
    const t = App.tabs.find((x) => x.id === App.current) || App.tabs[0];
    const view = document.getElementById('view');
    view.setAttribute('role', 'tabpanel'); view.setAttribute('aria-labelledby', 'tab-' + t.id);
    view.innerHTML = '';
    t.render(view);
    App.wire(view);
    App.updateEngineButton();
  };

  // ------------------------------------------------------------ engine dialog
  App.updateEngineButton = () => {
    const b = document.getElementById('engine-btn'), cur = Adapter.status.current;
    b.textContent = cur === 'placeholder' ? 'Engine: placeholder (no AI)' : 'Engine: custom endpoint';
    b.classList.toggle('remote', cur !== 'placeholder');
  };
  function engineBody() {
    const st = Adapter.status, ep = st.endpoint;
    const tasks = [
      ['Outlier detection', 'Hampel filter, robust z-score or IQR fences', 'Isolation Forest, autoencoder or a time-series anomaly model that knows the instrument'],
      ['Plain-language summary', 'Sentence templates filled with computed numbers', 'An LLM that reads the same findings and writes the narrative'],
      ['Ask a question', 'Keyword match to a fixed set of analyses', 'An LLM with tool access to the dataset (free-form questions)'],
      ['Image counting', 'Otsu threshold + connected components', 'Cellpose, StarDist or a fine-tuned segmentation network'],
    ];
    return `
      <p>Every “smart” task goes through one adapter (<code>js/ai-adapter.js</code>) with four async functions. The placeholder implements them with classical statistics. A real model implements the same four functions, and nothing else in the app changes.</p>
      <fieldset class="card"><legend>Engine</legend>
        <label><input type="radio" name="eng" value="placeholder" ${st.current === 'placeholder' ? 'checked' : ''}> Placeholder (rules and statistics, runs locally, nothing leaves the browser)</label><br>
        <label><input type="radio" name="eng" value="endpoint" ${st.current === 'endpoint' ? 'checked' : ''}> Custom endpoint (your own model server)</label>
        <div id="ep-fields" class="grid g2" style="margin-top:.6rem">
          <label class="field"><span>Endpoint URL (POST, JSON)</span><input type="url" id="ep-url" placeholder="http://localhost:8787/analyze" value="${esc(ep.url)}"></label>
          <label class="field"><span>API key (optional, kept in memory only)</span><input type="password" id="ep-key" autocomplete="off" value="${esc(ep.apiKey)}"></label>
        </div>
        <div class="row"><button id="ep-test">Test connection</button><span id="ep-test-out" class="small muted"></span></div>
        <p class="small muted">When the custom endpoint is selected, the data the task needs (a compact table, the findings summary, or the image) is sent to that URL. If a call fails, the app falls back to the placeholder and says so. A runnable mock server is in <code>tools/mock-ai-server.js</code>.</p>
      </fieldset>
      <h3>What each task does now, and what a real model would do</h3>
      ${App.table(['Task', 'Placeholder (this demo)', 'Real AI'], tasks, { wrap: [1, 2] })}
      <h3>Contract</h3>
      <pre>POST &lt;url&gt;
{ "task": "outliers" | "explain" | "answer" | "segment_image" | "ping", "version": 1, "payload": { … } }
→ outliers:      { "flags": [ { "rowId": 12, "column": "od600", "score": 6.1, "reason": "…" } ] }
→ explain:       { "paragraphs": [ "…", "…" ] }
→ answer:        { "text": "…", "table": { "columns": [..], "rows": [[..]] } }
→ segment_image: { "objects": [ { "cx": 10, "cy": 20, "area": 310 } ] }</pre>
      <p class="small">Full details and a worked example: <a href="docs/ADDING-REAL-AI.md">docs/ADDING-REAL-AI.md</a>.</p>
      <h3>Recent calls</h3>
      ${st.log.length ? App.table(['time', 'task', 'engine', 'ok', 'detail'], st.log.slice(0, 8).map((l) => [l.time, l.task, l.engine, l.ok ? 'yes' : 'no', l.detail]), { wrap: [4] }) : '<p class="muted small">No calls yet.</p>'}`;
  }
  function openEngine() {
    const dlg = document.getElementById('engine-dialog'); document.getElementById('engine-body').innerHTML = engineBody();
    const body = document.getElementById('engine-body');
    const apply = async () => {
      const id = body.querySelector('input[name=eng]:checked').value;
      Adapter.setEngine(id, { url: body.querySelector('#ep-url').value.trim(), apiKey: body.querySelector('#ep-key').value });
      App.updateEngineButton();
      if (S.raw) { await S.analyze(); App.render(); }
    };
    body.querySelectorAll('input[name=eng]').forEach((r) => r.addEventListener('change', apply));
    body.querySelector('#ep-url').addEventListener('change', apply); body.querySelector('#ep-key').addEventListener('change', apply);
    body.querySelector('#ep-test').addEventListener('click', async () => {
      const out = body.querySelector('#ep-test-out'); out.textContent = 'Testing…';
      Adapter.status.endpoint.url = body.querySelector('#ep-url').value.trim(); Adapter.status.endpoint.apiKey = body.querySelector('#ep-key').value;
      const r = await Adapter.testEndpoint(); out.textContent = (r.ok ? 'Connected: ' : 'Failed: ') + r.detail;
    });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }

  App.start = () => {
    document.getElementById('engine-btn').addEventListener('click', openEngine);
    document.getElementById('engine-close').addEventListener('click', () => document.getElementById('engine-dialog').close());
    App.render();
    // deep link for demos: index.html#sample=growth
    const m = /sample=(growth|water|plate)/.exec(location.hash || '');
    if (m && App.loadSample) App.loadSample(m[1]);
  };
})();
