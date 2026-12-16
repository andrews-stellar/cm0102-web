// Online play in the browser, slice 1: the lobby and relay app (online.mjs) and the host pass (onlinepass.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { createOnline, CLOSE_HOST_LEFT, CLOSE_KICKED, MAX_GAMES_PER_ACCOUNT, HOST_AWAY_SECONDS, MANAGER_FRAME_BYTES,
  CLOSE_HOST_RELOAD, CLOSE_HOST_RESTARTED, RELOAD_HOLD_SECONDS } from '../online.mjs';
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
    // A page on the site reads X-Bosman-Api (online.js) only when the answer exposes it to that origin.
    assert.match(list.headers.get('access-control-expose-headers') ?? '', /X-Bosman-Api/i);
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
    assert.match(ok.body.ticket, /^\d+\.[\w-]+\.m\.[\w-]+$/);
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

// The owner's report of 15 December 2026 (iPhone, Safari): "the relay does not answer" while joining. A browser cannot
// read why the relay refused its socket, so the page asks: is the host connected, is there a seat.
test('relay-state: whether a friend can join now, and why not', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', Date.now()) }))).body;
    const state = () => s.call('GET', `/v1/games/${code}/relay-state`, undefined, { Origin: SITE });
    let r = await state();
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { host: 'not_connected', seats: 16 });
    assert.equal(r.headers.get('x-bosman-api'), '1');
    assert.equal(r.headers.get('access-control-allow-origin'), SITE);
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`, { Origin: SITE });
    assert.equal(host.status, 101);
    host.ws.send(JSON.stringify({ t: 'resume', got: null }));
    assert.deepEqual((await state()).body, { host: 'connected', seats: 16 });
    const t = (await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket;
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${t}`);
    assert.equal(m.status, 101);
    await until(() => host.got.some((x) => String(x).includes('"open"')));
    assert.deepEqual((await state()).body, { host: 'connected', seats: 15 });
    host.ws.close(1001);                                // the host drops: away while it may come back
    await closed(host.ws);
    await new Promise((res) => setTimeout(res, 50));
    r = await state();
    assert.equal(r.body.host, 'away');
    assert.equal((await s.call('GET', '/v1/games/ZZZZZZZZ/relay-state')).status, 404);
    m.ws.close();
  } finally { s.stop(); }
});

test('no list even with open games (C130)', async () => {
  const s = await start();
  try {
    await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', s.now()) }));
    assert.deepEqual((await s.call('GET', '/v1/games')).body.games, []);
  } finally { s.stop(); }
});

