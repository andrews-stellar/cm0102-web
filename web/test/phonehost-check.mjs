// Hosting from a phone in a browser (phonehost.js, features.js online-phone-host; docs/research/2026-12-14-browser-
// online-play.md, section 10), with an emulated iPhone 15 and Pixel 7 (Playwright's descriptors in Chromium: the user
// agent, the touch screen and the size of each; no real phone).
//
// 1. Early access: on an iPhone, a Club Legend sees Host a game marked Experimental with the badge; a member while it is
//    early sees the phone's locked line and no hosting; signed out, the locked line with Sign in; with the key open, Host
//    a game marked Experimental and no badge; a PC is as before (no Experimental).
// 2. Host away and back, on each phone: the phone hosts through the real relay (online.mjs, here), a friend on a PC joins
//    and bytes go both ways. The phone leaves the page for a minute (the page hidden, its WebSocket closed, and no new one
//    gets through while it is away: what iOS does to a tab in the background), while the friend waits. The friend sees
//    "The host has paused the game", then "The host is back" when the phone returns, and the bytes go both ways again,
//    with nothing lost. The phone's Online tab says to keep the page open; the iPhone, with no wake lock here, says to set
//    Auto-Lock to Never; the Android phone holds a wake lock and asks for it again when it is back.
//
// The engine here is the stand-in (fake-emscripten.js): the test plays the engine's calls of Module.cmOnline (lobbyHost,
// relayHost, linkSend, linkRecv, joinStart), as tests/online/browser_two_pages.mjs plays them with a real engine build.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/phonehost-check.mjs [screenshot folder]
// PHONE_AWAY_MS: how long the phone is away (60000 by default).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';
import { createOnline as createRelay } from '../online.mjs';
import { signPass } from '../onlinepass.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
const AWAY_MS = Number(process.env.PHONE_AWAY_MS) || 60000;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const shot = async (p, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, `phonehost-${name}.png`) }); } };

const SECRET = 'phonehost-check-secret';
const origins = [];
const relay = createRelay({ secret: SECRET, origins, trustProxy: false, log: () => {} });
await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
const relayBase = `http://127.0.0.1:${relay.server.address().port}`;
const site = await startDemoSite({ online: relayBase });
origins.push(site.BASE);

const LATER = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
const EARLY = { 'online-play': LATER, 'online-plain-pc': LATER, 'online-phone-host': LATER };
const offer = { price: '$5 a month', free: false, coffee: true, url: 'https://example.com/coffee' };
const who = (level, early, legend = false) => ({ auth: true, user: { email: `${level}@example.com`, level, cloud: level !== 'free' }, offer, maxSaves: 30,
  early: { legend, features: early, opened: {} } });
const ME = {
  legend: who('legend', EARLY, true),
  squadPhoneEarly: who('squad', { 'online-phone-host': LATER }),
  out: { auth: true, user: null, offer, early: { legend: false, features: EARLY, opened: {} } },
  squadOpen: who('squad', {}),
  free: who('free', {}),
};

