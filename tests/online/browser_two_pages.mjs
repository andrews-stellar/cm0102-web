// Online play in the browser, slice 2 (docs/specs/2026-12-14-browser-online-play-spec.md): two pages play one network
// game through a local relay. A host page starts a network game on the original's own screens; a joiner page opens the
// host's invite (?join=<code>), the game walks to the game list and joins (win/invite.c), and the joiner's screen is the
// host's Enter Name, drawn from the host's packets. The joiner then types two names and presses Next: the host gets the
// clicks and sends Select Nationality, which the joiner draws.
//
//   NODE_PATH=$(npm root -g) node tests/online/browser_two_pages.mjs <game folder> <build-web> [--shots <folder>]
//
// <game folder>: the clean game files (cm0102.exe, Data, ...). <build-web>: a browser build of the engine (JSPI, or
// Asyncify with --asyncify) of this branch. Needs Playwright with Chromium. It takes about three minutes: each page loads
// the game files from the local site, and the host makes a network game (Select League(s) loads the data).
//
// The site runs here with no accounts: the pages play a Club Legend (/api/me), as online play is theirs until its page
// comes (slice 3), and the host pass comes from the test (/api/online/host-pass, signed with the relay's secret).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '../../web/server.mjs';
import { createOnline as createRelay } from '../../web/online.mjs';
import { signPass } from '../../web/onlinepass.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');     // NODE_PATH, as the web checks
const args = process.argv.slice(2);
const [gameDir, buildDir] = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--shots'));
const shots = resolve(args.includes('--shots') ? args[args.indexOf('--shots') + 1] : 'online-two-pages');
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

try {
  // ---- the host ----
  const host = await openPage('host', '/');
  await until(() => running(host), 240000, 'the host\'s engine runs');
  check(await host.page.evaluate(() => Boolean(window.Module?.Asyncify)) === asyncify, `the host runs the ${asyncify ? 'Asyncify' : 'JSPI'} engine`);
  await firstStart(host);
  await shot(host, '0-start');
  // The original's screens (tests/smoke/network_run.py, START and host_steps): Network Play, Start Network Game,
  // the game's name, Next, Next, Select League(s): Next.
  await click(host, 277, 346); await wait(3500);
  await shot(host, '1-network-play');
  await click(host, 277, 177); await wait(6000);
  await host.page.keyboard.type('Sunday'); await wait(1000);
  await click(host, 705, 572); await wait(1500);
  await click(host, 705, 572); await wait(4000);
  await shot(host, '2-leagues');
  await click(host, 705, 572);
  const open = await until(() => relay.counts().games === 1, 240000, 'the host\'s game is open in the lobby');
  await shot(host, '3-host-name');
  const code = open ? JSON.parse(relay.dump())[0].code : '';
  check(/^[2-9A-Z]{8}$/.test(code), `the game's code ${code}`);

  // ---- the joiner, from the invite ----
  const joiner = await openPage('joiner', `/?join=${code}`, 'free');
  await until(() => running(joiner), 240000, 'the joiner\'s engine runs');
  await joiner.page.locator('#online-invite-close').click({ timeout: 5000 }).catch(() => {});   // the invite card
  await firstStart(joiner);
  await shot(joiner, '0-start');
  await until(() => joiner.lines.some((l) => /invite/.test(l)), 60000, 'the joiner\'s game takes the invite');
  await until(() => JSON.parse(relay.dump())[0]?.managers?.length === 1, 90000, 'the joiner is connected through the relay');
  await wait(6000);
  await shot(joiner, '1-enter-name');
  await shot(host, '4-host-after-join');
  // The joiner's screen is the host's Enter Name: drawn from the host's packets.
  // The joiner types its names and presses Next: the host gets the clicks and sends Select Nationality.
  await click(joiner, 560, 246); await wait(500);
  await joiner.page.keyboard.type('Join'); await wait(1500);
  await click(joiner, 560, 310); await wait(500);
  await joiner.page.keyboard.type('Two'); await wait(1500);
  await click(joiner, 560, 246); await wait(2500);
  await shot(joiner, '2-typed');
  const before = await joiner.page.locator('#canvas').screenshot();
  await click(joiner, 705, 572); await wait(5000);
  await shot(joiner, '3-after-next');
  // The host got the clicks and sent its next screen (Select Nationality): the joiner's picture is another one.
  check(!before.equals(await joiner.page.locator('#canvas').screenshot()), 'the joiner\'s Next reached the host, which sent its next screen');
  // A free player may join but not host: the game's Start Network Game is refused (host/net_web.c), and the page says why.
  const free = await openPage('free', '/', 'free');
  await until(() => running(free), 240000, 'the free player\'s engine runs');
  await firstStart(free);
  await click(free, 277, 346); await wait(3500);
  await click(free, 277, 177); await wait(6000);
  await free.page.keyboard.type('Mine'); await wait(1000);
  await click(free, 705, 572); await wait(1500);
  await click(free, 705, 572);
  const told = await until(async () => await free.page.getByText('Hosting is for members · joining is free').count() > 0, 10000,
    'the page says why: "Hosting is for members · joining is free"');
  await wait(4000);
  await click(free, 705, 572);                         // Select League(s): Next makes the network game, which is refused
  // The original still broadcasts that it hosts (its listen socket failed), so its lobby entry is tried, and the host pass
  // refuses it: the check below finds no second game in the lobby.
  if (await until(() => free.lines.some((l) => /Hosting an online game is for members/.test(l)), 60000, 'the game\'s box says hosting is for members'))
    check(true, 'a free player\'s Start Network Game is refused: the game\'s box says hosting is for members');
  // C151: the refusal has its own code (WSAEACCES 10013), apart from 10050 (online play off), so a member on a site with
  // online play off is never told that hosting is for members.
  check(free.lines.some((l) => /^recomp: net: this player may not host \(10013\)/.test(l)), 'the refusal has its own code, 10013');
  await wait(2000);
  await shot(free, '1-host-refused');
  if (told) check(true, 'the page says why: "Hosting is for members · joining is free"');
  check(relay.counts().games === 1, 'the free player\'s game is not in the lobby');
  await free.page.close();

  // C145: the host closes its tab. The page ends its entry and its relay connection (online.stop at pagehide), so the
  // game leaves the lobby at once and the friend's game ends, instead of 10 minutes of "the host has paused the game".
  await host.page.close({ runBeforeUnload: true });
  await until(() => relay.counts().games === 0, 15000, 'the host closed its tab: the game left the lobby');
  writeFileSync(`${shots}/host.log`, host.lines.join('\n'));
  writeFileSync(`${shots}/joiner.log`, joiner.lines.join('\n'));
} finally {
  await browser.close();
  relay.close();
  site.close();
}
console.log(fails.length ? `two pages: ${fails.length} failed (shots in ${shots})` : `two pages: all ok (look at the shots in ${shots})`);
process.exit(fails.length ? 1 : 0);
