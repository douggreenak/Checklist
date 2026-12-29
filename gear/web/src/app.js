import * as store from './store.js';
import { sendToChecklist } from './checklist.js';
import { h, icon, hex, byName, fold, matches, plural, parseEntry, PALETTE } from './dom.js';
import * as boxes from './boxes.js';
import { openImport } from './import.js';

const { LS, commit, newId, linkKey, itemKey } = store;

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
const wide = window.matchMedia('(min-width: 860px)');

/* ================= reading the data ================= */
const kits = () => [...store.data.kits.values()].sort((a, b) => a.pos - b.pos || byName(a, b));
const parts = () => [...store.data.parts.values()].sort(byName);
// Lookups by kit and by part, rebuilt only when the data has changed, so long lists stay fast.
let index = null;
function links(by, id) {
  if (!index) {
    index = { kit: new Map(), part: new Map() };
    for (const l of store.data.links.values()) {
      for (const k of ['kit', 'part']) {
        if (!index[k].has(l[k])) index[k].set(l[k], []);
        index[k].get(l[k]).push(l);
      }
    }
  }
  return index[by].get(id) || [];
}
const linksOfKit = id => links('kit', id);
const linksOfPart = id => links('part', id);
const kitName = k => k.name.trim() || 'Untitled kit';
const partName = p => p.name.trim() || 'Unnamed part';
/** How many units of a part are sitting packed, across all kits. */
const packedUnits = id => linksOfPart(id).reduce((n, l) => n + (l.packed ? l.qty : 0), 0);

/* ================= view state ================= */
const ui = { view: 'home', kit: null, cursor: null, selected: new Set(), anchor: null, filter: '', sugg: [], suggAt: 0, sending: false };
const currentKit = () => (ui.view === 'kit' ? store.data.kits.get(ui.kit) : null);

