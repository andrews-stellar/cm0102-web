// The engine's memory with the real engine (docs/web-port/memory-reserve.md, the compact layout of
// src/recomp_rt/rt_layout.h): the page's check asks for the engine's start size in a Worker, the engine starts with
// that memory (896 MB) and no more, a new game leaves it there, its own data stays below the game stack, and the game
// plays on holiday for some days. It prints the memory at each moment, with the part of each region that holds
// anything (64 KB pages with a byte that is not zero: a lower bound of "touched").
//
//   NODE_PATH=$(npm root -g) node web/test/memory-check.mjs <build-web folder> <game folder> [--days n] [--asyncify]
//        [--all-leagues] [--out <folder>] [--set key=value]... [--minutes n]
//
// --days n: the game saves itself after n game days of holiday and ends (RECOMP_SAVE_AFTER_DAYS, default 14, with the
//   test clock and -seed 1, as tests/smoke/smoke_run.py --same-save plays its new game). --out keeps that save
//   (samesave.sav) and the settings.txt it was played with, to compare with a native build's save of the same clicks.
// --asyncify: the folder must be an Asyncify build (the check fails when the page plays another engine).
// --all-leagues: Select All on Select League(s): a game of every league (its memory grows past the start size),
//   with changing rules on.
// --changing-rules: England only, with changing rules on (2001/02), as most players' games.
// --data-set <folder>: a data set's folder (as the page's Databases tab keeps one, unpacked): the new game plays it as
//   a custom data set (database = folder:<name>), with changing rules on. For the engine's own region with a large set.
// --minutes n: give up after n minutes of holiday (default 90).
// --firefox: Playwright's Firefox instead of Chromium (its Firefox has JSPI too): the engine Firefox players get, and its
//   speed (the times of the start, the new game and the holiday are printed). Needs `playwright install firefox`.
// --host-full: only this: the engine asks its own heap for 300 MB at its start (RECOMP_TEST_HOST_HEAP_MB), more than
//   its region below the game stack holds, and must stop with its message (host/web.c __wrap_sbrk) and the page's box
//   ("The game ended with code 70").
// --desktop-layout: the folder is an engine with the layout of 0.8.1 (-DCM0102_COMPACT_LAYOUT=OFF, or a 0.8.1 engine):
//   the same run with that layout's regions and its 1,920 MB, for the numbers before the change and for its save.
// Needs Playwright, a browser build of the engine (web/README.md, step 4) and the game files of
// tools/clean_files/manifest.tsv. It runs in no CI: it needs the game files.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { createStats } from '../stats.mjs';
import { ENGINE_NEED_MB } from '../memcheck.js';

