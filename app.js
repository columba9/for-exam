'use strict';
/* ---------- data ---------- */
const OLD_KEY = 'study-dashboard-v1', UI_KEY = 'clawd-ui', EXPORT_KEY = 'clawd-lastExport';
const FOLDER_KEY = { notes: 'noteFolders', journal: 'journalFolders' };
const emptyDB = () => ({ version: 3, todos: [], notes: [], noteFolders: [], folders: [], journal: [], journalFolders: [], bookmarks: [], countdowns: [] });
let db = emptyDB();
const safeJSON = s => { try { return JSON.parse(s) || {}; } catch { return {}; } };
const ui = Object.assign({ tab: 'todos', doneOpen: false }, safeJSON(localStorage.getItem(UI_KEY)));
const saveUI = () => localStorage.setItem(UI_KEY, JSON.stringify(ui));
const objs = x => Array.isArray(x) ? x.filter(o => o && typeof o === 'object').map(o => ({ ...o, id: String(o.id || uid()) })) : [];

function normalize(d) {
  const out = emptyDB();
  if (!d || typeof d !== 'object') return out;
  out.bookmarks = objs(d.bookmarks);
  out.countdowns = objs(d.countdowns);
  out.folders = objs(d.folders).map(f => ({ ...f, name: String(f.name || 'Untitled'), items: objs(f.items) }));
  const fold = x => objs(x).map(f => ({ id: f.id, name: String(f.name || 'Untitled'), open: f.open !== false }));
  out.noteFolders = fold(d.noteFolders);
  out.journalFolders = fold(d.journalFolders);
  const byName = new Map(out.noteFolders.map(f => [f.name, f.id]));
  out.notes = objs(d.notes).map(n => {
    let folder = String(n.folder || '');
    const tag = String(n.tag || '').trim();
    if (!folder && tag) { // old tags become folders
      if (!byName.has(tag)) { const f = { id: uid(), name: tag, open: true }; out.noteFolders.push(f); byName.set(tag, f.id); }
      folder = byName.get(tag);
    }
    return { id: n.id, title: String(n.title || ''), folder, content: String(n.content || ''), created: n.created || Date.now(), updated: n.updated || n.created || Date.now() };
  });
  out.journal = objs(d.journal).filter(j => validDate(j.date)).map(j => ({
    id: j.id, date: j.date, title: String(j.title || ''), folder: String(j.folder || ''),
    content: String(j.content || ''), created: j.created || Date.now(), updated: j.updated || j.created || Date.now(),
  }));
  const fix = (list, fs) => { const ok = new Set(fs.map(f => f.id)); list.forEach(x => { if (!ok.has(x.folder)) x.folder = ''; }); };
  fix(out.notes, out.noteFolders);
  fix(out.journal, out.journalFolders);
  out.todos = objs(d.todos).map(t => {
    const scope = t.scope === 'week' ? 'week' : 'day';
    const date = validDate(t.date) ? t.date : today();
    return { ...t, text: String(t.text || ''), scope, date: scope === 'week' ? mondayOf(date) : date, done: !!t.done, rolled: +t.rolled || 0 };
  });
  return out;
}
function migrateV1(d) { // data from the very first version
  d = d && d.data ? d.data : d;
  const n = { todos: [], notes: [], folders: [], bookmarks: [], countdowns: [] };
  if (!d || typeof d !== 'object') return n;
  n.todos = objs(d.todos).map(t => ({
    id: t.id, text: String(t.text || ''), scope: 'day', date: validDate(t.due) ? t.due : today(),
    done: !!t.done, doneDate: t.done ? ymd(new Date(t.updated || Date.now())) : null, doneAt: t.done ? (t.updated || Date.now()) : 0,
    rolled: 0, created: t.created || Date.now(),
  }));
  n.notes = objs(d.notes);
  const items = objs(d.progress).map(p => ({ id: p.id, name: String(p.name || ''), current: +p.current || 0, total: +p.total || 1, unit: String(p.unit || '') }));
  if (items.length) n.folders.push({ id: uid(), name: 'General', open: true, items });
  n.bookmarks = objs(d.bookmarks);
  n.countdowns = objs(d.countdowns);
  return n;
}

let saveErrShown = false, saveTimer = null;
function save() {
  return store.put('kv', 'db', db).catch(e => {
    if (!saveErrShown) { saveErrShown = true; alert('Save failed. Export a backup now.\n' + (e && e.message || e)); }
  });
}
function queueSave() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { saveTimer = null; save(); }, 500); }
function flushSave() { if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; save(); } }

/* ---------- shared bits ---------- */
const TABS = [['todos', 'To-do'], ['notes', 'Notes'], ['progress', 'Progress'], ['journal', 'Journal'], ['bookmarks', 'Bookmarks'], ['countdowns', 'Countdown']];
const TAB_NAME = Object.fromEntries(TABS);
const empty = m => `<div class="empty">${esc(m)}</div>`;
const hintRow = m => `<div class="hint-row">${esc(m)}</div>`;
const sec = (label, count, extra = '') => `<div class="sec"><span>${esc(label)}</span>${count === undefined ? '' : `<b>${count}</b>`}${extra}</div>`;
const matches = (q, ...fields) => !q || fields.some(s => String(s || '').toLowerCase().includes(q));
let doc = null;   // open note / journal entry: { kind, id, edit, fresh }
let form = null;  // open modal form

