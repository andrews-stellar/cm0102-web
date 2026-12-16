// Tests of the accounts and cloud saves (cloud.mjs, auth.mjs, s3.mjs) against a stand-in Google and S3 store
// (test/fakes.mjs). Run: cd web && npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomFillSync } from 'node:crypto';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { sealer, googleStart } from '../auth.mjs';
import { corsOrigins, createCloud, cloudFromEnv, validSaveName } from '../cloud.mjs';
import { createS3, signV4 } from '../s3.mjs';
import { createApp } from '../server.mjs';
import { fakeGoogle, fakeS3, fakeSaveBytes } from './fakes.mjs';
import { emptyLedger, record } from '../yearledger.js';
import { createYearLedger } from '../yearbook.js';
import { memFS } from './memfs.mjs';

let tmp, s3fake, google, base, server, logs, cloudApi;
const created = [];                                     // the welcomes the server would send (onAccountCreated)
const cleanupLeft = new Set(), cleanupAsked = [];       // accounts whose deletion's cleanup is still to finish (beforeAccountCreated)

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'cm0102-cloud-test-'));
  mkdirSync(join(tmp, 'game'));
  writeFileSync(join(tmp, 'manifest.tsv'), '');
  s3fake = await fakeS3({ pageSize: 2 });             // two keys a page: the listing must follow the continuation
  google = await fakeGoogle();
  logs = [];
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const cloud = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudUsers: ['Listed@Example.com'], upgradeUrl: 'https://example.com/support', maxSaves: 3, google: google.google, log: (t) => logs.push(t),
    onAccountCreated: (a) => { created.push(a); },
    beforeAccountCreated: async (sub) => { cleanupAsked.push(sub); if (cleanupLeft.has(sub)) throw new Error('cleanup still failing'); } });
  cloudApi = cloud;
  server = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'manifest.tsv'), cloud });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server.close(); s3fake.close(); google.close(); rmSync(tmp, { recursive: true, force: true }); });

// A browser, as far as these tests need one: cookies of the site, and redirects followed by hand.
function browser(at = base) {
  const jar = new Map();
  const keep = (r) => {
    for (const c of r.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, v] = [pair.slice(0, pair.indexOf('=')), pair.slice(pair.indexOf('=') + 1)];
      if (attrs.includes('Max-Age=0') || v === '') jar.delete(k); else jar.set(k, v);
    }
    return r;
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    jar,
    get: (path, headers = {}) => fetch(path.startsWith('http') ? path : `${at}${path}`, { redirect: 'manual', headers: { cookie: cookie(), ...headers } }).then(keep),
    send: (method, path, body, headers = {}) => fetch(`${at}${path}`, { method, body, redirect: 'manual',
      headers: { cookie: cookie(), 'x-cm': '1', ...headers } }).then(keep),
    // The whole sign-in: the site, Google, and back. Resolves to the last answer (the redirect to the page).
    async signIn(mode = 'page', more = '') {
      const start = await this.get(`/auth/google/start?mode=${mode}${more}`);
      assert.equal(start.status, 302);
      const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
      assert.equal(atGoogle.status, 302, 'Google sends the browser back');
      return this.get(atGoogle.headers.get('location'));
    },
  };
}

test('sealed tokens: open only unchanged, of their kind, and before they expire', () => {
  const s = sealer('a secret of the server, long enough');
  const t = s.seal('s', { sub: '1' }, 60);
  assert.deepEqual(s.open('s', t), { sub: '1' });
  assert.equal(s.open('o', t), null, 'a session is not a sign-in state');
  assert.equal(s.open('s', `${t.slice(0, -2)}AA`), null, 'a changed seal');
  const [body, mac] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ k: 's', d: { sub: '2' }, exp: 9e9 })).toString('base64url');
  assert.equal(s.open('s', `${forged}.${mac}`), null, 'a changed body');
  assert.equal(sealer('another secret of another server').open('s', t), null);
  assert.equal(s.open('s', s.seal('s', {}, -5)), null, 'expired');
  assert.equal(s.open('s', `${body}`), null);
  assert.equal(s.open('s', undefined), null);
});

test('the Google URL: code flow with PKCE, the state and the scopes', () => {
  const st = googleStart({ clientId: 'cid', redirectUri: 'https://x.fly.dev/auth/google/callback' });
  const u = new URL(st.url);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.equal(u.searchParams.get('scope'), 'openid email profile');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('state'), st.state);
  assert.ok(st.verifier.length >= 43 && st.state.length >= 32);
});

test('save names', () => {
  for (const ok of ['Arsenal.sav', 'Copa América (2).SAV', 'a b.sav']) assert.ok(validSaveName(ok), ok);
  for (const bad of ['x.sav/../../y.sav', 'a/b.sav', '.sav', 'notes.txt', 'temp_save_file.sav', ' a.sav', 'a\u0001.sav', 'x'.repeat(130) + '.sav', null])
    assert.equal(validSaveName(bad), false, String(bad));
});

