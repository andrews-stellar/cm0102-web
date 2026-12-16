// Tests of the web app's server: which files it lists and serves, and which it refuses. Run: cd web && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp, inventory, verify, forgetAccount, forgetLeftovers, finishPending, newsLinks, playVersionOf } from '../server.mjs';
import { engineUrl, pickEngine } from '../engine.js';

let tmp, gameDir, buildDir, manifestPath, base, server;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'cm0102-web-test-'));
  gameDir = join(tmp, 'game');
  buildDir = join(tmp, 'build-web');
  mkdirSync(join(gameDir, 'Data'), { recursive: true });
  mkdirSync(join(buildDir, 'seasons'), { recursive: true });
  writeFileSync(join(gameDir, 'cm0102.exe'), 'MZexe');
  writeFileSync(join(gameDir, 'Data', 'staff.dat'), 'abc');
  writeFileSync(join(gameDir, 'Data', 'club.dat'), 'too long');
  writeFileSync(join(gameDir, 'secret.txt'), 'not in the manifest');
  manifestPath = join(tmp, 'manifest.tsv');
  writeFileSync(manifestPath, ['# sha256\tsize\tpath', 'x\t5\tcm0102.exe', 'x\t3\tData/staff.dat', 'x\t4\tData/club.dat',
    'x\t9\tData/nation.dat', ''].join('\n'));
  writeFileSync(join(buildDir, 'cm0102_recomp.js'), '// engine');
  writeFileSync(join(buildDir, 'cm0102_recomp.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d]));
  writeFileSync(join(buildDir, 'seasons', 'rules.tsv'), 'season\n');
  writeFileSync(join(buildDir, 'CMakeCache.txt'), 'CM0102_WEB_SUSPEND:STRING=jspi\n');
  server = createApp({ gameDir, buildDir, manifestPath, releaseCacheMs: 0 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.close(); rmSync(tmp, { recursive: true, force: true }); });

test('the inventory: the manifest files of the right size, the season tables, the engine', () => {
  const inv = inventory({ gameDir, buildDir, manifestPath });
  assert.deepEqual(inv.files.map((f) => f.path), ['cm0102.exe', 'Data/staff.dat', 'Seasons/rules.tsv']);
  assert.deepEqual(inv.missing.map((m) => m.path),
    ['Data/club.dat', 'Data/nation.dat', 'Seasons/names.tsv', 'Seasons/clubs.tsv', 'Seasons/club_records.tsv']);
  assert.equal(inv.missing.find((m) => m.path === 'Data/club.dat').have, 8, 'a file of another size is missing too');
  assert.equal(inv.suspend, 'jspi');
  assert.ok(inv.engine.js && inv.engine.wasm);
});

test('files.json tells the page what to load and what is missing', async () => {
  const r = await fetch(`${base}/files.json`);
  assert.equal(r.status, 200);
  const info = await r.json();
  assert.equal(info.engine, true);
  assert.equal(info.totalBytes, 5 + 3 + 7);
  assert.equal(info.missing.length, 5);
  assert.equal(info.suspend, 'jspi');
  assert.equal(info.files.some((f) => 'disk' in f), false, 'no server paths leave the server');
});

// CM_ASYNCIFY_READS (report 7ksrt3): where the Asyncify engine reads the large game files, the switch back without a
// rebuild. The default is webkit (an iPhone, iPad or Safari); a value it does not know counts as the default.
test('files.json says where the Asyncify engine reads its game files: webkit by default, all, memory', async () => {
  assert.equal((await (await fetch(`${base}/files.json`)).json()).asyncifyReads, 'webkit');
  for (const [given, want] of [['memory', 'memory'], ['all', 'all'], ['webkit', 'webkit'], ['nonsense', 'webkit']]) {
    const app = createApp({ gameDir, buildDir, manifestPath, asyncifyReads: given });
    await new Promise((r) => app.listen(0, '127.0.0.1', r));
    try {
      assert.equal((await (await fetch(`http://127.0.0.1:${app.address().port}/files.json`)).json()).asyncifyReads, want, given);
    } finally { await new Promise((r) => app.close(r)); }
  }
});

test('a second, Asyncify build: listed in files.json, served under /engine/asyncify/, picked by a browser without JSPI', async () => {
  const asyncifyDir = join(tmp, 'build-web-asyncify');
  mkdirSync(asyncifyDir, { recursive: true });
  writeFileSync(join(asyncifyDir, 'cm0102_recomp.js'), '// asyncify engine');
  writeFileSync(join(asyncifyDir, 'cm0102_recomp.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1]));
  writeFileSync(join(asyncifyDir, 'CMakeCache.txt'), 'CM0102_WEB_SUSPEND:STRING=asyncify\n');
  const two = createApp({ gameDir, buildDir, asyncifyDir, manifestPath });
  await new Promise((r) => two.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${two.address().port}`;
  try {
    const info = await (await fetch(`${at}/files.json`)).json();
    assert.deepEqual(info.engines.map((e) => [e.base, e.suspend, e.bytes]), [['/engine/', 'jspi', 4], ['/engine/asyncify/', 'asyncify', 5]]);
    assert.equal(info.suspend, 'jspi', 'the main build, as before');
    const slow = pickEngine(info, false), fast = pickEngine(info, true);
    assert.equal(slow.base, '/engine/asyncify/');
    assert.equal(fast.base, '/engine/');
    const js = await fetch(`${at}${engineUrl(slow, 'cm0102_recomp.js')}`);
    assert.equal(await js.text(), '// asyncify engine');
    assert.match(js.headers.get('cache-control'), /immutable/, 'under its version: kept for good');
    assert.equal((await fetch(`${at}/engine/asyncify/cm0102_recomp.wasm?v=old`)).headers.get('cache-control'), 'no-cache');
    assert.equal((await fetch(`${at}/engine/asyncify/other.js`)).status, 404);
    // Without the second build: no such address, and a browser without JSPI gets the JSPI build (the page then says why
    // it cannot run).
    const one = await (await fetch(`${base}/files.json`)).json();
    assert.equal(one.engines.length, 1);
    assert.equal(pickEngine(one, false).base, '/engine/');
    assert.equal((await fetch(`${base}/engine/asyncify/cm0102_recomp.js`)).status, 404);
    // A server before files.json listed engines.
    assert.deepEqual(pickEngine({ engine: true, suspend: 'asyncify', engineVersion: 'v1', engineBytes: 9 }, true),
      { base: '/engine/', suspend: 'asyncify', version: 'v1', bytes: 9 });
    assert.equal(pickEngine({ engine: false }, true), null);
  } finally {
    two.close();
    rmSync(asyncifyDir, { recursive: true, force: true });
  }
});

test('listed files are served, everything else is refused', async () => {
  const exe = await fetch(`${base}/game/cm0102.exe`);
  assert.equal(exe.status, 200);
  assert.equal(await exe.text(), 'MZexe');
  assert.equal((await fetch(`${base}/game/Seasons/rules.tsv`)).status, 200);
  for (const path of ['/game/secret.txt', '/game/Data/club.dat', '/game/../../etc/passwd', '/game/%2e%2e/secret.txt',
    '/engine/other.js', '/CMakeCache.txt', '/server.mjs']) {
    assert.equal((await fetch(`${base}${path}`)).status, 404, path);
  }
  assert.equal((await fetch(`${base}/files.json`, { method: 'POST' })).status, 405);
  const health = await fetch(`${base}/healthz`);
  assert.equal(health.status, 200, 'the check of the host');
  assert.equal(await health.text(), 'ok\n');
});

test('the engine and the page: types and revalidation', async () => {
  const wasm = await fetch(`${base}/engine/cm0102_recomp.wasm`);
  assert.equal(wasm.headers.get('content-type'), 'application/wasm', 'streaming compile needs this type');
  const etag = wasm.headers.get('etag');
  assert.ok(etag);
  assert.equal((await fetch(`${base}/engine/cm0102_recomp.wasm`, { headers: { 'If-None-Match': etag } })).status, 304);
  const page = await fetch(`${base}/`);
  assert.match(page.headers.get('content-type'), /text\/html/);
  assert.match(await page.text(), /loader\.js/);
  assert.match((await fetch(`${base}/loader.js`)).headers.get('content-type'), /javascript/);
  for (const f of ['saves.js', 'keyboard.js', 'layout.js', 'touch.js', 'ui.js', 'sw.js'])
    assert.match((await fetch(`${base}/${f}`)).headers.get('content-type'), /javascript/, f);
  assert.equal((await fetch(`${base}/manifest.webmanifest`)).headers.get('content-type'), 'application/manifest+json');
  assert.equal((await fetch(`${base}/icon.svg`)).headers.get('content-type'), 'image/svg+xml');
  const icon = await fetch(`${base}/icon-192.png`);
  assert.equal(icon.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await icon.arrayBuffer()).subarray(1, 4)], [0x50, 0x4e, 0x47], 'a PNG');
  const manifest = await (await fetch(`${base}/manifest.webmanifest`)).json();
  for (const i of manifest.icons) assert.equal((await fetch(`${base}${i.src}`)).status, 200, i.src);
  // The shell that the page keeps for a start without a connection: every part of it is served.
  const { shell } = await (await fetch(`${base}/files.json`)).json();
  assert.ok(shell.includes('/') && shell.includes('/loader.js') && !shell.includes('/sw.js'));
  for (const u of shell) assert.equal((await fetch(`${base}${u}`)).status, 200, u);
  // Every script the page loads is in the shell.
  const { readFileSync } = await import('node:fs');
  const here = new URL('..', import.meta.url);
  for (const f of ['loader.js', 'keyboard.js', 'saves.js', 'layout.js', 'touch.js', 'ui.js'])
    for (const m of readFileSync(new URL(f, here), 'utf8').matchAll(/from '\.\/([\w.-]+)'/g)) assert.ok(shell.includes(`/${m[1]}`), `${f} imports ${m[1]}`);
});

test('hosting: a .br copy goes to a browser that takes br, and a versioned request may be kept for good', async () => {
  const { brotliCompressSync, brotliDecompressSync } = await import('node:zlib');
  writeFileSync(join(gameDir, 'cm0102.exe.br'), brotliCompressSync(Buffer.from('MZexe')));
  const info = await (await fetch(`${base}/files.json`)).json();
  const exe = info.files.find((f) => f.path === 'cm0102.exe');
  assert.equal(exe.v, 'x', 'the version is the start of the SHA-256 in the manifest');
  const raw = (await import('node:http')).get;
  const get = (path, headers) => new Promise((resolveGet) => raw(`${base}${path}`, { headers }, (r) => {
    const chunks = [];
    r.on('data', (c) => chunks.push(c));
    r.on('end', () => resolveGet({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks) }));
  }));
  const br = await get(`/game/cm0102.exe?v=${exe.v}`, { 'accept-encoding': 'gzip, br' });
  assert.equal(br.headers['content-encoding'], 'br');
  assert.equal(brotliDecompressSync(br.body).toString(), 'MZexe');
  assert.match(br.headers['cache-control'], /immutable/);
  assert.equal(br.headers.vary, 'Accept-Encoding');
  const plain = await get('/game/cm0102.exe', { 'accept-encoding': 'gzip' });
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.equal(plain.body.toString(), 'MZexe');
  assert.equal(plain.headers['cache-control'], 'no-cache', 'no version, no keeping');
  const stale = await get('/game/cm0102.exe?v=old', {});
  assert.equal(stale.headers['cache-control'], 'no-cache', 'another version is never kept for good');
  assert.equal(stale.headers['x-cm-version'], 'x', 'it says which version it sent, so a page of an older one can tell');
  assert.equal(br.headers['x-cm-version'], 'x');
  rmSync(join(gameDir, 'cm0102.exe.br'));
});

test('verify: a file whose SHA-256 is not the clean file is named', async () => {
  const { createHash } = await import('node:crypto');
  const good = createHash('sha256').update('MZexe').digest('hex');
  const m = join(tmp, 'manifest-hash.tsv');
  writeFileSync(m, `${good}\t5\tcm0102.exe\n${'0'.repeat(64)}\t3\tData/staff.dat\n`);
  const inv = inventory({ gameDir, buildDir, manifestPath: m });
  assert.deepEqual(await verify(inv, m), ['Data/staff.dat']);
});

test('version.json: the release of the page and the engines, also in files.json; a new engine is a new release', async () => {
  const r = await fetch(`${base}/version.json`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { release } = await r.json();
  assert.match(release, /^[0-9a-f]{12}$/);
  assert.equal((await (await fetch(`${base}/files.json`)).json()).release, release);
  assert.equal((await (await fetch(`${base}/version.json`)).json()).release, release, 'the same while nothing changed');
  assert.equal((await (await fetch(`${base}/version.json`)).json()).play, (await (await fetch(`${base}/files.json`)).json()).play,
    'version.json names the version of online play too (release.js: New version asks a host)');
  const wasm = join(buildDir, 'cm0102_recomp.wasm');
  const { utimesSync } = await import('node:fs');
  const later = new Date(Date.now() + 120000);
  utimesSync(wasm, later, later);                                   // a new engine
  const next = (await (await fetch(`${base}/version.json`)).json()).release;
  assert.notEqual(next, release);
});

// The version of online play (net_lobby.c version(), through online.js): what the host and a joiner must share for the
// game to stay in step, the game's release and the engines, never the page files. The owner's report of 16 December
// 2026: a page-only deploy (be91a7ed) changed the site's release, and a friend who reloaded could not join a game hosted
// by a tab of the deploy before ("Unable To Join ... Install Bosman Edition 9e57fe46df78").
test('the version of online play: the game and the engines; a page-only change keeps it, an engine change changes it', async () => {
  const inv = (o = {}) => ({ game: '0.8.1', engines: [{ base: '/engine/', suspend: 'jspi', version: 'mq1abc' },
    { base: '/engine/asyncify/', suspend: 'asyncify', version: 'mq1abd' }], ...o });
  const v = playVersionOf(inv());
  assert.match(v, /^[0-9A-Za-z.+-]{1,24}$/, 'in the lobby\'s alphabet, at most 24 (online.mjs version)');
  assert.ok(v.startsWith('0.8.1+'), v);
  assert.doesNotMatch(v, /^[0-9a-f]{12}$/, 'never the shape of a site release, so a page of before this change never matches it');
  assert.equal(playVersionOf(inv({ files: [{ path: 'x', size: 1 }], channel: 'preview' })), v, 'the page files and the rest do not count');
  assert.equal(playVersionOf(inv({ engines: [...inv().engines].reverse() })), v, 'nor the order of the engines');
  assert.notEqual(playVersionOf(inv({ engines: [{ ...inv().engines[0], version: 'mq1zzz' }, inv().engines[1]] })), v, 'a new JSPI engine');
  assert.notEqual(playVersionOf(inv({ engines: [inv().engines[0], { ...inv().engines[1], version: 'mq1zzz' }] })), v, 'a new Asyncify engine');
  assert.notEqual(playVersionOf(inv({ game: '0.8.2' })), v, 'another Bosman Edition release');
  assert.equal(playVersionOf(inv({ engines: [] })), '', 'no engine: none (the page then sends the site\'s release)');

  // On the server: files.json names it; a page file of another time (a page-only deploy) changes the release, not it.
  const files = async () => (await fetch(`${base}/files.json`)).json();
  const { utimesSync } = await import('node:fs');
  const first = await files();
  assert.match(first.play, /^[0-9A-Za-z.+-]{1,24}$/);
  const page = new URL('../release.js', import.meta.url).pathname, { statSync } = await import('node:fs');
  const was = statSync(page);
  try {
    const touched = new Date(was.mtimeMs + 3600e3);
    utimesSync(page, touched, touched);                              // a deploy of the page alone
    const after = await files();
    assert.notEqual(after.release, first.release, 'the site\'s release moved (release.js: a new version button)');
    assert.equal(after.play, first.play, 'the version of online play did not');
  } finally { utimesSync(page, was.atime, was.mtime); }
  const wasm = join(buildDir, 'cm0102_recomp.wasm'), later = new Date(Date.now() + 240000);
  utimesSync(wasm, later, later);                                    // a new engine
  assert.notEqual((await files()).play, first.play);
});

test('a Buy Me a Coffee link (CM_COFFEE_URL): in files.json when it is an https address, else none', async () => {
  const { coffeeUrl } = await import('../server.mjs');
  assert.equal(coffeeUrl('https://buymeacoffee.com/someone'), 'https://buymeacoffee.com/someone');
  for (const bad of [undefined, '', 'http://buymeacoffee.com/x', 'javascript:alert(1)', 'not a url']) assert.equal(coffeeUrl(bad), null, String(bad));
  assert.equal((await (await fetch(`${base}/files.json`)).json()).coffee, null, 'none set: none');
  const { youtubeUrl } = await import('../server.mjs');
  assert.equal(youtubeUrl('https://www.youtube.com/@CM0102inBrowser'), 'https://www.youtube.com/@CM0102inBrowser');
  assert.equal(youtubeUrl('https://youtu.be/abc'), 'https://youtu.be/abc');
  for (const bad of [undefined, '', 'http://www.youtube.com/@x', 'https://youtube.com.evil.example/@x', 'https://buymeacoffee.com/x']) assert.equal(youtubeUrl(bad), null, String(bad));
  assert.equal((await (await fetch(`${base}/files.json`)).json()).youtube, null, 'none set: none');
  const two = createApp({ gameDir, buildDir, manifestPath, site: { coffee: 'https://buymeacoffee.com/someone', youtube: 'https://www.youtube.com/@CM0102inBrowser' } });
  await new Promise((r) => two.listen(0, '127.0.0.1', r));
  try {
    const info = await (await fetch(`http://127.0.0.1:${two.address().port}/files.json`)).json();
    assert.equal(info.coffee, 'https://buymeacoffee.com/someone');
    assert.equal(info.youtube, 'https://www.youtube.com/@CM0102inBrowser', 'the video guides, for the footer and Help');
  } finally { two.close(); }
});

test("an account's deletion runs each cleanup on its own, and tries a failed one again", async () => {
  const calls = [], logs = [];
  let sharesLeft = 1;
  const steps = {
    statistics: async (sub) => { calls.push(`statistics ${sub}`); throw new Error('store down'); },
    shares: async (sub) => { calls.push(`shares ${sub}`); if (sharesLeft-- > 0) throw new Error('timeout'); },
    draw: async (sub) => { calls.push(`draw ${sub}`); },
  };
  const { failed, retried } = await forgetAccount('s1', steps, { log: (t) => logs.push(t), waits: [0, 0] });
  assert.ok(calls.includes('draw s1'), 'the draw is forgotten although the statistics and shares failed');
  assert.deepEqual(failed, ['statistics', 'shares'], 'the first round: every step tried once');
  const left = await retried;
  assert.equal(calls.filter((c) => c === 'shares s1').length, 2, 'shares tried again, and kept then');
  assert.equal(calls.filter((c) => c === 'statistics s1').length, 3, 'statistics: the first try and two more');
  assert.deepEqual(left, ['statistics']);
  assert.ok(logs.some((l) => /statistics of s1.*store down/.test(l)), logs.join('\n'));
});

// A store in memory, with what the record of a deletion's leftovers needs (put, getBuffer, delete, list).
function memStore() {
  const m = new Map();
  return { m, async put(k, b) { m.set(k, Buffer.from(b)); }, async getBuffer(k) { return m.get(k) ?? null; },
    async delete(k) { m.delete(k); }, async list(p) { return [...m.keys()].filter((k) => k.startsWith(p)).map((key) => ({ key })); } };
}

test("a deletion's cleanup that still fails is kept in the store, and a restart takes it up again", async () => {
  const s3 = memStore(), logs = [], calls = [];
  let statsUp = false;
  const steps = {
    statistics: async (sub) => { calls.push(`statistics ${sub}`); if (!statsUp) throw new Error('store down'); },
    shares: async (sub) => { calls.push(`shares ${sub}`); },
    draw: async (sub) => { calls.push(`draw ${sub}`); },
  };
  const { retried } = await forgetAccount('s2', steps, { s3, log: (t) => logs.push(t), waits: [0] });
  assert.deepEqual(JSON.parse(s3.m.get('forget/s2.json')).steps, ['statistics'], 'kept after the first round');
  assert.deepEqual(await retried, ['statistics']);
  assert.ok(s3.m.has('forget/s2.json'), 'still kept when the tries ran out');
  // The server starts again (the record is all it has); the statistics answer now.
  statsUp = true; calls.length = 0;
  const done = await forgetLeftovers(s3, steps, { log: (t) => logs.push(t), waits: [] });
  await Promise.all(done.map((d) => d.retried));
  assert.deepEqual(calls, ['statistics s2'], 'only the step left, for that account');
  assert.ok(!s3.m.has('forget/s2.json'), 'the record goes once all is done');
});

test("a deletion whose cleanup all works leaves no record", async () => {
  const s3 = memStore();
  const { failed, retried } = await forgetAccount('s3', { draw: async () => {} }, { s3, log: () => {}, waits: [0] });
  assert.deepEqual([failed, await retried, [...s3.m.keys()]], [[], [], []]);
});

test("a cleanup finished at a new sign-in stops the old retries: the new account's data stays", async () => {
  const s3 = memStore(), calls = [];
  let sharesUp = false;
  const steps = { shares: async (sub) => { calls.push(sub); if (!sharesUp) throw new Error('timeout'); } };
  const { retried } = await forgetAccount('s4', steps, { s3, log: () => {}, waits: [40] });
  sharesUp = true;
  await finishPending('s4', steps, { s3, log: () => {} });           // the sign-in, before the account is made again
  assert.ok(!s3.m.has('forget/s4.json'));
  assert.equal(calls.length, 2, 'the first round and the sign-in');
  assert.deepEqual(await retried, []);
  assert.equal(calls.length, 2, 'the old retry did not run on the new account');
});

test("a cleanup that still fails at a new sign-in refuses it, and is kept", async () => {
  const s3 = memStore();
  const steps = { draw: async () => { throw new Error('store down'); } };
  await forgetAccount('s5', steps, { s3, log: () => {}, waits: [] });
  await assert.rejects(finishPending('s5', steps, { s3, log: () => {} }), /draw/);
  assert.ok(s3.m.has('forget/s5.json'));
  await finishPending('s6', steps, { s3, log: () => {} });            // nothing pending: nothing run, no error
});

test("a restart's leftovers stop when a sign-in has finished them meanwhile", async () => {
  const s3 = memStore(), calls = [];
  let up = false;
  const steps = { stats: async (sub) => { calls.push(sub); if (!up) throw new Error('down'); } };
  await forgetAccount('s7', steps, { s3, log: () => {}, waits: [] });
  const [r] = await forgetLeftovers(s3, steps, { log: () => {}, waits: [40] });
  up = true;
  await finishPending('s7', steps, { s3, log: () => {} });
  await r.retried;
  assert.equal(calls.length, 3, 'first round, the restart, the sign-in; the restart\'s retry did not run');
});

// Review C1 (docs/codereview/2026-12-05-forget-late-round.md): two machines (two instances of the module). A's retry
// round is still running when the player signs in on B, which finishes the cleanup and makes the account again. A's
// round must not put its record back, and neither A's later retries nor the next start may touch the new account.
test("a retry round that ends after a sign-in made the account again: no record comes back, nothing runs on the new account", async () => {
  const A = await import('../server.mjs?machine=a'), B = await import('../server.mjs?machine=b'), C = await import('../server.mjs?machine=c');
  const s3 = memStore(), calls = [];
  const exists = async (sub) => s3.m.has(`accounts/${sub}.json`);
  let round = 0;
  const on = (who) => ({
    shares: async (sub) => {
      calls.push(`${who} shares ${sub}`);
      if (who === 'A' && round++ === 0) throw new Error('timeout');
      if (who === 'A') await new Promise((ok) => setTimeout(ok, 120));    // the retry: slow, then it works
    },
    draw: async (sub) => { calls.push(`${who} draw ${sub}`); if (who === 'A') throw new Error('store down'); },
  });
  const { retried } = await A.forgetAccount('x', on('A'), { s3, log: () => {}, waits: [20, 200], exists });
  await new Promise((ok) => setTimeout(ok, 60));                      // A's first retry is running now
  await B.finishPending('x', on('B'), { s3, log: () => {} });           // the sign-in on machine B
  await s3.put('accounts/x.json', '{}');                                // the account made again
  const signedIn = calls.length;
  await retried;
  assert.deepEqual(calls.slice(signedIn), [], 'no step of A after the sign-in');
  assert.ok(!s3.m.has('forget/x.json'), 'A\'s round did not put its record back');
  const done = await C.forgetLeftovers(s3, on('restart'), { log: () => {}, waits: [], exists });
  await Promise.all(done.map((d) => d.retried));
  assert.deepEqual(calls.slice(signedIn), [], 'the next start runs nothing on the new account');
});

test("the draw's news stop link: a sealed token names its account, and nothing else passes", async () => {
  const { newsToken, newsSub } = newsLinks('a session secret, long enough for the test');
  assert.equal(newsSub(newsToken('123')), '123');
  assert.equal(newsSub('nonsense'), null);
  assert.equal(newsLinks('another secret of another server, long').newsSub(newsToken('123')), null);
  const { sealer } = await import('../auth.mjs');
  assert.equal(newsSub(sealer('a session secret, long enough for the test').seal('s', { sub: '123' }, 60)), null, 'a session cookie is no stop link');
  assert.deepEqual(newsLinks(''), {}, 'no secret: no links (and no news)');
});

// The hop (docs/web-port/ios-reload-memory.md, section 8): the site's other address answers /hop with a redirect
// straight back to the site's own address, and files.json tells the page where that other address is.
test('/hop: a redirect to the site\'s own address only, with the query; files.json names the other address', async () => {
  const hop = createApp({ gameDir, buildDir, manifestPath, publicUrl: 'https://game.example', hopUrl: 'https://game-app.fly.dev/hop' });
  await new Promise((r) => hop.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${hop.address().port}`;
  try {
    for (const host of ['game-app.fly.dev', 'game.example', 'evil.example']) {
      const r = await fetch(`${base}/hop?fresh=1&engine=asyncify&to=https://evil.example/`, { redirect: 'manual', headers: { host } });
      assert.equal(r.status, 302);
      assert.equal(r.headers.get('location'), 'https://game.example/?fresh=1&engine=asyncify&to=https://evil.example/');
      assert.equal(r.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await (await fetch(`${base}/files.json`)).json()).hop, 'https://game-app.fly.dev/hop');
  } finally { hop.close(); }
  // A site with no address of its own (a computer at home), or with no other address: no hop.
  const plain = createApp({ gameDir, buildDir, manifestPath });
  await new Promise((r) => plain.listen(0, '127.0.0.1', r));
  try {
    assert.equal((await fetch(`http://127.0.0.1:${plain.address().port}/hop`, { redirect: 'manual' })).status, 404);
    assert.equal((await (await fetch(`http://127.0.0.1:${plain.address().port}/files.json`)).json()).hop, null);
  } finally { plain.close(); }
  const { hopFromEnv } = await import('../server.mjs');
  assert.equal(hopFromEnv({ CM_PUBLIC_URL: 'https://cm0102.app', FLY_APP_NAME: 'cm0102-web' }), 'https://cm0102-web.fly.dev/hop');
  assert.equal(hopFromEnv({ CM_PUBLIC_URL: 'https://cm0102-web.fly.dev', FLY_APP_NAME: 'cm0102-web' }), null, 'the same address: no other site');
  assert.equal(hopFromEnv({ CM_PUBLIC_URL: 'https://cm0102.app', CM_HOP_URL: 'https://other.example/hop' }), 'https://other.example/hop');
  assert.equal(hopFromEnv({ CM_PUBLIC_URL: 'https://cm0102.app', CM_HOP_URL: 'off', FLY_APP_NAME: 'cm0102-web' }), null);
  assert.equal(hopFromEnv({ FLY_APP_NAME: 'cm0102-web' }), null, 'no address of its own to come back to');
});
