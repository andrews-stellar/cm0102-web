// Online play in the browser, slice 1: the lobby and relay app (online.mjs) and the host pass (onlinepass.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { createOnline, CLOSE_HOST_LEFT, CLOSE_KICKED, MAX_GAMES_PER_ACCOUNT } from '../online.mjs';
import { createOnlinePass, signPass, verifyPass, PASS_SECONDS } from '../onlinepass.mjs';

const SECRET = 'a-test-secret-of-some-length';
const SITE = 'https://cm0102.app';

async function start(opts = {}) {
  let t = opts.at ?? Date.parse('2026-12-14T18:00:00Z');
  const online = createOnline({ secret: SECRET, origins: [SITE], trustProxy: false, log: () => {}, now: () => t, ...opts });
  await new Promise((r) => online.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${online.server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { online, base, call, tick: (ms) => { t += ms; }, now: () => t, stop: () => online.close() };
}

const game = (o = {}) => ({ gameId: 'save-0001-abc', name: 'Sunday League', hostName: 'Matt', version: '0.8.1', database: '3.9.68',
  season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], freeSeats: 15, managersOnline: 1, ...o });

function open(url, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    const got = [];
    ws.on('message', (d, binary) => got.push(binary ? Buffer.from(d) : d.toString()));
    ws.once('open', () => resolve({ ws, got, status: 101 }));
    ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
    ws.once('error', () => resolve({ status: 0 }));
  });
}
const closed = (ws) => new Promise((r) => ws.once('close', (code) => r(code)));
const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); assert.ok(f()); };

test('health, no public list, CORS for the site only', async () => {
  const s = await start();
  try {
    assert.deepEqual((await s.call('GET', '/v1/health')).body, { ok: true, api: 1 });
    const list = await s.call('GET', '/v1/games', undefined, { Origin: SITE });
    assert.deepEqual(list.body.games, []);
    assert.equal(list.headers.get('access-control-allow-origin'), SITE);
    assert.equal(list.headers.get('x-bosman-api'), '1');
    assert.equal((await s.call('GET', '/v1/games', undefined, { Origin: 'https://elsewhere.example' })).headers.get('access-control-allow-origin'), null);
    const pre = await fetch(`${s.base}/v1/games`, { method: 'OPTIONS', headers: { Origin: SITE } });
    assert.equal(pre.status, 204);
    assert.match(pre.headers.get('access-control-allow-headers'), /Authorization/);
  } finally { s.stop(); }
});

test('a game registers only with a good host pass, at most 2 for an account', async () => {
  const s = await start();
  try {
    assert.equal((await s.call('POST', '/v1/games', game())).body.error, 'no_pass');
    assert.equal((await s.call('POST', '/v1/games', game({ hostPass: signPass('another-secret', 'g1', s.now()) }))).body.error, 'no_pass');
    assert.equal((await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', s.now() - PASS_SECONDS * 1000 - 1) }))).body.error, 'no_pass');
    const pass = signPass(SECRET, 'g1', s.now());
    const r = await s.call('POST', '/v1/games', game({ hostPass: pass }));
    assert.equal(r.status, 201);
    assert.match(r.body.code, /^[2-9A-HJKMNP-Z]{8}$/);
    assert.equal(r.body.heartbeatSeconds, 30);
    const again = await s.call('POST', '/v1/games', game({ hostPass: pass }));
    assert.deepEqual([again.body.error, again.body.code], ['game_already_open', r.body.code]);
    for (let i = 1; i < MAX_GAMES_PER_ACCOUNT; i++) assert.equal((await s.call('POST', '/v1/games', game({ gameId: `save-000${i}-x`, hostPass: pass }))).status, 201);
    assert.equal((await s.call('POST', '/v1/games', game({ gameId: 'save-0009-x', hostPass: pass }))).body.error, 'too_many_games');
    assert.equal((await s.call('POST', '/v1/games', game({ gameId: 'save-0009-x', hostPass: signPass(SECRET, 'g2', s.now()) }))).status, 201);
    const one = await s.call('GET', `/v1/games/${r.body.code}`);
    assert.equal(one.body.game.name, 'Sunday League');
    assert.equal(one.body.game.password, false);
    assert.equal((await s.call('POST', '/v1/games', game({ gameId: 'save-0010-x', name: 'f u c k', hostPass: signPass(SECRET, 'g3', s.now()) }))).body.error, 'name_not_allowed');
  } finally { s.stop(); }
});

test('heartbeat, expiry, close, and a host that registers again after a restart', async () => {
  const s = await start();
  const pass = signPass(SECRET, 'g1', s.now());
  const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: pass }))).body;
  try {
    assert.equal((await s.call('POST', `/v1/games/${code}/heartbeat`, {}, { Authorization: 'Bearer nope' })).body.error, 'not_host');
    s.tick(60_000);
    assert.deepEqual((await s.call('POST', `/v1/games/${code}/heartbeat`, { managersOnline: 2 }, { Authorization: `Bearer ${hostToken}` })).body, { ok: true });
    s.tick(60_000);
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 200);
    s.tick(31_000);
    assert.equal((await s.call('GET', `/v1/games/${code}`)).body.error, 'unknown_game');
    // The app restarted (a new instance, same secret): the host registers again with its code and token.
    const back = await s.call('POST', '/v1/games', game({ hostPass: pass, code, hostToken }));
    assert.deepEqual([back.status, back.body.code, back.body.hostToken], [200, code, hostToken]);
    assert.equal((await s.call('POST', '/v1/games', game({ hostPass: pass, code, hostToken: 'x'.repeat(43) }))).body.error, 'not_host');
    assert.equal((await s.call('DELETE', `/v1/games/${code}`, undefined, { Authorization: `Bearer ${hostToken}` })).status, 200);
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 404);
  } finally { s.stop(); }
});

