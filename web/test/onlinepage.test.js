// Online play in the browser, slice 2: the page's half of the engine's network (online.js) against the lobby and relay
// app (online.mjs), with Node's own fetch and WebSocket, as a browser has them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnline as createRelay } from '../online.mjs';
import { signPass, signPcPass } from '../onlinepass.mjs';
import { createOnline, fetchHostPass, STATE, LH, RJ, NT, RETRY_MS } from '../online.js';

const SECRET = 'a-test-secret-of-some-length';
// f may take its answer once (lobbyGameTake, joinState): it is called until it gives one, never again after.
const until = async (f, ms = 3000) => { const end = Date.now() + ms; let v; while (!(v = f()) && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); assert.ok(v); };
const game = (o = {}) => JSON.stringify({ gameId: 'save-web-0001', name: 'Sunday League', hostName: 'PC-1234abcd', version: 'r100',
  database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0, ...o });

async function setup() {
  const relay = createRelay({ secret: SECRET, origins: [], trustProxy: false, log: () => {} });
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.server.address().port}`;
  const pages = [];
  const page = (o = {}) => {
    const p = createOnline({ base, version: 'r100', hostPass: async () => signPass(SECRET, o.account ?? 'g1'), ...o });
    p.configure({ enabled: true });
    pages.push(p);
    return p;
  };
  return { relay, base, page, stop: () => { for (const p of pages) p.stop(); relay.close(); } };
}
const bytes = (...b) => new Uint8Array(b);
const readAll = (p, link) => { const b = p.linkRecv(link, 1 << 20, false); return b ? [...b] : b; };

async function hostAndJoiner(s, hostOpts = {}) {
  const h = s.page(hostOpts);
  h.lobbyHost(game());
  await until(() => h.lobbyState().state === STATE.OPEN);
  const { code, token } = h.lobbyState();
  h.relayHost(code, token);
  const j = s.page();
  await new Promise((r) => setTimeout(r, 100));          // the host's relay connection and its resume line
  const id = j.joinStart(code, 'r100', 'Sam', '');
  let js;
  await until(() => (js = j.joinState(id)).state >= 0);
  assert.equal(js.state, RJ.OK);
  let t;
  await until(() => (t = h.relayTake()));
  return { h, j, code, hostLink: t.link, joinLink: js.link };
}

test('a host registers with its pass, and is refused without one', async () => {
  const s = await setup();
  try {
    const none = s.page({ hostPass: async () => null });
    none.lobbyHost(game());
    await until(() => none.lobbyState().state === STATE.REFUSED);
    assert.equal(none.lobbyState().refusal, 'no_pass');
    const h = s.page();
    assert.equal(h.enabled(), true);
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    assert.match(h.lobbyState().code, /^[2-9A-Z]{8}$/);
    h.lobbyClose();
    assert.equal(h.lobbyState().state, STATE.CLOSED);
  } finally { s.stop(); }
});

// The owner's report of 15 December 2026: he hosted, and the page showed no link and no reason. A host pass that did not
// come (the site restarting in a deploy, no answer) is "not available now" and is asked again; a refusal says its reason.
test('owner: a host pass that does not come is asked again; a refusal keeps its reason', async () => {
  const s = await setup();
  try {
    let t = 1000, answer = { error: 'unavailable' };
    const h = s.page({ now: () => t, hostPass: async () => (typeof answer === 'function' ? answer() : answer) });
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.UNAVAILABLE);
    answer = () => { throw new Error('no answer'); };
    t += RETRY_MS;
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.UNAVAILABLE);
    answer = { error: 'sign_in' };
    t += RETRY_MS;
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.REFUSED);
    assert.equal(h.lobbyState().refusal, 'sign_in');
    // The player signs in: the page asks again at once (onlineui.js, on the account's change).
    answer = signPass(SECRET, 'g1');
    h.hostRetry();
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    h.lobbyClose();
  } finally { s.stop(); }
});

test('owner: the site\'s answers to the host pass', async () => {
  const reply = (status, json) => async () => new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(await fetchHostPass(reply(200, { pass: 'p.q', expireSeconds: 3600 })), { pass: 'p.q', listPass: null });
  assert.deepEqual(await fetchHostPass(reply(401, { error: 'sign in to host a network game' })), { error: 'sign_in' });
  assert.deepEqual(await fetchHostPass(reply(403, { error: 'x', need: 'legend' })), { error: 'need_legend' });
  assert.deepEqual(await fetchHostPass(reply(403, { error: 'x', need: 'squad' })), { error: 'need_member' });
  assert.deepEqual(await fetchHostPass(reply(502, { error: 'restarting' })), { error: 'unavailable' });
  assert.deepEqual(await fetchHostPass(reply(200, {})), { error: 'unavailable' });
  assert.deepEqual(await fetchHostPass(async () => new Response('<html>', { status: 503 })), { error: 'unavailable' });
  assert.deepEqual(await fetchHostPass(async () => { throw new TypeError('Failed to fetch'); }), { error: 'unavailable' });
});

// The owner's report of 15 December 2026 (iPhone, Safari): "the relay does not answer" while joining. The relay refused
// the socket because the host was not connected; the page asks the relay why, and the game says the real reason.
test('owner: a refused relay socket gives its real reason, and the log names each step', async () => {
  const s = await setup();
  try {
    const lines = [];
    const h = s.page();
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const { code } = h.lobbyState();                    // the host never opens its relay connection
    const j = s.page({ log: (t) => lines.push(t) });
    const id = j.joinStart(code, 'r100', 'Sam', '');
    let js;
    await until(() => (js = j.joinState(id)).state >= 0);
    assert.equal(js.state, RJ.HOST_AWAY);
    assert.ok(lines.some((l) => /online: join .*: the relay refused the socket/.test(l)), lines.join(' | '));
    assert.ok(lines.some((l) => /online: join .*: relay-state host not_connected/.test(l)), lines.join(' | '));
    // An unknown game: gone.
    const id2 = j.joinStart('ZZZZZZZZ', 'r100', 'Sam', '');
    await until(() => (js = j.joinState(id2)).state >= 0);
    assert.equal(js.state, RJ.GONE);
  } finally { s.stop(); }
});

// The owner's test of 15 December 2026: host and friend on one iPhone, in two apps. Switching to the friend's app
// pauses the host's page and its relay connection drops: the host is away when the friend joins.
test('owner: a friend who arrives while the host is away is told so, and the page hears it', async () => {
  const s = await setup();
  try {
    const { h, code } = await hostAndJoiner(s);
    h._breakHost(true, 4999);                           // iOS suspends the host's page: its socket drops, no normal close
    await new Promise((r) => setTimeout(r, 200));
    // Review C161: the relay keeps the game, its host away (a friend is in it), and says so.
    const rs = await (await fetch(`${s.base}/v1/games/${code}/relay-state`)).json();
    assert.deepEqual(rs, { host: 'away', seats: 15 });
    const refused = [];
    const f = s.page();
    f.configure({ onJoinRefused: (st) => refused.push(st) });
    const id = f.joinStart(code, 'r100', 'Kim', '');
    let js;
    await until(() => (js = f.joinState(id)).state >= 0);
    assert.equal(js.state, RJ.HOST_AWAY);
    await until(() => refused.length === 1);
    assert.deepEqual(refused, [RJ.HOST_AWAY]);
  } finally { s.stop(); }
});

test('owner: a host whose relay connection keeps failing knows it (friends cannot reach the game)', async () => {
  const s = await setup();
  try {
    const lines = [];
    const h = s.page({ log: (t) => lines.push(t) });
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    h.relayHost(h.lobbyState().code, 'not-the-token');  // every socket is refused
    await until(() => h.hostInfo().relayDown, 8000);
    assert.ok(lines.some((l) => /online: host relay: closed before open/.test(l)), lines.join(' | '));
    h.relayHostStop(false);
    const g = s.page();
    g.lobbyHost(game({ gameId: 'save-web-0002' }));
    await until(() => g.lobbyState().state === STATE.OPEN);
    g.relayHost(g.lobbyState().code, g.lobbyState().token);
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(g.hostInfo().relayDown, false);
  } finally { s.stop(); }
});

test('a friend\'s list holds the invited game only; no invite, no row (C130)', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const j = s.page();
    j.lobbyGameFetch('');
    assert.deepEqual(j.lobbyGameTake(true), { result: LH.OK, body: '' });
    assert.equal(j.invite('nope'), false);
    assert.equal(j.invite(h.lobbyState().code.toLowerCase()), true);
    assert.equal(j.takeLink(), `cm0102://join/${h.lobbyState().code}/`);
    assert.equal(j.takeLink(), '');
    j.lobbyGameFetch('');
    let a;
    await until(() => (a = j.lobbyGameTake(true)));
    assert.equal(a.result, LH.OK);
    assert.equal(JSON.parse(a.body).game.code, h.lobbyState().code);
    j.lobbyGameFetch('ZZZZZZZZ');
    await until(() => (a = j.lobbyGameTake(false)));
    assert.equal(a.result, LH.API_ERROR);
  } finally { s.stop(); }
});

