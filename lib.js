'use strict';
/* ---------- basics ---------- */
const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtNum = n => Number.isInteger(n) ? n : +(+n).toFixed(2);

/* ---------- dates ---------- */
const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const toDate = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = toDate(s); d.setDate(d.getDate() + n); return ymd(d); };
const mondayOf = s => addDays(s, -((toDate(s).getDay() + 6) % 7));
function diffDays(a, b) { // b - a, in days
  const x = toDate(a), y = toDate(b);
  return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 86400000);
}
function isoWeek(s) {
  const d = toDate(s), t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}
const fmtLong = s => { const d = toDate(s); return `${DOW[d.getDay()]}, ${MON[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`; };
const fmtShort = s => { const d = toDate(s); return `${DOW[d.getDay()]} ${MON[d.getMonth()]} ${d.getDate()}`; };
const fmtMD = s => { const d = toDate(s); return `${MON[d.getMonth()]} ${d.getDate()}`; };
const shortDate = s => { const d = toDate(s); return `${MON[d.getMonth()]} ${pad(d.getDate())}` + (d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`); };
function fmtStamp(ts) {
  const d = new Date(ts || Date.now()), now = new Date();
  const day = `${MON[d.getMonth()]} ${d.getDate()}` + (d.getFullYear() === now.getFullYear() ? '' : `, ${d.getFullYear()}`);
  return `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* ---------- urls ---------- */
function safeHref(s) {
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}
const normalizeUrl = s => safeHref(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s);
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };

/* ---------- IndexedDB ---------- */
const store = (() => {
  let p = null;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('clawd', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('images'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (name, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const tx = d.transaction(name, mode), req = fn(tx.objectStore(name));
      tx.oncomplete = () => res(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => rej(tx.error);
    });
  };
  return {
    get: (n, k) => run(n, 'readonly', s => s.get(k)),
    put: (n, k, v) => run(n, 'readwrite', s => s.put(v, k)),
  };
})();

/* ---------- images ---------- */
const imgCache = new Map();
async function getImage(id) {
  if (imgCache.has(id)) return imgCache.get(id);
  const v = await store.get('images', id).catch(() => null);
  if (v) imgCache.set(id, v);
  return v;
}
async function putImage(dataUrl) {
  const id = uid();
  await store.put('images', id, dataUrl);
  imgCache.set(id, dataUrl);
  return id;
}
async function compressImage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('unsupported image')); i.src = url; });
    const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/jpeg', 0.82);
  } finally { URL.revokeObjectURL(url); }
}
async function fillImages(root) {
  for (const el of root.querySelectorAll('img[data-img]')) {
    const v = await getImage(el.dataset.img);
    if (!el.isConnected) return;
    if (v) el.src = v; else el.alt = '[image missing]';
  }
}

/* ---------- math (KaTeX, loaded on demand, cached by sw.js) ---------- */
const KATEX_VER = '0.16.11';
const KATEX_CDNS = [
  `https://cdn.jsdelivr.net/npm/katex@${KATEX_VER}/dist/`,
  `https://registry.npmmirror.com/katex/${KATEX_VER}/files/dist/`,
  `https://unpkg.com/katex@${KATEX_VER}/dist/`,
];
function loadScript(src, ms = 8000) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    const t = setTimeout(() => { s.remove(); rej(new Error('timeout')); }, ms);
    s.onload = () => { clearTimeout(t); res(); };
    s.onerror = () => { clearTimeout(t); s.remove(); rej(new Error('load failed')); };
    s.src = src;
    document.head.appendChild(s);
  });
}
let katexP = null;
function loadKatex() {
  if (window.katex) return Promise.resolve(window.katex);
  if (katexP) return katexP;
  katexP = (async () => {
    for (const base of KATEX_CDNS) {
      try {
        await loadScript(base + 'katex.min.js');
        if (!window.katex) continue;
        const l = document.createElement('link');
        l.rel = 'stylesheet'; l.href = base + 'katex.min.css';
        document.head.appendChild(l);
        return window.katex;
      } catch { /* try next mirror */ }
    }
    katexP = null;
    throw new Error('math library unavailable');
  })();
  return katexP;
}
async function fillMath(root) {
  const els = root.querySelectorAll('[data-tex]');
  if (!els.length) return;
  let k;
  try { k = await loadKatex(); } catch { return; } // raw TeX stays visible
  for (const el of els) {
    if (!el.isConnected) return;
    try {
      k.render(el.dataset.tex, el, { displayMode: el.classList.contains('math-block'), throwOnError: false, output: 'html' });
      el.classList.add('ok');
    } catch { /* leave raw text */ }
  }
}

