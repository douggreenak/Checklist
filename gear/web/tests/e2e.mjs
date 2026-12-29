/*
 * End-to-end tests. Builds a throwaway site (gear + the real checklist API) with its own empty database,
 * serves it with PHP, and drives it with Chromium. Never touches real data.
 * SQLite by default; set TEST_DSN, TEST_DB_USER and TEST_DB_PASS to run against an EMPTY MariaDB/MySQL database.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const repo = new URL('../../../', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'gear-test-'));
const PASSWORD = 'test-password';
const PORT = 8000 + Math.floor(Math.random() * 1000);
const site = `http://127.0.0.1:${PORT}`;

execFileSync('node', [join(repo, 'gear/web/build.mjs')], { stdio: 'inherit' });
execFileSync('node', ['build.mjs'], { cwd: join(repo, 'web'), stdio: 'inherit' });
mkdirSync(join(root, 'checklist'));
cpSync(join(repo, 'web/dist'), join(root, 'checklist'), { recursive: true });
for (const f of ['api.php', 'merge.php']) cpSync(join(repo, 'server', f), join(root, 'checklist', f));
cpSync(join(repo, 'gear/web/dist'), join(root, 'gear'), { recursive: true });
cpSync(join(repo, 'gear/server/api.php'), join(root, 'gear/api.php'));
const hash = execFileSync('php', ['-r', `echo password_hash('${PASSWORD}', PASSWORD_DEFAULT);`]).toString();
const php = v => "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
writeFileSync(join(root, 'checklist/config.php'), `<?php return ['dsn' => ${php(process.env.TEST_DSN || 'sqlite:' + join(root, 'db.sqlite'))},
  'db_user' => ${php(process.env.TEST_DB_USER || '')}, 'db_pass' => ${php(process.env.TEST_DB_PASS || '')},
  'password_hash' => ${php(hash)}, 'token_secret' => 'test-secret'];`);
const server = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', root], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 700));

let browser, failed = 0, passed = 0;
const test = async (name, fn) => {
  try { await fn(); passed++; console.log('  ok  ', name); }
  catch (e) { failed++; console.log('  FAIL', name, '\n', e.message.split('\n').slice(0, 12).join('\n')); }
};

let token = '';
const call = async (path, body, auth = token) => {
  const res = await fetch(site + path, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    headers: auth ? { Authorization: 'Bearer ' + auth } : {},
  });
  return { code: res.status, ...(await res.json()) };
};
const gear = (action, body, auth) => call('/gear/api.php?action=' + action, body, auth);
const state = () => gear('state');

try {
  console.log('API');
  await test('refuses requests without signing in', async () => {
    assert.equal((await gear('state', null, '')).code, 401);
    assert.equal((await gear('ops', { ops: [] }, 'bogus.token')).code, 401);
    assert.equal((await gear('login', { password: 'nope' })).code, 401);
  });
  await test('signs in with the checklist password', async () => {
    token = (await gear('login', { password: PASSWORD })).token;
    assert.ok(token);
    assert.equal((await state()).code, 200);
  });
  await test('a part can be in several kits, and repeating a request changes nothing', async () => {
    const ops = [
      { op: 'part.add', id: 'p1', v: { name: 'LiPo battery 6S', category: 'Power', qty: 4, created: 1 } },
      { op: 'kit.add', id: 'k1', v: { name: 'FPV drone', color: -14779424, pos: 1 } },
      { op: 'kit.add', id: 'k2', v: { name: 'DJI drone', color: -16742021, pos: 2 } },
      { op: 'link.add', kit: 'k1', part: 'p1', v: { qty: 2, pos: 1 } },
      { op: 'link.add', kit: 'k2', part: 'p1', v: { qty: 1, pos: 1 } },
    ];
    await gear('ops', { ops });
    const s = await gear('ops', { ops });
    assert.equal(s.parts.length, 1);
    assert.equal(s.links.length, 2);
    assert.deepEqual(s.parts[0], { id: 'p1', name: 'LiPo battery 6S', category: 'Power', qty: 4, notes: '', created: 1 });
  });
  await test('changes only the fields sent, and ignores edits to deleted things', async () => {
    let s = await gear('ops', { ops: [{ op: 'link.set', kit: 'k1', part: 'p1', v: { packed: 1 } }, { op: 'part.set', id: 'p1', v: { notes: 'ünï 🔋 \'quote"' } }] });
    assert.equal(s.links.find(l => l.kit === 'k1').packed, 1);
    assert.equal(s.links.find(l => l.kit === 'k1').qty, 2);
    assert.equal(s.parts[0].notes, 'ünï 🔋 \'quote"');
    s = await gear('ops', { ops: [{ op: 'part.set', id: 'gone', v: { name: 'x' } }, { op: 'link.add', kit: 'gone', part: 'p1', v: {} }] });
    assert.equal(s.parts.length, 1);
    assert.equal(s.links.length, 2);
  });
  await test('deleting a kit keeps its parts; deleting a part removes it from kits', async () => {
    let s = await gear('ops', { ops: [{ op: 'kit.del', id: 'k2' }] });
    assert.equal(s.parts.length, 1);
    assert.equal(s.links.length, 1);
    s = await gear('ops', { ops: [{ op: 'part.del', id: 'p1' }] });
    assert.equal(s.links.length, 0);
    await gear('ops', { ops: [{ op: 'kit.del', id: 'k1' }] });
  });
  await test('rejects bad input without saving any of it', async () => {
    const before = await state();
    const r = await gear('ops', { ops: [{ op: 'part.add', id: 'ok1', v: { name: 'a' } }, { op: 'part.add', id: '../etc', v: {} }] });
    assert.equal(r.code, 400);
    assert.equal((await gear('ops', { ops: [{ op: 'users.drop', id: 'x' }] })).code, 400);
    const after = await state();
    assert.deepEqual([after.rev, after.parts.length], [before.rev, before.parts.length]);
  });

  console.log('Browser');
  browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium-browser' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', e => problems.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/401|favicon/.test(m.text())) problems.push(m.text()); });
  const press = async (...keys) => { for (const k of keys) await page.keyboard.press(k); };
  const type = async (text, enter = true) => { await page.keyboard.type(text); if (enter) await press('Enter'); };
  const names = () => page.locator('.row .name').allTextContents();
  const row = name => page.locator('.row', { has: page.locator('.name', { hasText: name }) });
  const saved = () => page.locator('.status', { hasText: 'Saved' }).waitFor();
  const settle = async () => { await page.waitForFunction(() => !JSON.parse(localStorage.getItem('gear.cache')).pending.length); };
  const inDb = async () => { await settle(); return state(); };
  const kitId = async name => (await inDb()).kits.find(k => k.name === name).id;

  await page.goto(site + '/gear/');
  await test('signs in', async () => {
    await page.getByLabel('Password').fill(PASSWORD);
    await press('Enter');
    await page.getByText('No parts yet').waitFor();
    await saved();
  });
  await test('quick add: quantity, category, and the box stays ready', async () => {
    await press('n');
    await type('2x LiPo battery 6S #Power');
    await type('FPV goggles #Video');
    await type('Radio transmitter x1 #Control');
    assert.deepEqual(await names(), ['Radio transmitter', 'LiPo battery 6S', 'FPV goggles']);
    const s = await inDb();
    assert.equal(s.parts.find(p => p.name === 'LiPo battery 6S').qty, 2);
  });
  await test('pasting a list adds every line once', async () => {
    await page.locator('#add').evaluate(input => {
      const d = new DataTransfer();
      d.setData('text', '- Prop guards #Spares\n- Spare props x8 #Spares\nfpv GOGGLES\n\n- Smart charger #Power');
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
    });
    assert.equal((await names()).length, 6);
  });
  await test('Shift+N makes a kit; type its name, Enter, then add parts from the library', async () => {
    await press('Escape', 'Shift+N');
    await type('FPV drone');
    await type('lipo');
    await type('gog');
    await type('Quad frame');
    assert.deepEqual(await names(), ['LiPo battery 6S', 'FPV goggles', 'Quad frame']);
    const s = await inDb();
    assert.equal(s.parts.length, 7, 'picked existing parts instead of making copies');
    assert.equal(s.kits[0].name, 'FPV drone');
    assert.equal(s.links.length, 3);
  });
  await test('keyboard: move, pack, quantity, and undo / redo', async () => {
    await press('Escape', 'ArrowDown'); // leaves the add box for the list
    await press('Home', 'Space');
    assert.equal(await row('LiPo').getByRole('checkbox').getAttribute('aria-checked'), 'true');
    await page.getByText('1 of 3 packed').waitFor();
    await press('+');
    assert.equal(await row('LiPo').locator('.qty b').textContent(), '2');
    await press('Control+z', 'Control+z');
    await page.getByText('0 of 3 packed').waitFor();
    await press('Control+Shift+z', 'Control+Shift+z');
    assert.equal(await row('LiPo').locator('.qty b').textContent(), '2');
    await page.getByText('1 of 3 packed').waitFor();
    assert.equal((await inDb()).links.filter(l => l.packed).length, 1);
  });
  await test('Delete takes a part out of the kit but not out of the library, and can be undone', async () => {
    await press('Home', 'Delete');
    assert.deepEqual(await names(), ['FPV goggles', 'Quad frame']);
    assert.equal((await inDb()).parts.length, 7);
    await press('Control+z');
    assert.equal((await names()).length, 3);
  });
  await test('a second kit shares parts, shows where else they are and warns about clashes', async () => {
    await press('Shift+N');
    await type('DJI drone');
    await type('lipo');
    await type('goggles');
    await row('LiPo').locator('.chip', { hasText: 'FPV drone' }).waitFor();
    await row('LiPo').locator('.warn', { hasText: 'Packed in FPV drone' }).waitFor();
  });
  await test('Ctrl+K jumps between kits; 1-9, [ ] and G L navigate', async () => {
    await press('Escape', 'Control+k');
    await type('fpv dr');
    await page.locator('input.title').evaluate(el => el.value === 'FPV drone' || Promise.reject(new Error(el.value)));
    await press('2');
    assert.equal(await page.locator('input.title').inputValue(), 'DJI drone');
    await press('[');
    assert.equal(await page.locator('input.title').inputValue(), 'FPV drone');
    await press('g', 'l');
    await page.getByRole('heading', { name: 'All parts' }).waitFor();
  });
  await test('? shows the shortcut list and Esc closes it', async () => {
    await press('?');
    const text = await page.locator('dialog.help').innerText();
    assert.ok(text.includes('Jump to anything') && !text.includes('[object'), text);
    assert.ok((await page.locator('dialog.help kbd').count()) > 20);
    await press('Escape');
    await page.locator('dialog').waitFor({ state: 'detached' });
  });
  await test('select several parts and put them in a kit with A', async () => {
    await press('/');
    await type('spare', false);
    await press('Enter', 'x', 'ArrowDown', 'x');
    await page.getByText('2 selected').waitFor();
    await press('a');
    await type('dji');
    const s = await inDb();
    const dji = s.kits.find(k => k.name === 'DJI drone').id;
    assert.equal(s.links.filter(l => l.kit === dji).length, 4);
    await press('Escape');
  });
  await test('the editor renames a part and sets which kits it is in', async () => {
    await press('Home', 'Enter');
    await page.locator('dialog.editor').waitFor();
    await page.locator('dialog input').first().fill('Controller');
    await page.locator('dialog').getByLabel('FPV drone', { exact: true }).check();
    await page.locator('dialog input').first().press('Enter');
    await page.locator('dialog').waitFor({ state: 'detached' });
    const s = await inDb();
    const part = s.parts.find(p => p.name === 'Controller' || p.name === 'Prop guards');
    assert.ok(s.links.some(l => l.part === part.id && l.kit === s.kits.find(k => k.name === 'FPV drone').id));
  });
  await test('Send to Checklist makes a list there; sending again keeps hand-added tasks and checks', async () => {
    await press('2', 's');
    await page.getByText('is now a list in Checklist').waitFor();
    const get = async () => (await call('/checklist/api.php?action=get')).doc;
    let list = (await get()).find(l => l.name === 'DJI drone' && !l.dead);
    assert.equal(list.items.length, 4);
    const now = Date.now();
    await call('/checklist/api.php?action=sync', { doc: [{ ...list, items: [...list.items.map((i, n) => (n ? i : { ...i, c: true, cu: now })), { i: 'mine', t: 'Sunscreen', tu: now, c: false, cu: now, o: 99, ou: now }] }] });
    await press('Home', 'Delete'); // drop one part from the kit
    await settle();
    await press('s');
    await page.getByText('Updated the').waitFor();
    const lists = (await get()).filter(l => !l.dead);
    assert.equal(lists.length, 1);
    list = lists[0];
    assert.equal(list.items.length, 4);
    assert.ok(list.items.some(i => i.t === 'Sunscreen'));
  });
  await test('the existing checklist web app shows that list', async () => {
    const other = await context.newPage();
    await other.goto(site + '/checklist/');
    await other.getByLabel('Password').fill(PASSWORD);
    await other.keyboard.press('Enter');
    await other.getByText('DJI drone').first().waitFor();
    await other.close();
  });
  await test('delete kit and undo restores it with its parts', async () => {
    const before = await inDb();
    await press('o');
    await type('delete');
    assert.equal((await inDb()).kits.length, before.kits.length - 1);
    await press('Control+z');
    const after = await inDb();
    assert.equal(after.kits.length, before.kits.length);
    assert.equal(after.links.length, before.links.length);
  });
  await test('works offline and saves when the connection returns', async () => {
    await press('1');
    await context.setOffline(true);
    await press('n');
    await type('Offline part');
    await row('Offline part').waitFor();
    await page.locator('.status', { hasText: 'Offline' }).waitFor();
    await context.setOffline(false);
    assert.ok((await inDb()).parts.some(p => p.name === 'Offline part'));
  });
  await test('changes from another device appear by themselves', async () => {
    const id = await kitId('FPV drone');
    await gear('ops', { ops: [{ op: 'kit.set', id, v: { name: 'FPV freestyle' } }] });
    await page.locator('nav').getByText('FPV freestyle').waitFor({ timeout: 8000 });
  });
  await test('names are shown as text, never as HTML', async () => {
    await press('g', 'l', 'n');
    await type('<img src=x onerror=alert(1)>');
    await row('<img src=x').waitFor();
    assert.equal(await page.locator('.row img').count(), 0);
  });
  await test('phone layout: home, kit, back, and nothing wider than the screen', async () => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto(site + '/gear/');
    await page.locator('nav .nav', { hasText: 'DJI drone' }).click();
    await page.locator('.row').first().waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('main').scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: 'Back' }).click();
    await page.locator('nav').waitFor();
    await page.setViewportSize({ width: 1280, height: 800 });
  });
  await test('stays quick with 600 parts', async () => {
    await gear('ops', { ops: Array.from({ length: 600 }, (_, i) => ({ op: 'part.add', id: 'bulk' + i, v: { name: 'Screw ' + i, category: 'Hardware', created: i } })) });
    await page.goto(site + '/gear/#/library');
    await page.waitForFunction(() => document.querySelectorAll('.row').length > 600);
    await page.locator('.row').first().focus();
    const ms = await page.evaluate(() => {
      const t = performance.now();
      for (let i = 0; i < 10; i++) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
      document.body.offsetHeight;
      return (performance.now() - t) / 10;
    });
    console.log(`       ${ms.toFixed(0)} ms per change`);
    assert.ok(ms < 60);
  });
  await test('no script errors', async () => assert.deepEqual(problems.filter(p => !/Failed to load resource|ERR_INTERNET/.test(p)), []));
} finally {
  await browser?.close();
  server.kill();
  rmSync(root, { recursive: true, force: true });
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
