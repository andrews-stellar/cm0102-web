// The browser check of the save editor (editor.js, savedit.js): the page with the stand-in engine, a small saved
// game in the game's format (fakes.mjs) in the user folder, Saved games, Edit, a search, a change, Save.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/editor-check.mjs [screenshot folder]
import { createRequire } from 'node:module';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { SaveGame } from '../savedit.js';
import { fakeDataSet, fakeSaveGame } from './fakes.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const SHOTS = process.argv[2] ? resolve(process.argv[2]) : null;

const tmp = mkdtempSync(join(tmpdir(), 'cm0102-editor-check-'));
const game = join(tmp, 'game'), build = join(tmp, 'build-web');
mkdirSync(join(game, 'Data'), { recursive: true });
mkdirSync(join(build, 'seasons'), { recursive: true });
const exe = Buffer.from('MZ the game');
writeFileSync(join(game, 'cm0102.exe'), exe);
// The game's own database: a small data set in its format, which a new data set copies.
const sha = (b) => createHash('sha256').update(b).digest('hex');
let manifest = `${sha(exe)}\t${exe.length}\tcm0102.exe\n`;
for (const [name, bytes] of Object.entries(fakeDataSet())) {
  writeFileSync(join(game, 'Data', name), bytes);
  manifest += `${sha(bytes)}\t${bytes.length}\tData/${name}\n`;
}
writeFileSync(join(tmp, 'manifest.tsv'), manifest);
const fakeStaffLength = fakeDataSet()['staff.dat'].length;
for (const t of ['rules', 'names', 'clubs', 'club_records']) writeFileSync(join(build, 'seasons', `${t}.tsv`), 'x\n');
copyFileSync(join(HERE, 'fake-emscripten.js'), join(build, 'cm0102_recomp.js'));
writeFileSync(join(build, 'cm0102_recomp.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
writeFileSync(join(build, 'CMakeCache.txt'), 'CM0102_WEB_SUSPEND:STRING=asyncify\n');
const server = createApp({ gameDir: game, buildDir: build, manifestPath: join(tmp, 'manifest.tsv') });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let ok = true;
// The phase of the visit mark's memory breadcrumb (breadcrumb.js): what a sudden-stop report would name.
const crumbPhase = (p) => p.evaluate(() => { try { return JSON.parse(localStorage.getItem('cm0102-visit'))?.crumb?.phase ?? null; } catch { return null; } });
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const browser = await chromium.launch();
const shot = async (page, name) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `editor-${name}.png`) }); } };
const save = await fakeSaveGame();
const fileOf = (page, path) => page.evaluate((p) => { try { return Array.from(window.Module.FS.readFile(p)); } catch { return null; } }, path);

