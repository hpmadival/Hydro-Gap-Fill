/* Shared helpers for the hydrology tools: reading files, statistics,
   charts, downloads and the step-by-step layout. No external libraries
   are required, except SheetJS (optional) for reading Excel files. */
window.H = (() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  /* readable names: underscores become spaces */
  const nice = n => String(n ?? '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

  /* ---------- reading tables ---------- */
  function splitLine(l, d) {
    if (l.indexOf('"') < 0) return l.split(d);
    const o = []; let c = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (ch === '"') { if (q && l[i + 1] === '"') { c += '"'; i++ } else q = !q }
      else if (ch === d && !q) { o.push(c); c = '' } else c += ch;
    }
    o.push(c); return o;
  }
  function parseCSV(text) {
    const lines = String(text).replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim() !== '');
    if (!lines.length) throw Error('The file is empty.');
    // skip title lines above the real header (common in downloaded reports)
    let start = 0;
    const count = (l, c) => l.split(c).length;
    const best = l => Math.max(count(l, ','), count(l, '\t'), count(l, ';'));
    const widest = Math.max(...lines.slice(0, 30).map(best));
    while (start < Math.min(20, lines.length - 1) && best(lines[start]) < Math.max(2, widest * 0.6)) start++;
    const L = lines.slice(start);
    const d = [',', '\t', ';'].map(c => [c, count(L[0], c)]).sort((a, b) => b[1] - a[1])[0][0];
    const head = splitLine(L[0], d).map(h => h.trim().replace(/^"|"$/g, ''));
    const rows = L.slice(1).map(l => splitLine(l, d).map(v => v.trim().replace(/^"|"$/g, '')));
    return { head, rows };
  }
  async function readTable(file) {
    const name = file.name || 'file';
    if (/\.(xlsx|xls)$/i.test(name)) {
      if (!window.XLSX) throw Error('Excel reading is not available offline. Save the sheet as CSV and try again.');
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const csv = XLSX.utils.sheet_to_csv(ws, { dateNF: 'yyyy-mm-dd' });
      return { ...parseCSV(csv), name };
    }
    return { ...parseCSV(await file.text()), name };
  }

  /* ---------- dates ---------- */
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const toDay = (y, m, d) => Math.round(Date.UTC(y, m - 1, d) / 864e5);
  const ymd = day => { const d = new Date(day * 864e5); return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()] };
  const iso = day => { const [y, m, d] = ymd(day); return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0') };
  const monIdx = s => MON.findIndex(m => m.toLowerCase() === String(s).slice(0, 3).toLowerCase()) + 1;
  function parseDate(s) {
    s = String(s ?? '').trim().replace(/^"|"$/g, ''); let m;
    if (m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/)) return toDay(+m[1], +m[2], +m[3]);
    if (m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/)) return toDay(+m[3], +m[2], +m[1]);
    if (m = s.match(/^(\d{1,2})[-\/ ]([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{2,4})/)) { const y = +m[3] < 100 ? 1900 + +m[3] + (+m[3] < 50 ? 100 : 0) : +m[3]; const mo = monIdx(m[2]); if (mo) return toDay(y, mo, +m[1]) }
    if (m = s.match(/^(\d{4})(\d{2})(\d{2})$/)) return toDay(+m[1], +m[2], +m[3]);
    if (m = s.match(/^(\d{4})[-\/.](\d{1,2})$/)) return toDay(+m[1], +m[2], 1);
    if (m = s.match(/^([A-Za-z]{3})[A-Za-z]*[-\/ ](\d{4})$/)) { const mo = monIdx(m[1]); if (mo) return toDay(+m[2], mo, 1) }
    return NaN;
  }

  /* ---------- statistics ---------- */
  const mean = a => { let s = 0; for (const v of a) s += v; return s / a.length };
  const sd = (a, m = mean(a)) => { let s = 0; for (const v of a) s += (v - m) ** 2; return Math.sqrt(s / (a.length - 1)) };
  function quant(a, p) { if (!a.length) return NaN; const s = Float64Array.from(a).sort(); const h = (s.length - 1) * p, i = Math.floor(h); return s[i] + (s[Math.min(i + 1, s.length - 1)] - s[i]) * (h - i) }
  const med = a => quant(a, 0.5);
  function skew(a) { const n = a.length; if (n < 3) return NaN; const m = mean(a), s = sd(a, m); if (!s) return 0; let t = 0; for (const v of a) t += ((v - m) / s) ** 3; return t * n / ((n - 1) * (n - 2)) }
  function pearson(x, y) { const mx = mean(x), my = mean(y); let a = 0, b = 0, c = 0; for (let i = 0; i < x.length; i++) { const dx = x[i] - mx, dy = y[i] - my; a += dx * dy; b += dx * dx; c += dy * dy } return b && c ? a / Math.sqrt(b * c) : NaN }
  function ranks(a) { const o = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]), r = new Array(a.length); for (let i = 0; i < o.length;) { let j = i; while (j + 1 < o.length && o[j + 1][0] === o[i][0]) j++; for (let k = i; k <= j; k++) r[o[k][1]] = (i + j) / 2 + 1; i = j + 1 } return r }
  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296 } }
  function metrics(o, p) {
    const n = o.length; if (!n) return {};
    const mo = mean(o), mp = mean(p); let se = 0, ae = 0, st = 0, sp = 0, so = 0;
    for (let i = 0; i < n; i++) { se += (o[i] - p[i]) ** 2; ae += Math.abs(o[i] - p[i]); st += (o[i] - mo) ** 2; sp += p[i] - o[i]; so += o[i] }
    const r = n > 2 ? pearson(o, p) : NaN, so2 = n > 1 ? sd(o, mo) : NaN, sp2 = n > 1 ? sd(p, mp) : NaN;
    return { n, r2: r * r, nse: st ? 1 - se / st : NaN, rmse: Math.sqrt(se / n), mae: ae / n, pbias: so ? 100 * sp / so : NaN, kge: 1 - Math.sqrt((r - 1) ** 2 + (sp2 / so2 - 1) ** 2 + (mp / mo - 1) ** 2) };
  }
  const fmt = (v, p = 3) => { if (v === null || v === undefined || !isFinite(v)) return '–'; const a = Math.abs(v); if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(p - 1).replace('e', '×10^'); return String(+v.toPrecision(p)) };

  /* ---------- downloads ---------- */
  function download(name, data, type = 'text/csv') {
    const blob = data instanceof Blob ? data : new Blob([data], { type: type + ';charset=utf-8' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 1500);
  }
  const csvCell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s };
  const toCSV = rows => rows.map(r => r.map(csvCell).join(',')).join('\n');
  async function copy(text, el) { try { await navigator.clipboard.writeText(text); if (el) flash(el, 'Copied.') } catch (e) { if (el) flash(el, 'Copy was blocked by the browser.') } }
  function flash(el, t) { el.textContent = t; setTimeout(() => { if (el.textContent === t) el.textContent = '' }, 5000) }
  function saveFigure(svg, name, asSVG) {
    if (!svg) return;
    const src = new XMLSerializer().serializeToString(svg);
    if (asSVG) return download(name + '.svg', src, 'image/svg+xml');
    const W = +svg.getAttribute('width'), Hh = +svg.getAttribute('height'), img = new Image();
    const url = URL.createObjectURL(new Blob([src], { type: 'image/svg+xml' }));
    img.onload = () => { const c = document.createElement('canvas'); c.width = W * 4; c.height = Hh * 4; const x = c.getContext('2d'); x.scale(4, 4); x.drawImage(img, 0, 0); URL.revokeObjectURL(url); c.toBlob(b => download(name + '.png', b), 'image/png') };
    img.src = url;
  }

  /* ---------- charts (SVG, publication style) ---------- */
  const FONT = "'Times New Roman',Times,serif";
  function niceTicks(min, max, cnt) { const sp = max - min || 1; let st = Math.pow(10, Math.floor(Math.log10(sp / cnt))); const er = sp / cnt / st; if (er >= 7.5) st *= 10; else if (er >= 3.5) st *= 5; else if (er >= 1.5) st *= 2; const t = []; for (let v = Math.ceil(min / st) * st; v <= max + st * 1e-9; v += st) t.push(+v.toPrecision(12)); return t }
  function logTicks(min, max) { const a = Math.floor(Math.log10(min)), b = Math.ceil(Math.log10(max)), t = []; for (let e = a; e <= b; e++) { const p = 10 ** e; for (const k of (b - a <= 2 ? [1, 2, 5] : [1])) if (p * k >= min * 0.999 && p * k <= max * 1.001) t.push(p * k) } return t }
  const tickLab = v => String(+(+v).toPrecision(4));
  /* X, Y: {min, max, log, ticks:[[value,label]]}; returns scales and axis SVG */
  function axes(W, Hh, m, X, Y, xl, yl, id) {
    const lin = (a, lo, hi, p0, p1) => p0 + (a - lo) / (hi - lo) * (p1 - p0);
    const sx = X.log ? v => lin(Math.log10(v), Math.log10(X.min), Math.log10(X.max), m.l, W - m.r) : v => lin(v, X.min, X.max, m.l, W - m.r);
    const sy = Y.log ? v => lin(Math.log10(v), Math.log10(Y.min), Math.log10(Y.max), Hh - m.b, m.t) : v => lin(v, Y.min, Y.max, Hh - m.b, m.t);
    const small = W < 480; let g = '';
    (Y.ticks || (Y.log ? logTicks(Y.min, Y.max) : niceTicks(Y.min, Y.max, small ? 4 : 6)).map(v => [v, tickLab(v)])).forEach(([v, t]) => { const y = sy(v).toFixed(1); g += `<line x1="${m.l}" x2="${W - m.r}" y1="${y}" y2="${y}" stroke="#e6ebee"/><text x="${m.l - 7}" y="${y}" dy="4" text-anchor="end">${esc(t)}</text>` });
    (X.ticks || (X.log ? logTicks(X.min, X.max) : niceTicks(X.min, X.max, small ? 4 : 6)).map(v => [v, tickLab(v)])).forEach(([v, t]) => { const x = sx(v).toFixed(1); g += `<line x1="${x}" x2="${x}" y1="${Hh - m.b}" y2="${Hh - m.b + 5}" stroke="#222"/><text x="${x}" y="${Hh - m.b + 20}" text-anchor="middle">${esc(t)}</text>` });
    g += `<rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${Hh - m.t - m.b}" fill="none" stroke="#222"/>`;
    if (xl) g += `<text x="${(m.l + W - m.r) / 2}" y="${Hh - 8}" text-anchor="middle" font-weight="bold" font-size="16">${esc(xl)}</text>`;
    if (yl) g += `<text transform="translate(17 ${(m.t + Hh - m.b) / 2}) rotate(-90)" text-anchor="middle" font-weight="bold" font-size="16">${esc(yl)}</text>`;
    const clip = `<defs><clipPath id="${id}"><rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${Hh - m.t - m.b}"/></clipPath></defs>`;
    return { sx, sy, g, clip };
  }
  const svgWrap = (W, Hh, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}" font-family="${FONT}" font-size="14" fill="#111"><rect width="${W}" height="${Hh}" fill="#fff"/>${body}</svg>`;
  const empty = (el, t) => { el.innerHTML = '<div class="empty">' + esc(t) + '</div>' };
  const tri = (x, y) => `M${x.toFixed(1)},${(y - 5.5).toFixed(1)}l5,9h-10z`;
  const COL = { data: '#2b6f9e', deep: '#0b4f6c', pick: '#e8731a', bad: '#c0392b', grey: '#8a979e' };
  /* redraw a figure whenever its box changes size */
  function watch(el, draw) { const ro = new ResizeObserver(() => draw()); ro.observe(el); return ro }
  /* buttons with data-save="figure id" and data-name, optional data-svg */
  document.addEventListener('click', e => { const b = e.target.closest('[data-save]'); if (!b) return; saveFigure($('#' + b.dataset.save + ' svg'), b.dataset.name || 'figure', !!b.dataset.svg) });

  /* ---------- drop zones ---------- */
  function wireDrop(zone, input, onFiles) {
    zone.addEventListener('click', () => input.click());
    zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click() } });
    input.addEventListener('change', () => { if (input.files.length) onFiles([...input.files]); input.value = '' });
    ['dragenter', 'dragover'].forEach(t => zone.addEventListener(t, e => { e.preventDefault(); zone.classList.add('over') }));
    ['dragleave', 'drop'].forEach(t => zone.addEventListener(t, e => { e.preventDefault(); zone.classList.remove('over') }));
    zone.addEventListener('drop', e => { if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]) });
  }

  /* ---------- step-by-step layout ----------
     sections: <section class="step" data-title="Load"> inside root */
  function stepper(root, nav, onShow) {
    const steps = $$('.step', root); let cur = 0, maxOpen = 0;
    nav.innerHTML = steps.map((s, i) => `<button type="button" data-i="${i}"><span class="n">${i + 1}</span>${esc(s.dataset.title)}</button>`).join('');
    const btns = $$('button', nav);
    function paint() { btns.forEach((b, i) => { b.disabled = i > maxOpen; b.classList.toggle('done', i < cur); if (i === cur) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current') }); steps.forEach((s, i) => s.classList.toggle('on', i === cur)) }
    function go(i, scroll = true) { if (i < 0 || i >= steps.length || i > maxOpen) return; cur = i; paint(); try { history.replaceState(null, '', '#step-' + (i + 1)) } catch (e) { } if (scroll) nav.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); btns[i].scrollIntoView({ block: 'nearest', inline: 'center' }); onShow && onShow(i) }
    nav.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) go(+b.dataset.i) });
    root.addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b) return; const t = b.dataset.go === 'next' ? cur + 1 : b.dataset.go === 'back' ? cur - 1 : +b.dataset.go; if (t > maxOpen) maxOpen = t; go(t) });
    paint();
    return { go, open(i) { if (i > maxOpen) { maxOpen = i; paint() } }, reset() { maxOpen = 0; go(0, false) }, get cur() { return cur } };
  }

  return { $, $$, esc, nice, parseCSV, readTable, MON, toDay, ymd, iso, parseDate, mean, sd, quant, med, skew, pearson, ranks, rng, metrics, fmt, download, toCSV, copy, flash, saveFigure, niceTicks, logTicks, axes, svgWrap, empty, tri, COL, watch, wireDrop, stepper, FONT };
})();
