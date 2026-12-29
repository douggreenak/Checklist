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
const cache = LS.get('gear.cache', null);
let base = cache?.base || empty();
let pending = cache?.pending || [];

export const auth = { token: LS.get('gear.token', null) };
export let data = { parts: new Map(), kits: new Map(), links: new Map() };
export const status = { text: '', ok: true };
export const loaded = () => base.rev >= 0;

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

/** Applies one op to `d` and returns the ops that would reverse it. */
function apply(d, op) {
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
  };
  for (const op of pending) apply(d, op);
  data = d;
}
rebuild();

const persist = () => LS.set('gear.cache', { base, pending });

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
      const batch = pending.slice(0, 500);
      try {
        const state = await api('ops', { ops: batch });
        pending = pending.slice(batch.length);
        accept(state); changed = true;
      } catch (e) {
        if (e.code !== 400) throw e;
        pending = pending.slice(batch.length); // the server will never accept these; don't get stuck on them
        changed = true;
      }
    } else if (base.rev < 0 || (await api('rev')).rev !== base.rev) {
      changed = accept(await api('state'));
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
  base = empty(); pending = []; undoStack.length = 0; redoStack.length = 0; rebuild();
  expire();
}
