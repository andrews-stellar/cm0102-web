// Open games (features.js online-open-games, Club Legends first): a host lists its game in the lobby (online.mjs) for
// anyone to find and join; the listing lives only while the host's heartbeat keeps it, and goes when the game is full,
// ends, or the host stops hosting. The list pass (onlinepass.mjs) says the account may list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createOnline, LIST_SECONDS, WRITE_LIMIT } from '../online.mjs';
import { createOnlinePass, signPass, signListPass, verifyListPass, LIST_FEATURE } from '../onlinepass.mjs';

const SECRET = 'a-test-secret-of-some-length';
const SITE = 'https://cm0102.app';

async function start(opts = {}) {
  let t = opts.at ?? Date.parse('2026-12-16T18:00:00Z');
  const online = createOnline({ secret: SECRET, origins: [SITE], trustProxy: false, log: () => {}, now: () => t, ...opts });
  await new Promise((r) => online.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${online.server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, headers: res.headers, body: await res.json().catch(() => null) };
  };
  return { online, base, call, tick: (ms) => { t += ms; }, now: () => t, stop: () => online.close() };
}
const game = (o = {}) => ({ gameId: 'save-0001-abc', name: 'Sunday League', hostName: 'PC-1', version: '0.8.1', database: '3.9.68',
  season: 2001, day: '2001-07-14', humanClubs: ['Arsenal', 'Leeds'], freeSeats: 14, managersOnline: 2, ...o });
function open(url, headers) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.once('open', () => resolve({ ws, status: 101 }));
    ws.once('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
    ws.once('error', () => resolve({ status: 0 }));
  });
}
// A hosted game whose host is connected to the relay (a listed game shows only then).
async function hosted(s, sub = 'g1', o = {}) {
  const { code, hostToken } = (await s.call('POST', '/v1/games', game({ hostPass: signPass(SECRET, sub, s.now()), ...o }))).body;
  const host = await open(`${s.base.replace('http', 'ws')}/v1/games/${code}/relay?role=host&token=${hostToken}`, { Origin: SITE });
  assert.equal(host.status, 101);
  const auth = { Authorization: `Bearer ${hostToken}` };
  return { code, hostToken, auth, host: host.ws, list: (nick = 'Kenny', sub2 = sub, max = 4) => s.call('POST', `/v1/games/${code}/listing`, { nick, max, listPass: signListPass(SECRET, sub2, s.now()) }, auth) };
}
const openGames = async (s) => (await s.call('GET', '/v1/open-games', undefined, { Origin: SITE }));

test('a listed game is in Open games with its nickname, clubs, database, date, places and PC flag; nothing else', async () => {
  const s = await start();
  try {
    const a = await hosted(s, 'g1', { plainPc: true });
    await hosted(s, 'g2', { gameId: 'save-0002-x' });           // open, not listed: never in the list
    let r = await openGames(s);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.games, []);
    assert.equal(r.headers.get('access-control-allow-origin'), SITE);
    assert.equal((await a.list()).status, 200);
    r = await openGames(s);
    // players: the host and the players who came from Open games (C169: friends with the link or code do not count);
    // max: the host's limit for Open games.
    assert.deepEqual(r.body.games, [{ code: a.code, nick: 'Kenny', clubs: ['Arsenal', 'Leeds'], database: '3.9.68', season: 2001,
      day: '2001-07-14', players: 1, max: 4, plainPc: true, password: false, version: '0.8.1' }]);
    // The game's own list (the game list's GET /v1/games) stays empty: games are private unless listed here.
    assert.deepEqual((await s.call('GET', '/v1/games')).body.games, []);
  } finally { s.stop(); }
});

