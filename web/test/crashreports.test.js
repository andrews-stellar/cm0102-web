// The browser's own reports (stats.mjs crash, server.mjs /api/crash): Chrome's crash report of a tab, with its reason,
// joined to the sudden-stop report of the same visit for the admin page's Errors tab. Run: cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStats, mergeStats } from '../stats.mjs';
import { createApp } from '../server.mjs';

const A = '11111111-2222-4333-8444-555555555555';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
// As Chrome sends it (the Reporting API: application/reports+json, an array; the crash body of the Crash Reporting draft).
const chromeCrash = (over = {}) => ({ age: 2000, type: 'crash', url: 'https://cm0102.app/?engine=asyncify&fresh=1', user_agent: ANDROID,
  body: { reason: 'oom', is_top_level: true, visibility_state: 'visible' }, ...over });

async function site(t) {
  const tmp = mkdtempSync(join(tmpdir(), 'cm0102-crash-test-'));
  const gameDir = join(tmp, 'game'), buildDir = join(tmp, 'build');
  mkdirSync(gameDir); mkdirSync(buildDir);
  writeFileSync(join(gameDir, 'cm0102.exe'), 'MZ');
  const manifestPath = join(tmp, 'm.tsv');
  writeFileSync(manifestPath, 'x\t2\tcm0102.exe\n');
  const stats = createStats({ now: () => t.now });
  const server = createApp({ gameDir, buildDir, manifestPath, stats, adminToken: 'a-token-of-16-chars-or-more' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { stats, base, close: () => { server.close(); rmSync(tmp, { recursive: true, force: true }); } };
}
const post = (base, body, type = 'application/reports+json') => fetch(`${base}/api/crash`, { method: 'POST', headers: { 'content-type': type }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('the endpoint takes a real-shaped Chrome crash report, keeps only what it may, and refuses junk, other types and big bodies', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const { stats, base, close } = await site(t);
  try {
    const ok = await post(base, [chromeCrash()]);
    assert.equal(ok.status, 204);
    const [c] = stats.data.crashes;
    const { key, release, ...kept } = c;
    assert.match(key, /^\d+-[0-9a-f]{8}$/);
    assert.match(release, /^[0-9a-f]{12}$|^[\w.-]+\+[0-9a-f]{10}$/, 'this server\'s release');
    assert.deepEqual(kept, { at: '2026-12-17T09:59:58.000Z', type: 'crash', reason: 'oom', path: '/', browser: 'Chrome 143 · Android', engine: 'asyncify', visibility: 'visible' },
      'the type, the reason, the path (no query), browser and system, when, the engine, whether the tab was on screen; nothing else');
    assert.ok(!JSON.stringify(stats.data.crashes).includes('fresh'), 'no query');
    // The other two types; an intervention keeps its id as the reason.
    assert.equal((await post(base, [{ type: 'intervention', age: 0, url: 'https://cm0102.app/', user_agent: WINDOWS, body: { id: 'HeavyAdIntervention', message: 'x', sourceFile: 'https://cm0102.app/loader.js' } },
      { type: 'deprecation', age: 0, url: 'https://cm0102.app/', user_agent: WINDOWS, body: { id: 'Unload' } }])).status, 204);
    assert.deepEqual(stats.data.browserNotes['2026-12-17'], { 'intervention\nHeavyAdIntervention': 1, 'deprecation\nUnload': 1 }, 'counted by id (review C182)');
    assert.ok(!JSON.stringify(stats.data).includes('loader.js'), 'no message or file of the report');
    // A crash with an unknown reason: kept, with no reason.
    await post(base, [chromeCrash({ body: { reason: '<script>' } })]);
    assert.equal(stats.data.crashes[0].reason, null);
    const n = stats.data.crashes.length;
    assert.equal((await post(base, [{ type: 'csp-violation', age: 0, url: 'https://cm0102.app/', user_agent: WINDOWS, body: {} }])).status, 400, 'other types: refused');
    assert.equal((await post(base, 'not json')).status, 400, 'junk');
    assert.equal((await post(base, { type: 'crash' })).status, 400, 'not an array');
    assert.equal((await post(base, [{ type: 'crash', url: 'javascript:x', user_agent: ANDROID }])).status, 400, 'not a page address');
    assert.equal((await post(base, [chromeCrash()], 'application/json')).status, 415, 'only application/reports+json');
    assert.equal((await post(base, [chromeCrash({ body: { reason: 'oom', pad: 'x'.repeat(40 << 10) } })])).status, 413, 'a body over 32 KB');
    assert.equal((await fetch(`${base}/api/crash`)).status, 405);
    assert.equal(stats.data.crashes.length, n, 'none of those kept');
    // At most 10 a minute from one address (this test's), then 429.
    let last;
    for (let i = 0; i < 10; i++) last = await post(base, [chromeCrash()]);
    assert.equal(last.status, 429);
    t.now += 60e3;
    assert.equal((await post(base, [chromeCrash()])).status, 204, 'the next minute: taken again');
  } finally { close(); }
});

test('the game\'s page names the endpoint (Reporting-Endpoints), an absolute address of the site', async () => {
  const t = { now: Date.now() };
  const { base, close } = await site(t);
  try {
    const page = await fetch(`${base}/`);
    const port = new URL(base).port;
    assert.equal(page.headers.get('reporting-endpoints'), `default="https://127.0.0.1:${port}/api/crash", crash-reporting="https://127.0.0.1:${port}/api/crash"`);
    assert.equal((await fetch(`${base}/privacy`)).headers.get('reporting-endpoints'), null, 'only the game\'s page');
  } finally { close(); }
});

test('the admin view: a sudden stop says what Chrome said; the counts by reason', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const { stats, base, close } = await site(t);
  try {
    // The visit dies at 10:00 (Chrome's report a few seconds later); the next one comes at 10:03 and reports the stop.
    await post(base, [chromeCrash({ age: 0 })]);
    await stats.crash([chromeCrash({ age: 0, user_agent: WINDOWS, body: { reason: 'unresponsive' } })]);
    t.now += 3 * 60e3;
    const stop = (log, ua = ANDROID) => fetch(`${base}/api/report`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cm': '1', 'user-agent': ua },
      body: JSON.stringify({ anon: A, message: 'sudden stop: the last visit stopped while in the game', where: 'sudden stop', log }) });
    assert.equal((await stop(['page: the last visit was last alive 3 min ago, 20 min after it began loading; its last log lines:'])).status, 201);
    // Another stop on an iPhone: no Chrome report fits.
    await stop(['page: the last visit was last alive 2 min ago, 5 min after it began loading; its last log lines:'], 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1');
    // A stop on Windows an hour later: Chrome's unresponsive report was long before, no join.
    t.now += 60 * 60e3;
    await stop(['page: the last visit was last alive 1 min ago, 5 min after it began loading; its last log lines:'], WINDOWS);
    const sum = await (await fetch(`${base}/api/admin/stats`, { headers: { authorization: 'Bearer a-token-of-16-chars-or-more' } })).json();
    const [win, iphone, android] = sum.reports;
    assert.equal(android.chrome, 'oom', 'the Android stop: Chrome said out of memory');
    assert.equal(iphone.chrome, undefined, 'no Chrome report for the iPhone');
    assert.equal(win.chrome, undefined, 'the Windows crash was an hour before that stop');
    assert.deepEqual(sum.crashes.map((g) => [g.type, g.reason, g.n]).sort(), [['crash', 'oom', 1], ['crash', 'unresponsive', 1]]);
  } finally { close(); }
});

test('two machines: the browser reports of both stay', () => {
  const empty = { people: {}, days: {}, today: { day: '2026-12-17', ids: [] }, reports: [], crashes: [] };
  const a = { at: '2026-12-17T10:00:00.000Z', type: 'crash', reason: 'oom', key: '1-a' }, b = { at: '2026-12-17T10:01:00.000Z', type: 'crash', reason: null, key: '2-b' };
  const out = mergeStats(empty, { ...empty, crashes: [a] }, { ...empty, crashes: [b] });
  assert.deepEqual(out.crashes.map((c) => c.key), ['2-b', '1-a']);
  // The deprecation counts of both machines add up (browserNotes).
  const k = 'deprecation\nUnload';
  const base = { ...empty, browserNotes: { '2026-12-17': { [k]: 2 } } };
  const notes = mergeStats(base, { ...base, browserNotes: { '2026-12-17': { [k]: 5 } } }, { ...empty, browserNotes: { '2026-12-17': { [k]: 4 } } }).browserNotes;
  assert.equal(notes['2026-12-17'][k], 7, 'theirs 4, plus 3 new here');
});

// Review C182: deprecations and interventions are only counted (by type and id, a day), apart from the crashes; one
// address has its own small budget (in memory, never stored); a report's age is at most an hour.
test('C182: routine deprecations neither use up the crashes\' budget nor push crashes out of the list', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const s = createStats({ now: () => t.now });
  const dep = { type: 'deprecation', age: 0, url: 'https://cm0102.app/', user_agent: WINDOWS, body: { id: 'Unload' } };
  for (let i = 0; i < 3000; i++) {
    if (i % 50 === 0) t.now += 60e3;
    await s.crash([dep], null, `addr-${i}`);
  }
  const r = await s.crash([chromeCrash({ age: 0 })], null, 'addr-x');
  assert.deepEqual(r, { taken: 1 }, 'a crash after 3,000 deprecations is taken');
  assert.deepEqual(s.data.crashes.map((c) => c.type), ['crash'], 'the list holds the crashes only');
  const sum = await s.summary();
  assert.deepEqual(sum.crashes.find((g) => g.type === 'deprecation'), { type: 'deprecation', reason: 'Unload', n: 3000, last: sum.crashes.find((g) => g.type === 'deprecation').last },
    'the deprecations are counted by id');
});

test('C182: one address cannot use up the others\' budget; an age over an hour is not taken', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const s = createStats({ now: () => t.now });
  let refused = 0;
  for (let i = 0; i < 100; i++) if ((await s.crash([chromeCrash({ age: 0 })], null, 'one-sender')).status === 429) refused++;
  assert.ok(refused >= 90, `one address: most refused (${refused})`);
  assert.deepEqual(await s.crash([chromeCrash({ age: 0 })], null, 'another'), { taken: 1 }, 'another address still sends');
  assert.equal((await s.crash([chromeCrash({ age: 3 * 86400e3 })], null, 'third')).status, 400, 'three days old: refused');
  assert.ok(!JSON.stringify(s.data).includes('one-sender'), 'the address is not kept');
});

