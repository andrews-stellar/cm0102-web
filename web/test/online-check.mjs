// Online play's page in a browser (onlineui.js; docs/specs/2026-12-14-browser-online-play-spec.md, slice 3): Settings,
// Online. Early access (features.js online-play and online-plain-pc, Club Legends first) and the members' gate that
// stays after it (review C131): a Club Legend hosts with the badge; a member, a free player and a signed-out player see
// the locked line while it is early; after the early days a member hosts with no badge and a free player sees "Hosting
// is for members · joining is free". Joining is everyone's. A friend's invite (?join=<code>) shows the card with
// CM01/02.app Link's download and what Windows says. Where the server names no lobby, the tab is not there.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/online-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };

const LATER = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
const EARLY = { 'online-play': LATER, 'online-plain-pc': LATER };
const offer = { price: '$5 a month', free: false, coffee: true, url: 'https://example.com/coffee' };
const who = (level, early, legend = false) => ({ auth: true, user: { email: `${level}@example.com`, level, cloud: level !== 'free' }, offer, maxSaves: 30,
  early: { legend, features: early, opened: {} } });
const ME = {
  legend: who('legend', EARLY, true),
  squadEarly: who('squad', EARLY),
  freeEarly: who('free', EARLY),
  out: { auth: true, user: null, offer, early: { legend: false, features: EARLY, opened: {} } },
  squadOpen: who('squad', {}),
  freeOpen: who('free', {}),
};

