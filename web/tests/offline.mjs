// Offline tests. Builds nothing: run `node build.mjs` first. Makes its own throwaway server and database and
// really stops the server to go offline, so never touches real data. Usage: node tests/offline.mjs
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const web = new URL('..', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'checklist-offline-'));
cpSync(join(web, 'dist'), root, { recursive: true });
for (const f of ['api.php', 'merge.php']) cpSync(join(web, '../server', f), join(root, f));
const hash = execFileSync('php', ['-r', "echo password_hash('password', PASSWORD_DEFAULT);"]).toString();
writeFileSync(join(root, 'config.php'), `<?php return ['dsn' => 'sqlite:${root}/db.sqlite', 'db_user' => '', 'db_pass' => '', 'password_hash' => '${hash}', 'token_secret' => 't'];`);
const PORT = 8000 + Math.floor(Math.random() * 1000), base = `http://127.0.0.1:${PORT}/`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server = null;
const up = async () => { server = spawn('php', ['-S', `127.0.0.1:${PORT}`, '-t', root], { stdio: 'ignore' }); await sleep(600); };
const down = async () => { server.kill(); await sleep(300); };

let failed = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) failed++; };
const call = async (action, body, token) => (await fetch(base + 'api.php?action=' + action, {
  method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), headers: token ? { Authorization: 'Bearer ' + token } : {},
})).json();
const serverList = async () => {
  const { token } = await call('login', { password: PASSWORD });
  return (await call('get', null, token)).doc?.find(l => l.name === 'Trip' && !l.dead);
};
let PASSWORD = 'password';
const texts = async () => (await serverList())?.items.map(i => i.t) || [];

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium-browser', args: ['--no-sandbox'] });
const errors = [];
const phone = { viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true };
const context = await browser.newContext(phone);
const open = async (ctx = context) => { const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); await p.goto(base); return p; };
const signIn = async (p, pw = PASSWORD) => { await p.fill('input[type=password]', pw); await p.click('button[type=submit]'); await p.waitForSelector('.shell'); };
const synced = p => p.waitForFunction(() => localStorage.getItem('cl.dirty') === 'false', null, { timeout: 12000 }).then(() => true, () => false);
const add = async (p, text) => { await p.click('.fab:has-text("Add task")'); await p.keyboard.type(text); };
const trip = async p => { await p.locator('.list-card', { hasText: 'Trip' }).click(); await p.waitForSelector('.task textarea', { timeout: 10000 }); };
const values = p => p.locator('.task textarea').evaluateAll(els => els.map(e => e.value));

try {
  await up();
  let p = await open(); await signIn(p);
  await p.click('.fab:has-text("New list")'); await p.fill('.title-input', 'Trip');
  await add(p, 'tent'); await add(p, 'stove');
  ok(await synced(p), 'online: changes are sent');
  await p.evaluate(() => navigator.serviceWorker.ready);

  await down();
  await add(p, 'lamp');
  await p.locator('.task .check >> nth=0').tap();
  await p.locator('#net:not([hidden])').waitFor({ timeout: 8000 });
  ok((await p.textContent('#net')).includes('changes saved'), 'offline: says the changes are saved on the device');
  await p.close();
  p = await open();
  await trip(p);
  ok((await values(p)).includes('lamp'), 'offline: the page opens again, with the changes');
  await add(p, 'rope');
  await up();
  ok(await synced(p), 'back online: sent without touching anything');
  let list = await serverList();
  ok(['stove', 'lamp', 'rope'].every(t => list.items.some(i => i.t === t)) && list.items.find(i => i.t === 'tent').c, 'the server has every offline change');

  // An offline edit keeps the time it was made: a newer edit by someone else wins.
  await down();
  await p.locator('.task textarea').nth(0).fill('old offline wording');
  const id = await p.evaluate(() => JSON.parse(JSON.parse(localStorage.getItem('cl.lists')))[0].items.find(i => i.t === 'old offline wording').i);
  await sleep(50);
  await p.close();
  await up();
  {
    const { token } = await call('login', { password: PASSWORD });
    const list = await serverList();
    Object.assign(list.items.find(i => i.i === id), { t: 'newer wording', tu: Date.now() });
    await call('sync', { doc: [list] }, token);
  }
  p = await open();
  await trip(p);
  ok(await synced(p), 'stale offline edit is sent');
  ok((await texts()).includes('newer wording') && !(await texts()).includes('old offline wording'), 'the newer edit wins over the older offline one');

  // Two tabs, offline, then both closed.
  const q = await open();
  await q.waitForSelector('.shell');
  await trip(q);
  await down();
  await add(p, 'from tab one'); await sleep(200);
  await add(q, 'from tab two'); await sleep(200);
  await p.close(); await q.close();
  await up();
  p = await open(); await p.waitForSelector('.shell');
  ok(await synced(p), 'two tabs: sent');
  ok((await texts()).includes('from tab one') && (await texts()).includes('from tab two'), 'two tabs: neither overwrote the other');

  // Password changed elsewhere while this device had unsent changes.
  await trip(p);
  await down();
  await add(p, 'typed before signing in again');
  await p.close();
  await up();
  {
    const { token } = await call('login', { password: PASSWORD });
    await call('changepw', { current: PASSWORD, new: 'newpass1' }, token);
    PASSWORD = 'newpass1';
  }
  p = await open();
  await p.waitForSelector('input[type=password]', { timeout: 10000 });
  await signIn(p);
  ok(await synced(p) && (await texts()).includes('typed before signing in again'), 'an expired sign-in keeps unsent changes');

  // Signing out with unsent changes asks first.
  await down();
  await trip(p);
  await add(p, 'unsent');
  await p.goto(base + '#/settings');
  p.once('dialog', d => d.dismiss());
  await p.click('text=Sign out');
  ok(await p.locator('.shell').count() === 1 && await p.evaluate(() => !!localStorage.getItem('cl.token')), 'signing out offline with unsent changes asks first');
  await up();
  ok(await synced(p) && (await texts()).includes('unsent'), 'and they are sent afterwards');
  // Upgrading: the previous version kept unsent edits only in cl.lists, next to the last copy the server confirmed.
  await down();
  await p.evaluate(() => {
    const lists = JSON.parse(JSON.parse(localStorage.getItem('cl.lists')));
    lists.find(l => l.name === 'Trip').items.push({ i: 'from-old-version', t: 'left over from the old version', c: false });
    localStorage.setItem('cl.lists', JSON.stringify(JSON.stringify(lists)));
    localStorage.removeItem('cl.dirty');
  });
  await p.close();
  await up();
  p = await open(); await p.waitForSelector('.shell');
  await p.waitForTimeout(2500);
  ok((await texts()).includes('left over from the old version'), 'edits left unsent by the previous version are sent after updating');
  ok(!errors.length, 'no page errors ' + errors.join('; '));
} finally {
  await browser.close();
  server?.kill();
  rmSync(root, { recursive: true, force: true });
}
console.log(failed ? `${failed} FAILED` : 'ALL PASSED');
process.exit(failed ? 1 : 0);
