/*
 * Data and sync. The screen always shows `data` = last state the server confirmed + changes not yet sent,
 * so every action is instant, works offline, and is sent in the background.
 */
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  del(k) { localStorage.removeItem(k); },
};
export { LS };

const empty = () => ({ rev: -1, parts: [], kits: [], links: [] });
/* Boxes live behind their own API (the phone app uses it too); the Gear sign-in works there. */
const emptyBoxes = () => ({ rev: '', boxes: [], codes: [], items: [], scans: [], people: [] });
const BOX_TYPES = new Set(['box', 'code', 'item', 'scan']);
const isBoxOp = op => BOX_TYPES.has(op.op.split('.')[0]);
const cache = LS.get('gear.cache', null);
let base = cache?.base || empty();
let boxBase = cache?.boxes || emptyBoxes();
let pending = cache?.pending || [];

export const auth = { token: LS.get('gear.token', null) };
export let data = { parts: new Map(), kits: new Map(), links: new Map(), boxes: new Map(), codes: new Map(), items: new Map(), scans: new Map(), people: new Map() };
export const status = { text: '', ok: true };
export const loaded = () => base.rev >= 0;
export const boxesLoaded = () => boxBase.rev !== '';
export const itemKey = (box, part) => box + '|' + part;

let onChange = () => {}, onStatus = () => {}, onSignedOut = () => {};
export function listen(h) { ({ change: onChange, status: onStatus, signedOut: onSignedOut } = h); }

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
export const linkKey = (kit, part) => kit + '|' + part;

/* ---------- applying changes (mirrors gear/server/api.php) ---------- */
const DEFAULTS = {
  part: { name: '', category: '', qty: 1, notes: '', created: 0 },
  kit: { name: '', color: 0, notes: '', pos: 0 },
  link: { qty: 1, packed: 0, pos: 0 },
};
const tableOf = (d, type) => (type === 'part' ? d.parts : type === 'kit' ? d.kits : d.links);
const keyOf = (type, op) => (type === 'link' ? linkKey(op.kit, op.part) : op.id);

function applyBox(d, op) {
  const v = op.v || {};
  switch (op.op) {
    case 'box.add':
      if (d.boxes.has(op.id)) return [];
      d.boxes.set(op.id, { id: op.id, name: '', color: 0, notes: '', created: 0, ...v, archived: 0 });
      return [{ op: 'box.set', id: op.id, v: { archived: 1 } }]; // boxes are archived, never erased
    case 'box.set': {
      const row = d.boxes.get(op.id);
      if (!row) return [];
      d.boxes.set(op.id, { ...row, ...v });
      return [{ op: 'box.set', id: op.id, v: Object.fromEntries(Object.keys(v).map(f => [f, row[f]])) }];
    }
    case 'code.add':
      d.codes.set(op.code, { code: op.code, box: op.box });
      return [{ op: 'code.del', code: op.code }];
    case 'code.del': {
      const row = d.codes.get(op.code);
      d.codes.delete(op.code);
      return row ? [{ op: 'code.add', code: op.code, box: row.box }] : [];
    }
    case 'item.set': {
      const key = itemKey(op.box, op.part), old = d.items.get(key)?.qty || 0;
      if (v.qty > 0) d.items.set(key, { box: op.box, part: op.part, qty: v.qty }); else d.items.delete(key);
      return [{ op: 'item.set', box: op.box, part: op.part, v: { qty: old } }];
    }
    case 'scan.add':
      if (d.scans.has(op.id) || !d.boxes.has(op.box)) return [];
      d.scans.set(op.id, { id: op.id, box: op.box, at: 0, lat: null, lng: null, acc: null, place: '', note: '', ...v });
      return [{ op: 'scan.del', id: op.id }];
    case 'scan.del': {
      const row = d.scans.get(op.id);
      if (!row) return [];
      d.scans.delete(op.id);
      const { id, box, ...rest } = row;
      return [{ op: 'scan.add', id, box, v: rest }];
    }
    default: return [];
  }
}

/** Applies one op to `d` and returns the ops that would reverse it. */
function apply(d, op) {
  if (isBoxOp(op)) return applyBox(d, op);
  const [type, verb] = op.op.split('.');
  const table = tableOf(d, type), key = keyOf(type, op), row = table.get(key);
  const ids = type === 'link' ? { kit: op.kit, part: op.part } : { id: op.id };
  const values = r => Object.fromEntries(Object.keys(DEFAULTS[type]).map(f => [f, r[f]]));
  if (verb === 'add') {
    if (row || (type === 'link' && (!d.kits.has(op.kit) || !d.parts.has(op.part)))) return [];
    table.set(key, { ...ids, ...DEFAULTS[type], ...op.v });
    return [{ op: type + '.del', ...ids }];
  }
  if (!row) return [];
  if (verb === 'set') {
    const old = Object.fromEntries(Object.keys(op.v).map(f => [f, row[f]]));
    table.set(key, { ...row, ...op.v });
    return [{ op: type + '.set', ...ids, v: old }];
  }
  const inverse = [{ op: type + '.add', ...ids, v: values(row) }];
  table.delete(key);
  if (type !== 'link') {
    for (const [k, l] of d.links) {
      if (l[type] !== op.id) continue;
      inverse.push({ op: 'link.add', kit: l.kit, part: l.part, v: { qty: l.qty, packed: l.packed, pos: l.pos } });
      d.links.delete(k);
    }
  }
  return inverse;
}

