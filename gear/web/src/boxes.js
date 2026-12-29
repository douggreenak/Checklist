/*
 * Boxes in the web app: the list, one box (contents, trail, history), the map and printed labels.
 * Scanning is done with the phone app. Each view is built once and returns an update() for when data changes,
 * so typing is never interrupted.
 */
import L from 'leaflet';
import qrcode from 'qrcode-generator';
import * as store from './store.js';
import { h, svg, icon, dot, hex, byName, fold, matches, plural, parseEntry, PALETTE } from './dom.js';

const { commit, newId, itemKey } = store;

/* ---------- reading ---------- */
export const boxName = b => b.name.trim() || 'Unnamed box';
export const activeBoxes = () => {
  const last = lastScans();
  return [...store.data.boxes.values()].filter(b => !b.archived)
    .sort((a, b) => (last.get(b.id)?.at || b.created) - (last.get(a.id)?.at || a.created));
};
function lastScans() {
  const last = new Map();
  for (const s of store.data.scans.values()) if (!(last.get(s.box)?.at >= s.at)) last.set(s.box, s);
  return last;
}
const history = id => [...store.data.scans.values()].filter(s => s.box === id).sort((a, b) => b.at - a.at);
const contents = id => [...store.data.items.values()].filter(i => i.box === id && store.data.parts.has(i.part))
  .sort((a, b) => byName(store.data.parts.get(a.part), store.data.parts.get(b.part)));
const located = s => s.lat != null && s.lng != null;
export const placeOf = s => (!s ? 'Never scanned' : s.place || (located(s) ? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}` : 'No location'));
function ago(ms) {
  const min = Math.floor((Date.now() - ms) / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 1440) return `${Math.floor(min / 60)} h ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
const when = ms => new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const personName = id => store.data.people.get(id)?.name || 'Someone';

/* ---------- labels ---------- */
const LABEL = /[?&]b=([A-Z0-9]{8})$/;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newLabel = () => new URL('../boxes', location.href).href.replace(/\/$/, '') + '/?b=' +
  [...crypto.getRandomValues(new Uint8Array(8))].map(n => LETTERS[n % LETTERS.length]).join('');

export function createBox(name) {
  const id = newId();
  commit('New box', [
    { op: 'box.add', id, v: { name, color: PALETTE[store.data.boxes.size % PALETTE.length], created: Date.now() } },
    { op: 'box.set', id, v: { archived: 0 } },
    { op: 'code.add', box: id, code: newLabel() },
  ]);
  return id;
}

function qrImage(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text); qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
  const s = svg('svg', { viewBox: `-2 -2 ${n + 4} ${n + 4}`, class: 'qr', 'shape-rendering': 'crispEdges' });
  s.append(svg('path', { d }));
  return s;
}
export function printLabels(boxes) {
  if (!boxes.length) return;
  const made = [];
  const codes = boxes.map(b => {
    let code = [...store.data.codes.values()].find(c => c.box === b.id && LABEL.test(c.code))?.code;
    if (!code) made.push({ op: 'code.add', box: b.id, code: (code = newLabel()) });
    return code;
  });
  commit('Make labels', made);
  document.getElementById('print')?.remove();
  const sheet = h('div', { id: 'print' }, boxes.map((b, i) => h('div', { class: 'label' }, qrImage(codes[i]),
    h('div', {}, h('b', { text: boxName(b) }), h('small', { text: LABEL.exec(codes[i])[1] })))));
  document.body.append(sheet);
  window.print();
}

/* ---------- map ---------- */
function pin(color, text) {
  const html = h('span', { class: 'pin', text: text || '' });
  html.style.background = color; // set from script: the page's security policy blocks style attributes
  return L.divIcon({ className: '', iconSize: [24, 24], iconAnchor: [12, 12], html });
}
function makeMap(node) {
  const map = L.map(node, { zoomControl: true, attributionControl: true });
  map.attributionControl.setPrefix(false);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap', referrerPolicy: 'strict-origin-when-cross-origin' }).addTo(map);
  const layer = L.layerGroup().addTo(map);
  map.setView([20, 0], 2);
  let fitted = false;
  return {
    remove: () => map.remove(),
    draw(points, line) {
      layer.clearLayers();
      if (line && points.length > 1) L.polyline(points.map(p => p.at), { color: line, weight: 3 }).addTo(layer);
      for (const p of points) {
        const m = L.marker(p.at, { icon: pin(p.color, p.text), title: p.title, keyboard: true }).addTo(layer);
        m.bindTooltip(document.createTextNode(p.title));
        if (p.click) m.on('click', p.click);
      }
      if (!fitted && points.length) {
        fitted = true;
        requestAnimationFrame(() => { map.invalidateSize(); map.fitBounds(points.map(p => p.at), { padding: [30, 30], maxZoom: 15 }); });
      }
    },
  };
}

