// Online play in the browser, slice 2: the page's half of the engine's network (online.js) against the lobby and relay
// app (online.mjs), with Node's own fetch and WebSocket, as a browser has them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnline as createRelay } from '../online.mjs';
import { signPass } from '../onlinepass.mjs';
import { createOnline, STATE, LH, RJ } from '../online.js';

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
    assert.equal((await state(h.lobbyState().code, 'r100', 'Sam', 'derby')).state, RJ.RELAY_DOWN);   // the host has no relay connection
  } finally { s.stop(); }
});