/* ---------- to-do ---------- */
function bucket(t, td, wk) {
  if (t.done) return 'done';
  if (t.scope === 'week') return t.date < wk ? 'overdue' : t.date === wk ? 'week' : 'later';
  return t.date < td ? 'overdue' : t.date === td ? 'today' : 'later';
}
function todoRow(t, kind) {
  const td = today();
  const when = t.scope === 'week' ? `Week of ${fmtMD(t.date)}` : fmtShort(t.date);
  const moved = t.rolled >= 3 ? `moved ${t.rolled}× · split it or drop it?` : '';
  let sub = '', acts = '';
  if (kind === 'overdue') {
    const ago = t.scope === 'week' ? '' : ` · ${diffDays(t.date, td)}d ago`;
    sub = `<div class="s warn">${esc(when + ago)}${moved ? ' · ' + esc(moved) : ''}</div>`;
    acts = '<button class="mini" data-act="toToday">Today</button><button class="mini" data-act="drop">Drop</button>';
  } else if (kind === 'later') sub = `<div class="s">${esc(when)}</div>`;
  else if (!t.done && moved) sub = `<div class="s warn">${esc(moved)}</div>`;
  return `<div class="row ${t.done ? 'done' : ''}" data-id="${esc(t.id)}">
    <button class="chk ${t.done ? 'on' : ''}" data-act="check" aria-label="Done"><i></i></button>
    <div class="row-body"><div class="t wrap-t">${esc(t.text)}</div>${sub}</div>${acts}</div>`;
}
function viewTodos() {
  if (!db.todos.length) return empty('Nothing here yet. Tap + to add a to-do.');
  const td = today(), wk = mondayOf(td);
  const b = { overdue: [], today: [], week: [], later: [], done: [] };
  for (const t of db.todos) b[bucket(t, td, wk)].push(t);
  const byDate = (x, y) => x.date.localeCompare(y.date) || (x.created || 0) - (y.created || 0);
  for (const k of ['overdue', 'today', 'week', 'later']) b[k].sort(byDate);
  b.done.sort((x, y) => (y.doneAt || 0) - (x.doneAt || 0));
  let h = '';
  if (b.overdue.length) {
    h += sec('Overdue', b.overdue.length, '<button class="act" data-act="allToday">Move all to today</button>');
    h += b.overdue.map(t => todoRow(t, 'overdue')).join('');
  }
  h += sec('Today', b.today.length) + (b.today.length ? b.today.map(t => todoRow(t)).join('') : hintRow('Nothing for today.'));
  h += sec(`This week · ${fmtMD(wk)} – ${fmtMD(addDays(wk, 6))}`, b.week.length);
  h += b.week.length ? b.week.map(t => todoRow(t)).join('') : hintRow('Nothing for this week.');
  if (b.later.length) h += sec('Later', b.later.length) + b.later.map(t => todoRow(t, 'later')).join('');
  if (b.done.length) {
    h += sec('Done', b.done.length, `<button class="act" data-act="toggleDone">${ui.doneOpen ? 'Hide' : 'Show'}</button>`);
    if (ui.doneOpen) {
      let last = '';
      for (const t of b.done) {
        const d = t.doneDate || '';
        if (d !== last) { h += `<div class="sub-sec">${validDate(d) ? esc(fmtShort(d)) : 'EARLIER'}</div>`; last = d; }
        h += todoRow(t);
      }
    }
  }
  return h;
}
function todoForm(t) {
  const td = today(), wk = mondayOf(td);
  let when = 'today', date = td;
  if (t) {
    if (t.scope === 'week') when = 'week';
    else if (t.date !== td) { when = 'date'; date = t.date; }
  }
  openForm({
    title: t ? 'Edit to-do' : 'New to-do',
    fields: [
      { key: 'text', label: 'Task', required: true },
      { key: 'when', label: 'When', type: 'seg', options: [['today', 'Today'], ['week', 'This week'], ['date', 'Pick a day']] },
      { key: 'date', label: 'Day', type: 'date', showIf: v => v.when === 'date' },
    ],
    values: { text: t ? t.text : '', when, date },
    onSave(v) {
      let scope = 'day', d = td;
      if (v.when === 'week') { scope = 'week'; d = wk; }
      else if (v.when === 'date') { if (!validDate(v.date)) return 'Pick a day'; d = v.date; }
      if (t) {
        const wasOverdue = bucket(t, td, wk) === 'overdue';
        Object.assign(t, { text: v.text, scope, date: d });
        if (wasOverdue && bucket(t, td, wk) !== 'overdue') t.rolled = (t.rolled || 0) + 1;
      } else {
        db.todos.push({ id: uid(), text: v.text, scope, date: d, done: false, doneDate: null, doneAt: 0, rolled: 0, created: Date.now() });
      }
    },
    onDelete: t ? () => { db.todos = db.todos.filter(x => x !== t); } : null,
  });
}
function moveToToday(t) { t.scope = 'day'; t.date = today(); t.rolled = (t.rolled || 0) + 1; }

/* ---------- folders (shared) ---------- */
function folderForm(key, f) { // key: 'folders' (progress) | 'noteFolders' | 'journalFolders'
  const isProg = key === 'folders';
  const kind = key === 'noteFolders' ? 'notes' : 'journal';
  const inside = f ? (isProg ? f.items.length : db[kind].filter(x => x.folder === f.id).length) : 0;
  openForm({
    title: f ? 'Edit folder' : 'New folder',
    fields: [{ key: 'name', label: 'Name', required: true, placeholder: isProg ? 'e.g. Power Electronics' : 'e.g. Circuits' }],
    values: { name: f ? f.name : '' },
    onSave(v) {
      if (f) f.name = v.name;
      else db[key].push(isProg ? { id: uid(), name: v.name, open: true, items: [] } : { id: uid(), name: v.name, open: true });
    },
    onDelete: f ? () => {
      if (!isProg) db[kind].forEach(x => { if (x.folder === f.id) x.folder = ''; });
      db[key] = db[key].filter(x => x !== f);
    } : null,
    deleteMsg: f && inside ? (isProg
      ? `Delete this folder and its ${inside} item(s)? This can't be undone.`
      : `Delete this folder? The ${inside} entr${inside === 1 ? 'y' : 'ies'} inside will move to Unfiled.`) : null,
  });
}