test('join: version, password, the limit of wrong passwords', async () => {
  const s = await start();
  try {
    const { code } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', s.now()), password: 'derby' }))).body;
    assert.equal((await s.call('GET', `/v1/games/${code}`)).body.game.password, true);
    const v = await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.0', name: 'Sam' });
    assert.deepEqual([v.body.error, v.body.hostVersion], ['version_mismatch', '0.8.1']);
    for (let i = 0; i < 5; i++) assert.equal((await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam', password: 'no' })).body.error, 'wrong_password');
    assert.equal((await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam', password: 'derby' })).body.error, 'too_many_attempts');
    s.tick(61_000);
    const ok = await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam', password: 'derby' });
    assert.match(ok.body.ticket, /^\d+\.[\w-]+\.[\w-]+$/);
    assert.equal((await s.call('POST', '/v1/games/ZZZZZZZZ/join', { version: '0.8.1', name: 'Sam' })).body.error, 'unknown_game');
  } finally { s.stop(); }
});

test('the relay passes bytes between a host and its human managers', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', Date.now()) }))).body;
    const ticket = async () => (await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket;
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${await ticket()}`)).status, 409);   // host_not_connected
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=host&token=wrong`)).status, 401);
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}`, { Origin: 'https://elsewhere.example' })).status, 403);
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}`, { Origin: SITE });
    assert.equal(host.status, 101);
    const t1 = await ticket();
    const m0 = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${t1}`);
    assert.equal(m0.status, 101);
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${t1}`)).status, 401);       // a ticket works once
    const m1 = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${await ticket()}`);
    await until(() => host.got.length === 2);
    assert.deepEqual(host.got, ['{"t":"open","ch":0}', '{"t":"open","ch":1}']);
    m1.ws.send(Buffer.from([7, 8, 9]));
    await until(() => host.got.length === 3);
    assert.deepEqual([...host.got[2]], [1, 7, 8, 9]);
    host.ws.send(Buffer.from([0, 42]));
    host.ws.send(Buffer.from([255, 43]));
    await until(() => m0.got.length === 2 && m1.got.length === 1);
    assert.deepEqual(m0.got.map((b) => [...b]), [[42], [43]]);
    assert.deepEqual([...m1.got[0]], [43]);
    m0.ws.send('ping');
    host.ws.send('ping');
    await until(() => m0.got.at(-1) === 'pong' && host.got.at(-1) === 'pong');
    const kicked = closed(m1.ws);
    host.ws.send(JSON.stringify({ t: 'kick', ch: 1 }));
    assert.equal(await kicked, CLOSE_KICKED);
    await until(() => host.got.at(-1) === '{"t":"close","ch":1}');
    const text = closed(m0.ws);
    m0.ws.send('hello');
    assert.equal(await text, 1003);
    const m2 = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${await ticket()}`);
    const left = closed(m2.ws);
    host.ws.close(1000);                               // the game stopped hosting
    assert.equal(await left, CLOSE_HOST_LEFT);
    await until(() => s.online.counts().games === 0);
  } finally { s.stop(); }
});