test('without its settings the server has no accounts, and says so to the page', async () => {
  const { cloud, missing } = cloudFromEnv({});
  assert.equal(cloud, null);
  assert.ok(missing.includes('GOOGLE_CLIENT_ID') && missing.includes('BUCKET_NAME'));
  assert.ok(cloudFromEnv({ ...s3fake.env, GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', CM_SESSION_SECRET: 'short' }).missing[0].startsWith('CM_SESSION_SECRET'));
  assert.ok(cloudFromEnv({ ...s3fake.env, GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', CM_SESSION_SECRET: 'y'.repeat(32) }).cloud);
  const plain = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'manifest.tsv') });
  await new Promise((r) => plain.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${plain.address().port}`;
  assert.deepEqual(await (await fetch(`${at}/api/me`)).json(), { auth: false, early: { legend: false, features: {}, opened: {} } });
  assert.equal((await fetch(`${at}/api/saves`)).status, 404);
  assert.equal((await fetch(`${at}/auth/google/start`, { redirect: 'manual' })).status, 404);
  plain.close();
});

test('sign in with Google: the account, the session cookie, and a free plan', async () => {
  const b = browser();
  assert.deepEqual(await (await b.get('/api/me')).json(), { auth: true, user: null, offer: { price: '$5 a month', free: false, url: 'https://example.com/support' }, maxSaves: 3, early: { legend: false, features: {}, opened: {} } });
  google.user = { sub: '1000001', email: 'player@example.com', email_verified: true, name: 'A Player' };
  const back = await b.signIn();
  assert.equal(back.status, 303);
  assert.equal(back.headers.get('location'), '/?account=signed-in');
  assert.ok(b.jar.has('cm_session') && !b.jar.has('cm_oauth'), 'the session is set, the sign-in state is gone');
  const set = back.headers.getSetCookie().find((c) => c.startsWith('cm_session='));
  assert.match(set, /HttpOnly/);
  assert.match(set, /SameSite=Lax/);
  const me = await (await b.get('/api/me')).json();
  assert.equal(me.user.email, 'player@example.com');
  assert.equal(me.user.cloud, false);
  assert.equal(me.offer.url, 'https://example.com/support');
  assert.equal(me.user.cloudFrom, null);
  const record = JSON.parse(s3fake.objects.get('accounts/1000001.json').body);
  assert.equal(record.plan, 'free');
  assert.equal(record.email, 'player@example.com');
  assert.deepEqual((await (await b.get('/api/saves')).json()).saves, [], 'the free plan: nothing in the cloud (reading is allowed, read only)');
  assert.equal((await b.send('PUT', '/api/saves/a.sav', gzipSync(fakeSaveBytes()))).status, 403);
  // Signing out.
  assert.equal((await b.send('POST', '/auth/logout')).status, 204);
  assert.deepEqual(await (await b.get('/api/me')).json(), { auth: true, user: null, offer: { price: '$5 a month', free: false, url: 'https://example.com/support' }, maxSaves: 3, early: { legend: false, features: {}, opened: {} } });
});

test('statistics of an account: a new one is counted from its sign-in, even after a No in the browser; an older one is told once; the player turns them off and on', async () => {
  const record = (sub) => JSON.parse(s3fake.objects.get(`accounts/${sub}.json`).body);
  // A new account: the sign-in dialog said that play is counted.
  const fresh = browser();
  google.user = { sub: '1000301', email: 'new@example.com', email_verified: true, name: 'New' };
  await fresh.signIn();
  assert.equal((await (await fresh.get('/api/me')).json()).user.stats, 'on', 'counted from the sign-in');
  assert.equal(record('1000301').stats, 'on');
  assert.ok(record('1000301').statsTold, 'told at the sign-in');
  assert.equal(await cloudApi.statsOf('1000301'), 'on');
  // A new account from a browser whose player said No before: the No does not carry over (Help turns it off again).
  const no = browser();
  google.user = { sub: '1000302', email: 'no@example.com', email_verified: true, name: 'No' };
  await no.signIn('page', '&stats=off');
  assert.equal((await (await no.get('/api/me')).json()).user.stats, 'on', 'counted: an earlier No of the browser does not carry over');
  // An account made before: not told yet (null), so the page shows the notice once; signing in again changes nothing.
  s3fake.objects.set('accounts/1000303.json', { body: Buffer.from(JSON.stringify({ sub: '1000303', email: 'old@example.com', plan: 'free', created: '2026-10-01T00:00:00.000Z' })), etag: '"old"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
  const old = browser();
  google.user = { sub: '1000303', email: 'old@example.com', email_verified: true, name: 'Old' };
  await old.signIn();
  assert.equal((await (await old.get('/api/me')).json()).user.stats, null, 'an older account is not counted until it is told');
  assert.equal(await cloudApi.statsOf('1000303'), null);
  const answer = (b, body) => b.send('POST', '/api/account/stats', JSON.stringify(body), { 'content-type': 'application/json' });
  assert.equal((await answer(browser(), { on: true })).status, 401, 'signed in only');
  assert.equal((await answer(old, { on: 'yes' })).status, 400);
  const ok = await answer(old, { on: true });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { stats: 'on' });
  assert.equal((await (await old.get('/api/me')).json()).user.stats, 'on');
  assert.ok(record('1000303').statsTold, 'told: the notice does not come again');
  assert.equal(record('1000303').created, '2026-10-01T00:00:00.000Z', 'the rest of the record stays');
  assert.deepEqual(await (await answer(old, { on: false })).json(), { stats: 'off' });
  assert.equal(await cloudApi.statsOf('1000303'), 'off', 'turned off: at once, not after a minute');
});

test('the game options of an account: kept with it, only the kept options and their words, signed in only', async () => {
  const b = browser();
  google.user = { sub: '1000351', email: 'opts@example.com', email_verified: true, name: 'Opts' };
  await b.signIn();
  assert.deepEqual((await (await b.get('/api/me')).json()).user.options, {}, 'none yet');
  const put = (who, body) => who.send('POST', '/api/account/options', JSON.stringify(body), { 'content-type': 'application/json' });
  assert.equal((await put(browser(), { changes: { school_wonderkids: 'on' } })).status, 401, 'signed in only');
  assert.equal((await put(b, { changes: 'on' })).status, 400);
  const ok = await put(b, { changes: { school_wonderkids: 'on', uncapped_attributes: 'off', display: 'classic', evil: 'x', sound: '<b>' } });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { options: { uncapped_attributes: 'off', school_wonderkids: 'on' } }, 'display stays with the device; unknown names and odd values dropped');
  assert.deepEqual((await (await b.get('/api/me')).json()).user.options, { uncapped_attributes: 'off', school_wonderkids: 'on' }, 'another device gets them');
  const rec = JSON.parse(s3fake.objects.get('accounts/1000351.json').body);
  assert.equal(rec.email, 'opts@example.com', 'the rest of the record stays');
});

test('what an account saw (What\'s new, the tour): kept with it for every device, only forward, signed in only', async () => {
  const b = browser();
  google.user = { sub: '1000361', email: 'shown@example.com', email_verified: true, name: 'Shown' };
  await b.signIn();
  assert.deepEqual((await (await b.get('/api/me')).json()).user.shown, { news: null, tour: false }, 'nothing seen yet');
  const put = (who, body) => who.send('POST', '/api/account/shown', JSON.stringify(body), { 'content-type': 'application/json' });
  assert.equal((await put(browser(), { news: '2026-12-07' })).status, 401, 'signed in only');
  for (const bad of [{}, { news: 'soon' }, { tour: 'yes' }, { tour: false }]) assert.equal((await put(b, bad)).status, 400, JSON.stringify(bad));
  assert.deepEqual(await (await put(b, { news: '2026-12-07' })).json(), { shown: { news: '2026-12-07', tour: false } });
  assert.deepEqual(await (await put(b, { tour: true })).json(), { shown: { news: '2026-12-07', tour: true } });
  assert.deepEqual(await (await put(b, { news: '2026-11-01' })).json(), { shown: { news: '2026-12-07', tour: true } }, 'an older release does not go back');
  assert.deepEqual(await (await put(b, { news: '2026-12-07b' })).json(), { shown: { news: '2026-12-07b', tour: true } }, 'a later release of the same day');
  assert.deepEqual((await (await b.get('/api/me')).json()).user.shown, { news: '2026-12-07b', tour: true }, 'another device gets them');
  const rec = JSON.parse(s3fake.objects.get('accounts/1000361.json').body);
  assert.equal(rec.email, 'shown@example.com', 'the rest of the record stays');
});

test('the game options of an account: changes are merged, two at once both stay', async () => {
  const b = browser();
  google.user = { sub: '1000352', email: 'merge@example.com', email_verified: true, name: 'Merge' };
  await b.signIn();
  const change = (body) => b.send('POST', '/api/account/options', JSON.stringify(body), { 'content-type': 'application/json' });
  assert.deepEqual(await (await change({ changes: { sound: 'off' } })).json(), { options: { sound: 'off' } });
  const [one, two] = await Promise.all([change({ changes: { school_wonderkids: 'on' } }), change({ changes: { uncapped_attributes: 'on' } })]);
  assert.equal(one.status, 200);
  assert.equal(two.status, 200);
  assert.deepEqual((await (await b.get('/api/me')).json()).user.options, { sound: 'off', uncapped_attributes: 'on', school_wonderkids: 'on' },
    'two changes at the same moment: both kept, and the earlier one too');
  assert.deepEqual(await (await change({ changes: { sound: 'on' } })).json(), { options: { sound: 'on', uncapped_attributes: 'on', school_wonderkids: 'on' } },
    'a change of one option leaves the others');
  assert.equal((await change({ changes: [] })).status, 400);
});

test('a prize of the draw (prizes/<id>.json): Club Legend while it runs, then the level as before; an admin\'s gift stays', async () => {
  const b = browser();
  google.user = { sub: '1000401', email: 'winner@example.com', email_verified: true, name: 'Win Ner' };
  await b.signIn();
  const put = (o) => s3fake.objects.set('prizes/1000401.json', { body: Buffer.from(JSON.stringify(o)), etag: '"p"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
  const day = 86400000;
  put({ sub: '1000401', level: 'legend', from: new Date(Date.now() - day).toISOString(), until: new Date(Date.now() + 29 * day).toISOString(), month: '2026-11' });
  let me = (await (await b.get('/api/me')).json()).user;
  assert.equal(me.level, 'legend', 'the prize runs: Club Legend');
  assert.equal(me.cloud, true);
  assert.equal(me.cloudFrom, 'prize');
  assert.equal(me.prize.month, '2026-11');
  assert.equal((await cloudApi.planOfSub('1000401')).prizeUntil, me.prize.until, 'the admin page sees it');
  assert.equal((await cloudApi.planOfSub('1000401')).cloudOwn, false, 'Cloud Saves from the prize only (the draw\'s reminder: deleted after)');
  put({ sub: '1000401', level: 'legend', from: new Date(Date.now() - 31 * day).toISOString(), until: new Date(Date.now() - day).toISOString(), month: '2026-10' });
  me = (await (await b.get('/api/me')).json()).user;
  assert.deepEqual([me.level, me.cloud, me.prize], ['free', false, null], 'ended: as before');
  await cloudApi.give('1000401', 'squad', 'test');
  put({ sub: '1000401', level: 'legend', from: new Date(Date.now() - day).toISOString(), until: new Date(Date.now() + 29 * day).toISOString(), month: '2026-11' });
  me = (await (await b.get('/api/me')).json()).user;
  assert.equal(me.level, 'legend', 'a gift and a prize: the higher');
  assert.equal((await cloudApi.planOfSub('1000401')).cloudOwn, true, 'Cloud Saves of its own under the prize: the gift\'s');
  put({ sub: '1000401', level: 'legend', from: new Date(Date.now() - 31 * day).toISOString(), until: new Date(Date.now() - day).toISOString(), month: '2026-10' });
  me = (await (await b.get('/api/me')).json()).user;
  assert.deepEqual([me.level, me.cloudFrom], ['squad', 'given'], 'the prize ended: the admin\'s gift is still there');
});

test('the sign-in refuses a wrong state, a cancel, an unverified email and a token for another app', async () => {
  const b = browser();
  const start = await b.get('/auth/google/start');
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
  const back = new URL(atGoogle.headers.get('location'));
  back.searchParams.set('state', 'not-the-state');
  let r = await b.get(back.pathname + back.search);
  assert.match(r.headers.get('location'), /^\/\?account=error&why=the%20sign-in%20took%20too%20long/);
  assert.equal(b.jar.has('cm_session'), false);
  r = await browser().get('/auth/google/callback?error=access_denied&state=x');
  assert.match(r.headers.get('location'), /why=cancelled/);
  google.extra = { email_verified: false };
  r = await browser().signIn();
  assert.match(decodeURIComponent(r.headers.get('location')), /no verified email/);
  google.extra = { aud: 'another-app' };
  r = await browser().signIn();
  assert.match(decodeURIComponent(r.headers.get('location')), /for another app/);
  google.extra = { exp: Math.floor(Date.now() / 1000) - 3600 };
  r = await browser().signIn();
  assert.match(decodeURIComponent(r.headers.get('location')), /expired/);
  google.extra = {};
  // The sign-in in a small window, while a game runs: a page that tells the game's page, then closes.
  const pop = await browser().signIn('popup');
  assert.equal(pop.status, 200);
  const html = await pop.text();
  assert.match(html, /BroadcastChannel\('cm-account'\)/);
  assert.match(html, /"ok":true/);
});

test('a save larger than 64 MB packed goes through the server by way of its disk, and comes back the same', async () => {
  // Long careers make large saves (a player's 446 MB, 15 November 2026); the server once held each upload in memory
  // and took 64 MB packed at most. Random bytes do not pack, so this one is about 70 MB packed.
  google.user = { sub: '2000777', email: 'listed@example.com', email_verified: true, name: 'Big' };
  const b = browser();
  await b.signIn();
  const raw = Buffer.alloc(0x416ec + (70 << 20));
  raw.writeInt32LE(2, 0); raw.writeInt32LE(1, 8); raw.writeUInt32LE(0x416ec, 12);
  randomFillSync(raw, 0x416ec);
  const gz = gzipSync(raw, { level: 1 });
  assert.ok(gz.length > 64 << 20);
  const r = await b.send('PUT', `/api/saves/${encodeURIComponent('Hertha BSC 2011-12-11.sav')}`, gz, { 'x-base-etag': 'none', 'x-save-time': '1762770000000' });
  assert.equal(r.status, 200, await r.clone().text());
  assert.equal((await r.json()).rawSize, raw.length);
  const back = await b.get(`/api/saves/${encodeURIComponent('Hertha BSC 2011-12-11.sav')}`);
  assert.ok(gunzipSync(Buffer.from(await back.arrayBuffer())).equals(raw), 'the same bytes come back');
  const { readdirSync } = await import('node:fs');
  assert.equal(readdirSync(tmpdir()).filter((n) => n.startsWith('cm0102-up-')).length, 0, 'no file left on disk');
  await b.send('DELETE', `/api/saves/${encodeURIComponent('Hertha BSC 2011-12-11.sav')}`);
});

test('cloud saves: store, list, fetch, conflicts, limits and checks', async () => {
  google.user = { sub: '2000002', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const me = await (await b.get('/api/me')).json();
  assert.equal(me.user.cloud, true, 'a listed email has cloud saves');
  assert.equal(me.user.admin, false, 'not an admin: no Admin panel button');
  assert.equal(me.user.cloudFrom, 'given');
  const empty = await (await b.get('/api/saves')).json();
  assert.deepEqual({ ...empty, store: undefined }, { saves: [], unsent: [], deleted: [], maxSaves: 3, maxPacked: 400 << 20, maxRaw: 1024 << 20, store: undefined },
    'the list tells the page what one save may be, so it sends none larger');
  assert.match(empty.store, /^[0-9a-f]{18}$/, 'the store\'s id (meta/store.json), the same in each list');
  assert.equal(JSON.parse(s3fake.objects.get('meta/store.json').body).id, empty.store);

  const raw = fakeSaveBytes(1), gz = gzipSync(raw);
  let r = await b.send('PUT', `/api/saves/${encodeURIComponent('Copa América.sav')}`, gz, { 'x-base-etag': 'none', 'x-save-time': '1762770000000' });
  assert.equal(r.status, 200, await r.clone().text());
  const first = await r.json();
  assert.equal(first.rawSize, raw.length);
  assert.equal(first.saved, 1762770000000);
  assert.ok([...s3fake.objects.keys()].includes(`saves/2000002/${Buffer.from('Copa América.sav').toString('base64url')}.gz`), 'the name is base64url in the key');
  const list = (await (await b.get('/api/saves')).json()).saves;
  assert.deepEqual(list.map((s) => [s.name, s.etag, s.rawSize, s.saved]), [['Copa América.sav', first.etag, raw.length, 1762770000000]]);

  r = await b.get(`/api/saves/${encodeURIComponent('Copa América.sav')}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-raw-size'), String(raw.length));
  assert.ok(gunzipSync(Buffer.from(await r.arrayBuffer())).equals(raw), 'the same bytes come back');

  // Another device saved since: a write on the old version is refused, with what the cloud has now.
  const raw2 = fakeSaveBytes(2), gz2 = gzipSync(raw2);
  r = await b.send('PUT', `/api/saves/${encodeURIComponent('Copa América.sav')}`, gz2, { 'x-base-etag': first.etag });
  const second = await r.json();
  r = await b.send('PUT', `/api/saves/${encodeURIComponent('Copa América.sav')}`, gzipSync(fakeSaveBytes(3)), { 'x-base-etag': first.etag });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).cloud.etag, second.etag);
  r = await b.send('PUT', `/api/saves/${encodeURIComponent('Copa América.sav')}`, gzipSync(fakeSaveBytes(3)), { 'x-base-etag': 'none' });
  assert.equal(r.status, 409, 'none: only when there is no such save');

  // Not a save, not gzip, not a name, not from this site.
  r = await b.send('PUT', '/api/saves/x.sav', gzipSync(Buffer.from('hello')));
  assert.equal(r.status, 422);
  assert.match((await r.json()).error, /too short/);
  assert.equal((await b.send('PUT', '/api/saves/x.sav', Buffer.from('plain'))).status, 422);
  assert.equal((await b.send('PUT', '/api/saves/..%2F..%2Fx.sav', gz)).status, 400);
  assert.equal((await b.send('PUT', '/api/saves/x.sav', gz, { 'x-cm': '' })).status, 403, 'no X-CM header');
  assert.equal((await b.send('PUT', '/api/saves/x.sav', gz, { origin: 'https://evil.example' })).status, 403, 'another site');
  assert.equal((await b.send('PUT', '/api/saves/x.sav', gz, { cookie: '' })).status, 401, 'not signed in');

  // At most three saves; a fourth is refused, a change of one of the three is not.
  for (const n of ['b.sav', 'c.sav']) assert.equal((await b.send('PUT', `/api/saves/${n}`, gz)).status, 200);
  r = await b.send('PUT', '/api/saves/d.sav', gz);
  assert.equal(r.status, 507);
  assert.equal((await b.send('PUT', '/api/saves/c.sav', gz2)).status, 200);
  assert.equal((await (await b.get('/api/saves')).json()).saves.length, 3, 'the listing follows the continuation');

  assert.equal((await b.send('DELETE', '/api/saves/c.sav')).status, 204);
  assert.equal((await b.get('/api/saves/c.sav')).status, 404);
  assert.equal((await (await b.get('/api/saves')).json()).saves.length, 2);

  // Delete the account: its saves, its record and the session go.
  assert.equal((await b.send('DELETE', '/api/account')).status, 204);
  assert.equal([...s3fake.objects.keys()].some((k) => k.includes('2000002')), false);
  assert.deepEqual(await (await b.get('/api/me')).json(), { auth: true, user: null, offer: { price: '$5 a month', free: false, url: 'https://example.com/support' }, maxSaves: 3, early: { legend: false, features: {}, opened: {} } });
});

// The owner, 13 December 2026: Delete Account is a real erasure, so the account's 30-day backups of earlier deletions (a prize
// end, cloudend) go with it, before the deletion reports success; another account's backups (also 'backup/20001500/', which
// starts with the same digits) stay.
test('Delete Account erases the account\'s cloud backups too, and only its own', async () => {
  google.user = { sub: '2000150', email: 'erase@example.com', email_verified: true, name: 'Erase' };
  const a = browser();
  await a.signIn();
  const put = (k) => s3fake.objects.set(k, { body: Buffer.from('x'), etag: '"x"', type: 'application/octet-stream', meta: {}, modified: new Date().toISOString() });
  put('saves/2000150/a.gz'); put('saves/20001500/a.gz');
  await cloudApi.dropCloudFiles('2000150');                                  // a deletion made earlier: its backup
  await cloudApi.dropCloudFiles('20001500');                                 // another account, whose backup must stay
  assert.equal((await cloudApi.backupsOf('2000150')).length, 1);
  assert.equal((await a.send('DELETE', '/api/account')).status, 204);
  assert.deepEqual([...s3fake.objects.keys()].filter((k) => k.startsWith('backup/2000150/')), [], 'nothing of its backups is left');
  assert.deepEqual(await cloudApi.backupsOf('2000150'), [], 'the admin\'s list is empty');
  assert.equal([...s3fake.objects.keys()].filter((k) => k.startsWith('backup/20001500/')).length, 1, 'another account\'s backup is untouched');
});

test('Delete Account whose backups cannot be erased does not report success: the account stays', async () => {
  google.user = { sub: '2000151', email: 'erase2@example.com', email_verified: true, name: 'Erase Two' };
  const a = browser();
  await a.signIn();
  s3fake.objects.set('saves/2000151/a.gz', { body: Buffer.from('x'), etag: '"x"', type: 'application/octet-stream', meta: {}, modified: new Date().toISOString() });
  await cloudApi.dropCloudFiles('2000151');
  s3fake.faults.failDeletes = 20; s3fake.faults.failDeleteMatch = /^backup\/2000151\//;
  const r = await a.send('DELETE', '/api/account');
  assert.notEqual(r.status, 204, 'not reported as done');
  assert.equal((await (await a.get('/api/me')).json()).user?.email, 'erase2@example.com', 'the account is still there, to try again');
  s3fake.faults.failDeletes = 0;
  assert.equal((await a.send('DELETE', '/api/account')).status, 204, 'tried again: done');
  assert.deepEqual([...s3fake.objects.keys()].filter((k) => k.startsWith('backup/2000151/')), []);
});

test('a deleted account\'s session kept on another device: signed out there, and it changes nothing', async () => {
  google.user = { sub: '2000099', email: 'twodevices@example.com', email_verified: true, name: 'Two' };
  const a = browser(), b = browser();
  await a.signIn();
  await b.signIn();
  assert.equal((await (await b.get('/api/me')).json()).user.email, 'twodevices@example.com');
  assert.equal((await a.send('DELETE', '/api/account')).status, 204);
  // The other device: /api/me says signed out and clears its cookie; a change is refused and writes no record.
  const me = await b.get('/api/me');
  assert.equal((await me.json()).user, null);
  assert.ok(me.headers.getSetCookie().some((c) => /Max-Age=0/.test(c)), 'the session cookie is cleared');
  const opt = await b.send('POST', '/api/account/options', JSON.stringify({ options: {} }), { 'content-type': 'application/json' });
  assert.equal(opt.status, 401);
  assert.equal([...s3fake.objects.keys()].some((k) => k.includes('2000099')), false, 'no record written again');
  // Signing in again makes a new account, and that session works.
  await b.signIn();
  assert.equal((await (await b.get('/api/me')).json()).user.email, 'twodevices@example.com');
});

test('a sign-in whose account record cannot be written fails, and can be tried again', async () => {
  google.user = { sub: '2000098', email: 'storedown@example.com', email_verified: true, name: 'Down' };
  const b = browser();
  Object.assign(s3fake.faults, { failPuts: 10, failMatch: /^accounts\/2000098\.json$/ });
  const r = await b.signIn();
  assert.match(r.headers.get('location') ?? '', /account=error/);
  assert.equal((await (await b.get('/api/me')).json()).user, null);
  Object.assign(s3fake.faults, { failPuts: 0, failMatch: /./ });
  await b.signIn();
  assert.equal((await (await b.get('/api/me')).json()).user.email, 'storedown@example.com');
});

test("an account deleted with its cleanup unfinished is made again only once the cleanup is done", async () => {
  google.user = { sub: '2000097', email: 'again@example.com', email_verified: true, name: 'Again' };
  const b = browser();
  cleanupLeft.add('2000097');
  const r = await b.signIn();
  assert.match(r.headers.get('location') ?? '', /account=error/, 'the sign-in fails while the cleanup cannot finish');
  assert.equal((await (await b.get('/api/me')).json()).user, null);
  assert.deepEqual(cleanupAsked.filter((x) => x === '2000097'), ['2000097']);
  cleanupLeft.delete('2000097');
  await b.signIn();
  assert.equal((await (await b.get('/api/me')).json()).user.email, 'again@example.com');
  await b.signIn();                                       // an account that is there: no cleanup asked
  assert.equal(cleanupAsked.filter((x) => x === '2000097').length, 2);
});

test('the year ledger in the cloud: one record per account, written over its last version only, checked, a round trip', async () => {
  google.user = { sub: '2000078', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const id = (await (await b.get('/api/me')).json()).user.id;
  assert.match(id, /^[0-9a-f]{16}$/, 'the account\'s id for the page: not its email, not its sub');
  assert.ok(!id.includes('2000078'));
  let r = await b.get('/api/yearledger');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ledger: null, etag: null, account: id });
  const put = (body, base, account = id) => b.send('PUT', '/api/yearledger', typeof body === 'string' ? body : JSON.stringify(body),
    { 'content-type': 'application/json', 'x-base-etag': base, ...(account ? { 'x-cm-account': account } : {}) });
  const l = emptyLedger();
  record(l, { seasons: [{ career: 'Mike P|2001/Watford', key: '2001/Watford', facts: { year: 2001, clubName: 'Watford', trophies: [{ compName: 'Division One', won: true }] } }] }, '2026-12-10');
  r = await put({ ledger: { ...l, careers: { ...l.careers, 'Bad|x': { s: { '1/x': { d: 'never' } } } } } }, 'none');
  assert.equal(r.status, 200, await r.clone().text());
  const { etag } = await r.json();
  const got = await (await b.get('/api/yearledger')).json();
  assert.deepEqual(Object.keys(got.ledger.careers), ['Mike P|2001/Watford'], 'what is no season is dropped');
  assert.equal(got.ledger.careers['Mike P|2001/Watford'].s['2001/Watford'].d, '2026-12-10');
  assert.equal(got.etag, etag);
  assert.equal((await put({ ledger: l }, 'none')).status, 409, 'another device wrote it since');
  assert.equal((await put({ ledger: l }, '"stale"')).status, 409);
  assert.equal((await put({ ledger: l })).status, 409, 'no base: never written over');
  assert.equal((await put({ ledger: l }, etag, 'ffffffffffffffff')).status, 403, 'a page that thinks it is another account (a switch in another tab)');
  assert.equal((await put({ ledger: l }, etag, null)).status, 403, 'no account named');
  // Two devices on the same version at once: the store writes one, the other gets 409 (If-Match, not a check then a write).
  const devices = ['Phone', 'Laptop'].map((n) => { const x = emptyLedger(); record(x, { seasons: [{ career: `${n}|2001/A`, key: '2001/A', facts: { year: 2001, clubName: 'A' } }] }, '2026-12-11'); return x; });
  const both = await Promise.all(devices.map((x) => put({ ledger: x }, etag)));
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409], 'one written, one told to read again');
  const two = await Promise.all([put({ ledger: l }, 'none'), put({ ledger: l }, 'none')]);
  assert.deepEqual(two.map((x) => x.status), [409, 409], 'none: only while there is none');
  // Back to the one season for what follows.
  const etagNow = (await (await put({ ledger: l }, (await (await b.get('/api/yearledger')).json()).etag)).json()).etag;
  assert.equal((await put('not json', etagNow)).status, 400);
  assert.equal((await put({ ledger: { careers: [] } }, etagNow)).status, 400);
  assert.equal((await put(JSON.stringify({ ledger: l, pad: 'x'.repeat(1 << 20) }), etagNow)).status, 413);
  // The page's own sync (yearbook.js) against this server: a second device's ledger merged, the earliest day kept.
  const FS = memFS();
  FS.writeFile('/user/a.sav', 'a');
  const career = { managers: () => [{ id: 1, name: 'Mike P' }], seasons: () => [{ year: 2002, clubName: 'Arsenal' }, { year: 2001, clubName: 'Watford' }],
    review: (id, year) => ({ year, clubName: year === 2002 ? 'Arsenal' : 'Watford', trophies: [] }) };
  const fetchOf = (who) => (url, opts = {}) => (opts.method === 'PUT' ? who.send('PUT', url, opts.body, opts.headers) : who.get(url, opts.headers));
  const page = createYearLedger({ FS, dir: '/user', now: () => Date.parse('2027-02-01T10:00:00Z'), readBlob: async () => 'a',
    openLight: async () => career, fetch: fetchOf(b) });
  await page.setAccount(id, { cloud: true });
  const c = (await (await b.get('/api/yearledger')).json()).ledger.careers['Mike P|2001/Watford'];
  assert.deepEqual([c.s['2001/Watford'].d, c.s['2002/Arsenal'].d], ['2026-12-10', '2027-02-01'], 'the earlier day kept, the new season added');
  assert.equal(page.ledger.careers['Mike P|2001/Watford'].s['2001/Watford'].d, '2026-12-10', 'and the page takes the cloud\'s day');
  assert.equal(page.summaryFor(2027).seasons, 1);
  // Two devices syncing at the same moment: both their seasons are kept (409, read, merge, write again).
  const deviceOf = (name, year, club) => {
    const fs = memFS();
    fs.writeFile('/user/x.sav', 'x');
    const c = { managers: () => [{ id: 1, name }], seasons: () => [{ year, clubName: club }] };
    return createYearLedger({ FS: fs, dir: '/user', now: () => Date.parse('2027-03-01T10:00:00Z'), readBlob: async () => 'x', openLight: async () => c, fetch: fetchOf(b) });
  };
  const phone = deviceOf('Phone P', 2010, 'Leeds'), laptop = deviceOf('Laptop L', 2011, 'Celtic');
  await Promise.all([phone.setAccount(id, { cloud: true }), laptop.setAccount(id, { cloud: true })]);
  const keys = Object.keys((await (await b.get('/api/yearledger')).json()).ledger.careers).sort();
  assert.deepEqual(keys, ['Laptop L|2011/Celtic', 'Mike P|2001/Watford', 'Phone P|2010/Leeds'], 'nothing of either device lost');
  google.user = { sub: '3000078', email: 'nocloud@example.com', email_verified: true, name: 'No cloud' };
  const other = browser();
  await other.signIn();
  assert.equal((await other.get('/api/yearledger')).status, 403, 'an account without cloud saves');
  assert.equal((await browser().get('/api/yearledger')).status, 401, 'signed out');
  google.user = { sub: '2000078', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  assert.ok(s3fake.objects.has('yearledger/2000078.json'));
  assert.equal((await b.send('DELETE', '/api/account')).status, 204);
  assert.ok(!s3fake.objects.has('yearledger/2000078.json'), 'the account\'s deletion removes its ledger');
});