/* ---------- notes & journal lists ---------- */
const folderName = (kind, id) => (db[FOLDER_KEY[kind]].find(f => f.id === id) || {}).name || '';
const docTitle = (kind, r) => kind === 'notes' ? (r.title || 'Untitled') : (r.title || fmtLong(r.date));
const docSort = kind => kind === 'notes'
  ? (a, b) => (b.updated || 0) - (a.updated || 0)
  : (a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0);
function docRow(kind, r) {
  const right = kind === 'notes' ? shortDate(ymd(new Date(r.updated || r.created || Date.now()))) : shortDate(r.date);
  return `<div class="row" data-id="${esc(r.id)}"><div class="row-body"><div class="t big">${esc(docTitle(kind, r))}</div></div><span class="date">${esc(right)}</span></div>`;
}
function viewDocs(kind) {
  const items = db[kind], folders = db[FOLDER_KEY[kind]], sort = docSort(kind), row = r => docRow(kind, r);
  const q = $('search').value.trim().toLowerCase();
  if (q) {
    const list = items.filter(r => matches(q, r.title, r.content, r.date)).sort(sort);
    return list.length ? list.map(row).join('') : empty('No matches.');
  }
  let h = '';
  if (kind === 'journal' && !items.some(j => j.date === today())) {
    h += `<div class="row cta" data-act="writeToday"><div class="row-body"><div class="t big">Write today's entry</div></div><span class="date">${esc(shortDate(today()))}</span></div>`;
  }
  for (const f of folders) {
    const list = items.filter(x => x.folder === f.id).sort(sort);
    h += `<div class="folder ${f.open ? 'open' : ''}" data-fid="${esc(f.id)}">
      <div class="frow" data-act="fold">
        <span class="chev"></span><span class="fname">${esc(f.name)}</span><span class="cnt">${list.length}</span>
        <button class="sq" data-act="fnew" aria-label="New in folder">+</button><button class="sq dots" data-act="fedit" aria-label="Edit folder">···</button>
      </div>
      ${f.open ? `<div class="fitems">${list.length ? list.map(row).join('') : hintRow('Empty.')}</div>` : ''}
    </div>`;
  }
  const loose = items.filter(x => !x.folder).sort(sort);
  if (loose.length) h += (folders.length ? sec('Unfiled', loose.length) : '') + loose.map(row).join('');
  if (kind === 'notes' && !items.length && !folders.length) h += empty('No notes yet. Tap + to write one.');
  return h;
}
function newDoc(kind, folder) {
  const now = Date.now();
  const r = kind === 'notes'
    ? { id: uid(), title: '', folder, content: '', created: now, updated: now }
    : { id: uid(), date: today(), title: '', folder, content: '', created: now, updated: now };
  db[kind].push(r);
  openDoc(kind, r.id, true, true);
}

/* ---------- progress ---------- */
const itemPct = i => +i.total > 0 ? Math.min(100, Math.round((+i.current || 0) / +i.total * 100)) : 0;
function folderPct(f) {
  const xs = f.items.filter(i => +i.total > 0);
  if (!xs.length) return null;
  return Math.round(xs.reduce((s, i) => s + Math.min(1, (+i.current || 0) / +i.total), 0) / xs.length * 100);
}
function progRow(i) {
  const p = itemPct(i);
  return `<div class="row prow" data-id="${esc(i.id)}">
    <div class="row-body">
      <div class="line"><span class="t">${esc(i.name)}</span><span class="pct">${p}%</span></div>
      <div class="bar"><i style="width:${p}%"></i></div>
      <div class="s">${fmtNum(+i.current || 0)} / ${fmtNum(+i.total || 0)} ${esc(i.unit || '')}${p >= 100 ? ' · complete' : ''}</div>
    </div>
    <div class="step"><button class="sq" data-act="dec" aria-label="Minus one">−</button><button class="sq" data-act="inc" aria-label="Plus one">+</button></div>
  </div>`;
}
function viewProgress() {
  if (!db.folders.length) return empty('No folders yet. Tap + to add a subject.');
  return db.folders.map(f => {
    const p = folderPct(f), n = f.items.length;
    return `<div class="folder ${f.open ? 'open' : ''}" data-fid="${esc(f.id)}">
      <div class="frow" data-act="fold">
        <span class="chev"></span><span class="fname">${esc(f.name)}</span>
        <span class="cnt">${n}</span><span class="pct">${p === null ? '—' : p + '%'}</span>
        <button class="sq" data-act="fadd" aria-label="Add item">+</button><button class="sq dots" data-act="fedit" aria-label="Edit folder">···</button>
      </div>
      <div class="bar"><i style="width:${p || 0}%"></i></div>
      ${f.open ? `<div class="fitems">${n ? f.items.map(progRow).join('') : hintRow('Empty. Tap + to add an item.')}</div>` : ''}
    </div>`;
  }).join('');
}
function itemForm(f, it) {
  openForm({
    title: it ? 'Edit item' : `New item · ${f.name}`,
    fields: [
      { key: 'name', label: 'Name', required: true, placeholder: 'e.g. Chapter 3' },
      { key: 'current', label: 'Done', type: 'number', placeholder: '0' },
      { key: 'total', label: 'Total', type: 'number', required: true, placeholder: 'e.g. 12' },
      { key: 'unit', label: 'Unit', placeholder: 'chapters / pages / lessons' },
    ],
    values: it ? { name: it.name, current: it.current, total: it.total, unit: it.unit } : { name: '', current: '', total: '', unit: '' },
    onSave(v) {
      if (!(v.total > 0)) return 'Total must be more than 0';
      if (!(v.current >= 0)) return "Done can't be negative";
      v.current = Math.min(v.current, v.total);
      if (it) Object.assign(it, v); else f.items.push({ id: uid(), ...v });
      f.open = true;
    },
    onDelete: it ? () => { f.items = f.items.filter(x => x !== it); } : null,
  });
}

