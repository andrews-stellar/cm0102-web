// The host's invite card (onlineui.js; the owner, 15 December 2026: the link was only in Settings, Online). A host's game
// opens online through the real relay (online.mjs, here), and the card shows over the game with its code and link; Copy
// link copies it; Share calls navigator.share with the link where the browser has it, and copies where not; Close hides
// the card and the bar's Invite opens it again; a reconnect of the host does not show it again; a friend who joins never
// sees it; when the game closes, the card and Invite go. Settings, Online still has its link and Copy link, and now the
// same Share and invite text as the card. With a
// folder, it saves the card on an iPhone 15 and on a laptop.
//
// The engine here is the stand-in (fake-emscripten.js): the test plays the engine's calls of Module.cmOnline (lobbyHost,
// relayHost, joinStart), as phonehost-check.mjs does.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/invitecard-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';
import { createOnline as createRelay } from '../online.mjs';
import { signPass } from '../onlinepass.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const shot = async (p, name, el = null) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await (el ? p.locator(el) : p).screenshot({ path: join(SHOTS, `${name}.png`) });
};

const SECRET = 'invitecard-check-secret';
const origins = [];
const relay = createRelay({ secret: SECRET, origins, trustProxy: false, log: () => {} });
await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
const site = await startDemoSite({ online: `http://127.0.0.1:${relay.server.address().port}` });
origins.push(site.BASE);

const LATER = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
const offer = { price: '$5 a month', free: false, coffee: true, url: 'https://example.com/coffee' };
const LEGEND = { auth: true, user: { email: 'legend@example.com', level: 'legend', cloud: true }, offer, maxSaves: 30,
  early: { legend: true, features: { 'online-play': LATER, 'online-plain-pc': LATER, 'online-phone-host': LATER }, opened: {} } };
const FREE = { auth: true, user: { email: 'free@example.com', level: 'free', cloud: false }, offer, maxSaves: 30, early: { legend: false, features: {}, opened: {} } };
let games = 0;
const GAME = () => JSON.stringify({ gameId: `save-web-${String(++games).padStart(4, '0')}`, name: 'Sunday League', hostName: 'Matt',
  version: 'r100', database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15,
  managersOnline: 1, pingMs: 0 });

const browser = await chromium.launch();
// share: 'stub' (navigator.share records its calls), 'none' (no navigator.share), or 'abort' (the player closes the sheet).
async function open(me, { device = null, share = 'none', name = 'page', path = '/', app = false } = {}) {
  const ctx = await browser.newContext(device ? { ...devices[device] } : { viewport: { width: 1280, height: 860 }, deviceScaleFactor: SHOTS ? 2 : 1 });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: site.BASE });
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/api/online/host-pass', (r) => r.fulfill({ json: { pass: signPass(SECRET, name), expireSeconds: 3600 } }));
  if (app) await ctx.addInitScript(() => Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true }));   // the Home Screen app
  await ctx.addInitScript((mode) => {
    localStorage.setItem('cm0102-tour-seen', '1');
    localStorage.setItem('cm0102-news-seen', '9999-12-31');
    window.__shares = [];
    const share = mode === 'none' ? undefined
      : async (d) => { window.__shares.push(d); if (mode === 'abort') throw new DOMException('closed', 'AbortError'); };
    Object.defineProperty(Navigator.prototype, 'share', { configurable: true, get: () => share });
  }, share);
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(`${site.BASE}${path}`);
  await p.waitForSelector('#settings-open');
  const end = Date.now() + 40000;
  while (!(await p.evaluate(() => Boolean(window.Module?.cmOnline)))) {
    if (Date.now() > end) throw new Error(`${name}: the page did not start: ${errors.join('; ')}`);
    await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
    if (await p.locator('#go').isVisible()) await p.locator('#go').click().catch(() => {});
    await p.waitForTimeout(500);
  }
  await p.evaluate(() => document.getElementById('whatsnew')?.close?.());
  return { ctx, p, errors };
}
const until = async (f, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await f()) return true; await new Promise((r) => setTimeout(r, 200)); }
  check(`${what} (waited ${Math.round(ms / 1000)} s)`, false);
  return false;
};
// The copy icon button (copyIconButton): the copy icon, then a check mark with the label "Copied" while it shows.
const iconIs = async (p, sel, state) => p.locator(sel).evaluate((b, st) => {
  const vis = (c) => getComputedStyle(b.querySelector(c)).display !== 'none';
  return st === 'check' ? b.dataset.copied === '1' && vis('.ci-done') && !vis('.ci-copy') && /^(Copied)$/.test(b.getAttribute('aria-label')) && b.title === 'Copied'
    : !b.dataset.copied && vis('.ci-copy') && !vis('.ci-done') && b.getAttribute('aria-label') === st && b.title === st;
}, state);
const visible = (p, sel) => p.locator(sel).isVisible();
// The engine's calls on a host: its lobby entry, then the relay. The game's code.
async function hostOnline(p) {
  await p.evaluate((g) => window.Module.cmOnline.lobbyHost(g), GAME());
  await until(() => p.evaluate(() => window.Module.cmOnline.lobbyState().state === 2), 15000, 'the game is open online');
  return p.evaluate(() => { const o = window.Module.cmOnline, s = o.lobbyState(); o.relayHost(s.code, s.token); return s.code; });
}