test('tactics in the cloud: one record per account, changed only from its last version, its files checked', async () => {
  google.user = { sub: '2000077', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  let r = await b.get('/api/tactics');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { tactics: [], removed: {}, etag: null, maxTactics: 200 });
  const tct = Buffer.alloc(1476, 3).toString('base64');
  const put = (body, base) => b.send('PUT', '/api/tactics', JSON.stringify(body), { 'content-type': 'application/json', 'x-base-etag': base });
  const removedAt = Date.now() - 86400000;                // a day ago: removals older than 400 days are dropped
  r = await put({ tactics: [{ name: 'My 4-4-2.tct', data: tct, mtime: 1762770000000 }], removed: { 'Old.tct': removedAt } }, 'none');
  assert.equal(r.status, 200, await r.clone().text());
  const { etag } = await r.json();
  const got = await (await b.get('/api/tactics')).json();
  assert.deepEqual(got.tactics, [{ name: 'My 4-4-2.tct', data: tct, mtime: 1762770000000 }]);
  assert.deepEqual(got.removed, { 'Old.tct': removedAt });
  assert.equal(got.etag, etag);
  assert.ok(s3fake.objects.has('tactics/2000077.json'));
  assert.equal((await put({ tactics: [], removed: {} }, 'none')).status, 409, 'another device wrote it since');
  assert.equal((await put({ tactics: [], removed: {} }, '"stale"')).status, 409);
  for (const bad of [{ name: '../x.tct', data: tct, mtime: 1 }, { name: 'notes.txt', data: tct, mtime: 1 },
    { name: 'Big.tct', data: Buffer.alloc(9000).toString('base64'), mtime: 1 }]) {
    assert.equal((await put({ tactics: [bad], removed: {} }, etag)).status, 422, bad.name);
  }
  const many = Array.from({ length: 201 }, (_, i) => ({ name: `T${i}.tct`, data: tct, mtime: 1 }));
  assert.equal((await put({ tactics: many, removed: {} }, etag)).status, 413);
  assert.equal((await put({ tactics: [], removed: {} }, etag)).status, 200, 'all removed');
  google.user = { sub: '3000077', email: 'nocloud@example.com', email_verified: true, name: 'No cloud' };
  const other = browser();
  await other.signIn();
  assert.equal((await other.get('/api/tactics')).status, 403, 'an account without cloud saves');
  google.user = { sub: '2000077', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  assert.equal((await b.send('DELETE', '/api/account')).status, 204);
  assert.ok(!s3fake.objects.has('tactics/2000077.json'), 'the account\'s deletion removes its tactics');
});

test('a plan of "cloud" in the account record gives cloud saves', async () => {
  const put = (key, obj) => createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true })
    .put(key, Buffer.from(JSON.stringify(obj)), { type: 'application/json' });
  await put('accounts/3000003.json', { sub: '3000003', email: 'payer@example.com', plan: 'cloud', planUntil: new Date(Date.now() + 86400e3).toISOString() });
  google.user = { sub: '3000003', email: 'payer@example.com', email_verified: true, name: 'Payer' };
  const b = browser();
  await b.signIn();
  assert.equal((await (await b.get('/api/me')).json()).user.cloud, true);
  assert.equal(JSON.parse(s3fake.objects.get('accounts/3000003.json').body).plan, 'cloud', 'the sign-in keeps the plan');
  await put('accounts/3000004.json', { sub: '3000004', email: 'lapsed@example.com', plan: 'cloud', planUntil: '2020-01-01T00:00:00Z' });
  google.user = { sub: '3000004', email: 'lapsed@example.com', email_verified: true, name: 'Lapsed' };
  const c = browser();
  await c.signIn();
  assert.equal((await (await c.get('/api/me')).json()).user.cloud, false, 'a plan that ended');

  // An admin gives Cloud Saves (the admin page): a file of its own, grants/<id>.json; the record stays as it was.
  assert.deepEqual(await cloudApi.planOfSub('3000004'), { level: 'free', cloud: false, from: null, given: false, givenLevel: null, givenAt: null, until: null,
    cancelAt: null, paidLevel: null, paidFrom: null, known: true, bmcLevel: null, admin: false, prizeUntil: null, christmasUntil: null, cloudOwn: false, ownLevel: 'free', readFailed: false });
  const given = await cloudApi.give('3000004', true, 'boss@example.com');
  assert.deepEqual([given.cloud, given.from, given.given], [true, 'given', true]);
  let me = (await (await c.get('/api/me')).json()).user;
  assert.equal(me.cloud, true);
  assert.equal(me.cloudFrom, 'given', 'the Account dialog says: given to this account');
  assert.equal(JSON.parse(s3fake.objects.get('grants/3000004.json').body).by, 'boss@example.com');
  assert.equal(JSON.parse(s3fake.objects.get('accounts/3000004.json').body).planUntil, '2020-01-01T00:00:00Z', 'the record is not touched');
  // The record written again from an old copy (as a sign-in may): the gift stays.
  await createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true })
    .put('accounts/3000004.json', Buffer.from(JSON.stringify({ sub: '3000004', email: 'lapsed@example.com', plan: 'free', planUntil: null })), { type: 'application/json' });
  await c.signIn();
  // Another server (a second machine, or a restart) sees it at once: the admin page and /api/me read fresh.
  const other = createCloud({ s3: createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true }),
    clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40), google: google.google, log: () => {}, direct: false });
  assert.equal((await other.planOfSub('3000004')).given, true);
  me = (await (await c.get('/api/me')).json()).user;
  assert.equal(me.cloud, true, 'the gift outlives a record written again');
  assert.equal((await cloudApi.give('3000004', false, 'boss@example.com')).cloud, false);
  assert.equal(s3fake.objects.has('grants/3000004.json'), false);
  me = (await (await c.get('/api/me')).json()).user;
  assert.equal(me.cloud, false, 'taken back');
  assert.equal((await other.planOfSub('3000004')).given, false, 'the other server too');
  // A gift of the first version (given in the record) still counts, and Take back removes it.
  await createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true })
    .put('accounts/3000004.json', Buffer.from(JSON.stringify({ sub: '3000004', email: 'lapsed@example.com', plan: 'free', given: { by: 'x', at: 'y' } })), { type: 'application/json' });
  assert.equal((await cloudApi.planOfSub('3000004')).given, true);
  assert.equal((await cloudApi.give('3000004', false, 'boss@example.com')).given, false);
  assert.equal(JSON.parse(s3fake.objects.get('accounts/3000004.json').body).given, undefined);
  assert.equal(await cloudApi.give('9999999', true, 'boss@example.com'), null, 'an account that never signed in');
});

