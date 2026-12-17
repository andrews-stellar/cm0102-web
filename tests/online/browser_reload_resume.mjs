// A host's reload is a pause (features.js online-reload-pause; docs/specs/2026-12-16-online-reload-pause.md), with the
// real engine: the host restores a career as a network game and a friend joins from the invite. The host goes on to its
// first human turn, where the game writes the online save "Mine (online).sav" (win/net_session.c). The host's page then
// reloads: the friend's page says so, and the relay holds the game. The new page offers "Resume your online game";
// Resume restores the online save on the original's screens (win/play.c rt_web_play_network), the game is hosted again
// with the same code, and the friend's page joins again by itself (online.js takeRejoin, the invite walk).
//
//   NODE_PATH=$(npm root -g) node tests/online/browser_reload_resume.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]
//
// FIXTURES_DIR (default ~/fixtures) holds start.sav (tests/fixtures/fixtures.py make). About ten minutes.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createApp } from '../../web/server.mjs';
import { createOnline as createRelay } from '../../web/online.mjs';
import { signPass } from '../../web/onlinepass.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');     // NODE_PATH, as the web checks
const args = process.argv.slice(2);
const [gameDir, buildDir] = args.filter((a, i) => !a.startsWith('--') && !(args[i - 1] ?? '').startsWith('--shots'));
const shots = resolve(args.includes('--shots') ? args[args.indexOf('--shots') + 1] : 'online-reload-resume');
const asyncify = args.includes('--asyncify');
if (!gameDir || !buildDir) { console.error('usage: browser_reload_resume.mjs <game folder> <build-web> [--shots <folder>] [--asyncify]'); process.exit(2); }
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
const toastsOf = async (p) => {
  const seen = [];
  await p.page.exposeFunction('__toastSeen', (t) => seen.push(t));
  await p.page.evaluate(() => new MutationObserver(() => { const t = document.getElementById('toasts')?.innerText; if (t) window.__toastSeen(t); })
    .observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }));
  return seen;
};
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
  // The Online window opens by itself once the game is online (one-window invite): the host closes it, as a player does.
  await host.page.locator('#online-close').click({ timeout: 10000 }).catch(() => {});
  await wait(500);
  const code = gameOf()?.code ?? '';
  check(/^[2-9A-Z]{8}$/.test(code), `the game's code ${code}`);
  await shot(host, '1-manager-status');

  // ---- the host goes on to its first human turn: the online save (Finish waits for no friend yet) ----
  await click(host, 150, 188); await wait(3000);           // the host's manager on Manager Status (the resume confirm)
  await click(host, 705, 572); await wait(4000);           // Yes
  await shot(host, '2-status');
  await click(host, 705, 572);                             // Finish
  const savedOnline = await until(() => host.lines.some((l) => /the host's online save ended/.test(l)), 600000, 'the online save at the first human turn');
  check(savedOnline && host.lines.some((l) => /online save: saving .*Mine \(online\)\.sav/.test(l)), 'the online save is "Mine (online).sav", not Mine.sav');
  const files = await host.page.evaluate(() => Module.FS.readdir('/user'));
  check(files.includes('Mine (online).sav') && files.includes('Mine.sav'), `both saves are there: ${files.filter((f) => f.endsWith('.sav')).join(', ')}`);
  await shot(host, '3-first-turn');

  // ---- a friend joins from the invite (drops in to the game in play) ----
  let friend = await openPage('friend', `/?join=${code}`, 'free');
  await until(() => running(friend), 240000, 'the friend\'s engine runs');
  await friend.page.locator('#online-invite-close').click({ timeout: 5000 }).catch(() => {});
  await firstStart(friend);
  await until(() => gameOf()?.managers?.length === 1, 120000, 'the friend is connected through the relay');
  const friendToasts = await toastsOf(friend);
  // The invite's address: the page takes ?join= out of it as it starts (invitenote.js, an invite is used once), so every
  // address the friend's page went to is kept here.
  const friendUrls = [];
  friend.page.on('framenavigated', (f) => { if (f === friend.page.mainFrame()) friendUrls.push(f.url()); });

  // ---- the host's page reloads ----
  await host.page.reload();
  await until(() => friendToasts.some((t) => /host's page reloaded or closed/.test(t)), 30000, 'the friend\'s page says the host\'s page reloaded');
  const held = await (await fetch(`${relayBase}/v1/games/${code}/relay-state`)).json().catch(() => ({}));
  check(held.host === 'away', `the relay holds the game (${JSON.stringify(held)})`);
  host = { ...host, lines: [] };
  host.page.on('console', (m) => { const t = m.text(); if (t.startsWith('[engine] ')) host.lines.push(t.slice(9)); });
  await host.page.locator('#go').click({ timeout: 120000 }).catch(() => {});
  const offered = await until(() => host.page.isVisible('#online-resume'), 300000, 'the new page offers "Resume your online game"');
  await shot(host, '4-resume-box');
  if (offered) await host.page.click('#online-resume-go');
  await until(() => host.lines.some((l) => /play: .*the file is Mine \(online\)\.sav/.test(l)), 120000, 'the resume takes the newer save, the online one');
  await until(() => host.lines.some((l) => /the game's file name is Mine again; Exit Game asks to save/.test(l)), 300000, 'the restored game names the career\'s own save again, and Exit Game asks to save (C180)');
  const back = await until(() => gameOf()?.host === true, 300000, 'the game is hosted again');
  check(back && gameOf()?.code === code, `the same code (${gameOf()?.code})`);
  await shot(host, '5-resumed');

  // ---- the friend's page joins again by itself ----
  await until(() => friendToasts.some((t) => /The host is back: joining the game again/.test(t)), 120000, 'the friend\'s page says it joins again');
  await until(() => friendUrls.some((u) => /[?&]join=/.test(u)), 60000, 'the friend\'s page loads the invite');
  await until(() => gameOf()?.managers?.length === 1, 400000, 'the friend is connected again');
  await shot(friend, '6-rejoined');
} finally {
  try { writeFileSync(`${shots}/host.log`, host?.lines?.join('\n') ?? ''); } catch { /* no host */ }
  await browser.close();
  relay.server.close();
}
console.log(fails.length ? `reload resume: FAILED (${fails.join('; ')})` : `reload resume: all ok (look at the shots in ${shots})`);
process.exit(fails.length ? 1 : 0);
