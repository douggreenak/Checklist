/*
 * Pulls lists out of the Checklist app (read only: the lists are not changed) as kits, boxes or plain parts.
 * Importing the same list again only adds what is new.
 */
import * as store from './store.js';
import { h, hex, fold, plural, parseQty, PALETTE } from './dom.js';

const { commit, newId, linkKey, itemKey } = store;

async function readLists() {
  const { doc } = await store.request('../checklist/api.php?action=get');
  return (doc || []).filter(l => !l.dead).map(l => ({
    id: l.id,
    name: (l.name || '').trim() || 'Untitled list',
    items: (l.items || []).filter(i => !l.del?.[i.i] && (i.t || '').trim()).sort((a, b) => a.o - b.o),
  }));
}

/**
 * Works out the changes. `as`: 'kit' | 'box' | 'part'. `into`: '' for one per list, 'new' for one new one,
 * or the id of an existing kit or box.
 */
export function plan(lists, { as, into, newName, checked, category }) {
  const d = store.data;
  const partByName = new Map([...d.parts.values()].map(p => [fold(p.name.trim()), p.id]));
  const newParts = new Map();
  const targets = new Map(); // destination -> { name, id, rows: name -> row }
  const existing = as === 'kit' ? [...d.kits.values()] : [...d.boxes.values()].filter(b => !b.archived);

  for (const list of lists) {
    const name = into === 'new' ? newName.trim() || lists[0].name : list.name;
    const key = as === 'part' ? '' : into === '' ? fold(name) : into;
    let target = targets.get(key);
    if (!target) {
      const found = into && into !== 'new' ? existing.find(x => x.id === into) : existing.find(x => fold(x.name.trim()) === fold(name));
      targets.set(key, (target = { name, id: found?.id, rows: new Map() }));
    }
    for (const item of list.items) {
      if (!checked && item.c) continue;
      const parsed = parseQty(item.t);
      const text = parsed.name.slice(0, 200);
      if (!text) continue;
      const row = target.rows.get(fold(text));
      if (row) row.qty = Math.min(9999, row.qty + parsed.qty);
      else target.rows.set(fold(text), { name: text, qty: parsed.qty, category: category ? list.name.slice(0, 80) : '' });
    }
  }

  // How many of each new part to own: copies in different boxes add up, kits share.
  for (const target of targets.values()) {
    for (const [key, row] of target.rows) {
      if (partByName.has(key)) continue;
      const p = newParts.get(key);
      if (!p) newParts.set(key, { ...row, id: newId() });
      else p.qty = as === 'box' ? Math.min(9999, p.qty + row.qty) : Math.max(p.qty, row.qty);
    }
  }

  const now = Date.now();
  const ops = [...newParts.values()].map((p, i) => ({ op: 'part.add', id: p.id, v: { name: p.name, category: p.category, qty: p.qty, created: now + i } }));
  const rest = [];
  let made = 0, placed = 0, kitPos = [...d.kits.values()].reduce((m, k) => Math.max(m, k.pos), 0);
  if (as !== 'part') {
    for (const target of targets.values()) {
      if (!target.rows.size) continue;
      let id = target.id;
      if (!id) {
        id = target.id = newId(); made++;
        const color = PALETTE[((as === 'kit' ? d.kits.size : d.boxes.size) + made - 1) % PALETTE.length];
        if (as === 'kit') ops.push({ op: 'kit.add', id, v: { name: target.name.slice(0, 120), color, pos: ++kitPos } });
        else rest.push({ op: 'box.add', id, v: { name: target.name.slice(0, 120), color, created: now + made } }, { op: 'box.set', id, v: { archived: 0 } });
      }
      let pos = [...d.links.values()].filter(l => l.kit === id).reduce((m, l) => Math.max(m, l.pos), 0);
      for (const [key, row] of target.rows) {
        const part = partByName.get(key) || newParts.get(key).id;
        if (as === 'kit' && !d.links.has(linkKey(id, part))) { ops.push({ op: 'link.add', kit: id, part, v: { qty: row.qty, pos: ++pos } }); placed++; }
        if (as === 'box' && !d.items.has(itemKey(id, part))) { rest.push({ op: 'item.set', box: id, part, v: { qty: row.qty } }); placed++; }
      }
    }
  }
  return { ops: [...ops, ...rest], made, placed, parts: newParts.size, first: [...targets.values()].find(t => t.rows.size) };
}

