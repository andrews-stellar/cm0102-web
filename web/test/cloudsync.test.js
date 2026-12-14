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
function standIn(list, v2, more = {}) {
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://page'), method = opts.method ?? 'GET';
    if (u.pathname === '/api/saves' && method === 'GET') return json({ saves: list, maxSaves: 30, store: 's1', ...more });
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

// Older copies (backups/) of a game that the cloud kept alive, whose main save is not in this browser (the game's own Delete
// leaves the copies): removeOrphanCopies keeps them while the cloud holds the save (cloud.keeps). When the account's cloud
// files are dropped (draw.mjs, cloudend.mjs, christmas.mjs) the next sync forgot the save, keeps() turned false and the
// copies went: a cloud deletion removed files of the browser. They must stay.
test('the cloud lost a save that is not in this browser: its older copies stay (a cloud deletion never removes the browser\'s files)', async () => {
  const { removeOrphanCopies, listSaves } = await import('../saves.js');
  const v = fakeSaveBytes(70);
  standIn([], { bytes: v, saved: 1 });                              // the cloud's list is empty: its files were dropped
  const FS = memFS();
  FS.writeFile('/user/backups/Lost.1.sav', v); FS.writeFile('/user/backups/Lost.2.sav', v);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Lost.sav': { etag: '"E1"', size: v.length, mtime: 7000 } } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  assert.equal(sync.keeps('Lost.sav'), true, 'before the drop the cloud holds it');
  await sync.run({ replace: false });
  const gone = removeOrphanCopies(FS, { inCloud: (name) => Boolean(sync.keeps(name)) });
  assert.equal(gone.n, 0, 'nothing is removed');
  assert.deepEqual(listSaves(FS).backups.map((f) => f.name).sort(), ['Lost.1.sav', 'Lost.2.sav']);
});

test('a visit with no sync (the account has no Cloud Saves now): the sync file still keeps the older copies of its cloud saves', async () => {
  const { removeOrphanCopies } = await import('../saves.js');
  const { syncedNames } = await import('../account.js');
  const v = fakeSaveBytes(71);
  const FS = memFS();
  FS.writeFile('/user/backups/Gone.1.sav', v); FS.writeFile('/user/backups/Deleted.1.sav', v);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Gone.sav': { etag: '"E1"', size: 4, mtime: 1 }, 'Away.sav': { etag: null, size: 4, mtime: 1, removed: true } }, lost: { 'Lost.sav': 5 } }));
  const synced = syncedNames(FS);
  assert.deepEqual([...synced].sort(), ['gone.sav', 'lost.sav'], 'the held ones and the lost ones, not one the player removed from the cloud');
  const gone = removeOrphanCopies(FS, { inCloud: (name) => synced.has(name.toLowerCase()) });
  assert.equal(gone.n, 1, 'only the copy of a save the sync never knew goes (a save deleted by the player)');
  assert.ok(FS.files.has('/user/backups/Gone.1.sav'));
  assert.ok(!FS.files.has('/user/backups/Deleted.1.sav'));
});

test('the lost name goes when the save is here again, when the player removes it, and when no copy of it is left', async () => {
  const v = fakeSaveBytes(72);
  const mk = () => {
    standIn([], { bytes: v, saved: 1 });
    const FS = memFS();
    FS.writeFile('/user/backups/Lost.1.sav', v);
    FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: { 'Lost.sav': { etag: '"E1"', size: v.length, mtime: 7000 } } }));
    return { FS, sync: createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' }) };
  };
  let { FS, sync } = mk();
  await sync.run({ replace: false });
  assert.equal(sync.keeps('Lost.sav'), true, 'lost from the cloud, its copies kept');
  FS.writeFile('/user/Lost.sav', v); FS.utime('/user/Lost.sav', 7000, 7000);          // the save is here again
  await sync.run({ replace: false });
  const lostNow = () => JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' })).lost?.['Lost.sav'];
  assert.equal(lostNow(), undefined, 'here again: an ordinary save (it goes up to the cloud as one), no longer a lost name');
  ({ FS, sync } = mk());
  await sync.run({ replace: false });
  await sync.remove('Lost.sav');                                                     // the player's own removal in Saved games
  assert.equal(sync.keeps('Lost.sav'), false, 'removed by the player: its copies may go');
  ({ FS, sync } = mk());
  await sync.run({ replace: false });
  FS.unlink('/user/backups/Lost.1.sav');
  sync.forgetLost([]);                                                               // no copy of it is left
  assert.equal(sync.keeps('Lost.sav'), false);
  assert.equal(JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' })).lost?.['Lost.sav'], undefined, 'and it is gone from the file');
});