// The data set editor: the Editor button, a new data set from the game's data, an edit, a new player, Save, Delete.
async function dataSets(p, label) {
  await p.click('#editor-open');
  await p.waitForSelector('#editor[open] #editor-new');
  check(`${label}: the Editor lists the saved games and offers a new data set`, (await p.$$('[data-open-save]')).length === 2);
  check(`${label}: on the Editor's start, no way back to it`, !(await p.isVisible('#editor-home-button')));
  check(`${label}: its name is Squad Hub, in the bar and as the title`, (await p.textContent('#editor-title')) === 'Squad Hub'
    && (await p.textContent('#editor-open')).trim() === 'Squad Hub');
  await p.fill('#editor-new-name', 'May 2026');
  await p.click('#editor-new');
  check(`${label}: a name with a month and year is refused`, /season/.test(await p.textContent('#editor-note')));
  await p.fill('#editor-new-name', 'Test set');
  await p.click('#editor-new');
  await p.waitForSelector('#editor .ed-row', { timeout: 30000 });
  check(`${label}: New data set copies the game's data and opens it`,
    (await p.$$eval('.ed-row b', (b) => b.map((x) => x.textContent))).join() === 'Gianluigi Buffon,Alessandro Del Piero,Mario Rossi' && await p.isVisible('#editor-add'));
  await p.fill('#editor-search', 'del piero');
  await p.waitForFunction(() => document.querySelectorAll('.ed-row').length === 1);
  await p.click('.ed-row');
  await p.waitForSelector('#editor-form [data-f="first"]');
  // The spec's point 3 (Create your own club): the editor says how a data set's player gets his level.
  check(`${label}: a data set player's form says CA sets his level, the attributes his shape`,
    /sets the level of his attributes from his current ability \(CA\)/.test(await p.textContent('#editor-form')));
  check(`${label}: a data set player has his names, nation, club and contract too`, (await p.inputValue('[data-f="first"]')) === 'Alessandro'
    && (await p.inputValue('[data-f="club"]')) === 'Juventus (Italy)' && (await p.inputValue('[data-f="Pace"]')) === '12');
  await p.fill('[data-f="Finishing"]', '20');
  await p.fill('[data-f="club"]', 'AC Milan (Italy)');
  await p.fill('[data-f="common"]', 'Pinturicchio');
  await p.press('[data-f="common"]', 'Tab');
  check(`${label}: a change counts when the field is left, with no Apply`, /^Applied/.test(await p.textContent('#editor-note')) && !(await p.$('#editor-apply')),
    await p.textContent('#editor-note'));
  check(`${label}: the Save button shows once there is a change`, await p.isVisible('#editor-save'));
  await p.click('#editor-add');
  await p.waitForSelector('#editor-form [data-f="first"]');
  await p.fill('[data-f="first"]', 'Marco');
  await p.fill('[data-f="second"]', 'Testa');
  await p.fill('[data-f="club"]', 'Juventus (Italy)');
  await p.fill('[data-f="Pace"]', '19');
  await p.fill('[data-f="ca"]', '150');
  await shot(p, 'new-player');
  await p.click('#editor-apply');
  check(`${label}: Add this player`, /^Added/.test(await p.textContent('#editor-note')), await p.textContent('#editor-note'));
  check(`${label}: two players changed`, (await p.textContent('#editor-save')) === 'Save the data set (2 changed)');
  await p.fill('[data-f="club"]', 'Atletico Nowhere');
  await p.press('[data-f="club"]', 'Tab');
  check(`${label}: a club that does not exist is refused`, /no club called/.test(await p.textContent('#editor-note')));
  await p.click('#editor-save');
  await p.waitForFunction(() => /^Saved:/.test(document.getElementById('editor-note').textContent), null, { timeout: 30000 });
  const back = await p.evaluate(async () => {
    const { DataSet, DATA_SET_FILES } = await import('/dataset.js');
    const FS = window.Module.FS, dir = '/user/Databases/Test set';
    const ds = new DataSet(Object.fromEntries(DATA_SET_FILES.map((f) => [f, FS.readFile(`${dir}/${f}`)])));
    return ds.players().map((x) => `${x.name}|${x.club}|${x.ca}`).sort();
  });
  check(`${label}: the data set's files hold the edit and the new player`,
    back.join() === 'Gianluigi Buffon|Juventus|187,Marco Testa|Juventus|150,Mario Rossi||60,Pinturicchio|AC Milan|183', back.join());
  const own = await p.evaluate(() => window.Module.FS.readFile('/game/Data/staff.dat').length);
  check(`${label}: the game's own data stays as it was`, own === fakeStaffLength, `${own}`);
  await shot(p, 'data-set');
  await p.click('#editor-home-button');
  await p.waitForSelector('[data-open-set="Test set"]');
  // The owner, 16 December 2026: data sets are managed in one place, Saved games, Databases. Squad Hub's home has no Delete,
  // and leads there with Open Databases.
  check(`${label}: Squad Hub's home has no Delete for a data set, and Open Databases`, !(await p.locator('[data-delete-set]').count()) && await p.isVisible('#editor-databases'));
  await p.click('#editor-databases');
  await p.waitForSelector('#saves[open] #sets-list');
  check(`${label}: Open Databases opens Saved games on the Databases tab`, await p.isVisible('#sets') && !(await p.locator('#editor[open]').count()));
  await p.click('#sets-list tr:has-text("Test set") button[data-more]');
  await p.click('#sets-list tr:has-text("Test set") [data-set-delete]');
  await p.waitForFunction(() => !/Test set/.test(document.getElementById('sets-list').textContent));
  check(`${label}: Delete (in Databases) takes the data set away`, !(await p.evaluate(() => { try { window.Module.FS.readdir('/user/Databases/Test set'); return true; } catch { return false; } })));
  await p.click('#saves-close');
}