const browser = await chromium.launch();
// A page as a player: me (/api/me), on a device (Playwright's descriptor, or a laptop). wakeLock: 'none' (no API, as
// Safari in a Home Screen page), 'fake' (one that records its requests), or the browser's.
// route(ctx): routes of the test, before the page loads (Playwright's WebSocket routes need that).
async function open(device, me, { wakeLock = 'none', name = 'page', route = async () => {} } = {}) {
  const ctx = await browser.newContext(device ? { ...devices[device] } : { viewport: { width: 1200, height: 820 } });
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/api/online/host-pass', (r) => r.fulfill({ json: { pass: signPass(SECRET, name), expireSeconds: 3600 } }));
  await ctx.addInitScript((mode) => {
    // The page's visibility, which the test sets (a phone that switches apps).
    window.__hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
    localStorage.setItem('cm0102-tour-seen', '1');
    localStorage.setItem('cm0102-news-seen', '9999-12-31');
    if (mode === 'none') Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => undefined });
    if (mode === 'fake') {
      window.__locks = { requests: 0, held: false };
      const lock = { request: async () => {
        window.__locks.requests++;
        window.__locks.held = true;
        const fns = [];
        return { addEventListener: (n, f) => fns.push(f), release() { window.__locks.held = false; for (const f of fns) f(); } };
      } };
      Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => lock });
    }
  }, wakeLock);
  await route(ctx);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${site.BASE}/`);
  await p.waitForSelector('#settings-open');
  // What's new may list the feature over the start: closed, then the start (the stand-in engine).
  const end = Date.now() + 40000;
  while (!(await p.evaluate(() => Boolean(window.Module?.cmOnline)))) {
    if (Date.now() > end) throw new Error(`${name}: the page did not start: ${errors.join('; ')} ${(await p.evaluate(() => document.body.innerText)).slice(0, 300)}`);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    if (await p.locator('#go').isVisible()) await p.locator('#go').click().catch(() => {});
    await p.waitForTimeout(500);
  }
  await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
  return { ctx, p, errors };
}
async function onlineText(p) {
  await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
  if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // the Online panel (it was Settings, Online)
  await p.waitForSelector('#online[open]');
  await p.click('#online-tab-play');
  await p.waitForTimeout(300);
  return {
    text: await p.locator('#settings-online-body').innerText(),
    badge: await p.locator('#settings-online-body .early-badge:not(.online-experimental)').count() > 0,
    experimental: await p.locator('#settings-online-body .online-experimental').count() > 0,
  };
}
const until = async (f, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 250)); }
  check(`${what} (waited ${Math.round(ms / 1000)} s)`, false);
  return false;
};
const GAME = (id) => JSON.stringify({ gameId: `save-web-${id}`, name: 'Sunday League', hostName: 'Matt', version: 'r100', database: '3.9.68',
  season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0 });

// The phone hosts and a friend on a PC joins; then the phone is away for AWAY_MS.
async function awayAndBack(device, wakeLock) {
  const tag = device.replace(/ /g, '-');
  // The phone's relay connections: none gets through while the phone is away.
  let away = false;
  const route = (ctx) => ctx.routeWebSocket((u) => { const x = new URL(u); return x.pathname.endsWith('/relay') && x.searchParams.get('role') === 'host'; },
    (ws) => { if (away) ws.close({ code: 4100 }); else ws.connectToServer(); });
  const host = await open(device, ME.legend, { wakeLock, name: tag, route });
  const friend = await open(null, ME.free, { name: `${tag}-friend` });
  try {
    // The engine's calls on the host: its lobby entry, then the relay.
    await host.p.evaluate((g) => window.Module.cmOnline.lobbyHost(g), GAME(tag === 'iPhone-15' ? '0001' : '0002'));
    if (!(await until(() => host.p.evaluate(() => window.Module.cmOnline.lobbyState().state === 2), 15000, `${device}: the game is open online`))) {
      console.log(await host.p.evaluate(() => JSON.stringify(window.Module.cmOnline.lobbyState())), host.errors);
      return;
    }
    const code = await host.p.evaluate(() => { const o = window.Module.cmOnline, s = o.lobbyState(); o.relayHost(s.code, s.token); return s.code; });
    await host.p.waitForTimeout(500);
    const join = await friend.p.evaluate((c) => window.Module.cmOnline.joinStart(c, 'r100', 'Sam', ''), code);
    let js = null;
    await until(async () => { js = await friend.p.evaluate((id) => { const s = window.Module.cmOnline.joinState(id); return s.state >= 0 ? s : null; }, join); return js; }, 15000, `${device}: the friend joins`);
    check(`${device}: the friend joins the phone's game`, js?.state === 0);
    let hostLink = null;
    await until(async () => (hostLink = await host.p.evaluate(() => window.Module.cmOnline.relayTake()?.link ?? null)), 10000, `${device}: the host gets the friend`);
    const send = (pg, link, arr) => pg.evaluate(([l, a]) => window.Module.cmOnline.linkSend(l, new Uint8Array(a)), [link, arr]);
    const got = (pg, link) => pg.evaluate((l) => { const b = window.Module.cmOnline.linkRecv(l, 1 << 20, false); return b ? [...b] : b; }, link);
    const gather = async (pg, link, n) => { let all = []; await until(async () => { all = all.concat((await got(pg, link)) ?? []); return all.length >= n; }, 10000, `${device}: ${n} bytes`); return all; };
    await send(host.p, hostLink, [1, 2]);
    check(`${device}: the host's bytes reach the friend`, JSON.stringify(await gather(friend.p, js.link, 2)) === '[1,2]');

    // The phone's Online tab while it hosts.
    const tab = await onlineText(host.p);
    check(`${device}: the note "Keep this page open; switching apps pauses the game for your friends"`, /Keep this page open; switching apps pauses the game for your friends/.test(tab.text), tab.text.slice(0, 300));
    check(`${device}: Host a game, marked Experimental`, tab.experimental);
    if (wakeLock === 'none') check(`${device}: no wake lock: "Set Auto-Lock to Never while you host" with the iPhone's path`, /Set Auto-Lock to Never while you host \(iPhone: Settings, Display & Brightness/.test(tab.text));
    else check(`${device}: the screen is kept on (a wake lock), so no Auto-Lock line`, await host.p.evaluate(() => window.__locks.held) && !/Auto-Lock|Screen timeout/.test(tab.text));
    await shot(host.p, `${tag}-hosting`);
    await host.p.keyboard.press('Escape');

    // The phone switches apps: hidden, its WebSocket closed, no new one while it is away.
    away = true;
    await host.p.evaluate(() => { window.__hidden = true; document.dispatchEvent(new Event('visibilitychange')); window.Module.cmOnline._breakHost(); });
    if (wakeLock === 'fake') await host.p.evaluate(() => { window.__locks.held = false; });   // the browser lets the lock go
    const paused = await until(async () => await friend.p.getByText('The host has paused the game').count() > 0, 10000, `${device}: the friend sees "paused"`);
    if (paused) check(`${device}: the friend sees "The host has paused the game"`, true);
    await shot(friend.p, `${tag}-friend-paused`);
    await send(friend.p, js.link, [5, 6]);                            // a click while the host is away: held by the relay
    await friend.p.waitForTimeout(AWAY_MS);
    check(`${device}: the friend still waits after ${Math.round(AWAY_MS / 1000)} s away`, await friend.p.evaluate(() => window.Module.cmOnline.hostAway()));
    away = false;
    await host.p.evaluate(() => { window.__hidden = false; document.dispatchEvent(new Event('visibilitychange')); });
    const back = await until(async () => await friend.p.getByText('The host is back.').count() > 0, 15000, `${device}: the friend sees "back"`);
    if (back) check(`${device}: the friend sees "The host is back."`, true);
    await shot(friend.p, `${tag}-friend-back`);
    check(`${device}: play goes on: the friend's click while away reaches the host`, JSON.stringify(await gather(host.p, hostLink, 2)) === '[5,6]');
    await send(host.p, hostLink, [7]);
    check(`${device}: play goes on: the host's next screen reaches the friend`, JSON.stringify(await gather(friend.p, js.link, 1)) === '[7]');
    if (wakeLock === 'fake') check(`${device}: the wake lock is asked for again when the page is back`, await host.p.evaluate(() => window.__locks.requests >= 2 && window.__locks.held));
    check(`${device}: no page errors`, !host.errors.length && !friend.errors.length, [...host.errors, ...friend.errors].join('; '));
  } finally {
    await host.ctx.close();
    await friend.ctx.close();
  }
}