// Review C121: another account's first sync on this browser started a fresh state and its first keep() wrote the sync file
// without the first account's lost names; the next start removed the older copies the fix had kept.
test('another account signs in on this browser: the names the first account\'s cloud had or lost still keep their older copies (C121)', async () => {
  const { removeOrphanCopies } = await import('../saves.js');
  const { syncedNames } = await import('../account.js');
  const v = fakeSaveBytes(73), w = fakeSaveBytes(74);
  const json = (o) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url, 'http://page');
    if (u.pathname === '/api/saves' && (opts.method ?? 'GET') === 'GET') return json({ saves: [{ name: 'Other.sav', etag: '"B1"', rawSize: w.length, saved: 5000, sha: S2 }], maxSaves: 30, store: 's1' });
    if (u.searchParams.get('direct') === 'get') return json({ direct: true, url: 'https://store/get', etag: '"B1"', saved: 5000, rawSize: w.length, sha: S2 });
    if (u.href === 'https://store/get') return new Response(gzipSync(w));
    return json({ error: 'not in the stand-in' }, 404);
  };
  const FS = memFS();
  for (const n of ['Lost.1.sav', 'Held.1.sav', 'Deleted.1.sav']) FS.writeFile(`/user/backups/${n}`, v);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1',
    saves: { 'Held.sav': { etag: '"E1"', size: 4, mtime: 1 } }, lost: { 'Lost.sav': 5 } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'b@example.com' });
  const jobs = await sync.run({ replace: true });
  assert.deepEqual(jobs.map((j) => `${j.do} ${j.name}`), ['down Other.sav'], 'account B\'s first sync writes the file');
  const synced = syncedNames(FS);
  assert.ok(synced.has('lost.sav') && synced.has('held.sav'), `still known: ${[...synced]}`);
  assert.equal(sync.keeps('Lost.sav'), true);
  const gone = removeOrphanCopies(FS, { inCloud: (name) => sync.keeps(name) || synced.has(name.toLowerCase()) });
  assert.equal(gone.n, 1, 'only the copy of a save the sync never knew goes');
  assert.ok(FS.files.has('/user/backups/Lost.1.sav') && FS.files.has('/user/backups/Held.1.sav'));
});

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

// Follow-up 1 of the deep review (14 December 2026): a sync that finds another cloud store (a new bucket, or the store reset)
// started over with no records, so the names the old store held were in neither the records nor state.lost, and the next start
// removed their older copies. An unknown or reset store never counts as "deleted on purpose": the names stay known as lost.
test('another cloud store (a store id never seen, or the store reset): the older copies of the saves the old store held stay', async () => {
  const { removeOrphanCopies } = await import('../saves.js');
  const { syncedNames } = await import('../account.js');
  const v = fakeSaveBytes(75);
  for (const before of ['s0', undefined]) {
    // the new store ('s1') has only a save of another device, which comes down (and the sync file is written)
    standIn([{ name: 'New.sav', etag: '"E1"', rawSize: v.length, saved: 4000, sha: S1 }], { bytes: v, saved: 4000 });
    const FS = memFS();
    FS.writeFile('/user/backups/Old.1.sav', v); FS.writeFile('/user/backups/Never.1.sav', v);
    FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', ...(before ? { store: before } : {}), saves: { 'Old.sav': { etag: '"E1"', size: v.length, mtime: 7000 } } }));
    const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
    await sync.run({ replace: false });
    const synced = syncedNames(FS);
    assert.ok(synced.has('old.sav'), `store ${before}: the old store's save is still known: ${[...synced]}`);
    const gone = removeOrphanCopies(FS, { inCloud: (name) => sync.keeps(name) || synced.has(name.toLowerCase()) });
    assert.equal(gone.n, 1, 'only the copy of a save no store ever had goes');
    assert.ok(FS.files.has('/user/backups/Old.1.sav'));
  }
});

