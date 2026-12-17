// The browser check of levels and early access (web/README.md, "Levels and early access"). The admin page: an
// account's level in People (paid, a gift, both), Give Club Legend and Take back, the level chips, the Members tab's
// level and an unknown level, the Early access tab (a feature and an early database, Open now), the library form's day.
// The game page: an early database locked for a free player and open for a Club Legend, with the badge, unlocked
// without a reload when the player becomes one, and the account dialog's level.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/early-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { startDemoSite } from './demo-site.mjs';
import { coffeeEvent, signCoffee } from './fakes.mjs';
import { addDays, todayUTC } from '../early.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `early-${name}.png`), fullPage: true }); } };

const TOKEN = 'an-admin-token-of-16-chars-x';
const site = await startDemoSite({ adminToken: TOKEN, features: [{ key: 'demo-feature', name: 'Demo feature' }] });
const { BASE, google } = site;
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const auth = { authorization: `Bearer ${TOKEN}` };
const hook = async (e) => { const raw = JSON.stringify(e); return (await fetch(`${BASE}/api/coffee/webhook`, { method: 'POST', body: raw, headers: { 'x-signature-sha256': signCoffee(raw, 'video') } })).status; };

// An account: signed in through the stand-in of Google, then a visit counted, so People lists it. The session cookie.
async function account(sub, email) {
  google.user = { sub, email, email_verified: true, name: email.split('@')[0] };
  const start = await fetch(`${BASE}/auth/google/start`, { redirect: 'manual' });
  const oauth = start.headers.getSetCookie()[0].split(';')[0];
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = await fetch(atGoogle.headers.get('location'), { redirect: 'manual', headers: { cookie: oauth } });
  const cookie = back.headers.getSetCookie().filter((c) => c.startsWith('cm_session=')).map((c) => c.split(';')[0]).join('; ');
  const anon = `${sub.padStart(8, '0').slice(-8)}-2222-4333-8444-555555555555`;
  await fetch(`${BASE}/api/stats/beat`, { method: 'POST', body: JSON.stringify({ anon, session: 's', seconds: 60 }), headers: { 'content-type': 'application/json', 'x-cm': '1', cookie } });
  return cookie;
}

const t = Math.floor(Date.now() / 1000);
await hook(coffeeEvent('membership.started', { email: 'squad@example.com', id: 801, created: t }));
await hook(coffeeEvent('membership.started', { email: 'gold@example.com', id: 802, level: 'Gold', levelId: 9, created: t }));
const squadCookie = await account('7100001', 'squad@example.com');
const freeCookie = await account('7100002', 'free@example.com');
// An account that said No to the statistics: signed in, no visit counted. People still lists it, from its account
// record (a player, 26 November 2026: the admin could not find him to give him a level).
async function quietAccount(sub, email) {
  google.user = { sub, email, email_verified: true, name: email.split('@')[0] };
  const start = await fetch(`${BASE}/auth/google/start`, { redirect: 'manual' });
  const oauth = start.headers.getSetCookie()[0].split(';')[0];
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
  await fetch(atGoogle.headers.get('location'), { redirect: 'manual', headers: { cookie: oauth } });
}
await quietAccount('7100009', 'quiet@example.com');
// A database early for three days (the demo library's newest), as the admin page would set it.
const lib = await (await fetch(`${BASE}/api/admin/library`, { headers: auth })).json();
const early = lib.entries[0], DAY = addDays(todayUTC(), 3);
await fetch(`${BASE}/api/admin/library/${early.id}`, { method: 'PATCH', body: JSON.stringify({ early: DAY }), headers: { ...auth, 'content-type': 'application/json' } });