/* ---------- markdown ---------- */
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const LIST = /^\s*([-*+]|\d+[.)])\s+(.*)$/;
const BLOCK_START = /^(```|#{1,6}\s|\s*>|\s*([-*+]|\d+[.)])\s+|\s*\$\$|\s*\\\[)/;
const mathHTML = (tex, block) =>
  `<span class="math${block ? ' math-block' : ''}" data-tex="${esc(tex)}">${esc(block ? `$$${tex}$$` : `$${tex}$`)}</span>`;
function imgTag(src, alt) {
  const m = src.match(/^img:([\w-]+)$/);
  if (m) return `<img data-img="${m[1]}" alt="${esc(alt)}">`;
  const u = safeHref(src);
  return u ? `<img src="${esc(u)}" alt="${esc(alt)}" loading="lazy">` : '';
}
function inline(s) {
  const slots = [];
  const keep = h => `\u0000${slots.push(h) - 1}\u0000`;
  s = s.replace(/`([^`]+)`/g, (_, c) => keep(`<code>${esc(c)}</code>`));
  s = s.replace(/\\\((.+?)\\\)/g, (_, t) => keep(mathHTML(t, false)));
  s = s.replace(/\$\$([^$]+?)\$\$/g, (_, t) => keep(mathHTML(t, true)));
  s = s.replace(/\$([^\s$](?:[^$\n]*[^\s$])?)\$(?!\d)/g, (_, t) => keep(mathHTML(t, false)));
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) => keep(imgTag(src, alt)));
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, t, href) => {
    const u = safeHref(href);
    return u ? keep(`<a href="${esc(u)}" target="_blank" rel="noopener">${inline(t)}</a>`) : all;
  });
  s = esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~(.+?)~~/g, '<del>$1</del>')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => slots[n]);
}
function md(src, base = 0) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  let h = '', i = 0;
  while (i < lines.length) {
    const line = lines[i], tr = line.trim();
    if (!tr) { i++; continue; }
    if (/^```/.test(line)) {
      const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      h += `<pre><code>${esc(buf.join('\n'))}</code></pre>`;
      continue;
    }
    if (tr.startsWith('$$') || tr.startsWith('\\[')) { // display math
      const close = tr.startsWith('$$') ? '$$' : '\\]';
      let body = tr.slice(2);
      if (body.trim().length >= close.length && body.trimEnd().endsWith(close)) {
        body = body.trimEnd().slice(0, -close.length); i++;
      } else {
        const buf = [body]; i++;
        while (i < lines.length && !lines[i].trimEnd().endsWith(close)) buf.push(lines[i++]);
        if (i < lines.length) { buf.push(lines[i].trimEnd().slice(0, -close.length)); i++; }
        body = buf.join('\n');
      }
      h += mathHTML(body.trim(), true);
      continue;
    }
    let m = line.match(/^(#{1,6})\s+(.*)$/);
    if (m) { h += `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`; i++; continue; }
    if (HR.test(line)) { h += '<hr>'; i++; continue; }
    if (/^\s*>/.test(line)) {
      const start = i, buf = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
      h += `<blockquote>${md(buf.join('\n'), base + start)}</blockquote>`;
      continue;
    }
    m = line.match(LIST);
    if (m) {
      const ordered = /\d/.test(m[1]);
      let items = '';
      while (i < lines.length) {
        const mm = lines[i].match(LIST);
        if (!mm || /\d/.test(mm[1]) !== ordered || HR.test(lines[i])) break;
        const task = mm[2].match(/^\[([ xX])\]\s?(.*)$/);
        items += task
          ? `<li class="task${task[1] !== ' ' ? ' on' : ''}"><span class="tbox" data-line="${base + i}"></span><span>${inline(task[2])}</span></li>`
          : `<li>${inline(mm[2])}</li>`;
        i++;
      }
      const tag = ordered ? 'ol' : 'ul';
      h += `<${tag}>${items}</${tag}>`;
      continue;
    }
    const buf = [lines[i++]];
    while (i < lines.length && lines[i].trim() && !BLOCK_START.test(lines[i]) && !HR.test(lines[i])) buf.push(lines[i++]);
    h += `<p>${buf.map(l => inline(l)).join('<br>')}</p>`;
  }
  return h;
}

/* ---------- zip (no compression, no libraries) ---------- */
const CRC_T = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(b) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function makeZip(files) { // files: [{ name, data: Uint8Array }]
  const enc = new TextEncoder(), parts = [], central = [];
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h.buffer, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
    c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
    c.setUint32(42, off, true);
    central.push(c.buffer, name);
    off += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, x) => s + x.byteLength, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...central, e.buffer], { type: 'application/zip' });
}
function dataUrlBytes(u) {
  const b = atob(u.slice(u.indexOf(',') + 1)), a = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
  return a;
}
const extOf = u => { const m = String(u).match(/^data:image\/(\w+)/); return m ? m[1].replace('jpeg', 'jpg') : 'jpg'; };
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';
const sizeStr = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.ceil(n / 1024)) + ' KB';

/* ---------- share / save a file ---------- */
async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