// Follow-up 2: the lost name of a save that is here again goes, whatever the case of its file's name (the engine finds files
// without case; the rest of the code compares names in lower case).
test('the lost name goes when the save is here again under another case', async () => {
  const v = fakeSaveBytes(76);
  standIn([], { bytes: v, saved: 1 });
  const FS = memFS();
  FS.writeFile('/user/LOST.sav', v); FS.utime('/user/LOST.sav', 7000, 7000);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: {}, lost: { 'Lost.sav': 5 } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  await sync.run({ replace: false }).catch(() => {});
  assert.equal(JSON.parse(FS.readFile('/user/.cloud-sync.json', { encoding: 'utf8' })).lost?.['Lost.sav'], undefined);
});

// Follow-up 2: the start's tidy-up of older copies (loader.js) never throws: an exception there left the game loading for ever.
test('the tidy-up of older copies reports an error and goes on (a forgetLost or a read that throws)', async () => {
  const { tidyCopies } = await import('../account.js');
  const v = fakeSaveBytes(77);
  const FS = memFS();
  FS.writeFile('/user/backups/Gone.1.sav', v);
  const logs = [];
  const cloud = { keeps: () => false, holds: () => false, forgetLost: () => { throw new Error('boom'); } };
  const gone = tidyCopies(FS, { cloud, log: (t) => logs.push(t) });
  assert.equal(gone.n, 1, 'the orphan copy still goes');
  assert.ok(logs.some((l) => /^page: .*boom/.test(l)), `the error is in the log: ${logs}`);
  const bad = { keeps: () => { throw new Error('bang'); }, holds: () => false, forgetLost: () => {} };
  FS.writeFile('/user/backups/Other.1.sav', v);
  assert.deepEqual(tidyCopies(FS, { cloud: bad, log: (t) => logs.push(t) }), { n: 0, bytes: 0 }, 'nothing removed when the check fails');
  assert.ok(FS.files.has('/user/backups/Other.1.sav'));
  assert.ok(logs.some((l) => /bang/.test(l)));
});