const BOX_VIEWS = ['boxes', 'box', 'map'];
function readRoute() {
  const m = location.hash.match(/^#\/(kit|box)\/([A-Za-z0-9-]+)$/);
  const view = m ? m[1] : { '#/library': 'library', '#/boxes': 'boxes', '#/map': 'map' }[location.hash] || 'home';
  const kit = m?.[1] === 'kit' ? m[2] : null, box = m?.[1] === 'box' ? m[2] : null;
  if (view !== ui.view || kit !== ui.kit || box !== ui.box) Object.assign(ui, { view, kit, box, cursor: null, selected: new Set(), anchor: null, filter: '', sugg: [] });
}
function go(hash) {
  if (location.hash !== hash) history.pushState(null, '', hash || location.pathname);
  readRoute();
  if (el.filter) { el.filter.value = ''; el.add.value = ''; renderSuggestions(); }
  render();
  if (el.list) el.main.scrollTop = 0;
}
window.addEventListener('popstate', () => go(location.hash));
const openKit = id => go('#/kit/' + id);
const openBox = id => go('#/box/' + id);

/* ---------- box pages ---------- */
let pageView = null, pageKey = '';
const pageCtx = {
  go, toast: (text, undoable) => toast(text, undoable),
  header: (title, ...actions) => h('header', {},
    h('button', { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: () => go(ui.view === 'box' ? '#/boxes' : '') }, icon('arrow_back')),
    typeof title === 'string' ? h('h1', { class: 'title', text: title }) : title,
    h('div', { class: 'actions' }, actions)),
};
function renderPage() {
  const isPage = BOX_VIEWS.includes(ui.view);
  el.inner.hidden = isPage;
  el.page.hidden = !isPage;
  if (isPage) el.bulk.hidden = true;
  const key = isPage ? ui.view + (ui.box || '') : '';
  if (key !== pageKey) {
    pageView?.destroy?.();
    pageView = null; pageKey = key;
    el.page.replaceChildren();
    if (ui.view === 'boxes') pageView = boxes.listView(el.page, pageCtx);
    if (ui.view === 'box') pageView = boxes.boxView(el.page, pageCtx, ui.box);
    if (ui.view === 'map') pageView = boxes.mapView(el.page, pageCtx);
  }
  pageView?.update();
}
const startImport = preset => openImport({
  dialog, toast,
  imported: (as, plan) => {
    if (as === 'box') go(plan.made > 1 || !plan.first.id ? '#/boxes' : '#/box/' + plan.first.id);
    else if (as === 'kit' && plan.first.id) openKit(plan.first.id);
    else if (as === 'part') go('#/library');
  },
}, preset);
/** Puts the chosen parts in a box. */
function boxPicker(ids) {
  if (!ids.length) return;
  const what = ids.length === 1 ? partName(store.data.parts.get(ids[0])) : plural(ids.length, 'part');
  const put = (box, name) => {
    const ops = ids.filter(id => !store.data.items.has(itemKey(box, id))).map(part => ({ op: 'item.set', box, part, v: { qty: 1 } }));
    ui.selected.clear();
    if (ops.length) { commit('Put in box', ops); toast(`Put ${what} in ${name}`, true); } else toast('Already in ' + name);
    renderList();
  };
  chooser(`Put ${what} in which box?`, q => [
    ...boxes.activeBoxes().filter(b => !q || matches(b.name, q)).map(b => ({ label: boxes.boxName(b), color: b.color, run: () => put(b.id, boxes.boxName(b)) })),
    { label: q ? `New box “${q}”` : 'New box', run: () => { const name = q || 'New box'; put(boxes.createBox(name), name); } },
  ]);
}

/** The rows on screen, grouped by category, in the order the arrow keys move through them. */
function visibleGroups() {
  const kit = currentKit();
  let rows = kit
    ? linksOfKit(kit.id).map(link => ({ part: store.data.parts.get(link.part), link })).filter(r => r.part)
    : parts().map(part => ({ part, link: null }));
  if (ui.filter) rows = rows.filter(r => matches(`${r.part.name} ${r.part.category} ${r.part.notes}`, ui.filter));
  const groups = new Map();
  for (const r of rows.sort((a, b) => byName(a.part, b.part))) {
    const c = r.part.category.trim();
    if (!groups.has(c)) groups.set(c, []);
    groups.get(c).push(r);
  }
  return [...groups].sort(([a], [b]) => (!a) - (!b) || a.localeCompare(b));
}
const visibleIds = () => visibleGroups().flatMap(([, rows]) => rows.map(r => r.part.id));

/* ================= actions ================= */
const nextPos = list => list.reduce((m, x) => Math.max(m, x.pos), 0) + 1;

function createKit(name = '', partIds = []) {
  const id = newId();
  const color = PALETTE[store.data.kits.size % PALETTE.length];
  commit('New kit', [
    { op: 'kit.add', id, v: { name, color, pos: nextPos(kits()) } },
    ...partIds.map((part, i) => ({ op: 'link.add', kit: id, part, v: { qty: 1, pos: i + 1 } })),
  ]);
  openKit(id);
  if (!name) { el.title.focus(); el.title.select(); }
  return id;
}
function duplicateKit(kit) {
  const id = newId();
  commit('Duplicate kit', [
    { op: 'kit.add', id, v: { name: kitName(kit) + ' copy', color: kit.color, notes: kit.notes, pos: nextPos(kits()) } },
    ...linksOfKit(kit.id).map(l => ({ op: 'link.add', kit: id, part: l.part, v: { qty: l.qty, pos: l.pos } })),
  ]);
  openKit(id);
  toast('Kit duplicated', true);
}
function deleteKit(kit) {
  go('#/library');
  if (!wide.matches) go('');
  commit('Delete kit', [{ op: 'kit.del', id: kit.id }]);
  toast(`Deleted “${kitName(kit)}”. Its parts are still in the library.`, true);
}
function unpackAll(kit) {
  const ops = linksOfKit(kit.id).filter(l => l.packed).map(l => ({ op: 'link.set', kit: kit.id, part: l.part, v: { packed: 0 } }));
  if (!ops.length) return;
  commit('Unpack all', ops);
  toast(`Unpacked ${plural(ops.length, 'part')}`, true);
}
function togglePacked(partId) {
  const kit = currentKit(), link = kit && store.data.links.get(linkKey(kit.id, partId));
  if (!link) return;
  commit(link.packed ? 'Unpack' : 'Pack', [{ op: 'link.set', kit: kit.id, part: partId, v: { packed: link.packed ? 0 : 1 } }]);
}
function toggleSelect(partId, range) {
  const ids = visibleIds();
  if (range && ui.anchor && ids.includes(ui.anchor)) {
    const [a, b] = [ids.indexOf(ui.anchor), ids.indexOf(partId)].sort((x, y) => x - y);
    ids.slice(a, b + 1).forEach(id => ui.selected.add(id));
  } else if (ui.selected.has(partId)) ui.selected.delete(partId);
  else ui.selected.add(partId);
  ui.anchor = partId;
  renderList();
}
/** The selected rows, or else the one under the cursor. */
const targets = () => {
  const ids = visibleIds();
  const sel = ids.filter(id => ui.selected.has(id));
  return sel.length ? sel : ids.includes(ui.cursor) ? [ui.cursor] : [];
};
function changeQty(partId, by) {
  const kit = currentKit();
  const row = kit ? store.data.links.get(linkKey(kit.id, partId)) : store.data.parts.get(partId);
  if (!row) return;
  const qty = Math.max(kit ? 1 : 0, Math.min(9999, row.qty + by));
  if (qty === row.qty) return;
  commit('Quantity', [kit ? { op: 'link.set', kit: kit.id, part: partId, v: { qty } } : { op: 'part.set', id: partId, v: { qty } }]);
}
/** Takes parts out of the current kit, or (in the library) deletes them. */
function remove(ids) {
  if (!ids.length) return;
  const kit = currentKit(), all = visibleIds();
  const after = all.slice(all.indexOf(ids[ids.length - 1]) + 1).find(id => !ids.includes(id))
    || [...all].reverse().find(id => !ids.includes(id)) || null;
  const first = store.data.parts.get(ids[0]);
  const what = ids.length === 1 ? `“${partName(first)}”` : plural(ids.length, 'part');
  const hadFocus = el.list.contains(document.activeElement) || document.activeElement === document.body;
  ui.cursor = after;
  ui.selected.clear();
  commit(kit ? 'Remove from kit' : 'Delete part', ids.map(id => (kit ? { op: 'link.del', kit: kit.id, part: id } : { op: 'part.del', id })));
  if (hadFocus) focusCursor();
  toast(kit ? `Removed ${what} from ${kitName(kit)}` : `Deleted ${what}`, true);
}
async function send(kit) {
  if (ui.sending) return;
  const rows = linksOfKit(kit.id).map(link => ({ part: store.data.parts.get(link.part), link })).filter(r => r.part)
    .sort((a, b) => a.part.category.localeCompare(b.part.category) || byName(a.part, b.part));
  if (!rows.length) return toast('Add some parts to this kit first');
  ui.sending = true; renderHead();
  try {
    const made = await sendToChecklist(kit, rows);
    toast(made ? `“${kitName(kit)}” is now a list in Checklist` : `Updated the “${kitName(kit)}” list in Checklist`);
  } catch (e) { toast("Couldn't send: " + e.message); }
  ui.sending = false; renderHead();
}

/* ================= quick add ================= */
const exactPart = name => parts().find(p => fold(p.name.trim()) === fold(name));

/** Ops that add one typed line. `part` is an existing part picked from the suggestions. */
function entryOps(entry, part, kit, seq) {
  const ops = [];
  let id = part?.id;
  if (!id) {
    id = newId();
    ops.push({ op: 'part.add', id, v: { name: entry.name, category: entry.category, qty: entry.qty, created: Date.now() + seq } });
  }
  if (kit) ops.push({ op: 'link.add', kit: kit.id, part: id, v: { qty: entry.qty, pos: nextPos(linksOfKit(kit.id)) + seq } });
  return { id, ops };
}
function addLines(lines, chosen) {
  const kit = currentKit();
  const ops = [], seen = new Set();
  let last = null, skipped = 0;
  lines.map(parseEntry).filter(e => e.name).forEach((entry, seq) => {
    const part = chosen === undefined ? exactPart(entry.name) : chosen;
    const key = fold(entry.name);
    if (seen.has(key) || (part && (!kit || store.data.links.has(linkKey(kit.id, part.id))))) { skipped++; last = part?.id || last; return; }
    seen.add(key);
    const r = entryOps(entry, part, kit, seq);
    ops.push(...r.ops); last = r.id;
  });
  if (last) ui.cursor = last;
  commit('Add', ops);
  if (skipped && !ops.length) { toast(kit ? 'Already in this kit' : 'Already in the library'); render(); }
  else if (lines.length > 1) toast(`Added ${plural(seen.size, 'part')}` + (skipped ? `, skipped ${skipped} already there` : ''), true);
  el.list.querySelector(`[data-id="${last}"]`)?.scrollIntoView({ block: 'nearest' });
}

function updateSuggestions() {
  const entry = parseEntry(el.add.value), kit = currentKit();
  ui.sugg = [];
  if (entry.name) {
    const found = parts().filter(p => matches(p.name, entry.name));
    const q = fold(entry.name);
    found.sort((a, b) => fold(b.name).startsWith(q) - fold(a.name).startsWith(q) || byName(a, b));
    if (kit) {
      ui.sugg = found.filter(p => !store.data.links.has(linkKey(kit.id, p.id))).slice(0, 6).map(part => ({ part, entry }));
      if (!exactPart(entry.name)) ui.sugg.push({ part: null, entry });
    }
    ui.suggAt = 0;
  }
  renderSuggestions();
}
function renderSuggestions() {
  if (!el.sugg) return;
  el.sugg.replaceChildren(...ui.sugg.map((s, i) => h('button', {
    type: 'button', class: 'sugg' + (i === ui.suggAt ? ' on' : ''), role: 'option', 'aria-selected': String(i === ui.suggAt),
    onpointerdown: e => e.preventDefault(), onclick: () => pickSuggestion(s),
  }, s.part
    ? [h('span', { class: 'grow', text: partName(s.part) }), h('small', { text: linksOfPart(s.part.id).map(l => kitName(store.data.kits.get(l.kit))).join(', ') || 'not in a kit' })]
    : [icon('add'), h('span', { class: 'grow', text: `New part “${s.entry.name}”` }), h('small', { text: MOD === '⌘' ? '⇧↵' : 'Shift ↵' })])));
  el.sugg.hidden = !ui.sugg.length;
  el.add.setAttribute('aria-expanded', String(!!ui.sugg.length));
}
function pickSuggestion(s) {
  el.add.value = ''; ui.sugg = []; renderSuggestions();
  if (s.part) addLines([`${s.entry.qty}x ${s.part.name}`], s.part);
  else addLines([`${s.entry.qty}x ${s.entry.name} #${s.entry.category}`], null);
}
function addKey(e) {
  if (e.isComposing) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    const entry = parseEntry(el.add.value);
    if (!entry.name) return;
    const s = e.shiftKey ? { part: null, entry } : ui.sugg[ui.suggAt];
    if (s) pickSuggestion(s);
    else { const line = el.add.value; el.add.value = ''; addLines([line]); }
  } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && ui.sugg.length) {
    e.preventDefault();
    ui.suggAt = (ui.suggAt + (e.key === 'ArrowDown' ? 1 : -1) + ui.sugg.length) % ui.sugg.length;
    renderSuggestions();
  } else if (e.key === 'ArrowDown') { e.preventDefault(); moveCursor(0); }
  else if (e.key === 'Escape') {
    e.preventDefault(); e.stopPropagation();
    if (el.add.value) { el.add.value = ''; updateSuggestions(); } else { el.add.blur(); focusCursor(); }
  }
}
function addPaste(e) {
  const lines = (e.clipboardData?.getData('text') || '').split(/\r?\n/).map(s => s.replace(/^\s*([-*•]|\[[ x]?\])\s+/i, '')).filter(s => s.trim());
  if (lines.length < 2) return;
  e.preventDefault();
  addLines(lines.slice(0, 500));
}

