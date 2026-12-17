// My games' Host again (features.js online-my-games; web/onlineui.js hostAgain, reloadpause.js restoreNetworkGame), with
// the real engine: the host restores a career as a network game and goes on to its first human turn, where the online
// save names the career's file (online.js keepCareer). The host closes the tab and the relay's 5-minute hold runs out.
// A new page (no Resume box: the note is out of date) opens Online, My games: the career is there with its code, and
// Host again restores it on the original's screens (win/play.c) and hosts it again with the same code.
//
//   NODE_PATH=$(npm root -g) node tests/online/browser_host_again.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]
//
// FIXTURES_DIR (default ~/fixtures) holds start.sav (tests/fixtures/fixtures.py make). About fifteen minutes.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '../../web/server.mjs';
import { createOnline as createRelay } from '../../web/online.mjs';
import { signPass } from '../../web/onlinepass.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');     // NODE_PATH, as the web checks
const args = process.argv.slice(2);
const [gameDir, buildDir] = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--shots'));
const shots = resolve(args.includes('--shots') ? args[args.indexOf('--shots') + 1] : 'online-host-again');
const asyncify = args.includes('--asyncify');
if (!gameDir || !buildDir) { console.error('usage: browser_host_again.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]'); process.exit(2); }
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
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[engine] ')) { lines.push(t.slice(9)); if (/lobby|net:|invite|relay|play:/.test(t)) console.log(`${name}: ${t.slice(9)}`); } });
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
  while (Date.now() < end) { if (await Promise.resolve().then(f).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 250)); }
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
let host = null;
const gameOf = () => JSON.parse(relay.dump())[0] ?? null;
try {
  // ---- the host restores Mine.sav as a network game ----
  host = await openPage('host', '/');
  await until(() => running(host), 240000, 'the host\'s engine runs');
  await firstStart(host);
  await host.page.evaluate((b64) => Module.FS.writeFile('/user/Mine.sav', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), sav.toString('base64'));
  await click(host, 277, 346); await wait(3500);
  await click(host, 277, 242); await wait(4000);
  await host.page.keyboard.type('Sunday', { delay: 150 }); await wait(1000);
  await click(host, 705, 572); await wait(1500);
  await click(host, 705, 572); await wait(6000);
  await click(host, 402, 255); await wait(1500);
  await click(host, 705, 572);
  await until(() => relay.counts().games === 1, 240000, 'the restored game is open in the lobby');
  await host.page.locator('#online-close').click({ timeout: 10000 }).catch(() => {});   // the Online window opens by itself
  await wait(500);
  const code = gameOf()?.code ?? '';
  check(/^[2-9A-Z]{8}$/.test(code), `the game's code ${code}`);

  // ---- the first human turn: the online save names the career's file ----
  await click(host, 150, 188); await wait(3000);
  await click(host, 705, 572); await wait(4000);
  await click(host, 705, 572);
  await until(() => host.lines.some((l) => /the host's online save ended/.test(l)), 600000, 'the online save at the first human turn');
  await wait(3000);                                        // the page stores the user folder after the save
  const kept = await host.page.evaluate(() => (window.Module.cmOnline.myGames?.().hosted ?? []).map((g) => ({ name: g.name, career: g.career, code: g.code })));
  check(kept.some((g) => g.career === 'Mine' && g.code === code), `My games keeps the career's file name (${JSON.stringify(kept)})`);
  await shot(host, '1-first-turn');

  // ---- the host closes the tab; the hold runs out ----
  const ctx = host.page.context();
  await host.page.close({ runBeforeUnload: false });
  await wait(3000);
  const held = await (await fetch(`${relayBase}/v1/games/${code}/relay-state`)).json().catch(() => ({}));
  check(held.host === 'away', `the relay holds the game after the close (${JSON.stringify(held)})`);
  await wait(5 * 60000 + 20000);                            // RELOAD_HOLD_SECONDS and a prune
  const gone = await fetch(`${relayBase}/v1/games/${code}`);
  check(gone.status === 404, `after the hold the game is no longer open (${gone.status})`);

  // ---- a new page: My games, Host again ----
  const page = await ctx.newPage();
  const lines = [];
  page.on('console', (m) => { const t = m.text(); if (t.startsWith('[engine] ')) { lines.push(t.slice(9)); if (/lobby|net:|play:|online/.test(t)) console.log(`host2: ${t.slice(9)}`); } });
  page.on('pageerror', (e) => console.log(`host2: page error: ${e.stack ?? e.message}`));
  await page.goto(`${BASE}/`);
  await page.locator('#go').click({ timeout: 120000 }).catch(() => {});
  host = { page, lines, name: 'host2' };
  await until(() => running(host), 240000, 'the new page\'s engine runs');
  await until(() => lines.some((l) => /start screen|recomp: /.test(l)), 60000, 'the engine logs');
  await wait(8000);
  check(!(await page.isVisible('#online-resume')), 'no Resume box: the note is out of date');
  await page.click('#online-open');
  await page.click('#online-tab-mine');
  await wait(800);
  const row = await page.locator('#online-mine-body').innerText();
  check(row.includes('Sunday') && row.includes(code), `My games lists Sunday with ${code}`);
  await shot(host, '2-my-games');
  await page.click('#mine-again-0');
  await until(() => lines.some((l) => /play: .*the file is Mine \(online\)\.sav/.test(l)), 120000, 'Host again takes the newer save, the online one');
  await until(() => lines.some((l) => /the game's file name is Mine again; Exit Game asks to save/.test(l)), 300000, 'the career is restored, its own save name back');
  const back = await until(() => gameOf()?.host === true, 300000, 'the game is hosted again');
  check(back && gameOf()?.code === code, `the same code (${gameOf()?.code})`);
  await shot(host, '3-hosted-again');
} finally {
  try { writeFileSync(`${shots}/host.log`, host?.lines?.join('\n') ?? ''); } catch { /* no host */ }
  await browser.close();
  relay.server.close();
}
console.log(fails.length ? `host again: FAILED (${fails.join('; ')})` : `host again: all ok (look at the shots in ${shots})`);
process.exit(fails.length ? 1 : 0);