// Follow-up 3: a save the player removed from the cloud on another device (the list's deleted markers) has its older copies
// made before the removal tidied here; a copy made after it, a save here, a save in the cloud and a drop without a marker keep theirs.
test('a marker of a removal on purpose: the older copies made before it go at the start; without one they stay', async () => {
  const { tidyCopies, syncedNames } = await import('../account.js');
  const v = fakeSaveBytes(78);
  standIn([{ name: 'Held.sav', etag: '"H1"', rawSize: v.length, saved: 4000, sha: S1 }], { bytes: v, saved: 4000 },
    { deleted: [{ name: 'gone.sav', at: 5000 }, { name: 'Here.sav', at: 5000 }, { name: 'Held.sav', at: 5000 }] });
  const FS = memFS();
  const copy = (n, t) => { FS.writeFile(`/user/backups/${n}`, v); FS.utime(`/user/backups/${n}`, t, t); };
  copy('Gone.1.sav', 1000); copy('Gone.2.sav', 9000);              // before and after the removal
  copy('Dropped.1.sav', 1000);                                       // gone from the cloud without a marker
  copy('Here.1.sav', 1000); FS.writeFile('/user/Here.sav', v); FS.utime('/user/Here.sav', 7000, 7000);
  copy('Held.1.sav', 1000);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1', saves: {
    'Gone.sav': { etag: '"E1"', size: v.length, mtime: 7000 }, 'Dropped.sav': { etag: '"E2"', size: v.length, mtime: 7000 },
    'Here.sav': { etag: '"E3"', size: v.length, mtime: 7000 }, 'Held.sav': { etag: '"H1"', size: v.length, mtime: 7000 } } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  await sync.run({ replace: false });
  const gone = tidyCopies(FS, { cloud: sync });
  assert.equal(gone.n, 1, 'one copy goes');
  assert.ok(!FS.files.has('/user/backups/Gone.1.sav'), 'the copy made before the removal');
  for (const n of ['Gone.2.sav', 'Dropped.1.sav', 'Here.1.sav', 'Held.1.sav']) assert.ok(FS.files.has(`/user/backups/${n}`), `${n} stays`);
  // The next visit, with no sync (an account without Cloud Saves now): the sync file alone keeps the same rule.
  copy('Gone.3.sav', 2000);
  assert.equal(tidyCopies(FS, {}).n, 1);
  assert.ok(!FS.files.has('/user/backups/Gone.3.sav') && FS.files.has('/user/backups/Gone.2.sav'));
  assert.ok(syncedNames(FS).has('gone.sav'), 'a copy of it is left, so its name stays known');
});

// Review C143: on a shared browser, account B inherits account A's lost names (C121); B's own markers must never match them,
// or B's removal of a save of the same name deletes A's older copies.
test('another account\'s markers never reach the lost names inherited from the account before (C143)', async () => {
  const { tidyCopies } = await import('../account.js');
  const v = fakeSaveBytes(79);
  standIn([], { bytes: v, saved: 1 }, { deleted: [{ name: 'Arsenal.sav', at: 5000 }] });
  const FS = memFS();
  FS.writeFile('/user/backups/Arsenal.1.sav', v); FS.utime('/user/backups/Arsenal.1.sav', 1000, 1000);
  FS.writeFile('/user/.cloud-sync.json', JSON.stringify({ account: 'a@example.com', store: 's1',
    saves: { 'Arsenal.sav': { etag: '"E1"', size: v.length, mtime: 7000 } }, deleted: { 'Arsenal.sav': 900 } }));
  const sync = createCloudSync({ FS, sync: () => {}, log: () => {}, toast: () => {}, account: 'b@example.com' });
  await sync.run({ replace: false });
  assert.equal(tidyCopies(FS, { cloud: sync }).n, 0, 'A\'s copy stays');
  assert.ok(FS.files.has('/user/backups/Arsenal.1.sav'));
  assert.equal(sync.deletedAt('Arsenal.sav'), undefined, 'no marker under B: neither B\'s nor A\'s');
});

// Review C142: only Saved games' Delete of a save in the cloud asks for a marker (?deleted=1); "Remove from the cloud" (it
// stays in this browser) does not, so the account's other browsers keep the older copies.
test('remove(name) sends a plain DELETE; remove(name, { deleted: true }) asks for the marker (C142)', async () => {
  const sent = [];
  globalThis.fetch = async (url, opts = {}) => { sent.push(`${opts.method ?? 'GET'} ${url}`); return new Response(null, { status: 204 }); };
  const sync = createCloudSync({ FS: memFS(), sync: () => {}, log: () => {}, toast: () => {}, account: 'a@example.com' });
  await sync.remove('A b.sav');
  await sync.remove('A b.sav', { deleted: true });
  assert.deepEqual(sent.filter((x) => x.startsWith('DELETE')), ['DELETE /api/saves/A%20b.sav', 'DELETE /api/saves/A%20b.sav?deleted=1']);
});
