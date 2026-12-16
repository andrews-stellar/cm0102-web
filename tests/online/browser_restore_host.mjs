// Online play in the browser: a saved career hosted online (the owner's report of 15 December 2026: he hosted and saw no
// invite link). The host restores a save as a network game on the original's own screens (start screen, Network Play,
// Restore Network Game, the game's name, Next, Next, the save, Ok); the game opens in the lobby, the tab shows its link and a
// toast says where it is. A career opened with Restore Saved Game is a single-player game: nothing is hosted.
//
//   NODE_PATH=$(npm root -g) node tests/online/browser_restore_host.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]
//
// FIXTURES_DIR (default ~/fixtures) holds start.sav (tests/smoke/fixtures.py make). About three minutes.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '../../web/server.mjs';
import { createOnline as createRelay } from '../../web/online.mjs';
import { signPass } from '../../web/onlinepass.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');     // NODE_PATH, as the web checks
const args = process.argv.slice(2);
const [gameDir, buildDir] = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--shots'));
const shots = resolve(args.includes('--shots') ? args[args.indexOf('--shots') + 1] : 'online-restore-host');
const asyncify = args.includes('--asyncify');
if (!gameDir || !buildDir) { console.error('usage: browser_two_pages.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]'); process.exit(2); }
mkdirSync(shots, { recursive: true });
process.env.CM_WEB_SKIP_VERIFY = '1';                  // the clean files: their sizes are checked, not their hashes

const SECRET = 'browser-two-pages-test-secret';
const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails.push(what); };

// The site first (its port names the relay's allowed origin), then the relay.
let relayBase = '';
// <build-web>: the JSPI build; with --asyncify the folder next to it, build-web-asyncify, is the second engine.
const site = createApp({ gameDir: resolve(gameDir), buildDir: resolve(buildDir), asyncifyDir: asyncify ? `${resolve(buildDir)}-asyncify` : null,
  log: () => {}, onlineUrl: null });
await new Promise((r) => site.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${site.address().port}`;
const relay = createRelay({ secret: SECRET, origins: [BASE], trustProxy: false, log: (t) => console.log(t) });
await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
relayBase = `http://127.0.0.1:${relay.server.address().port}`;

const browser = await chromium.launch({ args: ['--enable-features=WebAssemblyJSPromiseIntegration'] });
async function openPage(name, path, level = 'legend') {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const lines = [];
  // The engine's log lines (Module.print) to this script.
  await ctx.addInitScript(() => {
    let m;
    Object.defineProperty(window, 'Module', { configurable: true, get: () => m, set: (v) => {
      for (const k of ['print', 'printErr']) { const f = v[k]; v[k] = (t) => { console.log(`[engine] ${t}`); f?.(t); }; }
      m = v;
    } });
  });
  // A Club Legend (the early-access rule of this slice), and the relay's address in files.json.
  await ctx.route('**/api/me', async (r) => {
    const res = await r.fetch();
    const me = await res.json();
    // The host: a Club Legend (hosting is theirs while it is early, then every member's). A friend: a free player, for
    // whom joining is free and hosting is not.
    await r.fulfill({ response: res, json: { ...me, user: { email: `${name}@example.com`, level, cloud: level !== 'free' },
      early: { ...(me.early ?? {}), legend: level === 'legend' } } });
  });
  await ctx.route('**/api/online/host-pass', (r) => r.fulfill({ json: { pass: signPass(SECRET, name), expireSeconds: 3600 } }));
  await ctx.route('**/files.json', async (r) => {
    const res = await r.fetch();
    const body = await res.json();
    await r.fulfill({ response: res, json: { ...body, online: relayBase } });
  });
  const page = await ctx.newPage();
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[engine] ')) { lines.push(t.slice(9)); if (/lobby|net:|invite|relay/.test(t)) console.log(`${name}: ${t.slice(9)}`); } });
  page.on('pageerror', (e) => console.log(`${name}: page error: ${e.stack ?? e.message}`));
  // --asyncify: the Asyncify engine in this Chromium too (web/README.md, "Other browsers": ?engine=asyncify).
  await page.goto(`${BASE}${path}${asyncify ? `${path.includes('?') ? '&' : '?'}engine=asyncify` : ''}`);
  const go = page.locator('#go');
  await go.waitFor({ timeout: 120000 }).then(() => go.click()).catch(() => {});
  // The first visit's tour (tour.js) sits over the game: skip it.
  page.getByText('Skip the tour').click({ timeout: 240000 }).catch(() => {});
  return { page, lines, name };
}
const until = async (f, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 250)); }
  check(false, `${what} (waited ${Math.round(ms / 1000)} s)`);
  return false;
};
// A click at the game's own position (the original's 800x600 screen, as tests/smoke/network_run.py gives them).
async function click(p, x, y) {
  const box = await p.page.locator('#canvas').boundingBox();
  const size = await p.page.evaluate(() => { const c = document.getElementById('canvas'); return { w: c.width, h: c.height }; });
  // The runtime scales the 800x600 screen to the mode's size (tests/smoke/smoke_run.py scaled_steps); the canvas's own
  // size is the mode's, and the page shows it at the box's size.
  await p.page.mouse.click(box.x + (x / 800) * box.width, box.y + (y / 600) * box.height);
}
const shot = (p, n) => p.page.screenshot({ path: `${shots}/${p.name}-${n}.png` });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The first start of a user folder: the intro, then Game Settings (smoke_run.py START): Background Changes Off, Ok.
async function firstStart(p) {
  await wait(5000);
  await click(p, 400, 300); await wait(6000);
  await click(p, 522, 272); await wait(800);
  await click(p, 662, 524); await wait(4000);
}
const running = (p) => p.lines.some((l) => /^recomp: /.test(l));

