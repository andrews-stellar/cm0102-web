// The game ends after refusing a save (endtext.js): the page says the save cannot be loaded and what to do, not
// "an error of its own, send to the developer". Another error box before the end keeps that message.
// Needs Playwright: NODE_PATH=$(npm root -g) node web/test/end-check.mjs
import { createRequire } from 'node:module';
import { startDemoSite } from './demo-site.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const site = await startDemoSite();
const browser = await chromium.launch();
const REFUSED = ['recomp: the save /user/_outside/temp_save_file.sav has no season part and lacks 24 key competition names',
  'cm0102_recomp: the save C:\\\\temp_save_file.sav has renamed competitions but no season part, so the game does not load it.',
  'recomp: season box: Load Game: This save is incomplete. Load an earlier save.',
  'recomp: message box from 0x81c668: Error: v3.9.68 Setup..cpp 1044'];
// A plain save of a database too different from this game's (season.c load_game, key_comps_check 2).
const MODIFIED = ["recomp: the save /user/Career.sav has no season part and its database lacks 127 key ids (after 186 key competition names went to records of the same id): a database too different from this game's",
  "cm0102_recomp: the save C:\\\\Career.sav has a database too different from this game's, so the game does not load it.",
  "recomp: season box: Load Game: This save's database is too different from this game's to load it.",
  'recomp: message box from 0x81c668: Error: v3.9.68 Setup..cpp 1044'];
try {
  for (const [name, lines, want, not, refused] of [
    ['a refused save', REFUSED, /The save did not load.*temp_save_file\.sav cannot be loaded\. This save is incomplete: the game stopped while it was being written\..*Press Start again/s, /error of its own/, true],
    ['a save of a database too different', MODIFIED, /The save did not load.*Career\.sav cannot be loaded\. Its database is too different from this game's: load it in the program it was made with\./s, /error of its own|incomplete/, true],
    ['another error', ['recomp: message box from 0x5a1234: Error: v3.9.68 Match.cpp 99'], /error of its own: "v3\.9\.68 Match\.cpp 99"/, /did not load/, false],
  ]) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const p = await ctx.newPage();
    const reports = [];
    p.on('request', (r) => { if (r.url().endsWith('/api/report') && r.method() === 'POST') reports.push(r.postData()); });
    await p.goto(site.BASE);
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fakeEnd, null, { timeout: 30000 });
    await p.evaluate((l) => window.__fakeEnd(l, -1), lines);
    await p.waitForSelector('#fail-again', { timeout: 10000 }).catch(() => {});
    const text = (await p.textContent('#overlay')).replace(/\s+/g, ' ');
    check(`${name}: the page says so`, want.test(text) && !not.test(text), text.slice(0, 300));
    await p.waitForTimeout(800);
    check(refused ? `${name}: no error report sent, no Send to the developer, Start again there` : `${name}: the error report goes, Send to the developer there`,
      refused ? reports.filter((r) => /did not load|Setup/.test(r ?? '')).length === 0 && await p.locator('#fail-report').count() === 0 && await p.locator('#fail-again').count() === 1
        : reports.length > 0 && await p.locator('#fail-report').count() === 1, `${reports.length} reports`);
    await ctx.close();
  }
  // A guest who allowed the statistics (the vault's names, 8 December 2026): the automatic report of an error carries no
  // name of a save or a data set (privacy.html: "Without an account, no saved game and no name of one is sent"), only
  // counts and sizes; the report the player sends from the error box keeps the log as it is (they see and choose it).
  {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const p = await ctx.newPage();
    const auto = [], sent = [];
    p.on('request', (r) => {
      if (r.method() !== 'POST') return;
      if (r.url().endsWith('/api/report')) auto.push(r.postData() ?? '');
      if (r.url().endsWith('/api/report/send')) sent.push(r.postData() ?? '');
    });
    await p.goto(site.BASE);
    await p.evaluate(() => { localStorage.setItem('cm0102-stats', 'on'); });
    await p.reload();
    await p.waitForFunction(() => document.getElementById('go')?.offsetParent || window.__fake, null, { timeout: 30000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
    await p.waitForFunction(() => window.__fakeEnd, null, { timeout: 30000 });
    await p.evaluate(() => {
      const FS = window.Module.FS;
      FS.mkdirTree('/user/Databases/My squads');
      FS.writeFile('/user/Leeds United 2003.sav', new Uint8Array(10));
      FS.writeFile('/user/Databases/My squads/staff.dat', new Uint8Array(10));
    });
    await p.evaluate(() => window.__fakeEnd(['page: the vault: Leeds United 2003.sav (77 MB)', 'page: the vault: Databases/My squads: 20 files (20 MB)',
      'page: play Leeds United 2003.sav: the game opens it from its start screen', 'page: data set My squads came from the cloud',
      'recomp: load /user/Gone Away.sav', 'page: season review of /user/backups/Old Times.sav: no',
      'recomp: message box from 0x5a1234: Error: v3.9.68 Match.cpp 99'], -1));
    await p.waitForSelector('#fail-report', { timeout: 10000 }).catch(() => {});
    await p.waitForTimeout(800);
    const body = auto.join('\n');
    check('a guest\'s automatic report goes, with the browser id', auto.length > 0 && /"anon":"[0-9a-f-]{36}"/.test(body), body.slice(0, 200));
    check('it names no save and no data set', !/Leeds|My squads|Gone Away|Old Times|\.sav/.test(body), body.slice(0, 600));
    check('it keeps the counts and sizes', /77 MB/.test(body) && /20 files \(20 MB\)/.test(body), body.slice(0, 600));
    await p.click('#fail-report');
    await p.waitForSelector('#report-send', { timeout: 10000 });
    await p.click('#report-send');
    await p.waitForFunction(() => /sent|Sent/.test(document.getElementById('report-state')?.textContent ?? ''), null, { timeout: 15000 }).catch(() => {});
    check('the report the player sends keeps the names', sent.some((b) => /Leeds United 2003\.sav/.test(b) && /My squads/.test(b)), sent.join(' | ').slice(0, 300));
    await ctx.close();
  }
} finally {
  await browser.close();
  await site.close();
}
console.log(ok ? 'end check: all ok' : 'end check: FAILED');
process.exit(ok ? 0 : 1);
