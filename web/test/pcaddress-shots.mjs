// Screenshots for the how-to of joining from the PC game by address (features.js online-pc-address), at
// deviceScaleFactor 2, with made-up names. The stand-in site (demo-site.mjs) and a stand-in lobby: no game files, no
// relay. Not a check: run by hand, for docs/screens/2026-12-17-pc-address/.
//   NODE_PATH=$(npm root -g) node web/test/pcaddress-shots.mjs [folder]
// The game's own Join Network Game screen is not here: the stand-in engine has no game screens (it needs the game
// files and the engine build).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = resolve(process.argv[2] ?? 'docs/screens/2026-12-17-pc-address');
mkdirSync(OUT, { recursive: true });
const CODE = 'K7M2Q9RT', ADDRESS = '203.0.113.7';
const LATER = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
const offer = { price: '$5 a month', free: false, coffee: true, url: 'https://example.com/coffee' };
const legend = { auth: true, user: { email: 'sam.example@example.com', level: 'legend', cloud: true }, offer, maxSaves: 30,
  early: { legend: true, features: { 'online-pc-address': LATER }, opened: {} } };
const friend = { auth: true, user: null, offer, early: { legend: false, features: {}, opened: {} } };
const api = { 'x-bosman-api': '1', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-Bosman-Api' };
const lobby = async (r) => {
  const q = r.request(), u = new URL(q.url());
  const body = (status, b) => r.fulfill({ status, contentType: 'application/json', headers: api, body: JSON.stringify(b) });
  if (q.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...api, 'access-control-allow-headers': 'Content-Type, Authorization', 'access-control-allow-methods': 'GET, POST, DELETE' } });
  if (u.pathname === '/v1/pc') return body(200, { address: ADDRESS, arm: 'https://pc.online.example.com', armSeconds: 120 });
  if (u.pathname === '/v1/games' && q.method() === 'POST') return body(201, { code: CODE, hostToken: 'x'.repeat(43), heartbeatSeconds: 30 });
  if (u.pathname === `/v1/games/${CODE}`) return body(200, { game: { code: CODE, name: 'Sunday League', password: true, pcAddress: true } });
  if (u.pathname === `/v1/games/${CODE}/pc`) {
    return JSON.parse(q.postData() || '{}').password === 'derby' ? body(200, { address: ADDRESS, armSeconds: 120 }) : body(403, { error: 'wrong_password' });
  }
  if (/\/heartbeat$|\/listing$/.test(u.pathname)) return body(200, { ok: true });
  return r.abort();
};

const site = await startDemoSite({ online: 'https://online.example.com' });
const browser = await chromium.launch();
async function page(me, path) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 }, deviceScaleFactor: 2 });
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/api/online/host-pass', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ pass: 'p', listPass: 'l', pcPass: 'c', expireSeconds: 3600 }) }));
  await ctx.route('https://online.example.com/**', lobby);
  await ctx.route('https://pc.online.example.com/**', lobby);
  await ctx.route('**/download/link-windows', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));
  const p = await ctx.newPage();
  await p.goto(`${site.BASE}${path}`);
  await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31');
    localStorage.setItem('cm0102-online-plain-pc', '1'); });
  await p.reload();
  return { ctx, p };
}
const shot = (p, name) => p.screenshot({ path: resolve(OUT, name) }).then(() => console.log(resolve(OUT, name)));
try {
  // 1. The host: a hosted game, Online, Host and join, "Friends on the PC game may join" ticked, the PC line.
  {
    const { ctx, p } = await page(legend, '/');
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.Module?.cmOnline, null, { timeout: 30000 });
    await p.evaluate(() => window.Module.cmOnline.lobbyHost(JSON.stringify({ gameId: 'shots-1', name: 'Sunday League', hostName: 'PC-1', version: 'r',
      database: '3.9.68', season: 2025, day: '2025-07-21', humanClubs: ['Rovers'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0 })));
    await p.waitForTimeout(2500);
    await p.evaluate(() => { document.getElementById('whatsnew')?.close?.(); document.getElementById('toasts')?.replaceChildren(); });
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');
    await p.click('#online-tab-play');
    await p.waitForSelector('#online-pc-line');
    await p.locator('#online-pc-line').scrollIntoViewIfNeeded();
    await shot(p, '1-host-online-window-pc-line.png');
    await ctx.close();
  }
  // 2 to 4. The friend, on the PC, opens the invite link.
  {
    const { ctx, p } = await page(friend, `/?join=${CODE}`);
    await p.waitForSelector('#online-invite-pc-go', { timeout: 10000 });
    await shot(p, '2-friend-invite-card-join-from-pc-game.png');
    await p.click('#online-invite-pc-go');
    await p.fill('#online-invite-pc-password', 'derby');
    await shot(p, '3-friend-game-password.png');
    await p.click('#online-invite-pc-go');
    await p.waitForFunction((a) => (document.getElementById('online-invite-pc')?.innerText ?? '').includes(a), ADDRESS);
    await shot(p, '4-friend-address-to-type.png');
    await ctx.close();
  }
} finally {
  await browser.close();
  await site.close();
}