test('bytes both ways through the relay, in order', async () => {
  const s = await setup();
  try {
    const { h, j, hostLink, joinLink } = await hostAndJoiner(s);
    assert.equal(h.linkPlain(hostLink), 0);
    j.linkSend(joinLink, bytes(1, 2));
    j.linkSend(joinLink, bytes(3));
    await until(() => h.linkAvail(hostLink) === 3);
    assert.deepEqual([...h.linkRecv(hostLink, 2, true)], [1, 2]);       // peek leaves them
    assert.deepEqual(readAll(h, hostLink), [1, 2, 3]);
    assert.equal(h.linkRecv(hostLink, 10, false), null);                 // nothing yet
    h.linkSend(hostLink, bytes(9, 8, 7));
    await until(() => j.linkAvail(joinLink) === 3);
    assert.deepEqual(readAll(j, joinLink), [9, 8, 7]);
    h.linkClose(hostLink);                                               // the host's game closed the socket: a kick
    await until(() => j.linkAvail(joinLink) === -1);
    assert.equal(j.linkRecv(joinLink, 10, false), false);                // the link ended
  } finally { s.stop(); }
});

test('the host drops (a phone that switched apps) and comes back: nothing lost or doubled', async () => {
  const s = await setup();
  try {
    const { h, j, hostLink, joinLink } = await hostAndJoiner(s);
    h.linkSend(hostLink, bytes(1));
    await until(() => j.linkAvail(joinLink) === 1);
    readAll(j, joinLink);
    h._breakHost();                                                      // the phone froze the tab
    await until(() => j.hostAway(), 3000);
    j.linkSend(joinLink, bytes(5, 6));                                    // held by the relay while the host is away
    h.linkSend(hostLink, bytes(2, 3));                                    // held by the host's page
    await until(() => !j.hostAway(), 5000);                               // the page connected again and resumed
    await until(() => h.linkAvail(hostLink) === 2 && j.linkAvail(joinLink) === 2);
    assert.deepEqual(readAll(h, hostLink), [5, 6]);
    assert.deepEqual(readAll(j, joinLink), [2, 3]);
  } finally { s.stop(); }
});