test('listing: the host token and a list pass of the same account; a nickname, never an address', async () => {
  const s = await start();
  try {
    const a = await hosted(s);
    assert.equal((await s.call('POST', `/v1/games/${a.code}/listing`, { nick: 'Kenny', listPass: signListPass(SECRET, 'g1', s.now()) }, { Authorization: 'Bearer nope' })).body.error, 'not_host');
    assert.equal((await s.call('POST', `/v1/games/${a.code}/listing`, { nick: 'Kenny' }, a.auth)).body.error, 'no_list_pass');
    assert.equal((await a.list('Kenny', 'someone-else')).body.error, 'no_list_pass');
    // A host pass is not a list pass (another key).
    assert.equal((await s.call('POST', `/v1/games/${a.code}/listing`, { nick: 'Kenny', listPass: signPass(SECRET, 'g1', s.now()) }, a.auth)).body.error, 'no_list_pass');
    assert.equal((await a.list('kenny@example.com')).body.error, 'name_not_allowed');
    assert.equal((await a.list('f u c k')).body.error, 'name_not_allowed');
    assert.equal((await a.list('x'.repeat(25))).body.error, 'bad_request');
    assert.equal((await a.list('Kenny', 'g1', 1)).body.error, 'bad_request');
    assert.equal((await a.list('Kenny', 'g1', 17)).body.error, 'bad_request');
    assert.deepEqual((await openGames(s)).body.games, []);
    assert.equal((await s.call('POST', '/v1/games/ZZZZZZZZ/listing', { nick: 'Kenny' }, a.auth)).body.error, 'unknown_game');
  } finally { s.stop(); }
});

test('the listing lives while the heartbeat keeps it, and goes when unlisted, full, away or closed', async () => {
  const s = await start();
  try {
    const a = await hosted(s);
    await a.list();
    const beat = (body = {}) => s.call('POST', `/v1/games/${a.code}/heartbeat`, { listed: true, ...body }, a.auth);
    s.tick((LIST_SECONDS - 10) * 1000);
    await beat();
    s.tick((LIST_SECONDS - 10) * 1000);
    assert.equal((await openGames(s)).body.games.length, 1, 'a heartbeat keeps it');
    s.tick(11_000);
    assert.equal((await openGames(s)).body.games.length, 0, 'no heartbeat for LIST_SECONDS: it goes');
    await beat();
    assert.equal((await openGames(s)).body.games.length, 1, 'the heartbeats come again: shown again');
    await beat({ freeSeats: 0 });
    assert.equal((await openGames(s)).body.games.length, 0, 'full: not shown');
    await beat({ freeSeats: 13 });
    assert.equal((await openGames(s)).body.games.length, 1, 'places free again: shown');
    assert.deepEqual((await s.call('DELETE', `/v1/games/${a.code}/listing`, undefined, { Authorization: 'Bearer nope' })).body.error, 'not_host');
    assert.equal((await s.call('DELETE', `/v1/games/${a.code}/listing`, undefined, a.auth)).status, 200);
    assert.equal((await openGames(s)).body.games.length, 0, 'unlisted');
    await a.list();
    a.host.close(1001);                                  // the host's relay connection drops: no one can join now
    await new Promise((r) => a.host.once('close', r));
    await new Promise((r) => setTimeout(r, 30));
    assert.equal((await openGames(s)).body.games.length, 0, 'host not connected: not shown');
    const b = await hosted(s, 'g2', { gameId: 'save-0002-x' });
    await b.list('Sam');
    assert.equal((await openGames(s)).body.games.length, 1);
    await s.call('DELETE', `/v1/games/${b.code}`, undefined, b.auth);
    assert.equal((await openGames(s)).body.games.length, 0, 'the game closed');
  } finally { s.stop(); }
});

test('listing is a write: an address that lists too often is refused for a minute', async () => {
  const s = await start();
  try {
    const a = await hosted(s);
    let took = 0;
    for (let i = 0; i < WRITE_LIMIT + 5; i++) if ((await a.list()).status === 200) took++;
    assert.equal(took, WRITE_LIMIT - 1);                // the register above was a write too
    assert.equal((await a.list()).status, 503);
    s.tick(61_000);
    assert.equal((await a.list()).status, 200);
  } finally { s.stop(); }
});