test('a friend on the PC game: a plain ticket only for a game that allows it, and the open line says plain', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', Date.now()), password: 'derby' }))).body;
    const plainJoin = (pw = 'derby') => s.call('POST', `/v1/games/${code}/join`, { client: 'plain', name: 'Sam', password: pw });
    assert.equal((await plainJoin()).body.error, 'plain_not_allowed');
    assert.equal((await s.call('POST', `/v1/games/${code}/join`, { client: 'other', name: 'Sam' })).body.error, 'bad_request');
    const beat = (o) => s.call('POST', `/v1/games/${code}/heartbeat`, o, { Authorization: `Bearer ${hostToken}` });
    assert.equal((await beat({ plainPc: 'yes' })).body.error, 'bad_request');
    await beat({ plainPc: true });
    assert.equal((await plainJoin('no')).body.error, 'wrong_password');        // the password is never skipped (C128)
    const { ticket } = (await plainJoin()).body;
    assert.match(ticket, /\.p\./);
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}`);
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${ticket}`);
    assert.equal(m.status, 101);
    await until(() => host.got.length === 1);
    assert.deepEqual(JSON.parse(host.got[0]), { t: 'open', ch: 0, plain: true });
    // The host turned plain joins off: a plain ticket it gave before no longer works.
    const t2 = (await plainJoin()).body.ticket;
    await beat({ plainPc: false });
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${t2}`)).status, 401);
    host.ws.close(1000);
  } finally { s.stop(); }
});

test('host away: the friends stay, their bytes are held, and nothing is lost or doubled on resume', async () => {
  let t = Date.parse('2026-12-14T18:00:00Z');
  const s = await start({ now: () => t });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', t) }))).body;
    const hostUrl = `${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`;
    let host = await open(hostUrl);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.includes('{"t":"resumed","got":{}}'));
    const ticket = (await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket;
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${ticket}`);
    await until(() => host.got.includes('{"t":"open","ch":0}'));
    m.ws.send(Buffer.from([1, 2, 3]));
    await until(() => host.got.some((x) => Buffer.isBuffer(x)));
    host.ws.send(Buffer.from([0, 9, 9]));
    await until(() => m.got.length === 1);
    host.ws.terminate();                               // the phone switched apps: no close line
    await until(() => m.got.includes('{"t":"away"}'));
    m.ws.send(Buffer.from([4, 5]));
    t += 5 * 60_000;                                   // 5 minutes: past the 90 s heartbeat limit
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 200);
    assert.equal((await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Al' })).body.ticket}`)).status, 409);
    host = await open(hostUrl);
    host.ws.send(JSON.stringify({ t: 'resume', got: { 0: 1 } }));          // it had only the first byte
    await until(() => host.got.length === 2);
    assert.deepEqual(JSON.parse(host.got[0]), { t: 'resumed', got: { 0: 2 } });   // the relay had 2 bytes from it
    assert.deepEqual([...host.got[1]], [0, 2, 3, 4, 5]);
    await until(() => m.got.includes('{"t":"back"}'));
    host.ws.send(Buffer.from([0, 7]));
    await until(() => m.got.length === 4);
    assert.deepEqual([...m.got[3]], [7]);
    // Away for longer than HOST_AWAY_SECONDS: the friends are let go.
    host.ws.terminate();
    await until(() => m.got.filter((x) => x === '{"t":"away"}').length === 2);
    const gone = closed(m.ws);
    t += HOST_AWAY_SECONDS * 1000 + 1;
    await s.call('GET', '/v1/health');
    assert.equal(await gone, CLOSE_HOST_LEFT);
  } finally { s.stop(); }
});

test('a resume host that starts afresh ends the old channels; a host without resume lets them go at once', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', Date.now()) }))).body;
    const join = async () => open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    let host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.length === 1);
    const m = await join();
    await until(() => host.got.length === 2);
    host.ws.terminate();
    await until(() => m.got.includes('{"t":"away"}'));
    const gone = closed(m.ws);
    host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`);
    host.ws.send(JSON.stringify({ t: 'resume', got: null }));             // the page was reloaded: nothing kept
    assert.equal(await gone, CLOSE_HOST_RESTARTED);                       // online-reload-pause: the friends may join again
    host.ws.terminate();
    const plainHost = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}`);
    const m2 = await join();
    await until(() => plainHost.got.length === 1);
    const gone2 = closed(m2.ws);
    plainHost.ws.terminate();
    assert.equal(await gone2, CLOSE_HOST_LEFT);
  } finally { s.stop(); }
});

test('C135: a host that drops without a normal close: the friends get 4000, the relay lives on', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    for (const resume of [false, true]) {
      const { code, hostToken } = (await s.call('POST', '/v1/games', game({ gameId: `save-c135-${resume}`, hostPass: signPass(SECRET, `g135${resume}`, Date.now()) }))).body;
      const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}${resume ? '&resume=1' : ''}`);
      if (resume) host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
      await until(() => !resume || host.got.length === 1);
      const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
      assert.equal(m.status, 101);
      await until(() => host.got.some((x) => String(x).includes('"open"')));
      if (!resume) {
        const gone = closed(m.ws);
        host.ws.terminate();
        assert.equal(await gone, CLOSE_HOST_LEFT);
      } else {
        host.ws.terminate();
        await until(() => m.got.includes('{"t":"away"}'));
        const gone = closed(m.ws);
        m.ws.close();                                  // a friend leaves while the host is away
        await gone;
      }
      await new Promise((r) => setTimeout(r, 50));
      assert.equal((await s.call('GET', '/v1/health')).status, 200);
    }
  } finally { s.stop(); }
});

test('C136: a friend who floods a host that does not read is closed, not the host', async () => {
  const s = await start({ now: () => Date.now() });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g136', Date.now()) }))).body;
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}`);
    const join = async () => open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    const flood = await join(), calm = await join();
    await until(() => host.got.length === 2);
    // A frame above the managers' cap closes that manager at once.
    const big = await join();
    const bigGone = closed(big.ws);
    big.ws.send(Buffer.alloc(MANAGER_FRAME_BYTES + 1));
    assert.equal(await bigGone, 1009);
    host.ws.pause();                                   // the host reads nothing
    host.ws._socket.pause();
    const floodGone = closed(flood.ws);
    const chunk = Buffer.alloc(MANAGER_FRAME_BYTES);
    for (let i = 0; i < 400 && flood.ws.readyState === WebSocket.OPEN; i++) { flood.ws.send(chunk); await new Promise((r) => setImmediate(r)); }
    assert.equal(await floodGone, 1008);
    assert.equal(host.ws.readyState, WebSocket.OPEN);
    assert.equal(calm.ws.readyState, WebSocket.OPEN);
  } finally { s.stop(); }
});