/* ================= cursor ================= */
function focusCursor() {
  const ids = visibleIds();
  if (!ids.includes(ui.cursor)) ui.cursor = ids[0] || null;
  const row = ui.cursor && el.list.querySelector(`[data-id="${ui.cursor}"]`);
  for (const r of el.list.querySelectorAll('.row[tabindex="0"]')) r.tabIndex = -1;
  if (row) row.tabIndex = 0;
  if (row) { row.focus({ preventScroll: true }); row.scrollIntoView({ block: 'nearest' }); }
}
function moveCursor(by, extend) {
  const ids = visibleIds();
  if (!ids.length) return;
  const at = ids.indexOf(ui.cursor);
  const onRow = document.activeElement?.classList.contains('row');
  const to = at < 0 || !onRow ? Math.max(0, at) : Math.max(0, Math.min(ids.length - 1, at + by));
  if (extend) { ui.selected.add(ids[Math.max(0, at)]); ui.selected.add(ids[to]); }
  ui.cursor = ids[to];
  if (extend) renderList();
  focusCursor();
}

/* ================= rendering ================= */
const el = {};

function buildShell() {
  rowCache.clear(); shownLayout = ''; index = null;
  el.title = h('input', { class: 'title', maxlength: 120, 'aria-label': 'Kit name', placeholder: 'Name this kit',
    oninput: e => { const k = currentKit(); if (k) commit('Rename kit', [{ op: 'kit.set', id: k.id, v: { name: e.target.value } }], 'name:' + k.id); },
    onkeydown: e => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); el.add.focus(); } } });
  el.heading = h('h1', { class: 'title', text: 'All parts' });
  el.actions = h('div', { class: 'actions' });
  el.summary = h('div', { class: 'summary' });
  el.add = h('input', { id: 'add', maxlength: 300, autocomplete: 'off', enterkeyhint: 'done', role: 'combobox', 'aria-expanded': 'false', 'aria-label': 'Add a part',
    oninput: updateSuggestions, onkeydown: addKey, onpaste: addPaste,
    onfocus: updateSuggestions, onblur: () => { ui.sugg = []; renderSuggestions(); } });
  el.sugg = h('div', { class: 'suggs', role: 'listbox', hidden: true });
  el.filter = h('input', { type: 'search', id: 'filter', autocomplete: 'off', placeholder: 'Search  ( / )', 'aria-label': 'Search these parts',
    oninput: e => { ui.filter = e.target.value.trim(); renderList(); },
    onkeydown: e => {
      if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); ui.cursor = visibleIds()[0] || null; focusCursor(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (e.target.value) { e.target.value = ''; ui.filter = ''; renderList(); } else { e.target.blur(); focusCursor(); } }
    } });
  el.list = h('div', { class: 'list' });
  el.bulk = h('div', { class: 'bulk', hidden: true });
  el.nav = h('nav', { 'aria-label': 'Kits' });
  el.status = h('span', { class: 'status', role: 'status' });
  el.page = h('div', { class: 'inner page', hidden: true });
  pageView?.destroy?.(); pageView = null; pageKey = '';
  el.main = h('main', {},
    el.inner = h('div', { class: 'inner' },
      h('header', {},
        h('button', { class: 'icon back', type: 'button', 'aria-label': 'Back', onclick: () => go('') }, icon('arrow_back')),
        el.heading, el.title, el.actions),
      el.summary,
      h('div', { class: 'bar' },
        h('div', { class: 'addwrap' }, icon('add'), el.add, el.sugg),
        el.filter),
      el.list),
    el.page,
    el.bulk);
  el.side = h('aside', {},
    h('div', { class: 'brand' }, h('h1', { text: 'Gear' }),
      h('button', { class: 'cmd', type: 'button', onclick: () => openPalette() }, h('span', { text: 'Jump to…' }), h('kbd', { text: MOD + ' K' }))),
    el.nav,
    h('footer', {},
      el.status,
      h('div', { class: 'links' },
        h('button', { type: 'button', class: 'link keys', onclick: showHelp, text: 'Shortcuts (?)' }),
        h('button', { type: 'button', class: 'link', onclick: cycleTheme, text: 'Theme' }),
        h('a', { class: 'link', href: '../checklist/', text: 'Checklist' }),
        h('a', { class: 'link', href: 'https://github.com/douggreenak/Checklist/releases', target: '_blank', rel: 'noopener', text: 'Phone app' }),
        h('button', { type: 'button', class: 'link', onclick: signOut, text: 'Sign out' }))));
  el.shell = h('div', { class: 'shell' }, el.side, el.main);
  document.getElementById('app').replaceChildren(el.shell);
}