/* ---------- bookmarks ---------- */
function viewBookmarks() {
  if (!db.bookmarks.length) return empty('No bookmarks yet. Tap + to save a link.');
  return db.bookmarks.slice().sort((a, b) => (b.created || 0) - (a.created || 0)).map(b => {
    const first = ([...String(b.title || '')][0] || '?').toUpperCase();
    return `<div class="row" data-id="${esc(b.id)}">
      <div class="fav">${esc(first)}</div>
      <div class="row-body"><div class="t">${esc(b.title)}</div><div class="s">${esc(hostOf(b.url))}${b.note ? ' · ' + esc(b.note) : ''}</div></div>
      <button class="sq dots" data-act="edit" aria-label="Edit">···</button>
    </div>`;
  }).join('');
}
function bookmarkForm(b) {
  openForm({
    title: b ? 'Edit bookmark' : 'New bookmark',
    fields: [
      { key: 'title', label: 'Name', required: true },
      { key: 'url', label: 'Link', required: true, url: true, placeholder: 'e.g. bilibili.com' },
      { key: 'note', label: 'Note', placeholder: 'Optional' },
    ],
    values: b ? { title: b.title, url: b.url, note: b.note } : { title: '', url: '', note: '' },
    onSave(v) {
      const u = normalizeUrl(v.url);
      if (!u) return "That link doesn't look right. Example: https://example.com";
      v.url = u;
      if (b) Object.assign(b, v); else db.bookmarks.push({ id: uid(), created: Date.now(), ...v });
    },
    onDelete: b ? () => { db.bookmarks = db.bookmarks.filter(x => x !== b); } : null,
  });
}

/* ---------- countdown ---------- */
function viewCountdowns() {
  if (!db.countdowns.length) return empty('No dates yet. Tap + to add one.');
  const td = today();
  const list = db.countdowns.filter(c => validDate(c.date)).map(c => ({ c, n: diffDays(td, c.date) }))
    .sort((a, b) => (a.n >= 0) !== (b.n >= 0) ? (a.n >= 0 ? -1 : 1) : (a.n >= 0 ? a.n - b.n : b.n - a.n));
  return list.map(({ c, n }) => {
    const big = n === 0 ? 'TODAY' : Math.abs(n);
    const lab = n > 0 ? (n === 1 ? 'DAY LEFT' : 'DAYS LEFT') : n < 0 ? (n === -1 ? 'DAY AGO' : 'DAYS AGO') : '';
    return `<div class="row ${n === 0 ? 'hl' : ''} ${n < 0 ? 'past' : ''}" data-id="${esc(c.id)}">
      <div class="row-body"><div class="t">${esc(c.name)}</div><div class="s">${esc(fmtLong(c.date))}</div></div>
      <div class="cd"><b>${big}</b>${lab ? `<span>${lab}</span>` : ''}</div>
    </div>`;
  }).join('');
}
function countdownForm(c) {
  openForm({
    title: c ? 'Edit countdown' : 'New countdown',
    fields: [
      { key: 'name', label: 'Event', required: true, placeholder: 'e.g. Final exam' },
      { key: 'date', label: 'Date', type: 'date', required: true },
    ],
    values: c ? { name: c.name, date: c.date } : { name: '', date: '' },
    onSave(v) {
      if (!validDate(v.date)) return 'Pick a date';
      if (c) Object.assign(c, v); else db.countdowns.push({ id: uid(), created: Date.now(), ...v });
    },
    onDelete: c ? () => { db.countdowns = db.countdowns.filter(x => x !== c); } : null,
  });
}

