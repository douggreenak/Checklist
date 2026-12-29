/* Small shared helpers. Text is always set as text, never as HTML. */
import { ICONS } from '../../../web/src/icons.js';

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid);
  return el;
}
export function svg(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
}
export function icon(name) {
  const s = svg('svg', { viewBox: '0 -960 960 960', 'aria-hidden': 'true' });
  s.append(svg('path', { d: ICONS[name] }));
  return s;
}

export const PALETTE = [0xFF1E7BE0, 0xFF00897B, 0xFF3FA34D, 0xFFE8710A, 0xFFD81B60, 0xFFE53935,
  0xFF00ACC1, 0xFF7CB342, 0xFFFDD835, 0xFF546E7A, 0xFF6D4C41, 0xFF827717].map(n => n | 0);
export const hex = n => '#' + (n & 0xFFFFFF).toString(16).padStart(6, '0');
export const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
export const fold = s => s.toLocaleLowerCase();
export const matches = (text, query) => fold(query).split(/\s+/).every(w => fold(text).includes(w));
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + 's'}`;
export const dot = color => { const d = h('i', { class: 'dot' }); d.style.background = hex(color); return d; };

/** "2x LiPo" or "LiPo x2" -> { qty: 2, name: "LiPo" } */
export function parseQty(text) {
  let name = text.trim(), qty = 1;
  const count = name.match(/^(\d{1,4})\s*[x×*]\s+/i) || name.match(/\s+[x×*]\s*(\d{1,4})$/i);
  if (count) { qty = Math.max(1, +count[1]); name = (count.index ? name.slice(0, count.index) : name.slice(count[0].length)).trim(); }
  return { name, qty };
}
/** "2x LiPo battery #Power" -> { qty: 2, name: "LiPo battery", category: "Power" } */
export function parseEntry(line) {
  let text = line.trim(), category = '';
  const hash = text.match(/(^|\s)#(.*)$/);
  if (hash) { category = hash[2].trim(); text = text.slice(0, hash.index).trim(); }
  const { name, qty } = parseQty(text);
  return { name: name.slice(0, 200), qty, category: category.slice(0, 80) };
}