const sav = readFileSync(`${process.env.FIXTURES_DIR ?? `${process.env.HOME}/fixtures`}/start.sav`);
try {
  const host = await openPage('host', '/');
  await until(() => running(host), 240000, 'the host\'s engine runs');
  await firstStart(host);
  await host.page.evaluate((b64) => Module.FS.writeFile('/user/Mine.sav', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), sav.toString('base64'));
  const toasts = [];
  await host.page.exposeFunction('__toastSeen', (t) => toasts.push(t));
  await host.page.evaluate(() => new MutationObserver(() => { const t = document.getElementById('toasts')?.innerText; if (t) window.__toastSeen(t); })
    .observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }));
  // Start screen: Network Play; Network Play: Restore Network Game; the game's name; Next; Select File: Mine, Ok.
  await click(host, 277, 346); await wait(3500);
  await click(host, 277, 242); await wait(4000);
  await host.page.keyboard.type('Sunday', { delay: 150 }); await wait(1000);
  await click(host, 705, 572); await wait(1500);              // the first Next takes the name (as browser_two_pages.mjs)
  await click(host, 705, 572); await wait(6000);
  await shot(host, '1-select-file');
  await click(host, 402, 255); await wait(1500);
  await click(host, 705, 572);
  const open = await until(() => relay.counts().games === 1, 240000, 'the restored game is open in the lobby');
  await shot(host, '2-manager-status');
  check(open && host.lines.some((l) => /lobby: this game hosts "Sunday"/.test(l)), 'the engine hosts the restored career');
  await until(() => toasts.some((t) => /open online: the Online button has the invite link/.test(t)), 10000, 'a toast says the game is open and where its link is');
  const code = open ? JSON.parse(relay.dump())[0].code : '';
  if (!(await host.page.locator('#online[open]').count())) await host.page.click('#online-open');   // it opens by itself once a hosted game is online
  await host.page.click('#online-tab-play');
  await wait(500);
  const text = await host.page.locator('#settings-online-body').innerText();
  check(code && text.includes(`?join=${code}`) || (await host.page.inputValue('#online-link').catch(() => '')).includes(`?join=${code}`), `Settings, Online has the invite link of ${code}`);
  await shot(host, '3-online-tab');
} finally {
  await browser.close();
  relay.server.close();
}
console.log(fails.length ? `restore host: FAILED (${fails.join('; ')})` : `restore host: all ok (look at the shots in ${shots})`);
process.exit(fails.length ? 1 : 0);