test('the list pass: its own key, for one account, out of date', () => {
  const now = Date.parse('2026-12-16T18:00:00Z');
  const lp = signListPass(SECRET, 'g1', now);
  assert.match(lp, /^l1\./);
  assert.ok(verifyListPass(SECRET, lp, now));
  assert.equal(verifyListPass(SECRET, signPass(SECRET, 'g1', now), now), null);
  assert.equal(verifyListPass('other', lp, now), null);
  assert.equal(verifyListPass(SECRET, lp, now + 7 * 3600e3), null);
});

function fakeRes() {
  return { status: 0, body: null, writeHead(st) { this.status = st; }, end(b) { this.body = b ? JSON.parse(b) : null; } };
}
test('/api/online/host-pass gives a list pass: a Club Legend while Open games is early, then every host', async () => {
  let now = Date.parse('2026-12-16T18:00:00Z');
  let level = 'legend', days = { 'online-play': '2026-12-01' };
  const mod = createOnlinePass({ secret: SECRET, userOf: () => ({ sub: 'g1' }), levelOf: async () => level, early: { dates: async () => days }, now: () => now });
  const ask = async () => { const res = fakeRes(); await mod.handle({ method: 'POST', resume() {} }, res, new URL('http://x/api/online/host-pass')); return res; };
  assert.equal(LIST_FEATURE, 'online-open-games');
  // No day yet (before its line is in features.js reaches the server): Club Legends only.
  assert.ok(verifyListPass(SECRET, (await ask()).body.listPass, now));
  level = 'squad';
  let r = await ask();
  assert.equal(r.status, 200);
  assert.equal(r.body.listPass, undefined);
  days = { ...days, 'online-open-games': '2026-12-30' };
  assert.equal((await ask()).body.listPass, undefined);
  level = 'legend';
  assert.ok((await ask()).body.listPass);
  level = 'squad';
  now = Date.parse('2026-12-30T00:00:01Z');
  r = await ask();
  assert.ok(verifyListPass(SECRET, r.body.listPass, now), 'open: a member who hosts may list');
});

test('a listing without a nickname shows the clubs only; without a limit, the limit is 2 (one against one)', async () => {
  const s = await start();
  try {
    const a = await hosted(s, 'g1', { humanClubs: ['Arsenal'], freeSeats: 15 });
    assert.equal((await s.call('POST', `/v1/games/${a.code}/listing`, { listPass: signListPass(SECRET, 'g1', s.now()) }, a.auth)).status, 200);
    const [g] = (await openGames(s)).body.games;
    assert.deepEqual([g.nick, g.players, g.max], [null, 1, 2]);
  } finally { s.stop(); }
});

test('C169: the limit counts only players from Open games; friends with the link or code always join, up to 16', async () => {
  const s = await start();
  const ws = s.base.replace('http', 'ws');
  try {
    const a = await hosted(s, 'g1', { humanClubs: ['Arsenal'], freeSeats: 15 });
    a.host.send(JSON.stringify({ t: 'resume', got: null }));
    await s.call('POST', `/v1/games/${a.code}/listing`, { nick: 'Kenny', max: 2, listPass: signListPass(SECRET, 'g1', s.now()) }, a.auth);
    assert.equal((await openGames(s)).body.games.length, 1);
    const ticket = async (via) => (await s.call('POST', `/v1/games/${a.code}/join`, { version: '0.8.1', name: 'Sam', ...(via ? { via } : {}) }));
    const connect = async (t) => { const m = await open(`${ws}/v1/games/${a.code}/relay?role=manager&ticket=${t}`); await new Promise((r) => setTimeout(r, 30)); return m; };
    // A friend by link first: the game stays listed, with its one place for Open games.
    const friend = await connect((await ticket()).body.ticket);
    assert.equal(friend.status, 101);
    assert.deepEqual((await openGames(s)).body.games.map((g) => g.players), [1], 'a friend by link does not count');
    const o1 = (await ticket('open')).body.ticket;
    const o2 = (await ticket('open')).body.ticket;            // two tickets from Open games before anyone connects
    const stranger = await connect(o1);
    assert.equal(stranger.status, 101);
    assert.deepEqual((await openGames(s)).body.games, [], 'the Open games place taken: gone from the list at once');
    const late = await ticket('open');
    assert.deepEqual([late.status, late.body.error], [409, 'game_full'], 'Open games joins stop at the limit');
    assert.equal((await connect(o2)).status, 409, 'an Open games ticket from before: refused at the relay too');
    const friend2 = await ticket();
    assert.equal(friend2.status, 200, 'a friend by link or code still joins');
    assert.equal((await connect(friend2.body.ticket)).status, 101);
    assert.equal((await s.call('GET', `/v1/games/${a.code}/relay-state`)).body.seats, 13, 'the original\'s 16 places for friends');
    assert.equal((await s.call('POST', `/v1/games/${a.code}/join`, { version: '0.8.1', name: 'Sam', via: 'elsewhere' })).body.error, 'bad_request');
    stranger.ws.close();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await openGames(s)).body.games.length, 1, 'the stranger left: the Open games place is free again');
    friend.ws.close();
  } finally { s.stop(); }
});

