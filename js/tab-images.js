/* tab-images.js — 6. Images (cell counting). Placeholder: Otsu + connected components; the engine adapter can swap in a real segmenter. */
(function () {
  'use strict';
  const { S, esc, isNum } = App;
  const im = { img: null, result: null, truth: null, label: '', opts: { threshold: 'otsu', manual: 128, invert: 'auto', minArea: 12 }, error: null, running: false, fellBack: null, showMask: false };
  App.im = im;

  function toImageData(source, maxDim) {
    const scale = Math.min(1, maxDim / Math.max(source.naturalWidth || source.width, source.naturalHeight || source.height));
    const w = Math.max(1, Math.round((source.naturalWidth || source.width) * scale)), h = Math.max(1, Math.round((source.naturalHeight || source.height) * scale));
    const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(source, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h); return { width: w, height: h, data: d.data };
  }
  async function analyse() {
    if (!im.img) return;
    im.running = true; im.error = null; App.render();
    try {
      const out = await Adapter.run('segmentImage', im.img, { threshold: im.opts.threshold === 'otsu' ? 'otsu' : im.opts.manual, invert: im.opts.invert === 'auto' ? 'auto' : im.opts.invert === 'yes', minArea: im.opts.minArea });
      im.result = out.result; im.fellBack = out.fellBack ? out.error : null;
    } catch (e) { im.error = 'Image analysis failed: ' + e.message; im.result = null; }
    im.running = false; App.render();
  }
  function loadSampleImage() { const g = Images.generateSample(640, 480, 5); im.img = { width: g.width, height: g.height, data: g.data }; im.truth = g.truth; im.label = 'Synthetic microscopy-like image (generated in your browser)'; analyse(); }
  function loadImageFile(file) {
    const img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => { im.img = toImageData(img, 1200); im.truth = null; im.label = file.name; URL.revokeObjectURL(url); analyse(); };
    img.onerror = () => { im.error = 'This file could not be read as an image (use PNG, JPEG or WebP).'; URL.revokeObjectURL(url); App.render(); };
    img.src = url;
  }

  function drawResult(canvas) {
    const { img, result } = im; canvas.width = img.width; canvas.height = img.height;
    const g = canvas.getContext('2d'); const id = g.createImageData(img.width, img.height); id.data.set(img.data); g.putImageData(id, 0, 0);
    if (im.showMask && result.mask) { const m = g.getImageData(0, 0, img.width, img.height); for (let i = 0; i < result.mask.length; i++) if (result.mask[i]) { m.data[i * 4] = 255; m.data[i * 4 + 1] = 204; m.data[i * 4 + 2] = 0; } g.putImageData(m, 0, 0); }
    g.lineWidth = 1.6; g.font = '11px sans-serif';
    result.objects.forEach((o) => {
      const r = Math.max(4, Math.sqrt(o.area / Math.PI) + 3), bad = !!o.flag;
      g.strokeStyle = bad ? '#ff3b5c' : '#3ddc84'; g.beginPath(); g.arc(o.cx, o.cy, r, 0, Math.PI * 2); g.stroke();
      if (bad) { g.fillStyle = '#ff3b5c'; g.fillText(o.flag === 'clump' ? '×' + o.estimate : '?', o.cx + r + 2, o.cy - r); }
    });
  }

  function render(el) {
    const res = im.result, o = im.opts;
    let html = `<h2>6. Image analysis (cell counting) ${App.chip()}</h2>
      <p>Upload a fluorescence or brightfield image, or use the synthetic sample. The placeholder thresholds the image (Otsu) and counts connected blobs. Touching cells and debris are <em>flagged</em>, not silently fixed. A segmentation network (Cellpose, StarDist) would replace this step through the same adapter.</p>
      ${im.error ? App.note('high', esc(im.error)) : ''}
      <div class="card"><div class="row"><button class="primary" id="im-sample">Use synthetic sample</button>
        <label class="btn" for="im-file">Upload image</label><input type="file" id="im-file" class="sr-only" accept="image/png,image/jpeg,image/webp">
        <span class="small muted">Images stay in your browser unless the custom endpoint engine is selected.</span></div>
        <div class="row">
          ${App.select('im-thr', [{ value: 'otsu', label: 'Automatic (Otsu)' }, { value: 'manual', label: 'Manual' }], o.threshold, 'Threshold')}
          ${o.threshold === 'manual' ? `<label class="field"><span>Level (0–255)</span><input type="number" id="im-manual" min="0" max="255" style="width:6rem" value="${o.manual}"></label>` : ''}
          ${App.select('im-inv', [{ value: 'auto', label: 'Automatic' }, { value: 'no', label: 'Objects are bright' }, { value: 'yes', label: 'Objects are dark' }], o.invert, 'Objects')}
          <label class="field"><span>Ignore blobs smaller than (px)</span><input type="number" id="im-min" min="1" style="width:6rem" value="${o.minArea}"></label>
        </div></div>`;
    if (im.running) html += '<p class="loading">Analysing…</p>';
    if (res && im.img) {
      const s = res.stats;
      html += `<p class="small muted">${esc(im.label)} · ${im.img.width}×${im.img.height}px${res.remote ? '' : ` · threshold ${App.fmt(res.threshold, 3)}${res.invert ? ' (inverted)' : ''}`}</p>
        ${im.fellBack ? App.note('mid', 'Custom endpoint failed (' + esc(im.fellBack) + '); the placeholder segmenter was used.') : ''}
        <div class="stat-grid" style="margin-bottom:1rem">
          <div class="stat"><b>${s.count}</b><span>objects found</span></div>
          <div class="stat"><b>${s.estimatedCount}</b><span>estimated cells (clumps split by area)</span></div>
          <div class="stat"><b>${App.fmt(s.medianArea, 3)}</b><span>median area (px)</span></div>
          <div class="stat"><b>${res.flags.length}</b><span>objects flagged</span></div>
          ${im.truth != null ? `<div class="stat"><b>${im.truth}</b><span>true cells in this synthetic image</span></div>` : ''}
        </div>
        <div class="row"><label><input type="checkbox" id="im-mask" ${im.showMask ? 'checked' : ''}> show detected mask</label><span class="small muted">green = counted object · red = flagged (×N = probable clump of N cells, ? = possible debris)</span></div>
        <canvas class="img" id="im-canvas" role="img" aria-label="Analysed image with detected objects outlined"></canvas>`;
      const areas = res.objects.map((q) => q.area);
      html += `<div class="grid g2" style="margin-top:1rem"><div>${App.chartCard('areas', Charts.histogram({ title: 'Object area distribution (px)', values: areas, xLabel: 'area (px)' }))}</div><div>`;
      html += res.flags.length ? '<h3>Flagged objects</h3>' + App.table(['#', 'x, y', 'area', 'why'], res.flags.slice(0, 12).map((q) => [q.index, `${Math.round(q.cx)}, ${Math.round(q.cy)}`, q.area, q.reason]), { num: [0, 2], wrap: [3] }) : App.note('low', 'No clumps or debris flagged.');
      html += '</div></div>';
      if (im.truth != null) html += App.note('low', `On this synthetic image the true count is ${im.truth}. The placeholder found ${s.count} blobs and estimates ${s.estimatedCount} cells. Splitting clumps by area is a crude rule that works on this clean image; real images with uneven staining and heavily touching cells are where a trained segmenter helps.`);
      html += '<div class="row"><button id="im-csv">Download object table (CSV)</button></div>';
    } else if (!im.running && !im.error) html += App.note('low', 'No image loaded yet.');
    el.innerHTML = html;
    el.querySelector('#im-sample').addEventListener('click', loadSampleImage);
    const f = el.querySelector('#im-file'); f.addEventListener('change', () => { if (f.files[0]) loadImageFile(f.files[0]); });
    const redo = () => { if (im.img) analyse(); };
    el.querySelector('#im-thr').addEventListener('change', (e) => { o.threshold = e.target.value; if (o.threshold === 'manual' && res && isNum(res.threshold)) o.manual = Math.round(res.threshold); if (im.img) redo(); else App.render(); });
    const man = el.querySelector('#im-manual'); if (man) man.addEventListener('change', (e) => { o.manual = Number(e.target.value); redo(); });
    el.querySelector('#im-inv').addEventListener('change', (e) => { o.invert = e.target.value; redo(); });
    el.querySelector('#im-min').addEventListener('change', (e) => { o.minArea = Math.max(1, Number(e.target.value) || 12); redo(); });
    if (res && im.img) {
      drawResult(el.querySelector('#im-canvas'));
      el.querySelector('#im-mask').addEventListener('change', (e) => { im.showMask = e.target.checked; drawResult(el.querySelector('#im-canvas')); });
      el.querySelector('#im-csv').addEventListener('click', () => App.download((im.label.replace(/\W+/g, '_') || 'image') + '_objects.csv', 'index,x,y,area_px,flag,estimated_cells\n' + res.objects.map((q) => [q.index, q.cx.toFixed(1), q.cy.toFixed(1), q.area, q.flag || '', q.estimate].join(',')).join('\n') + '\n', 'text/csv'));
    }
  }
  App.addTab({ id: 'images', label: 'Images', render, noData: true });
})();