test('the store fails a save: the server sends it again twice, then answers 502', async () => {
  google.user = { sub: '2000088', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const gz = gzipSync(fakeSaveBytes(8));
  Object.assign(s3fake.faults, { failPuts: 2, failMatch: /^saves\/2000088\// });
  let r = await b.send('PUT', '/api/saves/retry.sav', gz);
  assert.equal(r.status, 200, 'two failures: the third try is taken');
  assert.equal(s3fake.faults.failPuts, 0);
  s3fake.faults.failPuts = 3;
  r = await b.send('PUT', '/api/saves/retry.sav', gz);
  assert.equal(r.status, 502, 'three: the page is told, and tries again later');
  assert.match((await r.json()).error, /cloud store did not take/);
  s3fake.faults.failPuts = 0;
});

test('direct: a save goes to the store with a link, is checked, and takes its place; a bad one never does', async () => {
  google.user = { sub: '2000099', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  assert.equal(await cloudApi.directReady, true, 'the store took the CORS rules');
  const json = (o) => JSON.stringify(o);
  const ask = (name, how, body) => b.send('POST', `/api/saves/${encodeURIComponent(name)}?direct=${how}`, json(body), { 'content-type': 'application/json' });
  const raw = fakeSaveBytes(9), gz = gzipSync(raw);
  let r = await ask('Direct.sav', 'put', { size: gz.length, rawSize: raw.length, saved: 1762770000000, base: 'none' });
  assert.equal(r.status, 200);
  const link = await r.json();
  assert.equal(link.direct, true);
  assert.match(link.key, /^incoming\/2000099\/\d+-[0-9a-f]{12}\.gz$/);
  assert.deepEqual(link.headers, { 'content-type': 'application/gzip', 'x-amz-meta-raw-size': String(raw.length), 'x-amz-meta-saved': '1762770000000' });
  // The link takes only the length it was made for, and only these headers.
  assert.equal((await fetch(link.url, { method: 'PUT', body: Buffer.concat([gz, Buffer.from('x')]), headers: link.headers })).status, 403);
  assert.equal((await fetch(link.url, { method: 'PUT', body: gz, headers: { ...link.headers, 'x-amz-meta-saved': '1' } })).status, 403);
  assert.equal((await fetch(link.url, { method: 'PUT', body: gz, headers: link.headers })).status, 200);
  assert.equal((await ask('Direct.sav', 'done', { key: 'incoming/2000002/1-aaaaaaaaaaaa.gz', base: 'none' })).status, 400, 'another account\'s upload');
  r = await ask('Direct.sav', 'done', { key: link.key, base: 'none' });
  assert.equal(r.status, 200, await r.clone().text());
  const done = await r.json();
  assert.deepEqual([done.rawSize, done.saved, done.size], [raw.length, 1762770000000, gz.length]);
  const final = `saves/2000099/${Buffer.from('Direct.sav').toString('base64url')}.gz`;
  assert.ok(s3fake.objects.get(final).body.equals(gz), 'in its place');
  assert.equal(s3fake.objects.has(link.key), false, 'the upload is gone from incoming/');
  // A link to get it, and the same bytes from the store.
  r = await b.get(`/api/saves/${encodeURIComponent('Direct.sav')}?direct=get`);
  const got = await r.json();
  assert.deepEqual([got.etag, got.rawSize, got.saved], [done.etag, raw.length, 1762770000000]);
  assert.ok(gunzipSync(Buffer.from(await (await fetch(got.url)).arrayBuffer())).equals(raw));
  // The link's GET can be pinned to the version it names (If-Match is not signed: the page adds it, the store checks it).
  assert.equal((await fetch(got.url, { headers: { 'If-Match': got.etag } })).status, 200, 'the version the link names');
  assert.equal((await fetch(got.url, { headers: { 'If-Match': '"another"' } })).status, 412, 'another version: refused');
  // Not a save: refused at done, and the save in its place stays as it was.
  const bad = gzipSync(Buffer.from('not a save at all, but long enough to read a header from it '.repeat(40)));
  const l2 = await (await ask('Direct.sav', 'put', { size: bad.length, rawSize: 2400, base: done.etag })).json();
  await fetch(l2.url, { method: 'PUT', body: bad, headers: l2.headers });
  r = await ask('Direct.sav', 'done', { key: l2.key, base: done.etag });
  assert.equal(r.status, 422);
  assert.ok(s3fake.objects.get(final).body.equals(gz), 'the save stays');
  assert.equal(s3fake.objects.has(l2.key), false);
  // Changed on another device between the link and the done: refused, the other device's save stays.
  const l3 = await (await ask('Direct.sav', 'put', { size: gz.length, rawSize: raw.length, base: done.etag })).json();
  await fetch(l3.url, { method: 'PUT', body: gz, headers: l3.headers });
  const other = gzipSync(fakeSaveBytes(10));
  await b.send('PUT', `/api/saves/${encodeURIComponent('Direct.sav')}`, other, { 'x-base-etag': done.etag });
  r = await ask('Direct.sav', 'done', { key: l3.key, base: done.etag });
  assert.equal(r.status, 409);
  assert.ok(s3fake.objects.get(final).body.equals(other));
  // Too large, refused before the link.
  assert.equal((await ask('Big.sav', 'put', { size: (400 << 20) + 1, rawSize: 1000, base: 'none' })).status, 413, 'past the limit (400 MB packed)');
});

test('the fingerprint of a save (SHA-256 of its bytes) is kept with it: through the server or straight, in the list, a conflict and the link', async () => {
  google.user = { sub: '2000098', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const hex = (raw) => createHash('sha256').update(raw).digest('hex');
  const raw = fakeSaveBytes(21), gz = gzipSync(raw);
  // Through the server: X-Save-SHA256.
  let r = await b.send('PUT', '/api/saves/Through.sav', gz, { 'x-base-etag': 'none', 'x-save-time': '1762770000000', 'x-save-sha256': hex(raw) });
  assert.equal(r.status, 200, await r.clone().text());
  const put = await r.json();
  assert.equal(put.sha, hex(raw));
  // Not a fingerprint: left out, the save is still kept.
  r = await b.send('PUT', '/api/saves/Odd.sav', gz, { 'x-base-etag': 'none', 'x-save-sha256': 'not hex' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sha, null);
  // Straight: sha256 in the put's body, signed into the link as metadata.
  const ask = (name, how, body) => b.send('POST', `/api/saves/${encodeURIComponent(name)}?direct=${how}`, JSON.stringify(body), { 'content-type': 'application/json' });
  const raw2 = fakeSaveBytes(22), gz2 = gzipSync(raw2);
  const link = await (await ask('Straight.sav', 'put', { size: gz2.length, rawSize: raw2.length, saved: 1762770001000, base: 'none', sha256: hex(raw2) })).json();
  assert.equal(link.headers['x-amz-meta-sha256'], hex(raw2));
  assert.equal((await fetch(link.url, { method: 'PUT', body: gz2, headers: link.headers })).status, 200);
  r = await ask('Straight.sav', 'done', { key: link.key, base: 'none' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).sha, hex(raw2));
  const list2 = (await (await b.get('/api/saves')).json()).saves;
  const list = Object.fromEntries(list2.map((s) => [s.name, s.sha]));
  assert.deepEqual(list, { 'Through.sav': hex(raw), 'Odd.sav': null, 'Straight.sav': hex(raw2) });
  // A conflict names the cloud's fingerprint; so does the link to get it.
  r = await b.send('PUT', '/api/saves/Through.sav', gz2, { 'x-base-etag': '"old"', 'x-save-sha256': hex(raw2) });
  assert.equal(r.status, 409);
  assert.equal((await r.json()).cloud.sha, hex(raw));
  assert.equal((await (await b.get('/api/saves/Straight.sav?direct=get')).json()).sha, hex(raw2));
  const streamed = await b.get('/api/saves/Through.sav');
  assert.equal(streamed.headers.get('x-save-sha256'), hex(raw), 'through the server too');
  assert.equal(streamed.headers.get('etag'), list2.find((s) => s.name === 'Through.sav').etag, 'the ETag of the object it streams (one GET)');
  assert.ok(gunzipSync(Buffer.from(await streamed.arrayBuffer())).equals(raw));
});

test('a note of a save not in the cloud yet (left by a closing tab): listed for the account, cleared by a newer cloud version, gone after 14 days', async () => {
  google.user = { sub: '2000097', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const note = (name, body) => b.send('POST', `/api/saves/${encodeURIComponent(name)}?unsent`, JSON.stringify(body), { 'content-type': 'application/json' });
  const list = async () => (await (await b.get('/api/saves')).json()).unsent;
  assert.deepEqual(await list(), [], 'none yet');
  // Device A closes with Career.sav saved at 2000 and not sent.
  let r = await note('Career.sav', { device: 'devA-1234567890', deviceName: 'iPhone (Safari)', saved: 2000 });
  assert.equal(r.status, 204, await r.clone().text());
  assert.deepEqual((await list()).map(({ at, ...n }) => n), [{ name: 'Career.sav', device: 'devA-1234567890', deviceName: 'iPhone (Safari)', saved: 2000 }]);
  // Bad notes are refused: no device, a name that is not a save's, a time that is not one.
  assert.equal((await note('Career.sav', { deviceName: 'x', saved: 1 })).status, 400);
  assert.equal((await note('Career.sav', { device: 'devA-1234567890', deviceName: 'x', saved: 'soon' })).status, 400);
  assert.equal((await b.send('POST', '/api/saves/x.txt?unsent', '{}', { 'content-type': 'application/json' })).status, 400);
  // An older version reaching the cloud leaves it; the version itself (or a newer one) clears it, through the server or straight.
  const gz = gzipSync(fakeSaveBytes(23));
  r = await b.send('PUT', '/api/saves/Career.sav', gz, { 'x-base-etag': 'none', 'x-save-time': '1500' });
  assert.equal(r.status, 200);
  assert.equal((await list()).length, 1, 'an older version in the cloud: the note stays');
  r = await b.send('PUT', '/api/saves/Career.sav', gz, { 'x-save-time': '2000' });
  assert.equal(r.status, 200);
  assert.deepEqual(await list(), [], 'the version of the note is in the cloud: it goes');
  // A note for a version the cloud already has is not kept.
  assert.equal((await note('Career.sav', { device: 'devA-1234567890', deviceName: 'iPhone (Safari)', saved: 1999 })).status, 204);
  assert.deepEqual(await list(), []);
  // Straight to the store: done clears it too.
  await note('Straight2.sav', { device: 'devB-1234567890', deviceName: 'Windows (Chrome)', saved: 3000 });
  assert.equal((await list()).length, 1);
  const raw2 = fakeSaveBytes(24), gz2 = gzipSync(raw2);
  const ask = (name, how, body) => b.send('POST', `/api/saves/${encodeURIComponent(name)}?direct=${how}`, JSON.stringify(body), { 'content-type': 'application/json' });
  const link = await (await ask('Straight2.sav', 'put', { size: gz2.length, rawSize: raw2.length, saved: 3000, base: 'none' })).json();
  assert.equal((await fetch(link.url, { method: 'PUT', body: gz2, headers: link.headers })).status, 200);
  assert.equal((await ask('Straight2.sav', 'done', { key: link.key, base: 'none' })).status, 200);
  assert.deepEqual(await list(), [], 'done: the note goes');
  // Two devices, two notes of one save; another account sees neither.
  await note('Two.sav', { device: 'devA-1234567890', deviceName: 'iPhone (Safari)', saved: 4000 });
  await note('Two.sav', { device: 'devB-1234567890', deviceName: 'Windows (Chrome)', saved: 4100 });
  assert.equal((await list()).length, 2);
  google.user = { sub: '2000096', email: 'listed@example.com', email_verified: true, name: 'Other' };
  const other = browser();
  await other.signIn();
  assert.deepEqual((await (await other.get('/api/saves')).json()).unsent, [], 'another account\'s notes are not listed');
  // 14 days after it was left, a note goes.
  const key = [...s3fake.objects.keys()].find((k) => k.startsWith('unsent/2000097/') && JSON.parse(s3fake.objects.get(k).body).device === 'devA-1234567890');
  const o = s3fake.objects.get(key);
  o.body = Buffer.from(JSON.stringify({ ...JSON.parse(o.body), at: Date.now() - 14 * 86400e3 - 1000 }));
  assert.deepEqual((await list()).map((n) => n.device), ['devB-1234567890'], 'the note of 14 days ago is gone');
  assert.ok(!s3fake.objects.has(key), 'and deleted from the store');
  // The notes need Cloud Saves to be written, as an upload does.
  assert.equal((await fetch(`${base}/api/saves/Two.sav?unsent`, { method: 'POST', body: '{}', headers: { 'x-cm': '1' } })).status, 401);
});

test('the notes of an account are bounded (code review C19): past maxSaves * 4 a new note is refused, and a list reads that many at most', async () => {
  google.user = { sub: '2000095', email: 'listed@example.com', email_verified: true, name: 'Listed' };
  const b = browser();
  await b.signIn();
  const note = (name, device) => b.send('POST', `/api/saves/${encodeURIComponent(name)}?unsent`,
    JSON.stringify({ device, deviceName: 'x', saved: 5000 }), { 'content-type': 'application/json' });
  const cap = 3 * 4;                                             // maxSaves is 3 here
  for (let i = 0; i < cap; i++) assert.equal((await note(`N${i}.sav`, `device-${String(i).padStart(8, '0')}`)).status, 204);
  const over = await note('Over.sav', 'device-overflow1');
  assert.equal(over.status, 507, 'one more than the bound is refused');
  assert.match((await over.json()).error, /notes/);
  assert.equal((await note('N0.sav', 'device-00000000')).status, 204, 'a note already there may be left again (its device, its save)');
  assert.equal((await (await b.get('/api/saves')).json()).unsent.length, cap);
  // Notes past the bound in the store all the same (two writes at once): a list still reads the bound at most.
  for (let i = 0; i < 20; i++) {
    const key = `unsent/2000095/${Buffer.from(`X${i}.sav`).toString('base64url')}.device-extra${String(i).padStart(4, '0')}.json`;
    await s3fake.objects.set(key, { body: Buffer.from(JSON.stringify({ name: `X${i}.sav`, device: `device-extra${i}`, deviceName: 'x', saved: 5000, at: Date.now() })),
      etag: `"x${i}"`, type: 'application/json', meta: {}, modified: new Date().toISOString() });
  }
  const before = s3fake.requests.length;
  const listed = (await (await b.get('/api/saves')).json()).unsent;
  const reads = s3fake.requests.slice(before).filter((r) => r.startsWith('GET ') && r.includes('/unsent/')).length;
  assert.ok(listed.length <= cap, `${listed.length} listed`);
  assert.ok(reads <= cap, `${reads} notes read`);
});

test('direct: the server tries the way a page would go (a signed upload link, the browser\'s preflight from the site), and goes through itself when it fails', async () => {
  // On the live site the pages' uploads to the store failed ("the connection to the store failed") where the server had
  // set the rules (15 November 2026); the page cannot tell why. The server now finds out at its start, and says.
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const said = [];
  const make = (extra = {}) => createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudFor: 'everyone', google: google.google, log: (t) => said.push(t), origins: ['https://cm.example'], ...extra });
  assert.equal(await make().directReady, true, 'the rules set, the link taken');
  assert.match(said.join(' '), /checked from https:\/\/cm\.example: a signed upload link and the browser's preflight work/);
  said.length = 0;
  s3fake.faults.corsGone = true;                      // rules that no longer let the site in (set by hand, CM_DIRECT=on)
  assert.equal(await make({ direct: 'given' }).directReady, false, 'CM_DIRECT=on with rules that do not let the site in');
  assert.match(said.join(' '), /the bucket's CORS rules do not let https:\/\/cm\.example send .*go through this server/);
  s3fake.faults.corsGone = false;
  said.length = 0;
  s3fake.faults.rejectLinks = true;                   // a store that refuses the link's signature
  assert.equal(await make().directReady, false);
  assert.match(said.join(' '), /the store refused a signed upload link \(HTTP 403.*SignatureDoesNotMatch.*go through this server/);
  s3fake.faults.rejectLinks = false;
  assert.equal([...s3fake.objects.keys()].filter((k) => k.startsWith('meta/direct-check')).length, 0, 'the check leaves nothing in the store');
});

test('direct, later: the rules read back in the log, a check again later that turns direct on, and the other address tried', async () => {
  // The live site (17 November 2026): the rules were set, and the preflight still had no Access-Control-Allow-Origin.
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const said = [];
  const make = (extra = {}) => createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudFor: 'everyone', google: google.google, log: (t) => said.push(t), origins: ['https://cm.example'], ...extra });
  s3fake.faults.corsGone = true;
  const later = make({ recheck: [80] });
  assert.equal(await later.directReady, false);
  assert.match(said.join(' '), /do not let https:\/\/cm\.example send .*the bucket holds: origins https:\/\/cm\.example; methods GET, PUT, HEAD/);
  assert.match(said.join(' '), /checks again in 0 s/);
  s3fake.faults.corsGone = false;                     // the rules reach the store's every place
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(later.isDirect(), true, 'a later check turns direct on');
  assert.match(said.join(' '), /now go straight between the browser and the store/);
  // Only another address of the store lets pages in (as t3.storage.dev where fly.storage.tigris.dev does not): the
  // pages' links name it, and the log says which.
  said.length = 0;
  const port = new URL(s3fake.endpoint).port;
  const at = (host) => createS3({ endpoint: `http://${host}:${port}`, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  s3fake.faults.corsHost = '127.0.0.1';
  const two = make({ s3: at('localhost'), linkStores: [{ s3: at('localhost'), name: 'a second way that fails too' }, { s3: at('127.0.0.1'), name: 'http://127.0.0.1' }], recheck: [] });
  assert.equal(await two.directReady, true, 'the address that works is taken');
  assert.equal(two.linkName(), 'http://127.0.0.1');
  assert.match(said.join(' '), /go straight between the browser and the store .*the links name http:\/\/127\.0\.0\.1, in place of the configured address, which did not pass/);
  // None works: each one's reason is logged.
  said.length = 0;
  s3fake.faults.corsHost = 'nowhere';
  const none = make({ s3: at('localhost'), linkStores: [{ s3: at('127.0.0.1'), name: 'http://127.0.0.1' }], recheck: [] });
  assert.equal(await none.directReady, false);
  assert.match(said.join(' '), /do not let https:\/\/cm\.example send .*go through this server.* and at http:\/\/127\.0\.0\.1: the bucket's CORS rules do not let/);
  s3fake.faults.corsHost = null;
  assert.equal([...s3fake.objects.keys()].filter((k) => k.startsWith('meta/direct-check')).length, 0, 'the checks leave nothing in the store');
});

test('direct off: a store that takes no CORS rules, or CM_DIRECT=off: the page is told to go through the server', async () => {
  s3fake.faults.noCors = true;
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const said = [];
  const cloud = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudFor: 'everyone', google: google.google, log: (t) => said.push(t) });
  assert.equal(await cloud.directReady, false);
  assert.match(said.join(' '), /CORS rules were not set .*go through this server/);
  const byHand = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudFor: 'everyone', google: google.google, log: (t) => said.push(t), direct: 'given' });
  assert.equal(await byHand.directReady, true, 'CM_DIRECT=on: the rules were set in the console; the server does not try');
  s3fake.faults.noCors = false;
  const two = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'manifest.tsv'), cloud });
  await new Promise((r) => two.listen(0, '127.0.0.1', r));
  try {
    google.user = { sub: '2000111', email: 'off@example.com', email_verified: true, name: 'Off' };
    const b = browser(`http://127.0.0.1:${two.address().port}`);
    await b.signIn();
    const r = await b.send('POST', '/api/saves/x.sav?direct=put', JSON.stringify({ size: 10, rawSize: 10 }), { 'content-type': 'application/json' });
    assert.deepEqual(await r.json(), { direct: false });
  } finally { two.close(); }
  assert.deepEqual(corsOrigins({ FLY_APP_NAME: 'cm', CM_PUBLIC_URL: 'https://cm.example/' }), ['https://cm.example', 'https://cm.fly.dev']);
  assert.deepEqual(corsOrigins({}), ['*']);
  assert.deepEqual(corsOrigins({ CM_CORS_ORIGINS: 'https://a.example, https://b.example' }), ['https://a.example', 'https://b.example']);
});

test('the S3 store refuses a request with another secret (the stand-in checks signatures)', async () => {
  const wrong = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'not-it', pathStyle: true });
  await assert.rejects(wrong.put('x', Buffer.from('y')), /SignatureDoesNotMatch/);
  assert.match(signV4({ method: 'GET', path: '/', headers: { host: 'h', 'x-amz-date': '20260101T000000Z' }, payloadHash: 'e3b0', accessKeyId: 'a',
    secretAccessKey: 'b', region: 'auto' }), /^AWS4-HMAC-SHA256 Credential=a\/20260101\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-date, Signature=[0-9a-f]{64}$/);
});

