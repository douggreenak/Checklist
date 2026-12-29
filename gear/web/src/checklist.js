/*
 * The one link to the existing Checklist: turns a kit into a normal checklist through its public sync API,
 * so it shows up in the current web app and on the phone. Only the list made for this kit is touched;
 * tasks added to it by hand, and check marks, are kept.
 */
import { request } from './store.js';

const API = '../checklist/api.php?action=';

export async function sendToChecklist(kit, rows) {
  const { doc } = await request(API + 'get');
  const lists = doc || [];
  const prefix = 'gear-' + kit.id;
  const now = Date.now();
  const old = lists.find(l => !l.dead && String(l.id).startsWith(prefix));
  const list = old || {
    // A list deleted on the phone stays deleted, so a new one needs a new id.
    id: lists.some(l => l.id === prefix) ? prefix + '-' + now.toString(36) : prefix,
    name: '', showCompleted: false, argb: 0, lu: 0, dead: 0, del: {}, items: [],
  };
  const del = { ...list.del };
  const items = [...(list.items || [])];
  const partOf = id => /^g-(.+?)(~\w+)?$/.exec(id)?.[1];
  const have = new Map(items.filter(i => partOf(i.i)).map(i => [partOf(i.i), i]));
  let order = items.reduce((m, i) => Math.max(m, i.o), -1);
  for (const { part, link } of rows) {
    const text = (link.qty > 1 ? link.qty + '× ' : '') + (part.name || 'Unnamed part');
    const it = have.get(part.id);
    if (it) {
      if (it.t !== text) Object.assign(it, { t: text, tu: now });
      continue;
    }
    let id = 'g-' + part.id;
    if (del[id]) id += '~' + now.toString(36);
    items.push({ i: id, t: text, tu: now, c: !!link.packed, cu: now, o: ++order, ou: now });
  }
  const wanted = new Set(rows.map(r => r.part.id));
  for (const [partId, it] of have) if (!wanted.has(partId)) del[it.i] = now;
  await request(API + 'sync', {
    doc: [{ ...list, name: kit.name.trim() || 'Untitled kit', argb: kit.color, lu: now, del, items: items.filter(i => !del[i.i]) }],
  });
  return !old;
}