test('a friend on the PC game: a plain link only when the host allows it', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.configure({ plainPc: true });
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const { code, token } = h.lobbyState();
    h.relayHost(code, token);
    await new Promise((r) => setTimeout(r, 100));
    // CM01/02.app Link's join: "client": "plain".
    const r = await fetch(`${s.base}/v1/games/${code}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client: 'plain', name: 'Sam' }) }).then((x) => x.json());
    const ws = new WebSocket(`${s.base.replace('http', 'ws')}/v1/games/${code}/relay?role=manager&ticket=${r.ticket}`);
    await new Promise((res) => { ws.onopen = res; });
    let t;
    await until(() => (t = h.relayTake()));
    assert.equal(h.linkPlain(t.link), 1);
    ws.close();
  } finally { s.stop(); }
});

test('a join refused by the lobby gives the engine its reason', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.lobbyHost(game({ password: 'derby' }));
    await until(() => h.lobbyState().state === STATE.OPEN);
    const j = s.page();
    const state = async (...a) => { const id = j.joinStart(...a); let x; await until(() => (x = j.joinState(id)).state >= 0, 8000); return x; };
    assert.equal((await state('ZZZZZZZZ', 'r100', 'Sam', '')).state, RJ.GONE);
    const v = await state(h.lobbyState().code, 'r99', 'Sam', 'derby');
    assert.deepEqual([v.state, v.hostVersion], [RJ.VERSION, 'r100']);
    assert.equal((await state(h.lobbyState().code, 'r100', 'Sam', 'no')).state, RJ.PASSWORD);
    assert.equal((await state(h.lobbyState().code, 'r100', 'Sam', 'derby')).state, RJ.HOST_AWAY);   // the host has no relay connection: the relay says so (relay-state)
  } finally { s.stop(); }
});

// ---- the owner's finding (each lobby call tied to the hosted game that made it) ----

// A fetch whose requests can be held (before they go) or whose replies can be held (after the lobby answered), and a
// timer whose long waits (the heartbeat) run when the test says. Counts the registrations.
function gated() {
  const holds = [];
  const counts = { register: 0 };
  const fetchFn = async (url, init = {}) => {
    const method = init.method ?? 'GET', path = new URL(url).pathname;
    if (method === 'POST' && path === '/v1/games') counts.register++;
    const h = holds.find((x) => !x.used && x.method === method && x.match(path));
    if (h) h.used = true;
    if (h?.when === 'request') await h.gate;
    const res = await fetch(url, init);
    if (h?.when === 'reply') await h.gate;
    return res;
  };
  const hold = (method, match, when = 'reply') => {
    let release;
    const gate = new Promise((r) => { release = r; });
    holds.push({ method, match, when, gate, used: false });
    return release;
  };
  const timers = [];
  const timer = (f, ms) => (ms >= 1000 ? (timers.push(f), timers.length) : setTimeout(f, ms));
  return { fetchFn, hold, counts, timer, fire: () => timers.splice(0).forEach((f) => f()) };
}
const games = (s) => JSON.parse(s.relay.dump()).map((g) => g.gameId).sort();

test('owner: a registration that lands after its game closed is ignored, and its entry deleted', async () => {
  const s = await setup();
  try {
    const g = gated();
    const h = s.page({ fetch: g.fetchFn, setTimeout: g.timer, clearTimeout: () => {} });
    const releaseA = g.hold('POST', (p) => p === '/v1/games');                 // game A's reply waits
    h.lobbyHost(game({ gameId: 'save-game-aaaa' }));
    await until(() => games(s).includes('save-game-aaaa'));                      // the lobby made A's entry
    h.lobbyClose();                                                               // the host left game A
    h.lobbyHost(game({ gameId: 'save-game-bbbb' }));                             // and hosts game B at once
    await until(() => h.lobbyState().state === STATE.OPEN);
    const codeB = h.lobbyState().code;
    releaseA();                                                                   // A's late reply lands
    await until(() => games(s).length === 1 && games(s)[0] === 'save-game-bbbb');  // A's entry is deleted
    assert.equal(h.lobbyState().code, codeB);                                     // B keeps its own code
    assert.equal(JSON.parse(s.relay.dump())[0].code, codeB);
    // The same with no next game: the late reply of a closed game deletes its entry.
    const releaseC = g.hold('POST', (p) => p === '/v1/games');
    const h2 = s.page({ fetch: g.fetchFn, account: 'g2' });
    h2.lobbyHost(game({ gameId: 'save-game-cccc' }));
    await until(() => games(s).includes('save-game-cccc'));
    h2.lobbyClose();
    releaseC();
    await until(() => !games(s).includes('save-game-cccc'));
    assert.equal(h2.lobbyState().code, '');
  } finally { s.stop(); }
});

test('owner: a heartbeat of a closed game starts nothing for the next game', async () => {
  const s = await setup();
  try {
    const g = gated();
    const h = s.page({ fetch: g.fetchFn, setTimeout: g.timer, clearTimeout: () => {} });
    h.lobbyHost(game({ gameId: 'save-game-aaaa' }));
    await until(() => h.lobbyState().state === STATE.OPEN);
    const releaseBeat = g.hold('POST', (p) => p.endsWith('/heartbeat'), 'request');   // A's heartbeat goes late
    g.fire();                                                                    // the heartbeat timer of game A
    h.lobbyClose();
    h.lobbyHost(game({ gameId: 'save-game-bbbb' }));
    await until(() => h.lobbyState().state === STATE.OPEN);
    const codeB = h.lobbyState().code;
    releaseBeat();                                                               // the lobby: unknown_game (A is gone)
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(g.counts.register, 2);                                          // no registration again for it
    assert.equal(h.lobbyState().code, codeB);
    assert.deepEqual(games(s), ['save-game-bbbb']);
  } finally { s.stop(); }
});

test('owner: the host\'s relay connection that opens after its stop is closed', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const { code, token } = h.lobbyState();
    h.relayHost(code, token);
    h.relayHostStop(false);                                                      // before its socket opened
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(JSON.parse(s.relay.dump())[0]?.host ?? false, false);           // the relay has no host for it
  } finally { s.stop(); }
});

test('owner: an older reply for the invited game never takes the place of a newer one', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const g = gated();
    const j = s.page({ fetch: g.fetchFn });
    const release = g.hold('GET', (p) => p === '/v1/games/ZZZZZZZZ');
    j.lobbyGameFetch('ZZZZZZZZ');                                                // an old fetch, still on its way
    j.lobbyGameFetch(h.lobbyState().code);                                       // the newer one
    let a;
    await until(() => (a = j.lobbyGameTake(false)));
    assert.equal(a.result, LH.OK);
    release();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(j.lobbyGameTake(false), null);                                  // the old answer is dropped
  } finally { s.stop(); }
});

// The owner's report of 16 December 2026: the Options box's Network tab (win/options_screen.c) showed the PC lobby's
// link (https://online.cm0102bosman.co.uk/join/<code>) and its Test always said that the lobby does not answer. In the
// browser the tab takes both from the page: the site's ?join= link and a check of the browser's own lobby.
test('owner: the Network tab\'s invite link is the site\'s ?join= link of the game\'s code', () => {
  const p = createOnline({ base: 'https://online.example', site: 'https://cm0102.app/' });
  assert.equal(p.inviteLink('PPVNPTDS'), 'https://cm0102.app/?join=PPVNPTDS');
  assert.equal(p.inviteLink('not-a-code'), '');
  assert.equal(createOnline({ base: 'https://online.example', site: '' }).inviteLink('PPVNPTDS'), '');
});

test('owner: the Network tab\'s Test checks the browser\'s own lobby', async () => {
  const s = await setup();
  try {
    const p = s.page();
    assert.equal(p.testState().state, NT.NONE);
    p.testStart();
    assert.equal(p.testState().state, NT.RUNNING);
    await until(() => p.testState().state !== NT.RUNNING);
    assert.equal(p.testState().state, NT.WORKS);
    assert.ok(p.testState().ms >= 0);
  } finally { s.stop(); }
  const down = createOnline({ base: 'http://127.0.0.1:9', fetch: async () => { throw new Error('refused'); } });
  down.testStart();
  await until(() => down.testState().state !== NT.RUNNING);
  assert.equal(down.testState().state, NT.LOBBY_DOWN);
  const full = createOnline({ base: 'https://online.example', fetch: async () => new Response('error code: 1027', { status: 429 }) });
  full.testStart();
  await until(() => full.testState().state !== NT.RUNNING);
  assert.equal(full.testState().state, NT.FULL_TODAY);
  const none = createOnline({ base: '' });
  none.testStart();
  assert.equal(none.testState().state, NT.NO_ADDRESS);
});

// The owner, 16 December 2026: a stalled /v1/health left the Test on "Testing" and blocked another try. The Test ends
// after its timeout with a result that lets it run again, and a late answer of the old try changes nothing. Its
// success line is "Lobby reachable" (the page's language): it checks the lobby, not the connection used to play.
test('owner: the Network tab\'s Test ends after its timeout, and can run again', async () => {
  const signals = [];
  let answer = null;
  const fetch = (url, o) => { signals.push(o.signal); return new Promise((resolve) => { answer = resolve; }); };   // never aborts
  const p = createOnline({ base: 'https://online.example', fetch, testMs: 40 });
  p.testStart();
  assert.equal(p.testState().state, NT.RUNNING);
  await until(() => p.testState().state !== NT.RUNNING, 1000);
  assert.equal(p.testState().state, NT.LOBBY_DOWN);
  assert.equal(signals[0]?.aborted, true);
  p.testStart();                                                                  // a second try starts
  assert.equal(p.testState().state, NT.RUNNING);
  answer(new Response('{"ok":true}', { headers: { 'x-bosman-api': '1' } }));     // the second try's answer
  await until(() => p.testState().state !== NT.RUNNING, 1000);
  assert.equal(p.testState().state, NT.WORKS);
});

test('owner: the Test\'s success line says "Lobby reachable", in the page\'s words', async () => {
  const ok = async () => new Response('{"ok":true}', { headers: { 'x-bosman-api': '1' } });
  let t = 1000;
  const p = createOnline({ base: 'https://online.example', fetch: async () => { t += 12; return ok(); }, now: () => t });
  p.testStart();
  await until(() => p.testState().state === NT.WORKS);
  assert.equal(p.testState().line, 'Lobby reachable (12 ms)');
  p.configure({ testLine: (ms) => `Lobby DE (${ms})` });
  assert.equal(p.testState().line, 'Lobby DE (12)');
  const down = createOnline({ base: 'https://online.example', fetch: async () => { throw new Error('x'); } });
  down.testStart();
  await until(() => down.testState().state !== NT.RUNNING);
  assert.equal(down.testState().line, '');                                       // the engine's own line for the rest
});

// online-reload-pause (docs/specs/2026-12-16-online-reload-pause.md): a host's page that reloads is a pause.
test('reload pause: the host page that reloads sends no DELETE, closes with 4005, and the friend is told', async () => {
  const s = await setup();
  try {
    const { h, j, code } = await hostAndJoiner(s);
    h.stop({ reload: true });
    await until(() => j.hostAway() && j.hostReloading(), 3000);
    const rs = await (await fetch(`${s.base}/v1/games/${code}/relay-state`)).json();
    assert.equal(rs.host, 'away');
    assert.equal((await fetch(`${s.base}/v1/games/${code}`)).status, 200);   // the lobby entry stays
  } finally { s.stop(); }
});

test('reload pause: without it, a stop ends the game at once (C145)', async () => {
  const s = await setup();
  try {
    const { h, j, code, joinLink } = await hostAndJoiner(s);
    h.stop();
    await until(() => j.linkAvail(joinLink) === -1, 3000);
    assert.equal(j.hostReloading(), false);
    assert.equal((await fetch(`${s.base}/v1/games/${code}`)).status, 404);
  } finally { s.stop(); }
});

test('reload pause: the reloaded host takes its code back, and the friend\'s page is asked to join again', async () => {
  const s = await setup();
  try {
    const storage = new Map();
    const store = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
    const { h, j, code } = await hostAndJoiner(s, { storage: store });
    assert.equal(j.takeRejoin(), null);
    h.stop({ reload: true });
    await until(() => j.hostReloading(), 3000);
    // The new page: the same browser (its codes), a new engine (a new gameId).
    const h2 = s.page({ storage: store });
    h2.lobbyHost(game({ gameId: 'save-web-0001-again' }));
    await until(() => h2.lobbyState().state === STATE.OPEN);
    assert.equal(h2.lobbyState().code, code);
    assert.equal(j.takeRejoin(), null);                 // not yet: the host's relay connection is not back
    h2.relayHost(code, h2.lobbyState().token);
    let r;
    await until(() => (r = j.takeRejoin()), 8000);
    assert.deepEqual(r, { code, open: false });
    assert.equal(j.takeRejoin(), null);                 // once
  } finally { s.stop(); }
});

test('reload pause: the online save is asked and taken once, and its answer reaches the page', async () => {
  const s = await setup();
  try {
    const saved = [];
    const h = s.page();
    h.configure({ onOnlineSaved: (ok, files) => saved.push([ok, files]) });
    assert.equal(h.takeOnlineSaveAsk(), false);
    h.askOnlineSave();
    assert.equal(h.takeOnlineSaveAsk(), true);
    assert.equal(h.takeOnlineSaveAsk(), false);
    h.onlineSaved(true, { online: 'Sunday (online)', career: 'Sunday' });
    assert.deepEqual(saved, [[true, { online: 'Sunday (online)', career: 'Sunday' }]]);
  } finally { s.stop(); }
});

// A join refused for another version (net_lobby.c NE_VERSION in the browser): the game's box shows the page's words, in
// the page's language (loader.js configures versionLine with t()), not the PC's "Install Bosman Edition <hash>".
test('the refusal of another version: in browser words, from the page', () => {
  const p = createOnline({ base: '', version: '0.8.1+abc' });
  const line = p.versionLine();
  assert.match(line, /different version/);
  assert.match(line, /[Rr]eload the page/);
  assert.match(line, /host/);
  assert.doesNotMatch(line, /Install|Bosman Edition [0-9a-f]/);
  p.configure({ versionLine: () => 'DE:reload:ED' });
  assert.equal(p.versionLine(), 'DE:reload:ED');
  p.stop();
});

test('the version a page sends: the version of online play, else the site\'s release (a server of before it)', async () => {
  const { onlineVersion } = await import('../online.js');
  assert.equal(onlineVersion({ play: '0.8.1+abc', release: '9e57fe46df78' }), '0.8.1+abc');
  assert.equal(onlineVersion({ release: '9e57fe46df78' }), '9e57fe46df78');
  assert.equal(onlineVersion({}), '');
  assert.equal(onlineVersion(null), '');
});

test('joining from the PC game by address: the host\'s flag reaches the relay; the friend\'s page arms, then drops its invite', async () => {
  const relay = createRelay({ secret: SECRET, origins: [], trustProxy: false, log: () => {}, pc: { address: '203.0.113.7', arm: 'https://pc.example' } });
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.server.address().port}`;
  // The site's answer for a host that may offer it: the host pass and the PC pass (C193).
  const h = createOnline({ base, version: 'r100', hostPass: async () => ({ pass: signPass(SECRET, 'g1'), pcPass: signPcPass(SECRET, 'g1') }) });
  const j = createOnline({ base, version: 'r100' });
  try {
    h.configure({ enabled: true, plainPc: true, pcAddress: true });
    j.configure({ enabled: true });
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    const { code, token } = h.lobbyState();
    h.relayHost(code, token);
    const info = await j.pcInfo();
    assert.deepEqual([info.address, info.arm], ['203.0.113.7', 'https://pc.example']);
    assert.equal((await j.pcGame(code)).pcAddress, true);
    await new Promise((r) => setTimeout(r, 100));          // the host's relay connection
    const armed = await j.armPc({ ...info, arm: base }, code, '');
    assert.deepEqual([armed.ok, armed.address], [true, '203.0.113.7']);
    assert.deepEqual(await j.armPc({ ...info, arm: base }, 'ZZZZZZZZ', ''), { ok: false, error: 'unknown_game' });
    assert.deepEqual(await j.armPc({ ...info, arm: 'http://127.0.0.1:1' }, code, ''), { ok: false, error: 'network' });
    const gone = [];
    j.configure({ onInviteGone: (c) => gone.push(c) });
    j.invite(code);
    j.dropInvite();
    assert.equal(j.takeLink(), '', 'the page does not join as a browser manager too');
    assert.deepEqual(gone, [code], 'its note in the tab goes too (invitenote.js): a reload does not bring it back');
  } finally { h.stop(); j.stop(); relay.close(); }
});