test('the sync plan: what goes up, what comes down, what is kept twice', async () => {
  const { planSync, otherDeviceName } = await import('../account.js');
  const L = (entries) => new Map(entries.map(([n, size, mtime]) => [n, { size, mtime }]));
  const C = (entries) => new Map(entries.map(([n, etag, rawSize, saved]) => [n, { etag, rawSize, saved }]));
  const kinds = (p) => p.jobs.map((j) => `${j.do} ${j.name}${j.base ? ` ${j.base}` : ''}`).sort();
  const state = {
    same: { etag: '"1"', size: 10, mtime: 100 },
    upNow: { etag: '"1"', size: 10, mtime: 100 },
    downNow: { etag: '"1"', size: 10, mtime: 100 },
    both: { etag: '"1"', size: 10, mtime: 100 },
    newerHere: { etag: '"1"', size: 10, mtime: 100 },
    goneThere: { etag: '"1"', size: 10, mtime: 100 },
    goneButChanged: { etag: '"1"', size: 10, mtime: 100 },
    removed: { etag: null, size: 10, mtime: 100, removed: true },
    gone: { etag: '"1"', size: 10, mtime: 100 },
  };
  const local = L([['same', 10, 100], ['upNow', 11, 200], ['downNow', 10, 100], ['both', 12, 300], ['newerHere', 14, 600], ['goneThere', 10, 100],
    ['goneButChanged', 13, 400], ['removed', 10, 100], ['newHere', 5, 50], ['firstTimeSame', 20, 1000], ['firstTimeOther', 21, 1000]]);
  const cloud = C([['same', '"1"'], ['upNow', '"1"'], ['downNow', '"2"'], ['both', '"2"', 13, 400], ['newerHere', '"2"', 15, 500], ['newThere', '"9"'],
    ['firstTimeSame', '"5"', 20, 1500], ['firstTimeOther', '"6"', 22, 1000]]);
  let p = planSync(local, cloud, state);
  // Changed on both sides: kept twice when the cloud's is the newer (both), sent over it when the one here is (newerHere).
  assert.deepEqual(kinds(p), ['both both', 'both firstTimeOther', 'down downNow', 'down newThere', 'up goneButChanged none',
    'up newHere none', 'up newerHere "2"', 'up upNow "1"'].sort());
  assert.deepEqual(p.settle.goneThere, { ...state.goneThere, removed: true }, 'removed from the cloud elsewhere: kept here, not sent again');
  assert.deepEqual(p.settle.firstTimeSame, { etag: '"5"', size: 20, mtime: 1000 }, 'the same length and time: the same save');
  assert.deepEqual(p.forget, ['gone']);
  // While the game runs a save here is never replaced: a newer one in the cloud waits for the next start.
  p = planSync(local, cloud, state, { replace: false });
  assert.ok(!kinds(p).includes('down downNow') && kinds(p).includes('down newThere'));
  assert.equal(otherDeviceName('Arsenal.sav', new Set()), 'Arsenal (other device).sav');
  assert.equal(otherDeviceName('Arsenal.sav', new Set(['arsenal (other device).sav'])), 'Arsenal (other device) (2).sav');
});