const site = await startDemoSite({ online: 'https://online.example.com' });
const bare = await startDemoSite();
const browser = await chromium.launch();
// download: the site has a Link installer (/download/link-windows answers 200), or not (404: the page hides the link), or
// 'down' (502, GitHub refuses the site: the page links to GitHub's newest release instead, review C158).
async function onlineTab(base, me, { path = '/', shotName = null, download = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/download/link-windows', (r) => r.fulfill(download === 'down' ? { status: 502, contentType: 'text/plain', body: 'The download is not available now.\n' }
    : download ? { status: 200, contentType: 'application/vnd.microsoft.portable-executable', body: '' }
      : { status: 404, contentType: 'text/plain', body: 'No CM01/02.app Link download yet.\n' }));
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${base}${path}`);
  await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
  await p.reload();
  await p.waitForSelector('#settings-open');
  await p.waitForTimeout(800);
  await p.evaluate(() => document.getElementById('whatsnew')?.close?.());   // What's new may list the feature: closed here
  const invite = await p.isVisible('#online-invite') ? await p.locator('#online-invite').innerText() : '';
  const hrefOf = async (sel) => (await p.locator(sel).count() ? p.locator(sel).getAttribute('href') : null);
  const inviteHref = await hrefOf('#online-invite-download');
  await p.click('#settings-open');
  await p.waitForSelector('#account[open]');
  const tab = await p.isVisible('#settings-tab-online');
  let text = '', badge = false, plain = false, tabHref = null;
  if (tab) {
    await p.click('#settings-tab-online');
    await p.waitForTimeout(300);
    text = await p.locator('#settings-online-body').innerText();
    badge = await p.locator('#settings-online-body .early-badge').count() > 0;
    plain = await p.locator('#online-plain').count() > 0;
    tabHref = await hrefOf('#online-link-download');
    if (SHOTS && shotName) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: join(SHOTS, `online-${shotName}.png`) }); }
  }
  await ctx.close();
  return { tab, text, badge, plain, invite, inviteHref, tabHref, errors };
}

try {
  const host = /Host a game/i, join = /Join a friend's game/i, locked = /Club Legends have it now/, members = /Hosting is for members · joining is free/;
  const legend = await onlineTab(site.BASE, ME.legend, { shotName: 'legend' });
  check('a Club Legend: the Online tab', legend.tab);
  check('a Club Legend: Host a game, with the Early access badge', host.test(legend.text) && legend.badge, legend.text.slice(0, 120));
  check('a Club Legend: how to start (Network Play, Start Network Game)', /Network Play, then Start Network Game/.test(legend.text));
  check('a Club Legend: how to host a saved career (Restore Network Game, not Restore Saved Game)', /Restore Network Game for a saved one/.test(legend.text) && /Restore Saved Game is not hosted/.test(legend.text));
  check('a Club Legend: the option for friends on the PC game, marked untested', legend.plain && /Untested with real 3\.9\.68/.test(legend.text));
  check('a Club Legend: Join a friend\'s game', join.test(legend.text));
  for (const [name, me] of [['a member while early', ME.squadEarly], ['a free player while early', ME.freeEarly], ['signed out while early', ME.out]]) {
    const r = await onlineTab(site.BASE, me, { shotName: name.replace(/ /g, '-') });
    check(`${name}: the locked line, no hosting, no PC option`, locked.test(r.text) && !host.test(r.text) && !r.plain, r.text.slice(0, 120));
    check(`${name}: joining is there`, join.test(r.text));
  }
  const signedOut = await onlineTab(site.BASE, ME.out);
  check('signed out: the locked line has Sign in', /Sign in/.test(signedOut.text));
  const squadOpen = await onlineTab(site.BASE, ME.squadOpen, { shotName: 'member-open' });
  check('after the early days, a member hosts, with no badge', host.test(squadOpen.text) && !squadOpen.badge && squadOpen.plain);
  const freeOpen = await onlineTab(site.BASE, ME.freeOpen, { shotName: 'free-open' });
  check('after the early days, a free player: "Hosting is for members · joining is free" for good', members.test(freeOpen.text) && !host.test(freeOpen.text) && !locked.test(freeOpen.text), freeOpen.text.slice(0, 120));
  check('after the early days, a free player joins', join.test(freeOpen.text));
  const invited = await onlineTab(site.BASE, ME.freeOpen, { path: '/?join=K7M2Q9RT' });
  check('a friend\'s invite: the card with CM01/02.app Link and what Windows says', /K7M2Q9RT/.test(invited.invite) && /Download CM01\/02\.app Link/.test(invited.invite)
    && /More info, then Run anyway/.test(invited.invite) && /Untested with real 3\.9\.68/.test(invited.invite), invited.invite.slice(0, 160));
  // C152: Join in Settings while a game runs asks first (the page loads again: what is not saved is lost); No keeps it.
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.freeOpen) }));
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await p.reload();
    // Signed in, What's new waits for Got it before the start (the account keeps what it saw).
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    await p.waitForTimeout(800);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    await p.click('#settings-open');
    await p.click('#settings-tab-online');
    await p.fill('#online-code', 'K7M2Q9RT');
    let asked = '';
    p.once('dialog', (d) => { asked = d.message(); d.dismiss(); });
    const before = p.url();
    await p.click('#online-join');
    await p.waitForTimeout(1500);
    check('a running game: Join asks first (what is not saved is lost)', /not saved|last save/i.test(asked), asked);
    check('a running game: No keeps the page and its game', p.url() === before && await p.evaluate(() => Boolean(window.__fake)));
    await ctx.close();
  }
  check('a friend\'s invite: the download is the site\'s own /download/link-windows', invited.inviteHref === '/download/link-windows', String(invited.inviteHref));
  check('Settings, Online: "Download CM01/02.app Link for Windows" next to the PC option, from /download/link-windows',
    legend.tabHref === '/download/link-windows' && /Download CM01\/02\.app Link for Windows/.test(legend.text), String(legend.tabHref));
  const noRelease = await onlineTab(site.BASE, ME.legend, { download: false });
  const noReleaseInvite = await onlineTab(site.BASE, ME.freeOpen, { path: '/?join=K7M2Q9RT', download: false });
  check('no Link release yet: no download link in the tab or the invite card', !noRelease.tabHref && !/Download CM01\/02\.app Link/.test(noRelease.text)
    && !noReleaseInvite.inviteHref && /K7M2Q9RT/.test(noReleaseInvite.invite) && noRelease.plain);
  const downTab = await onlineTab(site.BASE, ME.legend, { download: 'down' });
  const downInvite = await onlineTab(site.BASE, ME.freeOpen, { path: '/?join=K7M2Q9RT', download: 'down' });
  const GH = 'https://github.com/mikepenzin/cm0102-web/releases/latest';
  check('C158: the site cannot reach GitHub: the tab and the invite card link to GitHub\'s newest release, never no link',
    downTab.tabHref === GH && downInvite.inviteHref === GH, `${downTab.tabHref} ${downInvite.inviteHref}`);
  // The owner's report of 15 December 2026: he hosted, and the page showed no link and no reason. Each outcome of hosting
  // is in the tab and a toast: the host pass that did not come (a deploy), a refusal, Online play off, and the open game.
  const hosting = async (name, { pass, lobby, offline = false, relay = false, joinAway = false }) => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.legend) }));
    await ctx.route('**/api/online/host-pass', pass);
    await ctx.route('https://online.example.com/**', lobby ?? ((r) => r.abort()));
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(site.BASE);
    await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await p.reload();
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.Module?.cmOnline, null, { timeout: 30000 });
    const toasts = [];
    await p.exposeFunction('__toastSeen', (t) => toasts.push(t));
    await p.evaluate(() => new MutationObserver(() => { const t = document.getElementById('toasts')?.innerText; if (t) window.__toastSeen(t); })
      .observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }));
    // A friend joins a game whose host is away (one phone, two apps): the relay refuses the socket, relay-state says
    // away, and the page says it in the player's language. The engine polls joinState (relay_web.c); here the check does.
    if (joinAway) {
      await p.evaluate(async () => {
        const o = window.Module.cmOnline, id = o.joinStart('K7M2Q9RT', 'r', 'Kim', '');
        for (let i = 0; i < 200 && o.joinState(id).state < 0; i++) await new Promise((r) => setTimeout(r, 50));
      });
      await p.waitForTimeout(1500);
    }
    if (!joinAway) await p.evaluate((off) => {
      const o = window.Module.cmOnline;
      if (off) o.hostOffline(true);
      else o.lobbyHost(JSON.stringify({ gameId: 'be-x', name: 'Sunday', hostName: 'PC-1', version: 'r', database: '3.9.68', season: 2025,
        day: '2025-07-21', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0 }));
    }, offline);
    await p.waitForTimeout(2500);
    // The engine opens the host's relay connection (relay_web.c); here its address does not answer, as for a host whose
    // browser cannot reach the relay: after three failed tries the tab and a toast say friends cannot reach the game.
    if (relay) { await p.evaluate(() => { const o = window.Module.cmOnline, st = o.lobbyState(); o.relayHost(st.code, st.token); }); await p.waitForTimeout(10000); }   // the toast of the open game first (6 s)
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    await p.click('#settings-open');
    await p.click('#settings-tab-online');
    await p.waitForTimeout(300);
    const text = await p.locator('#settings-online-body').innerText();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-hosting-${name}.png`) }); }
    await ctx.close();
    return { text, toast: toasts.join(' | '), errors };
  };
  const json = (status, body, headers = {}) => (r) => r.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
  const down = await hosting('pass-down', { pass: (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<html>restarting</html>' }) });
  check('hosting, the host pass did not come (a deploy): the tab says so and that it tries again', /not available right now.*tries again/s.test(down.text), down.text.slice(0, 200));
  check('hosting, the host pass did not come: a toast says it too', /not available right now/.test(down.toast), down.toast);
  const out = await hosting('sign-in', { pass: json(401, { error: 'sign in to host a network game' }) });
  check('hosting, signed out on the server: "Sign in to host a game online."', /Sign in to host a game online/.test(out.text) && /Sign in to host/.test(out.toast), `${out.text.slice(0, 120)} / ${out.toast}`);
  const off = await hosting('online-off', { offline: true, pass: json(200, { pass: 'p' }) });
  check('hosting with Online play off: the tab and a toast say where to turn it on', /Online play is off/.test(off.text) && /Bosman Edition Options, Network tab/.test(off.toast), `${off.text.slice(0, 120)} / ${off.toast}`);
  const open = await hosting('open', { pass: json(200, { pass: 'p', expireSeconds: 3600 }),
    lobby: json(201, { code: 'K7M2Q9RT', hostToken: 'x'.repeat(43), heartbeatSeconds: 30 }, { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' }) });
  check('hosting, the game is open: the link in the tab, and a toast that says where it is', /\?join=K7M2Q9RT/.test(open.text) || /K7M2Q9RT/.test(open.text), open.text.slice(0, 160));
  check('hosting, the game is open: the toast', /open online: Settings, Online has the invite link/.test(open.toast), open.toast);
  const cut = await hosting('relay-down', { relay: true, pass: json(200, { pass: 'p', expireSeconds: 3600 }),
    lobby: json(201, { code: 'K7M2Q9RT', hostToken: 'x'.repeat(43), heartbeatSeconds: 30 }, { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' }) });
  check('hosting, the relay connection keeps failing: the tab and a toast say friends cannot reach the game', /cannot reach your game/.test(cut.text) && /cannot reach your game/.test(cut.toast), `${cut.text.slice(0, 200)} / ${cut.toast}`);
  const away = await hosting('join-host-away', { joinAway: true, pass: json(200, { pass: 'p' }), lobby: (r) => {
    const u = r.request().url(), h = { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' };
    if (u.endsWith('/join')) return json(200, { ticket: '1.2.m.3', expireSeconds: 60 }, h)(r);
    if (u.endsWith('/relay-state')) return json(200, { host: 'away', seats: 15 }, h)(r);
    return r.abort();
  } });
  check('joining while the host is away: a toast says the host\'s game is paused, and why on one phone', /host's game is paused/.test(away.toast) && /one phone/.test(away.toast), away.toast);
  check('hosting: no page errors', [down, out, off, open, away].every((r) => !r.errors.length), [down, out, off, open].flatMap((r) => r.errors).join('; '));
  const none = await onlineTab(bare.BASE, ME.legend);
  check('a site with no lobby: no Online tab, no card', !none.tab && !none.invite);
  check('no page errors', [legend, squadOpen, freeOpen, invited, none].every((r) => !r.errors.length), [legend, freeOpen, invited].flatMap((r) => r.errors).join('; '));
} finally {
  await browser.close();
  await site.close();
  await bare.close();
}
console.log(ok ? 'online check: all ok' : 'online check: FAILED');
process.exit(ok ? 0 : 1);
