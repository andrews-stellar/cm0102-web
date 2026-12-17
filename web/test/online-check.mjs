// Online play's page in a browser (onlineui.js; docs/specs/2026-12-14-browser-online-play-spec.md, slice 3): Settings,
// Online. Early access (features.js online-play and online-plain-pc, Club Legends first) and the members' gate that
// stays after it (review C131): a Club Legend hosts with the badge; a member, a free player and a signed-out player see
// the locked line while it is early; after the early days a member hosts with no badge and a free player sees "Hosting
// is for members · joining is free". Joining is everyone's. A friend's invite (?join=<code>) shows the card with
// CM01/02.app Link's download and what Windows says. Where the server names no lobby, the tab is not there. Joining from
// the PC game by address (online-pc-address): the host's line in each early-access state, the friend's card.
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
  // The Online panel (the bar's Online button; it was Settings, Online), its Host and join tab.
  const tab = await p.isVisible('#online-open');
  let text = '', badge = false, plain = false, tabHref = null;
  if (tab) {
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // it opens by itself once a hosted game is online
    await p.waitForSelector('#online[open]');
    await p.click('#online-tab-play');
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
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // it opens by itself once a hosted game is online
    await p.click('#online-tab-play');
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
  // An invite is used once (invitenote.js; the owner, 17 December 2026: an old ?join= came back on every load of an app
  // window, "Unable To Join"). The address loses join and via at once; a reload before the engine takes the invite
  // keeps it (the tab's note); once the engine took it, a reload starts normally.
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.freeOpen) }));
    await ctx.addInitScript(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    const p = await ctx.newPage();
    const card = async () => { await p.waitForSelector('#settings-open'); await p.waitForTimeout(800); return p.isVisible('#online-invite'); };
    await p.goto(`${site.BASE}/?x=1&join=K7M2Q9RT&via=open#here`);
    const first = await card();
    const u = new URL(p.url());
    check('an invite link: the card shows', first);
    check('an invite link: the address loses join and via, keeps the rest and the hash',
      !u.searchParams.has('join') && !u.searchParams.has('via') && u.searchParams.get('x') === '1' && u.hash === '#here', p.url());
    await p.reload();
    check('a reload before the engine took the invite keeps it (the card again)', await card());
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 3000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fake && window.Module?.cmOnline, null, { timeout: 30000 });
    const link = await p.evaluate(() => window.Module.cmOnline.takeLink());
    check('the engine takes the invite of the note', link === 'cm0102://join/K7M2Q9RT/', link);
    // The owner's decision (17 December 2026): a reload while that game is live offers the way back, never jumps.
    const started = async () => {
      await p.getByRole('button', { name: 'Got it' }).click({ timeout: 3000 }).catch(() => {});
      await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
      await p.waitForFunction(() => window.__fake && window.Module?.cmOnline, null, { timeout: 30000 });
    };
    await p.reload();
    await card();
    const backText = await p.isVisible('#online-invite') ? await p.locator('#online-invite').innerText() : '';
    check('a reload during the joined game: the choice, Back to the online game or Not now', /Back to the online game \(K7M2Q9RT\)/.test(backText)
      && /Not now: my own games/.test(backText) && !/You are joining/.test(backText), backText.slice(0, 160));
    await started();
    check('the choice does not walk to the game by itself', await p.evaluate(() => window.Module.cmOnline.takeLink()) === '');
    await p.click('#online-back-not');
    check('Not now closes the choice', !(await p.isVisible('#online-invite')));
    await p.reload();
    const again = await card();
    check('after Not now, a reload offers nothing: no card, nothing to take', !again && !/join=/.test(p.url()), p.url());
    await started();
    check('after Not now, the engine has no invite', await p.evaluate(() => window.Module.cmOnline.takeLink()) === '');
    // Back: joins as the code does (asked first while a game runs), and the invite is walked to again.
    await p.evaluate(() => sessionStorage.setItem('cm0102-invite', JSON.stringify({ code: 'K7M2Q9RT', open: false, taken: Date.now() })));
    await p.reload();
    await card();
    await started();
    p.once('dialog', (d) => d.accept());
    await Promise.all([p.waitForNavigation({ timeout: 30000 }).catch(() => {}), p.click('#online-back-go')]);
    const joined = await card() ? await p.locator('#online-invite').innerText() : '';
    check('Back to the online game: the page loads the invite again (the joining card)', /You are joining a friend's online game \(K7M2Q9RT\)/.test(joined)
      && !/join=/.test(p.url()), `${joined.slice(0, 80)} ${p.url()}`);
    // C191: the page's own restarts mid-game (the hop, Open in a new tab) carry ?back=<code>: the new page offers the way back.
    await p.goto(`${site.BASE}/?back=K7M2Q9RT&x=2`);
    const offered = await card() ? await p.locator('#online-invite').innerText() : '';
    check('a restart that carries the way back (?back=): the choice, and the address loses it',
      /Back to the online game \(K7M2Q9RT\)/.test(offered) && !/back=/.test(p.url()) && /x=2/.test(p.url()), `${offered.slice(0, 60)} ${p.url()}`);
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
  const hosting = async (name, { pass, lobby, offline = false, relay = false, joinAway = false, list = false, clubs = ['Arsenal'] }) => {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.legend) }));
    await ctx.route('**/api/online/host-pass', pass);
    await ctx.route('https://online.example.com/**', lobby ?? ((r) => r.abort()));
    const p = await ctx.newPage();
    const listBodies = [];
    p.on('request', (q) => { if (q.url().endsWith('/listing')) listBodies.push(`${q.method()} ${q.postData() ?? ''}`); });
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
    if (!joinAway) await p.evaluate(([off, humanClubs]) => {
      const o = window.Module.cmOnline;
      if (off) o.hostOffline(true);
      else o.lobbyHost(JSON.stringify({ gameId: 'be-x', name: 'Sunday', hostName: 'PC-1', version: 'r', database: '3.9.68', season: 2025,
        day: '2025-07-21', humanClubs, awayClubs: [], freeSeats: 16 - humanClubs.length, managersOnline: 1, pingMs: 0 }));
    }, [offline, clubs]);
    await p.waitForTimeout(2500);
    // The engine opens the host's relay connection (relay_web.c); here its address does not answer, as for a host whose
    // browser cannot reach the relay: after three failed tries the tab and a toast say friends cannot reach the game.
    if (relay) { await p.evaluate(() => { const o = window.Module.cmOnline, st = o.lobbyState(); o.relayHost(st.code, st.token); }); await p.waitForTimeout(10000); }   // the toast of the open game first (6 s)
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // it opens by itself once a hosted game is online
    await p.click('#online-tab-play');
    await p.waitForTimeout(300);
    let listed = '';
    if (list) {
      // Open games (the owner, 16 December 2026): listed by default, 2 players, no nickname; the line says so. A nickname
      // and another limit go with the next listing; unticked, it is unlisted.
      listed = `${await p.locator('#online-list-state').innerText()} | ${await p.locator('#online-list').isChecked()} |`;
      if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-hosting-${name}-default.png`) }); }
      if (list === 'unlist-fails') {
        // The lobby does not take the unlist (its DELETE fails): never "Not listed" before it does (the owner's report).
        await p.click('#online-list');
        await p.waitForTimeout(300);
        listed += ` ${await p.locator('#online-list-state').innerText()} |`;
        await p.waitForTimeout(15000);                  // the tries after 1, 3 and 9 s
        listed += ` ${await p.locator('#online-list-state').innerText()} | retry ${await p.isVisible('#online-list-retry')}`;
        if (SHOTS) await p.screenshot({ path: resolve(SHOTS, `online-hosting-${name}-stuck.png`) });
      }
      if (list === 'change') {
        await p.fill('#online-nick', 'Kenny');
        await p.locator('#online-nick').blur();
        await p.selectOption('#online-max', '4');
        await p.waitForTimeout(800);
        await p.click('#online-list');
        await p.waitForTimeout(1500);
        listed += ` ${await p.locator('#online-list-state').innerText()}`;
      }
    }
    const text = await p.locator('#settings-online-body').innerText();
    if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-hosting-${name}.png`) }); }
    await ctx.close();
    return { text, toast: toasts.join(' | '), errors, listed, listBodies };
  };
  const json = (status, body, headers = {}) => (r) => r.fulfill({ status, contentType: 'application/json', headers, body: JSON.stringify(body) });
  const down = await hosting('pass-down', { pass: (r) => r.fulfill({ status: 502, contentType: 'text/html', body: '<html>restarting</html>' }) });
  check('hosting, the host pass did not come (a deploy): the tab says so and that it tries again', /not available right now.*tries again/s.test(down.text), down.text.slice(0, 200));
  check('hosting, the host pass did not come: a toast says it too', /not available right now/.test(down.toast), down.toast);
  const out = await hosting('sign-in', { pass: json(401, { error: 'sign in to host a network game' }) });
  check('hosting, signed out on the server: "Sign in to host a game online."', /Sign in to host a game online/.test(out.text) && /Sign in to host/.test(out.toast), `${out.text.slice(0, 120)} / ${out.toast}`);
  const off = await hosting('online-off', { offline: true, pass: json(200, { pass: 'p' }) });
  check('hosting with Online play off: the tab and a toast say where to turn it on', /Online play is off/.test(off.text) && /Bosman Edition Options, Network tab/.test(off.toast), `${off.text.slice(0, 120)} / ${off.toast}`);
  const lobbyOk = json(201, { code: 'K7M2Q9RT', hostToken: 'x'.repeat(43), heartbeatSeconds: 30 }, { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' });
  const listing = await hosting('open-games-listed', { list: 'change', pass: json(200, { pass: 'p', listPass: 'l', expireSeconds: 3600 }), lobby: lobbyOk });
  check('Open games, a host: listed by default, 2 players, no nickname, and a plain line says so',
    /^Listed in Open games: up to 2 players from there, you included\. Friends with your link or code can always join/.test(listing.listed) && /\| true \|/.test(listing.listed)
    && /^POST \{"max":2,"listPass":"l"\}$/.test(listing.listBodies[0] ?? ''), `${listing.listed} / ${listing.listBodies.join(',')}`);
  check('Open games, a host: a nickname and a limit of 4 go to the lobby; unticked, the game is unlisted and the line says so',
    listing.listBodies.some((b) => /"nick":"Kenny"/.test(b) && /"max":4/.test(b)) && listing.listBodies.at(-1)?.startsWith('DELETE')
    && /Not listed now, but this game's code was in Open games: anyone who saw it can still join/.test(listing.listed), `${listing.listed} / ${listing.listBodies.join(',')}`);
  check('Open games, a host: how to remove a player (Kick on the Network tab)', /Network tab, Kick/.test(listing.text));
  const unlistFails = await hosting('open-games-unlist-fails', { list: 'unlist-fails', pass: json(200, { pass: 'p', listPass: 'l', expireSeconds: 3600 }),
    lobby: (r) => (r.request().method() === 'DELETE' ? r.fulfill({ status: 503, contentType: 'application/json', headers: { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' }, body: '{"error":"unavailable"}' }) : lobbyOk(r)) });
  check('Open games, unticked while the lobby does not take it: removing, then still listed with Try again, never not listed',
    /Removing your game from Open games/.test(unlistFails.listed) && /Still listed in Open games/.test(unlistFails.listed) && /retry true/.test(unlistFails.listed)
    && !/Not listed/.test(unlistFails.listed) && unlistFails.listBodies.filter((b) => b.startsWith('DELETE')).length === 4, `${unlistFails.listed} / ${unlistFails.listBodies.length}`);
  const career = await hosting('open-games-career', { list: true, clubs: ['Arsenal', 'Leeds'], pass: json(200, { pass: 'p', listPass: 'l', expireSeconds: 3600 }), lobby: lobbyOk });
  check('Open games, a career with other human managers: not listed by default, and the line says why',
    /keeps places for its human managers/.test(career.listed) && /\| false \|/.test(career.listed) && !career.listBodies.length, `${career.listed} / ${career.listBodies.join(',')}`);
  const open = await hosting('open', { pass: json(200, { pass: 'p', expireSeconds: 3600 }),
    lobby: json(201, { code: 'K7M2Q9RT', hostToken: 'x'.repeat(43), heartbeatSeconds: 30 }, { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' }) });
  check('hosting, the game is open: the link in the tab, and a toast that says where it is', /\?join=K7M2Q9RT/.test(open.text) || /K7M2Q9RT/.test(open.text), open.text.slice(0, 160));
  check('hosting, the game is open: the toast', /open online: the Online button has the invite link/.test(open.toast), open.toast);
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
  // A host's reload is a pause (features.js online-reload-pause, Club Legends first; reloadpause.js). While the game is
  // open online, Host and join says what a reload does (a Club Legend, with the badge) or shows the feature's locked
  // line (below Club Legend, with the old "closing it ends the game"). A page that hosted and went less than 5 minutes
  // ago (its note in the browser) offers "Resume your online game", only to a player who has the feature.
  const RELOAD = { 'online-reload-pause': LATER };
  async function reloadCase(me, { note = null, hostGame = false } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    await ctx.route('**/api/online/host-pass', json(200, { pass: 'p', expireSeconds: 3600 }));
    await ctx.route('https://online.example.com/**', lobbyOk);
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(site.BASE);
    await p.evaluate((n) => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31');
      if (n) localStorage.setItem('cm0102-online-resume', JSON.stringify({ ...n, left: Date.now() })); }, note);
    await p.reload();
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.Module?.cmOnline, null, { timeout: 30000 });
    const toasts = [];
    await p.exposeFunction('__toastSeen', (t) => toasts.push(t));
    await p.evaluate(() => new MutationObserver(() => { const t = document.getElementById('toasts')?.innerText; if (t) window.__toastSeen(t); })
      .observe(document.getElementById('toasts'), { childList: true, subtree: true, characterData: true }));
    await p.waitForTimeout(2500);
    const resume = await p.isVisible('#online-resume');
    const resumeText = resume ? await p.locator('#online-resume').innerText() : '';
    const resumeBadge = resume && await p.locator('#online-resume .early-badge').count() > 0;
    if (SHOTS && resume) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-resume-${me.user?.level ?? 'out'}.png`) }); }
    if (resume) { await p.click('#online-resume-go'); await p.waitForTimeout(800); }
    let text = '', lineBadge = false;
    if (hostGame) {
      await p.evaluate(() => window.Module.cmOnline.lobbyHost(JSON.stringify({ gameId: 'be-x', name: 'Sunday', hostName: 'PC-1', version: 'r', database: '3.9.68',
        season: 2025, day: '2025-07-21', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0 })));
      await p.waitForTimeout(2500);
      await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
      if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // it opens by itself once a hosted game is online
      await p.click('#online-tab-play');
      await p.waitForTimeout(300);
      text = await p.locator('#settings-online-body').innerText();
      lineBadge = await p.locator('#online-reload-line .early-badge').count() > 0;
      if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-reload-${me.user?.level ?? 'out'}.png`) }); }
    }
    await ctx.close();
    return { resume, resumeText, resumeBadge, text, lineBadge, toast: toasts.join(' | '), errors };
  }
  const rLegend = await reloadCase(who('legend', { ...EARLY, ...RELOAD }, true), { hostGame: true });
  check('reload pause, a Club Legend hosting: the line says a reload waits 5 minutes, with the Early access badge',
    /If this page reloads or closes, the game waits 5 minutes for you/.test(rLegend.text) && /saves itself every 5 minutes, beside your own save/.test(rLegend.text)
    && rLegend.lineBadge && !/closing it ends the game for them/.test(rLegend.text), rLegend.text.slice(0, 300));
  const rSquad = await reloadCase(who('squad', RELOAD), { hostGame: true });
  check('reload pause, a member hosting before the day: the locked line, and closing still ends the game',
    locked.test(rSquad.text) && /A reload of this page pauses the game/.test(rSquad.text) && /closing it ends the game for them/.test(rSquad.text)
    && !/If this page reloads or closes/.test(rSquad.text), rSquad.text.slice(0, 300));
  const rOpen = await reloadCase(who('squad', {}), { hostGame: true });
  check('reload pause, open to everyone: a member hosting has the line, no badge', /If this page reloads or closes/.test(rOpen.text) && !rOpen.lineBadge, rOpen.text.slice(0, 200));
  const note = { career: 'Sunday', game: 'Sunday', database: '3.9.68', code: 'K7M2Q9RT' };
  const rResume = await reloadCase(who('legend', { ...EARLY, ...RELOAD }, true), { note });
  check('reload pause, the page after a reload: "Resume your online game" with the badge, naming both saves',
    rResume.resume && /Resume your online game/.test(rResume.resumeText) && rResume.resumeBadge && /Sunday \(online\)\.sav/.test(rResume.resumeText) && /Sunday\.sav/.test(rResume.resumeText), rResume.resumeText);
  check('reload pause, Resume with an engine that cannot restore: a toast says how to do it by hand', /Network Play, Restore Network Game/.test(rResume.toast), rResume.toast);
  const rNoResume = await reloadCase(who('squad', RELOAD), { note });
  check('reload pause, a member before the day: no Resume box', !rNoResume.resume);
  check('reload pause: no page errors', [rLegend, rSquad, rOpen, rResume, rNoResume].every((r) => !r.errors.length), [rLegend, rSquad, rOpen, rResume, rNoResume].flatMap((r) => r.errors).join('; '));
  // Open games (features.js online-open-games, Club Legends first; the owner, 16 December 2026: players could not find
  // others to play with). The bar's Online button opens the panel; its Open games tab lists the games hosts listed (the
  // lobby's GET /v1/open-games, played here), each a button that joins as a code does. A host lists on Host and join.
  const LISTED = [{ code: 'K7M2Q9RT', nick: 'Kenny', clubs: ['Arsenal', 'Leeds'], database: '3.9.68', season: 2001, day: '2001-08-18',
    players: 1, max: 2, plainPc: true, password: false, version: '' }];
  const lobbyHeaders = { 'x-bosman-api': '1', 'access-control-expose-headers': 'X-Bosman-Api', 'access-control-allow-origin': '*' };
  async function openGames(me, { shotName = null, click = false, viewport = { width: 1200, height: 820 } } = {}) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    let asked = 0;
    await ctx.route('https://online.example.com/**', (r) => {
      if (!r.request().url().endsWith('/v1/open-games')) return r.abort();
      asked++;
      // The page shows only its own version's games: the stand-in site's release is the version.
      return r.fulfill({ status: 200, contentType: 'application/json', headers: lobbyHeaders, body: JSON.stringify({ games: LISTED.map((g) => ({ ...g, version: release })), listSeconds: 70 }) });
    });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(site.BASE);
    await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await p.reload();
    await p.waitForSelector('#online-open', { state: 'visible' });
    await p.waitForTimeout(800);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    const shot = async (n) => { if (SHOTS && shotName) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-${shotName}-${n}.png`) }); } };
    await shot('bar');
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');   // it opens by itself once a hosted game is online
    await p.waitForSelector('#online[open]');
    await p.click('#online-tab-games');
    await p.waitForTimeout(600);
    const games = await p.locator('#online-games-body').innerText();
    const rows = await p.locator('#online-games-list .online-game').count();
    const badge = await p.locator('#online-games-body .early-badge').count() > 0;
    await shot('open-games');
    await p.click('#online-tab-play');
    await p.waitForTimeout(300);
    const play = await p.locator('#settings-online-body').innerText();
    const listBox = await p.locator('#online-list').count() > 0;
    await shot('host-and-join');
    let joined = '';
    if (click && rows) {
      await p.click('#online-tab-games');
      await p.waitForTimeout(300);
      await p.click('#online-games-list .online-game');
      await p.waitForURL(/join=/, { timeout: 20000 }).catch(() => {});
      joined = p.url();
    }
    const askedBefore = asked;
    await ctx.close();
    return { games, rows, badge, play, listBox, joined, asked: askedBefore, errors };
  }
  const info = await (await fetch(`${site.BASE}/files.json`)).json(), release = info.play || info.release || '';   // online.js onlineVersion
  const EARLY_GAMES = { ...EARLY, 'online-open-games': LATER };
  const gLegend = await openGames(who('legend', EARLY_GAMES, true), { shotName: 'legend' });
  check('Open games, a Club Legend: the finder with the Early access badge, and the listed game', gLegend.rows === 1 && gLegend.badge
    && /Kenny/.test(gLegend.games) && /Arsenal, Leeds/.test(gLegend.games) && /3\.9\.68, season 2001\/02/.test(gLegend.games)
    && /1 of 2 players/.test(gLegend.games) && /PC players can join/.test(gLegend.games), gLegend.games.slice(0, 240));
  check('Open games, a Club Legend: Host and join has "List my game in Open games", on (the next game is listed)', gLegend.listBox && /List my game in Open games/.test(gLegend.play) && /Listed in Open games once your game is online/.test(gLegend.play));
  check('Open games, a Club Legend: Host and join keeps hosting and joining by code', host.test(gLegend.play) && join.test(gLegend.play));
  for (const [name, me] of [['a member while early', who('squad', EARLY_GAMES)], ['signed out while early', { ...ME.out, early: { legend: false, features: EARLY_GAMES, opened: {} } }]]) {
    const r = await openGames(me, { shotName: name.replace(/ /g, '-') });
    check(`Open games, ${name}: the locked line, no list, no request to the lobby, no List my game`, locked.test(r.games) && !r.rows && !r.asked && !r.listBox, r.games.slice(0, 160));
    check(`Open games, ${name}: Host and join still has Join a friend's game`, join.test(r.play));
    if (name.startsWith('signed out')) check('Open games, signed out: the locked line has Sign in', /Sign in/.test(r.games));
  }
  const gOpen = await openGames(ME.freeOpen, { shotName: 'free-open', click: true });
  check('Open games, open to everyone: a free player sees the finder, no badge', gOpen.rows === 1 && !gOpen.badge, gOpen.games.slice(0, 160));
  check('Open games: a tap on a game joins it as a code does (?join=<code>)', /[?&]join=K7M2Q9RT/.test(gOpen.joined) && /[?&]via=open/.test(gOpen.joined), gOpen.joined);
  check('Open games: no page errors', [gLegend, gOpen].every((r) => !r.errors.length), [gLegend, gOpen].flatMap((r) => r.errors).join('; '));
  if (SHOTS) await openGames(who('legend', EARLY_GAMES, true), { shotName: 'phone', viewport: { width: 390, height: 844 } });
  // My games (features.js online-my-games, Club Legends first; docs/specs/2026-12-16-online-my-games.md): the careers
  // this browser hosted and the games it joined, from the browser's storage; whether a joined game's host is online is
  // the lobby's relay-state (played here: K7M2Q9RT connected, the other gone).
  async function myGames(me, { shotName = null, viewport = { width: 1200, height: 820 }, act = false } = {}) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: SHOTS ? 2 : 1 });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    let asked = 0;
    await ctx.route('https://online.example.com/**', (r) => {
      const u = r.request().url();
      if (!u.endsWith('/relay-state')) return r.abort();
      asked++;
      return /K7M2Q9RT/.test(u) ? r.fulfill({ status: 200, contentType: 'application/json', headers: lobbyHeaders, body: '{"host":"connected","seats":14}' })
        : r.fulfill({ status: 404, contentType: 'application/json', headers: lobbyHeaders, body: '{"error":"unknown_game"}' });
    });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(site.BASE);
    await p.evaluate(() => {
      localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31');
      localStorage.setItem('cm0102-online-codes', JSON.stringify({
        'Sunday League|3.9.68': { code: 'H4ST8RZQ', token: 'secret-host-token', listed: false, name: 'Sunday League', database: '3.9.68',
          clubs: ['Arsenal', 'Spurs'], season: 2001, day: '2001-10-20', at: Date.parse('2026-12-15T20:00:00Z') },
        'Cup Nights|3.9.68': { code: 'C2PN7GHT', token: 'another-token', listed: true, name: 'Cup Nights', database: '3.9.68',
          clubs: ['Leeds'], season: 2002, day: '2003-01-04', at: Date.parse('2026-12-10T20:00:00Z') } }));
      localStorage.setItem('cm0102-online-joined', JSON.stringify({
        K7M2Q9RT: { name: 'Kenny\'s career', database: '3.9.68', clubs: ['Leeds', 'Chelsea'], season: 2001, day: '2001-08-18', at: Date.parse('2026-12-14T19:00:00Z') },
        Q8RT2KMN: { at: Date.parse('2026-12-01T19:00:00Z') } }));
    });
    await p.reload();
    await p.waitForSelector('#online-open', { state: 'visible' });
    await p.waitForTimeout(800);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    await p.click('#online-open');
    await p.waitForSelector('#online[open]');
    const tabs = await p.locator('#online .tabs [role="tab"]').allInnerTexts();
    await p.click('#online-tab-mine');
    await p.waitForTimeout(500);
    const shot = async (n) => { if (SHOTS && shotName) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-${shotName}-${n}.png`) }); } };
    const text = await p.locator('#online-mine-body').innerText();
    const html = await p.locator('#online-mine-body').innerHTML();
    const badge = await p.locator('#online-mine-body .early-badge').count() > 0;
    const hosted = await p.locator('#mine-hosted .mine-game').count(), joined = await p.locator('#mine-joined .mine-game').count();
    await shot('my-games');
    const r = { tabs, text, html, badge, hosted, joined, asked, errors };
    if (act) {                                   // C179: Left goes left, Right goes right, with three tabs
      const selected = () => p.locator('#online .tabs [aria-selected="true"]').innerText();
      await p.focus('#online-tab-mine');
      await p.keyboard.press('ArrowLeft');
      r.left = await selected();
      await p.keyboard.press('ArrowRight');
      await p.keyboard.press('ArrowRight');
      r.right = await selected();
      await p.click('#online-tab-mine');
      await p.waitForTimeout(300);
    }
    if (act && hosted) {
      await p.click('#mine-again-0');
      r.again = await p.locator('#online-mine-body .mine-game').first().innerText();
      await p.click('#mine-again-1');
      r.againListed = await p.locator('#online-mine-body .mine-game').nth(1).innerText();
      await shot('host-again');
      await p.click('#mine-remove-1');
      r.afterRemove = await p.locator('#mine-hosted .mine-game').count();
      r.codesKept = await p.evaluate(() => JSON.parse(localStorage.getItem('cm0102-online-codes'))['Cup Nights|3.9.68']?.code);
      await p.click('#mine-forget-1');
      r.joinedAfter = await p.locator('#mine-joined .mine-game').count();
      await p.click('#mine-join-0');
      await p.waitForURL(/join=/, { timeout: 20000 }).catch(() => {});
      r.url = p.url();
    }
    await ctx.close();
    return r;
  }
  const EARLY_MINE = { ...EARLY, 'online-my-games': LATER };
  const mLegend = await myGames(who('legend', EARLY_MINE, true), { shotName: 'legend', act: true });
  check('My games: the Online window has its tab between Open games and Host and join (one window, no new button)',
    mLegend.tabs.join('|') === 'Open games|My games|Host and join', mLegend.tabs.join('|'));
  check('My games, a Club Legend: the Early access badge, two careers hosted and two games joined, newest first',
    mLegend.badge && mLegend.hosted === 2 && mLegend.joined === 2 && mLegend.text.indexOf('Sunday League') < mLegend.text.indexOf('Cup Nights'), mLegend.text.slice(0, 300));
  check('My games: a hosted career shows its clubs, season, last played, code and link with Copy and Share',
    /Arsenal, Spurs/.test(mLegend.text) && /3\.9\.68, season 2001\/02/.test(mLegend.text) && /Last played/.test(mLegend.text)
    && /Code: H4ST8RZQ/.test(mLegend.text) && /\?join=H4ST8RZQ/.test(mLegend.text) && /id="mine-share-0"/.test(mLegend.html) && /id="mine-copy-0"/.test(mLegend.html));
  check('My games: no host token on screen', !/secret-host-token|another-token/.test(mLegend.html));
  check('My games: C170, a code that was in Open games says an unlisted hosting gets a new code', /This code was in Open games\. Host it unlisted and it gets a new code/.test(mLegend.text));
  check('My games: Host again gives the steps with the career\'s name, and that the link stays the same',
    /Network Play, Restore Network Game, choose Sunday League, Next, Next, your latest save, Ok/.test(mLegend.again ?? '') && /link and code stay the same/.test(mLegend.again ?? ''), mLegend.again);
  check('My games: Host again of a listed code while the next game is listed keeps it too', /link and code stay the same/.test(mLegend.againListed ?? ''), mLegend.againListed);
  check('My games: Remove takes the row away, and the career keeps its code', mLegend.afterRemove === 1 && mLegend.codesKept === 'C2PN7GHT');
  check('My games: a joined game says whether its host is online (relay-state), and Join again joins it as a code does',
    /The host is online now/.test(mLegend.text) && /The host is not online now/.test(mLegend.text) && mLegend.joinedAfter === 1 && /[?&]join=K7M2Q9RT/.test(mLegend.url ?? ''), `${mLegend.url}`);
  check('C179: with three tabs, Left from My games selects Open games, Right twice selects Host and join', mLegend.left === 'Open games' && mLegend.right === 'Host and join', `${mLegend.left} / ${mLegend.right}`);
  for (const [name, me] of [['a member while early', who('squad', EARLY_MINE)], ['signed out while early', { ...ME.out, early: { legend: false, features: EARLY_MINE, opened: {} } }]]) {
    const r = await myGames(me, { shotName: `mine-${name.replace(/ /g, '-')}` });
    check(`My games, ${name}: the locked line, no rows, no request to the lobby`, locked.test(r.text) && !r.hosted && !r.joined && !r.asked, r.text.slice(0, 160));
    if (name.startsWith('signed out')) check('My games, signed out: the locked line has Sign in', /Sign in/.test(r.text));
  }
  const mOpen = await myGames(ME.freeOpen);
  check('My games, open to everyone: the rows, no badge', mOpen.hosted === 2 && mOpen.joined === 2 && !mOpen.badge);
  check('My games: no page errors', [mLegend, mOpen].every((r) => !r.errors.length), [mLegend, mOpen].flatMap((r) => r.errors).join('; '));
  if (SHOTS) await myGames(who('legend', EARLY_MINE, true), { shotName: 'mine-phone', viewport: { width: 390, height: 844 }, act: true });
  // My games, Host again in one click (reloadpause.js restoreNetworkGame, the engine's Restore Network Game walk): with
  // the career's save file name known (the online save named it), Host again starts the walk; a game in play is closed
  // first as Play does (asked, Restart Game, then the walk); the walk's refusals and ends in plain words. Without the
  // file name, or with an engine that has no walk, the guided steps as before. The engine's walk is played here.
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(who('legend', EARLY_MINE, true)) }));
    await ctx.route('https://online.example.com/**', (r) => r.abort());
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto(site.BASE);
    await p.evaluate(() => {
      localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31');
      localStorage.setItem('cm0102-online-codes', JSON.stringify({
        'Sunday League|3.9.68': { code: 'H4ST8RZQ', token: 't1', listed: false, name: 'Sunday League', database: '3.9.68', clubs: ['Arsenal'], season: 2001, day: '2001-10-20', at: 2 },
        'Cup Nights|3.9.68': { code: 'C2PN7GHT', token: 't2', listed: false, name: 'Cup Nights', database: '3.9.68', clubs: ['Leeds'], season: 2002, day: '2003-01-04', at: 1, career: 'Cup 02' } }));
    });
    await p.reload();
    await p.getByRole('button', { name: 'Got it' }).click({ timeout: 8000 }).catch(() => {});
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fake && window.Module, null, { timeout: 30000 });
    await p.waitForTimeout(800);
    await p.evaluate(() => {
      document.getElementById('whatsnew')?.close?.();
      const M = window.Module, ccall = M.ccall;
      Object.assign(window, { __walks: [], __walkAnswer: -1, __inGame: false, __restarted: 0 });
      M._rt_web_play_network = () => 0;
      M._rt_web_in_game = () => (window.__inGame ? 1 : 0);
      M.rtRestart = () => { window.__restarted++; };
      M.ccall = (n, r, t, a) => (n === 'rt_web_play_network' ? (window.__walks.push(a), window.__walkAnswer) : ccall?.(n, r, t, a));
    });
    if (!(await p.locator('#online[open]').count())) await p.click('#online-open');
    await p.click('#online-tab-mine');
    await p.waitForTimeout(300);
    const row = (i) => p.locator('#mine-hosted .mine-game').nth(i).evaluate((e) => e.textContent.replace(/\s+/g, ' '));
    const reopen = async () => { if (!(await p.locator('#online[open]').count())) await p.click('#online-open'); await p.click('#online-tab-mine'); await p.waitForTimeout(300); };
    const walks = () => p.evaluate(() => JSON.stringify(window.__walks));
    await p.click('#mine-again-1');
    await p.waitForTimeout(300);
    const started = { walks: await walks(), row: await row(1), closed: !(await p.locator('#online[open]').count()) };
    await p.evaluate(() => window.Module.rtResume?.(9));
    await p.waitForTimeout(300);
    const noSave = await row(1);
    await p.evaluate(() => { window.__walkAnswer = 8; });
    await reopen();
    await p.click('#mine-again-1');
    await p.waitForTimeout(300);
    const busy = await row(1);
    await p.evaluate(() => { window.__walkAnswer = -1; window.__walks = []; window.__inGame = true; });
    let asked = '';
    p.once('dialog', (d) => { asked = d.message(); d.accept(); });
    await reopen();
    await p.click('#mine-again-1');
    await p.waitForTimeout(500);
    const inGame = { asked, restarted: await p.evaluate(() => window.__restarted), walks: await walks() };
    await p.evaluate(() => { window.__inGame = false; });
    await p.waitForTimeout(2500);
    inGame.after = await walks();
    if (SHOTS) { await reopen(); await p.screenshot({ path: resolve(SHOTS, 'online-host-again-walk.png') }); }
    // C181: the page after Restart Game holds a Host again note and a Resume note (an older page's): the walk goes, and
    // no Resume box offers the other game at the same time.
    await p.evaluate(() => {
      document.getElementById('online').close();
      Object.assign(window, { __walks: [], __walkAnswer: -1, __inGame: false });
      localStorage.setItem('cm0102-online-resume', JSON.stringify({ career: 'Sunday 01', game: 'Sunday League', database: '3.9.68', code: 'H4ST8RZQ', left: Date.now() }));
      sessionStorage.setItem('cm0102-host-again', JSON.stringify({ key: 'Cup Nights|3.9.68', at: Date.now() }));
    });
    await p.waitForTimeout(1500);
    const both = { resume: await p.locator('#online-resume[open]').count(), walks: await walks() };
    await p.evaluate(() => { document.getElementById('online-resume')?.close?.(); localStorage.removeItem('cm0102-online-resume'); window.__walks = []; });
    check('C181: after the restart, the Host again walk goes and no Resume box offers another game at once', both.resume === 0 && both.walks === '[["Cup 02","Cup Nights"]]', JSON.stringify(both));
    // C181: this tab hosts another career online (A, with an online save) and Host again opens Cup Nights: the confirm
    // says the friends lose A, A ends as a real leave (no reload pause, no Resume note), and no Resume box shows while
    // the Host again note waits for the restart.
    await p.evaluate(() => {
      const o = window.Module.cmOnline, stop = o.stop.bind(o), info = o.hostInfo.bind(o);
      Object.assign(window, { __hosting: true, __stops: [], __walks: [], __inGame: true });
      o.hostInfo = () => (window.__hosting ? { ...info(), state: 2, code: 'H4ST8RZQ', session: 99 } : info());
      o.hostGame = () => (window.__hosting ? { name: 'Sunday League', database: '3.9.68' } : null);
      o.stop = (a) => { window.__stops.push(a ?? null); window.__hosting = false; return stop(a); };
      o.onlineSaved(true, { online: 'Sunday 01 (online)', career: 'Sunday 01' });
    });
    await p.waitForTimeout(1200);
    let hostAsked = '';
    p.once('dialog', (d) => { hostAsked = d.message(); d.accept(); });
    await reopen();
    await p.click('#mine-again-1');
    await p.waitForTimeout(500);
    await p.evaluate(() => window.dispatchEvent(new Event('pagehide')));        // the reload Restart Game makes
    const leave = await p.evaluate(() => ({ stops: JSON.stringify(window.__stops), note: localStorage.getItem('cm0102-online-resume') }));
    await p.evaluate(() => { localStorage.removeItem('cm0102-online-resume'); sessionStorage.removeItem('cm0102-host-again'); window.__inGame = false; });
    check('C181: Host again while this tab hosts another game: the confirm says the friends lose it', /ends for your friends/.test(hostAsked), hostAsked);
    check('C181: the hosted game ends as a real leave before the restart (no reload pause, no Resume note)',
      /^\[null/.test(leave.stops) && !/"reload":true/.test(leave.stops) && leave.note === null, JSON.stringify(leave));
    await p.evaluate(() => { window.__walks = []; });
    await reopen();
    await p.click('#mine-again-0');
    await p.waitForTimeout(300);
    const guided = { row: await row(0), walks: await walks() };
    await p.evaluate(() => { delete window.Module._rt_web_play_network; window.__walks = []; });
    await p.click('#mine-again-1');
    await p.waitForTimeout(300);
    const noWalk = { row: await row(1), walks: await walks() };
    await ctx.close();
    check('Host again, one click: the walk restores the career\'s save as a network game (file name and game name), and the window closes for the game',
      started.walks === '[["Cup 02","Cup Nights"]]' && /Opening Cup Nights/.test(started.row) && started.closed, `${started.walks} / ${started.closed} / ${started.row}`);
    check('Host again: C170\'s line about the code stays beside the walk', /link and code stay the same/.test(started.row));
    check('Host again: the walk finds no save (9): plain words, and the steps to do it by hand',
      /Cup 02 \(online\)\.sav nor Cup 02\.sav/.test(noSave) && /Restore Network Game, choose Cup Nights/.test(noSave), noSave);
    check('Host again: another save is opening (8): plain words', /another save is opening/.test(busy), busy);
    check('Host again with a game in play: asked first, Restart Game, then the walk once the start screen is back (as Play)',
      /game in play closes/.test(inGame.asked) && inGame.restarted === 1 && inGame.walks === '[]' && inGame.after === '[["Cup 02","Cup Nights"]]', JSON.stringify(inGame));
    check('Host again with no save file name known: the guided steps, no walk', guided.walks === '[]' && /Restore Network Game, choose Sunday League/.test(guided.row), guided.row);
    check('Host again on an engine with no walk: the guided steps', noWalk.walks === '[]' && /Restore Network Game, choose Cup Nights/.test(noWalk.row), noWalk.row);
    check('Host again: no page errors', !errors.length, errors.join('; '));
  }
  // Settings has no Online tab: the bar's Online button is the one place (the owner, 16 December 2026).
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.freeOpen) }));
    const p = await ctx.newPage();
    await p.goto(site.BASE);
    await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await p.reload();
    await p.waitForSelector('#settings-open');
    await p.waitForTimeout(800);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    await p.click('#settings-open');
    // The owner, 16 December 2026: Settings has no Online tab; the bar's Online button is the one place.
    const tabs = await p.locator('#settings-tabs [role="tab"]').allInnerTexts();
    if (SHOTS) await p.screenshot({ path: resolve(SHOTS, 'online-settings-no-tab.png') });
    check('Settings has no Online tab (the bar\'s Online is the one place)', !tabs.some((x) => /^online$/i.test(x.trim())) && !(await p.locator('#settings-online-panel, #settings-online-go').count()), tabs.join('|'));
    await p.keyboard.press('Escape');
    await p.click('#online-open');
    await p.click('#online-tab-play');
    check('the bar\'s Online reaches Host and join (it opens there by itself while Open games is locked)', await p.locator('#online-tab-play[aria-selected="true"]').count() === 1
      && join.test(await p.locator('#settings-online-body').innerText()));
    await ctx.close();
  }
  const none = await onlineTab(bare.BASE, ME.legend);
  check('a site with no lobby: no Online button, no card', !none.tab && !none.invite);
  check('no page errors', [legend, squadOpen, freeOpen, invited, none].every((r) => !r.errors.length), [legend, freeOpen, invited].flatMap((r) => r.errors).join('; '));

  // Joining from the PC game by address (features.js online-pc-address, Club Legends first): where the relay names its
  // PC address (GET /v1/pc), a host who lets PC friends in sees what the friend types (the address, then the code); the
  // friend's invite card offers Join from the PC game first (the game password, then the address), Link after it.
  {
    const PC_EARLY = { 'online-pc-address': LATER };
    const lobby = (arms) => async (r) => {
      const u = new URL(r.request().url());
      const body = (status, b) => r.fulfill({ status, contentType: 'application/json', headers: { 'x-bosman-api': '1', 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-Bosman-Api' }, body: JSON.stringify(b) });
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'Content-Type', 'access-control-allow-methods': 'GET, POST' } });
      if (u.pathname === '/v1/pc') return body(200, { address: '203.0.113.7', arm: 'https://pc.online.example.com', armSeconds: 120 });
      if (u.pathname === '/v1/games/K7M2Q9RT') return body(200, { game: { code: 'K7M2Q9RT', name: 'Sunday', password: true, pcAddress: true } });
      if (u.pathname === '/v1/games/K7M2Q9RT/pc') {
        const pw = JSON.parse(r.request().postData() || '{}').password;
        arms.push(pw ?? '');
        return pw === 'derby' ? body(200, { address: '203.0.113.7', armSeconds: 120 }) : body(403, { error: 'wrong_password', message: 'Wrong password' });
      }
      return r.abort();
    };
    const pcTab = async (me, { plain = true } = {}) => {
      const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
      await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
      await ctx.route('https://online.example.com/**', lobby([]));
      await ctx.route('**/download/link-windows', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));
      const p = await ctx.newPage();
      await p.goto(site.BASE);
      await p.evaluate((plainOn) => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31');
        localStorage.setItem('cm0102-online-plain-pc', plainOn ? '1' : '0'); }, plain);
      await p.reload();
      await p.waitForSelector('#settings-open');
      await p.waitForTimeout(1000);
      await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
      if (!(await p.locator('#online[open]').count())) await p.click('#online-open');
      await p.click('#online-tab-play');
      await p.waitForTimeout(300);
      const text = await p.locator('#settings-online-body').innerText();
      const line = await p.locator('#online-pc-line').count() ? await p.locator('#online-pc-line').innerText() : '';
      const lineBadge = await p.locator('#online-pc-line .early-badge').count() > 0;
      if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: resolve(SHOTS, `online-pc-${me.user?.level ?? 'out'}.png`) }); }
      await ctx.close();
      return { text, line, lineBadge };
    };
    const typed = /type 203\.0\.113\.7 in Join Network Game/;
    const legendPc = await pcTab(who('legend', PC_EARLY, true));
    check('PC by address, a Club Legend: what the friend types (the address, the code) with the Early access badge', typed.test(legendPc.line) && legendPc.lineBadge, legendPc.line);
    check('PC by address, a Club Legend: Link stays beside it', /Download CM01\/02\.app Link for Windows/.test(legendPc.text));
    const legendOff = await pcTab(who('legend', PC_EARLY, true), { plain: false });
    check('PC by address: only while "Friends on the PC game may join" is ticked', !legendOff.line, legendOff.line);
    // Ticking the box shows the line at once, unticking hides it, with no close and reopen; the nickname and the focus stay.
    {
      const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
      await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(who('legend', PC_EARLY, true)) }));
      await ctx.route('https://online.example.com/**', lobby([]));
      await ctx.route('**/download/link-windows', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));
      const p = await ctx.newPage();
      await p.goto(site.BASE);
      await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); localStorage.setItem('cm0102-online-plain-pc', '0'); });
      await p.reload();
      await p.waitForSelector('#settings-open');
      await p.waitForTimeout(1000);
      await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
      if (!(await p.locator('#online[open]').count())) await p.click('#online-open');
      await p.click('#online-tab-play');
      await p.waitForTimeout(300);
      const lineNow = async () => (await p.locator('#online-pc-line').count()) ? await p.locator('#online-pc-line').innerText() : '';
      check('PC by address: unticked, no line', !(await lineNow()));
      await p.fill('#online-nick', 'Sunday FC');
      await p.check('#online-plain');
      await p.waitForTimeout(200);
      check('PC by address: ticking shows the line at once, with no reopen', typed.test(await lineNow()), await lineNow());
      check('PC by address: ticking keeps the nickname and the focus on the box', await p.inputValue('#online-nick') === 'Sunday FC'
        && await p.evaluate(() => document.activeElement?.id === 'online-plain'));
      await p.uncheck('#online-plain');
      await p.waitForTimeout(200);
      check('PC by address: unticking hides the line at once', !(await lineNow()), await lineNow());
      check('PC by address: unticking keeps the nickname', await p.inputValue('#online-nick') === 'Sunday FC');
      await ctx.close();
    }
    const squadPc = await pcTab(who('squad', PC_EARLY));
    check('PC by address, a member while early: its locked line, no address', locked.test(squadPc.text) && !/203\.0\.113\.7/.test(squadPc.text), squadPc.text.slice(0, 300));
    const outPc = await pcTab({ auth: true, user: null, offer, early: { legend: false, features: { ...EARLY, ...PC_EARLY }, opened: {} } });
    check('PC by address, signed out: no hosting, no address, Sign in on the locked line', !/203\.0\.113\.7/.test(outPc.text) && /Sign in/.test(outPc.text));
    const openPc = await pcTab(who('squad', {}));
    check('PC by address, open: a member sees the line with no badge', typed.test(openPc.line) && !openPc.lineBadge, openPc.line);

    // The friend's card: Join from the PC game first; the password; the address to type.
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    const arms = [];
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(ME.out) }));
    await ctx.route('https://online.example.com/**', lobby(arms));
    await ctx.route('https://pc.online.example.com/**', lobby(arms));
    await ctx.route('**/download/link-windows', (r) => r.fulfill({ status: 200, contentType: 'application/octet-stream', body: '' }));
    const p = await ctx.newPage();
    await p.goto(`${site.BASE}/?join=K7M2Q9RT`);
    await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await p.reload();
    await p.waitForSelector('#online-invite-pc-go', { timeout: 10000 }).catch(() => {});
    const card = await p.locator('#online-invite').innerText().catch(() => '');
    check('the friend\'s card: Join from the PC game, before Link', /Join from the PC game/.test(card) && card.indexOf('No download needed') < card.indexOf('CM01/02.app Link for Windows'), card.slice(0, 300));
    await p.click('#online-invite-pc-go');
    await p.fill('#online-invite-pc-password', 'wrong');
    await p.click('#online-invite-pc-go');
    await p.waitForSelector('#online-invite-pc-error');
    check('the friend\'s card: a wrong game password says so, nothing armed', /Wrong password/.test(await p.locator('#online-invite-pc-error').innerText()) && arms.join() === 'wrong');
    await p.fill('#online-invite-pc-password', 'derby');
    await p.click('#online-invite-pc-go');
    await p.waitForFunction(() => /203\.0\.113\.7/.test(document.getElementById('online-invite-pc')?.innerText ?? ''), null, { timeout: 5000 }).catch(() => {});
    const armed = await p.locator('#online-invite-pc').innerText();
    check('the friend\'s card: armed, it says what to type in the game within 2 minutes', /within 2 minutes/.test(armed) && /type 203\.0\.113\.7 and click Join/.test(armed), armed);
    check('the friend\'s card: armed, it no longer says this page joins', !/goes to it by itself/.test(await p.locator('#online-invite').innerText()));
    if (SHOTS) await p.screenshot({ path: resolve(SHOTS, 'online-pc-friend-armed.png') });
    await ctx.close();
  }
} finally {
  await browser.close();
  await site.close();
  await bare.close();
}
console.log(ok ? 'online check: all ok' : 'online check: FAILED');
process.exit(ok ? 0 : 1);