function navButton(current, color, name, meta, onclick) {
  const dot = h('span', { class: 'dot' });
  if (color) dot.style.background = hex(color);
  return h('button', { type: 'button', class: 'nav' + (current ? ' current' : ''), 'aria-current': current ? 'page' : null, onclick },
    color ? dot : h('i', { class: 'dot none' }), h('span', { class: 'grow', text: name }), h('small', { text: meta }));
}
function renderSide() {
  el.nav.replaceChildren(
    navButton(ui.view === 'library' || (ui.view === 'home' && wide.matches), 0, 'All parts', String(store.data.parts.size), () => go('#/library')),
    navButton(ui.view === 'boxes' || ui.view === 'box', 0, 'Boxes', String(boxes.activeBoxes().length), () => go('#/boxes')),
    navButton(ui.view === 'map', 0, 'Map', '', () => go('#/map')),
    h('h2', { text: 'Kits' }),
    ...kits().map((k, i) => {
      const links = linksOfKit(k.id), packed = links.filter(l => l.packed).length;
      const b = navButton(ui.kit === k.id, k.color, kitName(k), packed ? `${packed}/${links.length}` : String(links.length), () => openKit(k.id));
      if (i < 9) b.title = `Press ${i + 1}`;
      return b;
    }),
    h('button', { type: 'button', class: 'nav new', onclick: () => createKit() }, icon('add'), h('span', { class: 'grow', text: 'New kit' }), h('kbd', { text: '⇧ N' })),
    h('button', { type: 'button', class: 'nav new', onclick: () => startImport() }, icon('download'), h('span', { class: 'grow', text: 'Import lists' }), h('kbd', { text: 'I' })));
}

function renderHead() {
  const kit = currentKit();
  el.shell.style.setProperty('--kit', kit ? hex(kit.color) : 'var(--accent)');
  el.heading.hidden = !!kit;
  el.title.hidden = !kit;
  if (kit && (document.activeElement !== el.title || el.title.dataset.kit !== kit.id)) el.title.value = kit.name;
  if (kit) el.title.dataset.kit = kit.id;
  el.add.placeholder = kit ? 'Add a part to this kit…' : wide.matches ? 'Add a part…   e.g. 2x LiPo battery #Power' : 'Add a part…';
  if (!kit) {
    el.actions.replaceChildren();
    const n = [...store.data.parts.values()].reduce((s, p) => s + p.qty, 0);
    el.summary.replaceChildren(h('span', { text: store.data.parts.size ? `${plural(store.data.parts.size, 'part')} · ${plural(n, 'item')} · ${plural(store.data.kits.size, 'kit')}` : '' }));
    return;
  }
  const links = linksOfKit(kit.id), packed = links.filter(l => l.packed).length;
  const act = (ic, label, key, fn, cls = '', disabled = false) => h('button', { type: 'button', class: 'act ' + cls, title: key ? `${label} (${key})` : label, 'aria-label': label, disabled, onclick: fn }, icon(ic), h('span', { text: label }));
  el.actions.replaceChildren(
    act('download', ui.sending ? 'Sending…' : 'Send to Checklist', 's', () => send(kit), 'primary', ui.sending),
    act('undo', 'Unpack all', 'u', () => unpackAll(kit), '', !packed),
    act('more_vert', 'Kit options', 'o', () => kitMenu(kit)));
  const bar = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Packed', 'aria-valuemin': 0, 'aria-valuemax': links.length, 'aria-valuenow': packed }, h('i'));
  bar.firstChild.style.width = links.length ? (packed / links.length * 100) + '%' : '0';
  el.summary.replaceChildren(h('span', { text: !links.length ? 'No parts yet' : packed === links.length ? `All ${links.length} packed` : `${packed} of ${links.length} packed` }), bar);
}