/* ---------- views ---------- */
export function mapView(page, ctx) {
  const box = h('div', { class: 'map full' });
  const note = h('p', { class: 'hint' });
  page.append(ctx.header('Map'), note, box);
  const map = makeMap(box);
  return {
    destroy: map.remove,
    update() {
      const last = new Map();
      for (const b of activeBoxes()) {
        const s = history(b.id).find(located);
        if (s) last.set(b, s);
      }
      note.textContent = last.size ? '' : 'Nothing to show yet. Scan a box with the phone app.';
      map.draw([...last].map(([b, s]) => ({ at: [s.lat, s.lng], color: hex(b.color), title: `${boxName(b)} · ${placeOf(s)} · ${ago(s.at)}`, click: () => ctx.go('#/box/' + b.id) })));
    },
  };
}

export function listView(page, ctx) {
  const search = h('input', { type: 'search', class: 'find', placeholder: 'Find a box, place or part  ( / )', 'aria-label': 'Find a box', autocomplete: 'off', oninput: () => view.update() });
  const add = h('input', { class: 'newbox', maxlength: 120, placeholder: 'New box…  (n)', 'aria-label': 'New box', autocomplete: 'off',
    onkeydown: e => { if (e.key === 'Enter' && add.value.trim()) { createBox(add.value.trim()); add.value = ''; } } });
  const rows = h('div', { class: 'rows' });
  const archived = h('div', {});
  page.append(ctx.header('Boxes', h('button', { type: 'button', class: 'act', text: 'Print all labels', onclick: () => printLabels(activeBoxes()) })),
    h('div', { class: 'tools' }, add, search), rows, archived);
  const view = {
    update() {
      const last = lastScans(), q = search.value.trim();
      const shown = activeBoxes().filter(b => !q || matches([boxName(b), placeOf(last.get(b.id)), ...contents(b.id).map(i => store.data.parts.get(i.part).name)].join(' '), q));
      const had = rows.contains(document.activeElement) && document.activeElement.dataset.id;
      rows.replaceChildren(...shown.map(b => {
        const s = last.get(b.id), n = contents(b.id).length;
        return h('button', { type: 'button', class: 'brow', 'data-id': b.id, onclick: () => ctx.go('#/box/' + b.id) },
          dot(b.color), h('b', { text: boxName(b) }), h('span', { class: 'grow', text: placeOf(s) }),
          h('small', { text: [n ? plural(n, 'part') : '', s ? ago(s.at) : ''].filter(Boolean).join(' · ') }));
      }));
      rows.hidden = !shown.length;
      if (had) rows.querySelector(`[data-id="${had}"]`)?.focus();
      const gone = [...store.data.boxes.values()].filter(b => b.archived).sort(byName);
      archived.replaceChildren(
        !shown.length ? h('p', { class: 'hint', text: !store.boxesLoaded() ? 'Loading…' : q ? 'No box matches.' : 'No boxes yet. Name one above, or import a Checklist list as a box.' }) : '',
        gone.length ? h('details', {}, h('summary', { text: `Archived (${gone.length})` }), gone.map(b => h('div', { class: 'line' }, h('span', { class: 'grow', text: boxName(b) }),
          h('button', { type: 'button', class: 'link', text: 'Restore', onclick: () => commit('Restore box', [{ op: 'box.set', id: b.id, v: { archived: 0 } }]) })))) : '');
    },
  };
  return view;
}