// The data sets in Saved games: New, Use (with and without the runtime call), Download, Upload of a zip and of the
// 20 files, Delete.
async function setsPanel(p, label) {
  const { zipEntries } = await import('../zip.js');
  await p.click('#saves-open');
  await p.click('#saves .tabs [data-tab="sets"]');
  check(`${label}: Saved games has a Data sets section`, await p.isVisible('#sets') && /No data sets yet/.test(await p.textContent('#sets-list')));
  await p.click('#sets-new');
  await p.waitForSelector('#editor[open] #editor-new');
  await p.fill('#editor-new-name', 'Panel set');
  await p.click('#editor-new');
  await p.waitForSelector('#editor .ed-row', { timeout: 30000 });
  await p.click('#editor-close');
  await p.click('#saves-open');
  await p.click('#saves .tabs [data-tab="sets"]');
  await p.waitForSelector('#sets-list [data-set-use]');
  await p.click('#sets-list [data-set-use]');
  check(`${label}: Use asks the season; a copy of the game's data starts at 2001/02`, (await p.inputValue('#sets-season')) === '2001');
  await p.click('#sets-list [data-set-go]');
  const settings = await p.evaluate(() => { const t = window.Module.FS.readFile('/user/settings.txt'); return typeof t === 'string' ? t : new TextDecoder().decode(t); });
  check(`${label}: with an engine before the runtime call: the settings file, for the next start`,
    /database = folder:Panel set\n/.test(settings) && /season = 2001\/02\n/.test(settings) && /next start of this page/.test(await p.textContent('#sets-note')),
    JSON.stringify({ settings, note: await p.textContent('#sets-note') }));
  await p.evaluate(() => {
    const M = window.Module, old = M.ccall;
    M._rt_web_choose_data_set = () => 1;
    M.ccall = (n, r, t, a) => (n === 'rt_web_choose_data_set' ? ((window.__chosen = a), 1) : old(n, r, t, a));
  });
  await p.click('#sets-list [data-set-use]');
  await p.selectOption('#sets-season', '2025');
  await p.click('#sets-list [data-set-go]');
  check(`${label}: with the runtime call: chosen at once, in the season asked`, JSON.stringify(await p.evaluate(() => window.__chosen)) === '["Panel set",2025]'
    && /The next new game starts Panel set in 2025\/26/.test(await p.textContent('#sets-note')));
  const [download] = await Promise.all([p.waitForEvent('download'), p.click('#sets-list [data-set-download]')]);
  const zipPath = await download.path();
  const zip = new Uint8Array((await import('node:fs')).readFileSync(zipPath));
  const names = zipEntries(zip).map((e) => e.name);
  check(`${label}: Download gives a zip of the folder with its 20 files`, download.suggestedFilename() === 'Panel set.zip' && names.length === 20 && names.every((n) => n.startsWith('Panel set/')));
  await p.setInputFiles('#sets-file', { name: 'Panel set.zip', mimeType: 'application/zip', buffer: Buffer.from(zip) });
  await p.waitForFunction(() => /^Uploaded/.test(document.getElementById('sets-note').textContent), null, { timeout: 30000 });
  await p.evaluate(() => { window.prompt = () => 'Loose files'; });      // the name asked for the 20 files
  await p.setInputFiles('#sets-file', Object.entries(fakeDataSet()).map(([name, b]) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(b) })));
  await p.waitForFunction(() => /Uploaded Loose files/.test(document.getElementById('sets-note').textContent), null, { timeout: 30000 });
  const listed = await p.$$eval('#sets-list tr td:first-child', (t) => t.map((x) => x.textContent).filter((x) => x && !/Season/.test(x)));
  check(`${label}: Upload: a zip (a free name) and the 20 files (named)`, listed.join() === 'Loose files,Panel set,Panel set (2)', listed.join());
  await p.setInputFiles('#sets-file', { name: 'staff.dat', mimeType: 'application/octet-stream', buffer: Buffer.from(fakeDataSet()['staff.dat']) });
  check(`${label}: one database file alone is refused`, /go together/.test(await p.textContent('#sets-note')));
  await shot(p, 'sets');
  await p.click('#sets-list tr:has([data-set-delete="0"]) button[data-more]');   // Delete is in the row's ⋯ menu
  await p.click('#sets-list [data-set-delete="0"]');                   // the page's confirm: accepted by the check's handler
  await p.waitForFunction(() => !/Loose files/.test(document.getElementById('sets-list').textContent));
  check(`${label}: Delete`, !(await p.textContent('#sets-list')).includes('Loose files'));
  await p.click('#saves-close');
}