try {
  // ---- a host on a laptop, with no navigator.share: the card, Copy, Share's copy, Close and Invite ----
  const host = await open(LEGEND, { name: 'host' });
  const dlgOpen = (p) => p.evaluate(() => document.getElementById('online').open && !document.getElementById('online-play-panel').hidden);
  const gone = (p) => p.evaluate(() => !document.getElementById('online-invite-open') && !document.getElementById('online-host-card'));
  check('the owner, 16 December 2026: no separate Invite button and no floating card, ever', await gone(host.p));
  check('before the game is online: the Online window is closed, its button has no dot', !(await dlgOpen(host.p)) && !(await host.p.evaluate(() => document.getElementById('online-open').classList.contains('hosting'))));
  const code = await hostOnline(host.p);
  const link = `${site.BASE}/?join=${code}`;
  await until(() => dlgOpen(host.p), 5000, 'the Online window opens on Host and join once the game is online');
  const text = await host.p.locator('#settings-online-body').innerText();
  check('Host and join: "Your game is online. Invite a friend", the code and the link', /Your game is online\. Invite a friend/.test(text)
    && text.includes(`Code: ${code}`) && (await host.p.locator('#online-host-link').innerText()).trim() === link, text.slice(0, 160));
  check('Host and join has Copy link and Share', await visible(host.p, '#online-host-copy') && await visible(host.p, '#online-host-share'));
  check('Host and join has Copy code, next to the code', await visible(host.p, '#online-host-copy-code'));
  check('the bar\'s Online button wears the dot while the game is online', await host.p.evaluate(() => document.getElementById('online-open').classList.contains('hosting')
    && getComputedStyle(document.querySelector('#online-open .dot')).display !== 'none'));
  check('a laptop: no browser tip', !(await visible(host.p, '#browser-tip')));
  await host.p.evaluate(() => navigator.clipboard.writeText(''));
  await host.p.click('#online-host-copy');
  // C162: the card says it at once on its own button (the toasts show one at a time, behind the open game's toast).
  check('C162: Copy link turns into a check mark on the icon at once', await until(() => iconIs(host.p, '#online-host-copy', 'check'), 1000, 'the icon is a check mark'));
  await host.p.waitForTimeout(2500);
  check('C162: then the icon is the copy icon again, labelled Copy link', await iconIs(host.p, '#online-host-copy', 'Copy link'));
  await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === link, 3000, 'Copy link copies the link');
  // The toasts show one at a time: "Link copied" may wait for the open game's own toast (6 s, the host-silent toasts).
  check('Copy link copies the link, and says so', await until(async () => await host.p.getByText('Link copied').count() > 0, 9000, '"Link copied"'));
  // Copy code: the code alone, with the same indication, then the label again.
  await host.p.evaluate(() => navigator.clipboard.writeText(''));
  await host.p.click('#online-host-copy-code');
  check('Copy code turns into a check mark on the icon at once', await until(() => iconIs(host.p, '#online-host-copy-code', 'check'), 1000, 'the icon is a check mark'));
  check('Copy code copies the code alone', await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === code, 3000, 'the code is copied'));
  await host.p.waitForTimeout(2500);
  check('then the icon is the copy icon again, labelled Copy code', await iconIs(host.p, '#online-host-copy-code', 'Copy code'));
  check('the copy buttons are icons, not text, beside the code and the link', !(await host.p.locator('#online-host-copy, #online-host-copy-code').allInnerTexts()).join('').trim()
    && await host.p.evaluate(() => { const c = document.getElementById('online-host-copy-code'), l = document.getElementById('online-host-link'), k = document.getElementById('online-host-copy');
      return c.previousElementSibling?.id === 'online-host-code' && /Code:/.test(c.previousElementSibling.textContent) && k.previousElementSibling === l && l.tagName === 'SPAN'; }));
  await host.p.evaluate(() => navigator.clipboard.writeText(''));
  await host.p.click('#online-host-share');
  await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === link, 3000, 'Share with no share sheet copies');
  check('Share where the browser has no share sheet: the link is copied', true);
  await shot(host.p, 'online-window-hosting-laptop');
  await host.p.click('#online-close');
  check('Close closes the window', !(await host.p.evaluate(() => document.getElementById('online').open)));
  await host.p.waitForTimeout(2500);
  check('closed, it stays closed (the next checks of the page)', !(await host.p.evaluate(() => document.getElementById('online').open)));
  await host.p.click('#online-open');
  check('while hosting, the Online button opens Host and join (one click to the invite), not Open games', await dlgOpen(host.p)
    && (await host.p.locator('#online-host-link').innerText()).trim() === link);
  await host.p.click('#online-tab-games');
  check('Open games is one tab away', await visible(host.p, '#online-games-panel'));
  await host.p.click('#online-close');

  // ---- a friend joins: never the card ----
  const friend = await open(FREE, { name: 'friend' });
  const join = await friend.p.evaluate((c) => window.Module.cmOnline.joinStart(c, 'r100', 'Sam', ''), code);
  await until(() => friend.p.evaluate((id) => window.Module.cmOnline.joinState(id).state >= 0, join), 15000, 'the friend joins');
  await friend.p.waitForTimeout(2500);
  check('a friend who joins: the Online window does not open by itself, no dot', !(await friend.p.evaluate(() => document.getElementById('online').open || document.getElementById('online-open').classList.contains('hosting'))));

  // ---- the host's connection breaks and comes back (a resume): the card is not shown again ----
  await host.p.evaluate(() => window.Module.cmOnline._breakHost());
  await until(() => friend.p.evaluate(() => window.Module.cmOnline.hostAway()), 5000, 'the friend sees the host away');
  await until(() => friend.p.evaluate(() => !window.Module.cmOnline.hostAway()), 15000, 'the host is back');
  await host.p.waitForTimeout(2500);
  check('after a reconnect and resume, the window does not open again, and the dot stays', await host.p.evaluate(() => !document.getElementById('online').open && document.getElementById('online-open').classList.contains('hosting')));

  // Online, Host and join: Copy link and Share (the one place now).
  await host.p.click('#online-open');
  await host.p.waitForTimeout(300);
  await host.p.click('#online-host-copy');
  check('Host and join: its Copy link icon turns into a check mark', await until(() => iconIs(host.p, '#online-host-copy', 'check'), 1000, 'the icon is a check mark'));
  const tab = await host.p.locator('#settings-online-body').innerText();
  check('Host and join has the invite text', /Friends open the link and join free\./.test(tab), tab.slice(0, 200));
  await host.p.evaluate(() => navigator.clipboard.writeText(''));
  await host.p.click('#online-host-share');
  await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === link, 3000, 'Share with no share sheet copies');
  check('Share with no share sheet copies the link', true);
  // C176: a new code while the game stays open and the focus stays in the window (no redraw): Copy and Share use the live code.
  await host.p.evaluate(() => { const o = window.Module.cmOnline, real = o.hostInfo.bind(o); window.__realHostInfo = real; o.hostInfo = () => ({ ...real(), code: 'ZZZZZZZZ' }); });
  await host.p.focus('#online-host-share');
  await host.p.evaluate(() => navigator.clipboard.writeText(''));
  await host.p.click('#online-host-share');
  check('C176: Share sends the live code, not the one drawn', await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === `${site.BASE}/?join=ZZZZZZZZ`, 3000, 'Share copies the new link'));
  await host.p.click('#online-host-copy-code');
  check('C176: Copy code copies the live code', await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === 'ZZZZZZZZ', 3000, 'the new code is copied'));
  await host.p.click('#online-host-copy');
  check('C176: Copy link copies the live link', await until(async () => (await host.p.evaluate(() => navigator.clipboard.readText())) === `${site.BASE}/?join=ZZZZZZZZ`, 3000, 'the new link is copied'));
  await host.p.evaluate(() => { window.Module.cmOnline.hostInfo = window.__realHostInfo; });

  // ---- the game closes: the card and Invite go ----
  await host.p.evaluate(() => window.Module.cmOnline.lobbyClose());
  await until(async () => !(await host.p.evaluate(() => document.getElementById('online-open').classList.contains('hosting'))) && !(await visible(host.p, '#online-host-link')), 5000, 'the dot and the invite go when the game closes');
  check('the game closed: no dot, no invite in the window', true);
  await host.p.click('#online-close');
  // A next hosted game opens the window again (once for each hosted game).
  const code2 = await hostOnline(host.p);
  await until(() => dlgOpen(host.p), 5000, 'the next hosted game opens the window');
  check('the next hosted game: its window, with its own code', (await host.p.locator('#settings-online-body').innerText()).includes(code2));
  check('no page errors (laptop host, friend)', !host.errors.length && !friend.errors.length, [...host.errors, ...friend.errors].join('; '));
  await host.ctx.close();
  await friend.ctx.close();

  // ---- an iPhone 15 with a share sheet: Share hands it the link ----
  const phone = await open(LEGEND, { device: 'iPhone 15', share: 'stub', name: 'phone' });
  const pcode = await hostOnline(phone.p);
  await until(() => dlgOpen(phone.p), 5000, 'the Online window opens on the iPhone');
  await shot(phone.p, 'online-window-hosting-iphone-15');
  const lb = await phone.p.locator('#online-host-link').boundingBox(), kb = await phone.p.locator('#online-host-copy').boundingBox();
  const cardBox = await phone.p.locator('#settings-online-body').boundingBox();
  check('on the iPhone the link is plain text with its copy icon right beside it (44 px), all inside the window', lb && kb && cardBox && kb.x >= lb.x + lb.width - 1 && kb.y < lb.y + lb.height && kb.y + kb.height > lb.y
    && kb.width >= 44 && kb.height >= 44 && lb.x + lb.width <= cardBox.x + cardBox.width && kb.x + kb.width <= cardBox.x + cardBox.width, JSON.stringify({ lb, kb, cardBox }));
  // A long link breaks inside the card, never past it (a narrow window, a long address).
  await phone.p.evaluate(() => { document.getElementById('online-host-link').textContent += 'x'.repeat(120); });
  const lw = await phone.p.evaluate(() => { const l = document.getElementById('online-host-link').getBoundingClientRect(), c = document.getElementById('settings-online-body').getBoundingClientRect(); return { right: l.right, card: c.right }; });
  check('a very long link wraps inside the window', lw.right <= lw.card, JSON.stringify(lw));
  await phone.p.evaluate(() => { const l = document.getElementById('online-host-link'); l.textContent = l.textContent.replace(/x+$/, ''); });
  await phone.p.click('#online-host-share');
  const shared = await phone.p.evaluate(() => window.__shares);
  check('Share on a phone: the share sheet gets the title and one text with the link, the Home Screen note and the code',
    shared.length === 1 && shared[0].url === undefined && /Join my CM 01\/02 game/.test(shared[0].title)
    && shared[0].text === `Join my CM01/02 game: ${site.BASE}/?join=${pcode}. Have CM01/02 on your Home Screen? Open it there, tap Network Play and enter the code ${pcode}.`, JSON.stringify(shared));
  check('an iPhone in the browser, no ?join=: the browser tip, without a code', await visible(phone.p, '#browser-tip')
    && /You're in the browser\. Have CM01\/02 on your Home Screen/.test(await phone.p.locator('#browser-tip').innerText())
    && !(await visible(phone.p, '#browser-tip-copy')));
  await shot(phone.p, 'browser-tip-iphone-15');
  await phone.p.click('#online-close');
  await phone.p.click('#browser-tip-close');
  check('the tip closes', !(await visible(phone.p, '#browser-tip')));
  const cbox = await phone.p.locator('#online-open').boundingBox(), vw = phone.p.viewportSize().width;
  check('on the iPhone the Online button is on the screen, with its dot', cbox && cbox.x >= 0 && cbox.x + cbox.width <= vw, JSON.stringify(cbox));
  await shot(phone.p, 'online-button-hosting-iphone-15');
  // Online, Host and join on the phone: its Share hands the sheet the same link.
  await phone.p.click('#online-open');
  await phone.p.waitForTimeout(300);
  const wbox = await phone.p.locator('#online').boundingBox();
  check('on the iPhone the window fits the screen\'s width', wbox && wbox.x >= 0 && wbox.x + wbox.width <= vw, JSON.stringify(wbox));
  await shot(phone.p, 'settings-online-iphone-15');
  await phone.p.click('#online-host-share');
  const shared2 = await phone.p.evaluate(() => window.__shares);
  check('Settings, Online on a phone: Share gets the same title, text and link', shared2.length === 2 && shared2[1].url === undefined
    && shared2[1].title === shared[0].title && shared2[1].text === shared[0].text, JSON.stringify(shared2));
  check('no page errors (iPhone)', !phone.errors.length, phone.errors.join('; '));
  await phone.ctx.close();

  // ---- the browser tip from a ?join= link on an iPhone: the code, Copy code with the same indication; in the app: none ----
  const tipPhone = await open(FREE, { device: 'iPhone 15', name: 'tip', path: '/?join=K7M2Q9RT' });
  await until(() => visible(tipPhone.p, '#browser-tip'), 5000, 'the tip shows on the iPhone');
  check('from a ?join= link the tip also gives the code and Copy code', /K7M2Q9RT/.test(await tipPhone.p.locator('#browser-tip').innerText()) && await visible(tipPhone.p, '#browser-tip-copy'));
  await shot(tipPhone.p, 'browser-tip-join-iphone-15');
  const tbox = await tipPhone.p.locator('#browser-tip').boundingBox(), ibox = await tipPhone.p.locator('#online-invite').boundingBox();
  check('the tip fits the screen and the friend\'s card sits below it, not over it', tbox && ibox && tbox.x >= 0 && tbox.x + tbox.width <= tipPhone.p.viewportSize().width && ibox.y >= tbox.y + tbox.height, JSON.stringify({ tbox, ibox }));
  await tipPhone.p.evaluate(() => navigator.clipboard.writeText(''));
  await tipPhone.p.click('#browser-tip-copy');
  check('Copy code in the tip turns into a check mark on the icon', await until(() => iconIs(tipPhone.p, '#browser-tip-copy', 'check'), 1000, 'the icon is a check mark'));
  const ib = await tipPhone.p.locator('#browser-tip-copy').boundingBox();
  check('on a phone the copy icon\'s tap target is at least 44 px', ib && ib.width >= 44 && ib.height >= 44, JSON.stringify(ib));
  check('and copies the code alone', await until(async () => (await tipPhone.p.evaluate(() => navigator.clipboard.readText())) === 'K7M2Q9RT', 3000, 'the code is copied'));
  check('no page errors (tip)', !tipPhone.errors.length, tipPhone.errors.join('; '));
  await tipPhone.ctx.close();
  const inApp = await open(FREE, { device: 'iPhone 15', name: 'inapp', path: '/?join=K7M2Q9RT', app: true });
  await inApp.p.waitForTimeout(1500);
  check('inside the installed app: no tip', !(await visible(inApp.p, '#browser-tip')));
  await inApp.ctx.close();
  const openPhone = await open(FREE, { device: 'iPhone 15', name: 'opentip' });
  await until(() => visible(openPhone.p, '#browser-tip'), 5000, 'the open tip shows');
  check('a phone browser, not a member: the tip, no badge, no locked line', !/Early access|Club Legends have it/.test(await openPhone.p.locator('#browser-tip').innerText()));
  await openPhone.ctx.close();

  // ---- a share sheet that the player closes: nothing else happens (no copy) ----
  const closer = await open(LEGEND, { share: 'abort', name: 'closer' });
  await hostOnline(closer.p);
  await until(() => visible(closer.p, '#online-host-share'), 5000, 'the Online window shows the invite');
  await closer.p.evaluate(() => navigator.clipboard.writeText('before'));
  await closer.p.click('#online-host-share');
  await closer.p.waitForTimeout(500);
  check('the share sheet closed by the player: nothing is copied', (await closer.p.evaluate(() => navigator.clipboard.readText())) === 'before');
  await closer.ctx.close();

  // ---- a friend's invite card (?join=), closed, then a change of language: it stays closed (owner's finding) ----
  const invited = await open(FREE, { name: 'invited', path: '/?join=K7M2Q9RT' });
  await until(() => visible(invited.p, '#online-invite'), 5000, 'a friend\'s invite card shows');
  await invited.p.click('#online-invite-close');
  const lang = (code) => invited.p.evaluate((c) => { const s = document.getElementById('help-lang'); s.value = c; s.dispatchEvent(new Event('change')); }, code);
  await lang('de');
  await invited.p.waitForTimeout(800);
  check('a friend\'s invite card the player closed stays closed after a change of language', !(await visible(invited.p, '#online-invite')));
  await lang('en');
  await invited.p.waitForTimeout(500);
  check('no page errors (invited)', !invited.errors.length, invited.errors.join('; '));
  await invited.ctx.close();
  // An open one is drawn again in the new language.
  const invited2 = await open(FREE, { name: 'invited2', path: '/?join=K7M2Q9RT' });
  await until(() => visible(invited2.p, '#online-invite'), 5000, 'a friend\'s invite card shows');
  await invited2.p.evaluate(() => { const s = document.getElementById('help-lang'); s.value = 'de'; s.dispatchEvent(new Event('change')); });
  await invited2.p.waitForTimeout(800);
  const de = await invited2.p.locator('#online-invite').innerText().catch(() => '');
  check('an open invite card is drawn again in the new language', await visible(invited2.p, '#online-invite') && !/You are joining a friend/.test(de) && de.includes('K7M2Q9RT'), de.slice(0, 120));
  await invited2.ctx.close();
} finally {
  await browser.close();
  await site.close();
  relay.close();
}
console.log(ok ? 'invite card check: all ok' : 'invite card check: FAILED');
process.exit(ok ? 0 : 1);
