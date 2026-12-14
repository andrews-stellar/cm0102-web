// The browser check of the Season review (review.js, career.js, the Saved games row of saves.js): the page with the
// stand-in engine, two saves in the user folder (one with a career of two seasons, one with none), Saved games, the
// dimmed button and its line, the ⋯ menu, a season's review, its picture, Squad Hub's button, and the locked line for a
// player who has it not yet (early access). On a computer and a phone.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/review-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { fakeDataSet } from './fakes.mjs';
import { careerSave } from './career-fake.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;

const tmp = mkdtempSync(join(tmpdir(), 'cm0102-review-check-'));
const game = join(tmp, 'game'), build = join(tmp, 'build-web');
mkdirSync(join(game, 'Data'), { recursive: true });
mkdirSync(join(build, 'seasons'), { recursive: true });
const exe = Buffer.from('MZ the game');
writeFileSync(join(game, 'cm0102.exe'), exe);
const sha = (b) => createHash('sha256').update(b).digest('hex');
let manifest = `${sha(exe)}\t${exe.length}\tcm0102.exe\n`;
for (const [name, bytes] of Object.entries(fakeDataSet())) {
  writeFileSync(join(game, 'Data', name), bytes);
  manifest += `${sha(bytes)}\t${bytes.length}\tData/${name}\n`;
}
writeFileSync(join(tmp, 'manifest.tsv'), manifest);
for (const t of ['rules', 'names', 'clubs', 'club_records']) writeFileSync(join(build, 'seasons', `${t}.tsv`), 'x\n');
copyFileSync(join(HERE, 'fake-emscripten.js'), join(build, 'cm0102_recomp.js'));
writeFileSync(join(build, 'cm0102_recomp.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
writeFileSync(join(build, 'CMakeCache.txt'), 'CM0102_WEB_SUSPEND:STRING=asyncify\n');
const server = createApp({ gameDir: game, buildDir: build, manifestPath: join(tmp, 'manifest.tsv') });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const browser = await chromium.launch();
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `review-${name}.png`) }); } };
const withCareer = await careerSave(), without = await careerSave({ withCareer: false });
const OFFER = { price: '$5 a month', free: false, coffee: true, url: 'https://example.com/coffee' };
const LATER = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

async function pageWith(ctx, me) {
  await ctx.unroute('**/api/me').catch(() => {});
  await ctx.route('**/api/me', (r) => (me ? r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }) : r.abort()));
  const p = await ctx.newPage(), errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(BASE);
  // The start box shows while game files are to be fetched; a later visit of the same browser starts at once.
  await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 })
    .catch(async (e) => { await shot(p, 'start-stuck'); throw new Error(`${e.message} ${errors.join(' | ')}`); });
  if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
  await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
  await p.evaluate(([a, b]) => {
    window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a));
    window.Module.FS.writeFile('/user/New game 2001-07-14.sav', new Uint8Array(b));
  }, [Array.from(withCareer), Array.from(without)]);
  return { p, errors };
}

const JUVE_ROW = '#saves-list tr:has-text("Juventus 2002-05-30.sav")', NEW_ROW = '#saves-list tr:has-text("New game 2001-07-14.sav")';