// Review C183: a batch over the minute's budget is taken whole or not at all.
test('C183: a batch past the limit stores nothing and answers 429, so the browser\'s retry counts once', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const s = createStats({ now: () => t.now });
  for (let i = 0; i < 55; i++) await s.crash([chromeCrash({ age: 0 })], null, `a${i}`);
  const r = await s.crash(Array.from({ length: 10 }, () => chromeCrash({ age: 0 })), null, 'b');
  assert.equal(r.status, 429);
  assert.equal(s.data.crashes.length, 55, 'none of the batch stored');
});

// Review C184: the join is a match in time and browser, not the visit's own report: the admin page words it so.
test('C184: the admin page words the join as a crash near that time, not as what Chrome said of this visit', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.ok(!html.includes('Chrome said:'), 'not "Chrome said:"');
  assert.match(html, /A Chrome crash on the same browser near that time: /);
});

// Review C182 (second round): one address sending its 10 a minute for hours takes at most 30 crashes a day, so it can
// neither use up the day's 3,000 nor push the others' crashes out of the list of 1,000.
test('C182: one address over several hours: at most 30 crashes a day; the others\' stay', async () => {
  const t = { now: Date.parse('2026-12-17T08:00:00Z') };
  const s = createStats({ now: () => t.now });
  await s.crash([chromeCrash({ age: 0, user_agent: WINDOWS })], null, 'someone-else');
  for (let m = 0; m < 6 * 60; m++) {
    await s.crash(Array.from({ length: 10 }, () => chromeCrash({ age: 0 })), null, 'busy');
    t.now += 60e3;
  }
  assert.equal(s.data.crashes.filter((c) => c.browser === 'Chrome 143 · Android').length, 30, 'the busy address: 30 for the day');
  assert.ok(s.data.crashes.some((c) => c.browser === 'Chrome 143 · Windows'), 'the other address\'s crash is still listed');
  assert.deepEqual(await s.crash([chromeCrash({ age: 0 })], null, 'a-third'), { taken: 1 }, 'others still send');
  t.now = Date.parse('2026-12-18T00:01:00Z');
  assert.deepEqual(await s.crash([chromeCrash({ age: 0 })], null, 'busy'), { taken: 1 }, 'the next day: the busy address again');
  assert.ok(!JSON.stringify(s.data).includes('busy'), 'the address is not kept');
});

