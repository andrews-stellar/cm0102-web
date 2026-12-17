// What's new and the order of what shows at the start (web/whatsnew.js, web/cards.js; web/README.md, "What's new"), on
// the stand-in site with the statistics' question on (opt-in) and a monthly draw's card (/api/draw played here):
//   - a new player: no panel, the latest release counts as seen, the cards one at a time after the game starts, then the
//     tour, which has no Membership step;
//   - a returning player with a release not seen: the panel first (before the start box, the dot on Help), Got it, then
//     the start box, and the cards one at a time once the game runs; Help's What's new opens the panel again;
//   - a release seen: no panel;
//   - signed in: what was seen comes from the account (no panel on a new device), and Got it goes up to it;
//   - a phone: never two cards at once.
// All the while, a watcher in the page notes any moment with two cards, a card before the game runs, or a card over the
// panel or the tour.
//   NODE_PATH=$(npm root -g) node web/test/whatsnew-check.mjs [folder for screenshots]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';
import { NEWS } from '../news.js';
import { outOn } from '../whatsnew.js';
import { FEATURES } from '../features.js';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
// The latest release the page shows today (news.js: an entry shows from its date until its until).
const LATEST = outOn(NEWS, new Date().toISOString().slice(0, 10))[0].id;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const site = await startDemoSite({ statsMode: 'optin', features: FEATURES.slice(0, 3) });
const browser = await chromium.launch();
const errors = [];
const shot = async (p, name) => { if (SHOTS) await p.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const month = new Date().toISOString().slice(0, 7);
const DRAW = { on: true, month, joined: false, drawOn: `${month}-28`, entries: 3, last: null };

// The watcher: every 40 ms, what shows.
function watcher() {
  window.__seen = { two: [], early: [], over: [] };
  const ids = ['move-card', 'consent', 'stats-notice', 'draw-card'];
  setInterval(() => {
    const on = ids.filter((id) => { const e = document.getElementById(id); return e && e.offsetParent !== null; });
    const panel = document.getElementById('whatsnew')?.open, tour = Boolean(document.getElementById('tour'));
    if (on.length > 1) window.__seen.two.push(on.join('+'));
    if (on.length && !window.__fake) window.__seen.early.push(on.join('+'));
    if (on.length && (panel || tour)) window.__seen.over.push(`${on.join('+')} over ${panel ? 'the panel' : 'the tour'}`);
  }, 40);
}

async function page(opts, { local = {}, me = null, shown = [], clock = null } = {}) {
  const ctx = await browser.newContext(opts);
  if (clock) await ctx.addInitScript((t) => { const now = Date.now; const off = t - now(); Date.now = () => now() + off; }, Date.parse(clock));
  await ctx.addInitScript(watcher);
  await ctx.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, v); }, local);
  await ctx.route('**/api/draw', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(DRAW) }));
  if (me) {
    await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    await ctx.route('**/api/account/shown', (r) => { shown.push(JSON.parse(r.request().postData())); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ shown: { ...me.user.shown, ...JSON.parse(r.request().postData()) } }) }); });
  }
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  return { ctx, p };
}
const toGame = async (p) => {
  await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
  if (await p.locator('#go').isVisible().catch(() => false)) await p.locator('#go').click();
  await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
};
const visibleCards = (p) => p.evaluate(() => ['move-card', 'consent', 'stats-notice', 'draw-card']
  .filter((id) => document.getElementById(id)?.offsetParent !== null && document.getElementById(id)));
const watched = (p) => p.evaluate(() => window.__seen);
const panelOpen = (p) => p.evaluate(() => document.getElementById('whatsnew').open);
const clean = (name, w) => {
  check(`${name}: never two cards at once`, !w.two.length, [...new Set(w.two)].join(', '));
  check(`${name}: no card before the game runs`, !w.early.length, [...new Set(w.early)].join(', '));
  check(`${name}: no card over the panel or the tour`, !w.over.length, [...new Set(w.over)].join(', '));
};
const SIGNED_IN = (news) => ({ auth: true, offer: { price: '$5 a month', free: false, url: 'https://example.com/club', coffee: true }, maxSaves: 30,
  early: { legend: false, features: { shortlist: '2099-01-09' }, opened: {} },
  user: { email: 'player@example.com', name: 'P', level: 'free', cloud: false, stats: 'off', options: {}, shown: { news, tour: true } } });