/* ---------- note / journal page ---------- */
const MDBAR = [['h', 'H'], ['b', 'B'], ['i', 'I'], ['s', 'S'], ['ul', 'List'], ['task', 'Task'], ['quote', 'Quote'], ['code', 'Code'], ['math', 'Math'], ['link', 'Link'], ['img', 'Image']];
function openDoc(kind, id, edit = false, fresh = false) {
  doc = { kind, id, edit, fresh };
  $('scroll').scrollTop = 0;
  render();
}
const docRec = () => doc && db[doc.kind].find(x => x.id === doc.id);
function closeDoc() {
  flushSave();
  const r = docRec();
  if (r && !String(r.content || '').trim() && !String(r.title || '').trim()) {
    db[doc.kind] = db[doc.kind].filter(x => x !== r); // drop empty drafts
    save();
  }
  doc = null;
}
function autosize(ta) {
  const sc = $('scroll'), top = sc.scrollTop;
  ta.style.height = 'auto';
  ta.style.height = ta.scrollHeight + 'px';
  sc.scrollTop = top;
}
function renderDoc() {
  const r = docRec();
  if (!r) { doc = null; return render(); }
  const kind = doc.kind, isNote = kind === 'notes', fname = folderName(kind, r.folder);
  $('title').textContent = isNote ? 'Notes' : 'Journal';
  $('sub').textContent = isNote
    ? `${fname ? fname.toUpperCase() + ' · ' : ''}EDITED ${fmtStamp(r.updated || r.created)}`
    : `${fmtLong(r.date)}${fname ? ' · ' + fname.toUpperCase() : ''}`;
  $('headActions').innerHTML = '<button class="tbtn" data-act="back">Back</button>'
    + (doc.edit ? '' : '<button class="tbtn" data-act="exportDoc">Export</button><button class="tbtn danger" data-act="delDoc">Delete</button>')
    + `<button class="tbtn main" data-act="${doc.edit ? 'read' : 'edit'}">${doc.edit ? 'Done' : 'Edit'}</button>`;
  $('searchBar').hidden = true;
  if (doc.edit) {
    const opts = '<option value="">Unfiled</option>' + db[FOLDER_KEY[kind]]
      .map(f => `<option value="${esc(f.id)}"${f.id === r.folder ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
    $('list').innerHTML = `<input class="ed-title" id="edTitle" placeholder="Title" value="${esc(r.title)}">
      <div class="ed-meta">
        ${isNote ? '' : `<label>Date<input type="date" id="edDate" value="${esc(r.date)}"></label>`}
        <label>Folder<select id="edFolder">${opts}</select></label>
      </div>
      <div class="mdbar">${MDBAR.map(([k, l]) => `<button type="button" data-md="${k}">${l}</button>`).join('')}</div>
      <textarea class="ed-body" id="edBody" placeholder="Write in Markdown…  $x^2$ for math"></textarea>`;
    const ta = $('edBody');
    ta.value = r.content || '';
    autosize(ta);
    if (doc.fresh) { $('edTitle').focus(); doc.fresh = false; }
    return;
  }
  let h = `<div class="doc-title">${esc(docTitle(kind, r))}</div>`;
  h += String(r.content || '').trim() ? `<article class="md">${md(r.content)}</article>` : empty('Empty. Tap Edit to write.');
  if (!isNote) {
    const done = db.todos.filter(t => t.done && t.doneDate === r.date);
    if (done.length) h += sec('Done that day', done.length) + `<ul class="done-list">${done.map(t => `<li>${esc(t.text)}</li>`).join('')}</ul>`;
  }
  $('list').innerHTML = h;
  fillImages($('list'));
  fillMath($('list'));
}
function replaceRange(ta, start, end, text, selS, selE) {
  ta.focus();
  ta.setRangeText(text, start, end);
  ta.setSelectionRange(selS, selE);
  ta.dispatchEvent(new Event('input', { bubbles: true }));
}
function wrapSel(ta, a, b, ph) {
  const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || ph;
  replaceRange(ta, s, e, a + sel + b, s + a.length, s + a.length + sel.length);
}
function linePrefix(ta, p) {
  const s = ta.selectionStart, e = ta.selectionEnd, ls = ta.value.lastIndexOf('\n', s - 1) + 1;
  replaceRange(ta, ls, ls, p, s + p.length, e + p.length);
}
function mdAction(k) {
  const ta = $('edBody');
  if (!ta) return;
  const multi = ta.value.slice(ta.selectionStart, ta.selectionEnd).includes('\n');
  switch (k) {
    case 'h': return linePrefix(ta, '## ');
    case 'b': return wrapSel(ta, '**', '**', 'bold');
    case 'i': return wrapSel(ta, '*', '*', 'italic');
    case 's': return wrapSel(ta, '~~', '~~', 'text');
    case 'ul': return linePrefix(ta, '- ');
    case 'task': return linePrefix(ta, '- [ ] ');
    case 'quote': return linePrefix(ta, '> ');
    case 'code': return multi ? wrapSel(ta, '\n```\n', '\n```\n', 'code') : wrapSel(ta, '`', '`', 'code');
    case 'math': return multi ? wrapSel(ta, '\n$$\n', '\n$$\n', 'x^2') : wrapSel(ta, '$', '$', 'x^2');
    case 'link': return wrapSel(ta, '[', '](https://)', 'text');
    case 'img': return $('imgInput').click();
  }
}
async function insertImages(files) {
  const ta = $('edBody');
  if (!ta) return;
  for (const f of files) {
    if (f.type && !f.type.startsWith('image/')) continue;
    try {
      const id = await putImage(await compressImage(f));
      if (!ta.isConnected) return;
      const s = ta.selectionStart, e = ta.selectionEnd;
      const txt = `${s > 0 && ta.value[s - 1] !== '\n' ? '\n' : ''}![](img:${id})\n`;
      replaceRange(ta, s, e, txt, s + txt.length, s + txt.length);
    } catch (err) {
      alert('Could not add image: ' + (err && err.message || err));
    }
  }
}
function docClick(e) {
  const mb = e.target.closest('[data-md]');
  if (mb) return mdAction(mb.dataset.md);
  const box = e.target.closest('.tbox');
  if (box && !doc.edit) {
    const r = docRec();
    if (!r) return;
    const lines = String(r.content || '').split('\n'), i = +box.dataset.line;
    if (lines[i] === undefined) return;
    lines[i] = lines[i].replace(/\[([ xX])\]/, m => m === '[ ]' ? '[x]' : '[ ]');
    r.content = lines.join('\n');
    r.updated = Date.now();
    save(); render();
  }
}

/* ---------- file sheet (export / share) ---------- */
let pendingFile = null;
function offerFile(file, title, msgHTML, onDone) {
  pendingFile = { file, onDone };
  $('fileTitle').textContent = title;
  $('fileMsg').innerHTML = msgHTML;
  $('fileMask').classList.add('show');
}
function closeFile() { $('fileMask').classList.remove('show'); pendingFile = null; }
$('fileCancel').onclick = closeFile;
$('fileSave').onclick = async () => {
  const p = pendingFile;
  if (!p) return;
  if (await shareFile(p.file)) { if (p.onDone) p.onDone(); closeFile(); }
};

/* ---------- markdown export (.zip) ---------- */
async function exportDocs(kind, list, zipName, flat) {
  flushSave();
  if (!list.length) return alert('Nothing to export yet.');
  const enc = new TextEncoder(), files = [], imgs = new Map(), used = new Set();
  for (const r of list) {
    const fn = flat ? '' : folderName(kind, r.folder);
    const dir = fn ? safeName(fn) + '/' : '';
    const base = safeName(kind === 'notes' ? (r.title || 'Untitled') : `${r.date} ${r.title || ''}`);
    let path = `${dir}${base}.md`, k = 2;
    while (used.has(path)) path = `${dir}${base} (${k++}).md`;
    used.add(path);
    const content = String(r.content || '');
    for (const m of content.matchAll(/\]\(img:([\w-]+)\)/g)) if (!imgs.has(m[1])) imgs.set(m[1], await getImage(m[1]));
    const up = dir ? '../' : '';
    const body = content.replace(/\]\(img:([\w-]+)\)/g, (m, id) => imgs.get(id) ? `](${up}images/${id}.${extOf(imgs.get(id))})` : m);
    let text = kind === 'notes' ? `# ${r.title || 'Untitled'}\n\n${body}\n` : `# ${docTitle(kind, r)}\n\n${r.date}\n\n${body}\n`;
    if (kind === 'journal') {
      const done = db.todos.filter(t => t.done && t.doneDate === r.date);
      if (done.length) text += `\n## Done that day\n\n${done.map(t => `- [x] ${t.text}`).join('\n')}\n`;
    }
    files.push({ name: path, data: enc.encode(text) });
  }
  for (const [id, v] of imgs) if (v) files.push({ name: `images/${id}.${extOf(v)}`, data: dataUrlBytes(v) });
  const blob = makeZip(files);
  const file = new File([blob], zipName, { type: 'application/zip' });
  const n = [...imgs.values()].filter(Boolean).length;
  offerFile(file, 'Export Markdown',
    `${esc(zipName)}<br>${list.length} file${list.length === 1 ? '' : 's'} · ${n} image${n === 1 ? '' : 's'} · ${sizeStr(blob.size)}<br><br>In the share sheet, choose "Save to Files". Tap the zip in Files to unpack it.`);
}