try {
  // ---- 1. early access, on an iPhone ----
  const host = /Host a game/i, locked = /Club Legends have it now/, how = /Network Play, then Start Network Game/;
  for (const [what, me, want] of [
    ['an iPhone, a Club Legend: Host a game, Experimental, with the badge', ME.legend, (r) => how.test(r.text) && r.experimental && r.badge],
    ['an iPhone below Club Legend: the phone\'s locked line, no hosting', ME.squadPhoneEarly, (r) => locked.test(r.text) && /Hosting from a phone is an experiment/.test(r.text) && !how.test(r.text) && /Join a friend's game/i.test(r.text)],
    ['an iPhone, signed out: the locked line with Sign in', ME.out, (r) => locked.test(r.text) && /Sign in/.test(r.text) && !how.test(r.text)],
    ['an iPhone, the key open: Host a game, Experimental, no badge', ME.squadOpen, (r) => how.test(r.text) && r.experimental && !r.badge],
  ]) {
    const pg = await open('iPhone 15', me);
    const r = await onlineText(pg.p);
    check(what, want(r) && (me === ME.out || host.test(r.text)), r.text.slice(0, 200));
    if (what.includes('below')) {
      // Its action does nothing: the engine's Start Network Game is refused on this phone.
      check('an iPhone below Club Legend: the engine may not host', await pg.p.evaluate(() => !window.Module.cmOnline.canHost()));
      await shot(pg.p, 'iphone-locked');
    }
    if (what.includes('Club Legend:')) await shot(pg.p, 'iphone-legend');
    await pg.ctx.close();
  }
  const pc = await open(null, ME.squadPhoneEarly);
  const pr = await onlineText(pc.p);
  check('a PC: hosting as before, no Experimental', how.test(pr.text) && !pr.experimental && await pc.p.evaluate(() => window.Module.cmOnline.canHost()), pr.text.slice(0, 160));
  await pc.ctx.close();

  // ---- 2. host away and back: an iPhone (no wake lock) and an Android phone (a wake lock), side by side ----
  await Promise.all([awayAndBack('iPhone 15', 'none'), awayAndBack('Pixel 7', 'fake')]);
} finally {
  await browser.close();
  await site.close();
  relay.close();
}
console.log(ok ? 'phonehost check: all ok' : 'phonehost check: FAILED');
process.exit(ok ? 0 : 1);