const browser = await chromium.launch();
try {
  // ---- The admin page left open: no work while its tab is hidden (Chrome flagged it as a tab slowing the browser) ----
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: auth });
    const p = await c.newPage();
    await p.clock.install();
    let asked = 0;
    p.on('request', (r) => { if (r.url().includes('/api/admin/stats')) asked++; });
    await p.goto(`${BASE}/admin#people`);
    await p.waitForSelector('#people tr.person');
    const first = asked;
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.clock.runFor(5 * 60e3);
    const whileHidden = asked - first;
    await p.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
    await p.waitForTimeout(300);
    check('the admin page asks the server nothing while its tab is hidden, and refreshes when it shows again', whileHidden === 0 && asked - first === 1,
      `hidden ${whileHidden}, after ${asked - first}`);
    await c.close();
  }
  // ---- The admin page ----
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: auth });
  const a = await ctx.newPage();
  a.on('pageerror', (e) => check('no page error on the admin page', false, e.message));
  a.on('dialog', (d) => d.accept());
  await a.goto(`${BASE}/admin#people`);
  await a.waitForSelector('#people tr.person');
  const rowOf = (email) => a.locator('#people tr.person', { hasText: email });
  const planText = async (email) => (await rowOf(email).locator('.plan').textContent()).replace(/\s+/g, ' ').trim();
  check('People: a paid Squad Player', /Squad Player · paid/.test(await planText('squad@example.com')), await planText('squad@example.com'));
  check('People: a free account', /^Free/.test(await planText('free@example.com')), await planText('free@example.com'));
  await rowOf('squad@example.com').locator('[data-give-level="legend"]').click();
  await a.waitForFunction(() => /Club Legend · gift/.test(document.getElementById('people').textContent));
  const both = await planText('squad@example.com');
  check('Give Club Legend: the gift and the paid level both show', /Club Legend · gift/.test(both) && /Squad Player · paid/.test(both), both);
  const chip = (await a.locator('#kinds [data-kind="legend"]').textContent()).replace(/\s+/g, ' ');
  check('the Club Legend chip counts it', /Club Legend\s*1/.test(chip), chip);
  await shot(a, 'people');
  // The 30-day backups of deleted cloud files (cloud.mjs backupsOf, restoreBackup): listed by date in the person's details,
  // restored by a click (the dialogs are accepted above).
  const stamp = '2026-12-13T07-10-00-000Z';
  for (const k of ['saves/7100002/a.gz', 'sets/7100002/s.zip']) await site.s3.put(`backup/7100002/${stamp}/${k}`, Buffer.from('x'), { type: 'application/octet-stream' });
  await rowOf('free@example.com').click();
  await a.locator('#people [data-backups="7100002"]').click();
  await a.waitForSelector('#people [data-restore]');
  const line = (await a.locator('#people ul.browsers li', { hasText: 'UTC' }).textContent()).replace(/\s+/g, ' ');
  check('People: the account\'s backups are listed by date, with the number of files', /2026-12-13 07:10 UTC · 2 files/.test(line), line);
  await a.locator('#people [data-restore]').click();
  await a.waitForFunction(() => /No backups/.test(document.getElementById('people').textContent));
  check('People: Restore brings the files back to the account', (await site.s3.list('saves/7100002/')).length === 1 && (await site.s3.list('sets/7100002/')).length === 1);
  await rowOf('squad@example.com').locator('[data-take-back]').click();
  await a.waitForFunction(() => !/Club Legend · gift/.test(document.getElementById('people').textContent));
  check('Take back: the paid level stays', /^Squad Player · paid/.test(await planText('squad@example.com')), await planText('squad@example.com'));
  // Members: each membership's level, an unknown one flagged.
  await a.goto(`${BASE}/admin#members`);
  await a.waitForSelector('#view-members table');
  const members = (await a.textContent('#view-members')).replace(/\s+/g, ' ');
  check('Members: the level a membership counts as', /squad@example\.com.*Squad Player/.test(members), members.slice(0, 300));
  check('Members: an unknown level is flagged', /not in CM_LEVELS/.test(members));
  // Members: the account of a membership's own email, and a link to an account of another email (a supporter who pays
  // Buy Me a Coffee with another address than their Google sign-in), which gives that account the level; Unlink.
  check('Members: the account whose email is the membership\'s', /squad@example\.com.*g:7100001/.test(members), members.slice(0, 400));
  await hook(coffeeEvent('membership.started', { email: 'other-address@example.com', id: 803, level: 'Club Legend', levelId: 803, created: t }));
  await a.reload();
  await a.waitForSelector('#view-members table');
  const linkRow = a.locator('#view-members tr', { hasText: 'other-address@example.com' });
  await linkRow.locator('[data-link-id]').fill('g:7100002');
  await linkRow.locator('[data-link]').click();
  await a.waitForFunction(() => /g:7100002\s*Unlink/.test(document.getElementById('view-members').textContent));
  const levelOf = async () => (await (await fetch(`${BASE}/api/me`, { headers: { cookie: freeCookie } })).json()).user.level;
  check('Link: the account of another email has the membership\'s level', await levelOf() === 'legend', await levelOf());
  await shot(a, 'members-linked');
  await linkRow.locator('[data-unlink]').click();
  await a.waitForFunction(() => !/g:7100002\s*Unlink/.test(document.getElementById('view-members').textContent));
  check('Unlink: the level goes', await levelOf() === 'free', await levelOf());
  // Early access: the feature and the early database; Open now.
  await a.goto(`${BASE}/admin#early`);
  await a.waitForSelector('#view-early [data-early-row]');
  const early1 = `${(await a.textContent('#view-early')).replace(/\s+/g, ' ')} ${(await a.locator('#view-early input').evaluateAll((xs) => xs.map((x) => x.value))).join(' ')}`;
  check('Early access: the feature with its 14 days', early1.includes('Demo feature') && early1.includes(addDays(todayUTC(), 14)), early1.slice(0, 300));
  check('Early access: the early database with its day', early1.includes(early.name) && early1.includes(DAY));
  await shot(a, 'tab');
  await a.locator(`[data-early-row="db:${early.id}"] [data-open-now]`).click();
  await a.waitForFunction((id) => document.querySelector(`[data-early-row="db:${id}"]`)?.closest('[data-open-list]'), early.id);
  check('Open now: the database moves to the open list', true);
  await fetch(`${BASE}/api/admin/library/${early.id}`, { method: 'PATCH', body: JSON.stringify({ early: DAY }), headers: { ...auth, 'content-type': 'application/json' } });
  // The library form: a new database is early for 14 days unless the field is cleared.
  await a.goto(`${BASE}/admin#library`);
  await a.waitForSelector('#lib-early');
  check('the library form: 14 days by default', await a.inputValue('#lib-early') === addDays(todayUTC(), 14), await a.inputValue('#lib-early'));
  // Overview: the members card split by level.
  await a.goto(`${BASE}/admin#overview`);
  await a.waitForSelector('#view-overview .cards');
  const cards = (await a.textContent('#view-overview .cards')).replace(/\s+/g, ' ');
  check('Overview: the members card by level', /1 Squad Player/.test(cards), cards.slice(0, 400));
  // Error reports: the developer's answer to a report (web/README.md, "Answers to reports"). A report with no id can't
  // be answered.
  {
    const ANON = '11111111-2222-4333-8444-0000000000aa';
    const send = (body) => fetch(`${BASE}/api/report/send`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify(body) });
    const sent = await send({ anon: ANON, note: 'The game stopped at the start', log: ['x'] });
    check('Errors: a report sent', sent.ok, `${sent.status} ${await sent.text()}`);
    await send({ note: 'No id here', log: ['y'] });
    await a.goto(`${BASE}/admin#errors`);
    await a.reload();                                     // the same page: its data again, with the two reports
    await a.waitForSelector('#reports tr.rep');
    const row = (text) => a.locator('#reports tr.rep', { hasText: text });
    check('Errors: a report with no player id can\'t be answered', await row('No id here').locator('[data-answer]').isDisabled());
    await row('The game stopped at the start').locator('[data-answer]').click();
    const box = a.locator('#reports tr.answer-box');
    const boxText = (await box.textContent()).replace(/\s+/g, ' ');
    check('Errors: the answer box says no personal data, and who sees it', /No personal data/.test(boxText) && /in Help on their next visit/.test(boxText), boxText);
    await box.locator('textarea').fill('Fixed: <b>start</b> a new game.');
    await a.click('#refresh');                            // the page's own refresh (each minute) draws the list again
    await a.waitForTimeout(800);
    check('Errors: a refresh of the list keeps what the admin is typing', await a.locator('#reports tr.answer-box textarea').inputValue() === 'Fixed: <b>start</b> a new game.',
      await a.locator('#reports tr.answer-box textarea').inputValue().catch((e) => e.message));
    await box.locator('[data-answer-save]').click();
    await a.waitForSelector('#reports [data-answered]');
    const answered = (await row('The game stopped at the start').locator('[data-answered]').textContent()).replace(/\s+/g, ' ');
    check('Errors: the answer under the report, not seen yet, as text', /not seen yet/.test(answered) && answered.includes('Fixed: <b>start</b> a new game.'), answered);
    const mine = await (await fetch(`${BASE}/api/report/answers?anon=${ANON}`, { headers: { 'x-cm': '1' } })).json();
    check('Errors: the answer reaches that browser', mine.answers?.[0]?.text === 'Fixed: <b>start</b> a new game.', JSON.stringify(mine));
    await shot(a, 'errors-answer');
    await a.reload();
    await a.waitForSelector('#reports [data-answered]');
    await row('The game stopped at the start').locator('[data-answer]').click();
    await a.locator('#reports tr.answer-box [data-answer-remove]').click();
    await a.waitForFunction(() => !document.querySelector('#reports [data-answered]'));
    const gone = await (await fetch(`${BASE}/api/report/answers?anon=${ANON}`, { headers: { 'x-cm': '1' } })).json();
    check('Errors: Remove the answer: gone for the player too', gone.answers?.length === 0, JSON.stringify(gone));
  }
  await ctx.close();

  // ---- The admin page: its tabs, its refresh, and a slow server (docs/research/admin-memory.md) ----
  {
    const c = await browser.newContext({ viewport: { width: 900, height: 300 }, extraHTTPHeaders: auth });
    // The statistics as a step wants them: held back (hold, a promise), changed (change), or as the server gives them.
    const n = { asked: 0, open: 0, most: 0, same: 0 };
    let mode = { hold: null, change: null };
    await c.route('**/api/admin/stats', async (route) => {
      const { hold, change, late } = mode;
      n.asked++; n.open++; n.most = Math.max(n.most, n.open);
      try {
        if (late) {                                        // the server's answer as it was when asked, handed over late
          const r = await route.fetch(), body = await r.text();
          await late;
          await route.fulfill({ status: 200, contentType: 'application/json', body });
          return;
        }
        if (hold) await hold;
        if (!change) {
          const r = await route.fetch();
          if (r.status() === 304) n.same++;
          await route.fulfill({ response: r });
        } else {
          const { 'if-none-match': tag, ...headers } = route.request().headers();
          const d = change(await (await route.fetch({ headers })).json());
          await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(d) });
        }
      } catch { /* the page dropped the request */ } finally { n.open--; }
    });
    const p = await c.newPage();
    p.on('pageerror', (e) => check('no page error on the admin page (tabs and refresh)', false, e.message));
    const seen = [];
    p.on('request', (r) => { const m = /\/api\/admin\/(\w+)$/.exec(r.url()); if (m) seen.push(`ask ${m[1]}`); });
    p.on('response', (r) => { const m = /\/api\/admin\/(\w+)$/.exec(r.url()); if (m) seen.push(`got ${m[1]}`); });
    await p.goto(`${BASE}/admin#library`);
    await p.waitForSelector('#library table tbody tr');
    await p.waitForFunction(() => document.getElementById('n-members').textContent !== '');
    const at = (x) => seen.indexOf(x);
    check('the tab that shows first: its part and the statistics are asked for before the other parts', at('ask library') < at('ask members') && at('got library') < at('ask members')
      && at('got stats') < at('ask members') && at('got stats') < at('ask draw') && at('ask backgrounds') > at('got library'), seen.join(', '));
    check('the other tabs\' counts still come', /^\d+$/.test(await p.textContent('#n-members')) && /^\d+$/.test(await p.textContent('#n-people')) && /^\d+$/.test(await p.textContent('#n-library')), `${await p.textContent('#n-members')} / ${await p.textContent('#n-people')}`);
    // The tabs. A click on the tab that shows does not jump down the page (#people is the table's body).
    const y = () => p.evaluate(() => Math.round(window.scrollY));
    await p.click('nav.tabs a[data-tab="people"]');
    await p.waitForSelector('#people tr.person');
    const tall = await p.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    await p.click('nav.tabs a[data-tab="people"]');
    await p.waitForTimeout(150);
    check('a click on the tab that shows stays at the top', tall > 150 && await y() === 0, `scrolled to ${await y()}, room ${tall}`);
    await p.evaluate(() => window.scrollTo(0, 120));
    await p.click('nav.tabs a[data-tab="errors"]');
    await p.waitForSelector('#reports tr');
    await p.waitForTimeout(150);
    const errorsRoom = await p.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    check('another tab opens at its top, not where the last one was scrolled to', errorsRoom > 120 && await y() === 0, `scrolled to ${await y()}, room ${errorsRoom}`);
    await p.goBack();
    await p.waitForFunction(() => document.body.dataset.tab === 'people');
    await p.waitForTimeout(150);
    check('Back: the tab before, where it was left', await y() === 120, `scrolled to ${await y()}`);
    await p.goForward();
    await p.waitForFunction(() => document.body.dataset.tab === 'errors');
    await p.waitForTimeout(150);
    check('Forward: the tab after, where it was left', await y() === 0, `scrolled to ${await y()}`);
    await p.reload();
    await p.waitForSelector('#reports tr.rep');
    check('a reload stays on its tab', await p.evaluate(() => document.body.dataset.tab) === 'errors' && await p.locator('nav.tabs a[aria-current="page"]').getAttribute('data-tab') === 'errors');
    await p.goto(`${BASE}/admin#no-such-tab`);
    await p.waitForTimeout(150);
    check('an address of no tab: Overview, and the address says so', await p.evaluate(() => `${document.body.dataset.tab} ${location.hash}`) === 'overview #overview');
    await p.goBack();
    await p.waitForFunction(() => document.body.dataset.tab === 'errors');

    // An older answer that comes after a newer one is dropped (Refresh twice, the first answer late).
    const people = (count) => (d) => { d.totals.people = count; return d; };
    let release;
    mode = { hold: new Promise((r) => { release = r; }), change: people(111) };
    await p.click('#refresh');
    await p.waitForTimeout(150);
    mode = { hold: null, change: people(222) };
    await p.click('#refresh');
    await p.waitForFunction(() => document.getElementById('n-people').textContent === '222');
    release();
    await p.waitForTimeout(400);
    check('a late answer to an older request does not replace the newer one', await p.textContent('#n-people') === '222', await p.textContent('#n-people'));

    // Only the tab that shows is drawn; a row that says the same keeps its element.
    await p.click('nav.tabs a[data-tab="people"]');
    await p.waitForSelector('#people tr.person');
    await p.click('nav.tabs a[data-tab="errors"]');
    const mark = () => p.evaluate(() => { for (const tr of document.querySelectorAll('#people tr.person')) tr.kept = true; });
    const rows = () => p.evaluate(() => [...document.querySelectorAll('#people tr.person')].map((tr) => `${tr.querySelector('.who .main').textContent} ${tr.kept ? 'kept' : 'new'} ${tr.querySelector('[data-label="Played"]').textContent}`));
    await mark();
    const before = await rows();
    mode = { hold: null, change: (d) => { d.totals.people = 333; d.people.find((x) => x.email === 'free@example.com').seconds += 7200; return d; } };
    await p.click('#refresh');
    await p.waitForFunction(() => document.getElementById('n-people').textContent === '333');
    check('news while another tab shows: the tab\'s count changes, People is not drawn', JSON.stringify(await rows()) === JSON.stringify(before), JSON.stringify(await rows()));
    await p.click('nav.tabs a[data-tab="people"]');
    await p.waitForFunction(() => /2\.0 h/.test(document.querySelector('#people').textContent));
    const after = await rows();
    check('People, when its tab opens: the row that changed is new, the others are the elements they were',
      after.filter((r) => /new/.test(r)).length === 1 && /free@example\.com new 2\.0 h/.test(after.find((r) => /new/.test(r))) && after.length === before.length, JSON.stringify(after));
    // A row whose place changes (the person seen last goes to the top): it moves, the others stay the elements they were.
    await mark();
    const lastOne = (await rows()).at(-1).split(' ')[0], firstOne = (await rows())[0].split(' ')[0];   // the first one's hours change too, in its place
    mode = { hold: null, change: (d) => { d.totals.people = 334; const x = d.people.find((q) => q.email === lastOne); x.last = Date.now() + 5000; x.seconds += 7200;
      d.people.find((q) => q.email === 'free@example.com').seconds += 7200;      // as it was in the step before
      d.people.find((q) => q.email === firstOne).seconds += 36000; return d; } };
    await p.evaluate(() => { window.put = 0; new MutationObserver((l) => { for (const m of l) window.put += m.addedNodes.length; }).observe(document.getElementById('people'), { childList: true }); });
    await p.click('#refresh');
    await p.waitForFunction(() => document.getElementById('n-people').textContent === '334');
    const moved = await rows();
    check('People: only the row that moved and the row that changed are put into the table', await p.evaluate(() => window.put) === 2, `${await p.evaluate(() => window.put)} rows put in`);
    check('People: a person seen just now moves to the top; the rows in between keep their elements, in their order',
      moved.length === after.length && moved[0].startsWith(`${lastOne} new`) && moved[1].startsWith(`${firstOne} new`) && moved.slice(2).every((r) => /kept/.test(r))
      && JSON.stringify(moved.slice(1).map((r) => r.split(' ')[0])) === JSON.stringify(after.slice(0, -1).map((r) => r.split(' ')[0])), JSON.stringify(moved));
    // Nothing changed: the server says so (304), and nothing is drawn again.
    mode = { hold: null, change: null };
    await p.click('#refresh');
    await p.waitForFunction(() => !/^33[34]$/.test(document.getElementById('n-people').textContent));
    await mark();
    const sameBefore = n.same;
    await p.click('#refresh');
    await p.waitForTimeout(500);
    check('a refresh with no news: the server answers 304 and every row stays', n.same === sameBefore + 1 && (await rows()).every((r) => /kept/.test(r)), `304s ${n.same - sameBefore}, ${JSON.stringify(await rows())}`);

    // Members: an account id typed into a row's Link box stays through a refresh with news.
    await p.click('nav.tabs a[data-tab="members"]');
    await p.locator('#view-members [data-link-id]').first().fill('g:7100002');
    mode = { hold: null, change: (d) => { d.totals.people = 444; d.people[0].seconds += 60; return d; } };
    await p.click('#refresh');
    await p.waitForFunction(() => document.getElementById('n-people').textContent === '444');
    await p.waitForTimeout(300);
    check('Members: what the admin typed in a Link box stays through a refresh', await p.locator('#view-members [data-link-id]').first().inputValue() === 'g:7100002',
      await p.locator('#view-members [data-link-id]').first().inputValue().catch((e) => e.message));
    mode = { hold: null, change: null };

    // A report opened, closed, and another opened while the first is still coming: the box shows the second.
    let first = true, letFirst;
    const firstHeld = new Promise((r) => { letFirst = r; });
    await c.route('**/api/admin/report?key=*', async (route) => {
      const mine = first; first = false;
      if (mine) await firstHeld;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ at: new Date().toISOString(), id: 'a:unknown', browser: 'b', engine: 'e',
        message: mine ? 'first' : 'second', log: [mine ? 'the log of the first report' : 'the log of the second report'] }) }).catch(() => {});
    });
    await p.click('nav.tabs a[data-tab="errors"]');
    await p.locator('#reports tr.rep').nth(0).locator('button[data-report]').click();
    await p.waitForSelector('#report-dialog[open]');
    await p.click('#report-x');
    await p.locator('#reports tr.rep').nth(1).locator('button[data-report]').click();
    await p.waitForFunction(() => /the log of the second report/.test(document.getElementById('report').textContent));
    letFirst();
    await p.waitForTimeout(400);
    check('the report box shows the report that is open, not an earlier one whose file came later', /the log of the second report/.test(await p.textContent('#report')), (await p.textContent('#report')).slice(0, 200));
    await p.click('#report-x');

    // A report's state set while an answer of the statistics is on its way (asked before the change, so it still
    // says Open): the report stays as the admin set it. (The owner, 12 December 2026: set to Ask Claude, "still
    // visible like it's not". In production that answer took most of a minute, so nearly every change met one.)
    {
      const openRow = (text) => p.locator('#reports tr.rep', { hasText: text });
      const chipN = async (k) => (await p.locator(`#err-states [data-es="${k}"] .n`).textContent()).trim();
      let hand;
      mode = { late: new Promise((r) => { hand = r; }) };
      await p.click('#refresh');
      await p.waitForTimeout(300);
      await openRow('No id here').locator('select[data-state]').selectOption('claude');
      await p.waitForFunction(() => ![...document.querySelectorAll('#reports tr.rep')].some((tr) => /No id here/.test(tr.textContent)));
      mode = { hold: null, change: null };
      hand();
      await p.waitForTimeout(500);
      check('a state set while an older answer is on its way stays set: the report leaves Open and counts under Ask Claude',
        await openRow('No id here').count() === 0 && await chipN('claude') === '1', `in Open: ${await openRow('No id here').count()}, Ask Claude ${await chipN('claude')}`);
      await p.click('#err-states [data-es="claude"]');
      check('and it shows under Ask Claude, with that state chosen', await openRow('No id here').locator('select[data-state]').inputValue().catch(() => 'not there') === 'claude');
      // Several reports at once: tick them (or all that show), choose a state, Set state.
      await p.click('#err-states [data-es="all"]');
      const tick = (text) => openRow(text).locator('input[data-pick]');
      check('no selection: no bar', await p.locator('#err-picked').isHidden() && await p.locator('#reports input[data-pick]').count() === 2);
      await tick('No id here').check();
      check('one report ticked: the bar counts it', (await p.textContent('#pick-count')).trim() === '1 selected' && await p.locator('#err-picked').isVisible(), await p.textContent('#pick-count'));
      mode = { hold: null, change: (d) => { d.totals.people = 666; d.reports[0].browser = 'Another browser'; return d; } };
      await p.click('#refresh');
      await p.waitForFunction(() => document.getElementById('n-people').textContent === '666');
      await p.waitForTimeout(200);
      mode = { hold: null, change: null };
      check('the selection stays through a refresh with news', await tick('No id here').isChecked() && !(await tick('The game stopped at the start').isChecked())
        && (await p.textContent('#pick-count')).trim() === '1 selected', await p.textContent('#pick-count'));
      check('Select all: half ticked shows as such', await p.evaluate(() => document.getElementById('pick-all').indeterminate));
      await p.click('#pick-shown');
      check('Select all shown (the bar\'s button, for a phone, which has no table head)', await tick('The game stopped at the start').isChecked() && await p.isChecked('#pick-all'));
      await p.uncheck('#pick-all');
      await tick('No id here').check();
      await p.check('#pick-all');
      check('Select all the reports shown', await tick('The game stopped at the start').isChecked() && (await p.textContent('#pick-count')).trim() === '2 selected', await p.textContent('#pick-count'));
      // The server refuses once: said, and the reports stay ticked.
      let refuse = true;
      await c.route('**/api/admin/errors', async (route) => {
        if (route.request().method() === 'PUT' && refuse) { refuse = false; await route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"the states could not be read; try again"}' }); } else await route.continue();
      });
      await p.selectOption('#pick-state', 'fixed');
      await p.click('#pick-set');
      await p.waitForSelector('#pick-msg:not([hidden])');
      check('not saved: the page says how many and why, and the reports stay ticked', /^0 reports set to Fixed\. 2 not saved: the states could not be read/.test(await p.textContent('#pick-msg'))
        && (await p.textContent('#pick-count')).trim() === '2 selected', await p.textContent('#pick-msg'));
      await p.click('#pick-set');
      await p.waitForFunction(() => /^2 reports set to Fixed\.$/.test(document.getElementById('pick-msg').textContent));
      const fixed = await (await fetch(`${BASE}/api/admin/errors`, { headers: auth })).json();
      check('Set state: every ticked report has it, on the server and in the list; the selection is done',
        fixed.reports.length === 2 && fixed.reports.every((r) => r.state === 'fixed') && await p.locator('#err-picked').isHidden()
        && (await p.locator('#reports select[data-state]').evaluateAll((l) => l.map((x) => x.value))).join() === 'fixed,fixed' && await chipN('fixed') === '2',
        `${JSON.stringify(fixed.reports.map((r) => r.state))}, Fixed chip ${await chipN('fixed')}`);
      await p.check('#pick-all');
      await p.click('#pick-clear');
      check('Clear selection', await p.locator('#err-picked').isHidden() && await p.locator('#reports input[data-pick]:checked').count() === 0);
      await p.check('#pick-all');
      await p.selectOption('#pick-state', 'open');
      await p.click('#pick-set');
      await p.waitForFunction(() => /^2 reports set to Open\.$/.test(document.getElementById('pick-msg').textContent));
      await p.click('#err-states [data-es="open"]');
      check('back to Open, both', await p.locator('#reports tr.rep').count() === 2);
    }
    await p.close();

    // A server that takes longer than a minute to answer: the page has one request for the statistics at a time (a
    // request is given up after 45 s, the next minute asks again); before, each minute's request went on top of the
    // last, each a full read of the store.
    const q = await c.newPage();
    await q.clock.install();
    await q.goto(`${BASE}/admin#overview`);
    await q.waitForSelector('#view-overview .chart');
    const live = { open: 0, most: 0, asked: 0 };
    const isStats = (r) => r.url().includes('/api/admin/stats');
    q.on('request', (r) => { if (isStats(r)) { live.asked++; live.open++; live.most = Math.max(live.most, live.open); } });
    q.on('requestfinished', (r) => { if (isStats(r)) live.open--; });
    q.on('requestfailed', (r) => { if (isStats(r)) live.open--; });
    let done;
    mode = { hold: new Promise((r) => { done = r; }), change: null };
    for (let i = 0; i < 3; i++) { await q.clock.runFor(60e3); await q.waitForTimeout(150); }
    check('a slow server: one request for the statistics at a time', live.most === 1 && live.asked === 3, `${live.asked} asked, ${live.most} at once`);
    check('a slow server: the page says the figures are from before', /Not refreshed/.test(await q.textContent('#oops')), await q.textContent('#oops'));
    done();
    mode = { hold: null, change: null };
    await q.clock.runFor(60e3);
    await q.waitForTimeout(400);
    check('and once it answers again, the page is refreshed', live.asked === 4 && await q.textContent('#oops') === '', `${live.asked} asked; ${await q.textContent('#oops')}`);

    // An answer that stalls in its body (the headers came, the rest never does): the request is given up after a
    // while, and the next minute's refresh asks again and draws what it gets.
    const z = await c.newPage();
    await z.clock.install();
    await z.addInitScript(() => {
      const real = window.fetch;
      window.stall = false; window.stalled = 0;
      window.fetch = (url, opts = {}) => {
        if (!window.stall || !String(url).includes('/api/admin/stats')) return real(url, opts);
        window.stalled++;
        const body = new ReadableStream({ start(ctl) { ctl.enqueue(new TextEncoder().encode('{"at":')); opts.signal?.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError'))); } });
        return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
      };
    });
    await z.goto(`${BASE}/admin#overview`);
    await z.waitForSelector('#view-overview .chart');
    await z.evaluate(() => { window.stall = true; });
    await z.clock.runFor(60e3);
    await z.waitForTimeout(150);
    check('a stalled answer: the minute\'s refresh got it', await z.evaluate(() => window.stalled) === 1, String(await z.evaluate(() => window.stalled)));
    mode = { hold: null, change: (d) => { d.totals.people = 555; return d; } };
    await z.evaluate(() => { window.stall = false; });
    await z.clock.runFor(60e3);
    await z.waitForTimeout(400);
    const said = await z.textContent('#oops');
    await z.clock.runFor(60e3);
    await z.waitForTimeout(400);
    check('a stalled answer is given up, and the next refresh asks again and draws', await z.textContent('#n-people') === '555', `people ${await z.textContent('#n-people')}; said: ${said}`);
    mode = { hold: null, change: null };
    await c.close();
  }

  // Errors: Chrome's crash report of a tab (POST /api/crash, stats.mjs crash) joined to the sudden-stop report of the
  // same visit, and the counts by reason.
  {
    const c = await browser.newContext({ extraHTTPHeaders: auth });
    const a = await c.newPage();
    const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
    const crash = await fetch(`${BASE}/api/crash`, { method: 'POST', headers: { 'content-type': 'application/reports+json' },
      body: JSON.stringify([{ age: 60000, type: 'crash', url: `${BASE}/`, user_agent: UA, body: { reason: 'oom', is_top_level: true, visibility_state: 'visible' } }]) });
    check('Errors: Chrome\'s crash report taken', crash.status === 204, String(crash.status));
    await fetch(`${BASE}/api/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cm': '1', 'user-agent': UA },
      body: JSON.stringify({ anon: '11111111-2222-4333-8444-0000000000ab', message: 'sudden stop: the last visit stopped while in the game (crash check)', where: 'sudden stop',
        log: ['page: the last visit was last alive 1 min ago, 9 min after it began loading; its last log lines:'] }) });
    await a.goto(`${BASE}/admin#errors`);
    await a.reload();
    await a.waitForSelector('#reports [data-chrome-said]');
    const said = (await a.locator('#reports tr.rep', { hasText: 'crash check' }).locator('[data-chrome-said]').textContent()).trim();
    check('Errors: the sudden stop names a Chrome crash near that time (a match, review C184)', said === 'A Chrome crash on the same browser near that time: out of memory, the tab was on screen', said);
    const counts = (await a.textContent('#crash-counts')).replace(/\s+/g, ' ');
    check('Errors: the counts of Chrome\'s reports by reason', await a.isVisible('#crash-panel') && /Crash, out of memory ×1/.test(counts), counts);
    await shot(a, 'errors-crash');
    await c.close();
  }

  // ---- The game page: an early database (the demo library's newest, early for three days). ----
  google.user = { sub: '7100002', email: 'free@example.com', email_verified: true, name: 'Free' };
  const pctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const p = await pctx.newPage();
  p.on('pageerror', (e) => check('no page error on the game page', false, e.message));
  await p.goto(`${BASE}/auth/google/start?mode=page`);
  await p.waitForSelector('#go');
  await p.click('#go');
  await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
  const openSets = async () => {
    await p.click('#saves-open');
    await p.click('#saves .tabs [data-tab="sets"]');
    await p.waitForSelector('#sets-lib tr + tr', { timeout: 20000 });
  };
  await openSets();
  const lockedRow = p.locator('#sets-lib tr', { hasText: early.name });
  const locked = (await lockedRow.textContent()).replace(/\s+/g, ' ');
  check('a free player: the early database shows, with its day, and no Get', /Club Legends have it now · everyone from/.test(locked)
    && /Become a Club Legend/.test(locked) && await lockedRow.locator('button[data-lib-get]').count() === 0, locked);
  check('the other databases are as before', await p.locator('#sets-lib button[data-lib-get]').count() === 2);
  await shot(p, 'locked');
  const giveLevel = (id, level) => fetch(`${BASE}/api/admin/cloud`, { method: 'POST', body: JSON.stringify({ id, level }), headers: { ...auth, 'content-type': 'application/json', 'x-cm': '1' } });
  // A Squad Player first (Membership: the row stays locked), then a Club Legend while the dialog is open: the row
  // unlocks without a reload, though Membership was on already.
  await giveLevel('g:7100002', 'squad');
  await p.evaluate(() => new BroadcastChannel('cm-account').postMessage({ ok: true }));
  await p.waitForTimeout(2500);
  check('a Squad Player: the early database stays locked', await lockedRow.locator('button[data-lib-get]').count() === 0);
  await giveLevel('g:7100002', 'legend');
  await p.evaluate(() => new BroadcastChannel('cm-account').postMessage({ ok: true }));
  await p.waitForSelector(`#sets-lib tr:has-text("${early.name}") button[data-lib-get]`, { timeout: 20000 });
  const open = (await lockedRow.textContent()).replace(/\s+/g, ' ');
  check('a Club Legend: Get, and the Early access badge', /Early access/.test(open) && !/everyone from/.test(open), open);
  await shot(p, 'legend');
  await lockedRow.locator('button[data-lib-get]').click();
  await p.waitForFunction((name) => new RegExp(`${name} is here`).test(document.getElementById('sets-note').textContent), early.name, { timeout: 30000 });
  check('a Club Legend gets the early database', true);
  await p.click('#saves-close').catch(() => p.keyboard.press('Escape'));
  await p.click('#account-open');
  const dialog = (await p.innerText('#account-body')).replace(/\s+/g, ' ');
  check('the account dialog names the level', /Club Legend: early access/.test(dialog), dialog.slice(0, 200));
  await pctx.close();

  // Joining from the locked row: Become a Club Legend opens the membership page, and the page asks again by itself
  // until the player is one (here an admin's gift stands for Buy Me a Coffee's notification).
  await account('7100003', 'joiner@example.com');
  google.user = { sub: '7100003', email: 'joiner@example.com', email_verified: true, name: 'Joiner' };
  const jctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const j = await jctx.newPage();
  await j.goto(`${BASE}/auth/google/start?mode=page`);
  await j.waitForSelector('#go');
  await j.click('#go');
  await j.waitForFunction(() => window.__fake, null, { timeout: 30000 });
  await j.click('#saves-open');
  await j.click('#saves .tabs [data-tab="sets"]');
  await j.waitForSelector('#sets-lib .early-join', { timeout: 20000 });
  const [popup] = await Promise.all([jctx.waitForEvent('page').catch(() => null), j.click('#sets-lib .early-join')]);
  await popup?.close().catch(() => {});
  await giveLevel('g:7100003', 'legend');
  const unlocked = await j.waitForSelector(`#sets-lib tr:has-text("${early.name}") button[data-lib-get]`, { timeout: 30000 }).then(() => true, () => false);
  check('joined from Become a Club Legend: the row unlocks without a reload', unlocked);
  await jctx.close();
  // ---- An account that sends no statistics: listed in People, found with the search, given a level there ----
  {
    const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, extraHTTPHeaders: auth });
    const a = await c.newPage();
    a.on('dialog', (d) => d.accept());
    await a.goto(`${BASE}/admin#people`);
    await a.waitForSelector('#people tr.person');
    check('no separate find-by-email form: People lists every account', await a.locator('#find-form, #find-email').count() === 0);
    // A filter that leaves the match out (a Free account, Club Legend chosen): the search offers All in one click.
    await a.click('#kinds [data-kind="legend"]');
    await a.fill('#filter', 'QUIET@example.com');
    const quietRow = a.locator('#people tr.person', { hasText: 'quiet@example.com' });
    await a.waitForSelector('#people [data-show-all]', { timeout: 10000 }).catch(() => {});
    check('a filter that hides the match: the search says so and offers All', await quietRow.count() === 0
      && /1 more match .*QUIET@example\.com.* in All/.test(await a.textContent('#people')), (await a.textContent('#people')).slice(0, 200));
    await a.click('#people [data-show-all]');
    await quietRow.waitFor({ timeout: 10000 }).catch(() => {});
    check('one click: All, and the match is there, marked as having no play recorded', await quietRow.count() === 1 && /no play recorded/.test(await quietRow.textContent())
      && await a.getAttribute('#kinds [data-kind="all"]', 'aria-pressed') === 'true', await quietRow.count() ? await quietRow.textContent() : 'not listed');
    await quietRow.click();
    const quietDetail = await a.locator('#people tr.detail').textContent().catch(() => '');
    check('its detail: sign-up and last sign-in, "No play statistics recorded"', /Signed up/.test(quietDetail) && /Last sign-in/.test(quietDetail)
      && /No play statistics recorded/.test(quietDetail) && !/said No/.test(quietDetail) && !/visits/.test(quietDetail), quietDetail.slice(0, 200));
    await quietRow.locator('[data-give-level="legend"]').click();
    await a.waitForFunction(() => /quiet@example\.com[\s\S]*Club Legend · gift/.test(document.getElementById('people').textContent), null, { timeout: 10000 }).catch(() => {});
    check('Give Club Legend on its row: the account has the gift', /Club Legend · gift/.test(await quietRow.textContent()), (await quietRow.textContent()).slice(0, 160));
    await c.close();
  }
  // ---- The preview (preview.js, features.js 'preview', the Club Legends' for good): Settings, Account offers it while one
  // runs; the preview site's box for a player who is no Club Legend. /api/me and files.json are played by routes. ----
  {
    const preview = { url: 'https://preview.cm0102.app', game: '9.9.9', since: '2026-12-08T10:00:00.000Z' };
    const offer = { price: '$5 a month', free: false, url: 'https://example.com/membership' };
    const user = (level) => ({ email: `${level}@example.com`, name: level, level, cloud: false, admin: false });
    const mes = {
      legend: { auth: true, offer, maxSaves: 3, early: { legend: true, features: {} }, preview, user: user('legend') },
      squad: { auth: true, offer, maxSaves: 3, early: { legend: false, features: {} }, preview, user: user('squad') },
      out: { auth: true, user: null, offer, maxSaves: 3, early: { legend: false, features: {} }, preview },
      none: { auth: true, offer, maxSaves: 3, early: { legend: true, features: {} }, user: user('legend') },
    };
    const accountTab = async (me, files = null) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
      if (files) await c.route('**/files.json', (r) => r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify(files) }));
      const pg = await c.newPage();
      pg.on('pageerror', (e) => check('no page error (preview)', false, e.message));
      await pg.goto(BASE);
      return { c, pg };
    };
    for (const [who, me] of Object.entries(mes)) {
      const { c, pg } = await accountTab(me);
      await pg.waitForSelector('#account-open:not([hidden])');
      await pg.click('#account-open');
      await pg.waitForTimeout(300);
      const box = pg.locator('#account-preview');
      const text = (await box.textContent()).replace(/\s+/g, ' ').trim(), hidden = await box.isHidden();
      if (who === 'legend') {
        check('the preview, a Club Legend: Open the preview with its address, the release and the Early access badge',
          !hidden && await box.locator('a#preview-open[href="https://preview.cm0102.app"]').count() === 1 && /9\.9\.9/.test(text) && /Early access/.test(text), text);
        await shot(pg, 'preview-legend');
      } else if (who === 'squad') {
        check('the preview, a Squad Player: the locked line with Become a Club Legend, no link to the preview',
          !hidden && /Club Legends play the next update \(9\.9\.9\) first/.test(text) && /Become a Club Legend/.test(text)
          && await box.locator('#preview-open').count() === 0 && await box.locator('[data-early-signin]').count() === 0, text);
      } else if (who === 'out') {
        check('the preview, signed out: the locked line with Sign in', !hidden && await box.locator('[data-early-signin]').count() === 1
          && await box.locator('#preview-open').count() === 0, text);
      } else {
        check('no preview runs: nothing in its place', hidden && text === '', text);
      }
      await c.close();
    }
    // A cloud save made on the preview (a newer release): Saved games says it stays in the cloud; it is not brought here.
    {
      const me = { ...mes.legend, user: { ...user('legend'), cloud: true, cloudFrom: 'given' } };
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
      let fetched = 0;
      await c.route('**/api/saves**', (r) => {
        const u = new URL(r.request().url());
        if (u.pathname === '/api/saves') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ saves: [{ name: 'Career.sav', etag: '"P1"', size: 10, rawSize: 9000, saved: Date.now(), game: '9.9.9', newer: true },
          { name: 'Gone.sav', etag: '"P2"', size: 10, rawSize: 9000, saved: Date.now(), game: '9.9.8', newer: true, withdrawn: true }], unsent: [], maxSaves: 30, store: 's1' }) });
        if (u.searchParams.get('file') === '1') return r.fulfill({ contentType: 'application/gzip', body: gzipSync(Buffer.from('a save of the preview')) });
        if (u.pathname.startsWith('/api/saves/')) fetched++;
        return r.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      });
      await c.route('**/api/tactics**', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ tactics: [], etag: null }) }));
      const pg = await c.newPage();
      await pg.goto(BASE);
      await pg.waitForSelector('#go');
      await pg.click('#go');
      await pg.waitForFunction(() => window.__fake, null, { timeout: 30000 });
      await pg.click('#saves-open');
      await pg.waitForTimeout(500);
      const line = (await pg.locator('#saves-elsewhere [data-newer]').first().textContent().catch(() => '')) ?? '';
      check('Saved games: a cloud save made on the preview stays in the cloud, said so, and never comes here',
        /Career\.sav was made on the preview \(9\.9\.9\)/.test(line) && fetched === 0, `${line} (fetched ${fetched})`);
      const gone = (await pg.locator('#saves-elsewhere [data-newer]').nth(1).textContent().catch(() => '')) ?? '';
      check('Saved games: a save of a withdrawn preview says the preview has ended and to download it (review C29)',
        /Gone\.sav was made on the preview \(9\.9\.8\), which has ended/.test(gone), gone);
      const [download] = await Promise.all([pg.waitForEvent('download', { timeout: 10000 }).catch(() => null),
        pg.locator('#saves-elsewhere [data-newer-download="1"]').click()]);
      check('Saved games: its Download gives the .sav file, unpacked', download?.suggestedFilename() === 'Gone.sav'
        && readFileSync(await download.path(), 'utf8') === 'a save of the preview', download?.suggestedFilename() ?? 'no download');
      await shot(pg, 'preview-held');
      await c.close();
    }
    // The owner's beta (a preview of the main site's release, admins only): a Club Legend gets its own box, no game.
    {
      const { c, pg } = await accountTab(mes.legend, { error: 'the preview is for admins now', preview: true, for: 'admins', signedIn: true, main: 'https://cm0102.app' });
      await pg.waitForSelector('[data-preview="gate"]', { timeout: 20000 });
      const gate = (await pg.textContent('#overlay')).replace(/\s+/g, ' ');
      check('the preview for admins only (the owner\'s beta): a Club Legend is told so, with the way back, and no game',
        /a test version of the site, for admins only/.test(gate) && !/for Club Legends/.test(gate)
        && await pg.locator('a#preview-main').count() === 1 && !await pg.evaluate(() => Boolean(window.__fake)), gate.slice(0, 200));
      await c.close();
    }
    for (const signedIn of [false, true]) {
      const { c, pg } = await accountTab(mes.out, { error: 'the preview is for Club Legends', preview: true, signedIn, main: 'https://cm0102.app' });
      await pg.waitForSelector('[data-preview="gate"]', { timeout: 20000 });
      const gate = (await pg.textContent('#overlay')).replace(/\s+/g, ' ');
      check(`the preview site, ${signedIn ? 'signed in, no Club Legend' : 'signed out'}: its box, the way back${signedIn ? '' : ' and Sign in'}`,
        /for Club Legends/.test(gate) && await pg.locator('a#preview-main[href="https://cm0102.app"]').count() === 1
        && await pg.locator('#preview-signin').count() === (signedIn ? 0 : 1) && !await pg.evaluate(() => Boolean(window.__fake)), gate.slice(0, 200));
      if (!signedIn) {
        await pg.click('#preview-signin');
        check('the preview site: Sign in opens the account', await pg.locator('#account').evaluate((d) => d.open));
        await shot(pg, 'preview-gate');
      }
      await c.close();
    }
  }

  // ---- Which release the site runs: Help names it from files.json `game` (the release this tab loaded), and the
  // preview site says Beta in the bar. Information, not a feature: no key in features.js. ----
  {
    const page = async (change, { status = 200 } = {}) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      await c.route('**/files.json', async (r) => {
        const j = await (await r.fetch()).json();
        return r.fulfill({ status, contentType: 'application/json', body: JSON.stringify(change(j)) });
      });
      const pg = await c.newPage();
      pg.on('pageerror', (e) => check('no page error (release in Help)', false, e.message));
      await pg.goto(BASE);
      await pg.waitForFunction(() => document.getElementById('go') || document.querySelector('[data-preview="gate"]'), null, { timeout: 20000 });
      const help = async () => {
        await pg.evaluate(() => document.getElementById('help').showModal());
        const el = pg.locator('#help-version');
        const text = (await el.isVisible()) ? (await el.textContent()).replace(/\s+/g, ' ').trim() : '';
        await pg.evaluate(() => document.getElementById('help').close());
        return text;
      };
      return { c, pg, help, beta: () => pg.locator('#bar #beta').isVisible() };
    };
    let v = await page((j) => j);
    const mainText = await v.help();
    check('Help names the release the site runs, from files.json: Bosman Edition 0.8.1, no build id',
      /^Bosman Edition 0\.8\.1$/.test(mainText.replace(/^.*?(Bosman Edition)/, '$1')) && /Bosman Edition 0\.8\.1/.test(mainText), mainText);
    check('the main site: no Beta in the bar', !(await v.beta()) && await v.pg.locator('#beta').count() <= 1);
    await shot(v.pg, 'release-help');
    await v.c.close();
    v = await page((j) => ({ ...j, game: '0.9.0' }));
    check('Help follows files.json: another release, its number', /Bosman Edition 0\.9\.0/.test(await v.help()));
    await v.c.close();
    v = await page((j) => ({ ...j, game: null }));
    check('no release known: Help says nothing of it', (await v.help()) === '' && await v.pg.locator('#help-version').isHidden());
    await v.c.close();
    v = await page((j) => ({ ...j, channel: 'preview', game: '0.9.0' }));
    check('the preview site: Beta in the bar', await v.beta(), await v.pg.textContent('#bar'));
    check('the preview site: Help names its release', /Bosman Edition 0\.9\.0/.test(await v.help()));
    await shot(v.pg, 'release-beta');
    await v.c.close();
    v = await page(() => ({ error: 'the preview is for Club Legends', preview: true, for: 'legends', signedIn: false, main: 'https://cm0102.app' }), { status: 403 });
    check('the preview site\'s box for a player it is not for: Beta in the bar too', await v.beta());
    await v.c.close();
  }

  // ---- Replay the start (the owner's beta): on the preview, for an admin only, Help replays the first start as a
  // returning player (What's new with the latest release, before the start box) or as a new player (no panel, the tour
  // once the game runs). The server's shown never changes, nor the saves or settings. ----
  {
    const LATEST = (await import('../news.js')).NEWS[0].id;
    const replayPage = async ({ admin, preview }) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 } });
      const me = { auth: true, offer: { price: '$5 a month', free: false, url: 'https://example.com/m' }, maxSaves: 30,
        early: { legend: true, features: {}, opened: {} },
        user: { email: 'owner@example.com', name: 'owner', level: 'legend', cloud: false, admin, stats: false, shown: { news: LATEST, tour: true } } };
      const posted = [];
      await c.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
      await c.route('**/api/draw', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ on: false }) }));
      await c.route('**/api/account/shown', (r) => { posted.push(r.request().postData()); r.fulfill({ contentType: 'application/json', body: JSON.stringify({ shown: me.user.shown }) }); });
      await c.route('**/files.json', async (r) => {
        const j = await (await r.fetch()).json();
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify(preview ? { ...j, channel: 'preview' } : j) });
      });
      await c.addInitScript(() => { if (!localStorage.getItem('cm0102-pinch-zoom')) localStorage.setItem('cm0102-pinch-zoom', 'kept'); localStorage.setItem('cm0102-stats', 'off'); });
      const pg = await c.newPage();
      pg.on('pageerror', (e) => check('no page error (replay the start)', false, e.message));
      pg.on('dialog', (d) => d.accept().catch(() => {}));                // leaving a game in play: the page asks
      await pg.goto(BASE);
      await pg.waitForFunction(() => document.getElementById('go') || document.getElementById('whatsnew')?.open, null, { timeout: 20000 });
      await pg.waitForTimeout(500);
      const control = async () => {
        await pg.evaluate(() => document.getElementById('help').showModal());
        const shown = await pg.locator('#help-replay').isVisible();
        if (!shown) await pg.evaluate(() => document.getElementById('help').close());
        return shown;
      };
      return { c, pg, posted, control };
    };
    for (const [what, opts] of [['the main site, an admin', { admin: true, preview: false }], ['the preview, not an admin', { admin: false, preview: true }]]) {
      const r = await replayPage(opts);
      check(`replay the start: none on ${what}`, !(await r.control()) && await r.pg.locator('#replay-returning').isHidden());
      await r.c.close();
    }
    const r = await replayPage({ admin: true, preview: true });
    check('replay the start: the preview, an admin: in Help, with both ways', await r.control()
      && await r.pg.locator('#replay-returning').isVisible() && await r.pg.locator('#replay-new').isVisible());
    await shot(r.pg, 'replay-control');
    await Promise.all([r.pg.waitForNavigation(), r.pg.click('#replay-returning')]);
    const panel = await r.pg.waitForFunction(() => document.getElementById('whatsnew')?.open, null, { timeout: 15000 }).then(() => true, () => false);
    check('replay as a returning player: What\'s new with the latest release, before the start box',
      panel && !(await r.pg.locator('#go').isVisible()) && /Updated/.test(await r.pg.textContent('#whatsnew-body')));
    await r.pg.click('#whatsnew-ok');
    await r.pg.waitForSelector('#go', { timeout: 15000 });
    await r.pg.waitForTimeout(800);
    check('replay as a returning player: the start box after Got it, and nothing sent to the server', r.posted.length === 0, JSON.stringify(r.posted));
    // As a returning player who reloads: the game, and no tour (they saw it, here or on the account) (review C50).
    await r.pg.click('#go');
    await r.pg.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    const returningTour = await r.pg.waitForSelector('#tour', { timeout: 6000 }).then(() => true, () => false);
    check('replay as a returning player: no tour once the game runs, as a returning player who reloads', !returningTour);
    await r.control();
    await Promise.all([r.pg.waitForNavigation(), r.pg.click('#replay-new')]);
    // The game files are in this browser now: the start box may be skipped, as it is for any player then.
    await r.pg.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    await r.pg.waitForTimeout(1000);
    check('replay as a new player: no What\'s new', !(await r.pg.evaluate(() => document.getElementById('whatsnew').open)));
    if (await r.pg.locator('#go').isVisible().catch(() => false)) await r.pg.click('#go');
    await r.pg.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    const tourOn = await r.pg.waitForSelector('#tour', { timeout: 15000 }).then(() => true, () => false);
    check('replay as a new player: the tour once the game runs', tourOn);
    await r.pg.locator('#tour').evaluate((el) => el.querySelector('button[id^="tour-skip"], #tour-skip, #tour-close')?.click()).catch(() => {});
    await r.pg.waitForTimeout(800);
    check('replay the start: the server\'s shown never sent (it stays the latest), settings kept',
      r.posted.length === 0 && (await r.pg.evaluate(() => localStorage.getItem('cm0102-pinch-zoom'))) === 'kept', JSON.stringify(r.posted));
    await r.pg.reload();
    await r.pg.waitForFunction(() => document.getElementById('go') || window.__fake || document.getElementById('whatsnew')?.open, null, { timeout: 30000 });
    await r.pg.waitForTimeout(1500);
    check('replay the start: one visit only; the next is as usual (no panel: the account saw the latest)',
      !(await r.pg.evaluate(() => document.getElementById('whatsnew').open)));
    await r.c.close();
  }
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'early check: all ok' : 'early check: FAILED');
process.exit(ok ? 0 : 1);