/* ---------- modal form ---------- */
function fieldHTML(f) {
  const v = form.values[f.key] ?? '';
  const ph = esc(f.placeholder || '');
  let input;
  if (f.type === 'seg') {
    input = `<div class="seg" data-seg="${f.key}">${f.options.map(([val, lab]) => `<button type="button" data-val="${esc(val)}" class="${val === v ? 'on' : ''}">${esc(lab)}</button>`).join('')}</div>`;
  } else if (f.type === 'number') {
    input = `<input id="f-${f.key}" type="number" inputmode="decimal" step="any" min="0" value="${esc(v)}" placeholder="${ph}">`;
  } else if (f.type === 'date') {
    input = `<input id="f-${f.key}" type="date" value="${esc(v)}">`;
  } else {
    const extra = f.url ? ' inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false"' : '';
    input = `<input id="f-${f.key}" type="text" value="${esc(v)}" placeholder="${ph}"${extra}>`;
  }
  return `<div class="field" data-field="${f.key}"><label${f.type === 'seg' ? '' : ` for="f-${f.key}"`}>${esc(f.label)}</label>${input}</div>`;
}
function readForm() {
  for (const f of form.fields) {
    if (f.type === 'seg') continue;
    const el = $('f-' + f.key);
    if (el) form.values[f.key] = el.value;
  }
}
function syncForm() {
  for (const f of form.fields) {
    if (f.showIf) $('fields').querySelector(`[data-field="${f.key}"]`).hidden = !f.showIf(form.values);
  }
}
function openForm(cfg) {
  form = { ...cfg, values: { ...cfg.values } };
  $('sheetTitle').textContent = cfg.title;
  $('fields').innerHTML = cfg.fields.map(fieldHTML).join('');
  $('delBtn').hidden = !cfg.onDelete;
  syncForm();
  $('mask').classList.add('show');
  const first = $('fields').querySelector('input[type=text]');
  if (first && !first.value) first.focus();
}
function closeForm() { $('mask').classList.remove('show'); form = null; }
$('fields').addEventListener('click', e => {
  const b = e.target.closest('.seg button');
  if (!b || !form) return;
  const seg = b.parentElement;
  form.values[seg.dataset.seg] = b.dataset.val;
  seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  readForm(); syncForm();
});
$('sheet').addEventListener('submit', e => {
  e.preventDefault();
  if (!form) return;
  readForm();
  const v = {};
  for (const f of form.fields) {
    const hiddenField = f.showIf && !f.showIf(form.values);
    const x = String(form.values[f.key] ?? '').trim();
    if (f.required && !x && !hiddenField) return alert(`${f.label} is required`);
    v[f.key] = f.type === 'number' ? (x === '' ? 0 : Number(x)) : x;
  }
  const err = form.onSave(v);
  if (err) return alert(err);
  save(); closeForm(); render();
});
$('cancelBtn').onclick = closeForm;
$('delBtn').onclick = () => {
  if (!form || !form.onDelete) return;
  if (!confirm(form.deleteMsg || "Delete this? This can't be undone.")) return;
  form.onDelete();
  save(); closeForm(); render();
};