function partRow({ part, link }) {
  const kit = currentKit(), id = part.id, selected = ui.selected.has(id);
  const checked = kit ? !!link.packed : selected;
  const others = linksOfPart(id).filter(l => l.kit !== kit?.id).map(l => store.data.kits.get(l.kit)).filter(Boolean).sort((a, b) => a.pos - b.pos);
  const makeChips = () => others.map(k => {
    const c = h('button', { type: 'button', class: 'chip', tabindex: -1, onclick: e => { e.stopPropagation(); ui.cursor = id; openKit(k.id); ui.cursor = id; focusCursor(); } }, h('i'), kitName(k));
    c.firstChild.style.background = hex(k.color);
    return c;
  });
  let warn = '';
  if (kit) {
    const elsewhere = linksOfPart(id).filter(l => l.kit !== kit.id && l.packed);
    const used = packedUnits(id);
    if (link.qty > part.qty) warn = `Needs ${link.qty}, you own ${part.qty}`;
    else if (elsewhere.length && (link.packed ? used > part.qty : used + link.qty > part.qty)) warn = 'Packed in ' + elsewhere.map(l => kitName(store.data.kits.get(l.kit))).join(', ');
  }
  const qty = kit ? link.qty : part.qty;
  const inBoxes = [...store.data.items.values()].filter(i => i.part === id).map(i => store.data.boxes.get(i.box)).filter(b => b && !b.archived);
  const look = JSON.stringify([kit?.id, checked, selected, part.name, part.notes, qty, warn, others.map(k => [k.id, k.name, k.color]), inBoxes.map(b => [b.id, b.name, b.color])]);
  const old = rowCache.get(id);
  if (old?.look === look) return old.node;
  const chips = [...makeChips(), ...inBoxes.map(b => {
    const c = h('button', { type: 'button', class: 'chip inbox', tabindex: -1, title: 'In this box', onclick: e => { e.stopPropagation(); openBox(b.id); } }, h('i'), boxes.boxName(b));
    c.firstChild.style.background = hex(b.color);
    return c;
  })];
  const step = (label, text, by) => h('button', { type: 'button', tabindex: -1, 'aria-label': label, text, onclick: e => { e.stopPropagation(); ui.cursor = id; changeQty(id, by); } });
  const node = h('div', {
    class: 'row' + (checked ? ' checked' : '') + (selected ? ' selected' : ''), 'data-id': id, tabindex: id === ui.cursor ? 0 : -1, role: 'listitem',
    onfocus: () => { ui.cursor = id; },
    onclick: e => { ui.cursor = id; if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelect(id, e.shiftKey); else openEditor(id); },
  },
  h('button', {
    type: 'button', class: 'check' + (kit ? '' : ' square'), tabindex: -1, role: 'checkbox', 'aria-checked': String(checked),
    'aria-label': (kit ? 'Packed: ' : 'Select ') + partName(part),
    onclick: e => { e.stopPropagation(); ui.cursor = id; if (kit) togglePacked(id); else toggleSelect(id, e.shiftKey); focusCursor(); },
  }, h('span', {}, icon('check'))),
  h('div', { class: 'what' },
    h('div', { class: 'name', text: partName(part) }),
    chips.length || warn || part.notes ? h('div', { class: 'meta' },
      warn ? h('span', { class: 'warn', text: warn }) : null, chips,
      part.notes ? h('span', { class: 'note', text: part.notes.split('\n')[0] }) : null) : null),
  h('div', { class: 'qty', title: kit ? 'Needed for this kit (+ / −)' : 'How many you own (+ / −)' },
    step('Fewer', '−', -1), h('b', { text: String(qty) }), step('More', '+', 1)),
  h('button', { type: 'button', class: 'icon del', tabindex: -1, 'aria-label': (kit ? 'Remove from kit: ' : 'Delete ') + partName(part),
    onclick: e => { e.stopPropagation(); ui.cursor = id; remove([id]); } }, icon('close')));
  rowCache.set(id, { look, node });
  return node;
}

const rowCache = new Map();
let shownLayout = '';
function renderList() {
  const kit = currentKit();
  const hadFocus = el.list.contains(document.activeElement);
  const groups = visibleGroups();
  const ids = groups.flatMap(([, rows]) => rows.map(r => r.part.id));
  ui.selected = new Set([...ui.selected].filter(id => store.data.parts.has(id)));
  if (!ids.includes(ui.cursor)) ui.cursor = ids[0] || null;
  let body;
  if (!ids.length) {
    const [t, p] = !store.loaded() ? ['Loading…', '']
      : ui.filter ? ['Nothing matches', 'Try another word, or press Esc to clear the search.']
      : kit ? ['This kit is empty', 'Type a part name above and press Enter. Parts you already have are suggested.']
      : ['No parts yet', 'Type a part name above and press Enter. You can also paste a whole list, one part per line.'];
    body = [h('div', { class: 'empty' }, h('h3', { text: t }), h('p', { text: p }))];
  } else {
    const headed = groups.length > 1 || groups[0][0];
    // Same rows in the same order: swap only the ones that look different.
    const layout = JSON.stringify([headed, groups.map(([cat, rows]) => [cat, rows.map(r => r.part.id)])]);
    if (layout === shownLayout && el.list.querySelector('.row')) {
      const shown = new Map([...el.list.querySelectorAll('.row')].map(n => [n.dataset.id, n]));
      for (const [, rows] of groups) {
        for (const r of rows) {
          const node = partRow(r);
          if (shown.get(r.part.id) !== node) shown.get(r.part.id).replaceWith(node);
        }
      }
    } else {
      body = groups.map(([cat, rows]) => h('section', {}, headed ? h('h2', { text: cat || 'Other' }) : null, h('div', { class: 'rows', role: 'list' }, rows.map(partRow))));
      shownLayout = layout;
    }
  }
  if (body) el.list.replaceChildren(...body);
  if (!ids.length) shownLayout = '';
  if (hadFocus) focusCursor();
  else {
    for (const r of el.list.querySelectorAll('.row[tabindex="0"]')) r.tabIndex = -1;
    const row = ui.cursor && el.list.querySelector(`[data-id="${ui.cursor}"]`);
    if (row) row.tabIndex = 0;
  }
  const n = ids.filter(id => ui.selected.has(id)).length;
  el.bulk.hidden = !n;
  if (n) el.bulk.replaceChildren(
    h('span', { text: `${n} selected` }),
    h('button', { type: 'button', class: 'primary', onclick: () => kitPicker(targets()), text: 'Add to kit (a)' }),
    h('button', { type: 'button', onclick: () => boxPicker(targets()), text: 'Put in box (b)' }),
    h('button', { type: 'button', onclick: () => remove(targets()), text: kit ? 'Remove' : 'Delete' }),
    h('button', { type: 'button', onclick: () => { ui.selected.clear(); renderList(); }, text: 'Clear' }));
}

function renderStatus() {
  if (!el.status) return;
  el.status.textContent = store.status.text;
  el.status.classList.toggle('bad', !store.status.ok);
}
function render() {
  if (!store.auth.token) return;
  if (ui.view === 'kit' && store.loaded() && !store.data.kits.has(ui.kit)) { history.replaceState(null, '', location.pathname); readRoute(); }
  el.shell.dataset.view = ui.view;
  renderSide(); renderPage();
  if (!BOX_VIEWS.includes(ui.view)) { renderHead(); renderList(); }
  renderStatus();
  const box = ui.view === 'box' && store.data.boxes.get(ui.box);
  const title = currentKit() ? kitName(currentKit()) : box ? boxes.boxName(box) : { boxes: 'Boxes', map: 'Map' }[ui.view];
  document.title = title ? `${title} · Gear` : 'Gear';
}