export function boxView(page, ctx, id) {
  const set = (v, label, merge) => commit(label, [{ op: 'box.set', id, v }], merge);
  const name = h('input', { class: 'title', maxlength: 120, 'aria-label': 'Box name', oninput: () => set({ name: name.value }, 'Rename box', 'box:' + id) });
  const color = h('button', { type: 'button', class: 'swatch', 'aria-label': 'Change color', title: 'Change color', onclick: () => {
    const now = store.data.boxes.get(id).color;
    set({ color: PALETTE[(PALETTE.indexOf(now) + 1) % PALETTE.length] }, 'Color');
  } });
  const seen = h('p', { class: 'seen' });
  const mapBox = h('div', { class: 'map' });
  const add = h('input', { class: 'newbox', maxlength: 300, list: 'partnames', placeholder: 'Add to this box…  e.g. 2x LiPo  (n)', 'aria-label': 'Add to this box', autocomplete: 'off',
    onkeydown: e => {
      if (e.key !== 'Enter') return;
      const entry = parseEntry(add.value);
      if (!entry.name) return;
      const found = [...store.data.parts.values()].find(p => fold(p.name.trim()) === fold(entry.name));
      const part = found?.id || newId();
      const have = store.data.items.get(itemKey(id, part))?.qty || 0;
      add.value = '';
      commit('Add to box', [
        ...(found ? [] : [{ op: 'part.add', id: part, v: { name: entry.name, category: entry.category, qty: entry.qty, created: Date.now() } }]),
        { op: 'item.set', box: id, part, v: { qty: Math.min(9999, have + entry.qty) } },
      ]);
    } });
  const names = h('datalist', { id: 'partnames' });
  const inside = h('div', { class: 'rows' });
  const log = h('div', { class: 'rows' });
  const notes = h('textarea', { class: 'notes', rows: 2, maxlength: 4000, placeholder: 'Notes', 'aria-label': 'Notes', oninput: () => set({ notes: notes.value }, 'Notes', 'notes:' + id) });
  const heading = h('h2');
  page.append(
    ctx.header([color, name],
      h('button', { type: 'button', class: 'act', text: 'Print label', onclick: () => printLabels([store.data.boxes.get(id)]) }),
      h('button', { type: 'button', class: 'act', text: 'Archive', onclick: () => {
        const box = store.data.boxes.get(id);
        ctx.go('#/boxes');
        set({ archived: 1 }, 'Archive box');
        ctx.toast(`Archived “${boxName(box)}”`, true);
      } })),
    seen, mapBox, heading, h('div', { class: 'tools' }, add), names, inside, notes, h('h2', { text: 'History' }), log);
  let map = null;
  return {
    destroy: () => map?.remove(),
    update() {
      const box = store.data.boxes.get(id);
      if (!box) { if (store.boxesLoaded()) ctx.go('#/boxes'); return; }
      if (document.activeElement !== name) name.value = box.name;
      if (document.activeElement !== notes) notes.value = box.notes;
      color.style.background = hex(box.color);
      const scans = history(id), trail = scans.filter(located).reverse();
      seen.textContent = scans[0] ? `${placeOf(scans[0])} · ${ago(scans[0].at)} by ${personName(scans[0].person)}` : 'Never scanned. Print its label and scan it with the phone app.';
      mapBox.hidden = !trail.length;
      if (trail.length) {
        map ||= makeMap(mapBox);
        map.draw(trail.map((s, i) => ({ at: [s.lat, s.lng], color: i === trail.length - 1 ? hex(box.color) : '#5b6270', text: String(i + 1), title: `${placeOf(s)} · ${when(s.at)}` })), hex(box.color));
      }
      const items = contents(id);
      heading.textContent = `Contents (${items.reduce((n, i) => n + i.qty, 0)})`;
      names.replaceChildren(...[...store.data.parts.values()].sort(byName).map(p => h('option', { value: p.name })));
      const qty = (i, n) => commit('Quantity', [{ op: 'item.set', box: id, part: i.part, v: { qty: n } }]);
      inside.hidden = !items.length;
      inside.replaceChildren(...items.map(i => {
        const part = store.data.parts.get(i.part);
        return h('div', { class: 'line' }, h('span', { class: 'grow', text: part.name }),
          h('button', { type: 'button', class: 'step', text: '−', 'aria-label': 'One fewer ' + part.name, disabled: i.qty <= 1, onclick: () => qty(i, i.qty - 1) }),
          h('b', { text: String(i.qty) }),
          h('button', { type: 'button', class: 'step', text: '+', 'aria-label': 'One more ' + part.name, onclick: () => qty(i, Math.min(9999, i.qty + 1)) }),
          h('button', { type: 'button', class: 'step', 'aria-label': 'Take out ' + part.name, onclick: () => { qty(i, 0); ctx.toast(`Took ${part.name} out`, true); } }, icon('close')));
      }));
      log.hidden = !scans.length;
      log.replaceChildren(...scans.slice(0, 200).map(s => h('div', { class: 'line' },
        h('small', { class: 'when', text: when(s.at) }),
        h('span', { class: 'grow', text: placeOf(s) + (s.note ? ` — “${s.note}”` : '') }),
        h('small', { text: personName(s.person) }),
        h('button', { type: 'button', class: 'step', 'aria-label': 'Delete this entry', onclick: () => { commit('Delete entry', [{ op: 'scan.del', id: s.id }]); ctx.toast('Entry deleted', true); } }, icon('close')))));
    },
  };
}
