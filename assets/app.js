/* Hydro Gap Fill — main logic.
   Steps: load → check values → consistency → fill gaps → test methods → download. */
{
const { $, $$, esc, fmt, mean, sd, quant, med, pearson, rng, axes, svgWrap, empty, COL, watch, download, toCSV, copy, MON, toDay, ymd, iso, parseDate } = H;

/* ---------- settings ---------- */
const DEF = {
  rain: { lo: 0, hi: { day: 600, month: 4000 }, z: 5, flat: { day: 3, month: 3 }, maxLin: { day: 0, month: 0 }, rMin: 0.4, block: { day: 1, month: 1 }, maxGap: { day: 60, month: 6 } },
  flow: { lo: 0, hi: { day: '', month: '' }, z: 6, flat: { day: 7, month: 3 }, maxLin: { day: 5, month: 1 }, rMin: 0.6, block: { day: 3, month: 1 }, maxGap: { day: 60, month: 6 } },
  other: { lo: '', hi: { day: '', month: '' }, z: 5, flat: { day: 5, month: 3 }, maxLin: { day: 3, month: 1 }, rMin: 0.6, block: { day: 3, month: 1 }, maxGap: { day: 60, month: 6 } },
};
const S = { type: 'rain', tstep: 'auto', codes: '-999, -99.9, -9999, -99', lo: 0, hi: 600, z: 5, flat: 3, spike: 10, iso: 50, drop2: false, method: 'auto', maxLin: 0, rMin: 0.4, maxGap: 60, minYear: 25, hidePct: 10, block: 1, seed: 7 };
try { Object.assign(S, JSON.parse(localStorage.getItem('hydroGapFill') || '{}')) } catch (e) { }
const saveS = () => { try { localStorage.setItem('hydroGapFill', JSON.stringify(S)) } catch (e) { } };
function applyDefaults() { const d = DEF[S.type], st = D ? D.step : 'day'; Object.assign(S, { lo: d.lo, hi: d.hi[st], z: d.z, flat: d.flat[st], maxLin: d.maxLin[st], rMin: d.rMin, block: d.block[st], maxGap: d.maxGap[st] }); fillInputs() }

const FLAG = ['OK', 'Missing', 'Missing code', 'Below lowest', 'Above highest', 'Outlier', 'Repeated value', 'Spike', 'Isolated rain'];
const FCODE = { 0: 'O', 1: 'L', 2: 'C', 3: 'N', 4: 'I', 5: 'R', 9: 'M' };
const MNAME = { lin: 'Linear interpolation', clim: 'Long-term average', nr: 'Normal ratio', idw: 'Inverse distance', reg: 'Neighbour regression', auto: 'Automatic chain' };

let D = null, COORD = null, QC = null, RES = null, CONS = null, EVAL = null, DEC = new Map(), CUR = 0, VIEW = null;
const hid = el => !el.offsetParent || el.clientWidth < 60;
const steps = H.stepper($('#app'), $('#stepnav'), i => {
  if (i === 1) { runQC(); renderQC(); renderReview() }
  if (i === 2) { runQC(); runCons(); renderCons() }
  if (i === 3) { if (!RES) fillAll(); renderFill() }
  if (i === 5) writeReport();
});

/* ---------- time axis ---------- */
const keyOf = (step, y, m, d) => step === 'day' ? toDay(y, m, d) : y * 12 + (m - 1);
function label(i) { if (D.step === 'day') return iso(D.k0 + i); const k = D.k0 + i; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0') }
function build(map, step) {
  let lo = Infinity, hi = -Infinity; for (const a of map.values()) for (const [k] of a) { if (k < lo) lo = k; if (k > hi) hi = k }
  const n = hi - lo + 1; if (!(n > 0)) throw Error('No valid dates were found.'); if (n > 80000) throw Error('The date range is too long.');
  const year = new Int16Array(n), month = new Int8Array(n), season = new Int16Array(n);
  for (let i = 0; i < n; i++) { if (step === 'day') { const [y, m] = ymd(lo + i); year[i] = y; month[i] = m; season[i] = lo + i - toDay(y, 1, 1) } else { const k = lo + i; year[i] = Math.floor(k / 12); month[i] = k % 12 + 1; season[i] = k % 12 } }
  let dup = 0; const st = [];
  for (const [name, a] of map) { const raw = new Float64Array(n).fill(NaN), seen = new Uint8Array(n); for (const [k, v] of a) { const j = k - lo; if (seen[j] && isFinite(raw[j]) && isFinite(v)) dup++; seen[j] = 1; if (isFinite(v) || !isFinite(raw[j])) raw[j] = v } if (a.length) st.push({ name, raw }) }
  if (!st.length) throw Error('No station values were found.');
  return { step, k0: lo, n, year, month, season, st, dup };
}

/* ---------- reading files ---------- */
const num = v => { const x = parseFloat(String(v).replace(/,/g, '')); return isFinite(x) ? x : NaN };
function readSeries(t, agg, forced) {
  const { head, rows } = t, low = head.map(h => h.toLowerCase().trim());
  const fi = re => low.findIndex(h => re.test(h));
  const yi = fi(/^(year|yr|yyyy)$/), mi = fi(/^(month|mon|mm|mnth)$/), di = fi(/^(day|dd|dy)$/);
  const dayCols = low.map((h, i) => [h.match(/^(?:d|day ?)?([1-9]|[12]\d|3[01])$/), i]).filter(x => x[0]).map(x => [+x[0][1], x[1]]);
  const out = new Map(); const add = (s, k, v) => { if (!out.has(s)) out.set(s, []); out.get(s).push([k, v]) };
  let step = 'day', note = '';
  let sti = fi(/^(station|gauge|site) ?name$/); if (sti < 0) sti = fi(/^(station|gauge|site)( ?(code|id|no\.?|number))?$|^id$/);
  if (dayCols.length >= 28 && yi >= 0 && mi >= 0) {
    note = 'IMD day-column layout';
    for (const r of rows) { const y = +r[yi], m = +r[mi]; if (!(y > 1700 && m >= 1 && m <= 12)) continue; const s = sti >= 0 ? r[sti] : (t.name || 'Station').replace(/\.\w+$/, ''); for (const [d, j] of dayCols) { if (d > new Date(Date.UTC(y, m, 0)).getUTCDate()) continue; add(s, toDay(y, m, d), num(r[j])) } }
    return { out, step: 'day', note };
  }
  let dti = fi(/date|time/); const used = new Set([yi, mi, di, dti, sti].filter(i => i >= 0));
  let getKey;
  if (dti >= 0) {
    const ds = rows.slice(0, 400).map(r => parseDate(r[dti])).filter(isFinite).sort((a, b) => a - b);
    const monthly = ds.length > 2 && ds.every(d => ymd(d)[2] === 1) && med(ds.slice(1).map((d, i) => d - ds[i]).filter(g => g > 0)) >= 27;
    step = forced !== 'auto' ? forced : monthly ? 'month' : 'day';
    getKey = r => { const d = parseDate(r[dti]); if (!isFinite(d)) return NaN; const [y, m, dd] = ymd(d); return keyOf(step, y, m, dd) };
  } else if (yi >= 0 && mi >= 0) {
    step = forced !== 'auto' ? forced : di >= 0 ? 'day' : 'month';
    getKey = r => { const y = +r[yi], m = +r[mi], d = di >= 0 ? +r[di] : 1; return y && m && d ? keyOf(step, y, m, d) : NaN };
  } else if (!isNaN(parseDate(rows[0] && rows[0][0]))) { dti = 0; used.add(0); return readSeries({ ...t, head: ['date', ...head.slice(1)] }, agg, forced) }
  else throw Error('No date column was found. Use a “date” column, or year, month (and day) columns.');
  const skip = /(lat|lon|long|elev|altitude|area|code|^id$|district|state|basin|river|tehsil|block|unit|type)/;
  if (sti >= 0) {
    const cand = head.map((h, i) => i).filter(i => !used.has(i) && !skip.test(low[i]) && rows.slice(0, 200).some(r => isFinite(num(r[i]))));
    const vi = cand.find(i => /(value|discharge|flow|rain|precip|level|data|q)/.test(low[i])) ?? cand[0];
    if (vi === undefined) throw Error('A station column was found but no value column.');
    note = 'long layout (station, date, value)';
    const acc = new Map();
    for (const r of rows) { const k = getKey(r); if (!isFinite(k)) continue; const s = String(r[sti]).trim() || 'Station'; const v = num(r[vi]); const key = s + '\u0001' + k; if (!acc.has(key)) acc.set(key, [s, k, [], 0]); const e = acc.get(key); e[3]++; if (isFinite(v)) e[2].push(v) }
    let multi = 0; for (const [, [s, k, vs, c]] of acc) { if (c > 1) multi++; add(s, k, vs.length ? (agg === 'sum' ? vs.reduce((p, q) => p + q, 0) : mean(vs)) : NaN) }
    if (multi) note += `; several readings per ${step === 'day' ? 'day' : 'month'} were ${agg === 'sum' ? 'added' : 'averaged'} (${multi} times)`;
  } else {
    const cols = head.map((h, i) => i).filter(i => !used.has(i) && !/^(unnamed|index)/.test(low[i]) && !/(lat|lon|elev)/.test(low[i]) && rows.slice(0, 500).some(r => isFinite(num(r[i]))));
    if (!cols.length) throw Error('No station columns were found.');
    note = 'wide layout (one column per station)';
    for (const r of rows) { const k = getKey(r); if (!isFinite(k)) continue; for (const i of cols) add(head[i] || 'Column ' + (i + 1), k, num(r[i])) }
  }
  return { out, step, note };
}
async function loadFiles(files) {
  const st = $('#status'); st.className = 'status'; st.textContent = 'Reading…';
  try {
    const map = new Map(); let step = null; const notes = [];
    for (const f of files) {
      const t = await H.readTable(f); const r = readSeries(t, S.type === 'rain' ? 'sum' : 'mean', S.tstep);
      if (step && r.step !== step) throw Error('The files mix daily and monthly data. Load them separately.'); step = r.step; notes.push(f.name + ': ' + r.note);
      for (const [s, a] of r.out) { const key = map.has(s) ? s + ' (' + f.name.replace(/\.\w+$/, '') + ')' : s; map.set(key, a) }
    }
    onData(build(map, step), files.length + ' file' + (files.length > 1 ? 's' : ''), notes.join('. '));
  } catch (e) { st.className = 'status err'; st.textContent = e.message }
}
H.wireDrop($('#drop'), $('#file'), loadFiles);
H.wireDrop($('#dropC'), $('#fileC'), async files => {
  const st = $('#statusC'); st.className = 'status';
  try {
    const { head, rows } = await H.readTable(files[0]), low = head.map(h => h.toLowerCase());
    const si = Math.max(0, low.findIndex(h => /station|gauge|site|name|id/.test(h))), la = low.findIndex(h => /^lat/.test(h)), lo = low.findIndex(h => /^(lon|lng|long)/.test(h));
    if (la < 0 || lo < 0) throw Error('The file needs latitude and longitude columns.');
    COORD = new Map(); for (const r of rows) { const k = String(r[si]).trim(), a = +r[la], b = +r[lo]; if (k && isFinite(a) && isFinite(b)) COORD.set(k, [a, b]) }
    st.textContent = COORD.size + ' locations loaded' + (D ? '; ' + D.st.filter(s => COORD.has(s.name)).length + ' of ' + D.st.length + ' stations matched.' : '.'); RES = null; EVAL = null;
  } catch (e) { st.className = 'status err'; st.textContent = e.message }
});

/* ---------- examples (synthetic, with planted errors) ---------- */
function exRainMap() {
  const R = rng(3), lo = toDay(2001, 1, 1), n = toDay(2012, 12, 31) - lo + 1, names = ['Station A', 'Station B', 'Station C', 'Station D', 'Station E'], k = [1.2, 1, 0.8, 1.1, 0.6], map = new Map(names.map(x => [x, []]));
  for (let i = 0; i < n; i++) {
    const [y, m] = ymd(lo + i), mon = m >= 6 && m <= 9, p = mon ? 0.8 : (m === 10 || m === 11) ? 0.25 : 0.04, wet = R() < p, base = wet ? -Math.log(R()) * (mon ? 22 : 8) : 0;
    names.forEach((nm, j) => { let v = wet && R() < 0.85 ? Math.max(0, base * k[j] * Math.exp((R() - 0.5))) : (R() < 0.02 ? R() * 3 : 0); if (nm === 'Station D' && y >= 2008) v *= 0.72; map.get(nm).push([lo + i, +v.toFixed(1)]) });
  }
  const put = (nm, a, b, v) => { const arr = map.get(nm); for (let i = a; i <= b; i++) arr[i][1] = v };
  put('Station B', 800, 1100, NaN); put('Station C', 2000, 2060, NaN); put('Station D', 3100, 3500, NaN); put('Station A', 4000, 4030, NaN); put('Station E', 150, 151, -999);
  map.get('Station C')[1500][1] = 920; map.get('Station A')[200][1] = -5; put('Station D', 1300, 1306, 12.4); map.get('Station E')[50][1] = 140;
  return map;
}
function exFlowMap() {
  const R = rng(5), lo = toDay(2003, 6, 1), n = toDay(2013, 5, 31) - lo + 1, names = ['Upstream gauge', 'Middle gauge', 'Downstream gauge'], sc = [0.35, 0.7, 1], map = new Map(names.map(x => [x, []])); let q = 20;
  for (let i = 0; i < n; i++) { const m = ymd(lo + i)[1], p = m >= 6 && m <= 9 ? 0.55 : 0.05, r = R() < p ? -Math.log(R()) * (m >= 6 && m <= 9 ? 80 : 15) : 0; q = Math.max(0.3, q - 0.03 * Math.pow(q, 1.3) + r); names.forEach((nm, j) => map.get(nm).push([lo + i, +(q * sc[j] * Math.exp(0.12 * (R() - 0.5))).toFixed(2)])) }
  const put = (nm, a, b, v) => { const arr = map.get(nm); for (let i = a; i <= b; i++) arr[i][1] = v };
  put('Middle gauge', 400, 403, NaN); put('Middle gauge', 1200, 1420, NaN); put('Downstream gauge', 2500, 2510, NaN); put('Upstream gauge', 3000, 3002, -999);
  map.get('Downstream gauge')[1800][1] = +(map.get('Downstream gauge')[1800][1] * 25).toFixed(2); put('Upstream gauge', 2200, 2212, 4.44);
  return map;
}
function exMonthlyMap() {
  const dm = exRainMap(), out = new Map();
  for (const [s, a] of dm) { const acc = new Map(); for (const [d, v] of a) { const [y, m] = ymd(d); const k = y * 12 + m - 1; if (!acc.has(k)) acc.set(k, [0, 0, 0]); const e = acc.get(k); e[2]++; if (isFinite(v) && v >= 0) { e[0] += v; e[1]++ } } out.set(s, [...acc].map(([k, [sum, c, tot]]) => [k, c / tot >= 0.9 ? +(sum * tot / c).toFixed(1) : NaN])) }
  out.get('Station A')[30][1] = 9999; out.get('Station C')[70][1] = NaN; out.get('Station C')[71][1] = NaN;
  return out;
}
const mapToWide = (map, step) => { const keys = [...new Set([...map.values()].flatMap(a => a.map(x => x[0])))].sort((a, b) => a - b); const names = [...map.keys()]; const idx = names.map(n => new Map(map.get(n))); const lab = k => step === 'day' ? iso(k) : Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); return toCSV([['Date', ...names], ...keys.map(k => [lab(k), ...idx.map(m => { const v = m.get(k); return v === undefined || isNaN(v) ? '' : v })])]) };
function imdText() { const a = exRainMap().get('Station A'), rows = [['Station', 'Year', 'Month', ...Array.from({ length: 31 }, (_, i) => String(i + 1))]], g = new Map(); for (const [d, v] of a) { const [y, m, dd] = ymd(d); const k = y + '-' + m; if (!g.has(k)) g.set(k, ['Station A', y, m, ...Array(31).fill('')]); g.get(k)[2 + dd] = isNaN(v) ? '' : v } return toCSV([...rows, ...g.values()]) }
window.GAP_EXAMPLES = () => ({ rain: mapToWide(exRainMap(), 'day'), flow: mapToWide(exFlowMap(), 'day'), month: mapToWide(exMonthlyMap(), 'month'), imd: imdText(), loc: 'Station,Latitude,Longitude\nStation A,13.10,75.20\nStation B,13.30,75.10\nStation C,12.90,75.40\nStation D,13.20,75.50\nStation E,12.70,75.00\n' });
const EXLOC = () => new Map([['Station A', [13.1, 75.2]], ['Station B', [13.3, 75.1]], ['Station C', [12.9, 75.4]], ['Station D', [13.2, 75.5]], ['Station E', [12.7, 75]]]);
$('#exR').onclick = () => { setType('rain'); COORD = EXLOC(); $('#statusC').textContent = 'Example locations loaded (made up).'; onData(build(exRainMap(), 'day'), 'Example daily rainfall (synthetic)', 'Planted errors: a −999 code, a negative value, a 920 mm day, a stuck week, an isolated storm, and a gauge (Station D) that reads lower from 2008.') };
$('#exQ').onclick = () => { setType('flow'); COORD = null; $('#statusC').textContent = ''; onData(build(exFlowMap(), 'day'), 'Example daily streamflow (synthetic)', 'Planted errors: a −999 code, a spike 25 times the normal flow and a stuck gauge.') };
$('#exM').onclick = () => { setType('rain'); COORD = EXLOC(); onData(build(exMonthlyMap(), 'month'), 'Example monthly rainfall (synthetic)', 'Planted errors: an impossible 9999 mm month.') };
$('#exI').onclick = () => { setType('rain'); COORD = null; const r = readSeries({ ...H.parseCSV(imdText()), name: 'IMD example' }, 'sum', 'auto'); onData(build(r.out, r.step), 'Example IMD day-column file (synthetic)', 'Read as ' + r.note + '.') };

/* ---------- controls ---------- */
function setType(t) { S.type = t; $$('#type button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === t)); applyDefaults(); saveS() }
$('#type').onclick = e => { const b = e.target.closest('button'); if (!b) return; setType(b.dataset.k); if (D) { DEC.clear(); RES = null; EVAL = null; CONS = null; runQC(); paintLoad() } };
$('#tstep').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tstep = b.dataset.k; $$('#tstep button').forEach(x => x.setAttribute('aria-pressed', x.dataset.k === S.tstep)); saveS() };
$$('#tstep button').forEach(x => x.setAttribute('aria-pressed', x.dataset.k === S.tstep)); $$('#type button').forEach(b => b.setAttribute('aria-pressed', b.dataset.k === S.type));
const FIELDS = ['codes', 'lo', 'hi', 'z', 'flat', 'spike', 'iso', 'method', 'maxLin', 'rMin', 'maxGap', 'minYear', 'hidePct', 'block', 'seed'];
function fillInputs() { for (const id of FIELDS) $('#' + id).value = S[id]; $('#drop2').checked = S.drop2; hints() }
for (const id of FIELDS) {
  const el = $('#' + id); el.addEventListener('change', () => {
    let v = el.value; if (el.type === 'number') { if (v === '' && (id === 'lo' || id === 'hi')) v = ''; else { v = +v; if (!isFinite(v)) { el.value = S[id]; return } } }
    S[id] = v; saveS(); hints();
    if (['codes', 'lo', 'hi', 'z', 'flat', 'spike', 'iso'].includes(id) && D) { runQC(); renderQC(); renderReview(); RES = null; CONS = null }
    if (['method', 'maxLin', 'rMin', 'maxGap', 'minYear'].includes(id)) RES = null;
  });
}
$('#drop2').onchange = e => { S.drop2 = e.target.checked; DEC.clear(); saveS(); if (D) { runQC(); renderQC(); renderReview(); RES = null; CONS = null } };
$('#resetRules').onclick = () => { applyDefaults(); S.codes = '-999, -99.9, -9999, -99'; S.drop2 = false; DEC.clear(); fillInputs(); saveS(); if (D) { runQC(); renderQC(); renderReview(); RES = null } };
function hints() {
  const daily = !D || D.step === 'day';
  $('#spikeBox').style.visibility = S.type === 'flow' && daily ? '' : 'hidden'; $('#isoBox').style.visibility = S.type === 'rain' && daily ? '' : 'hidden';
  for (const o of $('#method').options) o.disabled = (o.value === 'nr' && S.type !== 'rain');
  if ($('#method').selectedOptions[0] && $('#method').selectedOptions[0].disabled) { $('#method').value = 'auto'; S.method = 'auto' }
  $('#chainHint').textContent = S.type === 'rain' ? 'Rain: normal ratio from the best neighbours → regression with the best neighbour → long-term average for that date.' : 'Flow and other data: regression with the best neighbour → linear interpolation of short gaps → long-term average for that date.';
}
fillInputs();

/* ---------- load step display ---------- */
function onData(d, title, note) {
  D = d; CUR = 0; RES = null; EVAL = null; CONS = null; DEC.clear(); VIEW = null; applyDefaults();
  const st = $('#status'); st.className = 'status';
  st.innerHTML = `<b>${esc(title)}</b>: ${d.st.length} station${d.st.length > 1 ? 's' : ''}, ${d.step === 'day' ? 'daily' : 'monthly'} data from ${label0()} to ${label(d.n - 1)}.` + (note ? ' ' + esc(note) : '') + (d.dup ? ` ${d.dup} repeated dates found; the last value was kept.` : '');
  const opts = d.st.map((s, i) => `<option value="${i}">${esc(s.name)}</option>`).join('');
  $('#stSel').innerHTML = opts; $('#dmSt').innerHTML = opts; $('#rvSt').innerHTML = '<option value="all">All stations</option>' + opts;
  let o = '<option value="all">All years</option>'; for (let y = d.year[0]; y <= d.year[d.n - 1]; y++) o += `<option value="${y}">${y}</option>`; $('#yrSel').innerHTML = o;
  runQC(); paintLoad(); $('#next1').disabled = false; steps.reset(); steps.open(1);
}
const label0 = () => label(0);
function paintLoad() {
  let miss = 0, tot = D.n * D.st.length; D.st.forEach(s => { for (const v of s.raw) if (!isFinite(v)) miss++ });
  $('#tiles1').innerHTML = [['Stations', D.st.length], ['Time step', D.step === 'day' ? 'Daily' : 'Monthly'], ['Period', D.year[0] + '–' + D.year[D.n - 1]], ['Blank or missing', (100 * miss / tot).toFixed(1) + '%']].map(t => `<div class="tile"><div class="k">${t[0]}</div><div class="v">${t[1]}</div></div>`).join('');
  drawHeat($('#fHeat1'), 'before');
}

/* ---------- quality checks ---------- */
const isRemoved = (s, t, F) => { if (F < 4) return F !== 0; const d = DEC.get(s + '|' + t); if (d) return d === 'remove'; return F === 4 ? true : S.drop2 };
function runQC() {
  if (!D) return; const codes = String(S.codes).split(/[,;\s]+/).filter(Boolean).map(Number).filter(isFinite), n = D.n, typ = S.type, lo = S.lo === '' ? -Infinity : +S.lo, hi = S.hi === '' ? Infinity : +S.hi, daily = D.step === 'day';
  QC = D.st.map(s => {
    const x = s.raw, F = new Uint8Array(n);
    for (let t = 0; t < n; t++) { const v = x[t]; if (!isFinite(v)) F[t] = 1; else if (codes.some(c => Math.abs(v - c) < 1e-9)) F[t] = 2; else if (v < lo) F[t] = 3; else if (v > hi) F[t] = 4 }
    const tr = v => typ === 'other' ? v : Math.log(v + (daily ? 0.01 : 0.1));
    for (let m = 1; m <= 12; m++) {
      const idx = []; for (let t = 0; t < n; t++) if (D.month[t] === m && F[t] === 0 && (typ !== 'rain' || x[t] > 0.1)) idx.push(t); if (idx.length < (daily ? 20 : 6)) continue;
      const vals = idx.map(t => tr(x[t])), md = med(vals), mad = 1.4826 * med(vals.map(v => Math.abs(v - md))); if (!(mad > 0)) continue;
      for (const t of idx) { const z = (tr(x[t]) - md) / mad; if (typ === 'other' ? Math.abs(z) > S.z : z > S.z) F[t] = 5 }
    }
    for (let t = 0; t < n;) { if ((F[t] !== 0 && F[t] !== 5) || (typ !== 'other' && x[t] === 0)) { t++; continue } let e = t; while (e + 1 < n && (F[e + 1] === 0 || F[e + 1] === 5) && x[e + 1] === x[t]) e++; if (e - t + 1 >= S.flat) for (let k = t; k <= e; k++) F[k] = 6; t = e + 1 }
    if (typ === 'flow' && daily) for (let t = 1; t < n - 1; t++) { if (F[t] !== 0 || F[t - 1] > 0 && F[t - 1] < 5 || F[t + 1] > 0 && F[t + 1] < 5) continue; const nb = Math.max(x[t - 1], x[t + 1]); if (nb > 0 && x[t] > S.spike * nb) F[t] = 7 }
    return { F };
  });
  if (typ === 'rain' && daily && D.st.length >= 3) for (let t = 0; t < n; t++) for (let i = 0; i < D.st.length; i++) {
    const v = D.st[i].raw[t]; if ((QC[i].F[t] !== 0 && QC[i].F[t] !== 5) || !(v >= S.iso)) continue;
    let others = 0, dry = true; for (let j = 0; j < D.st.length; j++) { if (j === i || QC[j].F[t] !== 0) continue; others++; if (D.st[j].raw[t] >= 1) dry = false } if (others >= 2 && dry) QC[i].F[t] = 8;
  }
  QC.forEach((q, i) => { const x = D.st[i].raw; q.clean = new Float64Array(n); for (let t = 0; t < n; t++) q.clean[t] = isRemoved(i, t, q.F[t]) ? NaN : x[t] });
}
const COLS = () => [0, 1, 2, 3, 4, 5, 6, ...(S.type === 'flow' && D.step === 'day' ? [7] : []), ...(S.type === 'rain' && D.step === 'day' ? [8] : [])];
function renderQC() {
  if (!QC) return; const cols = COLS();
  $('#qcT').innerHTML = '<tr><th class="l">Station</th>' + cols.map(k => `<th>${k ? FLAG[k] : 'Valid'}</th>`).join('') + '<th>Removed</th></tr>' + QC.map((q, i) => { const c = new Array(9).fill(0); let rem = 0; for (let t = 0; t < D.n; t++) { c[q.F[t]]++; if (q.F[t] > 1 && isRemoved(i, t, q.F[t])) rem++ } return `<tr><td class="l">${esc(D.st[i].name)}</td>` + cols.map(k => `<td class="${k >= 2 && c[k] ? 'bad' : ''}">${c[k] || (k ? '' : 0)}</td>`).join('') + `<td>${rem || ''}</td></tr>` }).join('');
  const why = new Set(); QC.forEach(q => { for (const f of q.F) if (f >= 4) why.add(f) });
  const cur = $('#rvWhy').value; $('#rvWhy').innerHTML = '<option value="all">All reasons</option>' + [...why].sort().map(k => `<option value="${k}">${FLAG[k]}</option>`).join(''); if ([...$('#rvWhy').options].some(o => o.value === cur)) $('#rvWhy').value = cur;
}
let RVP = 0;
function reviewList() { const s = $('#rvSt').value, w = $('#rvWhy').value, L = []; QC.forEach((q, i) => { if (s !== 'all' && +s !== i) return; for (let t = 0; t < D.n; t++) { const f = q.F[t]; if (f >= 4 && (w === 'all' || +w === f)) L.push([i, t, f]) } }); return L }
function renderReview() {
  if (!QC) return; const L = reviewList(), per = 40, pages = Math.max(1, Math.ceil(L.length / per)); RVP = Math.min(RVP, pages - 1);
  $('#rvCount').textContent = L.length + ' flagged value' + (L.length === 1 ? '' : 's');
  $('#rvT').innerHTML = L.length ? '<tr><th class="l">Station</th><th class="l">Date</th><th>Value</th><th>Neighbours (median)</th><th class="l">Reason</th><th class="l">Decision</th></tr>' + L.slice(RVP * per, RVP * per + per).map(([i, t, f]) => {
    const nb = D.st.map((s, j) => j !== i && QC[j].F[t] === 0 ? s.raw[t] : NaN).filter(isFinite); const rem = isRemoved(i, t, f);
    return `<tr class="${rem ? '' : ''}"><td class="l">${esc(D.st[i].name)}</td><td class="l">${label(t)}</td><td class="bad">${fmt(D.st[i].raw[t], 4)}</td><td>${nb.length ? fmt(med(nb), 3) : '–'}</td><td class="l">${FLAG[f]}</td><td class="l"><div class="seg"><button data-k="${i}|${t}" data-d="keep" aria-pressed="${!rem}">Keep</button><button data-k="${i}|${t}" data-d="remove" aria-pressed="${rem}">Remove</button></div></td></tr>`;
  }).join('') : '<tr><td class="l">No values need review with these rules.</td></tr>';
  $('#rvPage').textContent = `Page ${RVP + 1} of ${pages}`; $('#rvPrev').disabled = RVP === 0; $('#rvNext').disabled = RVP >= pages - 1;
}
$('#rvT').onclick = e => { const b = e.target.closest('button[data-k]'); if (!b) return; DEC.set(b.dataset.k, b.dataset.d); afterDecision() };
function afterDecision() { RES = null; CONS = null; QC.forEach((q, i) => { const x = D.st[i].raw; for (let t = 0; t < D.n; t++) q.clean[t] = isRemoved(i, t, q.F[t]) ? NaN : x[t] }); renderQC(); renderReview() }
$('#keepAll').onclick = () => { for (const [i, t] of reviewList()) DEC.set(i + '|' + t, 'keep'); afterDecision() };
$('#dropAll').onclick = () => { for (const [i, t] of reviewList()) DEC.set(i + '|' + t, 'remove'); afterDecision() };
$('#rvSt').onchange = $('#rvWhy').onchange = () => { RVP = 0; renderReview() };
$('#rvPrev').onclick = () => { RVP--; renderReview() }; $('#rvNext').onclick = () => { RVP++; renderReview() };

/* ---------- consistency: double mass, Pettitt, SNHT ---------- */
function annual(clean) {
  const ys = new Map(); for (let t = 0; t < D.n; t++) { const y = D.year[t]; if (!ys.has(y)) ys.set(y, [0, 0, 0]); const e = ys.get(y); e[2]++; if (isFinite(clean[t])) { e[0] += clean[t]; e[1]++ } }
  const per = D.step === 'day' ? 365.25 : 12, out = new Map();
  for (const [y, [s, c, tot]] of ys) if (tot >= per * 0.95 && c / tot >= 0.9) out.set(y, S.type === 'rain' ? s / c * tot : s / c);
  return out;
}
function pettitt(x) { const n = x.length; let K = 0, at = 0; for (let t = 0; t < n - 1; t++) { let U = 0; for (let i = 0; i <= t; i++) for (let j = t + 1; j < n; j++) U += Math.sign(x[i] - x[j]); if (Math.abs(U) > K) { K = Math.abs(U); at = t } } return { K, at, p: Math.min(1, 2 * Math.exp(-6 * K * K / (n ** 3 + n ** 2))) } }
function snhtT(x) { const n = x.length, m = mean(x), s = sd(x, m) || 1, z = x.map(v => (v - m) / s); let T0 = 0, at = 0, c = 0; const tot = z.reduce((a, b) => a + b, 0); for (let k = 1; k < n; k++) { c += z[k - 1]; const z1 = c / k, z2 = (tot - c) / (n - k), T = k * z1 * z1 + (n - k) * z2 * z2; if (T > T0) { T0 = T; at = k - 1 } } return { T0, at } }
const SNHT_CACHE = new Map();
function snhtP(n, T0) {
  if (!SNHT_CACHE.has(n)) { const R = rng(99 + n), sims = []; for (let r = 0; r < 2000; r++) { const x = []; for (let i = 0; i < n; i++) { let u = 0; while (!u) u = R(); x.push(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R())) } sims.push(snhtT(x).T0) } SNHT_CACHE.set(n, sims) }
  const sims = SNHT_CACHE.get(n); return sims.filter(v => v >= T0).length / sims.length;
}
function runCons() {
  if (!D || !QC) return; const A = QC.map(q => annual(q.clean)); const single = D.st.length < 2; const LTM = A.map(a => a.size ? mean([...a.values()]) : NaN);
  CONS = D.st.map((s, i) => {
    const years = [...A[i].keys()].sort((a, b) => a - b), use = [], st = [], ref = [];
    const mi = mean([...A[i].values()]), add = S.type === 'other';
    for (const y of years) { const o = A.map((a, j) => j !== i && a.has(y) && LTM[j] ? (add ? a.get(y) - LTM[j] : a.get(y) / LTM[j]) : NaN).filter(isFinite); if (!single && !o.length) continue; use.push(y); st.push(A[i].get(y)); ref.push(single ? (add ? 0 : 1) : (add ? mi + med(o) : mi * med(o))) }
    const r = { name: s.name, years: use, st, ref, n: use.length };
    if (use.length < 8) return { ...r, note: 'Too few complete years (need 8).' };
    const ratio = st.map((v, k) => S.type === 'other' ? v - ref[k] : (ref[k] > 0 ? v / ref[k] : NaN)); if (ratio.some(v => !isFinite(v))) return { ...r, note: 'Neighbour totals are zero in some years.' };
    const P = pettitt(ratio), T = snhtT(ratio), sp = snhtP(ratio.length, T.T0);
    const verdict = P.p < 0.01 && sp < 0.01 ? 'Likely break' : (P.p < 0.05 || sp < 0.05) ? 'Possible break' : 'No clear break';
    const at = P.p <= sp ? P.at : T.at;
    return { ...r, ratio, P, T, sp, verdict, at, breakYear: use[at + 1] };
  });
}
function renderCons() {
  if (!CONS) return; const single = D.st.length < 2;
  $('#consNote').className = 'msg ' + (single ? 'warn' : 'ok');
  $('#consNote').textContent = single ? 'Only one station was loaded, so it cannot be compared with neighbours. The tests below look at its own yearly values, which can also change naturally.' : `Each station is compared with a reference built from the other stations: each neighbour is scaled by its own long-term mean and the median is taken, so one faulty neighbour cannot distort the reference. Only years with at least 90% data are used. ${S.type === 'rain' ? 'Yearly totals' : 'Yearly means'} are used.`;
  $('#consT').innerHTML = '<tr><th class="l">Station</th><th>Years used</th><th>Pettitt break after</th><th>Pettitt p</th><th>SNHT break after</th><th>SNHT p</th><th class="l">Result</th></tr>' + CONS.map(c => c.note ? `<tr><td class="l">${esc(c.name)}</td><td>${c.n}</td><td colspan="4"></td><td class="l">${esc(c.note)}</td></tr>` :
    `<tr class="click" data-i="${CONS.indexOf(c)}"><td class="l">${esc(c.name)}</td><td>${c.n}</td><td>${c.years[c.P.at]}</td><td class="${c.P.p < 0.05 ? 'bad' : ''}">${fmt(c.P.p, 2)}</td><td>${c.years[c.T.at]}</td><td class="${c.sp < 0.05 ? 'bad' : ''}">${c.sp < 0.001 ? '< 0.001' : fmt(c.sp, 2)}</td><td class="l">${c.verdict === 'No clear break' ? 'No clear break' : `<span class="tag bad">${c.verdict}</span> around ${c.breakYear}`}</td></tr>`).join('');
  const firstBad = CONS.findIndex(c => c.verdict && c.verdict !== 'No clear break'); if (firstBad >= 0 && !renderCons.done) { $('#dmSt').value = firstBad; renderCons.done = true }
  drawDM(); drawRatio();
}
$('#consT').onclick = e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; $('#dmSt').value = tr.dataset.i; drawDM(); drawRatio() };
$('#dmSt').onchange = () => { drawDM(); drawRatio() };
function drawDM() {
  const el = $('#fDM'); if (hid(el)) return; if (!CONS) return empty(el, 'Load data first.'); const c = CONS[+$('#dmSt').value || 0];
  if (!c || c.n < 3) return empty(el, 'Not enough complete years for this station.');
  $('#dmTitle').textContent = 'Double mass curve: ' + c.name;
  const cx = [], cy = []; let a = 0, b = 0; c.years.forEach((y, k) => { a += c.ref[k]; b += c.st[k]; cx.push(a); cy.push(b) });
  const W = el.clientWidth, Hh = el.clientHeight, m = { l: 74, r: 16, t: 14, b: 50 };
  const A = axes(W, Hh, m, { min: 0, max: cx[cx.length - 1] * 1.04 }, { min: 0, max: cy[cy.length - 1] * 1.06 }, D.st.length < 2 ? 'Cumulative years' : 'Cumulative reference (neighbours)', 'Cumulative ' + c.name, 'cD');
  const sl = cy[cy.length - 1] / cx[cx.length - 1]; let g = `<line x1="${A.sx(0)}" y1="${A.sy(0)}" x2="${A.sx(cx[cx.length - 1])}" y2="${A.sy(sl * cx[cx.length - 1])}" stroke="#888" stroke-dasharray="6 4"/>`;
  g += `<path d="${cx.map((v, k) => (k ? 'L' : 'M') + A.sx(v).toFixed(1) + ',' + A.sy(cy[k]).toFixed(1)).join('')}" fill="none" stroke="${COL.data}" stroke-width="1.6"/>`;
  cx.forEach((v, k) => { g += `<circle cx="${A.sx(v).toFixed(1)}" cy="${A.sy(cy[k]).toFixed(1)}" r="3.5" fill="${COL.data}"/>` });
  if (c.verdict && c.verdict !== 'No clear break') { const k = c.at, x = A.sx(cx[k]); g += `<line x1="${x}" x2="${x}" y1="${m.t}" y2="${Hh - m.b}" stroke="${COL.bad}" stroke-width="1.6"/><text x="${x + 6}" y="${m.t + 16}" fill="${COL.bad}" font-size="14">after ${c.years[k]}</text>` }
  const step = Math.max(1, Math.ceil(c.years.length / 8)); c.years.forEach((y, k) => { if (k % step === 0) g += `<text x="${(A.sx(cx[k]) + 5).toFixed(1)}" y="${(A.sy(cy[k]) - 6).toFixed(1)}" font-size="11" fill="#555">${y}</text>` });
  el.innerHTML = svgWrap(W, Hh, A.clip + A.g + `<g clip-path="url(#cD)">${g}</g>`);
}
function drawRatio() {
  const el = $('#fRatio'); if (hid(el)) return; if (!CONS) return empty(el, 'Load data first.'); const c = CONS[+$('#dmSt').value || 0];
  if (!c || !c.ratio) return empty(el, c && c.note ? c.note : 'Not enough years.');
  const W = el.clientWidth, Hh = el.clientHeight, m = { l: 64, r: 14, t: 14, b: 50 }, r = c.ratio, lo = Math.min(...r), hi = Math.max(...r), pd = (hi - lo) * 0.15 || 0.1;
  const y0 = c.years[0] - 0.7, y1 = c.years[c.years.length - 1] + 0.7;
  const A = axes(W, Hh, m, { min: y0, max: y1, ticks: H.niceTicks(c.years[0], c.years[c.years.length - 1], W < 480 ? 4 : 7).filter(v => Number.isInteger(v)).map(v => [v, String(v)]) }, { min: Math.min(0, lo - pd), max: hi + pd }, 'Year', S.type === 'other' ? 'Station − neighbours' : 'Station ÷ neighbours', 'cRa');
  const bw = Math.max(2, (A.sx(1) - A.sx(0)) * 0.7); let g = '';
  r.forEach((v, k) => { const x = A.sx(c.years[k]) - bw / 2, y = A.sy(Math.max(v, 0)), h = Math.abs(A.sy(0) - A.sy(v)); g += `<rect x="${x.toFixed(1)}" y="${Math.min(y, A.sy(0)).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${COL.data}" fill-opacity=".8"/>` });
  if (c.verdict !== 'No clear break') { const k = c.at, m1 = mean(r.slice(0, k + 1)), m2 = mean(r.slice(k + 1)); g += `<line x1="${A.sx(y0)}" x2="${A.sx(c.years[k] + 0.5)}" y1="${A.sy(m1)}" y2="${A.sy(m1)}" stroke="${COL.bad}" stroke-width="2"/><line x1="${A.sx(c.years[k] + 0.5)}" x2="${A.sx(y1)}" y1="${A.sy(m2)}" y2="${A.sy(m2)}" stroke="${COL.bad}" stroke-width="2"/>` }
  el.innerHTML = svgWrap(W, Hh, A.clip + A.g + `<g clip-path="url(#cRa)">${g}</g>`);
}

