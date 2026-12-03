/* Hydro Gap Fill — calculation engine.
   Pure functions only (no page code), so every method can be checked on its own.
   Works for daily or monthly records of streamflow, rainfall or any other variable. */
(function (root) {
  'use strict';
  const GF = {};
  const ok = v => typeof v === 'number' && Number.isFinite(v);
  GF.ok = ok;

  /* ================= basic statistics ================= */
  GF.mean = a => { let s = 0, n = 0; for (const v of a) if (ok(v)) { s += v; n++; } return n ? s / n : NaN; };
  GF.sd = a => { const m = GF.mean(a); let s = 0, n = 0; for (const v of a) if (ok(v)) { s += (v - m) ** 2; n++; } return n > 1 ? Math.sqrt(s / (n - 1)) : NaN; };
  GF.sortedAsc = a => { const o = []; for (const v of a) if (ok(v)) o.push(v); return o.sort((x, y) => x - y); };
  GF.qSorted = (s, p) => { const n = s.length; if (!n) return NaN; if (n === 1) return s[0]; const h = (n - 1) * p, lo = Math.floor(h), hi = Math.ceil(h); return s[lo] + (h - lo) * (s[hi] - s[lo]); };
  GF.median = a => GF.qSorted(GF.sortedAsc(a), 0.5);
  GF.rng = seed => { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
  function pearson(a, b) {
    let n = 0, sa = 0, sb = 0; for (let i = 0; i < a.length; i++) if (ok(a[i]) && ok(b[i])) { n++; sa += a[i]; sb += b[i]; }
    if (n < 3) return { r: NaN, n };
    const ma = sa / n, mb = sb / n; let c = 0, va = 0, vb = 0;
    for (let i = 0; i < a.length; i++) if (ok(a[i]) && ok(b[i])) { const x = a[i] - ma, y = b[i] - mb; c += x * y; va += x * x; vb += y * y; }
    return { r: va > 0 && vb > 0 ? c / Math.sqrt(va * vb) : NaN, n };
  }
  GF.pearson = pearson;
  GF.normCdf = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989422804014327 * Math.exp(-z * z / 2); const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z > 0 ? 1 - p : p; };

  /* solve A x = b for a small square system (Gaussian elimination with pivoting) */
  function solve(A, b) {
    const n = b.length, M = A.map((r, i) => [...r, b[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-12) return null;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }

  /* ================= dates ================= */
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  GF.MON = MON;
  GF.toDay = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 864e5);
  GF.ymd = day => { const d = new Date(day * 864e5); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()]; };
  GF.iso = day => { const [y, m, d] = GF.ymd(day); return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0'); };
  const monIdx = s => MON.findIndex(m => m.toLowerCase() === String(s).slice(0, 3).toLowerCase()) + 1;
  const validYMD = (y, m, d) => y > 1700 && y < 2200 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
  /* order: 'dmy' (Indian default) or 'mdy' for ambiguous dates like 03/04/2001 */
  GF.parseDate = (s, order = 'dmy') => {
    if (typeof s === 'number') return s > 59 && s < 200000 ? Math.floor(s) - 25569 : NaN;
    s = String(s ?? '').trim().replace(/^"|"$/g, ''); let m;
    const fy = y => y < 100 ? (y <= 40 ? 2000 + y : 1900 + y) : y;
    const out = (y, mo, d) => validYMD(y, mo, d) ? GF.toDay(y, mo, d) : NaN;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return out(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{4})[-\/.]([A-Za-z]{3})[A-Za-z]*[-\/.](\d{1,2})/))) return out(+m[1], monIdx(m[2]), +m[3]);
    if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})/))) { const a = +m[1], b = +m[2], y = fy(+m[3]); return order === 'mdy' && b <= 31 && a <= 12 ? out(y, a, b) : a > 12 ? out(y, b, a) : out(y, b, a); }
    if ((m = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[A-Za-z]*[-\/ ,]+(\d{2,4})/))) return out(fy(+m[3]), monIdx(m[2]), +m[1]);
    if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{1,2}),? (\d{4})/))) return out(+m[3], monIdx(m[1]), +m[2]);
    if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return out(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{2,4})$/))) return out(fy(+m[2]), monIdx(m[1]), 1);
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})$/))) return out(+m[1], +m[2], 1);
    if ((m = s.match(/^\d{5}(\.\d+)?$/))) return Math.floor(+s) - 25569;
    return NaN;
  };

  /* ================= reading tables ================= */
  function splitLine(l, d) {
    if (l.indexOf('"') < 0) return l.split(d);
    const o = []; let c = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++; } else q = !q; }
      else if (ch === d && !q) { o.push(c); c = ''; } else c += ch;
    }
    o.push(c); return o;
  }
  /* reads CSV or text; title lines above the real header (CWC, India-WRIS reports) are skipped */
  GF.parseCSV = text => {
    const lines = String(text).replace(/^﻿/, '').split(/\r?\n|\r/).filter(l => l.trim() !== '');
    if (!lines.length) throw Error('The file is empty.');
    const count = (l, c) => splitLine(l, c).length;
    const best = l => Math.max(count(l, ','), count(l, '\t'), count(l, ';'), count(l, '|'));
    const widest = Math.max(...lines.slice(0, 40).map(best));
    let start = 0;
    if (widest >= 2) while (start < Math.min(25, lines.length - 1) && best(lines[start]) < Math.max(2, widest * 0.6)) start++;
    const L = lines.slice(start);
    let d = [',', '\t', ';', '|'].map(c => [c, count(L[0], c)]).sort((a, b) => b[1] - a[1])[0];
    const split = d[1] > 1 ? l => splitLine(l, d[0]) : l => l.trim().split(/\s+/);
    const clean = v => String(v).trim().replace(/^"|"$/g, '');
    return { head: split(L[0]).map(clean), rows: L.slice(1).map(l => split(l).map(clean)), skipped: start };
  };
  /* an Excel sheet given as rows of cells */
  GF.fromRows = rows => {
    rows = rows.filter(r => r && r.some(c => c !== null && c !== undefined && String(c).trim() !== ''));
    const width = r => r.filter(c => c !== null && c !== undefined && String(c).trim() !== '').length;
    const widest = Math.max(...rows.slice(0, 40).map(width));
    let start = 0; while (start < Math.min(25, rows.length - 1) && width(rows[start]) < Math.max(2, widest * 0.6)) start++;
    const cell = v => v === null || v === undefined ? '' : v instanceof Date ? GF.iso(Math.floor((v.getTime() - v.getTimezoneOffset() * 60000) / 864e5)) + (v.getHours() || v.getMinutes() ? ' ' + String(v.getHours()).padStart(2, '0') + ':' + String(v.getMinutes()).padStart(2, '0') : '') : v;
    return { head: rows[start].map(v => String(cell(v)).trim()), rows: rows.slice(start + 1).map(r => r.map(cell)), skipped: start };
  };

  const num = v => { if (typeof v === 'number') return v; const x = parseFloat(String(v ?? '').replace(/,/g, '')); return Number.isFinite(x) && /^\s*[-+]?[\d.,]+([eE][-+]?\d+)?\s*$/.test(String(v)) ? x : NaN; };
  GF.num = num;
  const keyOf = (step, day) => { if (step === 'day') return day; const [y, m] = GF.ymd(day); return y * 12 + (m - 1); };

  /* Turns one table into station series. Understands:
     wide (date + one column per station), long (station, date, value: India-WRIS and CWC),
     IMD day-column (station, year, month, 1..31) and year-month(-day) columns.
     Returns { out: Map(name -> [[key, value]]), step, note, skippedCols } */
  GF.readSeries = (t, opt = {}) => {
    const agg = opt.agg || 'mean', forced = opt.step || 'auto', order = opt.dateOrder || 'dmy', fileName = opt.fileName || 'Station';
    const head = t.head.map(h => String(h ?? '').trim()), rows = t.rows;
    const low = head.map(h => h.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').toLowerCase().trim());
    const fi = re => low.findIndex(h => re.test(h));
    const yi = fi(/^(year|yr|yyyy)$/), mi = fi(/^(month|mon|mm|mnth)$/), di = fi(/^(day|dd|dy|date of month)$/);
    const dayCols = low.map((h, i) => [h.match(/^(?:d|day ?)?([1-9]|[12]\d|3[01])$/), i]).filter(x => x[0]).map(x => [+x[0][1], x[1]]);
    const out = new Map(); const add = (s, k, v) => { if (!out.has(s)) out.set(s, []); out.get(s).push([k, v, v]); };
    // several readings for one day: keep the mean (flow, level) and the total (rainfall)
    void agg;
    let sti = fi(/^(station|gauge|site|stn) ?name$/); if (sti < 0) sti = fi(/^(station|gauge|site|stn)( ?(code|id|no\.?|number))?$|^id$|^name$/);
    const baseName = fileName.replace(/\.\w+$/, '');
    if (dayCols.length >= 28 && yi >= 0 && mi >= 0) {
      for (const r of rows) {
        const y = +r[yi], m = +r[mi]; if (!(y > 1700 && m >= 1 && m <= 12)) continue;
        const s = sti >= 0 ? String(r[sti]).trim() || baseName : baseName;
        for (const [d, j] of dayCols) if (validYMD(y, m, d)) add(s, GF.toDay(y, m, d), num(r[j]));
      }
      return { out, step: 'day', note: 'IMD layout (year, month and one column for each day)', skippedCols: [] };
    }
    let dti = fi(/date|time|^period$/);
    if (dti < 0 && yi < 0 && rows.length && ok(GF.parseDate(rows[0][0], order)) && !ok(num(rows[0][0]))) dti = 0;
    const used = new Set([yi, mi, di, dti, sti].filter(i => i >= 0));
    let step = 'day', getDay;
    if (dti >= 0) {
      const ds = rows.slice(0, 600).map(r => GF.parseDate(r[dti], order)).filter(ok).sort((a, b) => a - b);
      const diffs = ds.slice(1).map((d, i) => d - ds[i]).filter(g => g > 0).sort((a, b) => a - b);
      const monthly = ds.length > 2 && ds.every(d => GF.ymd(d)[2] === 1) && diffs.length && diffs[Math.floor(diffs.length / 2)] >= 27;
      step = forced !== 'auto' ? forced : monthly ? 'month' : 'day';
      getDay = r => GF.parseDate(r[dti], order);
    } else if (yi >= 0 && mi >= 0) {
      step = forced !== 'auto' ? forced : di >= 0 ? 'day' : 'month';
      getDay = r => { const y = +r[yi], m = +r[mi] || monIdx(r[mi]), d = di >= 0 ? +r[di] : 1; return validYMD(y, m, d) ? GF.toDay(y, m, d) : NaN; };
    } else throw Error('No date column was found. Use a column called Date, or Year, Month (and Day) columns.');
    const getKey = r => { const d = getDay(r); return ok(d) ? keyOf(step, d) : NaN; };
    const skip = /(lat|lon|long|elev|altitude|area|code|^id$|district|state|basin|river|tehsil|block|unit|type|flag|remark|quality|status|hour)/;
    // a column called "Gauge" or "Station" that holds numbers is a value column, unless another value column exists
    if (sti >= 0) {
      const sample = rows.slice(0, 300), numShare = sample.filter(r => ok(num(r[sti]))).length / Math.max(1, sample.length);
      const others = head.map((h, i) => i).filter(i => i !== sti && !used.has(i) && !skip.test(low[i]) && sample.some(r => ok(num(r[i]))));
      if (numShare > 0.9 && !others.length) { used.delete(sti); sti = -1; }
    }
    const skippedCols = [];
    /* India-WRIS files name what was measured on each row ("Data Type Code" QOB, QCO, LEVEL…, and a description).
       Codes for the same variable (two discharge methods) are combined into one series;
       different variables (water level and discharge) become separate series. */
    const typeRe = /^(data ?type( code| name)?|parameter( name| code)?|variable( name| code)?|type( code)?)$/;
    const tci = low.findIndex((h, i) => !used.has(i) && typeRe.test(h));
    const dci = low.findIndex((h, i) => !used.has(i) && /^(data ?type )?description$|^data ?type description$|^parameter description$/.test(h));
    const variableOf = r => {
      const text = ((dci >= 0 ? String(r[dci] ?? '') : '') + ' ' + (tci >= 0 ? String(r[tci] ?? '') : '')).toLowerCase();
      if (/disch|flow|cumec|\bq[a-z]{0,3}\b/.test(text)) return 'Discharge';
      if (/level|stage|gauge|\bwl\b|\bh[a-z]{0,2}\b/.test(text)) return 'Water level';
      if (/rain|precip/.test(text)) return 'Rainfall';
      return tci >= 0 ? String(r[tci] ?? '').trim() || 'Value' : 'Value';
    };
    const codeOf = r => tci >= 0 ? String(r[tci] ?? '').trim() : '';
    const variables = new Set(); if (tci >= 0 || dci >= 0) for (const r of rows.slice(0, 20000)) if (ok(getKey(r))) variables.add(variableOf(r));
    const splitVars = variables.size > 1;
    const unitIdx = low.findIndex(h => /^unit(s)?$/.test(h));
    const unit = unitIdx >= 0 ? (rows.find(r => String(r[unitIdx] ?? '').trim()) || [])[unitIdx] : '';
    // gather readings: series -> day -> type code -> values
    const acc = new Map();
    const put = (name, k, code, v) => { const key = name + '\u0001' + k; if (!acc.has(key)) acc.set(key, [name, k, new Map(), 0]); const e = acc.get(key); e[3]++; if (!e[2].has(code)) e[2].set(code, []); if (ok(v)) e[2].get(code).push(v); };
    let note;
    if (sti >= 0) {
      const cand = head.map((h, i) => i).filter(i => !used.has(i) && !skip.test(low[i]) && rows.slice(0, 300).some(r => ok(num(r[i]))));
      const vi = cand.find(i => /(value|discharge|flow|rain|precip|level|data|^q\b|cumec)/.test(low[i])) ?? cand[0];
      if (vi === undefined) throw Error('A station column was found, but no column of values.');
      for (const r of rows) { const k = getKey(r); if (!ok(k)) continue; put((String(r[sti]).trim() || 'Station') + (splitVars ? ` – ${variableOf(r)}` : ''), k, codeOf(r), num(r[vi])); }
      note = 'long layout (station, date, value)';
    } else {
      const cols = head.map((h, i) => i).filter(i => {
        if (used.has(i) || i === tci || i === dci || i === unitIdx || /^(unnamed|index)/.test(low[i])) return false;
        if (!rows.slice(0, 500).some(r => ok(num(r[i])))) return false;
        if (/(lat|lon|elev|flag|remark|quality|hour|sr no|sl no|serial|s no)/.test(low[i])) { skippedCols.push(head[i]); return false; }
        return true;
      });
      if (!cols.length) throw Error('No columns of numbers were found next to the dates.');
      for (const r of rows) { const k = getKey(r); if (!ok(k)) continue; for (const i of cols) put((head[i] || 'Column ' + (i + 1)) + (splitVars ? ` – ${variableOf(r)}` : ''), k, codeOf(r), num(r[i])); }
      note = cols.length > 1 ? 'wide layout (one column for each station)' : 'one date column and one value column';
    }
    // one value (mean and total) for each day; two codes for the same variable are reconciled
    let multi = 0, agreed = 0, zeroFixed = 0, conflict = 0;
    const codesBy = new Map();
    for (const [, [name, k, byCode, c]] of acc) {
      if (c > 1) multi++;
      const parts = [...byCode].filter(([, vs]) => vs.length).map(([code, vs]) => { if (!codesBy.has(name)) codesBy.set(name, new Set()); codesBy.get(name).add(code); const sum = vs.reduce((p, q) => p + q, 0); return { code, mean: sum / vs.length, sum }; });
      if (!out.has(name)) out.set(name, []);
      if (!parts.length) { out.get(name).push([k, NaN, NaN]); continue; }
      if (parts.length === 1) { out.get(name).push([k, parts[0].mean, parts[0].sum]); continue; }
      const means = parts.map(q => q.mean), mx = Math.max(...means.map(Math.abs)), mn = Math.min(...means.map(Math.abs));
      if (mx === 0 || (mx - mn) <= 0.1 * mx) { agreed++; out.get(name).push([k, means.reduce((a, b) => a + b, 0) / means.length, parts.reduce((a, q) => a + q.sum, 0) / parts.length]); }
      else { const nz = parts.filter(q => q.mean !== 0); if (nz.length === 1) { zeroFixed++; out.get(name).push([k, nz[0].mean, nz[0].sum]); } else { conflict++; out.get(name).push([k, NaN, NaN]); } }
    }
    const codes = new Set(); for (const set of codesBy.values()) if ([...set].filter(Boolean).length > 1) set.forEach(c => c && codes.add(c));
    if (splitVars) note += `; split into ${[...variables].join(' and ')} using the ${head[dci >= 0 ? dci : tci]} column`;
    if (codes.size > 1) note += `; ${codes.size} data type codes (${[...codes].join(', ')}) for the same variable were combined into one series` + (agreed + zeroFixed + conflict ? ` — on days with both, ${agreed} agreed and were averaged${zeroFixed ? `, ${zeroFixed} had a zero in one and a value in the other, and the value was kept` : ''}${conflict ? `, and ${conflict} disagreed and were left blank to be filled` : ''}` : '');
    const extra = multi - agreed - zeroFixed - conflict;
    if (extra > 0) note += `; ${extra} ${step === 'day' ? (extra === 1 ? 'day' : 'days') : (extra === 1 ? 'month' : 'months')} had several readings (added up for rainfall and averaged for other data)`;
    return { out, step, note, skippedCols, unit: unit ? String(unit).trim() : '' };
  };

  /* Puts every station on one shared time axis. map: Map(name -> [[key, value]]) */
  GF.build = (map, step, useSum) => {
    let lo = Infinity, hi = -Infinity;
    for (const a of map.values()) for (const [k] of a) { if (k < lo) lo = k; if (k > hi) hi = k; }
    const n = hi - lo + 1;
    if (!(n > 0)) throw Error('No valid dates were found.');
    if (n > 75000) throw Error('The dates span more than 200 years, which usually means some dates were read wrongly. Check the date format.');
    const year = new Int16Array(n), month = new Int8Array(n), doy = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      if (step === 'day') { const [y, m] = GF.ymd(lo + i); year[i] = y; month[i] = m; doy[i] = Math.min(364, lo + i - GF.toDay(y, 1, 1) - (m > 2 && (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 1 : 0)); }
      else { const k = lo + i; year[i] = Math.floor(k / 12); month[i] = k % 12 + 1; doy[i] = k % 12; }
    }
    const st = [];
    for (const [name, a] of map) {
      const raw = new Float64Array(n).fill(NaN); let any = false;
      for (const e of a) { const k = e[0], v = useSum && e.length > 2 ? e[2] : e[1], j = k - lo; if (ok(v)) { raw[j] = v; any = true; } }
      if (any) st.push({ name: String(name), raw });
    }
    if (!st.length) throw Error('No station values were found.');
    return { step, k0: lo, n, year, month, doy, st, period: step === 'day' ? 365 : 12 };
  };
  GF.label = (D, i) => { if (D.step === 'day') return GF.iso(D.k0 + i); const k = D.k0 + i; return Math.floor(k / 12) + '-' + String(k % 12 + 1).padStart(2, '0'); };
  GF.dateValue = (D, i) => D.step === 'day' ? GF.iso(D.k0 + i) : GF.label(D, i) + '-01';

  /* ================= quality checks ================= */
  GF.FLAGS = ['OK', 'Missing', 'Missing code', 'Below lowest limit', 'Above highest limit', 'Outlier for the month', 'Repeated value', 'Spike', 'Isolated heavy rain', 'Zero when the river usually flows'];
  /* opt: { type, codes:[...], lo, hi, z, flat, spike, iso } → one Uint8Array of flags per station */
  GF.qualityCheck = (D, opt) => {
    const n = D.n, typ = opt.type, daily = D.step === 'day', lo = ok(opt.lo) ? opt.lo : -Infinity, hi = ok(opt.hi) ? opt.hi : Infinity, codes = opt.codes || [];
    const F = D.st.map(s => {
      const x = s.raw, f = new Uint8Array(n);
      for (let t = 0; t < n; t++) {
        const v = x[t];
        if (!ok(v)) f[t] = 1; else if (codes.some(c => Math.abs(v - c) < 1e-9)) f[t] = 2; else if (v < lo) f[t] = 3; else if (v > hi) f[t] = 4;
      }
      if (opt.z > 0) {
        const tr = v => typ === 'other' ? v : Math.log(v + (daily ? 0.01 : 0.1));
        for (let m = 1; m <= 12; m++) {
          const idx = []; for (let t = 0; t < n; t++) if (D.month[t] === m && f[t] === 0 && (typ !== 'rain' || x[t] > 0.1)) idx.push(t);
          if (idx.length < (daily ? 30 : 8)) continue;
          const vals = idx.map(t => tr(x[t])), md = GF.median(vals), mad = 1.4826 * GF.median(vals.map(v => Math.abs(v - md)));
          if (!(mad > 0)) continue;
          for (const t of idx) { const z = (tr(x[t]) - md) / mad; if (typ === 'other' ? Math.abs(z) > opt.z : z > opt.z) f[t] = 5; }
        }
      }
      if (opt.flat > 1) for (let t = 0; t < n;) {
        if ((f[t] !== 0 && f[t] !== 5) || (typ !== 'other' && x[t] === 0)) { t++; continue; }
        let e = t; while (e + 1 < n && (f[e + 1] === 0 || f[e + 1] === 5) && x[e + 1] === x[t]) e++;
        if (e - t + 1 >= opt.flat) for (let k = t; k <= e; k++) f[k] = 6;
        t = e + 1;
      }
      /* a zero in a calendar month when this river is almost never at zero is usually "not observed", not a dry river */
      if (typ === 'flow' && opt.zeroShare > 0) for (let m = 1; m <= 12; m++) {
        let nz = 0, nv = 0; for (let t = 0; t < n; t++) if (D.month[t] === m && f[t] === 0) { nv++; if (x[t] === 0) nz++; }
        if (nv >= (daily ? 60 : 5) && nz > 0 && nz / nv <= opt.zeroShare / 100) for (let t = 0; t < n; t++) if (D.month[t] === m && f[t] === 0 && x[t] === 0) f[t] = 9;
      }
      if (typ === 'flow' && daily && opt.spike > 1) for (let t = 1; t < n - 1; t++) {
        if (f[t] !== 0 || f[t - 1] !== 0 || f[t + 1] !== 0) continue;
        const nb = Math.max(x[t - 1], x[t + 1]); if (nb > 0 && x[t] > opt.spike * nb) f[t] = 7;
      }
      return f;
    });
    if (typ === 'rain' && daily && D.st.length >= 3 && opt.iso > 0) for (let t = 0; t < n; t++) for (let i = 0; i < D.st.length; i++) {
      const v = D.st[i].raw[t]; if ((F[i][t] !== 0 && F[i][t] !== 5) || !(v >= opt.iso)) continue;
      let others = 0, dry = true;
      for (let j = 0; j < D.st.length; j++) { if (j === i || F[j][t] !== 0) continue; others++; if (D.st[j].raw[t] >= 1) dry = false; }
      if (others >= 2 && dry) F[i][t] = 8;
    }
    return F;
  };
  /* is this flagged value taken out? dec: Map('i|t' -> 'keep'|'remove') */
  GF.isRemoved = (f, key, dec, removeAll) => {
    if (f === 0) return false; if (f <= 3) return true;
    const d = dec && dec.get(key); if (d) return d === 'remove';
    return f === 4 || f === 9 ? true : !!removeAll;
  };

  /* ================= gaps ================= */
  GF.CLASSES = {
    day: [{ id: 'short', name: 'Short gaps', lo: 1, hi: 3, test: [1, 3] }, { id: 'medium', name: 'Medium gaps', lo: 4, hi: 15, test: [4, 15] }, { id: 'long', name: 'Long gaps', lo: 16, hi: 60, test: [16, 60] }, { id: 'vlong', name: 'Very long gaps', lo: 61, hi: Infinity, test: [61, 150] }],
    month: [{ id: 'short', name: 'Short gaps', lo: 1, hi: 1, test: [1, 1] }, { id: 'medium', name: 'Medium gaps', lo: 2, hi: 3, test: [2, 3] }, { id: 'long', name: 'Long gaps', lo: 4, hi: 6, test: [4, 6] }, { id: 'vlong', name: 'Very long gaps', lo: 7, hi: Infinity, test: [7, 18] }]
  };
  GF.classIndex = (step, len) => { const C = GF.CLASSES[step]; for (let k = 0; k < C.length; k++) if (len >= C[k].lo && len <= C[k].hi) return k; return C.length - 1; };
  /* runs of missing values inside [first, last] observed value. inner: true leaves out leading and trailing missing parts */
  GF.gaps = (x, inner = true) => {
    const n = x.length; let a = 0, b = n - 1;
    if (inner) { while (a < n && !ok(x[a])) a++; while (b >= 0 && !ok(x[b])) b--; }
    const g = [];
    for (let t = a; t <= b;) { if (ok(x[t])) { t++; continue; } let e = t; while (e + 1 <= b && !ok(x[e + 1])) e++; g.push({ i0: t, i1: e, len: e - t + 1 }); t = e + 1; }
    return g;
  };
  GF.recordSpan = x => { let a = 0, b = x.length - 1; while (a < x.length && !ok(x[a])) a++; while (b >= 0 && !ok(x[b])) b--; return [a, b]; };

  /* ================= transforms ================= */
  /* Flow is worked in logs, because flow is skewed and errors grow with flow.
     eps keeps zero flows usable. Rainfall and other data are used as they are. */
  GF.transform = (type, x) => {
    if (type !== 'flow') return { f: v => v, inv: v => v, eps: 0, log: false };
    const pos = []; for (const v of x) if (ok(v) && v > 0) pos.push(v);
    pos.sort((a, b) => a - b);
    const eps = Math.max(1e-4, (pos.length ? GF.qSorted(pos, 0.01) : 1) * 0.1);
    return { f: v => Math.log(Math.max(v, 0) + eps), inv: v => Math.max(0, Math.exp(v) - eps), eps, log: true };
  };

  /* ================= neighbours ================= */
  GF.haversine = (a, b) => { const R = 6371, r = Math.PI / 180, dl = (b[0] - a[0]) * r, dn = (b[1] - a[1]) * r; const h = Math.sin(dl / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dn / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  GF.shift = (c, lag) => { if (!lag) return c; const n = c.length, o = new Float64Array(n).fill(NaN); for (let t = 0; t < n; t++) { const u = t - lag; if (u >= 0 && u < n) o[t] = c[u]; } return o; };
  /* Ranks every other station as a possible donor for station i.
     opt: { type, maxLag, coords: Map(name -> {lat, lon, area}) } */
  GF.neighbours = (D, clean, i, opt) => {
    const tr = GF.transform(opt.type, clean[i]), xi = Array.from(clean[i], v => ok(v) ? tr.f(v) : NaN);
    const me = opt.coords && opt.coords.get(D.st[i].name);
    const minN = D.step === 'day' ? 365 : 36;
    return D.st.map((s, j) => {
      if (j === i) return null;
      const trj = GF.transform(opt.type, clean[j]), cj = Array.from(clean[j], v => ok(v) ? trj.f(v) : NaN);
      let best = { r: -Infinity, n: 0, lag: 0 };
      const L = D.step === 'day' ? (opt.maxLag || 0) : 0;
      for (let lag = -L; lag <= L; lag++) {
        const p = pearson(xi, lag ? GF.shift(cj, lag) : cj);
        if (ok(p.r) && p.n >= minN && p.r > best.r + 0.002) best = { r: p.r, n: p.n, lag };
      }
      if (!ok(best.r)) { const p = pearson(xi, cj); best = { r: p.r, n: p.n, lag: 0 }; }
      const other = opt.coords && opt.coords.get(s.name);
      const dist = me && other && ok(me.lat) && ok(other.lat) ? GF.haversine([me.lat, me.lon], [other.lat, other.lon]) : NaN;
      const areaRatio = me && other && me.area > 0 && other.area > 0 ? me.area / other.area : NaN;
      return { j, name: s.name, r: best.r, n: best.n, lag: best.lag, dist, areaRatio, enough: best.n >= minN };
    }).filter(Boolean).sort((a, b) => (ok(b.r) ? b.r : -2) - (ok(a.r) ? a.r : -2));
  };

  /* consistency of a station with its donors: yearly ratio, double mass and Pettitt test */
  GF.pettitt = x => {
    const n = x.length; if (n < 8) return null; let K = 0, at = 0;
    for (let t = 0; t < n - 1; t++) { let U = 0; for (let i = 0; i <= t; i++) for (let j = t + 1; j < n; j++) U += Math.sign(x[i] - x[j]); if (Math.abs(U) > K) { K = Math.abs(U); at = t; } }
    return { K, at, p: Math.min(1, 2 * Math.exp(-6 * K * K / (n ** 3 + n ** 2))) };
  };
  /* standard normal homogeneity test (Alexandersson, 1986); p value from 2000 simulated normal series */
  const snhtT = x => { const n = x.length, m = GF.mean(x), s = GF.sd(x) || 1, z = x.map(v => (v - m) / s); let T0 = 0, at = 0, c = 0; const tot = z.reduce((a, b) => a + b, 0); for (let k = 1; k < n; k++) { c += z[k - 1]; const z1 = c / k, z2 = (tot - c) / (n - k), T = k * z1 * z1 + (n - k) * z2 * z2; if (T > T0) { T0 = T; at = k - 1; } } return { T0, at }; };
  const SNHT_SIM = new Map();
  GF.snht = x => {
    if (x.length < 8) return null; const n = x.length, r = snhtT(x);
    if (!SNHT_SIM.has(n)) { const R = GF.rng(99 + n), sims = []; for (let k = 0; k < 2000; k++) { const y = []; for (let i = 0; i < n; i++) { let u = 0; while (!u) u = R(); y.push(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * R())); } sims.push(snhtT(y).T0); } SNHT_SIM.set(n, sims); }
    const sims = SNHT_SIM.get(n); return { T0: r.T0, at: r.at, p: sims.filter(v => v >= r.T0).length / sims.length };
  };
  GF.consistency = (D, clean, i, donors, type) => {
    const per = D.step === 'day' ? 365 : 12, years = new Map();
    for (let t = 0; t < D.n; t++) { const y = D.year[t]; if (!years.has(y)) years.set(y, []); years.get(y).push(t); }
    const rows = [];
    for (const [y, idx] of years) {
      if (idx.length < per * 0.95) continue;
      const tot = (c) => { let s = 0, k = 0; for (const t of idx) if (ok(c[t])) { s += c[t]; k++; } return k >= idx.length * 0.9 ? s / k * idx.length : NaN; };
      const a = tot(clean[i]); if (!ok(a)) continue;
      const ds = donors.map(d => tot(clean[d.j])).filter(ok); if (!ds.length) continue;
      rows.push({ year: y, target: a, ref: ds.reduce((p, q) => p + q, 0) / ds.length });
    }
    if (rows.length < 3) return { rows, note: 'Too few complete years shared with the neighbours.' };
    const mT = GF.mean(rows.map(r => r.target)), mR = GF.mean(rows.map(r => r.ref));
    const ratio = rows.map(r => type === 'other' ? r.target - mT - (r.ref - mR) : r.target / mT / (r.ref / mR));
    const P = GF.pettitt(ratio), N = GF.snht(ratio);
    let cT = 0, cR = 0; rows.forEach(r => { cT += r.target; cR += r.ref; r.cumTarget = cT; r.cumRef = cR; });
    let verdict = 'Too few years for the test';
    if (P && N) verdict = P.p < 0.01 && N.p < 0.01 ? 'Likely break' : (P.p < 0.05 || N.p < 0.05) ? 'Possible break' : 'No clear break';
    const at = P && N ? (P.p <= N.p ? P.at : N.at) : P ? P.at : 0;
    return { rows, ratio, P, N, verdict, breakYear: rows[at + 1] ? rows[at + 1].year : null };
  };

  /* ================= filling methods ================= */
  /* families: 'self' uses only the station itself; 'nb' uses neighbour stations */
  GF.METHODS = [
    { id: 'lin', name: 'Linear interpolation', family: 'self', types: ['flow', 'other'], about: 'Draws a straight line between the last value before the gap and the first value after it. Good for gaps of a few days when flow is changing slowly.' },
    { id: 'loglin', name: 'Log-linear interpolation', family: 'self', types: ['flow'], about: 'Joins the two ends of the gap with a curve that changes by the same percentage each day. This matches how rivers rise and fall better than a straight line.' },
    { id: 'pchip', name: 'Smooth curve (PCHIP)', family: 'self', types: ['flow', 'other'], about: 'Fits a smooth curve through two values on each side of the gap. The curve never overshoots the values around it, so it does not invent peaks.' },
    { id: 'rec', name: 'Recession curve', family: 'self', types: ['flow'], daily: true, about: 'Lets flow fall at the usual rate for that month, learnt from dry spells in the record, then bends the curve to meet the flow after the gap. Good for gaps in the dry season.' },
    { id: 'clim', name: 'Long-term value for that date', family: 'self', types: ['flow', 'rain', 'other'], about: 'Uses the typical value for that time of year (the median flow, or the average rainfall, of the same dates in all other years). A safe fallback, but it ignores what happened in that particular year.' },
    { id: 'bridge', name: 'Long-term pattern matched to the gap ends', family: 'self', types: ['flow', 'rain', 'other'], about: 'Starts from the long-term value for each date, then shifts it to match how wet or dry the record was just before and just after the gap. The shift fades towards the middle of a long gap, in the way the record itself shows (an AR(1) bridge).' },
    { id: 'nr', name: 'Normal ratio', family: 'nb', types: ['flow', 'rain'], about: 'Takes the value at up to four neighbours on the same day and scales each one by the ratio of the long-term averages. The classic method for rainfall in Indian practice.' },
    { id: 'ccw', name: 'Correlation-weighted ratio', family: 'nb', types: ['flow', 'rain', 'other'], about: 'Like normal ratio, but neighbours that track this station more closely (higher correlation) get more weight.' },
    { id: 'idw', name: 'Inverse distance', family: 'nb', types: ['rain', 'other'], needs: 'loc', about: 'Averages the nearest neighbours, giving closer stations more weight (one over distance squared). Needs station locations.' },
    { id: 'area', name: 'Drainage area ratio', family: 'nb', types: ['flow'], needs: 'area', about: 'Scales flow at a gauge on the same river by the ratio of the catchment areas. Needs catchment areas for both gauges.' },
    { id: 'reg', name: 'Regression with the best neighbour', family: 'nb', types: ['flow', 'rain', 'other'], about: 'Fits a straight-line relation between this station and each neighbour over the days both have data, then uses the best neighbour that has a value on the missing day. Flow is related in logs.' },
    { id: 'regm', name: 'Month-by-month regression', family: 'nb', types: ['flow', 'rain', 'other'], about: 'The same as regression, but a separate relation is fitted for each month, so the method knows that the monsoon and the dry season behave differently.' },
    { id: 'mlr', name: 'Multiple regression (up to 3 neighbours)', family: 'nb', types: ['flow', 'rain', 'other'], about: 'Uses up to three neighbours together in one equation, fitted separately for each season. Works well when no single neighbour is a close match.' },
    { id: 'move', name: 'MOVE.1 record extension', family: 'nb', types: ['flow', 'other'], about: 'Maintenance Of Variance Extension (Hirsch, 1982). Like regression, but keeps the ups and downs of the filled record as large as in the real record, so floods and low flows are not flattened. Fitted for each month.' },
    { id: 'qm', name: 'Quantile mapping (QPPQ)', family: 'nb', types: ['flow', 'rain', 'other'], about: 'Finds how high the neighbour\'s value ranks among its usual values for that month (its percentile), then takes the value at the same percentile at this station. Widely used for ungauged and gap periods.' },
    { id: 'knn', name: 'Analog days (nearest neighbours)', family: 'nb', types: ['flow', 'rain', 'other'], about: 'Searches the record for days at the same time of year when the neighbours looked most like they do on the missing day, and averages this station\'s values on those days. A simple machine-learning method.' }
  ];
  GF.methodById = id => GF.METHODS.find(m => m.id === id);
  GF.methodName = id => id === 'ens' ? 'Average of the top three' : (GF.methodById(id) || { name: id }).name;
  /* can method m run for this data? info: { type, step, hasLoc, hasArea, nDonors } */
  GF.applicable = (m, info) => {
    if (!m.types.includes(info.type)) return { ok: false, why: 'not used for this kind of data' };
    if (m.daily && info.step !== 'day') return { ok: false, why: 'daily data only' };
    if (m.family === 'nb' && !info.nDonors) return { ok: false, why: 'needs at least one neighbour station' };
    if (m.needs === 'loc' && !info.hasLoc) return { ok: false, why: 'needs station locations' };
    if (m.needs === 'area' && !info.hasArea) return { ok: false, why: 'needs catchment areas' };
    return { ok: true };
  };

  /* Context for one run: x is the station record with gaps (NaN), donors are other stations
     already shifted by their lag. All fitting uses only x, so test values stay hidden. */
  GF.context = (D, x, donors, opt) => {
    const tr = GF.transform(opt.type, x);
    const ctx = { D, x, type: opt.type, tr, n: D.n, donors, opt, cache: {} };
    ctx.xt = Float64Array.from(x, v => ok(v) ? tr.f(v) : NaN);
    ctx.donors = donors.map(d => {
      const trd = GF.transform(opt.type, d.c);
      return { ...d, tr: trd, ct: Float64Array.from(d.c, v => ok(v) ? trd.f(v) : NaN) };
    });
    ctx.gaps = GF.gaps(x, !opt.extend);
    return ctx;
  };
  const finish = (ctx, v) => {
    if (!ok(v)) return NaN;
    if (ctx.type === 'other') return v;
    return Math.max(0, v);
  };

  /* long-term value for each season slot (day of year or month), in transformed units */
  function climatology(ctx) {
    if (ctx.cache.clim) return ctx.cache.clim;
    const D = ctx.D, P = D.period, W = D.step === 'day' ? 7 : 0, bins = Array.from({ length: P }, () => []);
    for (let t = 0; t < D.n; t++) if (ok(ctx.x[t])) bins[D.doy[t]].push(ctx.type === 'flow' ? ctx.xt[t] : ctx.x[t]);
    const c = new Float64Array(P).fill(NaN);
    for (let d = 0; d < P; d++) {
      let vals = [];
      for (let k = -W; k <= W; k++) vals = vals.concat(bins[(d + k + P) % P]);
      if (vals.length) c[d] = ctx.type === 'flow' ? GF.median(vals) : GF.mean(vals);
    }
    for (let d = 0; d < P; d++) if (!ok(c[d])) { for (let k = 1; k < P; k++) { const a = c[(d + k) % P]; if (ok(a)) { c[d] = a; break; } } }
    return (ctx.cache.clim = c);
  }
  const climT = (ctx, t) => climatology(ctx)[ctx.D.doy[t]]; // flow: log units; others: raw

  /* lag-one autocorrelation of anomalies (for the AR(1) bridge) */
  function anomalyPhi(ctx) {
    if (ctx.cache.phi !== undefined) return ctx.cache.phi;
    const a = new Float64Array(ctx.n).fill(NaN);
    for (let t = 0; t < ctx.n; t++) if (ok(ctx.x[t])) a[t] = (ctx.type === 'flow' ? ctx.xt[t] : ctx.x[t]) - climT(ctx, t);
    let s = 0, s0 = 0, s1 = 0, k = 0;
    for (let t = 1; t < ctx.n; t++) if (ok(a[t]) && ok(a[t - 1])) { s += a[t] * a[t - 1]; s0 += a[t - 1] ** 2; s1 += a[t] ** 2; k++; }
    let phi = k > 30 && s0 > 0 && s1 > 0 ? s / Math.sqrt(s0 * s1) : 0;
    phi = Math.min(0.995, Math.max(0, phi));
    return (ctx.cache.phi = phi);
  }

  /* monthly recession factor k = typical Q(t) / Q(t-1) on falling days */
  function recessionK(ctx) {
    if (ctx.cache.reck) return ctx.cache.reck;
    const x = ctx.x, D = ctx.D, by = Array.from({ length: 13 }, () => []), all = [];
    for (let t = 2; t < ctx.n; t++) if (x[t] > 0 && x[t - 1] > 0 && x[t - 2] > 0 && x[t] < x[t - 1] && x[t - 1] < x[t - 2]) { const r = x[t] / x[t - 1]; by[D.month[t]].push(r); all.push(r); }
    const g = all.length ? GF.median(all) : 0.97, k = new Float64Array(13);
    for (let m = 1; m <= 12; m++) k[m] = by[m].length >= 10 ? GF.median(by[m]) : g;
    return (ctx.cache.reck = k);
  }

  /* overlap statistics between target and a donor, in transformed units, optionally for some time slots only */
  function pairs(ctx, d, sel) {
    const X = [], Y = [];
    for (let t = 0; t < ctx.n; t++) { if (sel && !sel(t)) continue; const a = d.ct[t], b = ctx.xt[t]; if (ok(a) && ok(b)) { X.push(a); Y.push(b); } }
    return { X, Y };
  }
  function linfit(X, Y, origin) {
    const n = X.length; if (n < 3) return null;
    if (origin) { let sxy = 0, sxx = 0; for (let i = 0; i < n; i++) { sxy += X[i] * Y[i]; sxx += X[i] * X[i]; } if (!(sxx > 0)) return null; const b = sxy / sxx; return { a: 0, b, n }; }
    const mx = GF.mean(X), my = GF.mean(Y); let c = 0, v = 0; for (let i = 0; i < n; i++) { c += (X[i] - mx) * (Y[i] - my); v += (X[i] - mx) ** 2; }
    if (!(v > 0)) return null; const b = c / v; return { a: my - b * mx, b, n };
  }
  /* Duan smearing factor for log regression (corrects the low bias of back-transformed logs) */
  function smear(ctx, fit, X, Y) {
    if (!ctx.tr.log || !fit) return 1;
    let s = 0; for (let i = 0; i < X.length; i++) s += Math.exp(Y[i] - (fit.a + fit.b * X[i]));
    return X.length ? Math.min(1.5, s / X.length) : 1;
  }
  const back = (ctx, v, sm = 1) => ctx.tr.log ? Math.max(0, Math.exp(v) * sm - ctx.tr.eps) : v;
  const SEASON = m => m <= 2 ? 0 : m <= 5 ? 1 : m <= 9 ? 2 : 3; // IMD seasons: winter, pre-monsoon, monsoon, post-monsoon
  const donorMeans = ctx => {
    if (ctx.cache.dm) return ctx.cache.dm;
    return (ctx.cache.dm = ctx.donors.map(d => { let a = 0, b = 0, k = 0; for (let t = 0; t < ctx.n; t++) if (ok(d.c[t]) && ok(ctx.x[t])) { a += ctx.x[t]; b += d.c[t]; k++; } return { mx: k ? a / k : NaN, md: k ? b / k : NaN, k }; }));
  };

  const M = {};
  /* each method returns Float64Array p with values only on missing days of ctx.x */
  function blank(ctx) { return new Float64Array(ctx.n).fill(NaN); }
  function eachGap(ctx, fn) { for (const g of ctx.gaps) fn(g); }

  M.lin = ctx => { const p = blank(ctx), x = ctx.x; eachGap(ctx, g => { const a = g.i0 - 1, b = g.i1 + 1; if (a < 0 || b >= ctx.n || !ok(x[a]) || !ok(x[b])) return; for (let t = g.i0; t <= g.i1; t++) p[t] = finish(ctx, x[a] + (x[b] - x[a]) * (t - a) / (b - a)); }); return p; };
  M.loglin = ctx => { const p = blank(ctx), x = ctx.xt; eachGap(ctx, g => { const a = g.i0 - 1, b = g.i1 + 1; if (a < 0 || b >= ctx.n || !ok(x[a]) || !ok(x[b])) return; for (let t = g.i0; t <= g.i1; t++) p[t] = back(ctx, x[a] + (x[b] - x[a]) * (t - a) / (b - a)); }); return p; };
  M.pchip = ctx => {
    const p = blank(ctx), x = ctx.xt;
    eachGap(ctx, g => {
      const a = g.i0 - 1, b = g.i1 + 1; if (a < 0 || b >= ctx.n || !ok(x[a]) || !ok(x[b])) return;
      const h = b - a, del = (x[b] - x[a]) / h;
      // Fritsch–Carlson slopes at the two gap ends, from the secant outside the gap and the secant across it
      const sL = a - 1 >= 0 && ok(x[a - 1]) ? x[a] - x[a - 1] : null, sR = b + 1 < ctx.n && ok(x[b + 1]) ? x[b + 1] - x[b] : null;
      const hm = (s1, h1, s2, h2) => { if (s1 === null || s2 === null) return del; if (s1 * s2 <= 0) return 0; const w1 = 2 * h2 + h1, w2 = h2 + 2 * h1; return (w1 + w2) / (w1 / s1 + w2 / s2); };
      const d0 = hm(sL, 1, del, h), d1 = hm(del, h, sR, 1);
      for (let t = g.i0; t <= g.i1; t++) {
        const s = (t - a) / h, h00 = 2 * s ** 3 - 3 * s ** 2 + 1, h10 = s ** 3 - 2 * s ** 2 + s, h01 = -2 * s ** 3 + 3 * s ** 2, h11 = s ** 3 - s ** 2;
        p[t] = finish(ctx, back(ctx, h00 * x[a] + h10 * h * d0 + h01 * x[b] + h11 * h * d1));
      }
    });
    return p;
  };
  M.rec = ctx => {
    const p = blank(ctx), x = ctx.x, k = recessionK(ctx);
    eachGap(ctx, g => {
      const a = g.i0 - 1; if (a < 0 || !(x[a] > 0)) return;
      const r = []; let q = x[a];
      for (let t = g.i0; t <= g.i1 + 1 && t < ctx.n; t++) { q *= k[ctx.D.month[t]]; r.push(q); }
      const b = g.i1 + 1, endOK = b < ctx.n && ok(x[b]);
      const corr = endOK ? Math.log(Math.max(x[b], 1e-6) + ctx.tr.eps) - Math.log(r[r.length - 1] + ctx.tr.eps) : 0;
      for (let t = g.i0; t <= g.i1; t++) { const f = (t - a) / (b - a); p[t] = Math.max(0, Math.exp(Math.log(r[t - g.i0] + ctx.tr.eps) + corr * f) - ctx.tr.eps); }
    });
    return p;
  };
  M.clim = ctx => { const p = blank(ctx), c = climatology(ctx); for (const g of ctx.gaps) for (let t = g.i0; t <= g.i1; t++) { const v = c[ctx.D.doy[t]]; p[t] = ctx.type === 'flow' ? back(ctx, v) : finish(ctx, v); } return p; };
  M.bridge = ctx => {
    const p = blank(ctx), phi = anomalyPhi(ctx), val = t => ctx.type === 'flow' ? ctx.xt[t] : ctx.x[t];
    eachGap(ctx, g => {
      const a = g.i0 - 1, b = g.i1 + 1;
      const A0 = a >= 0 && ok(ctx.x[a]) ? val(a) - climT(ctx, a) : null, A1 = b < ctx.n && ok(ctx.x[b]) ? val(b) - climT(ctx, b) : null;
      const L = b - a;
      for (let t = g.i0; t <= g.i1; t++) {
        const d = t - a; let an = 0;
        if (A0 !== null && A1 !== null && phi > 0) {
          const den = 1 - phi ** (2 * L);
          an = den > 1e-9 ? (A0 * (phi ** d - phi ** (2 * L - d)) + A1 * (phi ** (L - d) - phi ** (L + d))) / den : A0 + (A1 - A0) * d / L;
        } else if (A0 !== null) an = A0 * phi ** d;
        else if (A1 !== null) an = A1 * phi ** (b - t);
        const v = climT(ctx, t) + an;
        p[t] = ctx.type === 'flow' ? back(ctx, v) : finish(ctx, v);
      }
    });
    return p;
  };
  /* --- neighbour methods --- */
  const gapDays = function* (ctx) { for (const g of ctx.gaps) for (let t = g.i0; t <= g.i1; t++) yield t; };
  M.nr = ctx => {
    const p = blank(ctx), dm = donorMeans(ctx), use = ctx.donors.map((d, k) => ({ d, m: dm[k] })).filter(o => o.m.k > 30 && o.m.md > 0 && o.m.mx > 0).slice(0, 4);
    if (!use.length) return p;
    for (const t of gapDays(ctx)) { let s = 0, k = 0; for (const o of use) { const v = o.d.c[t]; if (!ok(v)) continue; s += o.m.mx / o.m.md * v; k++; } if (k) p[t] = finish(ctx, s / k); }
    return p;
  };
  M.ccw = ctx => {
    const p = blank(ctx), dm = donorMeans(ctx), add = ctx.type === 'other';
    const use = ctx.donors.map((d, k) => ({ d, m: dm[k], w: Math.max(0, d.r) ** 2 })).filter(o => o.m.k > 30 && o.w > 0 && (add || o.m.md > 0)).slice(0, 5);
    if (!use.length) return p;
    for (const t of gapDays(ctx)) { let s = 0, w = 0; for (const o of use) { const v = o.d.c[t]; if (!ok(v)) continue; s += o.w * (add ? v - o.m.md + o.m.mx : o.m.mx / o.m.md * v); w += o.w; } if (w) p[t] = finish(ctx, s / w); }
    return p;
  };
  M.idw = ctx => {
    const p = blank(ctx), use = ctx.donors.filter(d => ok(d.dist)).sort((a, b) => a.dist - b.dist);
    if (!use.length) return p;
    for (const t of gapDays(ctx)) { let s = 0, w = 0, k = 0; for (const d of use) { const v = d.c[t]; if (!ok(v)) continue; const ww = 1 / Math.max(0.5, d.dist) ** 2; s += ww * v; w += ww; if (++k >= 4) break; } if (w) p[t] = finish(ctx, s / w); }
    return p;
  };
  M.area = ctx => {
    const p = blank(ctx), use = ctx.donors.filter(d => ok(d.areaRatio));
    for (const t of gapDays(ctx)) for (const d of use) { const v = d.c[t]; if (ok(v)) { p[t] = Math.max(0, v * d.areaRatio); break; } }
    return p;
  };
  function regFits(ctx, key, selFor) {
    if (ctx.cache[key]) return ctx.cache[key];
    const origin = ctx.type === 'rain';
    return (ctx.cache[key] = ctx.donors.map(d => selFor(d, (sel) => { const { X, Y } = pairs(ctx, d, sel); const f = linfit(X, Y, origin); if (f) f.sm = smear(ctx, f, X, Y); return f; })));
  }
  M.reg = ctx => {
    const p = blank(ctx), fits = regFits(ctx, 'reg', (d, fit) => fit(null));
    for (const t of gapDays(ctx)) for (let k = 0; k < ctx.donors.length; k++) { const f = fits[k], v = ctx.donors[k].ct[t]; if (f && ok(v)) { p[t] = finish(ctx, back(ctx, f.a + f.b * v, f.sm)); break; } }
    return p;
  };
  M.regm = ctx => {
    const p = blank(ctx), D = ctx.D, need = D.step === 'day' ? 40 : 8;
    const fits = regFits(ctx, 'regm', (d, fit) => { const g = fit(null), m = [null]; for (let mo = 1; mo <= 12; mo++) { const f = fit(t => D.month[t] === mo); m.push(f && f.n >= need ? f : g); } return m; });
    for (const t of gapDays(ctx)) for (let k = 0; k < ctx.donors.length; k++) { const f = fits[k] && fits[k][D.month[t]], v = ctx.donors[k].ct[t]; if (f && ok(v)) { p[t] = finish(ctx, back(ctx, f.a + f.b * v, f.sm)); break; } }
    return p;
  };
  M.move = ctx => {
    const p = blank(ctx), D = ctx.D, need = D.step === 'day' ? 40 : 8;
    const fit = (d, sel) => { const { X, Y } = pairs(ctx, d, sel); if (X.length < 5) return null; const sx = GF.sd(X), sy = GF.sd(Y); if (!(sx > 0)) return null; const r = pearson(X, Y).r; return { mx: GF.mean(X), my: GF.mean(Y), k: (r < 0 ? -1 : 1) * sy / sx, n: X.length }; };
    const fits = ctx.cache.move || (ctx.cache.move = ctx.donors.map(d => { const g = fit(d, null), m = [null]; for (let mo = 1; mo <= 12; mo++) { const f = fit(d, t => D.month[t] === mo); m.push(f && f.n >= need ? f : g); } return m; }));
    for (const t of gapDays(ctx)) for (let k = 0; k < ctx.donors.length; k++) { const f = fits[k][D.month[t]], v = ctx.donors[k].ct[t]; if (f && ok(v)) { p[t] = finish(ctx, back(ctx, f.my + f.k * (v - f.mx))); break; } }
    return p;
  };
  M.mlr = ctx => {
    const p = blank(ctx), D = ctx.D, use = ctx.donors.slice(0, 3);
    if (!use.length) return p;
    const group = t => D.step === 'day' ? SEASON(D.month[t]) : 0;
    const cache = new Map();
    const fitFor = (mask, g) => {
      const key = mask + '|' + g; if (cache.has(key)) return cache.get(key);
      const idx = use.map((d, k) => k).filter(k => mask & (1 << k)), Xs = [], Y = [];
      for (let t = 0; t < ctx.n; t++) { if (!ok(ctx.xt[t]) || group(t) !== g) continue; const row = [1]; let good = true; for (const k of idx) { const v = use[k].ct[t]; if (!ok(v)) { good = false; break; } row.push(v); } if (good) { Xs.push(row); Y.push(ctx.xt[t]); } }
      let res = null;
      if (Xs.length >= 10 * (idx.length + 1)) {
        const m = idx.length + 1, A = Array.from({ length: m }, () => new Array(m).fill(0)), b = new Array(m).fill(0);
        for (let i = 0; i < Xs.length; i++) for (let r = 0; r < m; r++) { b[r] += Xs[i][r] * Y[i]; for (let c = 0; c < m; c++) A[r][c] += Xs[i][r] * Xs[i][c]; }
        for (let r = 1; r < m; r++) A[r][r] *= 1.000001;
        const beta = solve(A, b);
        if (beta) { let sm = 1; if (ctx.tr.log) { let s = 0; for (let i = 0; i < Xs.length; i++) { let yh = 0; for (let r = 0; r < m; r++) yh += beta[r] * Xs[i][r]; s += Math.exp(Y[i] - yh); } sm = Math.min(1.5, s / Xs.length); } res = { beta, idx, sm }; }
      }
      cache.set(key, res); return res;
    };
    for (const t of gapDays(ctx)) {
      let mask = 0; use.forEach((d, k) => { if (ok(d.ct[t])) mask |= 1 << k; });
      // try the full set of available donors first, then smaller sets
      for (let m = mask; m > 0; m = (m - 1) & mask) {
        const f = fitFor(m, group(t)); if (!f) continue;
        let yh = f.beta[0]; f.idx.forEach((k, i) => { yh += f.beta[i + 1] * use[k].ct[t]; });
        p[t] = finish(ctx, back(ctx, yh, f.sm)); break;
      }
    }
    return p;
  };
  M.qm = ctx => {
    const p = blank(ctx), D = ctx.D;
    const sorted = ctx.cache.qm || (ctx.cache.qm = (() => {
      const tgt = Array.from({ length: 13 }, () => []);
      for (let t = 0; t < ctx.n; t++) if (ok(ctx.x[t])) tgt[D.month[t]].push(ctx.x[t]);
      tgt.forEach(a => a.sort((x, y) => x - y));
      const dn = ctx.donors.map(d => { const a = Array.from({ length: 13 }, () => []); for (let t = 0; t < ctx.n; t++) if (ok(d.c[t])) a[D.month[t]].push(d.c[t]); a.forEach(v => v.sort((x, y) => x - y)); return a; });
      return { tgt, dn };
    })());
    const rankP = (s, v) => { // mid-rank plotting position of v in sorted s
      let lo = 0, hi = s.length; while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < v) lo = m + 1; else hi = m; }
      let up = lo; while (up < s.length && s[up] === v) up++;
      return ((lo + up) / 2) / s.length;
    };
    const need = D.step === 'day' ? 60 : 8;
    for (const t of gapDays(ctx)) {
      const mo = D.month[t], T = sorted.tgt[mo]; if (T.length < need) continue;
      for (let k = 0; k < ctx.donors.length; k++) {
        const v = ctx.donors[k].c[t], S = sorted.dn[k][mo]; if (!ok(v) || S.length < need) continue;
        if (ctx.type === 'rain' && v < 0.1) { p[t] = 0; break; }
        const q = Math.min(1, Math.max(0, rankP(S, v)));
        p[t] = finish(ctx, GF.qSorted(T, q)); break;
      }
    }
    return p;
  };
  M.knn = ctx => {
    const p = blank(ctx), D = ctx.D, use = ctx.donors.slice(0, 3), K = 7;
    if (!use.length) return p;
    const P = D.period, W = D.step === 'day' ? 30 : 1;
    const sds = use.map(d => GF.sd(d.ct) || 1);
    const bySlot = ctx.cache.knnSlots || (ctx.cache.knnSlots = (() => { const b = Array.from({ length: P }, () => []); for (let t = 0; t < ctx.n; t++) if (ok(ctx.xt[t])) b[D.doy[t]].push(t); return b; })());
    const val = t => ctx.type === 'flow' ? ctx.xt[t] : ctx.x[t];
    for (const t of gapDays(ctx)) {
      const f = use.map(d => d.ct[t]), have = f.map(ok); if (!have.some(Boolean)) continue;
      const best = []; // [dist, value]
      for (let k = -W; k <= W; k++) {
        for (const u of bySlot[(D.doy[t] + k + P) % P]) {
          let s = 0, c = 0;
          for (let j = 0; j < use.length; j++) { if (!have[j]) continue; const v = use[j].ct[u]; if (!ok(v)) { c = -1; break; } s += ((f[j] - v) / sds[j]) ** 2; c++; }
          if (c <= 0) continue;
          const dd = Math.sqrt(s / c);
          if (best.length < K) { best.push([dd, val(u)]); best.sort((a, b) => a[0] - b[0]); }
          else if (dd < best[K - 1][0]) { best[K - 1] = [dd, val(u)]; best.sort((a, b) => a[0] - b[0]); }
        }
      }
      if (best.length < 3) continue;
      let s = 0, w = 0; for (const [dd, v] of best) { const ww = 1 / (dd + 0.05); s += ww * v; w += ww; }
      p[t] = ctx.type === 'flow' ? back(ctx, s / w) : finish(ctx, s / w);
    }
    return p;
  };
  GF.run = (id, ctx) => M[id](ctx);

  /* ================= scores ================= */
  /* obs and sim are plain arrays of matching values; tr is the transform used for the band */
  GF.score = (obs, sim, type, tr) => {
    const n = obs.length; if (n < 3) return { n };
    const mo = GF.mean(obs), ms = GF.mean(sim);
    let sse = 0, sae = 0, sso = 0, ss = 0, cov = 0, so = 0, sp = 0;
    for (let i = 0; i < n; i++) { const e = sim[i] - obs[i]; sse += e * e; sae += Math.abs(e); sso += (obs[i] - mo) ** 2; ss += (sim[i] - ms) ** 2; cov += (obs[i] - mo) * (sim[i] - ms); so += obs[i]; sp += sim[i]; }
    const r = sso > 0 && ss > 0 ? cov / Math.sqrt(sso * ss) : NaN;
    const alpha = sso > 0 ? Math.sqrt(ss / sso) : NaN, beta = mo !== 0 ? ms / mo : NaN;
    const out = {
      n, nse: sso > 0 ? 1 - sse / sso : NaN, rmse: Math.sqrt(sse / n), mae: sae / n,
      pbias: so !== 0 ? 100 * (sp - so) / so : NaN, r2: ok(r) ? r * r : NaN,
      kge: ok(r) && ok(alpha) && ok(beta) ? 1 - Math.sqrt((r - 1) ** 2 + (alpha - 1) ** 2 + (beta - 1) ** 2) : NaN
    };
    const fo = obs.map(v => tr.f(v)), fs = sim.map(v => tr.f(v));
    // half-width of the 90% range = 90th percentile of the absolute errors (in logs for flow);
    // stored divided by 1.645 so it can be used like a standard deviation. Works for heavy-tailed errors too.
    const ae = fs.map((v, i) => Math.abs(v - fo[i])).sort((a, b) => a - b);
    out.sdT = GF.qSorted(ae, 0.9) / 1.645;
    if (type === 'flow') { const m = GF.mean(fo); let a = 0, b = 0; for (let i = 0; i < n; i++) { a += (fs[i] - fo[i]) ** 2; b += (fo[i] - m) ** 2; } out.lognse = b > 0 ? 1 - a / b : NaN; }
    if (type === 'rain') { let hit = 0; for (let i = 0; i < n; i++) if ((obs[i] >= 1) === (sim[i] >= 1)) hit++; out.wetdry = 100 * hit / n; }
    return out;
  };
  GF.METRICS = {
    nse: { name: 'NSE', long: 'Nash–Sutcliffe efficiency', better: 'high', d: 3 },
    kge: { name: 'KGE', long: 'Kling–Gupta efficiency', better: 'high', d: 3 },
    lognse: { name: 'NSE of log flow', long: 'NSE of log flows (low flows matter more)', better: 'high', d: 3, flow: true },
    rmse: { name: 'RMSE', long: 'Root mean square error', better: 'low', d: 3 },
    mae: { name: 'MAE', long: 'Mean absolute error', better: 'low', d: 3 },
    pbias: { name: 'PBIAS (%)', long: 'Percent bias', better: 'zero', d: 1 },
    r2: { name: 'R²', long: 'Coefficient of determination', better: 'high', d: 3 },
    wetdry: { name: 'Wet–dry match (%)', long: 'Days correctly called wet (1 mm or more) or dry', better: 'high', d: 1, rain: true }
  };
  const better = (metric, a, b) => { // is score a better than b?
    const m = GF.METRICS[metric], A = a[metric], B = b[metric];
    if (!ok(A)) return false; if (!ok(B)) return true;
    return m.better === 'high' ? A > B : m.better === 'low' ? A < B : Math.abs(A) < Math.abs(B);
  };

  /* ================= testing with made-up gaps ================= */
  /* Places artificial gaps of each length class where the record is complete.
     Returns one set of gaps per class. */
  GF.makeTestGaps = (x, step, opt) => {
    const R = GF.rng(opt.seed || 7), C = GF.CLASSES[step], n = x.length, sets = [];
    for (let c = 0; c < C.length; c++) {
      let [lo, hi] = C[c].test;
      if (ok(opt.maxGap) && opt.maxGap > 0) hi = Math.min(hi, opt.maxGap);
      if (hi < lo) { sets.push({ cls: c, gaps: [], skipped: 'Gaps this long are not filled with your settings.' }); continue; }
      const taken = new Uint8Array(n), gaps = [];
      for (let tries = 0; tries < 6000 && gaps.length < opt.nPer; tries++) {
        const L = lo + Math.floor(R() * (hi - lo + 1)), s = 2 + Math.floor(R() * (n - L - 4)), e = s + L - 1;
        if (s < 2 || e > n - 3) continue;
        let good = true;
        for (let t = s - 2; t <= e + 2; t++) if (!ok(x[t]) || taken[t]) { good = false; break; }
        if (!good) continue;
        for (let t = Math.max(0, s - L - 3); t <= Math.min(n - 1, e + L + 3); t++) taken[t] = 1;
        gaps.push([s, e]);
      }
      sets.push({ cls: c, gaps, skipped: gaps.length < 5 ? 'Not enough complete stretches of record to test gaps this long.' : null });
    }
    return sets;
  };

  /* Tests every method on one class of made-up gaps.
     Returns per method: score, predictions at hidden points (for the ensemble and charts). */
  GF.testClass = (D, x, donors, methods, set, opt) => {
    const xm = Float64Array.from(x), hidden = [], gapOf = [];
    set.gaps.forEach(([s, e], g) => { for (let t = s; t <= e; t++) { hidden.push(t); gapOf.push(g); xm[t] = NaN; } });
    const ctx = GF.context(D, xm, donors, { ...opt, extend: false });
    const trFull = GF.transform(opt.type, x);
    const res = {};
    for (const id of methods) {
      let p; try { p = GF.run(id, ctx); } catch (e) { p = null; }
      const obs = [], sim = [], pred = new Float64Array(hidden.length).fill(NaN);
      if (p) hidden.forEach((t, k) => { if (ok(p[t])) { obs.push(x[t]); sim.push(p[t]); pred[k] = p[t]; } });
      const sc = GF.score(obs, sim, opt.type, trFull);
      sc.cover = hidden.length ? 100 * obs.length / hidden.length : 0;
      sc.inband = bandCheck(hidden, gapOf, x, pred, trFull);
      res[id] = { score: sc, pred };
    }
    return { hidden, gapOf, obs: hidden.map(t => x[t]), res };
  };
  /* share of real values inside the 90% range, when the range width is learnt from the other half of the test gaps */
  function bandCheck(hidden, gapOf, x, pred, tr) {
    const err = [[], []];
    hidden.forEach((t, k) => { if (ok(pred[k])) err[gapOf[k] % 2].push(tr.f(x[t]) - tr.f(pred[k])); });
    if (err[0].length < 5 || err[1].length < 5) return NaN;
    let inside = 0, tot = 0;
    for (const h of [0, 1]) { const w = GF.qSorted(err[1 - h].map(Math.abs).sort((a, b) => a - b), 0.9); for (const v of err[h]) { tot++; if (Math.abs(v) <= w) inside++; } }
    return 100 * inside / tot;
  }
  /* order used when no test could be run: a sensible order from the hydrology literature */
  GF.defaultOrder = (type, step, cls) => {
    const self = type === 'rain' ? ['bridge', 'clim'] : cls === 0 ? ['loglin', 'pchip', 'lin', 'bridge', 'clim'] : ['bridge', 'loglin', 'clim'];
    const nb = type === 'rain' ? ['ccw', 'nr', 'idw', 'mlr', 'knn', 'regm', 'reg', 'qm'] : ['mlr', 'regm', 'move', 'knn', 'reg', 'qm', 'area', 'ccw', 'nr'];
    return cls === 0 && type !== 'rain' ? [...self.slice(0, 3), ...nb, ...self.slice(3)] : [...nb, ...self];
  };
  /* ranks methods for one class. Methods that fill less than minCover % of the test values go after the others. */
  GF.rank = (res, metric, minCover = 60) => {
    const ids = Object.keys(res).filter(id => res[id].score.n >= 3 && ok(res[id].score[metric]));
    const full = ids.filter(id => res[id].score.cover >= minCover), part = ids.filter(id => res[id].score.cover < minCover);
    const sorter = (a, b) => better(metric, res[a].score, res[b].score) ? -1 : better(metric, res[b].score, res[a].score) ? 1 : 0;
    return [...full.sort(sorter), ...part.sort(sorter)];
  };
  /* adds an "average of the top three" entry, worked in transformed units */
  GF.addEnsemble = (test, order, type, tr) => {
    const top = order.filter(id => test.res[id].score.cover >= 60).slice(0, 3);
    if (top.length < 2) return null;
    const pred = new Float64Array(test.hidden.length).fill(NaN), obs = [], sim = [];
    for (let k = 0; k < test.hidden.length; k++) {
      let s = 0, c = 0; for (const id of top) { const v = test.res[id].pred[k]; if (ok(v)) { s += tr.f(v); c++; } }
      if (c) { const v = tr.inv(s / c); pred[k] = type === 'other' ? v : Math.max(0, v); obs.push(test.obs[k]); sim.push(pred[k]); }
    }
    const sc = GF.score(obs, sim, type, tr); sc.cover = 100 * obs.length / test.hidden.length;
    sc.inband = bandCheck(test.hidden, test.gapOf, test.hidden.map((_, k) => test.obs[k]).reduce((a, v, k) => { a[test.hidden[k]] = v; return a; }, []), pred, tr);
    test.res.ens = { score: sc, pred, members: top };
    return top;
  };

  /* ================= filling the real gaps ================= */
  /* plan: per class { order: [method ids], sd: {id: sdT} , members: [ids for ens] }.
     mode: 'best' or a method id. Returns filled values, method used, and a 90% band. */
  GF.fill = (D, x, donors, opt, plan, mode, preds) => {
    const ctx = GF.context(D, x, donors, opt);
    const n = D.n, out = Float64Array.from(x), lo = new Float64Array(n).fill(NaN), hi = new Float64Array(n).fill(NaN);
    const used = new Array(n).fill(''); // '' observed, id of method, or 'missing'
    const P = preds || {};
    const get = id => { if (!P[id]) { try { P[id] = GF.run(id, ctx); } catch (e) { P[id] = new Float64Array(n).fill(NaN); } } return P[id]; };
    const tr = ctx.tr, z = 1.645;
    const band = (v, sd) => {
      if (!ok(sd) || !ok(v)) return [NaN, NaN];
      if (opt.type === 'flow') { const c = tr.f(v); return [tr.inv(c - z * sd), tr.inv(c + z * sd)]; }
      const a = v - z * sd, b = v + z * sd; return opt.type === 'rain' ? [Math.max(0, a), b] : [a, b];
    };
    let skippedLong = 0;
    for (const g of ctx.gaps) {
      const c = GF.classIndex(D.step, g.len);
      let pl = plan ? (plan[c] || nearestPlan(plan, c)) : null;
      if (!pl && mode === 'best') pl = { order: GF.defaultOrder(opt.type, D.step, c).filter(id => (opt.allowed || []).includes(id)), sd: {}, members: [], fallback: true };
      const tooLong = opt.maxGap > 0 && g.len > opt.maxGap;
      for (let t = g.i0; t <= g.i1; t++) {
        used[t] = 'missing';
        if (tooLong) { skippedLong++; continue; }
        const order = mode === 'best' ? (pl ? pl.order : []) : [mode];
        for (const id of order) {
          let v;
          if (id === 'ens') {
            let s = 0, k = 0; for (const m of pl.members) { const q = get(m)[t]; if (ok(q)) { s += tr.f(q); k++; } }
            v = k ? (opt.type === 'other' ? tr.inv(s / k) : Math.max(0, tr.inv(s / k))) : NaN;
          } else v = get(id)[t];
          if (ok(v)) { out[t] = v; used[t] = id; [lo[t], hi[t]] = band(v, pl && pl.sd ? pl.sd[id] : NaN); break; }
        }
      }
    }
    return { out, used, lo, hi, gaps: ctx.gaps, skippedLong, preds: P };
  };
  function nearestPlan(plan, c) { for (let d = 1; d < 4; d++) { if (plan[c - d]) return plan[c - d]; if (plan[c + d]) return plan[c + d]; } return null; }

  /* ================= example data (made up) ================= */
  /* Four gauges on one monsoon river, 1996–2020, from a simple rain and two-store model. */
  GF.exampleFlow = () => {
    const R = GF.rng(11), d0 = GF.toDay(1996, 1, 1), d1 = GF.toDay(2020, 12, 31), n = d1 - d0 + 1;
    const gauges = [
      { name: 'Upper gauge', area: 420, lag: 0, k: [0.82, 0.985], f: 0.55, lat: 14.12, lon: 74.98 },
      { name: 'Tributary gauge', area: 310, lag: 0, k: [0.78, 0.975], f: 0.6, lat: 14.02, lon: 74.83 },
      { name: 'Main gauge', area: 1480, lag: 1, k: [0.86, 0.988], f: 0.5, lat: 14.20, lon: 74.62 },
      { name: 'Lower gauge', area: 2650, lag: 2, k: [0.88, 0.99], f: 0.48, lat: 14.27, lon: 74.45 }
    ];
    const rainBase = new Float64Array(n);
    let wetPrev = false;
    for (let i = 0; i < n; i++) {
      const [y, m] = GF.ymd(d0 + i), mon = m >= 6 && m <= 9, post = m === 10 || m === 11, pre = m === 5;
      const yearFactor = 0.75 + 0.5 * GF.rng(y)();
      const p = mon ? (wetPrev ? 0.88 : 0.6) : post ? (wetPrev ? 0.45 : 0.18) : pre ? 0.12 : 0.03;
      wetPrev = R() < p;
      rainBase[i] = wetPrev ? -Math.log(R()) * (mon ? 24 : 10) * yearFactor : 0;
    }
    const map = new Map();
    gauges.forEach((g, gi) => {
      const Rg = GF.rng(100 + gi); let s1 = 5, s2 = 60; const q = [];
      for (let i = 0; i < n; i++) {
        const local = Rg() < 0.08 ? -Math.log(Rg()) * 12 : 0; // showers that hit only this catchment
        const r = rainBase[Math.max(0, i - g.lag)] * Math.exp(1.1 * (Rg() - 0.5)) * (Rg() < 0.1 ? 0.2 : 1) * (gi === 1 ? 1.1 : 1) + local;
        const [, m] = GF.ymd(d0 + i), et = m >= 3 && m <= 5 ? 4.5 : 3;
        const eff = Math.max(0, r - 2), quick = eff * g.f, slow = eff * (1 - g.f) * 0.6;
        s1 = s1 * g.k[0] + quick; s2 = Math.max(0, s2 * g.k[1] + slow - (s2 > 5 ? et * 0.02 : 0));
        const mm = s1 * (1 - g.k[0]) + s2 * (1 - g.k[1]);
        q.push(mm * g.area / 86.4);
      }
      map.set(g.name, q.map((v, i) => [d0 + i, +(v * Math.exp(0.04 * (Rg() - 0.5))).toFixed(v < 10 ? 3 : 2)]));
    });
    const put = (nm, a, b, v) => { const arr = map.get(nm); for (let i = a; i <= b && i < arr.length; i++) arr[i][1] = v; };
    const at = (y, m, d) => GF.toDay(y, m, d) - d0;
    // gaps in the main gauge, short to very long
    put('Main gauge', at(1998, 2, 10), at(1998, 2, 11), NaN);
    put('Main gauge', at(1999, 7, 14), at(1999, 7, 16), NaN);
    put('Main gauge', at(2001, 12, 3), at(2001, 12, 12), NaN);
    put('Main gauge', at(2003, 8, 1), at(2003, 8, 20), NaN);
    put('Main gauge', at(2005, 3, 1), at(2005, 3, 31), NaN);
    put('Main gauge', at(2007, 6, 20), at(2007, 7, 25), NaN);
    put('Main gauge', at(2010, 10, 5), at(2010, 10, 8), NaN);
    put('Main gauge', at(2012, 1, 1), at(2012, 4, 30), NaN);
    put('Main gauge', at(2014, 9, 2), at(2014, 9, 14), NaN);
    put('Main gauge', at(2016, 7, 1), at(2016, 7, 1), NaN);
    put('Main gauge', at(2018, 8, 5), at(2018, 8, 30), NaN);
    put('Main gauge', at(2019, 11, 20), at(2019, 11, 22), -999);
    // errors: a spike, a stuck gauge and a negative value
    { const a = map.get('Main gauge'), i = at(2009, 1, 15); a[i][1] = +(a[i][1] * 30).toFixed(2); }
    { const a = map.get('Main gauge'), i = at(2015, 2, 1), v = a[i][1]; put('Main gauge', i, i + 11, v); }
    { const a = map.get('Main gauge'); a[at(2004, 4, 4)][1] = -3.2; }
    // gaps in neighbours too, some overlapping the main gauge gaps
    put('Upper gauge', at(2007, 7, 1), at(2007, 8, 15), NaN);
    put('Upper gauge', at(2000, 1, 1), at(2000, 6, 30), NaN);
    put('Tributary gauge', at(2012, 3, 1), at(2012, 5, 31), NaN);
    put('Lower gauge', at(1996, 1, 1), at(1999, 12, 31), NaN);
    put('Lower gauge', at(2018, 8, 20), at(2018, 9, 10), NaN);
    const coords = new Map(gauges.map(g => [g.name, { lat: g.lat, lon: g.lon, area: g.area }]));
    return { map, coords };
  };
  /* Five rain gauges, 2001–2015, one reading lower from 2009 */
  GF.exampleRain = () => {
    const R = GF.rng(3), lo = GF.toDay(2001, 1, 1), n = GF.toDay(2015, 12, 31) - lo + 1;
    const st = [['Station A', 1.2, 13.10, 75.20], ['Station B', 1.0, 13.30, 75.10], ['Station C', 0.8, 12.90, 75.40], ['Station D', 1.1, 13.20, 75.50], ['Station E', 0.6, 12.70, 75.00]];
    const map = new Map(st.map(s => [s[0], []]));
    for (let i = 0; i < n; i++) {
      const [y, m] = GF.ymd(lo + i), mon = m >= 6 && m <= 9, p = mon ? 0.8 : (m === 10 || m === 11) ? 0.25 : 0.04, wet = R() < p, base = wet ? -Math.log(R()) * (mon ? 22 : 8) : 0;
      st.forEach(([nm, k]) => { let v = wet && R() < 0.85 ? Math.max(0, base * k * Math.exp(R() - 0.5)) : (R() < 0.02 ? R() * 3 : 0); if (nm === 'Station D' && y >= 2009) v *= 0.72; map.get(nm).push([lo + i, +v.toFixed(1)]); });
    }
    const put = (nm, a, b, v) => { const arr = map.get(nm); for (let i = a; i <= b; i++) arr[i][1] = v; };
    put('Station B', 800, 1100, NaN); put('Station C', 2000, 2060, NaN); put('Station D', 3100, 3500, NaN); put('Station A', 4000, 4030, NaN); put('Station A', 1210, 1214, NaN); put('Station A', 2500, 2501, NaN);
    put('Station E', 150, 151, -999);
    map.get('Station C')[1500][1] = 920; map.get('Station A')[200][1] = -5; put('Station D', 1300, 1306, 12.4); map.get('Station E')[50][1] = 140;
    const coords = new Map(st.map(s => [s[0], { lat: s[2], lon: s[3], area: NaN }]));
    return { map, coords };
  };
  GF.exampleMonthly = () => {
    const { map: dm, coords } = GF.exampleRain(), out = new Map();
    for (const [s, a] of dm) {
      const acc = new Map();
      for (const [d, v] of a) { const [y, m] = GF.ymd(d), k = y * 12 + m - 1; if (!acc.has(k)) acc.set(k, [0, 0, 0]); const e = acc.get(k); e[2]++; if (ok(v) && v >= 0) { e[0] += v; e[1]++; } }
      out.set(s, [...acc].map(([k, [sum, c, tot]]) => [k, c / tot >= 0.9 ? +(sum * tot / c).toFixed(1) : NaN]));
    }
    out.get('Station A')[30][1] = 9999; out.get('Station C')[70][1] = NaN; out.get('Station C')[71][1] = NaN;
    return { map: out, coords };
  };

  root.GF = GF;
  if (typeof module !== 'undefined') module.exports = GF;
})(typeof window !== 'undefined' ? window : globalThis);
