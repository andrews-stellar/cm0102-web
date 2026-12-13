// The page's sync with the cloud (account.js createCloudSync) as a whole, against a stand-in of the server and the
// store (a fetch of its own) and of the engine's file system: what it records and sends, not only what it plans.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { fakeSaveBytes } from './fakes.mjs';
import { createCloudSync } from '../account.js';
import { memFS } from './memfs.mjs';

const S1 = '1'.repeat(64), S2 = '2'.repeat(64);
let realFetch, puts;
beforeEach(() => { realFetch = globalThis.fetch; puts = []; });
afterEach(() => { globalThis.fetch = realFetch; });

// The server and the store: the list gives version 1 (E1, S1); by the time the save is fetched, another device has sent
// version 2 (E2, S2), so the link to get it (direct=get, which heads the object then) gives version 2.
function standIn(list, v2) {
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://page'), method = opts.method ?? 'GET';
    if (u.pathname === '/api/saves' && method === 'GET') return json({ saves: list, maxSaves: 30, store: 's1' });
    if (u.searchParams.get('direct') === 'get') return json({ direct: true, url: 'https://store/get', etag: '"E2"', saved: v2.saved, rawSize: v2.bytes.length, sha: S2 });
    if (u.href === 'https://store/get') return new Response(gzipSync(v2.bytes));
    if (u.searchParams.get('direct') === 'put') {
      const name = decodeURIComponent(u.pathname.split('/').pop());
      puts.push({ name, ...JSON.parse(opts.body) });
      return json({ direct: true, url: `https://store/put/${encodeURIComponent(name)}`, headers: {}, key: 'incoming/1-aaaaaaaaaaaa.gz' });
    }
    if (u.href.startsWith('https://store/put/')) return new Response('', { status: 200 });
    if (u.searchParams.get('direct') === 'done') return json({ etag: `"E${puts.length + 2}"`, size: 10, rawSize: 10, saved: 1 });
    return json({ error: `not in the stand-in: ${method} ${u.href}` }, 404);
  };
}

test('a save fetched after the list changed is recorded with the fingerprint of the version it got, never the list\'s (code review C17)', async () => {
  const v2 = { bytes: fakeSaveBytes(52), saved: 5000 };
  standIn([{ name: 'New.sav', etag: '"E1"', rawSize: 4, saved: 4000, sha: S1 }], v2);
  const FS = memFS();
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  const jobs = await sync.run({ replace: true });
  assert.deepEqual(jobs.map((j) => `${j.do} ${j.name}`), ['down New.sav']);
  const state = JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' }));
  assert.equal(state.saves['New.sav'].etag, '"E2"');
  assert.equal(state.saves['New.sav'].sha, S2, 'the fetched version\'s fingerprint');
  assert.equal(state.prints?.['New.sav']?.sha ?? S2, S2);
});

test('kept twice with a newer version fetched: the "(other device)" copy goes up with its own fingerprint, not the list\'s (code review C17)', async () => {
  const v0 = fakeSaveBytes(50), here = fakeSaveBytes(51), v2 = { bytes: fakeSaveBytes(52), saved: 9000 };
  standIn([{ name: 'Career.sav', etag: '"E1"', rawSize: v0.length, saved: 8000, sha: S1 }], v2);
  const FS = memFS();
  FS.writeFile('/user/Career.sav', here);
  FS.utime('/user/Career.sav', 7000, 7000);                       // changed here, older than the cloud's: kept twice
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Career.sav': { etag: '"E0"', size: v0.length, mtime: 1000 } } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  const jobs = await sync.run({ replace: true });
  assert.deepEqual(jobs.map((j) => `${j.do} ${j.name}`), ['both Career.sav']);
  const copy = puts.find((p) => p.name === 'Career (other device).sav');
  assert.ok(copy, `the copy went up: ${JSON.stringify(puts)}`);
  assert.notEqual(copy.sha256, S1, 'never the fingerprint of the version the list named');
  assert.ok(copy.sha256 === undefined || copy.sha256 === S2);
  const state = JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' }));
  assert.notEqual(state.prints?.['Career (other device).sav']?.sha, S1);
  assert.notEqual(state.saves['Career (other device).sav']?.sha, S1);
});

// The store, when another device sends version 2 between the link (which names version 1) and the download. honours:
// whether the store answers If-Match (S3 does: 412); a store that does not still gives the ETag of what it sends.
function racingStore({ honours = true } = {}) {
  const v2 = fakeSaveBytes(53), links = [], gets = [];
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://page'), method = opts.method ?? 'GET';
    if (u.pathname === '/api/saves' && method === 'GET') return json({ saves: [{ name: 'Raced.sav', etag: '"E1"', rawSize: 4, saved: 4000, sha: S1 }], maxSaves: 30, store: 's1' });
    if (u.searchParams.get('direct') === 'get') {
      links.push(links.length ? 'E2' : 'E1');                     // the first link was made while version 1 was there
      return json(links.length === 1 ? { direct: true, url: 'https://store/get', etag: '"E1"', saved: 4000, sha: S1 }
        : { direct: true, url: 'https://store/get', etag: '"E2"', saved: 5000, sha: S2 });
    }
    if (u.href === 'https://store/get') {
      const ifMatch = new Headers(opts.headers).get('if-match');
      gets.push(ifMatch);
      if (honours && ifMatch && ifMatch !== '"E2"') return new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 });
      return new Response(gzipSync(v2), { headers: { etag: '"E2"' } });   // version 2 is what the store has now
    }
    return json({ error: `not in the stand-in: ${method} ${u.href}` }, 404);
  };
  return { v2, links, gets };
}