const require = createRequire(`${process.env.NODE_PATH ?? ''}/`);
const { chromium, firefox } = require('playwright');
const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const build = resolve(args[0] ?? ''), game = resolve(args[1] ?? '');
const days = Number(value('--days', 14)), minutes = Number(value('--minutes', 90));
const dataSet = value('--data-set', null);
const asyncify = flag('--asyncify'), all = flag('--all-leagues'), rules = all || flag('--changing-rules') || Boolean(dataSet), out = value('--out', null);
const sets = args.flatMap((a, i) => (a === '--set' ? [args[i + 1]] : []));
let ok = true;
const check = (what, cond, detail = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`); ok &&= Boolean(cond); };
const MB = 1048576;

// The layout (rt_layout.h), for the table of what each region holds: the compact one, or the desktop's of 0.8.1.
const old = flag('--desktop-layout');
const REGIONS = old
  ? [['PE image', 0x00400000, 0x01000000], ['game stack', 0x10000000, 0x11000000], ['engine\'s own', 0x21000000, 0x50000000], ['zone', 0x50000000, 0x60000000],
    ['static block', 0x60000000, 0x62000000], ['names gap', 0x62000000, 0x70000000], ['guest heap', 0x70000000, 0x100000000]]
  : [['PE image', 0x00400000, 0x01000000], ['engine\'s own', 0x01000000, 0x10000000], ['game stack', 0x10000000, 0x11000000],
    ['static block', 0x11000000, 0x13000000], ['zone', 0x13000000, 0x23000000], ['names gap', 0x23000000, 0x30000000], ['guest heap', 0x30000000, 0x100000000]];
const HOST_LIMIT = old ? 0x5F000000 : 0x10000000;      // host/web.c WEB_HOST_LIMIT
const HEAP_BASE = old ? 0x70000000 : 0x30000000;
const START_MB = old ? 1920 : ENGINE_NEED_MB;          // the memory before the game's first instruction
const FIRST_MB = old ? 768 : ENGINE_NEED_MB;           // -sINITIAL_MEMORY

// The steps of tests/smoke/smoke_run.py's new game (STEPS, widescreen, no click on the intro), to Go on Holiday.
// --all-leagues: as tests/fixtures/fixtures.py make --all: Select All, Next, England 01/02 on Select Start Season, and
// Arsenal one row lower on Select Team; the load of every league takes minutes.
const SEASON = 'wait screen:0x81e8d0; 3000 click 347 380; 5000 click 1128 762';      // Select Start Season (every league): England 01/02, Next
const LEAGUES = all ? `2500 click 947 206; 4500 click 1128 762; ${SEASON}` : '2500 click 1128 762';
const TEAM = all ? '1000 click 248 253' : '1000 click 248 217';
const STEPS = `wait screen:0x823950 600000; 8200 click 835 362; 8500 click 1059 698; wait setup; 2500 click 443 236; wait leagues; ${LEAGUES}; `
  + 'wait typing 3600000; 1000 type Test; 3000 click 896 413; 4000 type Smoke; 7000 click 1128 762; wait screen:0x821900; 1000 click 1128 762; '
  + `wait screen:0x822260; ${TEAM}; wait screen:0x454900; 1000 click 1155 18; wait screen:0x822aa0; 1000 click 1128 762; `
  + 'wait screen:0x81ff10; 1000 click 1128 762; wait first-news 3600000; 2500 click 72 220; wait popup; 1000 click 199 474; '
  + 'wait screen:0x6b2d80; 1000 click 1128 762';
const SETTINGS = ['display = widescreen', `database = ${dataSet ? `folder:${basename(resolve(dataSet))}` : '3.9.68'}`, `changing_rules = ${rules ? 'on' : 'off'}`, 'faster_days = on', ...sets.map((s) => s.replace('=', ' = '))].join('\n') + '\n';

// An Asyncify build's folder says so itself (its CMakeCache.txt), and the page then plays it in any browser.
const server = createApp({ gameDir: game, buildDir: build,
  manifestPath: join(HERE, '..', '..', 'tools', 'clean_files', 'manifest.tsv'), stats: createStats({ log: () => {} }), statsMode: 'optout', yearInvite: false });
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const me = { auth: false };

const browser = await (flag('--firefox') ? firefox : chromium).launch();
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify(me) }));
  await ctx.route('**/api/report', (r) => r.fulfill({ status: 204, body: '' }));
  // Firefox asks the player before it keeps the site's storage (loader.js keepStorage): headless, nobody answers and
  // persist() never ends. The check answers no.
  if (flag('--firefox')) await ctx.addInitScript(() => { if (navigator.storage?.persist) navigator.storage.persist = async () => false; });
  // The engine's memory, as the page's own code never holds it: kept when the engine is instantiated. And each
  // WebAssembly.Memory the page makes itself (none: the check's is made in a Worker).
  await ctx.addInitScript(() => {
    window.__pageMemories = 0;
    const M = WebAssembly.Memory;
    WebAssembly.Memory = function Memory(d) { window.__pageMemories++; return new M(d); };
    WebAssembly.Memory.prototype = M.prototype;
    for (const name of ['instantiate', 'instantiateStreaming']) {
      const real = WebAssembly[name].bind(WebAssembly);
      WebAssembly[name] = async (...a) => {
        const r = await real(...a);
        const inst = r.instance ?? r;
        if (inst?.exports?.memory instanceof M && inst.exports.memory.buffer.byteLength > 64 * 1048576) {
          window.__engineMemory = inst.exports.memory;
          window.__engineFirst = inst.exports.memory.buffer.byteLength;      // -sINITIAL_MEMORY
        }
        return r;
      };
    }
    // The memory now: its size, the heap's mark, and per region the bytes of 64 KB pages that hold a byte that is not zero.
    window.__measure = (regions) => {
      const mem = window.__engineMemory;
      if (!mem) return null;
      const size = mem.buffer.byteLength, words = new Uint32Array(mem.buffer, 0, size >>> 2), PAGE = 65536;
      const held = {};
      let hostTop = 0;
      for (const [name, from, to] of regions) {
        let n = 0;
        for (let a = from; a < Math.min(to, size); a += PAGE) {
          let any = false;
          for (let i = a >>> 2, e = (a + PAGE) >>> 2; i < e; i++) if (words[i]) { any = true; break; }
          if (any) { n++; if (name === 'engine\'s own') hostTop = a + PAGE; }
        }
        held[name] = n * PAGE;
      }
      const M2 = window.Module;
      return { size, first: window.__engineFirst, held, hostTop, heapMark: typeof M2?._rt_web_heap_mark === 'function' ? M2._rt_web_heap_mark() >>> 0 : null };
    };
  });
  // What the game left when it ended: the page may load again at once, so the page hands it over as the engine exits.
  let exit = null;
  await ctx.exposeFunction('__memoryCheckExit', (json) => { exit = JSON.parse(json); });
  const start = async (p) => {
    await p.waitForSelector('#go, #canvas[data-engine="1"], #whatsnew[open]', { timeout: 600000 });
    if (await p.locator('#whatsnew[open]').isVisible().catch(() => false)) await p.click('#whatsnew-ok');
    await p.waitForSelector('#go, #canvas[data-engine="1"]', { timeout: 600000 });
    if (await p.locator('#go').isVisible().catch(() => false)) await p.click('#go');
  };
  const logText = (p) => p.evaluate(() => document.getElementById('log')?.textContent ?? '');
  const measure = (p) => p.evaluate((regions) => window.__measure(regions), REGIONS);
  const rows = [];
  const row = (moment, m) => {
    rows.push({ moment, ...m });
    console.log(`… ${moment}: memory ${m.size / MB} MB, heap mark ${m.heapMark === null ? '?' : (m.heapMark / MB).toFixed(1)} MB, holds `
      + `${REGIONS.map(([n]) => `${n} ${(m.held[n] / MB).toFixed(1)}`).join(', ')} MB; the engine's own data reaches ${`0x${m.hostTop.toString(16)}`}`);
  };

  let p = await ctx.newPage();
  if (flag('--host-full')) {
    await ctx.addInitScript(() => {
      let mod;
      Object.defineProperty(window, 'Module', { configurable: true, get: () => mod, set: (v) => {
        mod = v;
        if (v && Array.isArray(v.preRun)) v.preRun.push(() => { v.ENV.RECOMP_TEST_HOST_HEAP_MB = '300'; });
      } });
    });
    await p.goto(BASE);
    await start(p);
    await p.waitForFunction(() => /The game ended with code 70/.test(document.getElementById('overlay')?.textContent ?? ''), null, { timeout: 600000 }).catch(() => {});
    const box = (await p.textContent('#overlay')).replace(/\s+/g, ' ').trim(), said = await logText(p);
    const line = said.split('\n').find((l) => /own heap is full/.test(l)) ?? '';
    check('a block that does not fit in the engine\'s own region stops the game with its message, before it exists',
      /recomp: the browser build's own heap is full: 300 MB more at 0x[0-9a-f]+ would pass its end at 0x10000000/.test(line)
        && !/recomp: test: a block/.test(said), line.slice(0, 160) || said.split('\n').slice(-3).join(' | ').slice(0, 300));
    check('the page shows its box: the game ended with code 70, and the engine log says why', /The game ended with code 70/.test(box), box.slice(0, 160));
    console.log(ok ? 'memory check: all ok' : 'memory check: FAILED');
    await browser.close();
    server.close();
    process.exit(ok ? 0 : 1);
  }
  await p.goto(BASE);
  await p.evaluate(() => { localStorage.setItem('cm0102-tour-seen', '1'); localStorage.setItem('cm0102-news-seen', '9999-12-31'); localStorage.setItem('cm0102-stats', 'off'); });
  await p.reload();
  const tPage = Date.now();
  await start(p);
  await p.waitForFunction(() => window.Module?.FS && /recomp: rules table/.test(document.getElementById('log')?.textContent ?? ''), null, { timeout: 900000 });
  console.log(`… time: the page to the settings screen ${secs(Date.now() - tPage)} (${await p.evaluate(() => navigator.userAgent)})`);
  let text = await logText(p);
  const engineLine = text.split('\n').find((l) => /page: engine /.test(l)) ?? '';
  check(`the page plays the ${asyncify ? 'Asyncify' : 'JSPI'} engine`, engineLine.includes(`(${asyncify ? 'asyncify' : 'jspi'} build`), engineLine.slice(0, 120));
  const checkLine = text.split('\n').find((l) => /page: the memory check/.test(l)) ?? '';
  check(`the page asked for ${ENGINE_NEED_MB} MB in a Worker before the download, and got it`,
    checkLine.includes(`page: the memory check (${ENGINE_NEED_MB} MB at the engine's start, in a worker, ended at once): given`), checkLine.slice(0, 160));
  check('the page itself made no WebAssembly memory for its check', await p.evaluate(() => window.__pageMemories) === 0, String(await p.evaluate(() => window.__pageMemories)));
  const webLine = text.split('\n').find((l) => /recomp: web memory/.test(l)) ?? '';
  let m = await measure(p);
  check(`the engine is made with ${FIRST_MB} MB (its -sINITIAL_MEMORY)`, m?.first === FIRST_MB * MB, `${m?.first / MB} MB${webLine ? `; ${webLine.slice(0, 120)}` : ''}`);
  check(`the engine's memory is ${START_MB} MB on the settings screen of the first start`, m?.size === START_MB * MB, `${m?.size / MB} MB`);
  if (m) row('first-start settings screen', m);

  if (dataSet) {
    const name = basename(resolve(dataSet)), files = readdirSync(dataSet).filter((f) => statSync(join(dataSet, f)).isFile());
    await ctx.exposeFunction('__memoryCheckFile', (f) => readFileSync(join(dataSet, f)).toString('base64'));
    const bytes = await p.evaluate(async ({ name, files }) => {
      const FS = window.Module.FS;
      let n = 0;
      FS.mkdirTree(`/user/Databases/${name}`);
      for (const f of files) {
        const bin = atob(await window.__memoryCheckFile(f)), u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        FS.writeFile(`/user/Databases/${name}/${f}`, u);
        n += u.length;
      }
      return n;
    }, { name, files });
    console.log(`… the data set ${name}: ${files.length} files, ${(bytes / MB).toFixed(1)} MB, into the user folder`);
    await new Promise((r) => setTimeout(r, 20000));               // the vault takes them
  }
  console.log('… the settings go into the user folder; the game starts again with the test script');
  await p.evaluate((s) => window.Module.FS.writeFile('/user/settings.txt', s), SETTINGS);
  await new Promise((r) => setTimeout(r, 8000));                  // the user folder goes to the browser's storage
  await ctx.addInitScript(({ steps, days, regions }) => {
    let mod;
    Object.defineProperty(window, 'Module', { configurable: true, get: () => mod, set: (v) => {
      mod = v;
      if (!v || !Array.isArray(v.preRun)) return;
      v.preRun.push(() => {
        Object.assign(v.ENV, { RECOMP_SCRIPT: steps, RECOMP_NO_BOX: '1', RECOMP_FIXED_CLOCK: '1', RECOMP_SAVE_AFTER_DAYS: String(days), RECOMP_IDLE_COUNT: '1' });
        if (Array.isArray(v.arguments) && !v.arguments.includes('-seed')) v.arguments.push('-seed', '1');
      });
      const onExit = v.onExit;
      v.onExit = (code) => {
        const got = { code, files: {} };
        try {
          got.memory = window.__measure(regions);
          got.log = document.getElementById('log')?.textContent ?? '';
          for (const name of ['samesave.sav', 'settings.txt']) {
            let bytes = null, text = '';
            try { bytes = v.FS.readFile(`/user/${name}`); } catch { /* none */ }
            if (bytes) { for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768)); got.files[name] = btoa(text); }
          }
        } catch (e) { got.error = String(e); }
        try { window.__memoryCheckExit(JSON.stringify(got)); } catch { /* the check is gone */ }
        return onExit?.call(v, code);
      };
    } });
  }, { steps: STEPS, days, regions: REGIONS });
  await p.reload();
  const tNew = Date.now();
  await start(p);
  await p.waitForFunction(() => /script reached first-news/.test(document.getElementById('log')?.textContent ?? ''), null, { timeout: 3600000 });
  console.log(`… time: the start, the clicks and the new game to its first news ${secs(Date.now() - tNew)}`);
  m = await measure(p);
  row('new game, first news', m);
  if (!all) check(`a new game of the base game leaves the memory at ${START_MB} MB`, m.size === START_MB * MB, `${m.size / MB} MB`);
  check('the engine\'s own data and heap stay below the end of their region', m.hostTop > 0 && m.hostTop <= HOST_LIMIT, `0x${m.hostTop.toString(16)}`);
  check('the gap of the host function names below the heap holds nothing', m.held['names gap'] === 0, `${m.held['names gap']}`);
  check('the heap\'s mark is inside the memory', m.heapMark > 0 && HEAP_BASE + m.heapMark <= m.size, `${m.heapMark}`);

  // The holiday: until the game saves itself after the days and ends, a line each few minutes.
  const t0 = Date.now();
  let last = Date.now();
  while (!exit && Date.now() - t0 < minutes * 60000) {
    await new Promise((r) => setTimeout(r, 2000));
    if (!exit && Date.now() - last > 300000) {
      last = Date.now();
      const now = await measure(p).catch(() => null);
      if (now) row(`holiday, ${Math.round((Date.now() - t0) / 60000)} min`, now);
    }
  }
  if (exit) console.log(`… time: ${days} days of holiday, the save and the end ${secs(Date.now() - t0)}`);
  check(`the game played ${days} days of holiday, saved and ended`, exit?.code === 0 && Boolean(exit.files?.['samesave.sav']),
    exit ? `exit code ${exit.code}${exit.error ? `, ${exit.error}` : ''}` : `still playing after ${minutes} minutes`);
  text = exit?.log ?? await logText(p).catch(() => '');
  m = exit?.memory ?? await measure(p).catch(() => null);
  if (m) {
    row(`after ${days} game days`, m);
    if (!all) check(`after the holiday the memory is still ${START_MB} MB`, m.size === START_MB * MB, `${m.size / MB} MB`);
    else check('a game of every league: the memory follows the heap, 128 MB at most past its top', m.size >= Math.max(START_MB * MB, HEAP_BASE + m.heapMark) && m.size <= Math.max(START_MB * MB, HEAP_BASE + m.heapMark + 2 * 64 * MB), `${m.size / MB} MB, heap mark ${(m.heapMark / MB).toFixed(1)} MB`);
    check('the engine\'s own data and heap still below their limit', m.hostTop > 0 && m.hostTop <= HOST_LIMIT, `0x${m.hostTop.toString(16)}`);
  }
  check('no stop for memory and no fault in the log', !/gave no more memory|reached the game's memory|memory access out of bounds|RuntimeError/.test(text),
    (text.split('\n').find((l) => /gave no more memory|reached the game's memory|out of bounds|RuntimeError/.test(l)) ?? '').slice(0, 200));
  if (out) {
    mkdirSync(out, { recursive: true });
    for (const [name, b64] of Object.entries(exit?.files ?? {})) writeFileSync(join(out, name), Buffer.from(b64, 'base64'));
    writeFileSync(join(out, 'steps.txt'), `${STEPS}\n`);
    writeFileSync(join(out, 'memory.json'), `${JSON.stringify(rows, null, 1)}\n`);
    writeFileSync(join(out, 'log.txt'), text);
  }
} finally {
  await browser.close();
  server.close();
}
console.log(ok ? 'memory check: all ok' : 'memory check: FAILED');
process.exit(ok ? 0 : 1);