try {
  // A new player, on a laptop: no panel, the cards one at a time after the game starts, then the tour.
  {
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent, null, { timeout: 30000 });
    check('new player: no What\'s new, the start box at once', !(await panelOpen(p)));
    check('new player: the latest release counts as seen', await p.evaluate(() => localStorage.getItem('cm0102-news-seen')) === LATEST);
    check('new player: no New mark on Help', await p.evaluate(() => !document.getElementById('help-open').classList.contains('on')));
    await shot(p, 'new-start');
    await toGame(p);
    const first = await p.waitForFunction(() => ['consent', 'draw-card'].find((id) => document.getElementById(id)?.offsetParent), null, { timeout: 10000 }).then((h) => h.jsonValue());
    await p.waitForTimeout(2500);
    check('new player: one card first, alone; the other card and the tour wait', JSON.stringify(await visibleCards(p)) === JSON.stringify([first])
      && (await p.locator('#tour').count()) === 0, JSON.stringify(await visibleCards(p)));
    await shot(p, 'new-first-card');
    await p.locator(first === 'consent' ? '#consent-no' : '#draw-later').click();
    const second = first === 'consent' ? 'draw-card' : 'consent';
    await p.waitForFunction((id) => document.getElementById(id)?.offsetParent, second, { timeout: 5000 }).catch(() => {});
    check('new player: then the other card, alone', JSON.stringify(await visibleCards(p)) === JSON.stringify([second]), JSON.stringify(await visibleCards(p)));
    await p.locator(second === 'consent' ? '#consent-no' : '#draw-later').click();
    const tour = await p.waitForSelector('#tour', { timeout: 5000 }).then(() => true, () => false);
    check('new player: the tour once the cards are done', tour);
    const titles = [];
    for (let i = 0; i < 10 && tour; i++) {
      titles.push(await p.textContent('#tour-title'));
      const next = p.locator('#tour-next'), done = (await next.textContent()) === 'Done';
      await next.click();
      if (done) break;
    }
    check('new player: the tour has no Membership step', titles.length > 2 && !titles.includes('Membership'), titles.join(', '));
    clean('new player', await watched(p));
    await ctx.close();
  }

  // Back on 24 December, last saw 7 December: each note is its own section, with its own heading and its own button under it.
  {
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { clock: '2026-12-24T09:00:00Z', local: { 'cm0102-tour-seen': '1', 'cm0102-news-seen': '2026-12-07' } });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    const secs = await p.evaluate(() => [...document.querySelectorAll('.wn-part-note')].map((s) => ({ head: s.querySelector('h3')?.textContent,
      text: s.querySelector('.wn-box')?.textContent.slice(0, 20), btns: [...s.querySelectorAll('.wn-show')].map((b) => b.dataset.where) })));
    check('24 December, last saw 7 December: two note sections, each with its own heading and button',
      secs.length === 2 && secs[0].head === 'Merry Christmas' && secs[0].btns.join() === 'yearcard' && secs[1].head === 'Online play' && secs[1].btns.join() === 'online' && /^Online play is here/.test(secs[1].text), JSON.stringify(secs));
    await ctx.close();
  }

  // A returning player (the tour seen), a release not seen: the panel first, then the start box, then the cards.
  {
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { local: { 'cm0102-tour-seen': '1', 'cm0102-news-seen': '2026-01-01' } });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    const before = await p.evaluate(() => ({ go: Boolean(document.getElementById('go')?.offsetParent), game: Boolean(window.__fake),
      text: document.getElementById('whatsnew-body').textContent, dot: document.getElementById('help-open').classList.contains('on') }));
    check('returning: the panel shows before the start box and the game', !before.go && !before.game, JSON.stringify({ go: before.go, game: before.game }));
    check('returning: the panel has the game update, its last sentence, and what was fixed',
      /Game update/.test(before.text) && /Off means the original game\./.test(before.text) && /Fixed/.test(before.text) && /4th column/.test(before.text), before.text.slice(0, 200));
    // The online play note (news.js 2026-12-18): from its day, the note under its own heading and the Open Online button.
    if (new Date().toISOString().slice(0, 10) >= '2026-12-18') {
      const on = await p.evaluate(() => ({ head: document.querySelector('.wn-part-note h3')?.textContent, btn: document.querySelector('.wn-part-note .wn-show')?.dataset.where,
        label: document.querySelector('.wn-part-note .wn-show')?.textContent, fixed: document.querySelectorAll('.wn-fixed li').length }));
      check('returning: the online play note, its Open Online button, and its fixed lines', on.head === 'Online play' && on.btn === 'online' && on.label === 'Open Online' && on.fixed >= 9, JSON.stringify(on));
    }
    check('returning: the coming features with their days, and Become a Club Legend', /Coming soon/.test(before.text) && /Become a Club Legend/.test(before.text));
    check('returning: the dot on Help until it is seen', before.dot);
    await shot(p, 'returning-panel-desktop');
    await p.locator('#whatsnew-ok').click();
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent, null, { timeout: 30000 });
    const after = await p.evaluate(() => ({ seen: localStorage.getItem('cm0102-news-seen'), dot: document.getElementById('help-open').classList.contains('on') }));
    check('returning: Got it, then the start box; seen, and the dot gone', after.seen === LATEST && !after.dot, JSON.stringify(after));
    check('returning: nothing else over the start box', (await visibleCards(p)).length === 0, JSON.stringify(await visibleCards(p)));
    await shot(p, 'returning-start-box');
    await toGame(p);
    await p.waitForFunction(() => document.getElementById('consent')?.offsetParent, null, { timeout: 10000 });
    await p.waitForTimeout(800);
    check('returning: the cards one at a time once the game runs', (await visibleCards(p)).length === 1, JSON.stringify(await visibleCards(p)));
    await shot(p, 'returning-card');
    // Help's What's new: the panel again, over which no card shows.
    await p.locator('#help-open').click();
    const pill = await p.evaluate(() => document.getElementById('help-news-new').hidden);
    check('Help: What\'s new at the top, no New mark once seen', pill && await p.evaluate(() => document.querySelector('#help .dlg-body').firstElementChild.id === 'help-news-row'));
    await p.locator('#help-news').click();
    await p.waitForTimeout(300);
    check('Help: What\'s new opens the panel again, Help closed, no card over it', await panelOpen(p) && !(await p.evaluate(() => document.getElementById('help').open))
      && (await visibleCards(p)).length === 0, JSON.stringify(await visibleCards(p)));
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(300);
    check('Help: closed, the waiting card comes back', (await visibleCards(p)).length === 1);
    check('returning: no tour (seen before)', (await p.locator('#tour').count()) === 0);
    clean('returning', await watched(p));
    await ctx.close();
  }

  // The release seen: no panel.
  {
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { local: { 'cm0102-tour-seen': '1', 'cm0102-news-seen': LATEST, 'cm0102-stats': 'off' } });
    await p.goto(site.BASE);
    await toGame(p);
    await p.waitForTimeout(1000);
    check('seen release: no panel, the game starts', !(await panelOpen(p)));
    await ctx.close();
  }

  // Signed in: the account saw the latest release on another device, this browser played before and saw an older one.
  {
    const shown = [];
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { local: { 'cm0102-tour-seen': '1', 'cm0102-news-seen': '2026-01-01' }, me: SIGNED_IN(LATEST), shown });
    await p.goto(site.BASE);
    await toGame(p);
    await p.waitForTimeout(1000);
    check('signed in: what the account saw comes from the server: no panel', !(await panelOpen(p)));
    const keys = await p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('cm0102-news-seen')).map((k) => [k, localStorage.getItem(k)])));
    check('signed in: the account\'s own marker in this browser follows it; the guest\'s stays the guest\'s',
      keys['cm0102-news-seen'] === '2026-01-01' && Object.entries(keys).some(([k, v]) => k.startsWith('cm0102-news-seen:') && v === LATEST) && !/@/.test(Object.keys(keys).join()), JSON.stringify(keys));
    await ctx.close();
  }
  {
    // The account saw an older release, this browser nothing (a new device that played before): the panel, and Got it goes up.
    const shown = [];
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { local: { 'cm0102-tour-seen': '1' }, me: SIGNED_IN('2026-01-01'), shown });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(500);
    check('signed in: Got it is kept with the account', shown.some((s) => s.news === LATEST), JSON.stringify(shown));
    await ctx.close();
  }

  // One browser, two accounts and a guest: what one of them saw is never another's. Alice dismisses the panel; Bob
  // signs in on the same browser: Bob's account is not marked, and Bob gets the panel; Alice again: none; the guest's
  // dismissal is the guest's alone.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-stats', 'off'); });
    await ctx.route('**/api/draw', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ on: false }) }));
    const store = { alice: null, bob: null, carol: null, dave: null };
    let who = 'alice', slow = 0;
    const meOf = (name) => (name ? { ...SIGNED_IN(store[name]), user: { ...SIGNED_IN(store[name]).user, email: `${name}@example.com`, name } }
      : { auth: true, user: null, offer: SIGNED_IN(null).offer, maxSaves: 30, early: { legend: false, features: {}, opened: {} } });
    await ctx.route('**/api/me', async (r) => {
      if (slow) await new Promise((w) => setTimeout(w, slow));
      r.fulfill({ contentType: 'application/json', body: JSON.stringify(meOf(who)) }).catch(() => {});
    });
    await ctx.route('**/api/account/shown', (r) => {
      const body = JSON.parse(r.request().postData());
      if (who && body.news) store[who] = body.news;
      r.fulfill({ contentType: 'application/json', body: JSON.stringify({ shown: { news: who ? store[who] : null, tour: true } }) });
    });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`accounts: ${e.message}`));
    const switchTo = async (name) => {
      who = name;
      await p.evaluate(() => new BroadcastChannel('cm-account').postMessage({ ok: true }));
      await p.waitForFunction((email) => (document.getElementById('account-open').textContent.includes('Sign in')) === !email, name, { timeout: 10000 }).catch(() => {});
      await p.waitForTimeout(800);
    };
    const visit = async () => {
      await p.goto(site.BASE);
      return p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 8000 }).then(() => true, () => false);
    };
    check('accounts: Alice, a returning browser: the panel', await visit());
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(500);
    check('accounts: Alice\'s Got it is kept with Alice', store.alice === LATEST, JSON.stringify(store));
    await switchTo(null);
    await switchTo('bob');
    check('accounts: Bob signs in on the same browser: Bob\'s account is not marked', store.bob === null, JSON.stringify(store));
    check('accounts: Bob still gets the panel', await visit());
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(500);
    check('accounts: Bob\'s Got it is kept with Bob', store.bob === LATEST, JSON.stringify(store));
    who = 'alice';
    check('accounts: Alice again: no panel', !(await visit()));
    who = null;
    check('accounts: signed out, a guest: the panel (neither account\'s dismissal counts for the guest)', await visit());
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(500);
    check('accounts: the guest\'s Got it marks no account', store.carol === null, JSON.stringify(store));
    await switchTo('carol');
    check('accounts: Carol, new to this browser, signs in after the guest dismissed: Carol\'s account is not marked', store.carol === null, JSON.stringify(store));
    check('accounts: and Carol gets the panel', await visit());
    await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(500);
    // A server slower than What's new waits (/api/me in 4 s): the guest's marker is neither read nor written for an
    // account. Alice saw the latest on her account and the guest's marker is older: no panel again for her. Dave has
    // seen nothing and the guest's marker is the latest: no write to the guest's marker, and his panel on the next visit
    // the server answers in time.
    const guestKey = () => p.evaluate(() => localStorage.getItem('cm0102-news-seen'));
    await p.evaluate(() => localStorage.setItem('cm0102-news-seen', '2026-01-01'));
    who = 'alice'; slow = 4000;
    const aliceSlow = await visit();
    await p.waitForTimeout(4000);
    check('slow server: Alice, who saw it on her account, gets no panel from the guest\'s older marker, and the guest\'s marker stays',
      !aliceSlow && (await guestKey()) === '2026-01-01', JSON.stringify({ panel: aliceSlow, guest: await guestKey() }));
    await p.evaluate((l) => localStorage.setItem('cm0102-news-seen', l), LATEST);
    who = 'dave';
    const daveSlow = await visit();
    if (daveSlow) await p.locator('#whatsnew-ok').click();
    await p.waitForTimeout(4000);
    check('slow server: Dave\'s visit leaves the guest\'s marker and his account alone',
      (await guestKey()) === LATEST && store.dave === null, JSON.stringify({ panel: daveSlow, guest: await guestKey(), store }));
    slow = 0;
    check('slow server: and Dave gets the panel on the next visit the server answers in time', await visit());
    await ctx.close();
  }

  // A Club Legend: the features early for them under New for you, with Show me, which takes them there once the game runs.
  {
    const legend = SIGNED_IN('2026-01-01');
    legend.user.level = 'legend';
    legend.early = { legend: true, features: { shortlist: '2099-01-09', 'game-options': '2099-01-10' }, opened: {} };
    const { ctx, p } = await page({ viewport: { width: 1280, height: 800 } }, { local: { 'cm0102-tour-seen': '1', 'cm0102-stats': 'off' }, me: legend, shown: [] });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    const rows = await p.evaluate(() => [...document.querySelectorAll('#whatsnew .wn-list li')].map((li) => ({ name: li.querySelector('b').textContent,
      badge: Boolean(li.querySelector('.early-badge')), show: li.querySelector('.wn-show')?.textContent })));
    check('Club Legend: New for you lists the features early for them, each with the badge and Show me',
      rows.length === 2 && rows.every((r) => r.badge && r.show === 'Show me') && rows[0].name === 'Scout to shortlist', JSON.stringify(rows));
    check('Club Legend: nothing under Coming soon', !(await p.evaluate(() => /Coming soon/.test(document.getElementById('whatsnew-body').textContent))));
    await shot(p, 'legend-panel-desktop');
    // By the feature, not by place: on 24 December to 1 January the note's own button comes first (review C81).
    await p.locator('#whatsnew .wn-list li', { hasText: 'Game options' }).locator('.wn-show').click();
    await toGame(p);
    const opened = await p.waitForFunction(() => document.getElementById('account')?.open && !document.getElementById('settings-options').hidden, null, { timeout: 10000 }).then(() => true, () => false);
    check('Club Legend: Show me of Game options opens Settings, Options once the game runs', opened);
    await ctx.close();
  }

  // A phone: the panel fits, and never two cards at once.
  {
    const { ctx, p } = await page({ ...devices['iPhone 13'] }, { local: { 'cm0102-tour-seen': '1', 'cm0102-news-seen': '2026-01-01' } });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    const fits = await p.evaluate(() => { const r = document.getElementById('whatsnew').getBoundingClientRect(), b = document.getElementById('whatsnew-ok').getBoundingClientRect();
      return r.left >= 0 && r.right <= innerWidth && b.bottom <= innerHeight; });
    check('phone: the panel and its Got it on the screen', fits);
    await shot(p, 'returning-panel-phone');
    await p.locator('#whatsnew-ok').click();
    await toGame(p);
    // The cards in the order they asked (the question or the draw's card first): each one alone, then the next.
    const firstCard = await p.waitForFunction(() => ['consent', 'draw-card'].find((id) => document.getElementById(id)?.offsetParent), null, { timeout: 10000 }).then((h) => h.jsonValue());
    await p.waitForTimeout(800);
    await shot(p, 'phone-card');
    await p.locator(firstCard === 'consent' ? '#consent-yes' : '#draw-later').click();
    const next = firstCard === 'consent' ? 'draw-card' : 'consent';
    const came = await p.waitForFunction((id) => document.getElementById(id)?.offsetParent, next, { timeout: 5000 }).then(() => true, () => false);
    check('phone: the other card after the first one closes', came, `${firstCard} then ${next}`);
    await shot(p, 'phone-next-card');
    clean('phone', await watched(p));
    await ctx.close();
  }
  check('no page errors', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'whatsnew check: all ok' : 'whatsnew check: FAILED');
process.exit(ok ? 0 : 1);