/* ---------- filling ---------- */
function pairStat(y, x, typ) {
  const X = [], Y = []; for (let t = 0; t < y.length; t++) if (isFinite(y[t]) && isFinite(x[t])) { X.push(x[t]); Y.push(y[t]) } const n = X.length; if (n < (D.step === 'day' ? 60 : 24)) return null;
  const tf = typ === 'flow' ? v => Math.log(Math.max(v, 0) + 1e-3) : v => v, a = X.map(tf), b = Y.map(tf); const ma = mean(a), mb = mean(b); let c = 0, va = 0, vb = 0; for (let i = 0; i < n; i++) { c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2 }
  const r = va && vb ? c / Math.sqrt(va * vb) : NaN; if (typ === 'rain') { const sx = X.reduce((p, v) => p + v, 0), sy = Y.reduce((p, v) => p + v, 0); return { r, k: sx > 0 ? sy / sx : NaN } } const sl = va ? c / va : 0; return { r, a: mb - sl * ma, b: sl };
}
function hav(a, b) { const R = 6371, r = Math.PI / 180, dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)) }
const chain = m => m !== 'auto' ? [m] : S.type === 'rain' ? ['nr', 'reg', 'clim'] : ['reg', 'lin', 'clim'];
function fillStation(i, xi, methods, clean, allowed) {
  const n = D.n, typ = S.type, out = Float64Array.from(xi), code = new Uint8Array(n); for (let t = 0; t < n; t++) code[t] = isFinite(xi[t]) ? 0 : 9;
  const can = t => code[t] === 9 && (!allowed || allowed[t]);
  const valid = []; for (let t = 0; t < n; t++) if (isFinite(xi[t])) valid.push(xi[t]); if (!valid.length) return { out, code }; const mi = mean(valid);
  let nb = null; const neigh = () => { if (nb) return nb; nb = clean.map((c, j) => { if (j === i) return null; const ps = pairStat(xi, c, typ); if (!ps || !isFinite(ps.r)) return null; const v = []; for (const q of c) if (isFinite(q)) v.push(q); return { j, c, ...ps, mean: v.length ? mean(v) : NaN } }).filter(Boolean).sort((a, b) => b.r - a.r); return nb };
  const pos = v => typ === 'other' ? v : Math.max(0, v);
  for (const m of methods) {
    if (m === 'lin') { if (S.maxLin < 1) continue; for (let t = 0; t < n;) { if (code[t] !== 9) { t++; continue } let e = t; while (e + 1 < n && code[e + 1] === 9) e++; const L = e - t + 1; if (t > 0 && e < n - 1 && L <= S.maxLin && isFinite(out[t - 1]) && isFinite(out[e + 1])) for (let k = t; k <= e; k++) if (!allowed || allowed[k]) { out[k] = out[t - 1] + (out[e + 1] - out[t - 1]) * (k - t + 1) / (L + 1); code[k] = 1 } t = e + 1 } }
    else if (m === 'reg') { const N = neigh().filter(o => o.r >= S.rMin); if (!N.length) continue; for (let t = 0; t < n; t++) { if (!can(t)) continue; for (const o of N) { const v = o.c[t]; if (!isFinite(v)) continue; out[t] = pos(typ === 'rain' ? o.k * v : typ === 'flow' ? Math.exp(o.a + o.b * Math.log(Math.max(v, 0) + 1e-3)) - 1e-3 : o.a + o.b * v); code[t] = 5; break } } }
    else if (m === 'nr') { const N = neigh().filter(o => o.r > 0 && o.mean > 0); if (!N.length) continue; for (let t = 0; t < n; t++) { if (!can(t)) continue; let s = 0, k = 0; for (const o of N) { const v = o.c[t]; if (!isFinite(v)) continue; s += mi / o.mean * v; if (++k >= 4) break } if (k) { out[t] = pos(s / k); code[t] = 3 } } }
    else if (m === 'idw') { if (!COORD) continue; const me = COORD.get(D.st[i].name); if (!me) continue; const N = clean.map((c, j) => { const p = j !== i && COORD.get(D.st[j].name); return p ? { c, d: Math.max(0.1, hav(me, p)) } : null }).filter(Boolean).sort((a, b) => a.d - b.d); if (!N.length) continue; for (let t = 0; t < n; t++) { if (!can(t)) continue; let s = 0, w = 0, k = 0; for (const o of N) { const v = o.c[t]; if (!isFinite(v)) continue; const ww = 1 / (o.d * o.d); s += ww * v; w += ww; if (++k >= 4) break } if (k) { out[t] = pos(s / w); code[t] = 4 } } }
    else if (m === 'clim') { const L = D.step === 'day' ? 367 : 12, W = D.step === 'day' ? 7 : 0, sum = new Float64Array(L), cnt = new Float64Array(L); for (let t = 0; t < n; t++) if (isFinite(xi[t])) { sum[D.season[t]] += xi[t]; cnt[D.season[t]]++ } const per = D.step === 'day' ? 366 : 12; const cl = new Float64Array(L).fill(NaN); for (let d = 0; d < per; d++) { let s = 0, c = 0; for (let k = -W; k <= W; k++) { const q = (d + k + per) % per; s += sum[q]; c += cnt[q] } if (c) cl[d] = s / c } for (let t = 0; t < n; t++) if (can(t) && isFinite(cl[D.season[t]])) { out[t] = cl[D.season[t]]; code[t] = 2 } }
  }
  return { out, code };
}
function allowedMask(xi) {
  const n = D.n, a = new Uint8Array(n).fill(1);
  if (S.maxGap > 0) for (let t = 0; t < n;) { if (isFinite(xi[t])) { t++; continue } let e = t; while (e + 1 < n && !isFinite(xi[e + 1])) e++; if (e - t + 1 > S.maxGap) for (let k = t; k <= e; k++) a[k] = 0; t = e + 1 }
  if (S.minYear > 0) { const ys = new Map(); for (let t = 0; t < n; t++) { const y = D.year[t]; if (!ys.has(y)) ys.set(y, [0, 0]); const e = ys.get(y); e[1]++; if (isFinite(xi[t])) e[0]++ } for (let t = 0; t < n; t++) { const e = ys.get(D.year[t]); if (100 * e[0] / e[1] < S.minYear) a[t] = 0 } }
  return a;
}
function fillAll() { if (!D) return; if (!QC) runQC(); const clean = QC.map(q => q.clean); RES = D.st.map((s, i) => fillStation(i, clean[i], chain(S.method), clean, allowedMask(clean[i]))); $('#next4').disabled = false; steps.open(4); EVAL = null }
$('#go').onclick = () => { fillAll(); VIEW = null; renderFill() };
function renderFill() {
  if (!RES) return; const n = D.n * D.st.length; let before = 0, filled = 0, after = 0; const by = {};
  RES.forEach((r, i) => { for (let t = 0; t < D.n; t++) { if (!isFinite(QC[i].clean[t])) before++; if (r.code[t] === 9) after++; else if (r.code[t]) { filled++; by[r.code[t]] = (by[r.code[t]] || 0) + 1 } } });
  const mix = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([c, k]) => ({ 1: 'Interpolation', 2: 'Long-term average', 3: 'Normal ratio', 4: 'Inverse distance', 5: 'Regression' })[c] + ' ' + k).join(' · ');
  $('#tiles4').innerHTML = [['Missing before', (100 * before / n).toFixed(1) + '%'], ['Values filled', filled.toLocaleString(), 1], ['Still missing', (100 * after / n).toFixed(1) + '%'], ['How they were filled', mix || '–']].map(t => `<div class="tile${t[2] ? ' pick' : ''}"><div class="k">${t[0]}</div><div class="v"${t[0].startsWith('How') ? ' style="font-size:16px;white-space:normal"' : ''}>${t[1]}</div></div>`).join('');
  drawHeat($('#fHeat2'), 'after'); drawSer();
}

