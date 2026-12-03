/* Hydro Gap Fill — page code. All the calculations are in fill.js. */
(function () {
  'use strict';
  const ok = GF.ok;
  const C = ['#257de0', '#f47230', '#00b894', '#6a4ce2', '#ee7fac', '#008a17', '#f2a600', '#ec4647'];
  const OBS = '#257de0', FILLC = '#f47230', BAD = '#d92d20', GREY = '#9aa0a6';
  const MONTH = GF.MON;
  const LAB_URL = 'https://hpmadival.github.io/Streamflow-Lab/';
  const HANDOFF_IN = 'hpm.handoff.toGapFill', HANDOFF_OUT = 'hpm.handoff.toStreamflowLab';

  const STEPS = [
    { id: 'load', title: 'Load your data' },
    { id: 'check', title: 'Check data quality' },
    { id: 'gaps', title: 'Find the gaps' },
    { id: 'nb', title: 'Neighbour stations' },
    { id: 'methods', title: 'Choose fill methods' },
    { id: 'test', title: 'Test the methods' },
    { id: 'fill', title: 'Fill the gaps' },
    { id: 'download', title: 'Download results' }
  ];

  const DEF = {
    flow: { unit: 'm³/s', lo: 0, hi: { day: '', month: '' }, z: 6, flat: { day: 7, month: 3 }, spike: 10, iso: 0, zeroShare: 15, rMin: 0.6, maxGap: { day: 60, month: 6 }, maxLag: 5 },
    rain: { unit: 'mm', lo: 0, hi: { day: 600, month: 4000 }, z: 5, flat: { day: 3, month: 3 }, spike: 0, iso: 50, rMin: 0.4, maxGap: { day: 60, month: 6 }, maxLag: 0 },
    other: { unit: '', lo: '', hi: { day: '', month: '' }, z: 5, flat: { day: 5, month: 3 }, spike: 0, iso: 0, rMin: 0.6, maxGap: { day: 60, month: 6 }, maxLag: 0 }
  };

  /* ---------- app state ---------- */
  const S = {
    step: 'load', visited: new Set(['load']),
    type: 'flow', tstep: 'auto', dateOrder: 'dmy', codes: '-999, -9999, -99.9', unit: 'm³/s',
    files: [], map: null, mapStep: null, exclude: new Set(), coords: new Map(), source: '',
    D: null, F: null, dec: new Map(), clean: null,
    qc: { lo: 0, hi: '', z: 6, flat: 7, spike: 10, iso: 0, zeroShare: 15, removeAll: false },
    target: 0,
    nbOpt: { rMin: 0.6, maxLag: 5, maxDonors: 5, useLag: true },
    methods: new Set(GF.METHODS.map(m => m.id)),
    testOpt: { nPer: 40, seed: 7, metric: 'nse', minCover: 60 },
    fillOpt: { mode: 'best', maxGap: 60, extend: false },
    per: {}, figs: {}, review: { st: 'all', why: 'all', page: 0 }, view: { gap: '' }, testView: { cls: 0, gap: 0 }
  };

  /* ---------- small helpers ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function fmt(v, d) {
    if (!ok(v)) return '–';
    if (d !== undefined) return v.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
    const a = Math.abs(v);
    if (a >= 1000) return v.toLocaleString('en-IN', { maximumFractionDigits: 0 });
    if (a >= 100) return v.toLocaleString('en-IN', { maximumFractionDigits: 1 });
    if (a >= 1) return v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
    if (a === 0) return '0';
    return Number(v.toPrecision(3)).toString();
  }
  const round = (v, sig = 5) => ok(v) ? Number(v.toPrecision(sig)) : '';
  const pct = (a, b) => b ? 100 * a / b : 0;
  const daily = () => S.D && S.D.step === 'day';
  const stepWord = (n = 2) => daily() ? (n === 1 ? 'day' : 'days') : (n === 1 ? 'month' : 'months');
  const typeWord = () => ({ flow: 'streamflow', rain: 'rainfall', other: 'values' })[S.type];
  const valueTitle = () => (S.type === 'flow' ? 'Flow' : S.type === 'rain' ? 'Rainfall' : 'Value') + (S.unit ? ` (${S.unit})` : '');
  const nullify = a => Array.from(a, v => ok(v) ? v : null);
  const tName = () => S.D ? S.D.st[S.target].name : '';
  function toast(msg, ms = 3400) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), ms); }
  function table(head, rows, opt = {}) {
    const cls = i => (opt.textCols || []).includes(i) ? ' class="text"' : '';
    return `<div class="table-wrap${opt.cls ? ' ' + opt.cls : ''}"${opt.maxHeight ? ` style="max-height:${opt.maxHeight}px"` : ''}><table><thead><tr>${head.map((h, i) => `<th${cls(i)}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${cls(i)}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }
  const card = (k, v, s, flag) => `<div class="card${flag ? ' flag' : ''}"><div class="k">${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  const about = (title, html, open = false) => `<details class="about"${open ? ' open' : ''}><summary>${title}</summary>${html}</details>`;
  const tick = () => new Promise(r => setTimeout(r, 15));
  function saveBlob(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name.replace(/[\\/:*?"<>|]/g, '-');
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const csvText = aoa => aoa.map(r => r.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\n');
  const dates = () => { const D = S.D; if (!dates.c || dates.c.D !== D) dates.c = { D, v: Array.from({ length: D.n }, (_, i) => GF.dateValue(D, i)) }; return dates.c.v; };

  /* ---------- plots (same look as Streamflow Lab) ---------- */
  const AX = { showline: true, linecolor: '#9a9a9a', gridcolor: '#efefef', zeroline: false, ticks: 'outside', tickcolor: '#bbb', automargin: true };
  function deepMerge(a, b) { for (const k of Object.keys(b)) { if (b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && a[k] && typeof a[k] === 'object') a[k] = deepMerge({ ...a[k] }, b[k]); else a[k] = b[k]; } return a; }
  function plot(div, name, data, layout, cfg = {}) {
    if (!div || !window.Plotly) return;
    const L = deepMerge({
      font: { family: 'system-ui, -apple-system, Segoe UI, Roboto, Arial, sans-serif', size: 13, color: '#191919' },
      paper_bgcolor: '#fff', plot_bgcolor: '#fff', margin: { l: 70, r: 24, t: 48, b: 56 },
      hovermode: 'closest', hoverlabel: { bgcolor: '#fff', bordercolor: '#ccc', font: { color: '#191919' } },
      legend: { orientation: 'h', x: 0, y: 1.02, yanchor: 'bottom', bgcolor: 'rgba(0,0,0,0)' },
      xaxis: { ...AX }, yaxis: { ...AX }
    }, layout || {});
    const legendItems = data.filter(d => d.showlegend !== false).length;
    if (L.showlegend !== false && legendItems > 1) { const narrow = (div.clientWidth || 1000) < 600; L.margin = { ...L.margin, t: narrow ? 70 + 22 * legendItems : 92 }; L.title = { ...(L.title || {}), y: 0.985, yanchor: 'top', yref: 'container' }; }
    for (const k of Object.keys(L)) if (/^[xy]axis\d*$/.test(k) && L[k].type === 'log' && L[k].dtick === undefined) L[k].dtick = 1;
    S.figs[name] = true;
    Plotly.react(div, data, L, { responsive: true, displaylogo: false, modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'], toImageButtonOptions: { format: 'png', scale: 3, filename: 'Hydro Gap Fill - ' + name }, ...cfg });
  }

  /* ---------- navigation ---------- */
  function needs(id) {
    if (id === 'load') return true;
    return !!S.D;
  }
  function renderNav() {
    const nav = $('#steps');
    nav.innerHTML = STEPS.map((st, i) => {
      const cls = ['step-btn', S.step === st.id ? 'active' : '', S.visited.has(st.id) && S.step !== st.id ? 'done' : ''].join(' ');
      return `<button class="${cls}" data-step="${st.id}" ${needs(st.id) ? '' : 'disabled'}><span class="num">${i + 1}</span>${st.title}</button>`;
    }).join('');
    nav.querySelectorAll('button').forEach(b => b.onclick = () => go(b.dataset.step));
    const chip = $('#dataset-chip');
    if (S.D) {
      chip.classList.remove('hidden');
      chip.innerHTML = `<b>${esc(S.source || 'Your data')}</b>${S.D.st.length} station${S.D.st.length > 1 ? 's' : ''}, ${daily() ? 'daily' : 'monthly'} ${typeWord()}<br>${GF.label(S.D, 0)} to ${GF.label(S.D, S.D.n - 1)}
        <label class="target-pick">Station to fill<select id="tsel">${S.D.st.map((s, i) => `<option value="${i}" ${i === S.target ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`;
      $('#tsel').onchange = e => { S.target = +e.target.value; S.view.gap = ''; S.testView = { cls: 0, gap: 0 }; go(S.step === 'load' ? 'gaps' : S.step); };
    } else chip.classList.add('hidden');
  }
  function go(id) {
    if (!needs(id)) id = 'load';
    S.step = id; S.visited.add(id); renderNav();
    const main = $('#main'); main.innerHTML = ''; document.querySelector('main').scrollTop = 0;
    try { RENDER[id](main); } catch (e) { console.error(e); main.innerHTML += `<div class="note warn">Something went wrong on this step: ${esc(e.message)}</div>`; }
  }
  function nextButton(id) {
    const i = STEPS.findIndex(s => s.id === id); if (i < 0 || i >= STEPS.length - 1) return '';
    return `<div class="btn-row"><button class="btn secondary" data-next="${STEPS[i + 1].id}">Next: ${STEPS[i + 1].title} →</button></div>`;
  }
  function wireNext(root) { root.querySelectorAll('[data-next]').forEach(b => b.onclick = () => go(b.dataset.next)); }
  function targetPicker() {
    if (!S.D || S.D.st.length < 2) return '';
    return `<label class="field"><span>Station to fill</span><select id="tpick">${S.D.st.map((s, i) => `<option value="${i}" ${i === S.target ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>`;
  }
  function wireTarget(root) { const e = $('#tpick', root); if (e) e.onchange = () => { S.target = +e.value; S.view.gap = ''; S.testView = { cls: 0, gap: 0 }; go(S.step); }; }

  /* ================= STEP 1: LOAD ================= */
  function setType(t) {
    S.type = t; const d = DEF[t], st = S.mapStep || 'day';
    S.unit = d.unit;
    Object.assign(S.qc, { lo: d.lo, hi: d.hi[st], z: d.z, flat: d.flat[st], spike: d.spike, iso: d.iso, zeroShare: d.zeroShare || 0 });
    Object.assign(S.nbOpt, { rMin: d.rMin, maxLag: d.maxLag, useLag: t === 'flow' });
    S.fillOpt.maxGap = d.maxGap[st];
  }
  const rainLike = n => /rain|precip|prcp|ppt|pcp/i.test(n) || /water ?level|gauge ?height|stage|^level|\blevel \(|\bwl\b|\bh \(m\)/i.test(n) && !/discharge|flow|cumec|m3\/s|m³\/s/i.test(n);
  function addSeries(map, step, label, note) {
    if (S.map && S.mapStep && step !== S.mapStep) throw Error('These files mix daily and monthly data. Load them separately.');
    if (!S.map) { S.map = new Map(); S.mapStep = step; }
    const added = [];
    for (const [name, a] of map) {
      let key = String(name).replace(/_/g, ' ').trim() || 'Station';
      if (S.map.has(key)) key = `${key} (${label})`;
      S.map.set(key, a); added.push(key);
      if (S.type === 'flow' && rainLike(key)) S.exclude.add(key);
    }
    S.files.push({ name: label, note, stations: added });
    if (S.files.length === 1) setType(S.type);
  }
  /* station details written above the data or on a separate sheet, as in India-WRIS and CWC downloads:
     "Station Name: Mudhol", or "Station Name" in one cell and "Mudhol" in the next */
  const META = { station: /^(station|site|gauge)( ?name)?$/, code: /^(station|site)? ?code$/, lat: /^lat(itude)?$/, lon: /^(lon|long|longitude)$/, area: /(catchment|drainage|basin)? ?area/, river: /^river( name)?$/ };
  function readMeta(rows) {
    const meta = {};
    const take = (label, value) => {
      const l = String(label ?? '').replace(/[_:]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase(), v = String(value ?? '').trim();
      if (!l || !v || l.length > 40) return;
      for (const [k, re] of Object.entries(META)) if (re.test(l) && meta[k] === undefined) meta[k] = k === 'lat' || k === 'lon' || k === 'area' ? GF.num(v.replace(/[^\d.\-]/g, '')) : v;
    };
    for (const r of rows.slice(0, 60)) {
      const cells = (r || []).map(c => c instanceof Date ? '' : String(c ?? '').trim()).filter(c => c !== '');
      if (!cells.length) continue;
      if (cells.length === 1 && cells[0].includes(':')) { const [a, ...b] = cells[0].split(':'); take(a, b.join(':')); continue; }
      for (let k = 0; k + 1 < cells.length; k++) { if (cells[k].includes(':') && cells[k].split(':')[1].trim()) { const [a, ...b] = cells[k].split(':'); take(a, b.join(':')); } else take(cells[k], cells[k + 1]); }
    }
    // a sheet that is one table of many stations is data, not station details
    return Object.keys(meta).length ? meta : null;
  }
  const GENERIC = /^(value|data value|data|discharge|flow|q|level|water level|rainfall|rain|daily discharge|discharge \(.*\)|flow \(.*\)|q \(.*\)|value \(.*\)|.*cumec.*|.*m3\/s.*|.*m³\/s.*)$/i;
  async function readFile(file) {
    const name = file.name, ext = (name.split('.').pop() || '').toLowerCase(), base = name.replace(/\.\w+$/, '').replace(/_+/g, ' ').trim();
    let tables = [], meta = {};
    if (['xlsx', 'xls', 'xlsm', 'ods'].includes(ext)) {
      if (!window.XLSX) throw Error('The Excel reader did not load. Check your internet connection, or save the sheet as CSV.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      for (const sn of wb.SheetNames) {
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: null, blankrows: false });
        if (!rows.length) continue;
        Object.assign(meta, Object.fromEntries(Object.entries(readMeta(rows) || {}).filter(([k]) => meta[k] === undefined)));
        if (rows.length > 3) tables.push({ t: GF.fromRows(rows), label: wb.SheetNames.length > 1 ? `${base} – ${sn}` : base, sheet: sn });
      }
    } else {
      const text = await file.text();
      Object.assign(meta, readMeta(text.split(/\r?\n/).slice(0, 40).map(l => l.split(/[,;\t]/))) || {});
      tables.push({ t: GF.parseCSV(text), label: base });
    }
    const station = meta.station || meta.code || null, done = [], failed = [];
    for (const { t, label, sheet } of tables) {
      // a locations file? Only if it has no date or time column and each station appears once.
      // (India-WRIS data files also carry latitude and longitude on every row.)
      if (isLocations(t)) { readLocations(t); done.push(label); continue; }
      let r;
      try { r = GF.readSeries(t, { agg: S.type === 'rain' ? 'sum' : 'mean', step: S.tstep, dateOrder: S.dateOrder, fileName: station || base }); }
      catch (e) { failed.push({ label, sheet, msg: e.message }); continue; }
      { let nv = 0; for (const a of r.out.values()) for (const e of a) if (ok(e[1])) nv++; if (nv < 10 && tables.length > 1) { failed.push({ label, sheet, msg: 'too few values' }); continue; } }
      // one value column with a generic name ("Discharge (cumec)") takes the station name from the details
      if (station && r.out.size === 1) { const [k, v] = [...r.out][0]; if (GENERIC.test(String(k).trim()) || k === base) { r.out = new Map([[station, v]]); } }
      const label2 = tables.length > 1 && sheet ? `${base} (sheet “${sheet}”)` : label;
      addSeries(r.out, r.step, label2, r.note + (t.skipped ? `; ${t.skipped} title line${t.skipped > 1 ? 's' : ''} skipped` : '') + (r.skippedCols.length ? `; left out: ${r.skippedCols.join(', ')}` : '') + (failed.length ? `; sheet${failed.length > 1 ? 's' : ''} ${failed.map(f => '“' + f.sheet + '”').join(', ')} had no dates and ${failed.length > 1 ? 'were' : 'was'} read as station details` : ''));
      done.push(label);
      // unit from the file (only for the first file, after the defaults for the kind of data are set)
      if (r.unit && S.files.length === 1) { const u = r.unit.toLowerCase().replace(/\s/g, ''); S.unit = /^(m3\/s(ec)?|cumecs?|m³\/s|cms)$/.test(u) ? 'm³/s' : /^(ft3\/s|cusecs?|cfs)$/.test(u) ? 'cusec' : r.unit; }
      if (station && (ok(meta.lat) || ok(meta.area))) for (const st of r.out.keys()) { const e = S.coords.get(st) || {}; if (ok(meta.lat) && !ok(e.lat)) { e.lat = meta.lat; e.lon = meta.lon; } if (ok(meta.area) && meta.area > 0 && !ok(e.area)) e.area = meta.area; S.coords.set(st, e); }
    }
    if (!done.length) {
      if (failed.length > 1) throw Error(`none of its ${failed.length} sheets has a date column (${failed.map(f => '“' + f.sheet + '”').join(', ')}). Use a column called Date, or Year, Month (and Day) columns.`);
      throw Error(failed[0] ? failed[0].msg : 'no table was found.');
    }
  }
  function isLocations(t) {
    const low = t.head.map(h => String(h).toLowerCase().trim());
    if (!low.some(h => /^lat/.test(h)) || !low.some(h => /^(lon|lng|long)/.test(h))) return false;
    if (low.some(h => /date|time|^year$|^yr$|^period$|^month$/.test(h))) return false;
    const si = Math.max(0, low.findIndex(h => /station|gauge|site|name|id/.test(h)));
    const names = t.rows.map(r => String(r[si] ?? '').trim()).filter(Boolean);
    return names.length > 0 && new Set(names).size >= 0.9 * names.length;
  }
  function readLocations(t) {
    const low = t.head.map(h => String(h).toLowerCase());
    const si = Math.max(0, low.findIndex(h => /station|gauge|site|name|id/.test(h))), la = low.findIndex(h => /^lat/.test(h)), lo = low.findIndex(h => /^(lon|lng|long)/.test(h)), ar = low.findIndex(h => /area/.test(h));
    let k = 0;
    for (const r of t.rows) {
      const name = String(r[si] ?? '').replace(/_/g, ' ').trim(); if (!name) continue;
      const e = S.coords.get(name) || {};
      if (la >= 0 && ok(GF.num(r[la]))) e.lat = GF.num(r[la]);
      if (lo >= 0 && ok(GF.num(r[lo]))) e.lon = GF.num(r[lo]);
      if (ar >= 0 && ok(GF.num(r[ar]))) e.area = GF.num(r[ar]);
      S.coords.set(name, e); k++;
    }
    toast(`Read ${k} station locations${ar >= 0 ? ' with catchment areas' : ''}.`);
  }
  async function handleFiles(files) {
    for (const f of files) {
      try { await readFile(f); } catch (e) { toast(`Could not read ${f.name}: ${e.message}`, 7000); }
    }
    if (!S.source) S.source = files.length === 1 ? files[0].name.replace(/\.\w+$/, '').replace(/_+/g, ' ') : `${files.length} files`;
    go('load');
  }
  function clearAll() { Object.assign(S, { files: [], map: null, mapStep: null, exclude: new Set(), coords: new Map(), D: null, F: null, clean: null, dec: new Map(), per: {}, source: '', target: 0 }); }
  function loadExample(kind) {
    clearAll();
    const ex = kind === 'flow' ? GF.exampleFlow() : kind === 'rain' ? GF.exampleRain() : GF.exampleMonthly();
    S.type = kind === 'flow' ? 'flow' : 'rain';
    S.mapStep = kind === 'month' ? 'month' : 'day';
    addSeries(ex.map, S.mapStep, 'Example', kind === 'flow' ? 'Made-up data: four gauges on one monsoon river, 1996–2020. The main gauge has 12 gaps of 1 to 120 days, a −999 code, a spike, a stuck gauge and a negative value.' : kind === 'rain' ? 'Made-up data: five rain gauges, 2001–2015, with planted errors. Station D reads about 28% low from 2009.' : 'Made-up monthly rainfall at five gauges, with an impossible 9999 mm month.');
    S.coords = ex.coords; setType(S.type);
    S.source = kind === 'flow' ? 'Example river (made up)' : kind === 'rain' ? 'Example rain gauges (made up)' : 'Example monthly rainfall (made up)';
    applyData(); S.target = kind === 'flow' ? S.D.st.findIndex(s => s.name === 'Main gauge') : 0;
    go('check');
  }
  function applyData() {
    if (!S.map) throw Error('Load a file first.');
    const m = new Map([...S.map].filter(([k]) => !S.exclude.has(k)));
    if (!m.size) throw Error('Tick at least one station.');
    S.D = GF.build(m, S.mapStep, S.type === 'rain');
    S.D.st.forEach(s => { s.info = S.coords.get(s.name) || {}; });
    S.target = Math.min(S.target, S.D.st.length - 1);
    S.dec = new Map(); S.per = {}; runQC();
  }
  function stationTable() {
    const rows = [...S.map].map(([name, a], i) => {
      let nv = 0, k0 = Infinity, k1 = -Infinity; for (const [k, v] of a) if (ok(v)) { nv++; if (k < k0) k0 = k; if (k > k1) k1 = k; }
      const c = S.coords.get(name) || {}, lab = k => S.mapStep === 'day' ? GF.iso(k) : `${Math.floor(k / 12)}-${String(k % 12 + 1).padStart(2, '0')}`;
      return [`<input type="checkbox" data-inc="${i}" ${S.exclude.has(name) ? '' : 'checked'}>`, esc(name), fmt(nv), nv ? `${lab(k0)} to ${lab(k1)}` : '–',
        `<input type="number" step="any" data-c="${i}|lat" value="${ok(c.lat) ? c.lat : ''}" placeholder="optional">`,
        `<input type="number" step="any" data-c="${i}|lon" value="${ok(c.lon) ? c.lon : ''}" placeholder="optional">`,
        S.type === 'flow' ? `<input type="number" step="any" min="0" data-c="${i}|area" value="${ok(c.area) ? c.area : ''}" placeholder="optional">` : ''];
    });
    return table(['Use', 'Station', 'Values', 'Period', 'Latitude', 'Longitude', S.type === 'flow' ? 'Catchment area (km²)' : ''], rows, { textCols: [1, 3], cls: 'station-table', maxHeight: 420 });
  }
  /* small pictures of the three layouts the app reads, so people can shape their file before loading it */
  const LAYOUTS = {
    wide: { name: 'Wide (recommended)', note: 'A date column, then one column for each station. Leave a cell blank when a value is missing. This is the file Streamflow Lab reads too.',
      head: ['Date', 'Upper gauge', 'Main gauge', 'Lower gauge'], rows: [['2001-06-01', 12.4, 35.2, 61.0], ['2001-06-02', 15.1, '', 70.3], ['2001-06-03', 18.9, '', 82.6], ['2001-06-04', 16.2, 44.8, 77.1]] },
    long: { name: 'Long (India-WRIS, CWC)', note: 'One row for each reading: station, date and value. Several readings on one day are averaged (added up for rainfall).',
      head: ['Station', 'Date', 'Discharge (cumec)'], rows: [['Main gauge', '01-06-2001', 35.2], ['Main gauge', '02-06-2001', ''], ['Upper gauge', '01-06-2001', 12.4], ['Upper gauge', '02-06-2001', 15.1]] },
    imd: { name: 'IMD day columns', note: 'Year, month, then one column for each day 1 to 31. Days that do not exist (30 February) are ignored.',
      head: ['Station', 'Year', 'Month', '1', '2', '3', '…', '31'], rows: [['Station A', 2001, 6, 12.0, 0, 4.5, '…', ''], ['Station A', 2001, 7, 33.1, 18.2, 0, '…', 9.4]] },
    loc: { name: 'Locations (optional)', note: 'Station names must match the data file. Area is used by the drainage area ratio method; latitude and longitude by inverse distance.',
      head: ['Station', 'Latitude', 'Longitude', 'Area (km²)'], rows: [['Upper gauge', 14.12, 74.98, 420], ['Main gauge', 14.20, 74.62, 1480], ['Lower gauge', 14.27, 74.45, 2650]] }
  };
  function sampleLayouts() {
    const one = k => { const L = LAYOUTS[k]; return `<div style="margin-bottom:22px"><h3 style="margin-top:6px">${L.name}</h3><p class="caption" style="margin:0 0 4px">${L.note}</p>${table(L.head.map(esc), L.rows.map(r => r.map(v => v === '' ? '<span class="caption">blank</span>' : esc(v))), { textCols: [0] })}<button class="btn secondary" data-tpl="${k}" style="font-size:13px;padding:4px 10px">Download as a template (CSV)</button></div>`; };
    return `<p class="caption" style="margin-top:0">The app reads any of these layouts, as CSV or Excel. Dates can be 2001-06-01, 01-06-2001, 01-Jun-2001 or an Excel date. Title lines above the table are skipped. Monthly data work the same way, with one row for each month.</p>
      <div class="grid2">${one('wide')}${one('long')}</div><div class="grid2">${one('imd')}${one('loc')}</div>`;
  }
  function wireTemplates(root) {
    root.querySelectorAll('[data-tpl]').forEach(b => b.onclick = e => { e.preventDefault(); const L = LAYOUTS[b.dataset.tpl]; saveBlob(new Blob(['\uFEFF' + csvText([L.head.filter(h => h !== '…'), ...L.rows.map(r => r.filter((_, i) => L.head[i] !== '…'))])], { type: 'text/csv' }), `Hydro Gap Fill template - ${L.name.replace(/ \(.*\)/, '')}.csv`); });
  }
  function renderLoad(root) {
    let html = `<h1>Load your data</h1>
      <p class="lead">Load the record you want to fill, and, if you can, records from nearby stations. Neighbours make the best fills: a gauge upstream or downstream for streamflow, or nearby rain gauges for rainfall. You can add several files; they are joined by date.</p>
      ${about('What kind of file works?', `<ul>
        <li><b>Wide:</b> a date column, then one column for each station. This is also the file Streamflow Lab reads.</li>
        <li><b>Long:</b> station, date and value columns, as in India-WRIS and CWC downloads. Several readings in one day are averaged (or added up, for rainfall).</li>
        <li><b>IMD layout:</b> year, month and one column for each day of the month (1 to 31).</li>
        <li><b>Year, Month (and Day) columns</b> instead of one date column also work. Title lines above the table are skipped automatically.</li>
        <li><b>Locations (optional):</b> a file with Station, Latitude and Longitude columns, plus Area (km²) for streamflow. You can also type these into the table below. They are needed for the inverse distance and drainage area ratio methods.</li></ul>`)}
      <div class="controls">
        <label class="field"><span>Kind of data</span><select id="type"><option value="flow" ${S.type === 'flow' ? 'selected' : ''}>Streamflow</option><option value="rain" ${S.type === 'rain' ? 'selected' : ''}>Rainfall</option><option value="other" ${S.type === 'other' ? 'selected' : ''}>Other (water level, temperature…)</option></select></label>
        <label class="field"><span>Time step</span><select id="tstep"><option value="auto" ${S.tstep === 'auto' ? 'selected' : ''}>Work it out</option><option value="day" ${S.tstep === 'day' ? 'selected' : ''}>Daily</option><option value="month" ${S.tstep === 'month' ? 'selected' : ''}>Monthly</option></select></label>
        <label class="field"><span>Dates like 03-04-2001 mean</span><select id="dorder"><option value="dmy" ${S.dateOrder === 'dmy' ? 'selected' : ''}>3 April (day first)</option><option value="mdy" ${S.dateOrder === 'mdy' ? 'selected' : ''}>4 March (month first)</option></select></label>
        <label class="field"><span>Unit</span><input type="text" id="unit" value="${esc(S.unit)}" style="width:110px;min-width:0"></label>
        <label class="field"><span>Missing value codes</span><input type="text" id="codes" value="${esc(S.codes)}"></label>
      </div>
      <div class="note good"><b>Works directly with India-WRIS and CWC downloads.</b> Load the CSV or Excel file just as you downloaded it: title lines, station codes, latitude and longitude columns, and hourly or several-times-a-day readings are all handled. Readings are turned into daily values (averaged, or added up for rainfall), and a file holding both water level and discharge is split into separate series. IMD day-column files work too.</div>
      ${about('How your file should look (with templates to download)', sampleLayouts())}
      <div class="drop" id="drop"><b>${S.map ? 'Add more files' : 'Drop your files here, or click to choose'}</b><p>CSV, TXT, XLSX or XLS. You can choose several files at once. Files are read inside your browser and never uploaded.</p>
      <input type="file" id="file" accept=".csv,.txt,.tsv,.dat,.xlsx,.xls,.xlsm,.ods" multiple hidden></div>
      <div class="btn-row ex-row"><span class="caption" style="margin:0">Or try an example (made-up data with planted errors):</span>
        <button class="btn secondary" data-ex="flow">Daily streamflow, 4 gauges</button><button class="btn secondary" data-ex="rain">Daily rainfall, 5 gauges</button><button class="btn secondary" data-ex="month">Monthly rainfall</button></div>`;
    if (S.map) {
      html += `<h2>Stations found</h2>
        ${S.files.map(f => `<div class="note"><b>${esc(f.name)}</b>: ${f.stations.length} station${f.stations.length > 1 ? 's' : ''}, read as ${esc(f.note)}.</div>`).join('')}
        ${S.type === 'flow' && [...S.map.keys()].some(rainLike) ? `<div class="note warn">Columns that look like rainfall or water level were unticked, because this is a streamflow run. Tick them only if they are flow records.</div>` : ''}
        <p class="caption">Untick anything that is not a ${typeWord()} station. ${S.mapStep === 'day' ? 'Daily' : 'Monthly'} data.</p>
        ${stationTable()}
        <div class="btn-row"><button class="btn" id="apply">Use this data →</button><button class="btn secondary" id="clear">Start again</button><span id="apply-msg" class="caption" style="margin:0"></span></div>`;
    }
    root.innerHTML = html;
    const drop = $('#drop', root), input = $('#file', root);
    drop.onclick = () => input.click();
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files.length) handleFiles([...e.dataTransfer.files]); };
    input.onchange = () => input.files.length && handleFiles([...input.files]);
    wireTemplates(root);
    root.querySelectorAll('[data-ex]').forEach(b => b.onclick = () => loadExample(b.dataset.ex));
    $('#type', root).onchange = e => { setType(e.target.value); if (S.map && e.target.value === 'flow') for (const k of S.map.keys()) if (rainLike(k)) S.exclude.add(k); go('load'); };
    $('#tstep', root).onchange = e => { S.tstep = e.target.value; if (S.map) toast('The new time step is used for the next file you load. Press “Start again” to re-read files already loaded.', 5000); };
    $('#dorder', root).onchange = e => { S.dateOrder = e.target.value; };
    $('#unit', root).onchange = e => { S.unit = e.target.value.trim(); };
    $('#codes', root).onchange = e => { S.codes = e.target.value; };
    if (!S.map) return;
    const names = [...S.map.keys()];
    root.querySelectorAll('[data-inc]').forEach(c => c.onchange = () => { const n = names[+c.dataset.inc]; if (c.checked) S.exclude.delete(n); else S.exclude.add(n); });
    root.querySelectorAll('[data-c]').forEach(inp => inp.onchange = () => { const [i, k] = inp.dataset.c.split('|'), n = names[+i], e = S.coords.get(n) || {}; e[k] = inp.value === '' ? NaN : +inp.value; S.coords.set(n, e); });
    $('#clear', root).onclick = () => { clearAll(); go('load'); };
    $('#apply', root).onclick = () => {
      try { applyData(); toast(`Loaded ${S.D.st.length} station${S.D.st.length > 1 ? 's' : ''}.`); go('check'); }
      catch (e) { $('#apply-msg', root).innerHTML = `<span style="color:#b42318">${esc(e.message)}</span>`; }
    };
  }

  /* ================= STEP 2: QUALITY CHECK ================= */
  function codes() { return String(S.codes).split(/[,;\s]+/).filter(Boolean).map(Number).filter(ok); }
  function runQC() {
    const q = S.qc;
    S.F = GF.qualityCheck(S.D, { type: S.type, codes: codes(), lo: q.lo === '' ? NaN : +q.lo, hi: q.hi === '' ? NaN : +q.hi, z: +q.z, flat: +q.flat, spike: S.type === 'flow' ? +q.spike : 0, iso: S.type === 'rain' ? +q.iso : 0, zeroShare: S.type === 'flow' ? +q.zeroShare : 0 });
    rebuildClean();
  }
  function rebuildClean() {
    S.clean = S.D.st.map((s, i) => Float64Array.from(s.raw, (v, t) => GF.isRemoved(S.F[i][t], i + '|' + t, S.dec, S.qc.removeAll) ? NaN : v));
    S.per = {};
  }
  const removed = (i, t) => GF.isRemoved(S.F[i][t], i + '|' + t, S.dec, S.qc.removeAll);
  function availabilityPlot(div, name, title, valueOf) {
    const D = S.D, y0 = D.year[0], y1 = D.year[D.n - 1], years = []; for (let y = y0; y <= y1; y++) years.push(y);
    const z = [], txt = [];
    D.st.forEach((s, i) => {
      const tot = new Array(years.length).fill(0), have = new Array(years.length).fill(0);
      for (let t = 0; t < D.n; t++) { const k = D.year[t] - y0; tot[k]++; if (valueOf(i, t)) have[k]++; }
      z.push(tot.map((c, k) => c ? 100 * have[k] / c : null)); txt.push(tot.map((c, k) => `${have[k]} of ${c} ${stepWord()}`));
    });
    div.style.height = Math.max(240, 34 * D.st.length + 130) + 'px';
    plot(div, name, [{ type: 'heatmap', x: years, y: D.st.map(s => s.name), z, text: txt, zmin: 0, zmax: 100, xgap: 2, ygap: 2,
      colorscale: [[0, '#f6d5d1'], [0.5, '#f7ecd0'], [0.8, '#9dc8f7'], [1, '#1757ac']], colorbar: { title: { text: 'Data<br>(%)' }, thickness: 12 },
      hovertemplate: '%{y}, %{x}<br>%{text}<extra></extra>' }],
      { title: { text: title }, yaxis: { type: 'category', autorange: 'reversed', showline: false, ticks: '' }, xaxis: { showline: false, ticks: '', dtick: years.length > 30 ? 5 : years.length > 12 ? 2 : 1 }, margin: { l: 140 } });
  }
  function flaggedList() {
    const L = [], f = S.review;
    S.F.forEach((F, i) => { if (f.st !== 'all' && +f.st !== i) return; for (let t = 0; t < S.D.n; t++) if (F[t] >= 4 && (f.why === 'all' || +f.why === F[t])) L.push([i, t, F[t]]); });
    return L;
  }
  function renderCheck(root) {
    const D = S.D, q = S.qc, cols = [2, 3, 4, 5, 6, ...(S.type === 'flow' && daily() ? [7] : []), ...(S.type === 'rain' && daily() ? [8] : []), ...(S.type === 'flow' ? [9] : [])];
    let tot = 0, miss = 0, flagged = 0, rem = 0; const why = new Set();
    S.F.forEach((F, i) => { for (let t = 0; t < D.n; t++) { tot++; if (F[t] === 1) miss++; else if (F[t] >= 2) { flagged++; if (removed(i, t)) rem++; if (F[t] >= 4) why.add(F[t]); } } });
    const L = flaggedList(), per = 25, pages = Math.max(1, Math.ceil(L.length / per)); S.review.page = Math.min(S.review.page, pages - 1);
    const pageRows = L.slice(S.review.page * per, S.review.page * per + per).map(([i, t, f]) => {
      const nb = D.st.map((s, j) => j !== i && S.F[j][t] === 0 ? s.raw[t] : NaN).filter(ok), r = removed(i, t);
      return [esc(D.st[i].name), GF.label(D, t), `<span class="${r ? '' : ''}" style="color:${r ? '#b42318' : 'inherit'};font-weight:600">${fmt(D.st[i].raw[t])}</span>`, nb.length ? fmt(GF.median(nb)) : '–', GF.FLAGS[f],
        `<div class="seg"><button data-k="${i}|${t}" data-d="keep" aria-pressed="${!r}">Keep</button><button data-k="${i}|${t}" data-d="remove" aria-pressed="${r}">Remove</button></div>`];
    });
    root.innerHTML = `<h1>Check data quality</h1>
      <p class="lead">Wrong values are worse than gaps, because a fill method learns from the values around it. The rules below flag doubtful values. Values that cannot be right are removed; the others are listed for you to keep or remove. Removed values become gaps and are filled later.</p>
      ${about('What do the rules check?', `<ul>
        <li><b>Missing codes</b> such as −999 are always removed.</li>
        <li><b>Below the lowest limit</b> (for example a negative flow or rainfall) is always removed. <b>Above the highest limit</b> is removed unless you choose to keep it.</li>
        <li><b>Outlier for the month:</b> a value far above the usual values for that calendar month. The test works in logs for flow and rain, and uses the median and the median absolute deviation, so the outliers themselves do not hide the problem. The number is how many “robust standard deviations” away a value must be.</li>
        <li><b>Repeated value:</b> the same non-zero value for many ${stepWord()} in a row. A stuck gauge or copied values often look like this.</li>
        ${S.type === 'flow' ? '<li><b>Spike:</b> a single day many times higher than both days around it.</li><li><b>Zero when the river usually flows:</b> a zero in a calendar month in which this river reads zero only rarely (in no more than the share you set). In Indian records such zeros often mean “not observed”. They are removed by default; keep them if the river really dried up. Zeros in months when the river often dries are left alone.</li>' : ''}
        ${S.type === 'rain' ? '<li><b>Isolated heavy rain:</b> a heavy fall at one gauge while at least two other gauges were dry that day.</li>' : ''}
        <li>Some flagged values are real (a flash flood is a real spike). Look at the neighbours column before removing.</li></ul>`)}
      <div class="controls">
        <label class="field"><span>Lowest possible value</span><input type="number" id="q-lo" step="any" value="${q.lo}"></label>
        <label class="field"><span>Highest possible value</span><input type="number" id="q-hi" step="any" value="${q.hi}" placeholder="no limit"></label>
        <label class="field"><span>Outlier strictness</span><input type="number" id="q-z" step="0.5" min="0" value="${q.z}"><small>0 turns it off; higher flags fewer</small></label>
        <label class="field"><span>Repeated value: ${stepWord()} in a row</span><input type="number" id="q-flat" min="0" value="${q.flat}"></label>
        ${S.type === 'flow' && daily() ? `<label class="field"><span>Spike: times the days around it</span><input type="number" id="q-spike" min="0" step="any" value="${q.spike}"></label>` : ''}
        ${S.type === 'flow' ? `<label class="field"><span>Zero is doubtful if a month is zero in at most (%)</span><input type="number" id="q-zero" min="0" max="100" value="${q.zeroShare}"><small>0 turns it off</small></label>` : ''}
        ${S.type === 'rain' && daily() ? `<label class="field"><span>Isolated heavy rain from (mm)</span><input type="number" id="q-iso" min="0" step="any" value="${q.iso}"></label>` : ''}
        <label class="field check"><input type="checkbox" id="q-all" ${q.removeAll ? 'checked' : ''}><span>Remove every flagged value</span></label>
        <button class="btn secondary" id="q-reset">Reset the rules</button>
      </div>
      <div class="cards">
        ${card('Stations', D.st.length, `${daily() ? 'daily' : 'monthly'} ${typeWord()}`)}
        ${card('Period', `${D.year[0]}–${D.year[D.n - 1]}`, `${fmt(D.n)} ${stepWord()}`)}
        ${card('Blank in the files', `${pct(miss, tot).toFixed(1)}%`, `${fmt(miss)} values`, pct(miss, tot) > 10)}
        ${card('Flagged by the rules', fmt(flagged), `${fmt(rem)} removed`, flagged > 0)}
        ${card('To review', fmt(L.length), 'listed below')}
      </div>
      <h2>Flags at each station</h2>
      ${table(['Station', 'Values', ...cols.map(k => GF.FLAGS[k]), 'Removed'], S.F.map((F, i) => {
        const c = new Array(9).fill(0); let r = 0; for (let t = 0; t < D.n; t++) { c[F[t]]++; if (F[t] >= 2 && removed(i, t)) r++; }
        return [esc(D.st[i].name), fmt(D.n - c[1]), ...cols.map(k => c[k] ? `<span style="color:#b42318;font-weight:600">${c[k]}</span>` : ''), r || ''];
      }), { textCols: [0] })}
      <h2>Review flagged values</h2>
      <div class="controls">
        <label class="field"><span>Station</span><select id="rv-st"><option value="all">All stations</option>${D.st.map((s, i) => `<option value="${i}" ${String(i) === String(S.review.st) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Reason</span><select id="rv-why"><option value="all">All reasons</option>${[...why].sort().map(k => `<option value="${k}" ${String(k) === String(S.review.why) ? 'selected' : ''}>${GF.FLAGS[k]}</option>`).join('')}</select></label>
        <button class="btn secondary" id="rv-keep">Keep all listed</button><button class="btn secondary" id="rv-drop">Remove all listed</button>
      </div>
      ${L.length ? table(['Station', 'Date', 'Value', 'Neighbours that day (median)', 'Reason', 'Decision'], pageRows, { textCols: [0, 1, 4, 5] }) + `<div class="pager"><button class="btn secondary" id="rv-prev" ${S.review.page ? '' : 'disabled'}>← Previous</button>Page ${S.review.page + 1} of ${pages} (${L.length} values)<button class="btn secondary" id="rv-next" ${S.review.page < pages - 1 ? '' : 'disabled'}>Next →</button></div>` : '<div class="note good">No values need review with these rules.</div>'}
      <h2>See the record</h2>
      <div class="controls">${D.st.length > 1 ? `<label class="field"><span>Station</span><select id="pl-st">${D.st.map((s, i) => `<option value="${i}" ${i === S.target ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>` : ''}</div>
      <div class="plot" id="p-rec"></div>
      <p class="caption">Red crosses are values that will be removed; orange circles are flagged values you are keeping. Drag to zoom; double-click to zoom out.</p>
      <div class="plot short" id="p-avail"></div>
      <p class="caption">How much data each station has in each year after the checks. White or pale cells are years with many gaps.</p>
      ${nextButton('check')}`;
    const num = (id, key) => { const e = $('#' + id, root); if (e) e.onchange = () => { S.qc[key] = e.value === '' ? '' : +e.value; runQC(); go('check'); }; };
    num('q-lo', 'lo'); num('q-hi', 'hi'); num('q-z', 'z'); num('q-flat', 'flat'); num('q-spike', 'spike'); num('q-iso', 'iso'); num('q-zero', 'zeroShare');
    $('#q-all', root).onchange = e => { S.qc.removeAll = e.target.checked; S.dec.clear(); rebuildClean(); go('check'); };
    $('#q-reset', root).onclick = () => { const t = S.type; setType(t); S.qc.removeAll = false; S.dec.clear(); runQC(); go('check'); };
    $('#rv-st', root).onchange = e => { S.review.st = e.target.value; S.review.page = 0; go('check'); };
    $('#rv-why', root).onchange = e => { S.review.why = e.target.value; S.review.page = 0; go('check'); };
    const decideAll = d => { for (const [i, t] of flaggedList()) S.dec.set(i + '|' + t, d); rebuildClean(); go('check'); };
    $('#rv-keep', root).onclick = () => decideAll('keep'); $('#rv-drop', root).onclick = () => decideAll('remove');
    const pv = $('#rv-prev', root), nx = $('#rv-next', root);
    if (pv) pv.onclick = () => { S.review.page--; go('check'); };
    if (nx) nx.onclick = () => { S.review.page++; go('check'); };
    root.querySelectorAll('button[data-k]').forEach(b => b.onclick = () => { S.dec.set(b.dataset.k, b.dataset.d); rebuildClean(); const y = document.querySelector('main').scrollTop; go('check'); document.querySelector('main').scrollTop = y; });
    const ps = $('#pl-st', root); if (ps) ps.onchange = () => { drawRecord(+ps.value); };
    const drawRecord = i => {
      const raw = D.st[i].raw, F = S.F[i], x = dates(), rx = [], ry = [], kx = [], ky = [];
      for (let t = 0; t < D.n; t++) if (F[t] >= 3 && ok(raw[t])) { if (removed(i, t)) { rx.push(x[t]); ry.push(raw[t]); } else { kx.push(x[t]); ky.push(raw[t]); } }
      plot($('#p-rec', root), 'Record with flagged values - ' + D.st[i].name, [
        { x, y: nullify(S.clean[i]), type: 'scattergl', mode: 'lines', name: 'Values used', line: { color: OBS, width: 1 } },
        { x: rx, y: ry, type: 'scattergl', mode: 'markers', name: 'Removed', marker: { color: BAD, symbol: 'x', size: 8 } },
        { x: kx, y: ky, type: 'scattergl', mode: 'markers', name: 'Flagged but kept', marker: { color: '#f2a600', size: 7, line: { color: '#9a5b00', width: 1 } } }
      ], { title: { text: `${D.st[i].name}: record and flagged values` }, xaxis: { title: { text: 'Date' } }, yaxis: { title: { text: valueTitle() } } });
    };
    drawRecord(S.target);
    availabilityPlot($('#p-avail', root), 'Data after checks', 'Data available after the checks', (i, t) => ok(S.clean[i][t]));
    wireNext(root);
  }

  /* ================= per-station work ================= */
  function P(i = S.target) { if (!S.per[i]) S.per[i] = {}; return S.per[i]; }
  function neighbours(i = S.target) {
    const p = P(i);
    if (!p.nb) {
      p.nb = S.D.st.length > 1 ? GF.neighbours(S.D, S.clean, i, { type: S.type, maxLag: S.nbOpt.useLag && daily() ? S.nbOpt.maxLag : 0, coords: coordsMap() }) : [];
      p.chosen = new Set(p.nb.filter(d => d.enough && ok(d.r) && d.r >= S.nbOpt.rMin).slice(0, S.nbOpt.maxDonors).map(d => d.j));
    }
    return p.nb;
  }
  function coordsMap() { const m = new Map(); for (const s of S.D.st) { const c = S.coords.get(s.name); if (c) m.set(s.name, c); } return m; }
  function donors(i = S.target) {
    const nb = neighbours(i), p = P(i);
    return nb.filter(d => p.chosen.has(d.j)).map(d => ({ ...d, c: S.nbOpt.useLag ? GF.shift(S.clean[d.j], d.lag) : S.clean[d.j] }));
  }
  function info(i = S.target) {
    const ds = donors(i);
    return { type: S.type, step: S.D.step, nDonors: ds.length, hasLoc: ds.some(d => ok(d.dist)), hasArea: ds.some(d => ok(d.areaRatio)) };
  }
  function methodsToRun(i = S.target) { const inf = info(i); return GF.METHODS.filter(m => S.methods.has(m.id) && GF.applicable(m, inf).ok).map(m => m.id); }
  const clsName = c => GF.CLASSES[S.D.step][c].name;
  const clsRange = c => { const k = GF.CLASSES[S.D.step][c]; return k.hi === Infinity ? `more than ${k.lo - 1} ${stepWord()}` : k.lo === k.hi ? `${k.lo} ${stepWord(k.lo)}` : `${k.lo} to ${k.hi} ${stepWord()}`; };

  /* ================= STEP 3: GAPS ================= */
  function renderGaps(root) {
    const D = S.D, i = S.target, x = S.clean[i], gaps = GF.gaps(x, true), [a, b] = GF.recordSpan(x);
    const NC = GF.CLASSES[D.step].length, byC = Array.from({ length: NC }, () => ({ n: 0, days: 0 }));
    gaps.forEach(g => { const c = GF.classIndex(D.step, g.len); byC[c].n++; byC[c].days += g.len; });
    const missing = gaps.reduce((s, g) => s + g.len, 0), span = b - a + 1, longest = gaps.reduce((m, g) => g.len > m.len ? g : m, { len: 0 });
    const removedN = (() => { let k = 0; for (let t = a; t <= b; t++) if (!ok(x[t]) && ok(D.st[i].raw[t])) k++; return k; })();
    const others = D.st.length - 1;
    const otherCover = g => { if (!others) return '–'; let k = 0; for (let t = g.i0; t <= g.i1; t++) { if (S.clean.some((c, j) => j !== i && ok(c[t]))) k++; } return `${Math.round(100 * k / g.len)}%`; };
    root.innerHTML = `<h1>Find the gaps</h1>
      <p class="lead">Before choosing a method, look at the gaps themselves: how many there are, how long they are and when they happen. Short gaps and long gaps need different methods, so the next steps treat them separately.</p>
      <div class="controls">${targetPicker()}</div>
      ${about('Why gap length matters', `<ul>
        <li><b>Short gaps</b> (${clsRange(0)}): the values on each side of the gap say a lot. Interpolation is often as good as anything else.</li>
        <li><b>Medium gaps</b> (${clsRange(1)}): a storm can start or end inside the gap, so a neighbour station that saw the storm usually helps.</li>
        <li><b>Long gaps</b> (${clsRange(2)}): the station's own values tell you little; neighbour stations do most of the work.</li>
        <li><b>Very long gaps</b> (${clsRange(3)}): filling these is really “extending the record” from neighbours. It is allowed, but be careful, and say so in your report. By default they are left empty (change this in step 7).</li>
        <li>Missing ${stepWord()} before the first value or after the last value of this station are not counted as gaps.</li></ul>`)}
      <div class="cards">
        ${card('Record of this station', `${GF.label(D, a)} to ${GF.label(D, b)}`, `${fmt(span)} ${stepWord()}`)}
        ${card('Missing', `${pct(missing, span).toFixed(1)}%`, `${fmt(missing)} ${stepWord()}`, pct(missing, span) > 10)}
        ${card('Number of gaps', fmt(gaps.length), removedN ? `${fmt(removedN)} ${stepWord()} were removed by the checks` : '')}
        ${card('Longest gap', longest.len ? `${longest.len} ${stepWord(longest.len)}` : 'None', longest.len ? `from ${GF.label(D, longest.i0)}` : '', longest.len > GF.CLASSES[D.step][2].hi)}
        ${byC.map((c, k) => card(clsName(k), `${c.n} gap${c.n === 1 ? '' : 's'}`, `${fmt(c.days)} ${stepWord()} (${clsRange(k)})`)).join('')}
      </div>
      ${!gaps.length ? '<div class="note good">This station has no gaps inside its record. You can still test the methods to see how well each would work.</div>' : ''}
      <div class="grid2"><div><div class="plot short" id="p-cls"></div></div><div><div class="plot short" id="p-mon"></div></div></div>
      <p class="caption">Left: how many ${stepWord()} are missing in each length of gap. Right: in which months the missing ${stepWord()} fall. Gaps in the wet season matter most for totals.</p>
      <div class="plot" id="p-tl"></div>
      <p class="caption">The record of ${esc(tName())}, with each gap shaded. Drag to zoom.</p>
      ${gaps.length ? `<h2>Every gap</h2>` + table(['Start', 'End', `Length (${stepWord()})`, 'Length class', 'Other stations have data on'], gaps.map(g => [GF.label(D, g.i0), GF.label(D, g.i1), g.len, clsName(GF.classIndex(D.step, g.len)), otherCover(g)]), { textCols: [3] }) : ''}
      ${nextButton('gaps')}`;
    wireTarget(root);
    plot($('#p-cls', root), 'Gaps by length', [{ type: 'bar', x: byC.map((c, k) => clsName(k).replace(' gaps', '')), y: byC.map(c => c.days), text: byC.map(c => `${c.n} gap${c.n === 1 ? '' : 's'}`), textposition: 'outside', marker: { color: C[0] }, hovertemplate: '%{x}: %{y} missing<extra></extra>' }],
      { title: { text: 'Missing ' + stepWord() + ' by gap length' }, yaxis: { title: { text: `Missing ${stepWord()}` }, range: [0, Math.max(1, ...byC.map(c => c.days)) * 1.18] }, xaxis: { title: { text: 'Gap length class' } } });
    const mon = new Array(12).fill(0); for (const g of gaps) for (let t = g.i0; t <= g.i1; t++) mon[D.month[t] - 1]++;
    plot($('#p-mon', root), 'Missing by month', [{ type: 'bar', x: MONTH, y: mon, marker: { color: C[1] } }], { title: { text: `Missing ${stepWord()} in each month` }, yaxis: { title: { text: `Missing ${stepWord()}` } }, xaxis: { title: { text: 'Month' } } });
    const X = dates(), shapes = gaps.slice(0, 400).map(g => ({ type: 'rect', xref: 'x', yref: 'paper', x0: X[Math.max(0, g.i0 - 1)], x1: X[Math.min(D.n - 1, g.i1 + 1)], y0: 0, y1: 1, fillcolor: 'rgba(244,114,48,0.22)', line: { width: 0 } }));
    plot($('#p-tl', root), 'Gaps in the record - ' + tName(), [{ x: X.slice(a, b + 1), y: nullify(x.slice(a, b + 1)), type: 'scattergl', mode: 'lines', line: { color: OBS, width: 1 }, name: 'Values', hovertemplate: '%{x}: %{y}<extra></extra>' }],
      { title: { text: `${tName()}: gaps shaded` }, shapes, xaxis: { title: { text: 'Date' } }, yaxis: { title: { text: valueTitle() } }, showlegend: false });
    wireNext(root);
  }

  /* ================= STEP 4: NEIGHBOURS ================= */
  function renderNb(root) {
    const D = S.D, i = S.target, nb = neighbours(i), p = P(i), o = S.nbOpt;
    const ds = donors(i), cons = ds.length ? GF.consistency(D, S.clean, i, ds, S.type) : null;
    root.innerHTML = `<h1>Neighbour stations</h1>
      <p class="lead">A neighbour is another station whose record rises and falls with this one. Neighbour methods copy what the neighbour saw on the missing ${stepWord(1)}, scaled to this station. Choose which stations may be used. The best ones are ticked for you.</p>
      <div class="controls">${targetPicker()}
        <label class="field"><span>Lowest correlation to use</span><input type="number" id="n-r" min="0" max="1" step="0.05" value="${o.rMin}"></label>
        <label class="field"><span>Most neighbours to use</span><input type="number" id="n-max" min="1" max="10" value="${o.maxDonors}"></label>
        ${daily() && S.type === 'flow' ? `<label class="field check"><input type="checkbox" id="n-lag" ${o.useLag ? 'checked' : ''}><span>Allow for travel time between gauges</span></label>
        <label class="field"><span>Longest travel time (days)</span><input type="number" id="n-lagmax" min="0" max="15" value="${o.maxLag}"></label>` : ''}
      </div>
      ${about('How are neighbours judged?', `<ul>
        <li><b>Correlation (r)</b> measures how closely two records move together, from 0 (not at all) to 1 (perfectly). ${S.type === 'flow' ? 'Flows are compared in logs, so low flows count as much as floods.' : ''} Below about ${S.type === 'rain' ? '0.4 for daily rainfall' : '0.6'}, a neighbour usually adds more noise than information.</li>
        <li><b>Shared years</b> are years in which both stations have data. Methods learn the relation between the two stations from these.</li>
        ${daily() ? '<li><b>Travel time:</b> water takes time to travel down a river. If shifting the neighbour by a day or two gives a better match, that shift is used. A positive number means the neighbour is upstream (it sees the flood first).</li>' : ''}
        <li><b>Distance</b> and <b>area ratio</b> appear when you gave locations and catchment areas in step 1.</li>
        <li><b>Consistency:</b> if a gauge was moved or its rating curve changed, the ratio between it and its neighbours jumps. The Pettitt test (Pettitt, 1979) and the standard normal homogeneity test, SNHT (Alexandersson, 1986), look for such a jump. “Likely break” means both tests agree at the 1% level. A break does not stop the filling, but fill methods then learn a mix of two behaviours.</li></ul>`)}
      ${D.st.length < 2 ? `<div class="note warn">Only one station is loaded, so only methods that use the station's own record can run. For better fills, go back to step 1 and add records from nearby stations.</div>` :
        table(['Use', 'Station', 'Correlation r', 'Shared years', ...(daily() && o.useLag ? ['Travel time (days)'] : []), 'Distance (km)', ...(S.type === 'flow' ? ['Area ratio'] : []), 'Note'],
          nb.map(d => [`<input type="checkbox" data-j="${d.j}" ${p.chosen.has(d.j) ? 'checked' : ''}>`, esc(d.name), fmt(d.r, 3), fmt(d.n / D.period, 1), ...(daily() && o.useLag ? [d.lag > 0 ? '+' + d.lag : d.lag] : []), ok(d.dist) ? fmt(d.dist, 1) : '–', ...(S.type === 'flow' ? [ok(d.areaRatio) ? fmt(d.areaRatio, 3) : '–'] : []),
            !d.enough ? 'Too little shared data' : d.r < o.rMin ? 'Weak match' : d.r >= 0.9 ? '<span class="tag best">Very good match</span>' : d.r >= 0.75 ? 'Good match' : 'Fair match']), { textCols: [1, daily() && o.useLag ? 7 + (S.type === 'flow' ? 1 : 0) : 6 + (S.type === 'flow' ? 1 : 0)] })}
      ${ds.length ? `<div class="grid2"><div><div class="plot" id="p-sc"></div><p class="caption">Each dot is one ${stepWord(1)} when both stations have data. A tight cloud means the neighbour is a good guide.</p></div>
        <div><div class="plot" id="p-dm"></div><p class="caption">Double mass curve: running totals of this station against the average of the ticked neighbours. A straight line means the station is consistent; a bend shows a change.</p></div></div>
        ${cons && cons.P ? `<div class="note ${cons.verdict === 'No clear break' ? 'good' : 'warn'}"><b>Consistency (Pettitt and SNHT tests on the yearly ratio):</b> ${cons.verdict === 'No clear break' ? `no clear break (Pettitt p = ${fmt(cons.P.p, 3)}, SNHT p = ${cons.N ? fmt(cons.N.p, 3) : '–'}).` : `${cons.verdict.toLowerCase()} around ${cons.breakYear} (Pettitt p = ${fmt(cons.P.p, 3)}, SNHT p = ${cons.N ? fmt(cons.N.p, 3) : '–'}). Check the station history (gauge moved, new rating curve, new observer). If the break is real, consider filling the two parts separately.`}</div>` : cons ? `<div class="note">${esc(cons.note || '')}</div>` : ''}` : D.st.length > 1 ? '<div class="note warn">No neighbour is ticked, so only methods that use the station\'s own record can run.</div>' : ''}
      ${nextButton('nb')}`;
    wireTarget(root);
    const reset = () => { for (const k of Object.keys(S.per)) S.per[k] = {}; go('nb'); };
    const n = (id, key) => { const e = $('#' + id, root); if (e) e.onchange = () => { S.nbOpt[key] = +e.value; reset(); }; };
    n('n-r', 'rMin'); n('n-max', 'maxDonors'); n('n-lagmax', 'maxLag');
    const lg = $('#n-lag', root); if (lg) lg.onchange = () => { S.nbOpt.useLag = lg.checked; reset(); };
    root.querySelectorAll('[data-j]').forEach(c => c.onchange = () => { if (c.checked) p.chosen.add(+c.dataset.j); else p.chosen.delete(+c.dataset.j); p.test = null; p.fill = null; go('nb'); });
    if (ds.length) {
      const d = ds[0], xs = [], ys = [];
      for (let t = 0; t < D.n; t++) if (ok(d.c[t]) && ok(S.clean[i][t])) { xs.push(d.c[t]); ys.push(S.clean[i][t]); }
      const step = Math.max(1, Math.floor(xs.length / 6000)), logAx = S.type === 'flow' && xs.some(v => v > 0);
      const fx = [], fy = []; for (let k = 0; k < xs.length; k += step) if (!logAx || (xs[k] > 0 && ys[k] > 0)) { fx.push(xs[k]); fy.push(ys[k]); }
      plot($('#p-sc', root), 'Station against best neighbour', [{ x: fx, y: fy, type: 'scattergl', mode: 'markers', marker: { size: 4, color: C[0], opacity: 0.45 }, name: stepWord() }],
        { title: { text: `${tName()} against ${d.name}` }, xaxis: { title: { text: `${d.name}${S.nbOpt.useLag && d.lag ? ` (shifted ${d.lag > 0 ? '+' : ''}${d.lag} days)` : ''}` }, type: logAx ? 'log' : 'linear' }, yaxis: { title: { text: tName() }, type: logAx ? 'log' : 'linear' }, showlegend: false });
      if (cons && cons.rows.length > 2) plot($('#p-dm', root), 'Double mass curve', [
        { x: cons.rows.map(r => r.cumRef), y: cons.rows.map(r => r.cumTarget), text: cons.rows.map(r => r.year), mode: 'lines+markers', marker: { color: C[0], size: 6 }, line: { color: C[0] }, name: 'Yearly totals', hovertemplate: '%{text}<extra></extra>' },
        ...(cons.verdict !== 'No clear break' && cons.breakYear ? (() => { const r = cons.rows.find(q => q.year === cons.breakYear); return r ? [{ x: [r.cumRef], y: [r.cumTarget], mode: 'markers', marker: { color: BAD, size: 12, symbol: 'diamond' }, name: 'Possible break' }] : []; })() : [])
      ], { title: { text: 'Double mass curve' }, xaxis: { title: { text: 'Running total, average of neighbours' } }, yaxis: { title: { text: `Running total, ${tName()}` } } });
    }
    wireNext(root);
  }

  /* ================= STEP 5: METHODS ================= */
  function renderMethods(root) {
    const inf = info();
    const cardFor = m => {
      const a = GF.applicable(m, inf), on = a.ok && S.methods.has(m.id);
      return `<label class="mcard ${a.ok ? (on ? 'on' : '') : 'off'}"><input type="checkbox" data-m="${m.id}" ${on ? 'checked' : ''} ${a.ok ? '' : 'disabled'}><div><b>${m.name}</b><p>${m.about}</p>${a.ok ? '' : `<div class="why">Not available: ${a.why}.</div>`}</div></label>`;
    };
    const run = methodsToRun();
    root.innerHTML = `<h1>Choose fill methods</h1>
      <p class="lead">You do not have to pick the right method yourself. Tick every method you are willing to use; the next step tests them all on your own data and keeps the best one for each length of gap. ${run.length} method${run.length === 1 ? '' : 's'} will be tested for ${esc(tName())}.</p>
      <div class="controls">${targetPicker()}<button class="btn secondary" id="m-all">Tick all</button><button class="btn secondary" id="m-none">Untick all</button></div>
      ${about('Which methods are usually best?', `<ul>
        <li>For <b>streamflow</b>, regression-type methods with a good upstream or downstream gauge (month-by-month regression, multiple regression, MOVE.1, analog days) usually win for medium and long gaps. Log-linear interpolation and the smooth curve often win for gaps of one to three days.</li>
        <li>For <b>daily rainfall</b>, normal ratio, correlation weighting, inverse distance and analog days usually do best. Interpolation is never used for rainfall, because rain does not change smoothly from one day to the next.</li>
        <li>The <b>long-term value for that date</b> is the baseline. A method that cannot beat it is not adding anything.</li>
        <li>Methods that keep the natural ups and downs (MOVE.1, quantile mapping) can score slightly lower on day-by-day error, but they keep floods and low flows the right size. Use them if you will study extremes.</li></ul>`)}
      <h2>Using only this station</h2>
      <div class="mgroup">${GF.METHODS.filter(m => m.family === 'self').map(cardFor).join('')}</div>
      <h2>Using neighbour stations</h2>
      ${inf.nDonors ? '' : '<div class="note warn">No neighbour station is ticked in step 4, so these methods cannot run.</div>'}
      <div class="mgroup">${GF.METHODS.filter(m => m.family === 'nb').map(cardFor).join('')}</div>
      ${nextButton('methods')}`;
    wireTarget(root);
    const clear = () => { for (const k of Object.keys(S.per)) { if (S.per[k]) { S.per[k].test = null; S.per[k].fill = null; } } };
    root.querySelectorAll('[data-m]').forEach(c => c.onchange = () => { if (c.checked) S.methods.add(c.dataset.m); else S.methods.delete(c.dataset.m); clear(); const y = document.querySelector('main').scrollTop; go('methods'); document.querySelector('main').scrollTop = y; });
    $('#m-all', root).onclick = () => { S.methods = new Set(GF.METHODS.map(m => m.id)); clear(); go('methods'); };
    $('#m-none', root).onclick = () => { S.methods = new Set(); clear(); go('methods'); };
    wireNext(root);
  }

  /* ================= STEP 6: TEST ================= */
  async function runTest(i, progress) {
    const D = S.D, x = S.clean[i], ds = donors(i), meth = methodsToRun(i), o = S.testOpt, type = S.type;
    if (!meth.length) throw Error('No method is ticked that can run for this station.');
    const sets = GF.makeTestGaps(x, D.step, { seed: o.seed, nPer: o.nPer, maxGap: S.fillOpt.maxGap });
    const tr = GF.transform(type, x), classes = [], plan = [];
    for (let k = 0; k < sets.length; k++) {
      const set = sets[k];
      if (progress) progress(k / sets.length, `Testing ${clsName(k).toLowerCase()}…`);
      await tick();
      if (set.skipped) { classes.push({ cls: k, set, skipped: set.skipped }); continue; }
      const test = GF.testClass(D, x, ds, meth, set, { type });
      let order = GF.rank(test.res, o.metric, o.minCover);
      const members = GF.addEnsemble(test, order, type, tr);
      order = GF.rank(test.res, o.metric, o.minCover);
      classes.push({ cls: k, set, test, order, members });
      plan[k] = { order, members, sd: Object.fromEntries(Object.entries(test.res).map(([id, r]) => [id, r.score.sdT])) };
    }
    if (progress) progress(1, 'Done.');
    const p = P(i); p.test = { classes, metric: o.metric, methods: meth, nDonors: ds.length }; p.plan = plan; p.fill = null;
    return p.test;
  }
  function scoreCell(s, key) { const m = GF.METRICS[key]; return ok(s[key]) ? fmt(s[key], m.d) : '–'; }
  function metricKeys() { return Object.keys(GF.METRICS).filter(k => (!GF.METRICS[k].flow || S.type === 'flow') && (!GF.METRICS[k].rain || S.type === 'rain')); }
  function renderTest(root) {
    const p = P(), o = S.testOpt, T = p.test, mk = metricKeys();
    root.innerHTML = `<h1>Test the methods</h1>
      <p class="lead">The app hides real values in made-up gaps, fills them with every method, and compares each fill with the real values. It does this separately for short, medium, long${S.fillOpt.maxGap > GF.CLASSES[S.D.step][2].hi ? ' and very long' : ''} gaps, because the best method changes with gap length.</p>
      <div class="controls">${targetPicker()}
        <label class="field"><span>Test gaps for each length</span><input type="number" id="t-n" min="10" max="200" value="${o.nPer}"></label>
        <label class="field"><span>Choose the best by</span><select id="t-m">${mk.map(k => `<option value="${k}" ${k === o.metric ? 'selected' : ''}>${GF.METRICS[k].long}</option>`).join('')}</select></label>
        <label class="field"><span>Random seed</span><input type="number" id="t-seed" min="1" value="${o.seed}"><small>Change it to test on other gaps</small></label>
        <button class="btn" id="t-run">${T ? 'Run the test again' : 'Run the test'}</button>
      </div>
      <div class="progress hidden" id="prog"><div></div></div><p class="caption" id="prog-msg"></p>
      ${about('How the test works, and what the scores mean', `<ul>
        <li>Made-up gaps are placed only where the record is complete, with real values on both sides. Their lengths are drawn at random within each length class. The hidden values are never used to fit any method.</li>
        <li><b>NSE</b> (Nash–Sutcliffe efficiency): 1 is a perfect fill; 0 means no better than using the average; below 0 is worse than the average.</li>
        <li><b>KGE</b> (Kling–Gupta efficiency): like NSE, but it also checks that the fill has the right average and the right amount of up and down. 1 is perfect.</li>
        ${S.type === 'flow' ? '<li><b>NSE of log flow</b> gives low flows as much weight as floods. Choose it if you care most about the dry season.</li>' : ''}
        <li><b>RMSE</b> and <b>MAE</b> are the typical size of the error, in ${esc(S.unit || 'the data unit')}. Smaller is better.</li>
        <li><b>PBIAS</b>: whether the fill is too high (positive) or too low (negative) on average, in percent.</li>
        ${S.type === 'rain' ? '<li><b>Wet–dry match</b>: how often the fill correctly says whether a day had at least 1 mm of rain.</li>' : ''}
        <li><b>Filled (%)</b>: some methods cannot fill every ${stepWord(1)}, for example when the neighbour is also missing. Methods that fill less than ${o.minCover}% are ranked after the others.</li>
        <li><b>Average of the top three</b> is also tested: it averages the three best methods (in logs for flow). It often beats each one alone.</li>
        <li>The scores are from one set of made-up gaps. Change the random seed and run again; if the winner changes, the top methods are about equally good.</li></ul>`)}
      <div id="t-out"></div>
      ${nextButton('test')}`;
    wireTarget(root);
    const n = (id, key) => { const e = $('#' + id, root); e.onchange = () => { S.testOpt[key] = key === 'metric' ? e.value : +e.value; }; };
    n('t-n', 'nPer'); n('t-m', 'metric'); n('t-seed', 'seed');
    $('#t-m', root).onchange = e => { S.testOpt.metric = e.target.value; if (p.test) { reRank(p); go('test'); } };
    $('#t-run', root).onclick = async () => {
      const btn = $('#t-run', root), prog = $('#prog', root), bar = prog.firstElementChild, msg = $('#prog-msg', root);
      btn.disabled = true; prog.classList.remove('hidden');
      try { await runTest(S.target, (f, m) => { bar.style.width = `${100 * f}%`; msg.textContent = m; }); go('test'); }
      catch (e) { console.error(e); msg.textContent = e.message; btn.disabled = false; }
    };
    if (T) drawTestResults($('#t-out', root));
    wireNext(root);
  }
  function reRank(p) {
    const o = S.testOpt;
    for (const c of p.test.classes) if (c.test) {
      delete c.test.res.ens;
      let order = GF.rank(c.test.res, o.metric, o.minCover);
      c.members = GF.addEnsemble(c.test, order, S.type, GF.transform(S.type, S.clean[S.target]));
      c.order = GF.rank(c.test.res, o.metric, o.minCover);
      p.plan[c.cls] = { order: c.order, members: c.members, sd: Object.fromEntries(Object.entries(c.test.res).map(([id, r]) => [id, r.score.sdT])) };
    }
    p.test.metric = o.metric; p.fill = null;
  }
  function drawTestResults(out) {
    const p = P(), T = p.test, met = T.metric, M = GF.METRICS[met], mk = metricKeys();
    const done = T.classes.filter(c => c.test);
    if (!done.length) { out.innerHTML = `<div class="note warn">No test could be run: ${esc(T.classes.map(c => c.skipped).filter(Boolean)[0] || '')}</div>`; return; }
    const tv = S.testView; if (!done.some(c => c.cls === tv.cls)) tv.cls = done[0].cls;
    const cur = T.classes.find(c => c.cls === tv.cls);
    const ids = [...new Set(done.flatMap(c => c.order))];
    // order rows by average rank
    const avgRank = id => GF.mean(done.map(c => { const k = c.order.indexOf(id); return k < 0 ? c.order.length : k; }));
    ids.sort((a, b) => avgRank(a) - avgRank(b));
    out.innerHTML = `<h2>The best method for each gap length</h2>
      <div class="cards best-cards">${T.classes.map(c => c.test ? card(`${clsName(c.cls)} (${clsRange(c.cls)})`, GF.methodName(c.order[0]), `${M.name} ${scoreCell(c.test.res[c.order[0]].score, met)} · next: ${esc(GF.methodName(c.order[1] || ''))}`) : card(`${clsName(c.cls)} (${clsRange(c.cls)})`, 'Not tested', esc(c.skipped), true)).join('')}</div>
      <p class="caption">“Best from testing” in step 7 fills each real gap with the method shown for its length. If that method cannot fill a ${stepWord(1)}, the next one in the ranking is used.</p>
      <div class="plot" id="p-heat"></div>
      <p class="caption">${M.long} of every method for every gap length. ${M.better === 'high' ? 'Darker blue is better.' : 'Darker blue is better (smaller error).'}</p>
      <h2>Scores in detail</h2>
      <div class="controls"><label class="field"><span>Gap length</span><select id="t-cls">${done.map(c => `<option value="${c.cls}" ${c.cls === tv.cls ? 'selected' : ''}>${clsName(c.cls)} (${clsRange(c.cls)})</option>`).join('')}</select></label>
        <span class="caption" style="margin:0">${cur.set.gaps.length} made-up gaps, ${fmt(cur.test.hidden.length)} hidden values.</span></div>
      ${table(['Rank', 'Method', 'Filled (%)', ...mk.map(k => GF.METRICS[k].name), 'Inside 90% range (%)'], cur.order.map((id, r) => { const s = cur.test.res[id].score; return [r + 1, `${GF.methodName(id)}${r === 0 ? ' <span class="tag best">Best</span>' : ''}${id === 'ens' ? `<br><span class="caption">${cur.members.map(GF.methodName).join(', ')}</span>` : ''}`, fmt(s.cover, 0), ...mk.map(k => scoreCell(s, k)), ok(s.inband) ? fmt(s.inband, 0) : '–']; }), { textCols: [1] })}
      <p class="caption">Inside 90% range: the width of the range is learnt from half of the test gaps and checked on the other half. Close to 90 means the ranges in step 7 can be trusted; well below 90 means they are too narrow.</p>
      <div class="grid2"><div><div class="plot" id="p-obs" style="height:540px"></div><p class="caption">Hidden real values against the fill, for the top three methods. Points on the grey line are perfect fills.</p></div>
      <div><div class="controls" style="margin-bottom:6px"><label class="field"><span>Look at test gap</span><select id="t-gap">${cur.set.gaps.map(([s, e], k) => `<option value="${k}" ${k === tv.gap ? 'selected' : ''}>${k + 1}: ${GF.label(S.D, s)} (${e - s + 1} ${stepWord(e - s + 1)})</option>`).join('')}</select></label></div><div class="plot" id="p-gap" style="height:470px"></div><p class="caption">One made-up gap: the hidden real values (black) and what the top methods put there.</p></div></div>`;
    $('#t-cls', out).onchange = e => { tv.cls = +e.target.value; tv.gap = 0; drawTestResults(out); };
    $('#t-gap', out).onchange = e => { tv.gap = +e.target.value; drawGap(); };
    const z = ids.map(id => done.map(c => c.test.res[id] && ok(c.test.res[id].score[met]) ? c.test.res[id].score[met] : null));
    const zs = M.better === 'zero' ? z.map(r => r.map(v => v === null ? null : -Math.abs(v))) : M.better === 'low' ? z.map(r => r.map(v => v === null ? null : -v)) : z;
    const finite = zs.flat().filter(v => v !== null).sort((a, b) => a - b), zmin = M.better === 'high' && (met === 'nse' || met === 'kge' || met === 'lognse') ? Math.max(finite[0], -0.5) : finite[0];
    $('#p-heat', out).style.height = Math.max(320, 30 * ids.length + 140) + 'px';
    plot($('#p-heat', out), 'Method test scores', [{ type: 'heatmap', x: done.map(c => clsName(c.cls)), y: ids.map(GF.methodName), z: zs, zmin, zmax: finite[finite.length - 1],
      text: z.map(r => r.map(v => v === null ? '' : fmt(v, M.d))), texttemplate: '%{text}', textfont: { size: 12 }, colorscale: [[0, '#f7f7f7'], [0.6, '#9dc8f7'], [1, '#1757ac']], showscale: false, xgap: 2, ygap: 2,
      hovertemplate: '%{y}<br>%{x}: %{text}<extra></extra>' }],
      { title: { text: `${M.long} for each method and gap length` }, yaxis: { autorange: 'reversed', showline: false, ticks: '' }, xaxis: { side: 'top', showline: false, ticks: '' }, margin: { l: 250, t: 80 } });
    const top = cur.order.slice(0, 3), logAx = S.type === 'flow';
    const all = cur.test.obs.filter(v => !logAx || v > 0), lo = Math.min(...all), hi = Math.max(...all);
    plot($('#p-obs', out), 'Hidden values against filled values', [
      { x: [lo, hi], y: [lo, hi], mode: 'lines', line: { color: GREY, dash: 'dot' }, name: 'Perfect', showlegend: false, hoverinfo: 'skip' },
      ...top.map((id, k) => { const r = cur.test.res[id], xs = [], ys = []; cur.test.obs.forEach((v, q) => { const f = r.pred[q]; if (ok(f) && (!logAx || (v > 0 && f > 0))) { xs.push(v); ys.push(f); } }); return { x: xs, y: ys, mode: 'markers', type: 'scattergl', marker: { size: 5, color: C[k], opacity: 0.6 }, name: GF.methodName(id) }; })
    ], { title: { text: `Filled against real: ${clsName(cur.cls).toLowerCase()}` }, xaxis: { title: { text: `Real value${S.unit ? ` (${S.unit})` : ''}` }, type: logAx ? 'log' : 'linear' }, yaxis: { title: { text: `Filled value${S.unit ? ` (${S.unit})` : ''}` }, type: logAx ? 'log' : 'linear' } });
    function drawGap() {
      const [s, e] = cur.set.gaps[tv.gap] || cur.set.gaps[0], L = e - s + 1, pad = Math.max(5, L), a = Math.max(0, s - pad), b = Math.min(S.D.n - 1, e + pad), X = dates();
      let off = 0; for (const [s2, e2] of cur.set.gaps) { if (s2 === s) break; off += e2 - s2 + 1; }
      const real = S.clean[S.target];
      plot($('#p-gap', out), 'One test gap', [
        { x: X.slice(a, b + 1), y: nullify(real.slice(a, b + 1)).map((v, k) => (a + k >= s && a + k <= e) ? null : v), mode: 'lines', line: { color: OBS, width: 1.5 }, name: 'Record' },
        { x: X.slice(s, e + 1), y: Array.from(real.slice(s, e + 1)), mode: 'lines+markers', line: { color: '#191919', width: 2 }, marker: { size: 4 }, name: 'Hidden real values' },
        ...top.map((id, k) => ({ x: X.slice(s, e + 1), y: Array.from(cur.test.res[id].pred.slice(off, off + L)).map(v => ok(v) ? v : null), mode: 'lines', line: { color: C[k + 1], width: 2, dash: k ? 'dash' : 'solid' }, name: GF.methodName(id) }))
      ], { title: { text: `Test gap ${tv.gap + 1}` }, xaxis: { title: { text: 'Date' } }, yaxis: { title: { text: valueTitle() } }, shapes: [{ type: 'rect', xref: 'x', yref: 'paper', x0: X[s], x1: X[e], y0: 0, y1: 1, fillcolor: 'rgba(0,0,0,0.05)', line: { width: 0 } }] });
    }
    drawGap();
  }

  /* ================= STEP 7: FILL ================= */
  async function doFill(i, progress) {
    const p = P(i), o = S.fillOpt;
    if (o.mode === 'best' && !p.test) await runTest(i, progress);
    if (o.mode !== 'best' && !GF.applicable(GF.methodById(o.mode), info(i)).ok) throw Error(`${GF.methodName(o.mode)} cannot run for ${S.D.st[i].name}.`);
    const plan = p.plan || null;
    p.fill = GF.fill(S.D, S.clean[i], donors(i), { type: S.type, maxGap: o.maxGap, extend: o.extend, allowed: methodsToRun(i) }, plan, o.mode);
    p.fill.fallback = !plan || !plan.some(Boolean);
    p.fill.mode = o.mode; p.fill.maxGap = o.maxGap; p.fill.extend = o.extend;
    return p.fill;
  }
  function fillSummary(i) {
    const f = P(i).fill, D = S.D, raw = D.st[i].raw, by = {}; let filled = 0, left = 0, rem = 0;
    for (let t = 0; t < D.n; t++) { const u = f.used[t]; if (!u) continue; if (u === 'missing') left++; else { filled++; by[u] = (by[u] || 0) + 1; if (ok(raw[t])) rem++; } }
    return { filled, left, rem, by };
  }
  function flagOf(i, t) {
    const f = P(i).fill, u = f ? f.used[t] : '', raw = S.D.st[i].raw[t], wasRemoved = ok(raw) && !ok(S.clean[i][t]);
    if (!u) return ok(S.clean[i][t]) ? 'Observed' : 'Outside record';
    if (u === 'missing') return wasRemoved ? 'Removed by checks, not filled' : 'Missing, not filled';
    return wasRemoved ? 'Removed by checks, then filled' : 'Filled';
  }
  function renderFill(root) {
    const p = P(), o = S.fillOpt, D = S.D, avail = methodsToRun();
    root.innerHTML = `<h1>Fill the gaps</h1>
      <p class="lead">Fill the real gaps of ${esc(tName())}. “Best from testing” uses the winner of step 6 for each length of gap, and the next best wherever the winner cannot fill a ${stepWord(1)}. Every filled value comes with a 90% range, worked out from the errors in the test.</p>
      <div class="controls">${targetPicker()}
        <label class="field"><span>Fill with</span><select id="f-mode"><option value="best" ${o.mode === 'best' ? 'selected' : ''}>Best from testing (recommended)</option>${avail.map(id => `<option value="${id}" ${o.mode === id ? 'selected' : ''}>${GF.methodName(id)}</option>`).join('')}</select></label>
        <label class="field"><span>Leave gaps longer than (${stepWord()}) empty</span><input type="number" id="f-max" min="0" value="${o.maxGap}"><small>0 fills every gap</small></label>
        <label class="field check"><input type="checkbox" id="f-ext" ${o.extend ? 'checked' : ''}><span>Also fill before the first and after the last value</span></label>
        <button class="btn" id="f-run">${p.fill ? 'Fill again' : 'Fill the gaps'}</button>
      </div>
      <div class="progress hidden" id="prog"><div></div></div><p class="caption" id="prog-msg"></p>
      ${about('Good practice', `<ul>
        <li>Keep the flag column. Anyone using the filled record should be able to see which values were measured and which were estimated.</li>
        <li>Long gaps filled from neighbours are estimates of a whole season. Use them for totals and averages with care, and not for checking a model at that time.</li>
        <li>The 90% range says that, in the test, 9 out of 10 real values fell inside a range this wide (it is the 90th percentile of the test errors). It is wider for long gaps and for weak neighbours. Step 6 checks it on test gaps that were not used to set it.</li>
        <li>Single method instead of “best”: the range is only shown for methods that were tested in step 6.</li></ul>`)}
      <div id="f-out"></div>
      ${nextButton('fill')}`;
    wireTarget(root);
    $('#f-mode', root).onchange = e => { o.mode = e.target.value; };
    $('#f-max', root).onchange = e => { o.maxGap = Math.max(0, +e.target.value || 0); for (const k of Object.keys(S.per)) if (S.per[k]) { S.per[k].test = null; S.per[k].fill = null; } };
    $('#f-ext', root).onchange = e => { o.extend = e.target.checked; };
    $('#f-run', root).onclick = async () => {
      const btn = $('#f-run', root), prog = $('#prog', root), bar = prog.firstElementChild, msg = $('#prog-msg', root);
      btn.disabled = true; prog.classList.remove('hidden');
      try { await doFill(S.target, (f, m) => { bar.style.width = `${100 * f}%`; msg.textContent = m; }); go('fill'); }
      catch (e) { console.error(e); msg.textContent = e.message; btn.disabled = false; }
    };
    if (p.fill) drawFill($('#f-out', root));
    wireNext(root);
  }
  function drawFill(out) {
    const i = S.target, p = P(i), f = p.fill, D = S.D, sum = fillSummary(i), X = dates(), raw = D.st[i].raw;
    const [a0, b0] = f.extend ? [0, D.n - 1] : GF.recordSpan(S.clean[i]);
    const methodRows = Object.entries(sum.by).sort((a, b) => b[1] - a[1]);
    const gapRows = f.gaps.map(g => {
      const ids = {}; let s = 0, k = 0, w = 0, kw = 0;
      for (let t = g.i0; t <= g.i1; t++) { const u = f.used[t]; if (u && u !== 'missing') { ids[u] = (ids[u] || 0) + 1; s += f.out[t]; k++; if (ok(f.lo[t])) { w += f.hi[t] - f.lo[t]; kw++; } } }
      const main = Object.entries(ids).sort((a, b) => b[1] - a[1]);
      return { g, main, mean: k ? s / k : NaN, width: kw ? w / kw : NaN, filled: k };
    });
    const gv = S.view.gap;
    out.innerHTML = `${f.fallback && f.mode === 'best' ? '<div class="note warn">The record is too short or too broken to place test gaps, so the methods could not be tested on it. Gaps were filled using a standard order of methods from the literature instead (neighbour regressions first, then the station\'s own pattern). Check the fills on the chart before you use them.</div>' : ''}<div class="cards">
        ${card('Values filled', fmt(sum.filled), sum.rem ? `${fmt(sum.rem)} of them were removed by the checks` : '')}
        ${card('Still missing', fmt(sum.left), sum.left ? (f.skippedLong ? `${fmt(f.skippedLong)} in gaps longer than ${f.maxGap} ${stepWord()}` : 'no method could fill these') : 'the record is complete', sum.left > 0)}
        ${card('Filled with', f.mode === 'best' ? 'Best from testing' : GF.methodName(f.mode), methodRows.slice(0, 3).map(([id, n]) => `${GF.methodName(id)}: ${fmt(n)}`).join('<br>'))}
      </div>
      <div class="controls"><label class="field"><span>Go to gap</span><select id="f-gap"><option value="">Whole record</option>${f.gaps.map((g, k) => `<option value="${k}" ${String(k) === String(gv) ? 'selected' : ''}>${GF.label(D, g.i0)} (${g.len} ${stepWord(g.len)})</option>`).join('')}</select></label>
        <label class="field check"><input type="checkbox" id="f-log" ${S.view.log ? 'checked' : ''}><span>Log scale</span></label></div>
      <div class="plot tall" id="p-fill"></div>
      <p class="caption">Blue: measured values. Orange: filled values, with the shaded 90% range. Red crosses: values removed by the checks. Drag to zoom; double-click to zoom out.</p>
      <h2>How each gap was filled</h2>
      ${table(['Start', 'End', `Length (${stepWord()})`, 'Filled', 'Method used', `Mean filled value${S.unit ? ` (${S.unit})` : ''}`, 'Average width of 90% range'], gapRows.map(r => [GF.label(D, r.g.i0), GF.label(D, r.g.i1), r.g.len, `${r.filled} of ${r.g.len}`, r.main.length ? r.main.map(([id, n]) => `${GF.methodName(id)}${r.main.length > 1 ? ` (${n})` : ''}`).join(', ') : '<span style="color:#b42318">Not filled</span>', fmt(r.mean), fmt(r.width)]), { textCols: [4] })}`;
    const draw = () => {
      const a = gv === '' ? a0 : Math.max(0, f.gaps[gv].i0 - Math.max(10, f.gaps[gv].len * 2)), b = gv === '' ? b0 : Math.min(D.n - 1, f.gaps[gv].i1 + Math.max(10, f.gaps[gv].len * 2));
      const xs = X.slice(a, b + 1), obs = [], fil = [], rx = [], ry = [], bx = [], by = [];
      const isF = t => t >= 0 && t < D.n && f.used[t] && f.used[t] !== 'missing';
      for (let t = a; t <= b; t++) {
        const u = f.used[t];
        obs.push(!u ? (ok(f.out[t]) ? f.out[t] : null) : null);
        // join filled stretches to the measured values on each side so the line is continuous
        const edge = !u && (isF(t - 1) || isF(t + 1));
        fil.push(isF(t) || edge ? f.out[t] : null);
        if (ok(raw[t]) && !ok(S.clean[i][t])) { rx.push(X[t]); ry.push(raw[t]); }
      }
      { // removed values far outside the record (such as -999) would squash the chart, so leave them off
        const v = fil.concat(obs).filter(ok), mx = Math.max(...v), mn = Math.min(...v), pad = (mx - mn) * 0.3;
        for (let k = rx.length - 1; k >= 0; k--) if (ry[k] > mx + pad || ry[k] < mn - pad) { rx.splice(k, 1); ry.splice(k, 1); }
      }
      // the 90% range: one closed shape for each filled stretch
      for (let t = a; t <= b; t++) {
        if (!isF(t) || isF(t - 1) && t > a) continue;
        let e = t; while (e + 1 <= b && isF(e + 1)) e++;
        const s0 = Math.max(0, t - 1), e0 = Math.min(D.n - 1, e + 1), up = [], dn = [];
        for (let k = s0; k <= e0; k++) { const fk = isF(k); up.push([X[k], fk && ok(f.hi[k]) ? f.hi[k] : f.out[k]]); dn.push([X[k], fk && ok(f.lo[k]) ? f.lo[k] : f.out[k]]); }
        if (up.some(q => !ok(q[1])) || dn.some(q => !ok(q[1]))) { t = e; continue; }
        for (const q of up) { bx.push(q[0]); by.push(q[1]); }
        for (const q of dn.reverse()) { bx.push(q[0]); by.push(q[1]); }
        bx.push(null); by.push(null); t = e;
      }
      const log = !!S.view.log;
      plot($('#p-fill', out), 'Filled record - ' + tName(), [
        ...(bx.length ? [{ x: bx, y: by, mode: 'lines', line: { width: 0 }, fill: 'toself', fillcolor: 'rgba(244,114,48,0.25)', name: '90% range', hoverinfo: 'skip' }] : []),
        { x: xs, y: obs, type: 'scattergl', mode: 'lines', line: { color: OBS, width: 1.2 }, name: 'Measured' },
        { x: xs, y: fil, type: 'scattergl', mode: 'lines', line: { color: FILLC, width: 1.8 }, name: 'Filled', text: xs.map((_, k) => { const u = f.used[a + k]; return u && u !== 'missing' ? GF.methodName(u) : ''; }), hovertemplate: '%{x}: %{y}<br>%{text}<extra></extra>' },
        ...(rx.length ? [{ x: rx, y: ry, type: 'scattergl', mode: 'markers', marker: { color: BAD, symbol: 'x', size: 7 }, name: 'Removed by checks' }] : [])
      ], { title: { text: `${tName()}: filled record` }, xaxis: { title: { text: 'Date' } }, yaxis: { title: { text: valueTitle() }, type: log ? 'log' : 'linear' } });
    };
    draw();
    $('#f-gap', out).onchange = e => { S.view.gap = e.target.value === '' ? '' : +e.target.value; drawFill(out); };
    $('#f-log', out).onchange = e => { S.view.log = e.target.checked; draw(); };
  }

  /* ================= STEP 8: DOWNLOAD ================= */
  function filledRows(i) {
    const f = P(i).fill, D = S.D, d = dates(), r = v => ok(v) ? round(v, 6) : '';
    const [a, b] = f.extend ? [0, D.n - 1] : GF.recordSpan(S.clean[i]);
    const u = S.unit ? ` (${S.unit})` : '';
    const head = ['Date', `${D.st[i].name}${u}`, 'Flag', 'Fill method', `Lower 90%${u}`, `Upper 90%${u}`, `Original value${u}`];
    const rows = [];
    for (let t = Math.min(a, b); t <= Math.max(a, b); t++) { const used = f.used[t]; rows.push([d[t], r(f.out[t]), flagOf(i, t), used && used !== 'missing' ? GF.methodName(used) : '', r(f.lo[t]), r(f.hi[t]), r(D.st[i].raw[t])]); }
    return [head, ...rows];
  }
  /* monthly and yearly sums (rain) or means (others), with how much was filled and the range from the 90% limits.
     The range assumes every filled value is at its limit at once, so it is an upper bound on the uncertainty. */
  function totalRows(i) {
    const D = S.D, f = P(i).fill, sum = S.type === 'rain', u = S.unit ? ` (${S.unit})` : '', groups = new Map();
    for (let t = 0; t < D.n; t++) {
      const used = f.used[t]; if (!used && !ok(S.clean[i][t])) continue;
      for (const key of [D.step === 'day' ? `${D.year[t]}-${String(D.month[t]).padStart(2, '0')}` : null, `${D.year[t]} (year)`]) {
        if (!key) continue; if (!groups.has(key)) groups.set(key, { n: 0, filled: 0, v: 0, lo: 0, hi: 0, miss: 0, tot: 0 });
        const g = groups.get(key); g.tot++;
        if (!ok(f.out[t])) { g.miss++; continue; }
        g.n++; g.v += f.out[t];
        if (used && used !== 'missing') { g.filled++; g.lo += ok(f.lo[t]) ? f.lo[t] : f.out[t]; g.hi += ok(f.hi[t]) ? f.hi[t] : f.out[t]; } else { g.lo += f.out[t]; g.hi += f.out[t]; }
      }
    }
    const out = [['Period', `${sum ? 'Total' : 'Mean'}${u}`, `If filled values at lower 90% limit${u}`, `If filled values at upper 90% limit${u}`, 'Filled (%)', 'Still missing (%)']];
    const order = k => +k.slice(0, 4) * 100 + (k.includes('year') ? 99 : +k.slice(5, 7)), keys = [...groups.keys()].sort((a, b) => order(a) - order(b));
    for (const k of keys) { const g = groups.get(k), div = sum ? 1 : Math.max(1, g.n); out.push([k, g.miss ? '' : round(g.v / div, 6), g.miss ? '' : round(g.lo / div, 6), g.miss ? '' : round(g.hi / div, 6), round(100 * g.filled / g.tot, 4), round(100 * g.miss / g.tot, 4)]); }
    out.push([], [`Months or years with values still missing are left blank. The lower and upper columns assume every filled value sits at its limit at the same time, so the true uncertainty is smaller.`]);
    return out;
  }
  function methodsParagraph(i = S.target) {
    const D = S.D, p = P(i), f = p.fill, T = p.test, q = S.qc, sum = f ? fillSummary(i) : null, ds = donors(i);
    const unit = stepWord();
    const parts = [];
    parts.push(`The ${daily() ? 'daily' : 'monthly'} ${typeWord()} record of ${D.st[i].name} (${GF.label(D, GF.recordSpan(S.clean[i])[0])} to ${GF.label(D, GF.recordSpan(S.clean[i])[1])}) was checked for quality before filling. Missing-value codes (${codes().join(', ')})${q.lo !== '' ? ` and values below ${q.lo}` : ''}${q.hi !== '' ? `, and values above ${q.hi},` : ''} were removed. Outliers for each calendar month were found with a robust z-score (median and median absolute deviation${S.type !== 'other' ? ' of log-transformed values' : ''}, threshold ${q.z})${q.flat > 1 ? `, and runs of ${q.flat} or more identical non-zero values were flagged as possible stuck-gauge errors` : ''}. Each flagged value was reviewed and either kept or removed.`);
    if (ds.length) parts.push(`Neighbour stations were ranked by the Pearson correlation of ${S.type === 'flow' ? 'log-transformed flows' : 'values'}${daily() && S.nbOpt.useLag ? `, allowing a travel-time shift of up to ${S.nbOpt.maxLag} days` : ''}; ${ds.length} station${ds.length > 1 ? 's' : ''} with r ≥ ${S.nbOpt.rMin} ${ds.length > 1 ? 'were' : 'was'} used (${ds.map(d => `${d.name}, r = ${d.r.toFixed(2)}${d.lag ? `, lag ${d.lag} d` : ''}`).join('; ')}).`);
    if (T) {
      const best = T.classes.filter(c => c.test).map(c => `${clsName(c.cls).toLowerCase()} (${clsRange(c.cls)}): ${GF.methodName(c.order[0])} (${GF.METRICS[T.metric].name} = ${fmt(c.test.res[c.order[0]].score[T.metric], GF.METRICS[T.metric].d)})`);
      parts.push(`${T.methods.length} gap-filling methods (${T.methods.map(GF.methodName).join(', ')}) were compared by cross-validation: in each gap-length class, ${S.testOpt.nPer} artificial gaps of random length were created where the record was complete, the hidden values were estimated by each method using only the remaining data, and the estimates were compared with the observed values. The average of the three best methods was also tested. Methods were ranked by the ${GF.METRICS[T.metric].long}. The best method was ${best.join('; ')}.`);
    }
    if (f) parts.push(`Gaps were then filled ${f.mode === 'best' ? 'with the best method for their length class, falling back to the next-ranked method where the best one could not produce an estimate' : `with ${GF.methodName(f.mode)}`}${f.maxGap > 0 ? `; gaps longer than ${f.maxGap} ${unit} were left unfilled` : ''}. In total ${fmt(sum.filled)} ${unit} were filled${sum.left ? ` and ${fmt(sum.left)} remain missing` : ''}. A 90% uncertainty range was given for each filled value from the 90th percentile of the absolute cross-validation errors${S.type === 'flow' ? ' (in log space)' : ''}${f.fallback && f.mode === 'best' ? '; because the record was too short to place test gaps, a standard order of methods was used instead of a tested ranking' : ''}. Filled values are flagged in the output. Gap filling was done with Hydro Gap Fill (Madival, 2026).`);
    return parts;
  }
  function renderDownload(root) {
    const i = S.target, p = P(i), canLab = S.type === 'flow' && daily();
    const filledAll = S.D.st.every((s, j) => S.per[j] && S.per[j].fill), filledAny = S.D.st.some((s, j) => S.per[j] && S.per[j].fill);
    root.innerHTML = `<h1>Download results</h1>
      <p class="lead">Take the filled record with you. Every file keeps a flag for each value, so anyone can see which values were measured and which were filled.</p>
      <div class="controls">${targetPicker()}</div>
      ${!p.fill ? `<div class="note warn">${esc(tName())} has not been filled yet. <button class="btn secondary" id="d-fill" style="margin-left:8px">Fill it now with the best methods</button></div>` : ''}
      <div class="btn-row"><button class="btn" id="d-csv" ${p.fill ? '' : 'disabled'}>Download filled record (CSV)</button><span class="caption" style="margin:0">Date, filled value, flag, method, 90% range and the original value, for ${esc(tName())}.</span></div>
      <div class="btn-row"><button class="btn secondary" id="d-xl" ${p.fill ? '' : 'disabled'}>Download Excel workbook</button><span class="caption" style="margin:0">Filled record, every gap and its method, method test scores, neighbours, flagged values and the methods paragraph.</span></div>
      <div class="btn-row"><button class="btn secondary" id="d-tot" ${p.fill ? '' : 'disabled'}>Download monthly and yearly ${S.type === 'rain' ? 'totals' : 'means'} (CSV)</button><span class="caption" style="margin:0">With the share of each month and year that was filled, and the range if every filled value were at its lower or upper 90% limit.</span></div>
      ${canLab ? `<h2>Use it in Streamflow Lab</h2>
      <div class="btn-row"><button class="btn" id="d-lab" ${p.fill ? '' : 'disabled'}>Open in Streamflow Lab →</button><span class="caption" style="margin:0">Opens Streamflow Lab with this filled record already loaded.</span></div>
      <div class="btn-row"><button class="btn secondary" id="d-labcsv" ${p.fill ? '' : 'disabled'}>Download CSV for Streamflow Lab</button><span class="caption" style="margin:0">Just Date and Flow, ready to upload there.</span></div>` : ''}
      ${S.D.st.length > 1 ? `<h2>All stations</h2>
      <div class="btn-row"><button class="btn secondary" id="d-all">Fill every station with its own best methods</button><button class="btn secondary" id="d-allcsv" ${filledAny ? '' : 'disabled'}>Download all ${filledAll ? '' : 'filled '}stations (CSV)</button></div>
      <div class="progress hidden" id="prog"><div></div></div><p class="caption" id="prog-msg">${filledAll ? 'Every station is filled.' : 'Each station is tested and filled in turn, using its own best neighbours and the settings you chose.'}</p>` : ''}
      ${p.fill ? `<h2>Methods paragraph for your report</h2><div class="para" id="para">${methodsParagraph().map(t => `<p>${esc(t)}</p>`).join('')}</div>
      <div class="btn-row"><button class="btn secondary" id="d-copy">Copy the paragraph</button></div>` : ''}
      <h2>Please cite the methods</h2>
      <ul class="caption" style="font-size:13px;color:#555">
        <li>Hirsch, R. M. (1982). A comparison of four streamflow record extension techniques. Water Resources Research, 18(4), 1081–1088.</li>
        <li>Fritsch, F. N. and Carlson, R. E. (1980). Monotone piecewise cubic interpolation. SIAM Journal on Numerical Analysis, 17(2), 238–246.</li>
        <li>Teegavarapu, R. S. V. and Chandramouli, V. (2005). Improved weighting methods, deterministic and stochastic data-driven models for estimation of missing precipitation records. Journal of Hydrology, 312, 191–206.</li>
        <li>Paulhus, J. L. H. and Kohler, M. A. (1952). Interpolation of missing precipitation records. Monthly Weather Review, 80, 129–133.</li>
        <li>Hughes, D. A. and Smakhtin, V. (1996). Daily flow time series patching or extension: a spatial interpolation approach based on flow duration curves. Hydrological Sciences Journal, 41(6), 851–871.</li>
        <li>Gyau-Boakye, P. and Schultz, G. A. (1994). Filling gaps in runoff time series in West Africa. Hydrological Sciences Journal, 39(6), 621–636.</li>
        <li>Duan, N. (1983). Smearing estimate: a nonparametric retransformation method. Journal of the American Statistical Association, 78, 605–610.</li>
        <li>Pettitt, A. N. (1979). A non-parametric approach to the change-point problem. Applied Statistics, 28(2), 126–135.</li>
        <li>Alexandersson, H. (1986). A homogeneity test applied to precipitation data. Journal of Climatology, 6(6), 661–675.</li>
        <li>Madival, H. P. (2026). Hydro Gap Fill. https://github.com/hpmadival/hydro-gap-fill</li>
      </ul>`;
    wireTarget(root);
    const fillNow = $('#d-fill', root); if (fillNow) fillNow.onclick = async () => { fillNow.disabled = true; try { const m = S.fillOpt.mode; S.fillOpt.mode = 'best'; await doFill(i); S.fillOpt.mode = m; go('download'); } catch (e) { toast(e.message, 6000); fillNow.disabled = false; } };
    const name = tName();
    $('#d-csv', root).onclick = () => saveBlob(new Blob(['﻿' + csvText(filledRows(i))], { type: 'text/csv' }), `${name} - filled.csv`);
    $('#d-xl', root).onclick = () => { try { downloadExcel(i); } catch (e) { console.error(e); toast('Could not make the workbook: ' + e.message, 6000); } };
    const tot = $('#d-tot', root); if (tot) tot.onclick = () => saveBlob(new Blob(['\uFEFF' + csvText(totalRows(i))], { type: 'text/csv' }), `${name} - monthly and yearly ${S.type === 'rain' ? 'totals' : 'means'}.csv`);
    const labRows = () => { const r = filledRows(i); return [['Date', `Flow (${S.unit || 'm³/s'})`], ...r.slice(1).map(x => [x[0], x[1]])]; };
    if (canLab) {
      $('#d-labcsv', root).onclick = () => saveBlob(new Blob(['﻿' + csvText(labRows())], { type: 'text/csv' }), `${name} - filled for Streamflow Lab.csv`);
      $('#d-lab', root).onclick = () => {
        try { localStorage.setItem(HANDOFF_OUT, JSON.stringify({ from: 'Hydro Gap Fill', name: `${name} (filled)`, csv: csvText(labRows()), unit: S.unit, area: (S.coords.get(name) || {}).area, at: Date.now() })); }
        catch (e) { toast('Your browser blocked the hand-over. Download the CSV for Streamflow Lab instead.', 6000); return; }
        window.open(LAB_URL + '?from=hydro-gap-fill', '_blank', 'noopener');
      };
    }
    const all = $('#d-all', root);
    if (all) all.onclick = async () => {
      const prog = $('#prog', root), bar = prog.firstElementChild, msg = $('#prog-msg', root); all.disabled = true; prog.classList.remove('hidden');
      const keep = S.fillOpt.mode; S.fillOpt.mode = 'best'; const fails = [];
      for (let j = 0; j < S.D.st.length; j++) {
        msg.textContent = `Filling ${S.D.st[j].name} (${j + 1} of ${S.D.st.length})…`; bar.style.width = `${100 * j / S.D.st.length}%`; await tick();
        try { if (!P(j).fill) await doFill(j); } catch (e) { fails.push(`${S.D.st[j].name}: ${e.message}`); }
      }
      S.fillOpt.mode = keep; bar.style.width = '100%';
      if (fails.length) toast('Some stations could not be filled: ' + fails.join('; '), 8000);
      go('download');
    };
    const allcsv = $('#d-allcsv', root);
    if (allcsv) allcsv.onclick = () => {
      const D = S.D, d = dates(), u = S.unit ? ` (${S.unit})` : '';
      const head = ['Date', ...D.st.flatMap(s => [`${s.name}${u}`, `${s.name} flag`])];
      const rows = []; for (let t = 0; t < D.n; t++) rows.push([d[t], ...D.st.flatMap((s, j) => { const f = S.per[j] && S.per[j].fill; if (!f) return [ok(S.clean[j][t]) ? round(S.clean[j][t], 6) : '', ok(S.clean[j][t]) ? 'Observed (station not filled)' : 'Missing (station not filled)']; return [ok(f.out[t]) ? round(f.out[t], 6) : '', flagOf(j, t)]; })]);
      saveBlob(new Blob(['﻿' + csvText([head, ...rows])], { type: 'text/csv' }), `${S.source || 'stations'} - all filled.csv`);
    };
    const cp = $('#d-copy', root); if (cp) cp.onclick = async () => { try { await navigator.clipboard.writeText(methodsParagraph().join('\n\n')); toast('Copied.'); } catch (e) { toast('Select the text and copy it by hand.'); } };
  }
  function downloadExcel(i) {
    const D = S.D, p = P(i), f = p.fill, T = p.test, wb = XLSX.utils.book_new(), name = tName();
    const add = (sn, aoa, widths) => { const ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = (widths || (aoa[0] || []).map(() => 18)).map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, sn.slice(0, 31)); };
    const sum = fillSummary(i);
    add('About', [['Hydro Gap Fill results'], [], ['Station', name], ['Data', `${daily() ? 'Daily' : 'Monthly'} ${typeWord()}${S.unit ? `, ${S.unit}` : ''}`], ['Source', S.source], ['Made on', new Date().toLocaleString('en-IN')],
      ['Filled with', f.mode === 'best' ? 'Best from testing, for each gap length' : GF.methodName(f.mode)], ['Gaps longer than this were left empty', f.maxGap > 0 ? `${f.maxGap} ${stepWord()}` : 'none (all filled)'],
      ['Values filled', sum.filled], ['Still missing', sum.left], [],
      ['Quality check rules'], ['Missing value codes', S.codes], ['Lowest possible value', S.qc.lo], ['Highest possible value', S.qc.hi], ['Outlier strictness (robust z)', S.qc.z], ['Repeated values flagged from', `${S.qc.flat} ${stepWord()}`], [],
      ['Flags in the Filled record sheet'], ['Observed', 'measured value, kept'], ['Filled', 'the value was blank and has been estimated'], ['Removed by checks, then filled', 'the measured value failed a check, was removed and estimated'], ['Missing, not filled', 'gap too long, or no method could estimate it'], [],
      ['Made with Hydro Gap Fill (hpmadival.github.io). Filled values are estimates; keep the flags.']], [40, 70]);
    add('Filled record', filledRows(i), [12, 18, 30, 34, 16, 16, 18]);
    add(S.type === 'rain' ? 'Monthly and yearly totals' : 'Monthly and yearly means', totalRows(i), [12, 16, 16, 16, 16, 14]);
    add('Gaps', [['Start', 'End', `Length (${stepWord()})`, 'Length class', 'Values filled', 'Methods used'], ...f.gaps.map(g => {
      const ids = {}; let k = 0; for (let t = g.i0; t <= g.i1; t++) { const u = f.used[t]; if (u && u !== 'missing') { ids[u] = (ids[u] || 0) + 1; k++; } }
      return [GF.label(D, g.i0), GF.label(D, g.i1), g.len, clsName(GF.classIndex(D.step, g.len)), k, Object.entries(ids).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${GF.methodName(id)} (${n})`).join('; ')];
    })], [12, 12, 12, 16, 14, 60]);
    if (T) {
      const mk = metricKeys(), rows = [['Gap length', 'Rank', 'Method', 'Filled (%)', ...mk.map(k => GF.METRICS[k].name), 'Test gaps', 'Hidden values']];
      for (const c of T.classes) { if (!c.test) { rows.push([`${clsName(c.cls)} (${clsRange(c.cls)})`, '', c.skipped]); continue; } c.order.forEach((id, r) => { const s = c.test.res[id].score; rows.push([`${clsName(c.cls)} (${clsRange(c.cls)})`, r + 1, GF.methodName(id) + (id === 'ens' ? ` (${c.members.map(GF.methodName).join(', ')})` : ''), round(s.cover, 3), ...mk.map(k => round(s[k], 4)), c.set.gaps.length, c.test.hidden.length]); }); }
      rows.push([], [`Methods were ranked by ${GF.METRICS[T.metric].long}. Methods filling less than ${S.testOpt.minCover}% of the hidden values were ranked after the others. Random seed ${S.testOpt.seed}.`]);
      add('Method test', rows, [28, 6, 44, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 12]);
    }
    const ds = neighbours(i);
    if (ds.length) add('Neighbours', [['Station', 'Used', 'Correlation r', 'Shared years', 'Travel time (days)', 'Distance (km)', 'Area ratio'], ...ds.map(d => [d.name, P(i).chosen.has(d.j) ? 'Yes' : 'No', round(d.r, 4), round(d.n / D.period, 3), S.nbOpt.useLag ? d.lag : 0, round(d.dist, 4), round(d.areaRatio, 4)])], [28, 8, 14, 12, 16, 14, 12]);
    const fl = []; for (let t = 0; t < D.n; t++) { const k = S.F[i][t]; if (k >= 2) fl.push([GF.label(D, t), round(D.st[i].raw[t], 6), GF.FLAGS[k], removed(i, t) ? 'Removed' : 'Kept']); }
    add('Flagged values', [['Date', 'Value', 'Reason', 'Decision'], ...fl], [12, 14, 26, 12]);
    add('Methods paragraph', methodsParagraph(i).map(t => [t]), [160]);
    XLSX.writeFile(wb, `${name} - Hydro Gap Fill results.xlsx`.replace(/[\\/:*?"<>|]/g, '-'));
  }

  const RENDER = { load: renderLoad, check: renderCheck, gaps: renderGaps, nb: renderNb, methods: renderMethods, test: renderTest, fill: renderFill, download: renderDownload };

  /* ---------- a record sent from Streamflow Lab ---------- */
  function receive() {
    try {
      if (!/from=streamflow-lab/.test(location.search)) return false;
      const msg = JSON.parse(localStorage.getItem(HANDOFF_IN) || 'null');
      if (!msg || !msg.csv) return false;
      localStorage.removeItem(HANDOFF_IN);
      history.replaceState(null, '', location.pathname);
      clearAll(); S.type = 'flow';
      const t = GF.parseCSV(msg.csv), r = GF.readSeries(t, { agg: 'mean', step: 'day', dateOrder: 'ymd', fileName: msg.name || 'Streamflow Lab record' });
      // keep only the flow column; name it after the record
      const flowKey = [...r.out.keys()].find(k => !rainLike(k)) || [...r.out.keys()][0];
      addSeries(new Map([[msg.name || flowKey, r.out.get(flowKey)]]), 'day', 'From Streamflow Lab', 'the record you loaded in Streamflow Lab');
      if (ok(+msg.area) && +msg.area > 0) S.coords.set(msg.name || flowKey, { area: +msg.area });
      if (msg.unit) S.unit = msg.unit;
      S.source = msg.name || 'From Streamflow Lab';
      toast('Record received from Streamflow Lab. Add files from nearby gauges for better fills, then press “Use this data”.', 8000);
      return true;
    } catch (e) { console.error(e); return false; }
  }

  function start() { receive(); go('load'); }
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start); else start();
})();