/* ---------- render ---------- */
const VIEWS = {
  todos: viewTodos, notes: () => viewDocs('notes'), progress: viewProgress,
  journal: () => viewDocs('journal'), bookmarks: viewBookmarks, countdowns: viewCountdowns,
};
function subtitle(tab) {
  const td = today(), n = k => db[k].length;
  switch (tab) {
    case 'todos': return `${fmtLong(td)} · W${isoWeek(td)}`;
    case 'notes': return `${n('notes')} NOTES · ${n('noteFolders')} FOLDERS`;
    case 'progress': return `${n('folders')} FOLDERS`;
    case 'journal': return `${n('journal')} ENTRIES · ${n('journalFolders')} FOLDERS`;
    case 'bookmarks': return `${n('bookmarks')} LINKS`;
    case 'countdowns': return `${db.countdowns.filter(c => validDate(c.date) && diffDays(td, c.date) >= 0).length} UPCOMING`;
  }
}
function renderNav() {
  const td = today(), wk = mondayOf(td);
  const counts = {
    todos: db.todos.filter(t => ['overdue', 'today', 'week'].includes(bucket(t, td, wk))).length,
    notes: db.notes.length, progress: db.folders.length, journal: 0, bookmarks: db.bookmarks.length,
    countdowns: db.countdowns.filter(c => validDate(c.date) && diffDays(td, c.date) >= 0).length,
  };
  $('nav').innerHTML = TABS.map(([k, name]) => `<button class="nav-btn ${k === ui.tab ? 'active' : ''}" data-tab="${k}"><span>${name}</span>${counts[k] ? `<span class="n">${counts[k]}</span>` : ''}</button>`).join('');
}
function renderBackupHint() {
  const t = +localStorage.getItem(EXPORT_KEY), el = $('backupHint');
  if (!t) { el.textContent = 'Never backed up'; el.classList.add('warn'); return; }
  const n = Math.floor((Date.now() - t) / 86400000);
  el.textContent = n === 0 ? 'Backed up today' : `Last backup: ${n}d ago`;
  el.classList.toggle('warn', n >= 7);
}
function render() {
  renderNav();
  renderBackupHint();
  if (doc) return renderDoc();
  const t = ui.tab, isDocs = t === 'notes' || t === 'journal';
  $('title').textContent = TAB_NAME[t];
  $('sub').textContent = subtitle(t);
  $('headActions').innerHTML = (isDocs ? '<button class="tbtn" data-act="zipAll">Export .md</button><button class="tbtn" data-act="newFolder">Folder</button>' : '')
    + '<button class="plus" data-act="new" aria-label="New"></button>';
  $('searchBar').hidden = !isDocs;
  $('list').innerHTML = VIEWS[t]();
}

/* ---------- events ---------- */
function newItem() {
  switch (ui.tab) {
    case 'todos': return todoForm(null);
    case 'notes': return newDoc('notes', '');
    case 'progress': return folderForm('folders', null);
    case 'journal': return newDoc('journal', '');
    case 'bookmarks': return bookmarkForm(null);
    case 'countdowns': return countdownForm(null);
  }
}

$('nav').addEventListener('click', e => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  if (doc) closeDoc();
  ui.tab = b.dataset.tab;
  saveUI();
  $('search').value = '';
  $('scroll').scrollTop = 0;
  render();
});

$('headActions').addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'new') return newItem();
  if (act === 'newFolder') return folderForm(FOLDER_KEY[ui.tab], null);
  if (act === 'zipAll') return exportDocs(ui.tab, db[ui.tab].slice().sort(docSort(ui.tab)), `clawd-${ui.tab}-${today()}.zip`, false);
  if (!doc) return;
  if (act === 'back') { closeDoc(); return render(); }
  if (act === 'edit') { doc.edit = true; return render(); }
  if (act === 'read') { flushSave(); doc.edit = false; $('scroll').scrollTop = 0; return render(); }
  if (act === 'exportDoc') {
    const r = docRec();
    if (r) exportDocs(doc.kind, [r], safeName(docTitle(doc.kind, r)) + '.zip', true);
    return;
  }
  if (act === 'delDoc') {
    if (!confirm("Delete this? This can't be undone.")) return;
    const r = docRec();
    db[doc.kind] = db[doc.kind].filter(x => x !== r);
    doc = null;
    save(); render();
  }
});

$('list').addEventListener('click', e => {
  if (doc) return docClick(e);
  const actEl = e.target.closest('[data-act]');
  const act = actEl ? actEl.dataset.act : null;
  const tab = ui.tab;
  const row = e.target.closest('.row[data-id]');

  if (tab === 'todos') {
    if (act === 'allToday') {
      const td = today(), wk = mondayOf(td);
      db.todos.filter(x => bucket(x, td, wk) === 'overdue').forEach(moveToToday);
      save(); return render();
    }
    if (act === 'toggleDone') { ui.doneOpen = !ui.doneOpen; saveUI(); return render(); }
    if (!row) return;
    const t = db.todos.find(x => x.id === row.dataset.id);
    if (!t) return;
    if (act === 'check') {
      t.done = !t.done;
      t.doneDate = t.done ? today() : null;
      t.doneAt = t.done ? Date.now() : 0;
      save(); return render();
    }
    if (act === 'toToday') { moveToToday(t); save(); return render(); }
    if (act === 'drop') {
      if (confirm('Drop this to-do?')) { db.todos = db.todos.filter(x => x !== t); save(); render(); }
      return;
    }
    return todoForm(t);
  }

  if (tab === 'notes' || tab === 'journal') {
    if (act === 'writeToday') return newDoc('journal', '');
    const fe = e.target.closest('.folder');
    if (fe && act) {
      const f = db[FOLDER_KEY[tab]].find(x => x.id === fe.dataset.fid);
      if (!f) return;
      if (act === 'fnew') return newDoc(tab, f.id);
      if (act === 'fedit') return folderForm(FOLDER_KEY[tab], f);
      if (act === 'fold') { f.open = !f.open; save(); return render(); }
    }
    if (row) openDoc(tab, row.dataset.id);
    return;
  }

  if (tab === 'progress') {
    const fe = e.target.closest('.folder');
    if (!fe) return;
    const f = db.folders.find(x => x.id === fe.dataset.fid);
    if (!f) return;
    if (act === 'fadd') return itemForm(f, null);
    if (act === 'fedit') return folderForm('folders', f);
    if (act === 'fold') { f.open = !f.open; save(); return render(); }
    if (!row) return;
    const it = f.items.find(x => x.id === row.dataset.id);
    if (!it) return;
    if (act === 'inc' || act === 'dec') {
      const total = +it.total || 0;
      it.current = Math.max(0, Math.min(total, (+it.current || 0) + (act === 'inc' ? 1 : -1)));
      save(); return render();
    }
    return itemForm(f, it);
  }

  if (!row) return;
  const id = row.dataset.id;
  if (tab === 'bookmarks') {
    const b = db.bookmarks.find(x => x.id === id);
    if (!b) return;
    if (act === 'edit') return bookmarkForm(b);
    const u = safeHref(b.url);
    if (u) window.open(u, '_blank', 'noopener');
    return;
  }
  if (tab === 'countdowns') {
    const c = db.countdowns.find(x => x.id === id);
    if (c) countdownForm(c);
  }
});