test('the cloud\'s copy that this device sent itself is not taken for a change elsewhere (a reload downloaded it each time)', async () => {
  // An iPhone fetched its save from the cloud at every reload though its own copy was the newer one (21 November 2026):
  // an upload that went through after the tab was left, whose new etag the page never recorded, looked like a change
  // made on another device, and the save came down again (as "… (other device)") at the next start.
  const { planSync } = await import('../account.js');
  const L = (entries) => new Map(entries.map(([n, size, mtime]) => [n, { size, mtime }]));
  const C = (entries) => new Map(entries.map(([n, etag, rawSize, saved]) => [n, { etag, rawSize, saved }]));
  const state = {
    sentAsIs: { etag: '"1"', size: 10, mtime: 100 },                                   // the upload of 500 went, unrecorded
    sentThenSaved: { etag: '"1"', size: 10, mtime: 100, sending: { size: 20, mtime: 500 } },  // and saved again since
    elsewhere: { etag: '"1"', size: 10, mtime: 100, sending: { size: 20, mtime: 500 } },      // another device's, newer
  };
  const local = L([['sentAsIs', 20, 500], ['sentThenSaved', 30, 900], ['elsewhere', 30, 900]]);
  const cloud = C([['sentAsIs', '"2"', 20, 500], ['sentThenSaved', '"2"', 20, 500], ['elsewhere', '"3"', 25, 1000]]);
  for (const replace of [true, false]) {
    const p = planSync(local, cloud, state, { replace });
    assert.deepEqual(p.jobs.map((j) => `${j.do} ${j.name}${j.base ? ` ${j.base}` : ''}`).sort(), ['both elsewhere', 'up sentThenSaved "2"']);
    assert.deepEqual(p.settle.sentAsIs, { etag: '"2"', size: 20, mtime: 500 }, 'the cloud has this very file: nothing goes either way');
    assert.ok(p.jobs.every((j) => typeof j.why === 'string' && j.why), 'each job says why, for the log');
  }
});

test('a large save that went up less than 10 minutes ago waits; it goes when that time is past, or when the tab is left', async () => {
  const { planSync, BIG_SAVE, BIG_EVERY_MS } = await import('../account.js');
  assert.equal(BIG_SAVE, 100 << 20);
  assert.equal(BIG_EVERY_MS, 10 * 60000);
  const now = 50 * 60000, big = 690 << 20;
  const local = new Map([['Big.sav', { size: big + 1, mtime: 9 }], ['Small.sav', { size: 40 << 20, mtime: 9 }], ['New big.sav', { size: big, mtime: 9 }],
    ['Old big.sav', { size: big + 1, mtime: 9 }]]);
  const cloud = new Map([['Big.sav', { etag: '"1"' }], ['Small.sav', { etag: '"1"' }], ['Old big.sav', { etag: '"1"' }]]);
  const state = {
    'Big.sav': { etag: '"1"', size: big, mtime: 1, upAt: now - 3 * 60000 },          // up 3 minutes ago
    'Small.sav': { etag: '"1"', size: 1, mtime: 1, upAt: now - 60000 },
    'Old big.sav': { etag: '"1"', size: big, mtime: 1, upAt: now - 11 * 60000 },      // up 11 minutes ago
  };
  const names = (p) => p.jobs.map((j) => j.name).sort();
  let p = planSync(local, cloud, state, { replace: false, now });
  assert.deepEqual(names(p), ['New big.sav', 'Old big.sav', 'Small.sav'], 'a small save, a first upload and one past its time go');
  assert.deepEqual(p.held, ['Big.sav']);
  p = planSync(local, cloud, { ...state, 'Big.sav': { ...state['Big.sav'], upAt: now + 3600000 } }, { replace: false, now });
  assert.deepEqual(p.held, [], 'a clock set back an hour does not hold it');
  p = planSync(local, cloud, state, { replace: false, now, force: true });
  assert.deepEqual(names(p), ['Big.sav', 'New big.sav', 'Old big.sav', 'Small.sav'], 'the tab is left: everything goes');
  assert.deepEqual(p.held, []);
  // An iPhone, an iPad or an Android phone stops a page soon after it is left, too soon for a large upload (docs/research/
  // 2026-12-06-cloud-save-copies.md): there a large save does not wait, it goes after each save.
  p = planSync(local, cloud, state, { replace: false, now, hold: false });
  assert.deepEqual(names(p), ['Big.sav', 'New big.sav', 'Old big.sav', 'Small.sav'], 'no waiting where leaving the tab stops the page');
  assert.deepEqual(p.held, []);
});