for (const honours of [true, false]) {
  test(`a download is pinned to the version its link names: changed between the link and the GET, a new link is asked for (${honours ? 'the store answers If-Match' : 'the store ignores If-Match, its ETag tells'})`, async () => {
    const race = racingStore({ honours });
    const FS = memFS();
    const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
    const jobs = await sync.run({ replace: true });
    assert.deepEqual(jobs.map((j) => `${j.do} ${j.name}`), ['down Raced.sav']);
    const state = JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' }));
    assert.ok(Buffer.from(FS.readFile('/user/Raced.sav')).equals(race.v2), 'version 2\'s bytes');
    assert.deepEqual([state.saves['Raced.sav'].etag, state.saves['Raced.sav'].sha], ['"E2"', S2], 'recorded with version 2\'s etag and fingerprint');
    assert.deepEqual(race.links, ['E1', 'E2'], 'a second link, for the version there now');
    assert.equal(race.gets[0], '"E1"', 'the GET names the link\'s version (If-Match)');
  });
}

// The owner, 13 December 2026: a deletion of an account's cloud files (draw.mjs, cloudend.mjs, christmas.mjs: dropCloudFiles
// works on the store only) must never take a save out of the browser. The page sees "in my record, not in the cloud": that is
// a save only here, never a deleted one.
test('the account\'s cloud files were dropped: every save here stays, listed, with its bytes, and nothing is sent', async () => {
  const a = fakeSaveBytes(61), b = fakeSaveBytes(62);
  standIn([], { bytes: a, saved: 1 });                              // the cloud's list is empty now
  const FS = memFS();
  FS.writeFile('/user/Career.sav', a); FS.utime('/user/Career.sav', 7000, 7000);
  FS.writeFile('/user/Second.sav', b); FS.utime('/user/Second.sav', 8000, 8000);
  FS.writeFile('/user/backups/Career.sav.1', a);                    // an older copy of a save that is here
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: {
    'Career.sav': { etag: '"E1"', size: a.length, mtime: 7000 }, 'Second.sav': { etag: '"E2"', size: b.length, mtime: 8000 } } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  const jobs = await sync.run({ replace: true });
  assert.equal(jobs.length, 0, 'nothing to do: the saves here are unchanged, and are not sent again');
  assert.deepEqual(puts, [], 'nothing went up');
  assert.deepEqual([...FS.readFile('/user/Career.sav')], [...a], 'the save and its bytes stay');
  assert.deepEqual([...FS.readFile('/user/Second.sav')], [...b]);
  assert.ok(FS.files.has('/user/backups/Career.sav.1'), 'its older copy stays');
  const { listSaves } = await import('../saves.js');
  assert.deepEqual(listSaves(FS).saves.map((f) => f.name).sort(), ['Career.sav', 'Second.sav'], 'both listed (and so playable)');
  const state = JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' }));
  assert.ok(state.saves['Career.sav']?.removed, 'recorded as only here (as when removed from the cloud in Saved games)');
});

test('the cloud is empty and a save here changed afterwards: it is a save to send again only when the account has Cloud Saves (the page runs no sync otherwise)', async () => {
  const a = fakeSaveBytes(63), a2 = fakeSaveBytes(64);
  standIn([], { bytes: a, saved: 1 });
  const FS = memFS();
  FS.writeFile('/user/Career.sav', a2); FS.utime('/user/Career.sav', 9000, 9000);   // played since
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Career.sav': { etag: '"E1"', size: a.length, mtime: 7000, removed: true } } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  const jobs = await sync.run({ replace: true });
  assert.deepEqual(jobs.map((j) => `${j.do} ${j.name}`), ['up Career.sav'], 'a changed save goes up again (the page starts this sync only for an account with Cloud Saves: loader.js startCloud)');
  assert.deepEqual([...FS.readFile('/user/Career.sav')], [...a2], 'and the save here is never removed');
});

test('the cloud cannot be read (an error, or a refusal): the saves here are not touched', async () => {
  const a = fakeSaveBytes(65);
  for (const status of [403, 500]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'no' }), { status, headers: { 'content-type': 'application/json' } });
    const FS = memFS();
    FS.writeFile('/user/Career.sav', a);
    FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Career.sav': { etag: '"E1"', size: a.length, mtime: 7000 } } }));
    const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
    await sync.run({ replace: true }).catch(() => {});
    assert.ok(FS.files.has('/user/Career.sav'), `status ${status}: the save stays`);
    assert.deepEqual([...FS.readFile('/user/Career.sav')], [...a]);
  }
});