test('no internet address is kept in the clear', async () => {
  const s = await start();
  try {
    const { code } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', s.now()), password: 'derby' }))).body;
    await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam', password: 'no' });
    const dump = s.online.dump();
    assert.ok(!dump.includes('127.0.0.1'));
    assert.ok(!dump.includes('derby'));
  } finally { s.stop(); }
});

test('the word lists are the same as the PC lobby\'s (server/src/filter.ts)', () => {
  const lists = (t) => ['WORDS', 'ANYWHERE', 'START', 'ENDINGS'].map((n) => new RegExp(`const ${n}[^=]*= (new Set\\()?\\[([^\\]]*)\\]`).exec(t)?.[2].replace(/\s+/g, ''));
  const ours = lists(readFileSync(new URL('../onlinefilter.mjs', import.meta.url), 'utf8'));
  assert.ok(ours.every(Boolean));
  assert.deepEqual(ours, lists(readFileSync(new URL('../../server/src/filter.ts', import.meta.url), 'utf8')));
});

test('the host pass: signed, for an account, out of date after its hours', () => {
  const now = Date.parse('2026-12-14T18:00:00Z');
  const pass = signPass(SECRET, 'google-123', now);
  const account = verifyPass(SECRET, pass, now + 1000);
  assert.match(account, /^[\w-]{22}$/);
  assert.ok(!pass.includes('google-123'));
  assert.equal(verifyPass(SECRET, signPass(SECRET, 'google-123', now + 5), now + 5), account);   // the same account each time
  assert.equal(verifyPass(SECRET, pass, now + PASS_SECONDS * 1000), null);
  assert.equal(verifyPass('other', pass, now), null);
  assert.equal(verifyPass(SECRET, pass.replace(/\.(\d+)\./, (_, e) => `.${Number(e) + 1}.`), now), null);
  assert.equal(verifyPass('', pass, now), null);
});

function fakeRes() {
  const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = b ? JSON.parse(b) : null; } };
  return res;
}
async function askPass(mod, method = 'POST') {
  const res = fakeRes();
  const mine = await mod.handle({ method, resume() {} }, res, new URL('http://x/api/online/host-pass'));
  return { mine, ...res };
}

test('/api/online/host-pass: Club Legends while early, then Squad Player and higher', async () => {
  let now = Date.parse('2026-12-14T18:00:00Z');
  let level = 'squad', user = { sub: 'g1' }, days = {};
  const mod = createOnlinePass({ secret: SECRET, userOf: () => user, levelOf: async () => level, early: { dates: async () => days }, now: () => now });
  assert.equal((await mod.handle({ method: 'GET', resume() {} }, fakeRes(), new URL('http://x/api/other'))), false);
  assert.equal((await askPass(mod, 'GET')).status, 405);
  // Before its line is in features.js (no day yet): Club Legends only.
  assert.equal((await askPass(mod)).status, 403);
  level = 'legend';
  const ok = await askPass(mod);
  assert.equal(ok.status, 200);
  assert.ok(verifyPass(SECRET, ok.body.pass, now));
  days = { 'online-play': '2026-12-28' };
  level = 'squad';
  assert.deepEqual([(await askPass(mod)).status, (await askPass(mod)).body.need], [403, 'legend']);
  now = Date.parse('2026-12-28T00:00:01Z');
  assert.equal((await askPass(mod)).status, 200);
  level = 'supporter';
  assert.deepEqual([(await askPass(mod)).status, (await askPass(mod)).body.need], [403, 'squad']);
  level = 'free';
  assert.equal((await askPass(mod)).status, 403);
  user = null;
  assert.equal((await askPass(mod)).status, 401);
  const off = createOnlinePass({ secret: '', userOf: () => ({ sub: 'g1' }), levelOf: async () => 'legend' });
  assert.equal((await askPass(off)).status, 503);
});