// autosave while editing a note / journal entry
function onEdit(e) {
  if (!doc || !doc.edit) return;
  const r = docRec();
  if (!r) return;
  const t = e.target;
  switch (t.id) {
    case 'edBody': r.content = t.value; autosize(t); break;
    case 'edTitle': r.title = t.value; break;
    case 'edFolder': r.folder = t.value; break;
    case 'edDate': if (!validDate(t.value)) return; r.date = t.value; break;
    default: return;
  }
  r.updated = Date.now();
  queueSave();
}
$('list').addEventListener('input', onEdit);
$('list').addEventListener('change', onEdit);

// paste images straight into the editor
$('list').addEventListener('paste', e => {
  if (!doc || !doc.edit || e.target.id !== 'edBody') return;
  const items = e.clipboardData ? [...e.clipboardData.items] : [];
  const files = items.filter(i => i.kind === 'file' && i.type.startsWith('image/')).map(i => i.getAsFile()).filter(Boolean);
  if (!files.length) return;
  e.preventDefault();
  insertImages(files);
});
$('imgInput').onchange = e => {
  const files = [...e.target.files];
  e.target.value = '';
  insertImages(files);
};

$('search').addEventListener('input', () => {
  if (!doc) $('list').innerHTML = VIEWS[ui.tab]();
});

/* ---------- backup export / import ---------- */
async function buildBackup() {
  flushSave();
  const ids = new Set();
  const scan = s => { for (const m of String(s || '').matchAll(/img:([\w-]+)/g)) ids.add(m[1]); };
  db.notes.forEach(n => scan(n.content));
  db.journal.forEach(j => scan(j.content));
  const images = {};
  for (const id of ids) { const v = await getImage(id); if (v) images[id] = v; }
  return { app: 'clawd', version: 3, exportedAt: new Date().toISOString(), data: db, images };
}
$('exportBtn').onclick = async () => {
  try {
    const data = await buildBackup();
    const json = JSON.stringify(data);
    const name = `clawd-backup-${today()}.json`;
    const file = new File([json], name, { type: 'application/json' });
    const n = Object.keys(data.images).length;
    offerFile(file, 'Export backup',
      `${esc(name)}<br>${sizeStr(file.size)} · ${n} image${n === 1 ? '' : 's'}<br><br>In the share sheet, choose "Save to Files".`,
      () => { localStorage.setItem(EXPORT_KEY, Date.now()); renderBackupHint(); });
  } catch (err) {
    alert('Export failed: ' + (err && err.message || err));
  }
};

$('importBtn').onclick = () => $('fileInput').click();
$('fileInput').onchange = async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let parsed;
  try { parsed = JSON.parse(await f.text()); }
  catch { return alert("Can't read this file. Pick a .json backup exported from this app."); }
  const isNew = parsed && parsed.app === 'clawd';
  const next = isNew ? normalize(parsed.data) : normalize(migrateV1(parsed));
  const images = isNew && parsed.images && typeof parsed.images === 'object' ? parsed.images : {};
  const count = ['todos', 'notes', 'folders', 'journal', 'bookmarks', 'countdowns'].reduce((s, k) => s + next[k].length, 0);
  if (!count) return alert('No records found in this file.');
  if (!confirm(`This backup has ${count} records.\nImporting replaces everything in the app now. Continue?`)) return;
  try {
    for (const [id, v] of Object.entries(images)) {
      if (/^[\w-]+$/.test(id) && typeof v === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,/.test(v)) {
        await store.put('images', id, v);
        imgCache.set(id, v);
      }
    }
    doc = null;
    db = next;
    await save();
    render();
    alert('Import done.');
  } catch (err) {
    alert('Import failed: ' + (err && err.message || err));
  }
};

/* ---------- start ---------- */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushSave();
  else if (!(doc && doc.edit)) render(); // refresh dates when coming back next day
});
window.addEventListener('pagehide', flushSave);

async function init() {
  try {
    const saved = await store.get('kv', 'db');
    if (saved) db = normalize(saved);
    else {
      const old = localStorage.getItem(OLD_KEY);
      if (old) db = normalize(migrateV1(safeJSON(old)));
    }
    await save();
  } catch (e) {
    alert('Could not open storage. Data will not be saved this session.\n' + (e && e.message || e));
  }
  if (!TAB_NAME[ui.tab]) ui.tab = 'todos';
  render();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
init();