/* ---------- figures ---------- */
const shade = p => { if (p === null) return '#f1f1f1'; const st = [[0, [192, 57, 43]], [0.5, [232, 200, 190]], [0.8, [168, 203, 224]], [1, [11, 79, 108]]]; let a = st[0], b = st[st.length - 1]; for (let k = 0; k < st.length - 1; k++) if (p >= st[k][0] && p <= st[k + 1][0]) { a = st[k]; b = st[k + 1]; break } const f = (p - a[0]) / ((b[0] - a[0]) || 1); return 'rgb(' + a[1].map((v, k) => Math.round(v + (b[1][k] - v) * f)).join(',') + ')' };
$$('.hmleg').forEach(el => el.innerHTML = [['0%', 0], ['50%', 0.5], ['80%', 0.8], ['100%', 1]].map(([l, p]) => `<span><i class="sq" style="background:${shade(p)}"></i>${l} of the year</span>`).join('') + '<span><i class="sq" style="background:#f1f1f1"></i>outside record</span>');
function drawHeat(el, mode) {
  if (hid(el)) return; if (!D || !QC) return empty(el, 'Load data first.');
  const y0 = D.year[0], y1 = D.year[D.n - 1], ny = y1 - y0 + 1, ns = D.st.length, W = el.clientWidth, lw = Math.min(170, W * 0.3), m = { l: lw, r: 10, t: 8, b: 44 }, rh = Math.max(16, Math.min(32, 300 / ns)), Hh = Math.round(m.t + m.b + rh * ns); el.style.minHeight = Hh + 'px';
  const cw = (W - m.l - m.r) / ny; let g = '';
  D.st.forEach((s, i) => {
    const tot = new Float64Array(ny), ok = new Float64Array(ny); for (let t = 0; t < D.n; t++) { const k = D.year[t] - y0; tot[k]++; if (mode === 'before' ? isFinite(QC[i].clean[t]) : (RES && RES[i].code[t] !== 9)) ok[k]++ }
    const y = m.t + i * rh; let nm = s.name; if (nm.length > 24) nm = nm.slice(0, 23) + '…'; g += `<text x="${m.l - 8}" y="${(y + rh / 2 + 5).toFixed(1)}" text-anchor="end" font-size="13">${esc(nm)}</text>`;
    for (let k = 0; k < ny; k++) g += `<rect x="${(m.l + k * cw + 0.5).toFixed(1)}" y="${(y + 1).toFixed(1)}" width="${Math.max(1, cw - 1).toFixed(1)}" height="${(rh - 2).toFixed(1)}" fill="${shade(tot[k] ? ok[k] / tot[k] : null)}"><title>${esc(s.name)} ${y0 + k}: ${tot[k] ? (100 * ok[k] / tot[k]).toFixed(0) : 0}%</title></rect>`;
  });
  const step = Math.ceil(ny / Math.max(2, Math.floor((W - m.l) / 42))); for (let k = 0; k < ny; k += step) g += `<text x="${(m.l + (k + 0.5) * cw).toFixed(1)}" y="${m.t + ns * rh + 18}" text-anchor="middle">${y0 + k}</text>`;
  g += `<text x="${(m.l + W - m.r) / 2}" y="${m.t + ns * rh + 38}" text-anchor="middle" font-weight="bold" font-size="16">Year</text>`; el.innerHTML = svgWrap(W, Hh, g);
}
function path(arr, i0, i1, sx, sy, mask) {
  const N = i1 - i0 + 1, pw = Math.max(1, Math.floor(sx(i1) - sx(i0))); let d = '', pen = false; const ok = t => isFinite(arr[t]) && mask(t);
  if (N > pw * 2) { const bk = N / pw; for (let p = 0; p < pw; p++) { const a = Math.floor(i0 + p * bk), b = Math.min(i1, Math.floor(i0 + (p + 1) * bk)); let mn = Infinity, mx = -Infinity; for (let t = a; t <= b; t++) if (ok(t)) { if (arr[t] < mn) mn = arr[t]; if (arr[t] > mx) mx = arr[t] } if (mn === Infinity) { pen = false; continue } const x = sx(a).toFixed(1); d += (pen ? 'L' : 'M') + x + ',' + sy(mx).toFixed(1) + 'L' + x + ',' + sy(mn).toFixed(1); pen = true } }
  else for (let t = i0; t <= i1; t++) { if (!ok(t)) { pen = false; continue } d += (pen ? 'L' : 'M') + sx(t).toFixed(1) + ',' + sy(arr[t]).toFixed(1); pen = true }
  return d;
}
let SER = null;
function drawSer() {
  const el = $('#fSer'); if (hid(el)) return; if (!RES) return empty(el, 'Press “Fill gaps” to see the series.'); CUR = +$('#stSel').value || 0;
  const r = RES[CUR], raw = D.st[CUR].raw, F = QC[CUR].F, W = el.clientWidth, Hh = el.clientHeight, m = { l: 64, r: 12, t: 12, b: 48 };
  let [i0, i1] = VIEW || [0, D.n - 1]; i1 = Math.max(i1, i0 + 2);
  let lo = Infinity, hi = -Infinity; for (let t = i0; t <= i1; t++) for (const v of [r.out[t], F[t] >= 2 && F[t] !== 2 ? raw[t] : NaN]) if (isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v }
  if (lo === Infinity) return empty(el, 'No values in this period.'); if (S.type !== 'other') lo = Math.min(0, lo); const pd = (hi - lo) * 0.05 || 1;
  const xt = []; const spanY = (i1 - i0) / (D.step === 'day' ? 365 : 12);
  if (spanY > 1.5) { const ys = []; for (let t = i0; t <= i1; t++) if (D.month[t] === 1 && (D.step === 'month' || D.season[t] === 0)) ys.push([t, String(D.year[t])]); const st = Math.ceil(ys.length / (W < 480 ? 4 : 9)) || 1; ys.forEach((v, k) => { if (k % st === 0) xt.push(v) }) }
  else for (let t = i0; t <= i1; t++) if (D.step === 'month' || ymd(D.k0 + t)[2] === 1) { if (W >= 480 || D.month[t] % 2) xt.push([t, MON[D.month[t] - 1] + (D.month[t] === 1 || t === i0 ? ' ' + D.year[t] : '')]) }
  const A = axes(W, Hh, m, { min: i0, max: i1, ticks: xt }, { min: S.type === 'other' ? lo - pd : lo, max: hi + pd }, spanY > 1.5 ? 'Year' : 'Month', S.type === 'rain' ? 'Rainfall (mm)' : S.type === 'flow' ? 'Discharge' : 'Value', 'cS');
  let dots = '', cnt = 0; for (let t = i0; t <= i1 && cnt < 3000; t++) if (F[t] >= 3 && isRemoved(CUR, t, F[t]) && isFinite(raw[t]) && raw[t] <= hi + pd && raw[t] >= lo - pd) { dots += `<circle cx="${A.sx(t).toFixed(1)}" cy="${A.sy(raw[t]).toFixed(1)}" r="3.5" fill="${COL.bad}"/>`; cnt++ }
  const g = `<g clip-path="url(#cS)" fill="none"><path d="${path(r.out, i0, i1, A.sx, A.sy, t => r.code[t] === 0)}" stroke="${COL.data}" stroke-width="1"/><path d="${path(r.out, i0, i1, A.sx, A.sy, t => r.code[t] > 0 && r.code[t] < 9)}" stroke="${COL.pick}" stroke-width="1.7"/></g>${dots}<rect id="brush" y="${m.t}" height="${Hh - m.t - m.b}" fill="#2b6f9e" fill-opacity=".12" width="0"/>`;
  $('#sTitle').textContent = D.st[CUR].name + ' · ' + label(i0) + ' to ' + label(i1); el.innerHTML = svgWrap(W, Hh, A.clip + A.g + g); SER = { sx: A.sx, m, W, i0, i1 };
}
{ // drag to zoom
  const el = $('#fSer'); let x0 = null;
  const toI = x => { const { m, W, i0, i1 } = SER; return Math.round(i0 + (Math.min(Math.max(x, m.l), W - m.r) - m.l) / (W - m.l - m.r) * (i1 - i0)) };
  el.addEventListener('pointerdown', e => { if (!SER) return; x0 = e.offsetX; el.setPointerCapture(e.pointerId) });
  el.addEventListener('pointermove', e => { if (x0 === null) return; const b = el.querySelector('#brush'); if (b) { b.setAttribute('x', Math.min(x0, e.offsetX)); b.setAttribute('width', Math.abs(e.offsetX - x0)) } });
  el.addEventListener('pointerup', e => { if (x0 === null) return; const a = toI(Math.min(x0, e.offsetX)), b = toI(Math.max(x0, e.offsetX)); x0 = null; if (b - a >= 3) { VIEW = [a, b]; $('#yrSel').value = 'all' } drawSer() });
  el.addEventListener('dblclick', () => { VIEW = null; drawSer() });
}
$('#unzoom').onclick = () => { VIEW = null; $('#yrSel').value = 'all'; drawSer() };
$('#stSel').onchange = () => drawSer();
$('#yrSel').onchange = e => { const y = e.target.value; if (y === 'all') VIEW = null; else { let a = -1, b = -1; for (let t = 0; t < D.n; t++) if (D.year[t] === +y) { if (a < 0) a = t; b = t } VIEW = [a, b] } drawSer() };
[['#fHeat1', () => drawHeat($('#fHeat1'), 'before')], ['#fHeat2', () => drawHeat($('#fHeat2'), 'after')], ['#fSer', drawSer], ['#fDM', drawDM], ['#fRatio', drawRatio]].forEach(([s, f]) => watch($(s), () => { if (D) f() }));