try {
  for (const [label, viewport, touch] of [['computer', { width: 1280, height: 820 }, false], ['phone', { width: 400, height: 820 }, true]]) {
    const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: SHOTS ? 2 : 1, acceptDownloads: true,
      permissions: ['clipboard-read', 'clipboard-write'] });
    const { p, errors } = await pageWith(ctx, null);
    // Eight more saves with no career (ten with New game and Harbour City), newest, so the first look at Saved games
    // reads them while a ⋯ menu is open:
    // each one learnt dims its own button only, and the open menu and the focus in it stay.
    await p.evaluate((b) => { for (let k = 0; k < 8; k++) window.Module.FS.writeFile(`/user/Copy ${k}.sav`, new Uint8Array(b)); }, Array.from(without));
    // Each file read 150 ms slower meanwhile: the reads are still going when the menu opens.
    await p.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      window.__read = read;
      Blob.prototype.arrayBuffer = function slow() { return new Promise((r) => setTimeout(r, 150)).then(() => read.call(this)); };
    });
    await p.click('#saves-open');
    await p.click(`${JUVE_ROW} button[data-more]`);
    const dimAtOpen = await p.$$eval('#saves-list button[data-review].dim', (bs) => bs.length);
    await p.waitForFunction(() => document.querySelectorAll('#saves-list button[data-review].dim').length >= 10, null, { timeout: 60000 });
    await p.evaluate(() => { Blob.prototype.arrayBuffer = window.__read; });
    const kept = await p.evaluate(() => {
      const row = [...document.querySelectorAll('#saves-list tr')].find((tr) => tr.cells[0]?.textContent === 'Juventus 2002-05-30.sav');
      return { open: Boolean(row?.querySelector('.menu:not([hidden])')), focus: Boolean(row?.querySelector('.menu')?.contains(document.activeElement)) };
    });
    check(`${label}: saves read while a ⋯ menu is open leave it open, the focus in it`, kept.open && kept.focus && dimAtOpen < 10,
      `${JSON.stringify(kept)}, dimmed when it opened: ${dimAtOpen} of 10`);
    await p.keyboard.press('Escape');
    await p.waitForSelector(`${NEW_ROW} button[data-review].dim`, { timeout: 15000 });
    const row = await p.$$eval(`${JUVE_ROW} td.acts .btns > button, ${JUVE_ROW} td.acts .btns > .more > button`, (bs) => bs.map((b) => (b.matches('[data-more]') ? b.textContent.trim() : b.getAttribute('aria-label') ?? b.textContent.trim())));
    check(`${label}: a save's row is Play, Season review, Download and ⋯`, row.join('|') === 'Play|Season review|Download|⋯', row.join('|'));
    const heights = await p.$$eval(`${JUVE_ROW} td.acts .btns button:not(.menu button)`, (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
    const tops = await p.$$eval(`${JUVE_ROW} td.acts .btns button:not(.menu button)`, (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    check(`${label}: the row's buttons are one height on one line`, new Set(heights).size === 1 && new Set(tops).size === 1, `${heights} ${tops}`);
    check(`${label}: a save with a finished season: Season review is not dimmed`, !(await p.$(`${JUVE_ROW} button[data-review].dim`)));
    await p.click(`${NEW_ROW} button[data-review]`, { force: true });   // aria-disabled: Playwright waits for it otherwise
    check(`${label}: a save with none: dimmed, and a press says why`, /No finished season yet/.test(await p.textContent('#saves-note'))
      && !(await p.isVisible('#review[open]')));
    // The ⋯ menu: Edit in Squad Hub, then Delete in red; Escape closes it.
    await p.click(`${JUVE_ROW} button[data-more]`);
    const items = await p.$$eval(`${JUVE_ROW} .menu:not([hidden]) button`, (bs) => bs.map((b) => `${b.textContent}${b.classList.contains('danger') ? '!' : ''}`));
    check(`${label}: ⋯ opens Edit in Squad Hub, Download for the PC game and Delete, last and in red`,
      items.join('|') === 'Edit in Squad Hub|Download for the PC game (without the Bosman Edition)|Delete!', items.join('|'));
    await shot(p, `${label}-saves`);
    await p.keyboard.press('Escape');
    check(`${label}: Escape closes the menu, not the dialog`, (await p.$$(`${JUVE_ROW} .menu:not([hidden])`)).length === 0 && await p.isVisible('#saves[open]'));
    // The review: the seasons, newest first, then one.
    await p.click(`${JUVE_ROW} button[data-review]`);
    await p.waitForSelector('#review[open] .rv-seasons li', { timeout: 15000 });
    const seasons = await p.$$eval('#review .rv-seasons li .rv-year', (s) => s.map((x) => x.textContent));
    check(`${label}: the seasons, newest first`, seasons.join() === '2002/03,2001/02', seasons.join());
    await shot(p, `${label}-seasons`);
    await p.click('#review [data-review-year="2001"]');
    await p.waitForSelector('#review .rv-facts');
    const text = await p.textContent('#review-body');
    check(`${label}: the review: club, trophy, table, top scorer, player of the season, signing, win and defeat`,
      ['Juventus 2001/02', 'Serie A', 'Alessandro Del Piero, 20 goals', 'Gianluigi Buffon, 8.50', 'Biggest signing', 'Biggest win4–0Serie A', 'Worst defeat1–2Serie A',
        '3 games: 1 won, 1 drawn, 1 lost', '1st, 78 points'].every((w) => text.includes(w)), text.replace(/\s+/g, ' ').slice(0, 600));
    check(`${label}: the club's row is marked in the table`, (await p.textContent('#review .rv-table tr.me')).includes('Juventus'));
    await shot(p, `${label}-review`);
    await p.click('#review [data-review-picture]');
    await p.waitForSelector('#review .rv-picture canvas');
    const size = await p.$eval('#review .rv-picture canvas', (c) => [c.width, c.height]);
    check(`${label}: the picture is 1200 x 675`, size.join('x') === '1200x675', size.join('x'));
    const said = await p.textContent('#review-text');
    check(`${label}: the text with the picture: the story, the top scorer, a challenge and the site's address`,
      ['🏆 Champions! Juventus won the Serie A 2001/02 with 78 points.', '⚽ Alessandro Del Piero scored 20 goals.', 'Can you do better?', 'https://cm0102.app']
        .every((w) => said.includes(w)), said);
    // Share, as a song from Spotify: the text with the season's link (shares.mjs; played here), whose preview is the
    // picture. First without a link (the server has no accounts here): a computer saves the picture and copies the text.
    if (!touch) {
      const download = p.waitForEvent('download', { timeout: 8000 }).catch(() => null);
      await p.click('#review [data-review-share]');
      const file = await download;
      await p.waitForFunction(() => /Picture saved and text copied/.test(document.body.textContent), null, { timeout: 5000 }).catch(() => {});
      const copied = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
      check(`${label}: without a link, Share saves the picture and copies the text`, file?.suggestedFilename() === 'Juventus 2001-02.png'
        && copied.includes('https://cm0102.app') && /Picture saved and text copied/.test(await p.textContent('body')), `${file?.suggestedFilename()} ${copied.slice(0, 40)}`);
    }
    // With a link: the page sends the picture (a JPEG) with its title and text, and shares the text with the link.
    const posted = [];
    await ctx.route('**/api/shares?*', async (r) => {
      const q = new URL(r.request().url()).searchParams, body = r.request().postDataBuffer();
      posted.push({ title: q.get('title'), text: q.get('text'), lang: q.get('lang'), jpeg: body?.[0] === 0xff && body?.[1] === 0xd8, size: body?.length ?? 0 });
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'a1b2c3d4e5f60718', url: 'https://cm0102.app/s/a1b2c3d4e5f60718' }) });
    });
    const LINK = 'https://cm0102.app/s/a1b2c3d4e5f60718';
    if (touch) await p.evaluate(() => { window.__shared = []; navigator.share = async (d) => { window.__shared.push(d); }; });
    await p.click('#review [data-review-share]');
    await p.waitForFunction((l) => document.getElementById('review-text')?.textContent.includes(l), LINK, { timeout: 8000 }).catch(() => {});
    check(`${label}: Share sends the picture as a JPEG with the title and the text`, posted.length === 1 && posted[0].jpeg && posted[0].size > 20000
      && posted[0].title === 'Champions! Juventus 2001/02' && posted[0].text.startsWith('🏆 Champions! Juventus') && posted[0].lang === 'en',
      JSON.stringify(posted.map((x) => ({ ...x, text: x.text?.slice(0, 30) }))));
    if (touch) {
      const shared = await p.evaluate(() => window.__shared);
      check(`${label}: the share sheet gets the text with the link, no file`, shared.length === 1 && shared[0].text.endsWith(LINK) && !shared[0].files
        && shared[0].text.includes('⚽ Alessandro Del Piero scored 20 goals.'), JSON.stringify(shared).slice(0, 200));
    } else {
      // One message at a time, each its own time (ui.js): this one follows "Picture saved and text copied" (6 s).
      await p.waitForFunction(() => /Text and link copied/.test(document.body.textContent), null, { timeout: 12000 }).catch(() => {});
      const clip = await p.evaluate(async () => {
        const items = await navigator.clipboard.read();
        return { types: items.flatMap((i) => i.types), text: await (await items[0].getType('text/plain')).text() };
      });
      check(`${label}: Share copies the text with the link (no picture: the link brings it), and says so`, clip.types.join() === 'text/plain'
        && clip.text.endsWith(LINK) && clip.text.startsWith('🏆 Champions!') && /Text and link copied/.test(await p.textContent('body')), JSON.stringify(clip).slice(0, 200));
    }
    check(`${label}: the text on the page has the link, and Copy text copies it`, (await p.textContent('#review-text')).endsWith(LINK));
    await p.click('#review [data-review-share]');                  // again: the same link, not a second upload
    await p.waitForTimeout(300);
    check(`${label}: a second Share uses the same link`, posted.length === 1, `${posted.length} uploads`);
    // The save replaced under the same name (a newer save of the game): its season gets a link of its own.
    const reopen = async () => {
      await p.click('#review-close');
      await p.evaluate((a) => window.Module.FS.writeFile('/user/Juventus 2002-05-30.sav', new Uint8Array(a)), Array.from(withCareer));
      if (!(await p.isVisible('#saves[open]'))) await p.click('#saves-open');
      await p.waitForSelector(`${JUVE_ROW} button[data-review]:not(.dim)`, { timeout: 15000 });
      await p.click(`${JUVE_ROW} button[data-review]`);
      await p.waitForSelector('#review[open] [data-review-year="2001"]', { timeout: 15000 });
      await p.click('#review [data-review-year="2001"]');
      await p.click('#review [data-review-picture]');
      await p.waitForSelector('#review .rv-picture canvas');
    };
    if (touch) await p.evaluate(() => { window.__shared = []; });
    await reopen();
    await p.click('#review [data-review-share]');
    await p.waitForFunction(() => /\/s\//.test(document.getElementById('review-text')?.textContent ?? ''), null, { timeout: 8000 }).catch(() => {});
    check(`${label}: a save replaced under the same name: a new link, not the old one`, posted.length === 2, `${posted.length} uploads`);
    // A slow link, and the player goes back before it comes: nothing is shared or said for a review left.
    await reopen();
    if (touch) await p.evaluate(() => { window.__shared = []; });
    await p.evaluate(() => document.querySelectorAll('.toast, #toast').forEach((e) => e.remove()));
    await ctx.unroute('**/api/shares?*');
    await ctx.route('**/api/shares?*', async (r) => {
      posted.push({});
      await new Promise((ok) => setTimeout(ok, 1500));
      await r.fulfill({ contentType: 'application/json', body: JSON.stringify({ id: 'ffffffffffff0001', url: 'https://cm0102.app/s/ffffffffffff0001' }) });
    });
    const toastsBefore = await p.evaluate(() => (document.body.innerText.match(/Text and link copied/g) ?? []).length);
    if (!touch) await p.evaluate(() => navigator.clipboard.writeText('before the share'));
    await p.click('#review [data-review-share]');
    await p.click('#review [data-review-back="review"]');
    await p.waitForTimeout(2500);
    const after = await p.evaluate(async () => ({ copied: (document.body.innerText.match(/Text and link copied/g) ?? []).length, shared: window.__shared?.length ?? 0,
      view: Boolean(document.querySelector('#review .rv-facts')), clip: await navigator.clipboard.readText().catch(() => '') }));
    // R3 of the review of 5 December: on a computer the clipboard is written at the press, its text as the link comes;
    // a link that comes after the player left leaves the clipboard as it was.
    check(`${label}: a link that comes after the player left is not used`, posted.length === 3 && after.view && after.shared === 0 && after.copied <= toastsBefore
      && (touch || after.clip === 'before the share'), JSON.stringify({ ...after, toastsBefore, posted: posted.length }));
    await ctx.unroute('**/api/shares?*');
    const overflow = await p.evaluate(() => document.getElementById('review').scrollWidth - document.getElementById('review').clientWidth);
    check(`${label}: the review fits the window's width`, overflow <= 1, `${overflow}`);
    await shot(p, `${label}-picture`);
    await p.click('#review-close');
    // Closed while the save is still being read (its first read made 1.5 s slower here): the read is dropped
    // when it ends, and nothing is drawn into the closed dialog.
    await p.click('#saves-open');
    await p.evaluate(() => {
      const read = Blob.prototype.arrayBuffer;
      window.__slowRead = read;
      let first = true;                                // the first read waits 1.5 s, the rest go as usual
      Blob.prototype.arrayBuffer = function slow() {
        const wait = first ? 1500 : 0; first = false;
        return new Promise((r) => setTimeout(r, wait)).then(() => read.call(this));
      };
    });
    await p.click(`${JUVE_ROW} button[data-review]`);
    await p.click('#review-close');
    await p.waitForTimeout(4000);
    await p.evaluate(() => { Blob.prototype.arrayBuffer = window.__slowRead; });
    check(`${label}: a review closed while it read stays closed, and the late read draws nothing`, !(await p.isVisible('#review[open]'))
      && !(await p.$('#review .rv-seasons, #review .bad')) && /Reading the saved game/.test(await p.textContent('#review-body')));
    // Squad Hub: the button in its head opens the same review.
    await p.click('#saves-open');
    await p.click(`${JUVE_ROW} button[data-more]`);
    await p.click(`${JUVE_ROW} button[data-edit]`);
    await p.waitForSelector('#editor[open] .ed-row');
    check(`${label}: Squad Hub's head has Season review while a save is open`, await p.isVisible('#editor-review'));
    await p.click('#editor-review');
    await p.waitForSelector('#review[open] .rv-seasons li', { timeout: 15000 });
    check(`${label}: from Squad Hub, the same seasons`, (await p.$$('#review .rv-seasons li')).length === 2);
    await p.click('#review-close');
    await p.click('#editor-close');
    check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
  // Early access: a player who has it not yet sees the locked line; a Club Legend the badge.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const { p } = await pageWith(ctx, { auth: true, user: { email: 'free@example.com', cloud: false }, offer: OFFER, maxSaves: 30, early: { legend: false, features: { 'season-review': LATER } } });
  await p.click('#saves-open');
  await p.click(`${JUVE_ROW} button[data-review]`);
  await p.waitForSelector('#review[open] .early-locked');
  check('a player who has it not yet: the locked line, no review', /everyone from/.test(await p.textContent('#review-body')) && !(await p.$('#review .rv-seasons')));
  await shot(p, 'locked');
  await ctx.close();
  // Signed out: the locked line offers Sign in.
  const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const { p: p3 } = await pageWith(ctx3, { auth: true, user: null, offer: OFFER, early: { legend: false, features: { 'season-review': LATER } } });
  await p3.click('#saves-open');
  await p3.click(`${JUVE_ROW} button[data-review]`);
  await p3.waitForSelector('#review[open] .early-locked');
  check('signed out: the locked line with Sign in, no review', Boolean(await p3.$('#review [data-early-signin]')) && !(await p3.$('#review .rv-seasons')));
  await ctx3.close();
  const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 820 } });
  const { p: p2 } = await pageWith(ctx2, { auth: true, user: { email: 'legend@example.com', cloud: false, level: 'legend' }, offer: OFFER, maxSaves: 30, early: { legend: true, features: { 'season-review': LATER } } });
  await p2.click('#saves-open');
  await p2.click(`${JUVE_ROW} button[data-review]`);
  await p2.waitForSelector('#review[open] .rv-seasons li', { timeout: 15000 });
  check('a Club Legend: the review, with the Early access badge', Boolean(await p2.$('#review-title .early-badge')));
  await ctx2.close();
  // Download for the PC game (pcsave.js, features.js 'plain-pc-download'): from a save's ⋯ menu, a copy whose merged
  // fixtures part is split into one part a year (the plain game's), beside a Download that stays byte for byte the save.
  const members = (bytes) => {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), out = [];
    for (let k = 0; k < dv.getInt32(8, true); k++) {
      const o = 12 + k * 0x10c;
      out.push(Buffer.from(bytes.subarray(o + 8, o + 0x10c)).toString('latin1').split('\0')[0]);
    }
    return out;
  };
  const pcPage = async (me) => {
    const c = await browser.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true });
    const { p: pp, errors } = await pageWith(c, me);
    await pp.click('#saves-open');
    await pp.click(`${JUVE_ROW} button[data-more]`);
    return { c, pp, errors };
  };
  const fileOf = async (dl) => readFileSync(await dl.path());
  {
    const { c, pp, errors } = await pcPage(null);
    const item = await pp.$(`${JUVE_ROW} .menu:not([hidden]) button[data-pc]`);
    check('open: a save\'s ⋯ has Download for the PC game, no badge', Boolean(item) && !(await item.$('.early-badge')));
    const dl = pp.waitForEvent('download', { timeout: 15000 });
    await item.click();
    const got = await dl, bytes = await fileOf(got), names = members(bytes);
    check('open: the copy is named "<save> PC.sav"', got.suggestedFilename() === 'Juventus 2002-05-30 PC.sav', got.suggestedFilename());
    check('open: the copy has a fixtures part a year and no merged part', ['fixtures_2001.tmp', 'fixtures_2002.tmp', 'fixtures_2003.tmp'].every((n) => names.includes(n))
      && !names.some((n) => n.endsWith('.parts')), names.join(', '));
    await pp.waitForFunction(() => /for the PC game without the Bosman Edition/.test(document.getElementById('saves-note').textContent), null, { timeout: 5000 }).catch(() => {});
    check('open: Saved games says what the copy is for', /for the PC game without the Bosman Edition/.test(await pp.textContent('#saves-note')));
    await shot(pp, 'pc-open');
    const dl2 = pp.waitForEvent('download', { timeout: 15000 });
    await pp.click(`${JUVE_ROW} button[data-kind="save"]`);
    const plain = await fileOf(await dl2);
    check('open: Download still gives the save byte for byte (its merged part with it)', plain.equals(Buffer.from(withCareer)) && members(plain).includes('fixtures_#.tmp.parts'));
    check('open: no page errors', errors.length === 0, errors.join(' | '));
    await c.close();
  }
  {
    const { c, pp } = await pcPage({ auth: true, user: { email: 'legend@example.com', cloud: false, level: 'legend' }, offer: OFFER, maxSaves: 30, early: { legend: true, features: { 'plain-pc-download': LATER } } });
    check('a Club Legend: Download for the PC game with the Early access badge', Boolean(await pp.$(`${JUVE_ROW} .menu:not([hidden]) button[data-pc] .early-badge`)));
    await shot(pp, 'pc-legend');
    await c.close();
  }
  {
    const { c, pp } = await pcPage({ auth: true, user: { email: 'free@example.com', cloud: false }, offer: OFFER, maxSaves: 30, early: { legend: false, features: { 'plain-pc-download': LATER } } });
    const downloads = [];
    pp.on('download', (d) => downloads.push(d));
    const locked = await pp.$(`${JUVE_ROW} .menu:not([hidden]) .pc-locked`);
    check('a player who has it not yet: the locked line in the ⋯ menu, no button', Boolean(locked) && /everyone from/.test(await locked.textContent())
      && !(await pp.$(`${JUVE_ROW} button[data-pc]`)));
    await shot(pp, 'pc-locked');
    await locked.click();
    await pp.waitForTimeout(500);
    check('a player who has it not yet: a press makes nothing', downloads.length === 0, `${downloads.length} downloads`);
    await c.close();
  }
  {
    const { c, pp } = await pcPage({ auth: true, user: null, offer: OFFER, early: { legend: false, features: { 'plain-pc-download': LATER } } });
    check('signed out: the locked line with Sign in', Boolean(await pp.$(`${JUVE_ROW} .menu:not([hidden]) .pc-locked [data-early-signin]`)) && !(await pp.$(`${JUVE_ROW} button[data-pc]`)));
    await c.close();
  }
  // German, Dutch, French and Spanish (the longest labels) on a small phone (360 px; CI's fonts are wider than a
  // desktop's): the row's buttons one height on one line, ⋯ with them, the review and its picture inside the width.
  for (const code of ['de', 'nl', 'fr', 'es']) {
    const c = await browser.newContext({ viewport: { width: 360, height: 820 }, hasTouch: true, isMobile: true, deviceScaleFactor: SHOTS ? 2 : 1 });
    await c.addInitScript((l) => { try { localStorage.setItem('cm0102-lang', l); } catch { /* none */ } }, code);
    const { p: lp, errors } = await pageWith(c, null);
    await lp.click('#saves-open');
    await lp.waitForSelector(`${JUVE_ROW} button[data-review]`);
    const hs = await lp.$$eval(`${JUVE_ROW} td.acts .btns button:not(.menu button)`, (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().height)));
    const ts = await lp.$$eval(`${JUVE_ROW} td.acts .btns button:not(.menu button)`, (bs) => bs.map((b) => Math.round(b.getBoundingClientRect().top)));
    const inside = await lp.$eval(`${JUVE_ROW} td.acts`, (td) => [...td.querySelectorAll('.btns button:not(.menu button)')]
      .every((b) => b.getBoundingClientRect().right <= td.getBoundingClientRect().right + 0.5));
    check(`${code}: the row's buttons are one height on one line, inside the row`, new Set(hs).size === 1 && new Set(ts).size === 1 && hs.length === 4 && inside, `${hs} ${ts} inside: ${inside}`);
    await shot(lp, `${code}-saves`);
    await lp.click(`${JUVE_ROW} button[data-review]`);
    await lp.waitForSelector('#review [data-review-year="2001"]', { timeout: 15000 });
    await lp.click('#review [data-review-year="2001"]');
    await lp.waitForSelector('#review .rv-facts');
    const wide = await lp.evaluate(() => { const d = document.getElementById('review'); return d.scrollWidth - d.clientWidth; });
    check(`${code}: the review fits the phone's width`, wide <= 1, `${wide}`);
    await shot(lp, `${code}-review`);
    await lp.click('#review [data-review-picture]');
    await lp.waitForSelector('#review .rv-picture canvas');
    await shot(lp, `${code}-picture`);
    check(`${code}: no page errors`, errors.length === 0, errors.join(' | '));
    await c.close();
  }
} catch (e) {
  check('the check ran', false, e.stack);
} finally {
  await browser.close();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(ok ? 'review check: all ok' : 'review check: FAILED');
process.exit(ok ? 0 : 1);