function rebuild() {
  const d = {
    parts: new Map(base.parts.map(p => [p.id, p])),
    kits: new Map(base.kits.map(k => [k.id, k])),
    links: new Map(base.links.map(l => [linkKey(l.kit, l.part), l])),
    boxes: new Map(boxBase.boxes.map(b => [b.id, b])),
    codes: new Map(boxBase.codes.map(c => [c.code, c])),
    items: new Map(boxBase.items.map(i => [itemKey(i.box, i.part), i])),
    scans: new Map(boxBase.scans.map(x => [x.id, x])),
    people: new Map(boxBase.people.map(x => [x.id, x])),
  };
  for (const op of pending) apply(d, op);
  data = d;
}
rebuild();

const persist = () => LS.set('gear.cache', { base, boxes: boxBase, pending });

/* ---------- edits and undo ---------- */
const undoStack = [], redoStack = [];

function run(ops) {
  const inverse = [];
  for (const op of ops) inverse.unshift(...apply(data, op));
  pending.push(...ops);
  persist();
  onChange();
  schedule(150);
  return inverse;
}

/** Makes a change. `merge` joins it to the previous undo step with the same tag (typing a name, for example). */
export function commit(label, ops, merge) {
  if (!ops.length) return;
  const inverse = run(ops);
  if (!inverse.length) return;
  redoStack.length = 0;
  const last = undoStack[undoStack.length - 1];
  if (merge && last?.merge === merge) { last.redo.push(...ops); last.undo.unshift(...inverse); return; }
  undoStack.push({ label, merge, redo: [...ops], undo: inverse });
  if (undoStack.length > 100) undoStack.shift();
}
export function undo() {
  const step = undoStack.pop();
  if (!step) return null;
  run(step.undo); redoStack.push(step);
  return step.label;
}
export function redo() {
  const step = redoStack.pop();
  if (!step) return null;
  run(step.redo); undoStack.push(step);
  return step.label;
}

/* ---------- server ---------- */
export class ApiError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

export async function request(url, body) {
  let res;
  try {
    res = await fetch(url, {
      method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { ...(auth.token ? { Authorization: 'Bearer ' + auth.token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new ApiError(0, "Can't reach the server"); }
  let out = null;
  try { out = await res.json(); } catch { /* not json */ }
  if (!res.ok || out === null) throw new ApiError(res.status, out?.error || `Server error (${res.status})`);
  return out;
}
const api = (action, body) => request('api.php?action=' + action, body);
const boxApi = (action, body) => request('../boxes/api.php?action=' + action, body);

function setStatus(text, ok = true) { status.text = text; status.ok = ok; onStatus(); }

let busy = false, timer = null, poller = null;

function accept(state) {
  if (state.rev < base.rev) return false;
  const changed = state.rev !== base.rev;
  base = state;
  return changed;
}

async function sync() {
  if (!auth.token || busy) return;
  busy = true;
  let delay = null;
  try {
    let changed = false;
    if (pending.length) {
      setStatus('Saving…');
      // Send in order, one server at a time (a new part must exist before it can go in a box).
      const toBoxes = isBoxOp(pending[0]);
      let n = 1;
      while (n < pending.length && n < 500 && isBoxOp(pending[n]) === toBoxes) n++;
      const batch = pending.slice(0, n);
      try {
        const state = await (toBoxes ? boxApi : api)('ops', { ops: batch });
        pending = pending.slice(batch.length);
        if (toBoxes) boxBase = state; else accept(state);
        changed = true;
      } catch (e) {
        if (e.code !== 400) throw e;
        pending = pending.slice(batch.length); // the server will never accept these; don't get stuck on them
        changed = true;
      }
    } else {
      // One request answers for both: the box revision is "boxes.gear".
      const { rev } = await boxApi('rev');
      if (base.rev < 0 || +rev.split('.')[1] !== base.rev) changed = accept(await api('state'));
      if (rev !== boxBase.rev) { boxBase = await boxApi('state'); changed = true; }
    }
    if (changed) { rebuild(); persist(); onChange(); }
    setStatus(pending.length ? 'Saving…' : 'Saved');
    if (pending.length) delay = 0;
  } catch (e) {
    if (e.code === 401) { expire(); return; }
    setStatus(e.code === 0 ? (pending.length ? `Offline · ${pending.length} to save` : 'Offline') : e.message, false);
  } finally { busy = false; }
  if (delay !== null) schedule(delay);
}
function schedule(ms) { clearTimeout(timer); timer = setTimeout(sync, ms); }

export function start() {
  clearInterval(poller);
  poller = setInterval(() => { if (!document.hidden) sync(); }, 3000);
  sync();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) sync(); });
window.addEventListener('online', () => sync());

export async function login(password) {
  const r = await api('login', { password });
  auth.token = r.token; LS.set('gear.token', r.token);
  start();
}
/** The sign-in ran out or the password changed: ask again, but keep unsent changes. */
function expire() {
  clearInterval(poller);
  auth.token = null; LS.del('gear.token');
  onSignedOut();
}
export const unsaved = () => pending.length;
export function signOut() {
  LS.del('gear.cache');
  base = empty(); boxBase = emptyBoxes(); pending = []; undoStack.length = 0; redoStack.length = 0; rebuild();
  expire();
}