/* ---------- testing the methods ---------- */
$('#evalB').onclick = () => {
  if (!D) { $('#evalMsg').textContent = 'Load data first.'; return } if (!QC) runQC(); $('#evalMsg').textContent = 'Testing…';
  setTimeout(() => {
    const R = rng(S.seed), clean = QC.map(q => q.clean), meths = (S.type === 'rain' ? ['nr', 'reg', 'idw', 'clim', 'auto'] : ['lin', 'reg', 'idw', 'clim', 'auto']).filter(m => m !== 'idw' || COORD); EVAL = [];
    clean.forEach((c, i) => {
      const vi = []; for (let t = 0; t < D.n; t++) if (isFinite(c[t])) vi.push(t); if (vi.length < (D.step === 'day' ? 365 : 36)) return;
      const want = Math.min(3000, Math.round(vi.length * S.hidePct / 100)), mask = Float64Array.from(c), hidn = new Set(); let guard = 0;
      while (hidn.size < want && guard++ < want * 20) { const s = vi[Math.floor(R() * vi.length)]; for (let k = 0; k < S.block && s + k < D.n; k++) if (isFinite(mask[s + k])) { mask[s + k] = NaN; hidn.add(s + k) } }
      const Hd = [...hidn];
      for (const m of meths) {
        const cl2 = clean.slice(); cl2[i] = mask; const f = fillStation(i, mask, chain(m), cl2, null); const o = [], p = []; for (const t of Hd) if (f.code[t] !== 9) { o.push(c[t]); p.push(f.out[t]) }
        const n = o.length, row = { station: D.st[i].name, method: MNAME[m], hidden: Hd.length, cover: Hd.length ? 100 * n / Hd.length : 0 };
        if (n > 1) { const mt = H.metrics(o, p); let wd = 0; for (let k = 0; k < n; k++) if ((o[k] > 0.1) === (p[k] > 0.1)) wd++; Object.assign(row, { rmse: mt.rmse, mae: mt.mae, nse: mt.nse, pbias: mt.pbias, wd: 100 * wd / n }) }
        EVAL.push(row);
      }
    });
    renderEval(); $('#evalMsg').textContent = EVAL.length ? 'Done.' : 'Each station needs at least a year of valid data.';
  }, 30);
};
function renderEval() {
  const tb = $('#evT'); if (!EVAL || !EVAL.length) { tb.innerHTML = '<tr><td class="l">No test run yet.</td></tr>'; return } const f = v => fmt(v, 3);
  const best = {}; for (const r of EVAL) if (r.cover >= 50 && isFinite(r.nse) && (!best[r.station] || r.nse > best[r.station].nse)) best[r.station] = r;
  tb.innerHTML = '<tr><th class="l">Station</th><th class="l">Method</th><th>Hidden values</th><th>Filled (%)</th><th>RMSE</th><th>MAE</th><th>NSE</th><th>PBIAS (%)</th>' + (S.type === 'rain' ? '<th>Wet–dry match (%)</th>' : '') + '</tr>' +
    EVAL.map(r => `<tr class="${best[r.station] === r ? 'pick' : ''}"><td class="l">${esc(r.station)}</td><td class="l">${esc(r.method)}${best[r.station] === r ? '<span class="tag pick">most accurate</span>' : ''}</td><td>${r.hidden}</td><td>${f(r.cover)}</td><td>${f(r.rmse)}</td><td>${f(r.mae)}</td><td>${f(r.nse)}</td><td>${f(r.pbias)}</td>${S.type === 'rain' ? `<td>${f(r.wd)}</td>` : ''}</tr>`).join('');
}