// Copies "(other device)" that kept coming (docs/research/2026-12-06-cloud-save-copies.md): a player had
// "Matt (other device) (2)", "Matt (other device)", "Matt part 1 (other device)" beside "Matt part 1" and "Matt".
test('the cloud\'s version already kept here as "(other device)" is not kept a second time (a cut sync made "(2)")', async () => {
  // keepBoth brings the cloud's version down as "X (other device).sav" (its time: the cloud's saved), then sends both up.
  // When an upload of the two was cut (iOS leaves no time once the tab is left), the save's state still had the old
  // etag, and the next sync found X changed on both sides again: the same version came down as "(other device) (2)".
  const { planSync } = await import('../account.js');
  const state = { 'X.sav': { etag: '"1"', size: 10, mtime: 100 } };
  const local = new Map([['X.sav', { size: 30, mtime: 900 }], ['X (other device).sav', { size: 25, mtime: 1000 }]]);
  const cloud = new Map([['X.sav', { etag: '"3"', rawSize: 25, saved: 1000 }]]);
  for (const replace of [true, false]) {
    const p = planSync(local, cloud, state, { replace });
    const x = p.jobs.find((j) => j.name === 'X.sav');
    assert.ok(x && x.do === 'up' && x.base === '"3"', `the save here goes up over the cloud's, kept already: ${JSON.stringify(p.jobs)}`);
    assert.ok(!p.jobs.some((j) => j.do === 'both'), 'no second copy');
  }
  // With fingerprints the kept copy is found by its bytes, whatever its time.
  const local2 = new Map([['X.sav', { size: 30, mtime: 900, sha: 'a'.repeat(64) }], ['X (other device).sav', { size: 25, mtime: 4321, sha: 'c'.repeat(64) }]]);
  const cloud2 = new Map([['X.sav', { etag: '"3"', rawSize: 25, saved: 1000, sha: 'c'.repeat(64) }]]);
  const p2 = planSync(local2, cloud2, state);
  assert.deepEqual(p2.jobs.map((j) => `${j.do} ${j.name} ${j.base}`).sort(), ['up X (other device).sav none', 'up X.sav "3"'],
    'the kept copy, never synced here, goes up under its own name');
});

test('a kept copy whose first upload was cut goes up at the next sync: it is not taken for one removed from the cloud', async () => {
  // keepBoth wrote { etag: null, size, mtime } for "X (other device).sav" before sending it; a cut upload left that, and the
  // next sync read "the same file, not in the cloud" as removed from the cloud: the other device's game stayed here only.
  const { planSync } = await import('../account.js');
  const state = {
    'X (other device).sav': { etag: null, size: 25, mtime: 1000 },
    'Removed.sav': { etag: null, size: 5, mtime: 50, removed: true },                     // removed in Saved games
    'Gone.sav': { etag: '"7"', size: 6, mtime: 60 },                                         // removed on another device
    'Big.sav': { etag: null, size: 9, mtime: 90, tooBig: true },                             // too large for the cloud
  };
  const local = new Map([['X (other device).sav', { size: 25, mtime: 1000 }], ['Removed.sav', { size: 5, mtime: 50 }],
    ['Gone.sav', { size: 6, mtime: 60 }], ['Big.sav', { size: 9, mtime: 90 }]]);
  const p = planSync(local, new Map(), state);
  assert.deepEqual(p.jobs.map((j) => `${j.do} ${j.name} ${j.base}`), ['up X (other device).sav none']);
  assert.ok(!p.settle['X (other device).sav'], 'not marked removed');
  assert.ok(p.settle['Gone.sav']?.removed, 'one the cloud had and lost is still removed');
});

test('fingerprints (SHA-256 of the save\'s bytes): the same bytes are the same save whatever the times; other bytes never are', async () => {
  const { planSync } = await import('../account.js');
  const A = 'a'.repeat(64), B = 'b'.repeat(64), C = 'c'.repeat(64);
  const state = {
    bothSame: { etag: '"1"', size: 10, mtime: 100, sha: A },
    reSent: { etag: '"1"', size: 10, mtime: 100, sha: A },
    reSentChangedHere: { etag: '"1"', size: 10, mtime: 100, sha: A },
    sameSizeAndTime: { etag: '"1"', size: 10, mtime: 100, sha: A },
    noPrint: { etag: '"1"', size: 10, mtime: 100 },
  };
  const local = new Map([
    ['bothSame', { size: 20, mtime: 500, sha: B }],             // changed here; the cloud has these very bytes, saved at another time
    ['reSent', { size: 10, mtime: 100, sha: A }],               // unchanged here; the cloud's etag changed, its bytes did not
    ['reSentChangedHere', { size: 30, mtime: 700, sha: C }],
    ['sameSizeAndTime', { size: 20, mtime: 500, sha: B }],      // the cloud's has the same length and time, but other bytes
    ['firstSame', { size: 40, mtime: 100, sha: C }],            // never synced here: the same bytes, an hour apart
    ['noPrint', { size: 20, mtime: 500 }],                       // cloud saves sent before fingerprints: size and time
  ]);
  const cloud = new Map([
    ['bothSame', { etag: '"2"', rawSize: 20, saved: 999, sha: B }],
    ['reSent', { etag: '"9"', rawSize: 10, saved: 100, sha: A }],
    ['reSentChangedHere', { etag: '"9"', rawSize: 10, saved: 100, sha: A }],
    ['sameSizeAndTime', { etag: '"2"', rawSize: 20, saved: 500, sha: C }],
    ['firstSame', { etag: '"5"', rawSize: 40, saved: 3600100, sha: C }],
    ['noPrint', { etag: '"2"', rawSize: 20, saved: 500 }],
  ]);
  for (const replace of [true, false]) {
    const p = planSync(local, cloud, state, { replace });
    const jobs = Object.fromEntries(p.jobs.map((j) => [j.name, `${j.do}${j.base ? ` ${j.base}` : ''}`]));
    assert.equal(jobs.bothSame, undefined, 'the same bytes changed on both sides: no copy, nothing moves');
    assert.deepEqual(p.settle.bothSame, { etag: '"2"', size: 20, mtime: 500, sha: B });
    assert.equal(jobs.reSent, undefined, 'the same bytes sent again: not a change in the cloud');
    assert.equal(p.settle.reSent?.etag, '"9"');
    assert.equal(jobs.reSentChangedHere, 'up "9"', 'only this device changed it: it goes up, no copy');
    assert.equal(jobs.sameSizeAndTime, 'both', 'other bytes: both are kept, though the length and time agree');
    assert.equal(jobs.firstSame, undefined, 'never synced, the same bytes: the same save');
    assert.deepEqual(p.settle.firstSame, { etag: '"5"', size: 40, mtime: 100, sha: C });
    assert.equal(jobs.noPrint, undefined, 'no fingerprint in the cloud: today\'s length and time check');
  }
});