// The owner, 17 December 2026: keep whether the tab was on screen (the crash body's visibility_state), only
// 'visible' or 'hidden'; the admin page's line says it.
test('visibility_state: visible or hidden kept, anything else dropped; the admin line says it', async () => {
  const t = { now: Date.parse('2026-12-17T10:00:00Z') };
  const s = createStats({ now: () => t.now });
  await s.crash([chromeCrash({ age: 0, body: { reason: 'oom', visibility_state: 'hidden' } })], null, 'a');
  assert.equal(s.data.crashes[0].visibility, 'hidden');
  await s.crash([chromeCrash({ age: 0, body: { reason: 'oom', visibility_state: 'prerender<b>' } })], null, 'b');
  assert.ok(!('visibility' in s.data.crashes[0]), 'an unknown value: dropped');
  await s.crash([chromeCrash({ age: 0, body: { reason: 'oom' } })], null, 'c');
  assert.ok(!('visibility' in s.data.crashes[0]), 'none: none');
  // The join carries it to the sudden stop.
  t.now += 60e3;
  await s.report({ anon: A, message: 'sudden stop', where: 'sudden stop', log: ['page: the last visit was last alive 1 min ago, 5 min after it began loading; its last log lines:'] }, null, WINDOWS);
  s.data.crashes.length = 0;
  await s.crash([chromeCrash({ age: 60e3, user_agent: WINDOWS, body: { reason: 'unresponsive', visibility_state: 'visible' } })], null, 'd');
  const [stop] = await s.errorsList();
  assert.deepEqual([stop.chrome, stop.chromeVisibility], ['unresponsive', 'visible']);
  const { readFileSync } = await import('node:fs');
  const html = readFileSync(new URL('../admin.html', import.meta.url), 'utf8');
  assert.match(html, /the tab was on screen/);
  assert.match(html, /the tab was in the background/);
});
