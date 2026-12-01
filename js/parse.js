/* parse.js — turns an uploaded file into a typed table.
 * Handles CSV / TSV / semicolon files, instrument exports with a metadata preamble and footer,
 * decimal commas, JSON, and (via the vendored SheetJS) Excel. Auto-detects column types, units and likely roles. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Parse = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '-', '--', '#n/a', 'nd', 'n.a.', 'missing']);
  const isMissingToken = (s) => MISSING.has(String(s).trim().toLowerCase());

  const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;
  const NUM_COMMA_RE = /^[+-]?(\d+,\d+|,\d+)$/;

  // ---------- delimiter + raw parsing ----------
  function countFields(line, d) {
    let n = 1, q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') q = !q;
      else if (c === d && !q) n++;
    }
    return n;
  }
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length).slice(0, 80);
    let best = ',', bestScore = -1;
    for (const d of [',', ';', '\t', '|']) {
      const counts = lines.map((l) => countFields(l, d));
      const freq = new Map();
      counts.forEach((c) => freq.set(c, (freq.get(c) || 0) + 1));
      let modeC = 0, modeF = 0;
      freq.forEach((f, c) => { if (f > modeF || (f === modeF && c > modeC)) { modeF = f; modeC = c; } });
      if (modeC < 2) continue;
      const score = modeF / lines.length + 0.001 * modeC;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    return best;
  }
  function parseDelimited(text, d) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += c;
      } else if (c === '"' && cell === '') q = true;
      else if (c === d) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
  }

  // ---------- value parsing ----------
  function parseNumber(v, decimalComma) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null) return null;
    let s = String(v).trim();
    if (decimalComma && NUM_COMMA_RE.test(s)) s = s.replace(',', '.');
    return NUM_RE.test(s) ? parseFloat(s) : null;
  }
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?(Z|[+-]\d{2}:?\d{2})?$/;
  const US_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?(?: ?([AaPp][Mm]))?)?$/;
  function parseDate(v) {
    if (v == null || typeof v === 'number') return null;
    const s = String(v).trim();
    let m = ISO_RE.exec(s);
    if (m) {
      if (m[7] && m[7] !== 'Z') return Date.parse(s.replace(' ', 'T'));
      return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    }
    m = US_RE.exec(s);
    if (m) { // M/D/YYYY (ambiguous with D/M/YYYY; the schema table lets users see the parsed result)
      let h = +(m[4] || 0);
      if (m[7]) { const pm = m[7].toLowerCase() === 'pm'; if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
      return Date.UTC(+m[3], +m[1] - 1, +m[2], h, +(m[5] || 0), +(m[6] || 0));
    }
    return null;
  }

  // ---------- locate the table inside an instrument export ----------
  function locateTable(rows) {
    const widthFreq = new Map();
    rows.forEach((r) => { if (r.length >= 2) widthFreq.set(r.length, (widthFreq.get(r.length) || 0) + 1); });
    if (!widthFreq.size) return { header: 0, width: rows[0] ? rows[0].length : 0, preamble: 0, footer: 0, W: rows[0] ? rows[0].length : 0 };
    let W = 0, wf = 0;
    widthFreq.forEach((f, w) => { if (f > wf || (f === wf && w > W)) { wf = f; W = w; } });
    const nonEmpty = (r) => r.filter((c) => String(c).trim() !== '');
    const numLike = (c) => { const s = String(c).trim(); return parseNumber(s, true) !== null || parseDate(s) !== null; };
    const dataLike = (r) => {
      if (!r || r.length !== W) return false;
      const ne = nonEmpty(r);
      if (ne.length < 2) return false;
      return ne.filter(numLike).length / ne.length >= 0.5;
    };
    let dataStart = -1;
    for (let i = 0; i < rows.length; i++) {
      const need = Math.min(3, rows.length - i);
      let ok = true;
      for (let k = 0; k < need; k++) if (!dataLike(rows[i + k])) { ok = false; break; }
      if (ok) { dataStart = i; break; }
    }
    let header;
    if (dataStart > 0) header = dataStart - 1;
    else if (dataStart === 0) header = -1; // no header row: numeric table
    else { // all-text table: first full-width mostly non-empty row
      header = rows.findIndex((r) => r.length === W && nonEmpty(r).length >= 0.6 * W);
      if (header < 0) header = 0;
    }
    const first = header + 1;
    let last = rows.length;
    // footer: trailing rows with the wrong width, or (for wider tables) at most one filled cell, e.g. "End of export;;;;"
    while (last > first && (rows[last - 1].length !== W || (W >= 3 && nonEmpty(rows[last - 1]).length < 2))) last--;
    return { header, W, preamble: Math.max(0, header), first, last, footer: rows.length - last };
  }

  // ---------- units + plausibility ----------
  const UNIT_ALIASES = { '°c': 'C', 'degc': 'C', 'deg c': 'C', 'c': 'C', '°f': 'F', 'k': 'K', 'au': 'AU', 'a.u.': 'AU', 'mg/l': 'mg/L', 'ug/l': 'ug/L', 'µg/l': 'ug/L', 'ntu': 'NTU', 'um': 'uM', 'µm': 'uM', 'mm': 'mM', 'min': 'min', 'minutes': 'min', 'h': 'h', 'hr': 'h', 'hrs': 'h', 'hours': 'h', 's': 's', 'sec': 's', '%': '%', 'ppm': 'ppm', 'ppb': 'ppb', 'v': 'V', 'mv': 'mV', 'nm': 'nm', 'pa': 'Pa', 'kpa': 'kPa', 'od': 'OD', 'ph': 'pH' };
  function normUnit(u) {
    const k = String(u).trim().toLowerCase();
    return UNIT_ALIASES[k] || null;
  }
  function inferUnit(name) {
    let m = /[([{]\s*([^)\]}]+?)\s*[)\]}]\s*$/.exec(name);
    if (m) { const u = normUnit(m[1]); if (u) return u; }
    m = /_([A-Za-z°%µ/]+)$/.exec(name);
    if (m) { const u = normUnit(m[1]); if (u && u !== 'C' ? true : u === 'C') return u; }
    return null;
  }
  // Returns {min,max,why} or null. Deliberately conservative: only flags values that are physically impossible.
  function plausibleRange(name, unit) {
    const n = name.toLowerCase();
    if (/(^|[^a-z])ph($|[^a-z])/.test(n) || unit === 'pH') return { min: 0, max: 14, why: 'pH is defined on a 0–14 scale' };
    if (unit === '%' || /percent|pct|humidity/.test(n)) return { min: 0, max: 100, why: 'a percentage lies between 0 and 100' };
    if (unit === 'C') return { min: -273.15, max: Infinity, why: 'temperature cannot be below absolute zero' };
    if (unit === 'K') return { min: 0, max: Infinity, why: 'kelvin cannot be negative' };
    if (/od\d*|absorb/.test(n) || unit === 'AU' || unit === 'OD') return { min: -0.1, max: Infinity, why: 'optical density cannot be meaningfully negative (small blank-subtraction noise allowed down to −0.1)' };
    if (/turbid|ntu/.test(n) || ['NTU', 'mg/L', 'ug/L', 'ppm', 'ppb', 'uM', 'mM', 'nm', 'Pa', 'kPa'].includes(unit) || /conc|count/.test(n)) return { min: 0, max: Infinity, why: 'this quantity cannot be negative' };
    return null;
  }

  // ---------- schema inference ----------
  function inferColumns(names, rowsStr, decimalComma) {
    const cols = [];
    const n = rowsStr.length;
    names.forEach((name, j) => {
      const vals = rowsStr.map((r) => (j < r.length ? r[j] : ''));
      const nm = vals.filter((v) => !isMissingToken(v));
      let numCnt = 0, dateCnt = 0;
      for (const v of nm) { if (parseNumber(v, decimalComma) !== null) numCnt++; else if (parseDate(v) !== null) dateCnt++; }
      let type;
      if (!nm.length) type = 'empty';
      else if (numCnt / nm.length >= 0.8) type = 'numeric';
      else if (dateCnt / nm.length >= 0.9) type = 'datetime';
      else {
        const u = new Set(nm.map((v) => String(v).trim())).size;
        type = u <= Math.max(12, 0.2 * n) ? 'category' : u === nm.length ? 'id' : 'text';
      }
      cols.push({ name, type, unit: inferUnit(name) });
    });
    return cols;
  }
  function toTypedRows(cols, rowsStr, decimalComma) {
    return rowsStr.map((r) => cols.map((c, j) => {
      const v = j < r.length ? r[j] : '';
      if (isMissingToken(v)) return null;
      if (c.type === 'numeric') { const x = parseNumber(v, decimalComma); return x === null ? String(v).trim() : x; }
      if (c.type === 'datetime') { const x = parseDate(v); return x === null ? String(v).trim() : x; }
      return String(v).trim();
    }));
  }
  const fmtDateISO = (ms) => new Date(ms).toISOString().replace('T', ' ').replace(/\.000Z$/, '').replace(/Z$/, '');
  const looksTimeName = (n) => /(^|[^a-z])(time|t|hour|hours|hr|h|min|minutes|sec|seconds|day|days)($|[^a-z])|timestamp|date/i.test(n);

  // Suggest which column plays which role. Users can change these in the UI.
  function guessRoles(table) {
    const cols = table.columns, roles = { time: -1, series: -1, group: -1, values: [] };
    roles.time = cols.findIndex((c) => c.type === 'datetime');
    if (roles.time < 0) roles.time = cols.findIndex((c, j) => c.type === 'numeric' && looksTimeName(c.name) && isMonotoneWithinSeries(table, j));
    const cats = cols.map((c, j) => ({ c, j, u: new Set(table.rows.map((r) => r[j]).filter((v) => v != null)).size }))
      .filter((o) => (o.c.type === 'category' || o.c.type === 'id' || o.c.type === 'text') && o.u >= 2);
    const groupCand = cats.filter((o) => o.u <= 8).sort((a, b) => a.u - b.u);
    const seriesCand = cats.filter((o) => o.u >= 2 && table.rows.length / o.u >= 3).sort((a, b) => b.u - a.u);
    if (seriesCand.length) roles.series = seriesCand[0].j;
    const g = groupCand.find((o) => o.j !== roles.series);
    if (g) roles.group = g.j;
    // a group column that is identical to the series column adds nothing; a series column with only one group level is just the group
    if (roles.series >= 0 && roles.group >= 0 && roles.series === roles.group) roles.group = -1;
    if (roles.series >= 0 && roles.group < 0) {
      const u = cats.find((o) => o.j === roles.series).u;
      if (u <= 8) { roles.group = roles.series; roles.series = -1; }
    }
    roles.values = cols.map((c, j) => j).filter((j) => cols[j].type === 'numeric' && j !== roles.time);
    return roles;
  }
  function isMonotoneWithinSeries(table, j) {
    const xs = table.rows.map((r) => r[j]).filter((v) => typeof v === 'number');
    if (xs.length < 3) return false;
    let inc = 0;
    for (let i = 1; i < xs.length; i++) if (xs[i] >= xs[i - 1]) inc++;
    return inc / (xs.length - 1) > 0.7 || new Set(xs).size < xs.length; // repeats across series are fine
  }

  // ---------- public: text / rows → table ----------
  function tableFromRows(rows, name, extraMeta) {
    const loc = locateTable(rows);
    const W = loc.W;
    let names;
    if (loc.header >= 0) names = rows[loc.header].slice(0, W).map((s, j) => String(s).trim() || `col_${j + 1}`);
    else names = Array.from({ length: W }, (_, j) => `col_${j + 1}`);
    const seen = new Map();
    names = names.map((nm) => { const k = seen.get(nm) || 0; seen.set(nm, k + 1); return k ? `${nm}_${k + 1}` : nm; });
    const body = rows.slice(loc.first == null ? loc.header + 1 : loc.first, loc.last == null ? rows.length : loc.last)
      .map((r) => r.slice(0, W).map((c) => (typeof c === 'number' ? c : String(c))));
    const decNote = extraMeta && extraMeta.delimiter && extraMeta.delimiter !== ',';
    let commaCnt = 0, dotCnt = 0;
    body.forEach((r) => r.forEach((c) => { const s = String(c).trim(); if (NUM_COMMA_RE.test(s)) commaCnt++; else if (/^[+-]?\d*\.\d+$/.test(s)) dotCnt++; }));
    const decimalComma = !!(decNote && commaCnt > 0 && commaCnt > 4 * dotCnt);
    const columns = inferColumns(names, body, decimalComma);
    const typed = toTypedRows(columns, body, decimalComma);
    const table = {
      name: name || 'table',
      columns,
      rows: typed,
      rowIds: typed.map((_, i) => i),
      meta: Object.assign({ decimalComma, preambleLines: loc.preamble, footerLines: loc.footer, preamble: rows.slice(0, loc.preamble).map((r) => r.filter((c) => String(c).trim() !== '').join(' · ')) }, extraMeta || {}),
    };
    return table;
  }
  function parseText(text, filename) {
    const delimiter = detectDelimiter(text);
    const rows = parseDelimited(text, delimiter);
    if (!rows.length) throw new Error('The file contains no data rows.');
    return tableFromRows(rows, filename, { delimiter, format: delimiter === '\t' ? 'TSV' : 'delimited text', filename });
  }
  function parseJSON(text, filename) {
    const j = JSON.parse(text);
    let rows;
    if (Array.isArray(j) && j.length && typeof j[0] === 'object' && !Array.isArray(j[0])) {
      const keys = []; j.forEach((o) => Object.keys(o).forEach((k) => { if (!keys.includes(k)) keys.push(k); }));
      rows = [keys].concat(j.map((o) => keys.map((k) => (o[k] == null ? '' : o[k]))));
    } else if (j && Array.isArray(j.columns) && Array.isArray(j.rows)) rows = [j.columns].concat(j.rows);
    else if (Array.isArray(j) && Array.isArray(j[0])) rows = j;
    else throw new Error('Unrecognised JSON layout. Use an array of objects, or {"columns": [...], "rows": [[...]]}.');
    return tableFromRows(rows.map((r) => r.map((c) => (c == null ? '' : c))), filename, { format: 'JSON', filename, delimiter: ',' });
  }
  function parseWorkbook(XLSX, arrayBuffer, filename) {
    const wb = XLSX.read(arrayBuffer, { type: 'array', cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: false });
    const rows = aoa.map((r) => r.map((c) => (c instanceof Date ? fmtDateISO(c.getTime()) : c)));
    const width = Math.max(...rows.map((r) => r.length));
    const padded = rows.map((r) => { const q = r.slice(); while (q.length < width) q.push(''); return q; });
    return tableFromRows(padded, filename, { format: 'Excel (' + wb.SheetNames[0] + ')', filename, delimiter: ',', sheets: wb.SheetNames });
  }

  function previewValue(table, j, v) {
    if (v == null) return '';
    const c = table.columns[j];
    if (c.type === 'datetime' && typeof v === 'number') return fmtDateISO(v);
    return String(v);
  }

  return { MISSING, isMissingToken, detectDelimiter, parseDelimited, parseNumber, parseDate, locateTable, inferUnit, normUnit, plausibleRange, tableFromRows, parseText, parseJSON, parseWorkbook, guessRoles, previewValue, fmtDateISO, looksTimeName };
});