/* ---------- downloads and report ---------- */
const NOW = () => new Date().toISOString().slice(0, 10);
const need = () => { if (!RES) { fillAll() } return !!RES };
$('#sFill').onclick = () => { if (!need()) return; download('filled data.csv', toCSV([['Date', ...D.st.map(s => s.name)], ...Array.from({ length: D.n }, (_, t) => [label(t), ...RES.map(r => isFinite(r.out[t]) ? +r.out[t].toPrecision(6) : '')])])) };
$('#sFlag').onclick = () => { if (!need()) return; download('flags.csv', toCSV([['Date', ...D.st.map(s => s.name)], ...Array.from({ length: D.n }, (_, t) => [label(t), ...RES.map((r, i) => { const F = QC[i].F[t]; if (r.code[t] === 0) return F >= 4 ? 'S' : 'O'; return (F >= 2 ? 'X' : '') + FCODE[r.code[t]] })])])) };
function aggregate(by) {
  const keyF = t => by === 'month' ? D.year[t] * 12 + D.month[t] - 1 : D.year[t]; const keys = []; const pos = new Map();
  for (let t = 0; t < D.n; t++) { const k = keyF(t); if (!pos.has(k)) { pos.set(k, keys.length); keys.push(k) } }
  const vals = RES.map(r => { const s = new Float64Array(keys.length), c = new Float64Array(keys.length), tot = new Float64Array(keys.length); for (let t = 0; t < D.n; t++) { const j = pos.get(keyF(t)); tot[j]++; if (isFinite(r.out[t])) { s[j] += r.out[t]; c[j]++ } } return keys.map((_, j) => c[j] === tot[j] ? (S.type === 'rain' ? s[j] : s[j] / c[j]) : NaN) });
  const head = by === 'month' ? ['Year', 'Month'] : ['Year'];
  return toCSV([[...head, ...D.st.map(s => s.name + (S.type === 'rain' ? ' (total)' : ' (mean)'))], ...keys.map((k, j) => [...(by === 'month' ? [Math.floor(k / 12), k % 12 + 1] : [k]), ...vals.map(v => isFinite(v[j]) ? +v[j].toPrecision(6) : '')])]);
}
$('#sMon').onclick = () => { if (need()) download('monthly totals.csv', aggregate('month')) };
$('#sAnn').onclick = () => { if (need()) download('yearly totals.csv', aggregate('year')) };
$('#sQC').onclick = () => { if (!QC) return; const rows = [['Station', 'Valid', 'Missing', 'Missing code', 'Below lowest', 'Above highest', 'Outlier', 'Repeated value', 'Spike', 'Isolated rain', 'Removed after review', 'Filled', 'Still missing']]; QC.forEach((q, i) => { const c = new Array(9).fill(0); let rem = 0, fil = 0, mis = 0; for (let t = 0; t < D.n; t++) { c[q.F[t]]++; if (q.F[t] > 1 && isRemoved(i, t, q.F[t])) rem++; if (RES) { if (RES[i].code[t] === 9) mis++; else if (RES[i].code[t]) fil++ } } rows.push([D.st[i].name, ...c, rem, RES ? fil : '', RES ? mis : '']) }); rows.push([], ['Rules: data type ' + S.type + '; lowest ' + S.lo + '; highest ' + (S.hi === '' ? 'none' : S.hi) + '; outlier limit ' + S.z + '; repeated ' + S.flat + ' steps; created ' + NOW()]); download('quality check report.csv', toCSV(rows)) };
$('#sRev').onclick = () => { if (!QC) return; const rows = [['Station', 'Date', 'Value', 'Reason', 'Decision']]; QC.forEach((q, i) => { for (let t = 0; t < D.n; t++) if (q.F[t] >= 2) rows.push([D.st[i].name, label(t), D.st[i].raw[t], FLAG[q.F[t]], isRemoved(i, t, q.F[t]) ? 'Removed' : 'Kept']) }); download('reviewed flags.csv', toCSV(rows)) };
$('#sCons').onclick = () => { if (!CONS) { runQC(); runCons() } download('consistency tests.csv', toCSV([['Station', 'Years used', 'Pettitt break after', 'Pettitt p', 'SNHT break after', 'SNHT T0', 'SNHT p', 'Result'], ...CONS.map(c => c.note ? [c.name, c.n, '', '', '', '', '', c.note] : [c.name, c.n, c.years[c.P.at], +c.P.p.toPrecision(3), c.years[c.T.at], +c.T.T0.toPrecision(4), +c.sp.toPrecision(3), c.verdict + (c.verdict !== 'No clear break' ? ' around ' + c.breakYear : '')])])) };
$('#sEval').onclick = () => { if (!EVAL || !EVAL.length) { $('#repMsg').textContent = 'Run the method test first (step 5).'; return } download('method test results.csv', toCSV([['Station', 'Method', 'Hidden values', 'Filled (%)', 'RMSE', 'MAE', 'NSE', 'PBIAS (%)', 'Wet-dry match (%)'], ...EVAL.map(r => [r.station, r.method, r.hidden, ...['cover', 'rmse', 'mae', 'nse', 'pbias', 'wd'].map(k => isFinite(r[k]) ? +r[k].toPrecision(5) : '')])])) };
function writeReport() {
  if (!D) { $('#report').value = 'Load data first.'; return } if (!RES) fillAll(); if (!CONS) runCons();
  const kind = S.type === 'rain' ? 'rainfall' : S.type === 'flow' ? 'streamflow' : 'station', stepW = D.step === 'day' ? 'daily' : 'monthly', unit = D.step === 'day' ? 'days' : 'months';
  let rem = 0, fil = 0, tot = D.n * D.st.length, miss0 = 0; QC.forEach((q, i) => { for (let t = 0; t < D.n; t++) { if (q.F[t] > 1 && isRemoved(i, t, q.F[t])) rem++; if (!isFinite(D.st[i].raw[t])) miss0++; if (RES[i].code[t] && RES[i].code[t] !== 9) fil++ } });
  const brk = CONS.filter(c => c.verdict && c.verdict !== 'No clear break');
  const chainTxt = chain(S.method).map(m => MNAME[m].toLowerCase()).join(', then ');
  const best = EVAL && EVAL.length ? (() => { const b = {}; for (const r of EVAL) if (r.cover >= 50 && isFinite(r.nse) && (!b[r.station] || r.nse > b[r.station].nse)) b[r.station] = r; return Object.values(b) })() : [];
  const t = [
    `${stepW[0].toUpperCase() + stepW.slice(1)} ${kind} records from ${D.st.length} station${D.st.length > 1 ? 's' : ''} (${D.year[0]}–${D.year[D.n - 1]}) were quality-checked and gap-filled. Before checking, ${(100 * miss0 / tot).toFixed(1)}% of the values were missing.`,
    `Values equal to missing-value codes (${S.codes})${S.lo !== '' ? ', below ' + S.lo : ''}${S.hi !== '' ? ' or above ' + S.hi : ''} were treated as invalid. Suspect values were flagged with rule-based checks: outliers more than ${S.z} robust standard deviations (median absolute deviation${S.type !== 'other' ? ', on logarithms' : ''}) above the median of the same calendar month; the same non-zero value repeated for ${S.flat} or more ${unit}${S.type === 'flow' && D.step === 'day' ? `; spikes more than ${S.spike} times the flow on both neighbouring days` : ''}${S.type === 'rain' && D.step === 'day' && D.st.length >= 3 ? `; and isolated rainfall of ${S.iso} mm or more when all other stations recorded less than 1 mm` : ''}. Each flagged value was reviewed; in total ${rem} values were removed.`,
    D.st.length > 1 ? `The consistency of each station was examined with double mass curves and with the Pettitt (1979) and standard normal homogeneity (SNHT; Alexandersson, 1986) tests applied to the ratio of yearly ${S.type === 'rain' ? 'totals' : 'means'} at the station to a reference series built as the median of the other stations, each scaled by its long-term mean (years with at least 90% data). ${brk.length ? 'A possible break was found at ' + brk.map(c => c.name + ' (around ' + c.breakYear + ')').join(', ') + '; ' : 'No significant break was found (5% level). '}${brk.length ? 'these records were not adjusted automatically and should be checked against station history.' : ''}` : '',
    `Gaps were filled using ${chainTxt}${S.method === 'auto' ? ' (automatic chain)' : ''}. Neighbour stations were used only when their correlation with the station was at least ${S.rMin}. ${S.maxGap > 0 ? `Gaps longer than ${S.maxGap} ${unit}` : 'No gaps'}${S.minYear > 0 ? ` and years with less than ${S.minYear}% data` : ''} were left unfilled. In total ${fil} values were filled.`,
    best.length ? `The accuracy of each method was tested by hiding ${S.hidePct}% of the observed values in gaps of ${S.block} ${unit} and filling them. The most accurate method was ${best.map(b => b.method.toLowerCase() + ' at ' + b.station + ' (NSE ' + fmt(b.nse, 2) + ', RMSE ' + fmt(b.rmse, 3) + ')').join('; ')}.` : '',
    'Computed with Hydro Gap Fill (Madival, 2026), https://hpmadival.github.io/hydro-gap-fill/'
  ].filter(Boolean);
  $('#report').value = t.join('\n\n');
}
$('#copyRep').onclick = () => copy($('#report').value, $('#repMsg'));
$('#saveRep').onclick = () => download('gap filling methods.txt', $('#report').value, 'text/plain');
}