test('C138: a host away for 3 minutes comes back, and the game is still open after its resume', async () => {
  let t = Date.parse('2026-12-14T18:00:00Z');
  const s = await start({ now: () => t });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g138', t) }))).body;
    const hostUrl = `${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`;
    let host = await open(hostUrl);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.length === 1);
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    await until(() => host.got.length === 2);
    host.ws.terminate();
    await until(() => m.got.includes('{"t":"away"}'));
    t += 3 * 60_000;
    host = await open(hostUrl);
    host.ws.send(JSON.stringify({ t: 'resume', got: { 0: 0 } }));
    await until(() => m.got.includes('{"t":"back"}'));
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 200);  // the next prune keeps it
    assert.equal(host.ws.readyState, WebSocket.OPEN);
    assert.equal(m.ws.readyState, WebSocket.OPEN);
  } finally { s.stop(); }
});

// online-reload-pause (docs/specs/2026-12-16-online-reload-pause.md): a host's page that reloads closes with 4005.
test('a host page that reloads (4005): the friends get away and reload, and the game waits 5 minutes', async () => {
  let t = Date.parse('2026-12-16T18:00:00Z');
  const s = await start({ now: () => t });
  const ws = s.base.replace('http', 'ws');
  try {
    assert.deepEqual([CLOSE_HOST_RELOAD, CLOSE_HOST_RESTARTED, RELOAD_HOLD_SECONDS], [4005, 4006, 300]);
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', t) }))).body;
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.length === 1);
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    await until(() => host.got.length === 2);
    host.ws.close(CLOSE_HOST_RELOAD, 'reload');
    await until(() => m.got.includes('{"t":"reload"}'));
    assert.deepEqual(m.got.filter((x) => typeof x === 'string'), ['{"t":"away"}', '{"t":"reload"}']);   // the exact away first: old pages
    assert.equal((await s.call('GET', `/v1/games/${code}/relay-state`)).body.host, 'away');
    const gone = closed(m.ws);
    t += RELOAD_HOLD_SECONDS * 1000 - 1000;
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 200);
    assert.equal(m.ws.readyState, WebSocket.OPEN);
    t += 2000;                                         // past the 5 minutes: the friends are let go, as a host that left
    await s.call('GET', '/v1/health');
    assert.equal(await gone, CLOSE_HOST_LEFT);
  } finally { s.stop(); }
});