/* ================= dialogs ================= */
function dialog(cls, ...kids) {
  const back = document.activeElement;
  const d = h('dialog', { class: cls }, ...kids);
  d.addEventListener('close', () => {
    d.remove();
    if (document.querySelector('dialog')) return;
    if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true });
    else if (el.list?.isConnected && back?.classList?.contains('row')) focusCursor();
  });
  d.addEventListener('pointerdown', e => { if (e.target === d) d.close(); }); // click outside
  document.body.append(d);
  d.showModal();
  return d;
}

function openEditor(id) {
  const part = store.data.parts.get(id);
  if (!part) return;
  const field = (label, input) => h('label', { class: 'field' }, h('span', { text: label }), input);
  const name = h('input', { maxlength: 200, value: part.name, autocomplete: 'off', autofocus: true });
  const cats = [...new Set(parts().map(p => p.category.trim()).filter(Boolean))].sort();
  const category = h('input', { maxlength: 80, value: part.category, list: 'cats', autocomplete: 'off' });
  const qty = h('input', { type: 'number', min: 0, max: 9999, value: part.qty, inputmode: 'numeric' });
  const notes = h('textarea', { rows: 3, maxlength: 4000 });
  notes.value = part.notes;
  const rows = kits().map(k => {
    const link = store.data.links.get(linkKey(k.id, id));
    const box = h('input', { type: 'checkbox' }); box.checked = !!link;
    const need = h('input', { type: 'number', min: 1, max: 9999, value: link?.qty || 1, 'aria-label': 'Quantity for ' + kitName(k), inputmode: 'numeric', onfocus: () => { box.checked = true; } });
    const dot = h('i', { class: 'dot' }); dot.style.background = hex(k.color);
    return { k, link, box, need, el: h('div', { class: 'kitline' }, h('label', {}, box, dot, h('span', { text: kitName(k) })), need) };
  });
  function save() {
    const ops = [], now = store.data.parts.get(id);
    if (now) {
      const next = { name: name.value.trim() || part.name, category: category.value.trim(), qty: Math.max(0, Math.min(9999, parseInt(qty.value, 10) || 0)), notes: notes.value.trim() };
      const diff = Object.fromEntries(Object.entries(next).filter(([k, v]) => v !== part[k]));
      if (Object.keys(diff).length) ops.push({ op: 'part.set', id, v: diff });
      for (const r of rows) {
        const need = Math.max(1, Math.min(9999, parseInt(r.need.value, 10) || 1));
        const exists = store.data.links.has(linkKey(r.k.id, id));
        if (r.box.checked && !r.link && !exists) ops.push({ op: 'link.add', kit: r.k.id, part: id, v: { qty: need, pos: nextPos(linksOfKit(r.k.id)) } });
        else if (r.box.checked && r.link && need !== r.link.qty) ops.push({ op: 'link.set', kit: r.k.id, part: id, v: { qty: need } });
        else if (!r.box.checked && r.link && exists) ops.push({ op: 'link.del', kit: r.k.id, part: id });
      }
    }
    d.close();
    commit('Edit part', ops);
    if (el.list.querySelector(`[data-id="${id}"]`)) { ui.cursor = id; focusCursor(); }
  }
  const form = h('form', {
    onsubmit: e => { e.preventDefault(); save(); },
    onkeydown: e => { if (e.key === 'Enter' && (e.target.tagName === 'INPUT' || e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } },
  },
  h('h2', { text: 'Edit part' }),
  field('Name', name),
  h('div', { class: 'pair' }, field('Category', category), field('Owned', qty)),
  h('datalist', { id: 'cats' }, cats.map(c => h('option', { value: c }))),
  field('Notes', notes),
  rows.length ? h('fieldset', {}, h('legend', { text: 'In these kits (with quantity needed)' }), rows.map(r => r.el)) : null,
  h('div', { class: 'buttons' },
    h('button', { type: 'button', class: 'danger', text: 'Delete part', onclick: () => {
      d.close();
      commit('Delete part', [{ op: 'part.del', id }]);
      toast(`Deleted “${partName(part)}”`, true);
    } }),
    h('span', { class: 'grow' }),
    h('button', { type: 'button', text: 'Cancel', onclick: () => d.close() }),
    h('button', { type: 'submit', class: 'primary', text: 'Save' })));
  const d = dialog('editor', form);
}

/** A searchable list: type to narrow, arrows to move, Enter to run. `items(query)` returns {label, hint, color, run}. */
function chooser(placeholder, items) {
  let shown = [], at = 0;
  const input = h('input', { placeholder, autocomplete: 'off', 'aria-label': placeholder, autofocus: true });
  const list = h('div', { class: 'options', role: 'listbox' });
  const pick = i => { const it = shown[i]; if (!it) return; d.close(); it.run(); };
  const paint = () => {
    list.replaceChildren(...shown.map((it, i) => {
      const dot = h('i', { class: 'dot' });
      if (it.color) dot.style.background = hex(it.color); else dot.classList.add('none');
      return h('button', { type: 'button', tabindex: -1, class: i === at ? 'on' : '', role: 'option', 'aria-selected': String(i === at), onclick: () => pick(i),
        onpointermove: () => { if (at !== i) { at = i; [...list.children].forEach((c, k) => c.classList.toggle('on', k === i)); } } },
      dot, h('span', { class: 'grow', text: it.label }), it.hint ? h('small', { text: it.hint }) : null);
    }));
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  const refresh = () => { shown = items(input.value.trim()).slice(0, 60); at = 0; paint(); };
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shown.length) { at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length; paint(); } }
    else if (e.key === 'Enter') { e.preventDefault(); pick(at); }
  });
  const d = dialog('palette', input, list);
  refresh();
}