export async function openImport(ctx, preset = {}) {
  const status = h('p', { class: 'hint', role: 'status', text: 'Reading your Checklist lists…' });
  const body = h('div', { class: 'import' }, h('h2', { text: 'Import from Checklist' }), status);
  const d = ctx.dialog('small', body);
  let lists;
  try { lists = await readLists(); } catch (e) { status.textContent = "Couldn't read the lists: " + e.message; return; }
  if (!lists.length) { status.textContent = 'There are no lists in Checklist yet.'; return; }

  const picks = lists.map(l => {
    const box = h('input', { type: 'checkbox' });
    return { l, box, el: h('label', { class: 'pick' }, box, h('span', { class: 'grow', text: l.name }), h('small', { text: plural(l.items.length, 'item') })) };
  });
  const select = (label, options) => h('select', { 'aria-label': label }, options.map(([v, t]) => h('option', { value: v, text: t })));
  const as = select('Import as', [['kit', 'Kits'], ['box', 'Box contents'], ['part', 'Parts only']]);
  const into = select('Where', [['', 'One per list']]);
  const newName = h('input', { maxlength: 120, placeholder: 'Name (blank: first list’s name)', 'aria-label': 'Name' });
  const checked = h('input', { type: 'checkbox' }); checked.checked = true;
  const category = h('input', { type: 'checkbox' });
  const go = h('button', { type: 'submit', class: 'primary', text: 'Import' });
  const chosen = () => picks.filter(p => p.box.checked).map(p => p.l);
  const options = () => ({ as: as.value, into: as.value === 'part' ? '' : into.value, newName: newName.value, checked: checked.checked, category: category.checked });

  function preview() {
    newName.hidden = as.value === 'part' || into.value !== 'new';
    into.hidden = as.value === 'part';
    const picked = chosen();
    const p = picked.length ? plan(picked, options()) : null;
    go.disabled = !p?.ops.length;
    status.textContent = !p ? 'Tick the lists to bring in.'
      : !p.ops.length ? 'Everything in these lists is already there.'
      : [p.made && plural(p.made, as.value === 'kit' ? 'new kit' : 'new box', as.value === 'kit' ? 'new kits' : 'new boxes'),
        p.parts && plural(p.parts, 'new part'), p.placed && `${p.placed} added to ${as.value === 'kit' ? 'kits' : 'boxes'}`].filter(Boolean).join(' · ');
  }
  function targets() {
    const kits = as.value === 'kit';
    const rows = kits ? [...store.data.kits.values()] : [...store.data.boxes.values()].filter(b => !b.archived);
    into.replaceChildren(...[['', 'One per list'], ['new', kits ? 'All into one new kit' : 'All into one new box'],
      ...rows.map(r => [r.id, 'Into: ' + (r.name || 'Unnamed')])].map(([v, t]) => h('option', { value: v, text: t })));
  }
  as.value = preset.as || 'kit';
  targets();
  if (preset.into) into.value = preset.into;

  body.replaceChildren(h('form', {
    onchange: e => { if (e.target === as) targets(); preview(); },
    oninput: preview,
    onsubmit: e => {
      e.preventDefault();
      const picked = chosen();
      if (!picked.length) return;
      const p = plan(picked, options());
      if (!p.ops.length) return;
      d.close();
      commit('Import', p.ops);
      ctx.toast(`Imported ${plural(picked.length, 'list')}`, true);
      ctx.imported(as.value, p);
    },
  },
  h('h2', { text: 'Import from Checklist' }),
  h('label', { class: 'pick all' }, h('input', { type: 'checkbox', onchange: e => { for (const p of picks) p.box.checked = e.target.checked; } }), h('span', { text: 'All lists' })),
  h('div', { class: 'picks' }, picks.map(p => p.el)),
  h('div', { class: 'pair2' }, as, into),
  newName,
  h('label', { class: 'pick' }, checked, h('span', { text: 'Include checked-off items' })),
  h('label', { class: 'pick' }, category, h('span', { text: 'Use the list name as the parts’ category' })),
  status,
  h('div', { class: 'buttons' }, h('span', { class: 'grow' }), h('button', { type: 'button', text: 'Cancel', onclick: () => d.close() }), go)));
  preview();
  picks[0].box.focus();
}