test('saves through the server go to its disk, two of the largest at once: a third waits for the next sync (503)', async () => {
  // A save no longer goes through memory (spool.mjs): what bounds the machine is its disk, two saves of maxPacked.
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const gz = gzipSync(fakeSaveBytes(7));
  const cloud = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40),
    cloudFor: 'everyone', google: google.google, log: () => {}, maxPacked: gz.length + 10, isAdmin: (e) => e === 'budget@example.com' });
  const two = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'manifest.tsv'), cloud });
  await new Promise((r) => two.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${two.address().port}`;
  try {
    google.user = { sub: '2000077', email: 'budget@example.com', email_verified: true, name: 'Budget' };
    const b = browser(at);
    await b.signIn();
    assert.equal((await (await b.get('/api/me')).json()).user.admin, true, 'an admin: the page shows the Admin panel button');
    // Two uploads send part of their body and wait: each holds its size of the disk.
    const cookie = [...b.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const slow = (name) => {
      let status;
      const done = new Promise((resolveSlow) => {
        const req = http.request(`${at}/api/saves/${name}`, { method: 'PUT', headers: { cookie, 'x-cm': '1', 'content-length': gz.length,
          'content-type': 'application/gzip' } }, (res) => { status = res.statusCode; res.resume(); res.on('end', resolveSlow); });
        req.write(gz.subarray(0, 100));
        setTimeout(() => req.end(gz.subarray(100)), 400);
      });
      return done.then(() => status);
    };
    const first = slow('one.sav'), second = slow('two.sav');
    await new Promise((r) => setTimeout(r, 150));
    const busy = await b.send('PUT', '/api/saves/three.sav', gz);
    assert.equal(busy.status, 503, 'a third while two are on disk');
    assert.equal(busy.headers.get('retry-after'), '30');
    assert.deepEqual([await first, await second], [200, 200]);
    const again = await b.send('PUT', '/api/saves/three.sav', gz);
    assert.equal(again.status, 200, 'the disk is free again once they are stored');
  } finally {
    two.close();
  }
});

test('levels: an admin is a Club Legend, a gift kept before levels is Squad Player, CM_CLOUD_FOR=everyone is Squad Player', async () => {
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const make = (extra) => createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'x'.repeat(40), google: google.google, log: () => {}, ...extra });
  const c = make({ isAdmin: (e) => e === 'boss@example.com' });
  assert.deepEqual(((p) => [p.level, p.cloud])(await c.planOf({ sub: '9100001', email: 'Boss@Example.com' }, true)), ['legend', true]);
  await s3.put('grants/9100002.json', Buffer.from(JSON.stringify({ sub: '9100002', by: 'x', at: '2026-01-01T00:00:00Z' })), { type: 'application/json' });
  assert.equal((await c.planOf({ sub: '9100002', email: 'old@example.com' }, true)).level, 'squad');
  assert.equal((await c.planOf({ sub: '9100003', email: 'nobody@example.com' }, true)).level, 'free');
  assert.equal((await make({ cloudFor: 'everyone' }).planOf({ sub: '9100003', email: 'nobody@example.com' }, true)).level, 'squad');
  assert.equal((await c.planOf({ sub: '9100004', email: 'listed@example.com' }, true)).level, 'free');
  assert.equal((await make({ cloudUsers: ['Listed@Example.com'] }).planOf({ sub: '9100004', email: 'listed@example.com' }, true)).level, 'squad');
});

test('a first sign-in asks for the welcome email once, in the browser\'s language; a later sign-in does not', async () => {
  created.length = 0;
  const b = browser();
  google.user = { sub: '1000501', email: 'hello@example.com', email_verified: true, name: 'Hello There' };
  const start = await b.get('/auth/google/start?mode=page', { 'accept-language': 'de-DE,de;q=0.9,en;q=0.8' });
  const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
  await b.get(atGoogle.headers.get('location'), { 'accept-language': 'de-DE,de;q=0.9,en;q=0.8' });
  assert.deepEqual(created, [{ sub: '1000501', email: 'hello@example.com', name: 'Hello There', lang: 'de' }]);
  await b.signIn();
  assert.equal(created.length, 1, 'the second sign-in: no second welcome');
});

test('a former member: their own saves left in the cloud can be listed and downloaded, read only; Account knows how many and until when', async () => {
  const b = browser();
  google.user = { sub: '1000601', email: 'former@example.com', email_verified: true, name: 'Former' };
  await b.signIn();
  const put = (key, body, meta = {}) => s3fake.objects.set(key, { body, etag: '"k"', type: 'application/gzip', meta, modified: new Date().toISOString() });
  const name = 'Old Career.sav', raw = fakeSaveBytes();
  put(`saves/1000601/${Buffer.from(name).toString('base64url')}.gz`, gzipSync(raw), { 'x-amz-meta-raw-size': String(raw.length), 'x-amz-meta-saved': '1700000000000' });
  s3fake.objects.set('cloudend/1000601.json', { body: Buffer.from(JSON.stringify({ seen: '2026-12-29T00:00:00Z', told: '2026-12-29T01:00:00Z', deleteAfter: '2027-01-12T01:00:00.000Z' })), etag: '"c"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
  const me = (await (await b.get('/api/me')).json()).user;
  assert.equal(me.cloud, false, 'no Cloud Saves');
  assert.deepEqual(me.kept, { count: 1, tactics: 0, sets: 0, until: '2027-01-12T01:00:00.000Z' }, 'Account: one save kept, until the day');
  const list = await b.get('/api/saves');
  assert.equal(list.status, 200, 'listed');
  assert.deepEqual((await list.json()).saves.map((x) => x.name), [name]);
  const got = await b.get(`/api/saves/${encodeURIComponent(name)}`);
  assert.equal(got.status, 200, 'downloaded');
  assert.deepEqual(gunzipSync(Buffer.from(await got.arrayBuffer())), raw);
  assert.equal((await b.send('PUT', `/api/saves/${encodeURIComponent('New.sav')}`, gzipSync(raw))).status, 403, 'no upload');
  assert.equal((await b.send('DELETE', `/api/saves/${encodeURIComponent(name)}`)).status, 403, 'no deletion from the page');
  assert.equal((await b.get(`/api/saves/${encodeURIComponent(name)}?direct=put`)).status, 403, 'no upload link');
  assert.equal((await b.get('/api/tactics')).status, 403, 'no sync of tactics');
  // A free account with nothing in the cloud: nothing to show.
  const c = browser();
  google.user = { sub: '1000602', email: 'never@example.com', email_verified: true, name: 'Never' };
  await c.signIn();
  assert.equal((await (await c.get('/api/me')).json()).user.kept, null);
  assert.deepEqual((await (await c.get('/api/saves')).json()).saves, [], 'an empty list, not an error');
});

// The cloud-expiry email names tactics and data sets too: a former member can export them from Account until the day,
// read only (?file=1, the player's own download): the sync's own calls stay refused, and nothing can be written or removed.
test('a former member: their cloud tactics and data sets can be exported, read only; Account counts them, also with no save', async () => {
  const b = browser();
  google.user = { sub: '1000611', email: 'former-tactics@example.com', email_verified: true, name: 'Former Tactics' };
  await b.signIn();
  const put = (key, body, type, meta = {}) => s3fake.objects.set(key, { body, etag: '"t"', type, meta, modified: new Date().toISOString() });
  const tct = Buffer.alloc(1476, 7);
  put('tactics/1000611.json', Buffer.from(JSON.stringify({ tactics: [{ name: '4-4-2 Mine.tct', data: tct.toString('base64'), mtime: 1700000000000 },
    { name: '3-5-2.tct', data: tct.toString('base64'), mtime: 1700000000001 }], removed: {} })), 'application/json');
  const zip = Buffer.from('PK\u0003\u0004 a data set zip');
  put(`sets/1000611/${Buffer.from('My 2002').toString('base64url')}.zip`, zip, 'application/zip', { 'x-amz-meta-raw-size': '100', 'x-amz-meta-saved': '1700000000000' });
  s3fake.objects.set('cloudend/1000611.json', { body: Buffer.from(JSON.stringify({ seen: '2026-12-29T00:00:00Z', told: '2026-12-29T01:00:00Z', deleteAfter: '2027-01-12T01:00:00.000Z' })), etag: '"c"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
  const me = (await (await b.get('/api/me')).json()).user;
  assert.equal(me.cloud, false, 'no Cloud Saves');
  assert.deepEqual(me.kept, { count: 0, tactics: 2, sets: 1, until: '2027-01-12T01:00:00.000Z' }, 'Account: no save, but tactics and a data set, until the day');
  // The export: the player's own download.
  const tl = await b.get('/api/tactics?file=1');
  assert.equal(tl.status, 200, 'the tactics, read');
  assert.deepEqual((await tl.json()).tactics.map((x) => x.name), ['4-4-2 Mine.tct', '3-5-2.tct']);
  const sl = await b.get('/api/datasets?file=1');
  assert.equal(sl.status, 200, 'the data sets, listed');
  assert.deepEqual((await sl.json()).sets.map((x) => x.name), ['My 2002']);
  const sg = await b.get(`/api/datasets/${encodeURIComponent('My 2002')}?file=1`);
  assert.equal(sg.status, 200, 'a data set, downloaded');
  assert.deepEqual(Buffer.from(await sg.arrayBuffer()), zip);
  // Never the sync, never a write, never a removal.
  assert.equal((await b.get('/api/tactics')).status, 403, 'no sync of tactics');
  assert.equal((await b.get('/api/datasets')).status, 403, 'no sync of data sets');
  assert.equal((await b.send('PUT', '/api/tactics?file=1', JSON.stringify({ tactics: [], removed: {} }))).status, 403, 'no tactics written');
  assert.equal((await b.send('PUT', `/api/datasets/${encodeURIComponent('New')}?file=1`, zip)).status, 403, 'no data set written');
  assert.equal((await b.send('DELETE', `/api/datasets/${encodeURIComponent('My 2002')}?file=1`)).status, 403, 'no data set removed');
  assert.equal((await b.get(`/api/datasets/${encodeURIComponent('My 2002')}?file=1&direct=put`)).status, 403, 'no upload link');
  assert.equal((await b.get(`/api/datasets/${encodeURIComponent('My 2002')}?file=1&direct=done`)).status, 403, 'no upload finished');
  assert.ok(s3fake.objects.has('tactics/1000611.json') && s3fake.objects.has(`sets/1000611/${Buffer.from('My 2002').toString('base64url')}.zip`), 'all still there');
  assert.equal(JSON.parse(s3fake.objects.get('cloudend/1000611.json').body.toString()).deleteAfter, '2027-01-12T01:00:00.000Z', 'the day unchanged');
  // A damaged tactics record (review C173): a plain error naming it, never an empty list (a member's sync would merge
  // over it and write it away); the record stays as it is.
  put('tactics/1000611.json', Buffer.from('not json'), 'application/json');
  const bad = await b.get('/api/tactics?file=1');
  assert.equal(bad.status, 500, 'not read: an error');
  assert.equal((await bad.json()).error, 'the cloud\'s tactics could not be read');
  assert.equal(s3fake.objects.get('tactics/1000611.json').body.toString(), 'not json', 'left as it is');
  // Signed out: nothing.
  assert.equal((await browser().get('/api/tactics?file=1')).status, 401);
  assert.equal((await browser().get('/api/datasets?file=1')).status, 401);
});

// Review C45: a save the browser can no longer read is missing here, but its record is still in the browser's storage,
// and the failure may pass. The cloud's copy replaces it only when that record is the version the cloud has (the sync's
// state: same size and time); else the cloud's comes in beside it as "… (other device)", and the record stays.
test('the sync plan: a save marked unreadable is replaced by the cloud\'s only when the cloud has that very version', async () => {
  const { planSync } = await import('../account.js');
  const state = {
    'Synced.sav': { etag: '"1"', size: 10, mtime: 100 },
    'Newer.sav': { etag: '"1"', size: 10, mtime: 100 },
    'Kept.sav': { etag: '"1"', size: 10, mtime: 100 },
  };
  const cloud = new Map([['Synced.sav', { etag: '"1"', rawSize: 10, saved: 100 }], ['Newer.sav', { etag: '"1"', rawSize: 10, saved: 100 }],
    ['Kept.sav', { etag: '"1"', rawSize: 10, saved: 100 }], ['Never.sav', { etag: '"7"', rawSize: 30, saved: 50 }], ['Plain.sav', { etag: '"8"', rawSize: 5, saved: 5 }]]);
  const local = new Map([['Kept (other device).sav', { size: 10, mtime: 100 }]]);
  const unreadable = new Map([['Synced.sav', { size: 10, mtime: 100 }], ['Newer.sav', { size: 12, mtime: 300 }], ['Kept.sav', { size: 12, mtime: 300 }],
    ['Never.sav', { size: 40, mtime: 900 }]]);
  const p = planSync(local, cloud, state, { unreadable });
  const kinds = p.jobs.map((j) => `${j.do} ${j.name}`).sort();
  assert.deepEqual(kinds, ['copy Never.sav', 'copy Newer.sav', 'down Plain.sav', 'down Synced.sav', 'up Kept (other device).sav'].sort());
  assert.ok(!p.forget.includes('Newer.sav') && !p.forget.includes('Kept.sav'));
});

// Follow-up 3 of the deep review (14 December 2026): the player's own removal of a save from the cloud leaves a marker (its
// name and time), so the account's other browsers may tidy the older copies of that save; a drop without one (a store wipe,
// dropCloudFiles, a lost upload) leaves none, and the copies stay. A marker goes when the save goes up again, after 40 days,
// and with Delete Account.
test('a deletion on purpose leaves a marker in the list; a drop does not; it goes with a new upload, after 40 days, and with the account', async () => {
  google.user = { sub: '2000160', email: 'listed@example.com', email_verified: true, name: 'Marker' };
  const b = browser();
  await b.signIn();
  const gz = gzipSync(fakeSaveBytes(1));
  for (const n of ['a.sav', 'b.sav']) assert.equal((await b.send('PUT', `/api/saves/${n}`, gz)).status, 200);
  const list = async () => (await (await b.get('/api/saves')).json());
  assert.deepEqual((await list()).deleted, [], 'none yet');
  // Review C142: "Remove from the cloud" (it stays in this browser) sends a plain DELETE: no marker. Saved games' Delete of a
  // save in the cloud says so (?deleted=1).
  assert.equal((await b.send('DELETE', '/api/saves/b.sav')).status, 204);
  assert.deepEqual((await list()).deleted, [], 'a removal from the cloud only: no marker');
  assert.equal((await b.send('PUT', '/api/saves/b.sav', gz)).status, 200);
  const t0 = Date.now();
  assert.equal((await b.send('DELETE', '/api/saves/a.sav?deleted=1')).status, 204);
  let l = await list();
  assert.deepEqual(l.deleted.map((d) => d.name), ['a.sav'], 'the removal on purpose');
  assert.ok(l.deleted[0].at >= t0 && l.deleted[0].at <= Date.now(), 'with its time');
  await cloudApi.dropCloudFiles('2000160');                                   // a drop: b.sav goes without a marker
  l = await list();
  assert.deepEqual(l.saves, []);
  assert.deepEqual(l.deleted.map((d) => d.name), ['a.sav'], 'a drop leaves no marker (and the earlier one stays)');
  assert.equal((await b.send('PUT', '/api/saves/a.sav', gz)).status, 200);
  assert.deepEqual((await list()).deleted, [], 'the save is in the cloud again: its marker goes');
  // A marker of 41 days ago is not listed, and is removed.
  const key = `deleted/2000160/${Buffer.from('old.sav').toString('base64url')}.json`;
  s3fake.objects.set(key, { body: Buffer.from(JSON.stringify({ name: 'old.sav', at: Date.now() - 41 * 86400e3 })), etag: '"m"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
  assert.equal((await b.send('DELETE', '/api/saves/a.sav?deleted=1')).status, 204);
  assert.deepEqual((await list()).deleted.map((d) => d.name), ['a.sav'], 'the old marker is not listed');
  assert.equal(s3fake.objects.has(key), false, 'and is gone from the store');
  assert.equal((await b.send('DELETE', '/api/account')).status, 204);
  assert.deepEqual([...s3fake.objects.keys()].filter((k) => k.startsWith('deleted/2000160/')), [], 'Delete Account erases the markers');
  const { deletionSteps } = await import('../server.mjs');
  assert.ok(deletionSteps({ cloud: cloudApi }).deletions, 'a cleanup left by a restart erases them too');
});