test('C169: a career\'s kept places are its friends\': they do not count against the Open games limit', async () => {
  const s = await start();
  try {
    const a = await hosted(s, 'g1', { humanClubs: ['Arsenal', 'Leeds', 'Hull'], freeSeats: 13 });
    await a.list('Kenny', 'g1', 2);
    assert.deepEqual((await openGames(s)).body.games.map((g) => [g.players, g.max]), [[1, 2]]);
  } finally { s.stop(); }
});

test('one code for a career: a new hosting registers with its stored code and token; not while that game is hosted elsewhere', async () => {
  const s = await start();
  try {
    const pass = signPass(SECRET, 'g1', s.now());
    const first = (await s.call('POST', '/v1/games', game({ hostPass: pass }))).body;
    const host = await open(`${s.base.replace('http', 'ws')}/v1/games/${first.code}/relay?role=host&token=${first.hostToken}`, { Origin: SITE });
    // Another hosting of the same code (a new gameId) while the first one's host is connected: refused.
    const busy = await s.call('POST', '/v1/games', game({ gameId: 'save-0002-new', hostPass: pass, code: first.code, hostToken: first.hostToken }));
    assert.deepEqual([busy.status, busy.body.error], [409, 'code_in_use']);
    host.ws.close(1000);                                   // the first hosting ends (a normal close removes the game)
    await new Promise((r) => setTimeout(r, 30));
    const again = await s.call('POST', '/v1/games', game({ gameId: 'save-0003-new', hostPass: pass, code: first.code, hostToken: first.hostToken }));
    assert.deepEqual([again.status, again.body.code], [200, first.code]);
  } finally { s.stop(); }
});

test('the heartbeat says whether the game stays listed: listed: false unlists it, and a heartbeat without it does not keep it', async () => {
  const s = await start();
  try {
    const a = await hosted(s);
    const beat = (body) => s.call('POST', `/v1/games/${a.code}/heartbeat`, body, a.auth);
    await a.list();
    s.tick((LIST_SECONDS - 10) * 1000);
    await beat({ listed: true });
    s.tick((LIST_SECONDS - 10) * 1000);
    assert.equal((await openGames(s)).body.games.length, 1, 'listed: true keeps it');
    await beat({});
    s.tick(11_000);
    assert.equal((await openGames(s)).body.games.length, 0, 'a heartbeat that does not say listed does not keep it');
    await a.list();
    assert.equal((await openGames(s)).body.games.length, 1);
    await beat({ listed: false });
    assert.equal((await openGames(s)).body.games.length, 0, 'listed: false: gone at once (a DELETE that failed is made good)');
    await beat({ listed: true });
    assert.equal((await openGames(s)).body.games.length, 0, 'listed: true does not list a game again: only a listing does');
  } finally { s.stop(); }
});