function commands() {
  const kit = currentKit();
  const list = [
    ...(kit ? [
      { label: 'Send kit to Checklist', hint: 'S', run: () => send(kit) },
      { label: 'Unpack all', hint: 'U', run: () => unpackAll(kit) },
      { label: 'Rename kit', hint: 'R', run: () => { el.title.focus(); el.title.select(); } },
      { label: 'Change kit color', run: () => colorDialog(kit) },
      { label: 'Duplicate kit', run: () => duplicateKit(kit) },
      { label: 'Delete kit', run: () => deleteKit(kit) },
    ] : []),
    { label: 'New kit', hint: '⇧ N', run: () => createKit() },
    { label: 'New part', hint: 'N', run: () => el.add.focus() },
    { label: 'All parts', hint: 'G L', run: () => go('#/library') },
    { label: 'Boxes', hint: 'G B', run: () => go('#/boxes') },
    { label: 'Map', hint: 'G M', run: () => go('#/map') },
    { label: 'Import lists from Checklist', hint: 'I', run: () => startImport(kit ? { into: kit.id } : ui.view === 'box' ? { as: 'box', into: ui.box } : {}) },
    { label: 'Print all box labels', run: () => boxes.printLabels(boxes.activeBoxes()) },
    { label: 'Undo', hint: MOD + ' Z', run: () => doUndo() },
    { label: 'Keyboard shortcuts', hint: '?', run: showHelp },
    { label: 'Switch light / dark theme', run: cycleTheme },
    { label: 'Sign out', run: signOut },
  ];
  return list;
}
function openPalette() {
  const cmds = commands();
  chooser('Jump to a kit, part or action…', q => {
    const kitItems = kits().map((k, i) => ({ label: kitName(k), color: k.color, hint: i < 9 ? String(i + 1) : 'Kit', run: () => openKit(k.id) }));
    if (!q) return [...kitItems, ...cmds];
    const partItems = parts().filter(p => matches(`${p.name} ${p.category}`, q)).map(p => ({ label: partName(p), hint: 'Part', run: () => openEditor(p.id) }));
    const boxItems = boxes.activeBoxes().map(b => ({ label: boxes.boxName(b), color: b.color, hint: 'Box', run: () => openBox(b.id) }));
    return [...kitItems.filter(i => matches(i.label, q)), ...boxItems.filter(i => matches(i.label, q)), ...cmds.filter(i => matches(i.label, q)), ...partItems];
  });
}
function kitPicker(ids) {
  if (!ids.length) return;
  const what = ids.length === 1 ? partName(store.data.parts.get(ids[0])) : plural(ids.length, 'part');
  const add = k => {
    let pos = nextPos(linksOfKit(k.id));
    const ops = ids.filter(id => !store.data.links.has(linkKey(k.id, id))).map(part => ({ op: 'link.add', kit: k.id, part, v: { qty: 1, pos: pos++ } }));
    ui.selected.clear();
    if (ops.length) { commit('Add to kit', ops); toast(`Added ${what} to ${kitName(k)}`, true); }
    else { toast('Already in ' + kitName(k)); renderList(); }
  };
  chooser(`Add ${what} to which kit?`, q => [
    ...kits().filter(k => k.id !== ui.kit && (!q || matches(k.name, q))).map(k => ({
      label: kitName(k), color: k.color, hint: ids.every(id => store.data.links.has(linkKey(k.id, id))) ? '✓ already in' : '', run: () => add(k),
    })),
    { label: q ? `New kit “${q}”` : 'New kit', run: () => { ui.selected.clear(); createKit(q, ids); } },
  ]);
}
function kitMenu(kit) {
  chooser('Kit options', q => [
    { label: 'Rename', run: () => { el.title.focus(); el.title.select(); } },
    { label: 'Change color', color: kit.color, run: () => colorDialog(kit) },
    { label: 'Duplicate kit', run: () => duplicateKit(kit) },
    { label: 'Delete kit', run: () => deleteKit(kit) },
  ].filter(i => !q || matches(i.label, q)));
}
function colorDialog(kit) {
  const d = dialog('small', h('h2', { text: 'Kit color' }),
    h('div', { class: 'swatches', onkeydown: e => {
      const all = [...e.currentTarget.children], i = all.indexOf(document.activeElement);
      const by = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
      if (by) { e.preventDefault(); all[(i + by + all.length) % all.length].focus(); }
    } }, PALETTE.map((c, i) => {
      const b = h('button', { type: 'button', 'aria-label': 'Color ' + (i + 1), 'aria-pressed': String(c === kit.color), autofocus: c === kit.color,
        onclick: () => { commit('Color', [{ op: 'kit.set', id: kit.id, v: { color: c } }]); d.close(); } }, icon('check'));
      b.style.background = hex(c);
      return b;
    })));
}
function showHelp() {
  if (document.querySelector('dialog')) return;
  const table = (title, rows) => h('div', {}, h('h3', { text: title }), h('dl', {}, rows.map(([k, t]) => [h('dt', {}, k.split('  ').map(x => h('kbd', { text: x }))), h('dd', { text: t })])));
  const d = dialog('help', h('h2', { text: 'Keyboard shortcuts' }),
    h('div', { class: 'cols' },
      table('Go', [[MOD + ' K', 'Jump to anything'], ['1  …  9', 'Open kit'], ['[  ]', 'Previous / next kit'], ['G  L', 'All parts'], ['G  B', 'Boxes'], ['G  M', 'Map'], ['I', 'Import lists'], ['/', 'Search this list'], ['Esc', 'Clear / back'], ['?', 'This help']]),
      table('Parts', [['↑  ↓  J  K', 'Move'], ['Space', 'Pack (kit) / select'], ['X  ⇧↑↓', 'Select'], ['Enter  E', 'Edit'], ['A', 'Add to a kit'], ['B', 'Put in a box'], ['+  −', 'Quantity'], ['Del', 'Remove / delete']]),
      table('Make', [['N', 'New part'], ['⇧ N', 'New kit'], ['R', 'Rename kit'], ['S', 'Send to Checklist'], ['U', 'Unpack all'], [MOD + ' Z', 'Undo'], [MOD + ' ⇧ Z', 'Redo']])),
    h('div', { class: 'buttons' }, h('span', { class: 'grow' }), h('button', { type: 'button', class: 'primary', autofocus: true, text: 'Done', onclick: () => d.close() })));
}

/* ================= toast, theme, account ================= */
let toastTimer = null;
function toast(text, undoable) {
  const box = document.getElementById('toast');
  clearTimeout(toastTimer);
  box.replaceChildren(h('span', { text }), ...(undoable ? [h('button', { type: 'button', onclick: () => doUndo(), text: `Undo (${MOD} Z)` })] : []));
  box.classList.add('show');
  toastTimer = setTimeout(() => box.classList.remove('show'), 6000);
}
function doUndo() { const what = store.undo(); toast(what ? `Undid: ${what.toLowerCase()}` : 'Nothing to undo'); }
function doRedo() { const what = store.redo(); toast(what ? `Redid: ${what.toLowerCase()}` : 'Nothing to redo'); }

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const saved = LS.get('gear.theme', null);
  const theme = saved || (darkQuery.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name=theme-color]').content = theme === 'dark' ? '#101216' : '#f6f7fa';
}
function cycleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  LS.set('gear.theme', next === (darkQuery.matches ? 'dark' : 'light') ? null : next);
  applyTheme();
}
darkQuery.addEventListener('change', applyTheme);

