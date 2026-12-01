/* tab-data.js — 1. Load  and  2. Clean */
(function () {
  'use strict';
  const { S, esc, isNum } = App;

  // ------------------------------------------------------------ loading
  function loadXlsxLib() {
    return new Promise((resolve, reject) => {
      if (window.XLSX) return resolve(window.XLSX);
      const sc = document.createElement('script'); sc.src = 'vendor/xlsx.full.min.js';
      sc.onload = () => resolve(window.XLSX); sc.onerror = () => reject(new Error('Could not load vendor/xlsx.full.min.js (needed for Excel files).'));
      document.head.appendChild(sc);
    });
  }
  async function ingest(table, info) {
    S.load(table, info);
    App.ui.chartCol = S.roles.values.length ? S.roles.values[0] : -1;
    App.ui.loadError = null;
    await S.analyze();
    App.current = 'load'; App.render();
  }
  App.loadSample = async (key) => {
    const sm = window.SAMPLES[key];
    try { await ingest(Parse.parseText(sm.text, sm.filename), { name: sm.filename, filename: sm.filename, sample: key }); } catch (e) { App.ui.loadError = e.message; App.render(); }
  };
  App.loadText = async (text, filename) => {
    try {
      const looksJson = /\.json$/i.test(filename) || /^\s*[\[{]/.test(text);
      await ingest(looksJson ? Parse.parseJSON(text, filename) : Parse.parseText(text, filename), { name: filename, filename });
    } catch (e) { App.ui.loadError = 'Could not read this file: ' + e.message; App.render(); }
  };
  async function loadFile(file) {
    try {
      if (/\.(xlsx|xlsm|xls)$/i.test(file.name)) {
        const X = await loadXlsxLib();
        await ingest(Parse.parseWorkbook(X, await file.arrayBuffer(), file.name), { name: file.name, filename: file.name });
      } else await App.loadText(await file.text(), file.name);
    } catch (e) { App.ui.loadError = 'Could not read this file: ' + e.message; App.render(); }
  }

  const REAL_VS_PLACEHOLDER = `
    <div class="grid g2">
      <div class="card"><h3>${App.chip('real', 'computed')} Working now</h3>
        <ul class="small">
          <li>File import: CSV, TSV, semicolon, Excel, JSON; instrument headers/footers; decimal commas; dates</li>
          <li>Cleaning rules with undo (duplicates, text in numeric cells, −999 codes, impossible values, stuck sensors, drift)</li>
          <li>Statistics with guardrails: Welch, Mann–Whitney, ANOVA, Kruskal–Wallis, Holm, effect sizes, CIs (checked against SciPy)</li>
          <li>Charts, exports, reproducible Python script</li>
        </ul></div>
      <div class="card"><h3>${App.chip('ph', 'placeholder')} Where real AI goes</h3>
        <ul class="small">
          <li>Outlier detection → anomaly model</li>
          <li>Plain-language summary and Q&amp;A → language model</li>
          <li>Image counting → segmentation network (Cellpose / StarDist)</li>
          <li>All four sit behind <code>ai-adapter.js</code>; the engine dialog (top right) shows the interface and lets you point it at your own endpoint</li>
        </ul></div>
    </div>`;

  function previewTable(t, n) {
    const cols = t.columns, rows = t.rows.slice(0, n);
    return `<div class="tbl-wrap"><table><thead><tr>${cols.map((c) => `<th>${esc(c.name)}<br><span class="muted small">${esc(c.type)}${c.unit ? ' · ' + esc(c.unit) : ''}</span></th>`).join('')}</tr></thead><tbody>` +
      rows.map((r) => '<tr>' + r.map((v, j) => `<td class="${cols[j].type === 'numeric' ? 'num' : ''}${typeof v === 'string' && cols[j].type === 'numeric' ? ' flag' : ''}">${esc(Parse.previewValue(t, j, v))}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>';
  }

  function renderLoad(el) {
    const hasData = App.hasData();
    el.innerHTML = `
      <h2>1. Load data</h2>
      <p>Start with a sample, or drop in your own file. Samples contain deliberate problems (duplicates, sensor errors, one failed well) so you can see the cleaning and flags work.</p>
      ${App.ui.loadError ? App.note('high', esc(App.ui.loadError)) : ''}
      <div class="grid g3">
        ${['growth', 'water', 'plate'].map((k) => `<div class="card"><h3>${esc(window.SAMPLES[k].label)}</h3><p class="small muted">${esc(window.SAMPLES[k].filename)}</p><button class="primary" data-sample="${k}">Load sample</button></div>`).join('')}
        <div class="card"><h3>Microscopy image (synthetic)</h3><p class="small muted">Cell counting demo</p><button class="primary" id="go-images">Open image tab</button></div>
      </div>
      <div class="card">
        <div class="drop" id="drop"><p><strong>Drop a file here</strong> (.csv, .tsv, .txt, .xlsx, .json) or</p>
          <label class="btn" for="file-in">Choose file</label><input type="file" id="file-in" class="sr-only" accept=".csv,.tsv,.txt,.xlsx,.xlsm,.xls,.json,text/csv">
          <p class="small muted" style="margin-top:.6rem">The file is read in your browser and is not uploaded anywhere.</p></div>
        <details><summary>…or paste text</summary><textarea id="paste" rows="5" placeholder="time,value&#10;0,1.2&#10;1,1.5"></textarea><div class="row"><button id="paste-go">Analyze pasted text</button></div></details>
      </div>
      ${hasData ? loadedSummary() : REAL_VS_PLACEHOLDER}`;
    el.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => App.loadSample(b.getAttribute('data-sample'))));
    el.querySelector('#go-images').addEventListener('click', () => App.go('images'));
    const fi = el.querySelector('#file-in'); fi.addEventListener('change', () => { if (fi.files[0]) loadFile(fi.files[0]); });
    const drop = el.querySelector('#drop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
    drop.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });
    el.querySelector('#paste-go').addEventListener('click', () => { const v = el.querySelector('#paste').value; if (v.trim()) App.loadText(v, 'pasted_data.csv'); });
    if (hasData) wireRoles(el);
  }

  function loadedSummary() {
    const raw = S.raw, f = S.file, r = S.roles;
    const colsOpts = raw.columns.map((c, j) => j);
    return `
      <h3>${esc(f.name)}</h3>
      <div class="stat-grid" style="margin-bottom:1rem">
        <div class="stat"><b>${f.rawRows}</b><span>rows in file</span></div><div class="stat"><b>${f.rawCols}</b><span>columns</span></div>
        <div class="stat"><b>${raw.columns.filter((c) => c.type === 'numeric').length}</b><span>numeric columns</span></div>
        <div class="stat"><b>${esc(f.delimiter === '\t' ? 'tab' : f.delimiter || '–')}</b><span>delimiter${f.decimalComma ? ' · decimal comma' : ''}</span></div>
      </div>
      ${f.preambleLines ? App.note('low', `${f.preambleLines} instrument header line(s) before the table were skipped: <span class="muted">${esc((raw.meta.preamble || []).slice(0, 3).join(' | '))}${(raw.meta.preamble || []).length > 3 ? ' …' : ''}</span>`) : ''}
      <div class="card"><h3>Column roles ${App.chip('ph', 'guessed by rules')}</h3>
        <p class="small muted">The app guessed which columns are time, series (e.g. wells) and group (e.g. treatment). Correct them if needed; cleaning and analyses are re-run.</p>
        <div class="row">
          ${App.select('role-time', App.colOptions(colsOpts, true), r.time, 'Time')}
          ${App.select('role-series', App.colOptions(colsOpts, true), r.series, 'Series / sample')}
          ${App.select('role-group', App.colOptions(colsOpts, true), r.group, 'Group')}
        </div>
        <div class="row"><span class="small muted">Value columns:</span>${raw.columns.map((c, j) => (c.type === 'numeric' && j !== r.time ? `<label><input type="checkbox" data-val="${j}" ${r.values.includes(j) ? 'checked' : ''}> ${esc(c.name)}</label>` : '')).join('')}</div>
      </div>
      <h3>Preview (first 12 rows, as read from the file)</h3>
      ${previewTable(raw, 12)}
      <p class="small muted">Highlighted cells are text where a number was expected (handled on the next step).</p>
      <div class="row"><button class="primary" id="to-clean">Next: clean the data →</button></div>`;
  }
  function wireRoles(el) {
    const apply = () => {
      const g = (id) => Number(el.querySelector(id).value);
      const vals = [...el.querySelectorAll('[data-val]')].filter((c) => c.checked).map((c) => Number(c.getAttribute('data-val')));
      S.setRoles({ time: g('#role-time'), series: g('#role-series'), group: g('#role-group'), values: vals });
      App.ui.chartCol = S.roles.values[0] != null ? S.roles.values[0] : -1;
      App.reanalyze();
    };
    ['#role-time', '#role-series', '#role-group'].forEach((id) => el.querySelector(id).addEventListener('change', apply));
    el.querySelectorAll('[data-val]').forEach((c) => c.addEventListener('change', apply));
    el.querySelector('#to-clean').addEventListener('click', () => App.go('clean'));
  }

  // ------------------------------------------------------------ clean
  function cellList(st) {
    const eff = st.effect; if (!eff || !eff.count) return '';
    const raw = S.raw, rows = [];
    eff.removed.slice(0, 6).forEach((id) => rows.push([`row ${id + 1}`, 'removed', raw.rows[raw.rowIds.indexOf(id)].map((v, j) => Parse.previewValue(raw, j, v)).join(', ').slice(0, 70), '']));
    eff.cells.slice(0, Math.max(0, 8 - rows.length)).forEach((c) => { const ri = raw.rowIds.indexOf(c.rowId); rows.push([`row ${c.rowId + 1}`, raw.columns[c.col].name, ri >= 0 ? Parse.previewValue(raw, c.col, raw.rows[ri][c.col]) : '', st.kind === 'interpolate' || st.kind === 'drift' ? 'adjusted' : 'set to missing']); });
    const more = eff.count - rows.length;
    return `<details><summary>Show what changes</summary>${App.table(['where', 'column / action', 'value before', 'result'], rows, { wrap: [2] })}${more > 0 ? `<p class="small muted">… and ${more} more</p>` : ''}</details>`;
  }
  function renderClean(el) {
    const t = S.clean, raw = S.raw, r = S.roles;
    const mBefore = C().missingCounts(raw, r).reduce((s, m) => s + m.missing, 0), mAfter = C().missingCounts(t, r).reduce((s, m) => s + m.missing, 0);
    el.innerHTML = `
      <h2>2. Clean ${App.chip('real', 'computed rules')}</h2>
      <p>Each problem found becomes a step you can switch on or off. The cleaned table is always rebuilt from the original file, so nothing is lost and every change is logged. Rules are deliberately conservative: nothing is guessed except where you turn on interpolation.</p>
      <div class="stat-grid" style="margin-bottom:1rem">
        <div class="stat"><b>${raw.rows.length} → ${t.rows.length}</b><span>rows (original → cleaned)</span></div>
        <div class="stat"><b>${mBefore} → ${mAfter}</b><span>missing / non-numeric cells</span></div>
        <div class="stat"><b>${S.steps.filter((s) => s.enabled).length}/${S.steps.length}</b><span>steps applied</span></div>
      </div>
      <div class="card" id="steps">${S.steps.map((st) => {
        const n = st.effect ? st.effect.count : 0, unit = st.effect && st.effect.removed.length ? 'row' : 'cell';
        return `<div class="step"><input type="checkbox" id="st-${st.id}" data-step="${st.id}" ${st.enabled ? 'checked' : ''} aria-describedby="d-${st.id}">
          <div><label for="st-${st.id}" class="title">${esc(st.title)}</label><div class="detail" id="d-${st.id}">${esc(st.detail)}</div>${cellList(st)}</div>
          <span class="count ${n ? '' : 'zero'}" title="${st.enabled ? 'applied' : 'would change if switched on'}">${n ? n + ' ' + unit + (n === 1 ? '' : 's') : 'nothing found'}${!st.enabled && n ? ' (off)' : ''}</span></div>`;
      }).join('')}</div>
      ${S.driftSkipped ? App.note('low', esc(S.driftSkipped)) : ''}
      ${S.noise.length ? `<div class="card"><h3>Signal quality ${App.chip('real', 'computed')}</h3><p class="small muted">Point-to-point noise compared with the overall spread. Low ratios mean the column barely changes beyond noise (information only).</p>${App.table(['column', 'noise (robust SD)', 'overall SD', 'spread ÷ noise'], S.noise.map((n) => [raw.columns[n.col].name, App.fmt(n.noise, 3), App.fmt(n.sd, 3), isFinite(n.snr) ? App.fmt(n.snr, 3) : '∞']), { num: [1, 2, 3] })}</div>` : ''}
      <div class="card"><h3>Change log</h3>${S.cleanLog.length ? '<ul class="small">' + S.cleanLog.map((l) => `<li>${esc(l.time)} – ${esc(l.text)}</li>`).join('') + '</ul>' : '<p class="small muted">No changes yet. Automatic steps marked on were applied when the file loaded.</p>'}</div>
      <div class="row"><button id="back">← Back</button><button class="primary" id="next">Next: explore →</button></div>`;
    el.querySelectorAll('[data-step]').forEach((c) => c.addEventListener('change', async () => { S.toggleStep(c.getAttribute('data-step'), c.checked); App.ui.keepScroll = window.scrollY; await S.analyze(); App.render(); window.scrollTo({ top: App.ui.keepScroll }); }));
    el.querySelector('#back').addEventListener('click', () => App.go('load')); el.querySelector('#next').addEventListener('click', () => App.go('explore'));
  }
  const C = () => Clean;

  App.addTab({ id: 'load', label: 'Load', render: renderLoad });
  App.addTab({ id: 'clean', label: 'Clean', render: renderClean });
})();