// A large data set on an iPhone while the game runs (bigset.js; the triage of 10 December 2026, 3d; the owner's C92): the
// page asks in its own box, with three ways: open it on its own (recommended: stores the user folder and loads the page
// again with the editor alone, the game's main not called), open it here anyway (beside the game, as before), or Cancel.
// Back to the game, or any later load, starts the game. A save being written finishes before the reload. Under the line
// (the 139,769-player set of the reports, a small one) or on another device: in place, nothing asked.
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const IPHONE = { userAgent: IPHONE_UA, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
async function bigSets() {
  const BIG = 'Big 2025', MID = 'Mid 2024';
  const sets = { big: fakeDataSet({ extra: 152479 - 3 }), mid: fakeDataSet({ extra: 139769 - 3 }), small: fakeDataSet() };
  const seed = {};
  for (const f of Object.keys(sets.big)) {
    seed[`/user/Databases/${BIG}/${f}`] = `/__bigset/big/${f}`;
    seed[`/user/Databases/${MID}/${f}`] = `/__bigset/mid/${f}`;
    seed[`/user/Databases/Small/${f}`] = `/__bigset/small/${f}`;
  }
  const open = async (opts, { saving = false } = {}) => {
    const ctx = await browser.newContext(opts);
    await ctx.route('**/__bigset/**', (route) => {
      const [, which, f] = /\/__bigset\/(\w+)\/(.+)$/.exec(new URL(route.request().url()).pathname);
      route.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(sets[which][decodeURIComponent(f)]) });
    });
    await ctx.addInitScript(([s, flag]) => { window.__userSeedUrls = s; window.__inGame = true; if (flag) window.__savingFlag = true; }, [seed, saving]);
    const p = await ctx.newPage();
    const errors = [], natives = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => { natives.push(d.message()); return d.accept(); });
    await p.goto(BASE);
    return { ctx, p, errors, natives };
  };
  // The start box shows while game files are to be fetched; a later load starts at once.
  const started = async (p, done) => {
    await p.waitForFunction(`document.getElementById('go') || (${done})`, null, { timeout: 60000 });
    if (await p.$('#go')) await p.click('#go');
    await p.waitForFunction(done, null, { timeout: 90000 });
  };
  const GAME = 'Boolean(window.__fake)', ALONE = "Boolean(document.querySelector('#editor[open] .ed-row'))";
  const flag = (p) => p.evaluate(() => sessionStorage.getItem('cm0102-editor-alone'));
  const loadedAt = (p) => p.evaluate(() => performance.timeOrigin);
  const reloaded = (p, t) => p.waitForFunction((x) => performance.timeOrigin !== x, t, { timeout: 30000 }).catch(() => {});
  const askOpen = (p) => p.isVisible('#bigset-ask');
  // The data set from Squad Hub's start; asked: the box is waited for (or, for a set that opens, its rows).
  const openSet = async (p, name, { asked = false } = {}) => {
    if (!(await p.isVisible('#editor'))) await p.click('#editor-open');
    else if (await p.isVisible('#editor-home-button')) await p.click('#editor-home-button');
    await p.click(`[data-open-set="${name}"]`);
    if (asked) await p.waitForSelector('#bigset-ask[open]', { timeout: 30000 });
    else await p.waitForFunction((n) => document.getElementById('editor-title').textContent === n && document.querySelector('#editor[open] .ed-row'), name, { timeout: 60000 });
  };

  // An iPhone: the box and its three ways; Cancel; under the line in place; here anyway; on its own; back to the game.
  let { ctx, p, errors, natives } = await open(IPHONE);
  await started(p, GAME);
  const first = await loadedAt(p);
  await openSet(p, BIG, { asked: true });
  const box = (await p.textContent('#bigset-ask')).replace(/\s+/g, ' ');
  const ways = await p.$$eval('#bigset-ask button', (b) => b.filter((x) => !x.hidden).map((x) => [x.id, x.textContent.trim(), x.classList.contains('primary')]));
  check('iPhone, big data set: the page\'s own box asks, in plain words, with the save first', natives.length === 0
    && box.includes(`${BIG} is a large data set (152,479 players)`) && /Save your game first/.test(box) && /Open it here anyway/.test(box), box);
  check('iPhone, big data set: three ways, on its own the recommended one', JSON.stringify(ways.map((w) => w[0]).sort()) === '["bigset-alone","bigset-cancel","bigset-here"]'
    && ways.find((w) => w[0] === 'bigset-alone')?.[2] === true && ways.find((w) => w[0] === 'bigset-here')?.[1] === 'Open it here anyway', JSON.stringify(ways));
  await shot(p, 'bigset-ask');
  await p.click('#bigset-cancel');
  await p.waitForTimeout(1000);
  check('iPhone, big data set, Cancel: no reload, no note, the data set not opened', !(await askOpen(p))
    && (await loadedAt(p)) === first && (await flag(p)) === null && (await p.textContent('#editor-title')) !== BIG);
  await openSet(p, MID);
  check('iPhone, a data set of 139,769 players (under the line): opens in place, nothing asked', !(await askOpen(p)) && (await p.textContent('#editor-title')) === MID);
  await openSet(p, 'Small');
  check('iPhone, small data set: opens in place, nothing asked', !(await askOpen(p)) && (await p.textContent('#editor-title')) === 'Small');
  await openSet(p, BIG, { asked: true });
  await p.click('#bigset-here');
  await p.waitForFunction((n) => document.getElementById('editor-title').textContent === n && document.querySelector('#editor[open] .ed-row'), BIG, { timeout: 60000 });
  check('iPhone, big data set, Open it here anyway: opens beside the game, as before (no reload, no note)', (await loadedAt(p)) === first
    && (await flag(p)) === null && (await p.$$('.ed-row')).length > 0 && Boolean(await p.evaluate(() => window.__fake)));
  await p.evaluate(() => { window.__slowStore = 1500; window.__mark = window.__syncLog.length; });
  await openSet(p, BIG, { asked: true });
  // No initial focus (the owner, 12 December 2026): the box itself has it, no button of it; Enter still means "on its own".
  check('iPhone, big data set: the box opens with no button focused (the box has the focus)', await p.evaluate(() => document.activeElement?.id === 'bigset-ask'));
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /Opening the editor on its own/.test(document.getElementById('overlay').textContent), null, { timeout: 5000 });
  const storing = await p.waitForFunction(() => window.__syncLog.slice(window.__mark).includes('store'), null, { timeout: 5000 }).then(() => true, () => false);
  check('iPhone, big data set, on its own: the user folder is being stored before the page loads again', storing && (await loadedAt(p)) === first);
  await reloaded(p, first);
  await started(p, ALONE);
  const alone = await p.evaluate(() => ({ main: window.__fakeAt ?? null, loads: window.__syncs.load, step: JSON.parse(localStorage.getItem('cm0102-visit') ?? 'null')?.step,
    log: document.getElementById('log').textContent }));
  check('the editor on its own: the data set open, the game\'s main not called', (await p.textContent('#editor-title')) === BIG && alone.main === null
    && (await p.$$('.ed-row')).length > 0, JSON.stringify({ main: alone.main }));
  check('the editor on its own: the user folder read as on any start, the note gone, Back to the game shown',
    alone.loads === 1 && (await flag(p)) === null && await p.isVisible('#editor-back-game'));
  check('the editor on its own: its step is named, and the reload is no sudden stop', alone.step === 'in the editor on its own'
    && !/stopped without the page closing/.test(alone.log) && /the editor on its own, for the data set Big 2025/.test(alone.log), alone.step);
  await shot(p, 'alone');
  // The owner, 16 December 2026: where Squad Hub is the only window, a data set keeps its Delete there.
  await p.click('#editor-home-button');
  check('the editor on its own: the data set list has Delete (no Databases here)', await p.locator('[data-delete-set]').count() > 0 && !(await p.locator('#editor-databases').count()));
  await p.click('#editor-close');
  check('the editor on its own, closed: a box with Back to the game and Squad Hub', await p.isVisible('#alone-back') && await p.isVisible('#alone-editor'));
  await shot(p, 'alone-closed');
  const aloneAt = await loadedAt(p);
  await p.click('#alone-back');
  await reloaded(p, aloneAt);
  await started(p, GAME);
  check('Back to the game: the game starts, the editor\'s button for it gone', Boolean(await p.evaluate(() => window.__fake)) && !(await p.isVisible('#editor-back-game')));
  check('iPhone: no page errors, no browser box', errors.length === 0 && natives.length === 0, `${errors.join('; ')} ${natives.join('; ')}`);
  await ctx.close();

  // A save being written when the player says on its own: the reload waits for it; a later load starts the game.
  ({ ctx, p, errors } = await open(IPHONE, { saving: true }));
  await started(p, GAME);
  const before = await loadedAt(p);
  await p.evaluate(() => { window.__saving = true; });
  await openSet(p, BIG, { asked: true });
  await p.click('#bigset-alone');
  await p.waitForTimeout(2500);
  check('a save being written: the page waits, it does not load again yet', (await loadedAt(p)) === before
    && /Opening the editor on its own/.test(await p.textContent('#overlay')));
  await p.evaluate(() => { window.__saving = false; });
  await reloaded(p, before);
  await started(p, ALONE);
  check('the save written, then the editor on its own', (await p.textContent('#editor-title')) === BIG);
  await p.reload();
  await started(p, GAME);
  check('a reload of the editor on its own starts the game (the note does not stay)', Boolean(await p.evaluate(() => window.__fake)) && (await flag(p)) === null);
  check('save waited: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();

  // A computer: the big data set opens in place, as before.
  ({ ctx, p, errors } = await open({ viewport: { width: 1280, height: 820 } }));
  await started(p, GAME);
  await openSet(p, BIG);
  check('a computer: the big data set opens in place, nothing asked', !(await askOpen(p)) && (await p.textContent('#editor-title')) === BIG);
  check('computer: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}

try {
  for (const [label, viewport, touch] of [['computer', { width: 1280, height: 820 }, false], ['phone', { width: 400, height: 820 }, true]]) {
    const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch });
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('dialog', (d) => d.accept());
    await p.goto(BASE);
    await p.click('#go');
    await p.waitForFunction(() => window.__fake, null, { timeout: 30000 });
    await p.evaluate((b) => window.Module.FS.writeFile('/user/Juventus 2001-07-29.sav', new Uint8Array(b)), Array.from(save));
    await p.click('#saves-open');
    const edits = await p.$$eval('#saves-list button[data-edit]', (bs) => bs.length);
    check(`${label}: Saved games has an Edit button for each save`, edits === 2, `${edits}`);
    await p.click('#saves-list tr:has-text("Juventus 2001-07-29.sav") button[data-more]');   // Edit is in the row's ⋯ menu
    await p.click('#saves-list tr:has-text("Juventus 2001-07-29.sav") button[data-edit]');
    await p.waitForSelector('#editor[open] .ed-row');
    check(`${label}: the breadcrumb's phase is "editor open" while a save is open`, (await crumbPhase(p)) === 'editor open', await crumbPhase(p));
    check(`${label}: an open save's title is its name`, (await p.textContent('#editor-title')) === 'Juventus 2001-07-29.sav'
      && (await p.textContent('#editor-home-button')).trim() === '← Squad Hub');
    check(`${label}: Edit opens the save, its players best first`, (await p.$$eval('.ed-row b', (b) => b.map((x) => x.textContent))).join() === 'Gianluigi Buffon,Alessandro Del Piero');
    if (!touch) {
      // No initial focus (the owner, 12 December 2026): the dialog itself has it, and its keys still work from there.
      const act = () => p.evaluate(() => ({ id: document.activeElement?.id, pane: document.querySelector('#editor [data-pane][aria-selected="true"]')?.dataset.pane }));
      check(`${label}: Squad Hub opens with no tab or field focused (the dialog has the focus)`, (await act()).id === 'editor', JSON.stringify(await act()));
      await p.keyboard.press('ArrowRight');
      let a = await act();
      check(`${label}: Right switches the tab with the dialog focused, and no tab takes the focus`, a.pane !== 'players' && a.id === 'editor', JSON.stringify(a));
      await p.keyboard.press('ArrowLeft');
      a = await act();
      check(`${label}: Left goes back to Players`, a.pane === 'players' && a.id === 'editor', JSON.stringify(a));
      await p.keyboard.type('del');
      check(`${label}: a letter typed with the dialog focused goes into the search`, (await p.inputValue('#editor-search')) === 'del', await p.inputValue('#editor-search'));
    }
    await p.fill('#editor-search', 'del pie');
    await p.waitForFunction(() => document.querySelectorAll('.ed-row').length === 1);
    await p.click('.ed-row');
    await p.waitForSelector('#editor-form [data-f="ca"]');
    check(`${label}: a saved game's player in GK's tabs: Details, Attributes, Personality`, (await p.$$eval('#editor-form [data-ftab]', (b) => b.map((x) => x.dataset.ftab))).join() === 'details,attributes,personality'
      && await p.isVisible('[data-f="ca"]') && !(await p.isVisible('[data-f="Pace"]')));
    check(`${label}: the player's fields: ability, positions, the attributes in groups, the hidden ones, details, reputation, personality`,
      (await p.inputValue('[data-f="ca"]')) === '181' && (await p.inputValue('[data-f="Pace"]')) === '15'
        && (await p.inputValue('[data-f="Determination"]')) === '16' && (await p.inputValue('[data-f="born"]')) === '1974-11-09'
        && (await p.$$('#editor-form section')).length === 10);
    if (touch) check('phone: the list gives way to the player, with a way back', !(await p.isVisible('#editor-search')) && await p.isVisible('.ed-back'));
    check(`${label}: no Save button before a change`, !(await p.isVisible('#editor-save')));
    await p.fill('[data-f="ca"]', '195');
    await p.fill('[data-f="born"]', '1982-03-01');
    await p.click('#editor-form [data-ftab="attributes"]');
    await p.fill('[data-f="Pace"]', '20');
    await p.fill('[data-f="Heading"]', '1');
    await p.press('[data-f="Heading"]', 'Tab');
    check(`${label}: a changed field is marked, and the focus moves on as in any form`, await p.$eval('[data-f="Pace"]', (i) => i.classList.contains('changed'))
      && await p.evaluate(() => document.activeElement?.closest?.('#editor-form') !== null && document.activeElement?.dataset?.f !== 'Heading'));
    check(`${label}: a value is coloured by its rating (Pace 20: high)`, await p.$eval('[data-f="Pace"]', (i) => i.dataset.band === 'high'));
    await shot(p, `${label}-form`);
    if (!touch) {      // a wheel or a trackpad over a number field scrolls the form; it never runs the value to 1 or 20
      await p.focus('[data-f="Pace"]');
      const at = await p.locator('[data-f="Pace"]').boundingBox();
      await p.mouse.move(at.x + at.width - 8, at.y + at.height / 2);
      for (let i = 0; i < 30; i++) await p.mouse.wheel(0, 40);
      await p.waitForTimeout(200);
      check(`${label}: the wheel over a number field leaves its value`, await p.inputValue('[data-f="Pace"]') === '20', await p.inputValue('[data-f="Pace"]'));
    }
    const note = await p.textContent('#editor-note');
    check(`${label}: a change tells what the game cannot show as asked`, /Heading shows \d+: with this ability the game cannot show it as asked/.test(note), note);
    // A phone's head has the short label, the full one as its title (the owner, 7 December 2026).
    check(`${label}: the Save button counts the changed players`, (await p.textContent('#editor-save')) === (touch ? 'Save (1)' : 'Save the game file (1 changed)')
      && (await p.getAttribute('#editor-save', 'title')) === 'Save the game file (1 changed)', await p.textContent('#editor-save'));
    await p.click('#editor-save');
    await p.waitForFunction(() => /^Saved:/.test(document.getElementById('editor-note').textContent));
    const written = await fileOf(p, '/user/Juventus 2001-07-29.sav');
    const g = new SaveGame(new Uint8Array(written));
    const f = g.read(g.search('del piero')[0].row);
    check(`${label}: the file in the user folder holds the change`, f.ca === 195 && f.attrs.Pace === 20 && f.born.year === 1982 && f.attrs.Heading > 1,
      `CA ${f.ca}, Pace ${f.attrs.Pace}, born ${f.born.year}, Heading ${f.attrs.Heading}`);
    const old = await fileOf(p, '/user/backups/Juventus 2001-07-29 (before edit).sav');
    check(`${label}: the save as it was is kept in backups`, old && Buffer.from(old).equals(Buffer.from(save)));
    check(`${label}: a save written leaves the breadcrumb's phase at "editor open"`, (await crumbPhase(p)) === 'editor open', await crumbPhase(p));
    await shot(p, `${label}-saved`);
    await p.keyboard.press('Escape');                 // the dialog's own close, not the Close button
    await p.waitForSelector('#editor:not([open])', { state: 'attached' });
    await p.waitForFunction(() => !/^editor/.test(JSON.parse(localStorage.getItem('cm0102-visit'))?.crumb?.phase ?? ''), null, { timeout: 3000 }).catch(() => {});   // the close event follows
    check(`${label}: Escape closes the editor and the breadcrumb no longer names it`, !/^editor/.test((await crumbPhase(p)) ?? ''), await crumbPhase(p));
    // The stand-in game's own save is not a real one: the editor says so.
    await p.click('#saves-open');
    await p.click('#saves-list tr:has-text("Harbour City") button[data-more]');   // Edit is in the row's ⋯ menu
    await p.click('#saves-list tr:has-text("Harbour City") button[data-edit]');
    await p.waitForFunction(() => /cannot be edited/.test(document.getElementById('editor-note').textContent));
    check(`${label}: a file that is not a full saved game is refused`, /cannot be edited/.test(await p.textContent('#editor-note')));
    await p.click('#editor-close');
    check(`${label}: the Close button too leaves no editor phase`, !/^editor/.test((await crumbPhase(p)) ?? ''), await crumbPhase(p));
    if (!touch) { await dataSets(p, label); await setsPanel(p, label); }
    check(`${label}: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  await bigSets();
} finally {
  await browser.close();
  server.close();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(ok ? 'editor check: all ok' : 'editor check: FAILED');
process.exit(ok ? 0 : 1);