// An invite is used once (invitenote.js): the engine's take tells the page, which takes its note off; nothing else does.
test('takeLink tells the page when the engine takes the invite, once', () => {
  let taken = 0;
  const o = createOnline({ base: 'https://lobby.example', version: 'v', log: () => {} });
  o.configure({ enabled: true, onInviteTaken: () => { taken++; } });
  assert.equal(o.takeLink(), '');
  assert.equal(taken, 0, 'no invite: nothing taken');
  assert.ok(o.invite('6YGSZ9AB'));
  assert.equal(o.takeLink(), 'cm0102://join/6YGSZ9AB/');
  assert.equal(o.takeLink(), '');
  assert.equal(taken, 1);
  o.configure({ onInviteTaken: () => { throw new Error('the page'); } });
  o.invite('6YGSZ9AB');
  assert.equal(o.takeLink(), 'cm0102://join/6YGSZ9AB/', 'a throwing page does not lose the link');
});

// The way back after a reload (invitenote.js joinWatcher): the page asks which game this tab is in, live.
test('joinedCode: the code of the joined game while its link is live; none once it closes', async () => {
  const s = await setup();
  try {
    const { j, code, joinLink } = await hostAndJoiner(s);
    assert.equal(j.joinedCode(), code);
    j.linkClose(joinLink);                                // the player left the network game (a save, the menu)
    assert.equal(j.joinedCode(), '');
  } finally { s.stop(); }
});

test('the invited game is no longer in the list: the page is told, once per answer', async () => {
  const s = await setup();
  try {
    const gone = [];
    const j = s.page({});
    j.configure({ onInviteGone: (c) => gone.push(c) });
    j.invite('ZZZZZZZZ');
    j.lobbyGameFetch('');
    await until(() => j.lobbyGameTake(true));
    assert.deepEqual(gone, ['ZZZZZZZZ']);
    j.lobbyGameFetch('YYYYYYYY');                          // another code than the invite: not the invite's news
    await until(() => j.lobbyGameTake(false));
    assert.deepEqual(gone, ['ZZZZZZZZ']);
  } finally { s.stop(); }
});
