// The Settings screen in a browser (settings.js; docs/superpowers/specs/2026-12-01-settings-screen-design.md): the gear
// opens Settings on Options, the Account button on Account; Language, Colours and Statistics are in Options and gone
// from Help; before the start the game's options wait for the game; once it runs, its options show the engine's values
// and a change goes to the engine (rt_web_option), held until the game waits for the player. Early access: the game's
// options ('game-options') and each new option (its own key) show the locked line to a player who has them not yet.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/settings-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `settings-${name}.png`) }); } };
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };

const site = await startDemoSite({ adminToken: 'an-admin-token-of-16-chars-x' });
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 820 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(site.BASE);
  await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
  await p.reload();
  await p.waitForSelector('#settings-open');
  // Help is help only.
  check('Help has no Language, Colours or Statistics any more', await p.locator('#help #help-lang, #help #help-colours, #help #help-stats').count() === 0);
  check('Help points to Settings', await p.locator('#help #help-settings').count() === 1);
  // Before the game starts.
  await p.click('#settings-open');
  await p.waitForSelector('#account[open]');
  const tab = (pg = p) => pg.evaluate(() => document.querySelector('#settings-tabs [aria-selected="true"]')?.dataset.tab);
  check('the gear opens Settings on Options', await tab() === 'options' && await p.isVisible('#settings-options') && await p.isHidden('#account-panel'));
  check('Options has Language (and Colours and Statistics, when they apply)', await p.locator('#settings-options #help-lang').count() === 1
    && await p.locator('#settings-options #help-colours').count() === 1 && await p.locator('#settings-options #help-stats').count() === 1);
  check('before the start: the game\'s options wait for the game', /Start the game to change its options/.test(await p.textContent('#settings-game'))
    && await p.locator('#settings-game select').count() === 0, await p.textContent('#settings-game'));
  await shot(p, 'before-start');
  // One way in to each (the owner, 16 December 2026): the gear's Settings has no Account tab; the bar's Account is the account.
  check('Settings (the gear) has no Account tab', await p.isHidden('#settings-tab-account') && await p.isVisible('#account-title') && await p.isHidden('#account-title-account'));
  await p.click('#account-close');
  await p.click('#account-open');
  await p.waitForSelector('#account[open]');
  check('the bar\'s Account opens the account: titled Account, no tabs', await tab() === 'account' && await p.isVisible('#account-panel') && await p.isHidden('#settings-options')
    && await p.isHidden('#settings-tabs') && await p.isVisible('#account-title-account') && await p.isHidden('#account-title'));
  await p.keyboard.press('ArrowRight');
  check('the arrow keys do not leave the Account view', await tab() === 'account');
  await shot(p, 'account-view');
  await p.click('#account-close');
  // The game runs.
  if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
  await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
  await p.evaluate(() => { window.__options.uncapped_attributes = 'off'; });
  await p.click('#settings-open');
  await p.waitForSelector('#settings-game select[data-option="faster_days"]', { timeout: 10000 }).catch(() => {});
  const game = await p.textContent('#settings-game');
  check('the game\'s options, in the game box\'s groups and words', /Screen/.test(game) && /Squads/.test(game) && /Squad numbers 1 to 99/.test(game)
    && /Faster holidays/.test(game) && !/Attributes above 20/.test(game) && !/School: wonderkids only/.test(game), game.slice(0, 300));
  await p.click('#settings-tab-patches');
  await p.waitForSelector('#settings-patches select[data-option="uncapped_attributes"]', { timeout: 10000 }).catch(() => {});
  const patches = await p.textContent('#settings-patches');
  check('Patches: the options this site added to the game', ['Attributes above 20', 'School: wonderkids only', "Any club's finances",
    "Your manager's attributes", 'Hidden attributes column', 'All jobs together', "Chairmen's attributes", 'History appearances', 'Board allows any fee', 'Squad size limit'].every((w) => patches.includes(w)) && !/Faster holidays/.test(patches) && await p.isHidden('#settings-options'), patches.slice(0, 300));
  await shot(p, 'patches');
  check('rows that do nothing in a browser are left out', await p.locator('#settings-game [data-option="remember_window"], #settings-game [data-option="save_folder"]').count() === 0);
  check('a row shows the engine\'s value', await p.$eval('#settings-game select[data-option="faster_days"]', (s) => s.value) === 'on');
  await p.focus('#settings-patches select[data-option="uncapped_attributes"]');
  await p.selectOption('#settings-patches select[data-option="uncapped_attributes"]', 'on');
  await p.waitForTimeout(300);
  const focused = () => p.evaluate(() => document.activeElement?.dataset?.option ?? document.activeElement?.tagName);
  check('the focus stays on the setting just changed', await focused() === 'uncapped_attributes', await focused());
  await p.keyboard.press('Tab');
  check('and Tab goes on to the next setting', await focused() === 'school_wonderkids', await focused());
  check('a change goes to the engine', JSON.stringify(await p.evaluate(() => window.__optionCalls)) === JSON.stringify([['uncapped_attributes', 'on']]),
    JSON.stringify(await p.evaluate(() => window.__optionCalls)));
  check('and the row says when it applies', /Applies when the game next waits for you/.test(await p.textContent('#settings-patches')));
  await shot(p, 'game-options');
  await p.click('#account-close');
  await p.click('#settings-open');
  await p.click('#settings-tab-patches');
  check('opened again, the row shows the value the engine has', await p.$eval('#settings-patches select[data-option="uncapped_attributes"]', (s) => s.value) === 'on');
  await p.click('#settings-tab-options');
  // Language from Settings.
  await p.selectOption('#help-lang', 'de');
  await p.waitForFunction(() => document.documentElement.lang === 'de', null, { timeout: 5000 }).catch(() => {});
  check('Language from Settings changes the page\'s language', await p.evaluate(() => document.documentElement.lang) === 'de');
  await p.selectOption('#help-lang', 'en');
  // Early access (features.js): the game's options here are a feature ('game-options'), and each new option has its own key.
  const soon = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
  const member = (legend, features) => ({ auth: true, user: { shown: { news: '9999-12-31', tour: true }, email: 'm@example.com', cloud: true }, offer: { free: false }, maxSaves: 30,
    early: { legend, features } });
  for (const [what, me] of [['game options early, no Club Legend', member(false, { 'game-options': soon })],
    ['game options early, a Club Legend', member(true, { 'game-options': soon })],
    ['one new option early, no Club Legend', member(false, { 'uncapped-attributes': soon })]]) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    const q = await c.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(site.BASE);
    await q.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await q.reload();
    // The start box shows while game files are to be fetched; a later visit of the same browser starts at once.
    await q.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await q.locator('#go').isVisible().catch(() => false)) await q.click('#go');
    await q.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    await q.waitForTimeout(600);                            // /api/me answered
    await q.click('#settings-open');
    await q.waitForSelector('#account[open]');
    const rows = await q.locator('#settings-game select[data-option]').count();
    const lockedLines = await q.locator('#settings-game .early-locked').count();
    if (what.startsWith('game options early, no')) {
      check(`${what}: the locked line in place of the game's options`, rows === 0 && lockedLines === 1, `${rows} rows, ${lockedLines} lines`);
      check(`${what}: Language stays`, await q.isVisible('#help-lang'));
    } else if (what.startsWith('game options early, a')) {
      check(`${what}: the options with the Early access badge`, rows > 10 && await q.locator('#settings-game .early-badge').count() >= 1 && lockedLines === 0,
        `${rows} rows`);
    } else {
      const patchLocked = await q.locator('#settings-patches .early-locked').count();
      check(`${what}: its row on Patches has the locked line, the other options stay`, lockedLines === 0 && patchLocked === 1
        && await q.locator('#settings-patches select[data-option="uncapped_attributes"]').count() === 0
        && await q.locator('#settings-patches select[data-option="school_wonderkids"]').count() === 1 && rows > 10, `${rows} rows, ${patchLocked} lines`);
      // The engine has the lock too (rt_web_option_lock), so the game's own Options box is no way round it.
      const last = async () => Object.fromEntries(await q.evaluate(() => window.__optionLocks));
      const locks = await last();
      check(`${what}: the engine has that option locked, the other patches not`, locks.uncapped_attributes === 1
        && Object.entries(locks).every(([n, l]) => n === 'uncapped_attributes' || l === 0) && 'school_wonderkids' in locks, JSON.stringify(locks));
      // A Club Legend now (the account changed): the engine unlocks it, and the row is back.
      await c.unroute('**/api/me');
      await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(member(true, { 'uncapped-attributes': soon })) }));
      await q.evaluate(() => new BroadcastChannel('cm-account').postMessage({ ok: true }));
      await q.waitForFunction(() => window.__optionLocks.at(-1)?.[0] === 'uncapped_attributes' && window.__optionLocks.at(-1)?.[1] === 0, null, { timeout: 10000 }).catch(() => {});
      check(`${what}: a Club Legend now, the engine unlocks it and its row is back`, (await last()).uncapped_attributes === 0
        && await q.locator('#settings-patches select[data-option="uncapped_attributes"]').count() === 1, JSON.stringify(await q.evaluate(() => window.__optionLocks)));
    }
    await shot(q, `early-${what.replace(/[^a-z]+/g, '-')}`);
    await c.close();
  }
  // Pause on injury's levels (features.js 'pause-injury-levels'): Off and On were a switch for everyone, so a locked
  // player keeps those two with the locked line under them; a value that waits (Every knock, chosen as a Club Legend)
  // shows as On, as the engine runs it. A Club Legend has all four and the badge; open (no key), all four, no badge.
  const pauseOut = { auth: true, user: null, offer: { free: false }, maxSaves: 0, early: { legend: false, features: { 'pause-injury-levels': soon } } };
  for (const [what, me] of [['pause levels, a Club Legend', member(true, { 'pause-injury-levels': soon })],
    ['pause levels, no Club Legend', member(false, { 'pause-injury-levels': soon })],
    ['pause levels, signed out', pauseOut], ['pause levels, open', member(false, {})]]) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    const q = await c.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(site.BASE);
    await q.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await q.reload();
    await q.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await q.locator('#go').isVisible().catch(() => false)) await q.click('#go');
    await q.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    await q.evaluate(() => { window.__options.pause_minor_injury = 'every_knock'; });
    await q.waitForTimeout(600);
    await q.evaluate(() => document.getElementById('settings-open').click());
    await q.waitForSelector('#account[open]');
    await q.evaluate(() => document.getElementById('settings-tab-patches')?.click());
    const sel = q.locator('#settings-patches select[data-option="pause_minor_injury"]');
    const values = await sel.locator('option').evaluateAll((o) => o.map((x) => x.value)).catch(() => []);
    const chosen = await sel.inputValue().catch(() => '');
    const row = q.locator('#settings-patches select[data-option="pause_minor_injury"]').locator('xpath=ancestor::p[1]');
    const badge = await row.locator('.early-badge').count().catch(() => 0);
    const after = q.locator('#settings-patches select[data-option="pause_minor_injury"]').locator('xpath=ancestor::p[1]/following-sibling::*[position()<=3][contains(@class,"early-locked")]');
    const lockedLine = await after.count().catch(() => 0);
    const signIn = await after.locator('[data-early-signin]').count().catch(() => 0);
    const locks = Object.fromEntries(await q.evaluate(() => window.__optionLocks));
    const all = 'off,on,knocks_20,every_knock';
    // The info tag (the owner, 8 December 2026: "20+ says nothing to a player"; no number at all): beside the row, it opens a text that says
    // what each level pauses for and what a knock's strength of 20 is.
    const names = await sel.locator('option').evaluateAll((o) => o.map((x) => x.textContent)).catch(() => []);
    const tag = q.locator('#settings-patches button.info-tag[data-info="pause_minor_injury"]');
    const tagThere = await tag.count();
    let infoText = '', infoShut = null;
    if (tagThere) {
      infoShut = await q.locator('#settings-patches [data-info-text="pause_minor_injury"]').isHidden();
      await tag.click();
      infoText = await q.locator('#settings-patches [data-info-text="pause_minor_injury"]').innerText().catch(() => '');
    }
    // No number a player must decode (the owner: the threshold stays inside the code); how often each level pauses.
    const infoOk = tagThere === 1 && infoShut === true && ["Game's own warnings", 'Bigger knocks', 'Every knock', 'About two or three times a match']
      .every((w) => infoText.includes(w)) && !/20/.test(infoText + names.join('')) && await tag.getAttribute('aria-expanded') === 'true';
    check(`${what}: the info tag opens what each level pauses for`, infoOk, `${tagThere} ${infoShut} ${infoText.slice(0, 120)}`);
    if (what.endsWith('a Club Legend')) {
      check(`${what}: the levels in plain words, the stored values as before`, names.join('|') === "Off|Game's own warnings|Bigger knocks|Every knock", names.join('|'));
      check(`${what}: four levels and the Early access badge`, values.join() === all && chosen === 'every_knock' && badge === 1 && lockedLine === 0 && locks.pause_minor_injury === 0,
        `${values} ${chosen} badge ${badge} ${JSON.stringify(locks)}`);
    } else if (what.endsWith('open')) {
      check(`${what}: four levels, no badge`, values.join() === all && badge === 0 && lockedLine === 0, `${values} badge ${badge}`);
    } else {
      check(`${what}: Off and On stay, as On, with the locked line under them${what.endsWith('out') ? ' and Sign in' : ''}`,
        values.join() === 'off,on' && chosen === 'on' && badge === 0 && lockedLine === 1 && (what.endsWith('out') ? signIn === 1 : signIn === 0)
        && locks.pause_minor_injury === 1, `${values} ${chosen} line ${lockedLine} signin ${signIn} ${JSON.stringify(locks)}`);
      // Off is still the player's to choose; a new level is not on offer, so no call can ask for one.
      await sel.selectOption('off');
      await q.waitForFunction(() => window.__optionCalls.some(([n, v]) => n === 'pause_minor_injury' && v === 'off'), null, { timeout: 5000 }).catch(() => {});
      const calls = await q.evaluate(() => window.__optionCalls.filter(([n]) => n === 'pause_minor_injury'));
      check(`${what}: Off still goes to the engine`, calls.length === 1 && calls[0][1] === 'off', JSON.stringify(calls));
    }
    await shot(q, `early-${what.replace(/[^a-z]+/g, '-')}`);
    await c.close();
  }
  // The rules of the game in play (features.js 'rules-this-game'): Settings, Options has its row (where to change them)
  // with the badge for a Club Legend, the locked line in its place below Club Legend and signed out, no badge when open;
  // the engine gets the page's word (rt_web_rules_this_game: 1 open, 0 locked), so the game's Rules tab follows it.
  const rulesOut = { auth: true, user: null, offer: { free: false }, maxSaves: 0, early: { legend: false, features: { 'rules-this-game': soon } } };
  for (const [what, me] of [['rules of this game, a Club Legend', member(true, { 'rules-this-game': soon })],
    ['rules of this game, no Club Legend', member(false, { 'rules-this-game': soon })],
    ['rules of this game, signed out', rulesOut], ['rules of this game, open', member(false, {})]]) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    const q = await c.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(site.BASE);
    await q.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await q.reload();
    await q.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await q.locator('#go').isVisible().catch(() => false)) await q.click('#go');
    await q.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    await q.waitForTimeout(600);
    await q.evaluate(() => document.getElementById('settings-open').click());
    await q.waitForSelector('#account[open]');
    const block = q.locator('#settings-game [data-feature="rules-this-game"]');
    const there = await block.count();
    const text = there ? await block.innerText() : '';
    const badge = await block.locator('.early-badge').count();
    const locked = await block.locator('.early-locked').count();
    const signIn = await block.locator('[data-early-signin]').count();
    const words = await q.evaluate(() => window.__rulesThisGame);
    const last = words.at(-1);
    const where = /Rules of the game in play/.test(text) && /Rules tab/.test(text);
    if (what.endsWith('a Club Legend')) {
      check(`${what}: the row, where to change them, and the Early access badge; the engine has it open`,
        there === 1 && where && badge === 1 && locked === 0 && last === 1, `${there} ${text.slice(0, 120)} badge ${badge} ${JSON.stringify(words)}`);
    } else if (what.endsWith('open')) {
      check(`${what}: the row, no badge; the engine has it open`, there === 1 && where && badge === 0 && locked === 0 && last === 1,
        `${there} badge ${badge} ${JSON.stringify(words)}`);
    } else {
      check(`${what}: the locked line in place of the words${what.endsWith('out') ? ', with Sign in' : ''}; the engine has it locked`,
        there === 1 && /Rules of the game in play/.test(text) && !/Rules tab/.test(text) && badge === 0 && locked === 1
        && (what.endsWith('out') ? signIn === 1 : signIn === 0) && last === 0 && !words.includes(1),
        `${there} ${text.slice(0, 120)} line ${locked} signin ${signIn} ${JSON.stringify(words)}`);
    }
    await shot(q, `early-${what.replace(/[^a-z]+/g, '-')}`);
    await c.close();
  }
  // Help, Colours: a shortcut to the one Colours row of Settings, Options, on a narrow phone (the supporter email
  // names that path). The row shows once the game runs (as before), the shortcut with it. The row open: the choice in view and focused; in early access for someone else: its locked line.
  for (const [what, me] of [['open', null],
    ['locked', { auth: true, user: { shown: { news: '9999-12-31', tour: true }, email: 'm@example.com', cloud: true }, offer: { free: false }, maxSaves: 30,
      early: { legend: false, features: { 'game-colours': new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10) } } }]]) {
    const phone = await browser.newContext({ viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true });
    if (me) await phone.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
    const q = await phone.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(site.BASE);
    await q.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await q.reload();
    await q.waitForSelector('#help-open');
    check(`${what}: before the game runs, no Colours row and no shortcut`, await q.isHidden('#help-colours-go'));
    // The start box shows while game files are to be fetched; a later visit of the same browser starts at once.
    await q.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await q.locator('#go').isVisible().catch(() => false)) await q.click('#go');
    await q.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    if (me) await q.waitForFunction(() => !document.getElementById('help-colours-locked').hidden, null, { timeout: 10000 }).catch(() => {});
    await q.click('#help-open');
    await q.waitForSelector('#help[open]');
    check(`${what}: Help has Colours`, await q.isVisible('#help #help-colours-go') && /Colours/.test(await q.textContent('#help-colours-go')));
    await q.click('#help-colours-go');
    await q.waitForSelector('#account[open]');
    await q.waitForTimeout(400);
    const target = what === 'open' ? '#help-colours-pick' : '#help-colours-locked';
    const inView = await q.$eval(target, (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; });
    check(`${what}: Help, Colours lands on Settings, Options, the ${what === 'open' ? 'choice' : 'access line'} in view`,
      !(await q.evaluate(() => document.getElementById('help').open)) && await tab(q) === 'options' && inView, String(inView));
    const focus = await q.evaluate(() => document.activeElement?.closest('#help-colours') !== null);
    check(`${what}: and the focus on it`, focus, await q.evaluate(() => document.activeElement?.outerHTML.slice(0, 80)));
    check(`${what}: one colour control`, await q.locator('#help-colours-pick').count() === 1 && await q.locator('select:has(option[value="red"])').count() === 1);
    if (what === 'locked') check('locked: no choice shown', await q.isHidden('#help-colours-pick'));
    await shot(q, `phone-colours-${what}`);
    await phone.close();
  }
  // The game's options follow the player (gameoptions.js): signed out in this browser, signed in in the account; before
  // the game starts the page writes them into settings.txt, so a reload (or another device) starts with them.
  {
    const startIn = async (q) => {
      await q.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
      if (await q.locator('#go').isVisible().catch(() => false)) await q.click('#go');
      await q.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    };
    const fileLine = (q) => q.evaluate(() => { try { return String(window.Module.FS.readFile('/user/settings.txt')).split('\n').find((l) => /^school_wonderkids/.test(l)) ?? ''; } catch { return 'none'; } });
    const changeSchool = async (q) => {
      await q.click('#settings-open');
      await q.click('#settings-tab-patches');
      await q.waitForSelector('#settings-patches select[data-option="school_wonderkids"]', { timeout: 10000 });
      await q.selectOption('#settings-patches select[data-option="school_wonderkids"]', 'on');
      await q.waitForTimeout(400);
      await q.click('#account-close');
    };
    const out = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    const q = await out.newPage();
    q.on('pageerror', (e) => errors.push(e.message));
    await q.goto(site.BASE);
    await q.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await q.reload();
    await startIn(q);
    await changeSchool(q);
    check('signed out: the choice is kept in this browser', /"school_wonderkids":"on"/.test(await q.evaluate(() => localStorage.getItem('cm0102-game-options') ?? '')),
      await q.evaluate(() => localStorage.getItem('cm0102-game-options')));
    await q.reload();
    await startIn(q);
    check('signed out: after a reload the game starts with it (settings.txt)', await fileLine(q) === 'school_wonderkids = on', await fileLine(q));
    await out.close();
    const inside = await browser.newContext({ viewport: { width: 1200, height: 820 } });
    let kept = { uncapped_attributes: 'on' };
    const posted = [];
    const me = () => ({ auth: true, offer: { free: false }, maxSaves: 30, early: { legend: true, features: {} },
      user: { shown: { news: '9999-12-31', tour: true }, email: 'm@example.com', level: 'legend', cloud: false, stats: 'on', options: kept } });
    await inside.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me()) }));
    let serverUp = true;
    await inside.route('**/api/account/options', (r) => {
      const c = JSON.parse(r.request().postData()).changes;
      posted.push(c);
      if (!serverUp) { r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }); return; }
      kept = { ...kept, ...c };
      r.fulfill({ contentType: 'application/json', body: JSON.stringify({ options: kept }) });
    });
    const w = await inside.newPage();
    w.on('pageerror', (e) => errors.push(e.message));
    await w.goto(site.BASE);
    await w.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); });
    await w.reload();
    await startIn(w);
    check('signed in: the game starts with the account\'s options (another device chose them)',
      await w.evaluate(() => /^uncapped_attributes = on$/m.test(String(window.Module.FS.readFile('/user/settings.txt')))));
    await changeSchool(w);
    check('signed in: only the change goes to the account, which keeps the ones it had', JSON.stringify(posted.at(-1)) === JSON.stringify({ school_wonderkids: 'on' })
      && JSON.stringify(kept) === JSON.stringify({ uncapped_attributes: 'on', school_wonderkids: 'on' }), `${JSON.stringify(posted)} ${JSON.stringify(kept)}`);
    check('signed in: not kept in the browser instead', !(await w.evaluate(() => localStorage.getItem('cm0102-game-options'))));
    // Pause on injury follows the account too (it was left out of KEPT_OPTIONS; 8 December 2026).
    await w.click('#settings-open');
    await w.click('#settings-tab-patches');
    await w.waitForSelector('#settings-patches select[data-option="pause_minor_injury"]', { timeout: 10000 });
    await w.selectOption('#settings-patches select[data-option="pause_minor_injury"]', 'every_knock');
    await w.waitForTimeout(400);
    await w.click('#account-close');
    check('signed in: the pause level goes to the account', JSON.stringify(posted.at(-1)) === JSON.stringify({ pause_minor_injury: 'every_knock' })
      && kept.pause_minor_injury === 'every_knock', `${JSON.stringify(posted)} ${JSON.stringify(kept)}`);
    // The server does not answer: the change waits in this account's queue; the reload starts with it and sends it again.
    serverUp = false;
    await w.click('#settings-open');
    await w.waitForSelector('#settings-game select[data-option="faster_days"]', { timeout: 10000 });
    await w.selectOption('#settings-game select[data-option="faster_days"]', 'off');
    await w.waitForTimeout(400);
    await w.click('#account-close');
    check('the account did not take it: kept nowhere on the server', !('faster_days' in kept), JSON.stringify(kept));
    serverUp = true;
    const sentBefore = posted.length;
    await w.reload();
    await startIn(w);
    await w.waitForTimeout(500);
    check('the reload starts the game with it', await w.evaluate(() => /^faster_days = off$/m.test(String(window.Module.FS.readFile('/user/settings.txt')))));
    check('and with the account\'s pause level', await w.evaluate(() => /^pause_minor_injury = every_knock$/m.test(String(window.Module.FS.readFile('/user/settings.txt')))));
    check('and sends it to the account again, which takes it now', posted.length > sentBefore && kept.faster_days === 'off'
      && kept.school_wonderkids === 'on', JSON.stringify(posted.slice(sentBefore)));
    await inside.close();
  }
  check('no page errors', errors.length === 0, errors.join('; '));
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'settings check: all ok' : 'settings check: FAILED');
process.exit(ok ? 0 : 1);