function signOut() {
  const n = store.unsaved();
  if (n && !confirm(`${plural(n, 'change')} not saved to the server yet. Sign out and lose them?`)) return;
  history.replaceState(null, '', location.pathname);
  readRoute();
  store.signOut();
}

/* ================= keyboard ================= */
let gPressed = 0;
document.addEventListener('keydown', e => {
  if (!store.auth.token || e.isComposing || e.defaultPrevented) return;
  const mod = e.ctrlKey || e.metaKey;
  const open = document.querySelector('dialog');
  if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); if (open) open.close(); else openPalette(); return; }
  if (open) return;
  const t = e.target;
  if (e.key === 'Escape' && el.page?.contains(t)) { t.blur(); return; }
  if (t.matches('input, textarea, select')) return; // fields handle their own keys and native undo
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); doRedo(); return; }
  if (mod || e.altKey) return;
  if ((e.key === 'Enter' || e.key === ' ') && t.matches('button, a')) return; // let the focused button work

  const kit = currentKit(), ks = kits();
  const afterG = Date.now() - gPressed < 1200;
  gPressed = 0;
  if (BOX_VIEWS.includes(ui.view)) {
    const rows = [...el.page.querySelectorAll('.brow')];
    const step = by => rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + by))]?.focus();
    const field = sel => { const f = el.page.querySelector(sel); f?.focus(); f?.select(); };
    const keys = {
      '?': showHelp, i: () => startImport(ui.view === 'box' ? { as: 'box', into: ui.box } : {}),
      '/': () => { if (ui.view !== 'boxes') go('#/boxes'); field('.find'); },
      n: () => { if (ui.view === 'map') go('#/boxes'); field('.newbox'); },
      N: () => createKit(),
      g: () => { gPressed = Date.now(); },
      l: () => { if (afterG) go('#/library'); }, b: () => { if (afterG) go('#/boxes'); }, m: () => { if (afterG) go('#/map'); },
      ArrowDown: () => step(1), ArrowUp: () => step(-1), j: () => step(1), k: () => step(-1),
      Escape: () => go(ui.view === 'box' ? '#/boxes' : ''),
    };
    if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
    return;
  }
  const onList = ui.view !== 'home' || wide.matches;
  const current = onList && visibleIds().includes(ui.cursor) ? ui.cursor : null;
  const step = by => { if (ks.length) { const i = ks.findIndex(k => k.id === ui.kit); openKit(ks[i < 0 ? (by > 0 ? 0 : ks.length - 1) : (i + by + ks.length) % ks.length].id); } };
  const toList = () => { if (!onList) go('#/library'); };
  const keys = {
    '?': showHelp,
    '/': () => { toList(); el.filter.focus(); el.filter.select(); },
    n: () => { toList(); el.add.focus(); },
    N: () => createKit(),
    g: () => { gPressed = Date.now(); },
    l: () => { if (afterG) go('#/library'); },
    b: () => { if (afterG) go('#/boxes'); else boxPicker(targets()); },
    m: () => { if (afterG) go('#/map'); },
    i: () => startImport(kit ? { into: kit.id } : {}),
    '[': () => step(-1), ']': () => step(1),
    ArrowDown: () => moveCursor(1, e.shiftKey), ArrowUp: () => moveCursor(-1, e.shiftKey),
    j: () => moveCursor(1), k: () => moveCursor(-1), J: () => moveCursor(1, true), K: () => moveCursor(-1, true),
    Home: () => moveCursor(-1e6), End: () => moveCursor(1e6),
    ' ': () => { if (!current) return; if (kit) togglePacked(current); else toggleSelect(current); focusCursor(); },
    x: () => { if (current) { toggleSelect(current); focusCursor(); } },
    Enter: () => current && openEditor(current), e: () => current && openEditor(current),
    a: () => kitPicker(targets()),
    '+': () => current && changeQty(current, 1), '=': () => current && changeQty(current, 1), '-': () => current && changeQty(current, -1),
    Delete: () => remove(targets()), Backspace: () => remove(targets()),
    r: () => { if (kit) { el.title.focus(); el.title.select(); } },
    s: () => { if (kit) send(kit); },
    u: () => { if (kit) unpackAll(kit); },
    o: () => { if (kit) kitMenu(kit); },
    Escape: () => {
      if (ui.selected.size) { ui.selected.clear(); renderList(); }
      else if (ui.filter) { ui.filter = el.filter.value = ''; renderList(); }
      else if (ui.view !== 'home') go('');
    },
  };
  for (let i = 1; i <= 9; i++) keys[i] = () => { if (ks[i - 1]) openKit(ks[i - 1].id); };
  if (keys[e.key]) { e.preventDefault(); keys[e.key](); }
});

/* ================= login and boot ================= */
function showLogin() {
  document.querySelectorAll('dialog').forEach(d => d.remove());
  const err = h('p', { class: 'error', role: 'alert' });
  const pass = h('input', { type: 'password', autocomplete: 'current-password', required: true, autofocus: true });
  const btn = h('button', { type: 'submit', class: 'primary', text: 'Sign in' });
  el.list = null; el.status = null;
  document.getElementById('app').replaceChildren(h('div', { class: 'login' }, h('form', { onsubmit: async e => {
    e.preventDefault();
    btn.disabled = true; err.textContent = '';
    try { await store.login(pass.value); showApp(); }
    catch (x) { err.textContent = x.message; btn.disabled = false; pass.select(); }
  } },
  h('h1', { text: 'Gear' }), h('p', { text: 'Sign in with your Checklist password' }),
  h('label', { class: 'field' }, h('span', { text: 'Password' }), pass), err, btn)));
  pass.focus();
}
function showApp() {
  buildShell();
  readRoute();
  render();
}
store.listen({ change: () => { index = null; if (el.list) render(); }, status: renderStatus, signedOut: showLogin });
wide.addEventListener('change', () => { if (el.list) render(); });
applyTheme();
if (store.auth.token) { showApp(); store.start(); } else showLogin();