test('a host page that reloads with no friend connected: the game is held 5 minutes, not 90 s', async () => {
  let t = Date.parse('2026-12-16T18:00:00Z');
  const s = await start({ now: () => t });
  const ws = s.base.replace('http', 'ws');
  try {
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, 'g1', t) }))).body;
    const host = await open(`${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.length === 1);
    host.ws.close(CLOSE_HOST_RELOAD, 'reload');
    await until(() => JSON.parse(s.online.dump())[0].awayUntil > 0);
    t += 4 * 60_000;
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 200);
    assert.equal((await s.call('GET', `/v1/games/${code}/relay-state`)).body.host, 'away');
    t += 2 * 60_000;
    assert.equal((await s.call('GET', `/v1/games/${code}`)).status, 404);
    // A host that drops otherwise with no friend (not 4005) is as before: no hold.
    const again = await s.call('POST', '/v1/games', game({ gameId: 'save-0002-x', hostPass: signPass(SECRET, 'g1', t) }));
    const h2 = await open(`${ws}/v1/games/${again.body.code}/relay?role=host&token=${again.body.hostToken}&resume=1`);
    h2.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => h2.got.length === 1);
    h2.ws.terminate();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await s.call('GET', `/v1/games/${again.body.code}/relay-state`)).body.host, 'not_connected');
  } finally { s.stop(); }
});

test('the reloaded host takes its own code back (a new gameId), and its friends are told to join again (4006)', async () => {
  let t = Date.parse('2026-12-16T18:00:00Z');
  const s = await start({ now: () => t });
  const ws = s.base.replace('http', 'ws');
  try {
    const pass = signPass(SECRET, 'g1', t);
    const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: pass }))).body;
    const hostUrl = `${ws}/v1/games/${code}/relay?role=host&token=${hostToken}&resume=1`;
    const host = await open(hostUrl);
    host.ws.send(JSON.stringify({ t: 'resume', got: {} }));
    await until(() => host.got.length === 1);
    const m = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    await until(() => host.got.length === 2);
    // While the host is connected, another hosting of the code is refused (as before).
    assert.equal((await s.call('POST', '/v1/games', game({ gameId: 'save-0001-new', hostPass: pass, code, hostToken }))).body.error, 'code_in_use');
    host.ws.close(CLOSE_HOST_RELOAD, 'reload');
    await until(() => m.got.includes('{"t":"reload"}'));
    // Another account with a token of its own cannot take it.
    assert.equal((await s.call('POST', '/v1/games', game({ gameId: 'save-0001-new', hostPass: signPass(SECRET, 'g2', t), code, hostToken }))).body.error, 'not_host');
    t += 60_000;
    const gone = closed(m.ws);
    const back = await s.call('POST', '/v1/games', game({ gameId: 'save-0001-new', hostPass: pass, code, hostToken }));
    assert.deepEqual([back.status, back.body.code], [200, code]);
    assert.equal(await gone, CLOSE_HOST_RESTARTED);
    const h2 = await open(hostUrl);
    h2.ws.send(JSON.stringify({ t: 'resume', got: null }));
    await until(() => h2.got.length === 1);
    assert.deepEqual(JSON.parse(h2.got[0]), { t: 'resumed', got: {} });
    assert.equal((await s.call('GET', `/v1/games/${code}/relay-state`)).body.host, 'connected');
    const m2 = await open(`${ws}/v1/games/${code}/relay?role=manager&ticket=${(await s.call('POST', `/v1/games/${code}/join`, { version: '0.8.1', name: 'Sam' })).body.ticket}`);
    assert.equal(m2.status, 101);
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

test('the relay app\'s stage: every file online.mjs imports, and a Dockerfile that needs no network', async () => {
  const { FILES } = await import('../deploy/online/stage.mjs');
  const seen = new Set(), todo = ['online.mjs'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    for (const [, dep] of readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').matchAll(/^import [^'"]*['"]\.\/([^'"]+)['"]/gm)) todo.push(dep);
  }
  assert.deepEqual([...seen].sort(), [...FILES].sort());
  const docker = readFileSync(new URL('../deploy/online/Dockerfile', import.meta.url), 'utf8');
  assert.ok(!/^RUN /m.test(docker), 'the image build runs nothing (no npm install behind a proxy)');
  for (const f of FILES) assert.ok(docker.includes(` ${f}`), `the Dockerfile copies ${f}`);
});

test('/api/online/host-pass with the site\'s async userOf (cloud.mjs liveUserOf): signed out 401, a Club Legend 200', async () => {
  const levels = { g1: 'legend' };
  const mod = createOnlinePass({ secret: SECRET, userOf: async (req) => req.user ?? null, levelOf: async (u) => levels[u.sub] ?? 'free' });
  const ask = async (user) => { const res = fakeRes(); await mod.handle({ method: 'POST', resume() {}, user }, res, new URL('http://x/api/online/host-pass')); return res; };
  assert.equal((await ask(null)).status, 401);
  const ok = await ask({ sub: 'g1' });
  assert.equal(ok.status, 200);
  assert.ok(verifyPass(SECRET, ok.body.pass));
  assert.equal((await ask({ sub: 'g2' })).status, 403);
});
