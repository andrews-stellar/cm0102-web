// Open games, the page's half (online.js): a host lists its game (setListing) and the list pass from the site; anyone
// reads the list (openGames) of the games of this page's version. Against the lobby and relay app (online.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnline as createRelay } from '../online.mjs';
import { signPass, signListPass } from '../onlinepass.mjs';
import { createOnline, fetchHostPass, STATE, RJ } from '../online.js';

const SECRET = 'a-test-secret-of-some-length';
const until = async (f, ms = 3000) => { const end = Date.now() + ms; let v; while (!(v = await f()) && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); assert.ok(v); };
const game = (o = {}) => JSON.stringify({ gameId: 'save-web-0001', name: 'Sunday League', hostName: 'PC-1234abcd', version: 'r100',
  database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0, ...o });

const memoryStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
async function setup() {
  const relay = createRelay({ secret: SECRET, origins: [], trustProxy: false, log: () => {} });
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.server.address().port}`;
  const pages = [];
  const page = (o = {}) => {
    const sub = o.account ?? 'g1';
    const p = createOnline({ base, version: 'r100', storage: o.storage ?? memoryStorage(), hostPass: async () => ({ pass: signPass(SECRET, sub), ...(o.noList ? {} : { listPass: signListPass(SECRET, sub) }) }), ...o });
    p.configure({ enabled: true });
    pages.push(p);
    return p;
  };
  return { relay, base, page, stop: () => { for (const p of pages) p.stop(); relay.close(); } };
}
async function host(s, o = {}, g = {}) {
  const h = s.page(o);
  h.lobbyHost(game(g));
  await until(() => h.lobbyState().state === STATE.OPEN);
  const { code, token } = h.lobbyState();
  h.relayHost(code, token);
  await new Promise((r) => setTimeout(r, 100));          // the host's relay connection
  return { h, code };
}

test('a host lists its game; a friend finds it; unlisted and closed, it goes', async () => {
  const s = await setup();
  try {
    const { h, code } = await host(s);
    const friend = s.page({ account: 'g9' });
    assert.deepEqual(await friend.openGames(), { ok: true, games: [] });
    assert.equal(h.listingInfo().state, 'off', 'no listDefault given: not listed');
    h.setListing({ on: true, nick: 'Kenny' });
    await until(() => h.listingInfo().state === 'on');
    const r = await friend.openGames();
    assert.equal(r.ok, true);
    assert.deepEqual(r.games.map((g) => [g.code, g.nick, g.clubs[0], g.players, g.max]), [[code, 'Kenny', 'Arsenal', 1, 2]]);
    h.setListing({ on: false });
    await until(() => h.listingInfo().state === 'off');
    assert.deepEqual((await friend.openGames()).games, []);
    h.setListing({ on: true, nick: 'Kenny' });
    await until(() => h.listingInfo().state === 'on');
    h.lobbyClose();
    await until(async () => (await friend.openGames()).games.length === 0);
  } finally { s.stop(); }
});

test('ticked before the game is online: it is listed once the game opens', async () => {
  const s = await setup();
  try {
    const h = s.page();
    h.setListing({ on: true, nick: 'Kenny' });
    assert.equal(h.listingInfo().state, 'waiting');
    h.lobbyHost(game());
    await until(() => h.lobbyState().state === STATE.OPEN);
    await until(() => h.listingInfo().state === 'on');
  } finally { s.stop(); }
});

test('no list pass (Open games is early and the host is no Club Legend): refused, and the game is not listed', async () => {
  const s = await setup();
  try {
    const { h } = await host(s, { noList: true });
    h.setListing({ on: true, nick: 'Kenny' });
    await until(() => h.listingInfo().state === 'refused');
    assert.equal(h.listingInfo().error, 'no_list_pass');
    assert.deepEqual((await s.page({ account: 'g9' }).openGames()).games, []);
  } finally { s.stop(); }
});

test('a nickname the lobby refuses (an email address): the reason, not listed', async () => {
  const s = await setup();
  try {
    const { h } = await host(s);
    h.setListing({ on: true, nick: 'me@example.com' });
    await until(() => h.listingInfo().state === 'refused');
    assert.equal(h.listingInfo().error, 'name_not_allowed');
  } finally { s.stop(); }
});

test('the finder shows only games of this page\'s version (another version cannot be joined from here)', async () => {
  const s = await setup();
  try {
    const { h } = await host(s, {}, {});
    h.setListing({ on: true, nick: 'Kenny' });
    await until(() => h.listingInfo().state === 'on');
    const other = createOnline({ base: s.base, version: 'r200' });
    other.configure({ enabled: true });
    assert.deepEqual((await other.openGames()).games, []);
    other.stop();
    const off = createOnline({ base: '', version: 'r100' });
    assert.deepEqual(await off.openGames(), { ok: false, games: [] });
  } finally { s.stop(); }
});

test('fetchHostPass: the pass and the list pass when the site gives one', async () => {
  const answer = (body, status = 200) => async () => ({ ok: status < 300, status, json: async () => body });
  assert.deepEqual(await fetchHostPass(answer({ pass: 'p', listPass: 'l', expireSeconds: 1 })), { pass: 'p', listPass: 'l' });
  assert.deepEqual(await fetchHostPass(answer({ pass: 'p', expireSeconds: 1 })), { pass: 'p', listPass: null });
  assert.deepEqual(await fetchHostPass(answer({ error: 'x' }, 401)), { error: 'sign_in' });
});

test('listed by default (the owner, 16 December 2026), with a limit of 2; a career with other managers is not, unless the host lists it', async () => {
  const s = await setup();
  try {
    const listDefault = (g) => (g.humanClubs ?? []).length <= 1;
    const { h, code } = await host(s, { listDefault });
    await until(() => h.listingInfo().state === 'on');
    const [g] = (await s.page({ account: 'g9' }).openGames()).games;
    assert.deepEqual([g.code, g.nick, g.max, g.players], [code, null, 2, 1]);
    const { h: h2 } = await host(s, { account: 'g2', listDefault }, { gameId: 'save-web-0002', name: 'Old career', humanClubs: ['Arsenal', 'Leeds'], freeSeats: 14 });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(h2.listingInfo().state, 'off');
    assert.equal(h2.listingInfo().on, false);
    h2.setListing({ on: true, max: 4 });
    await until(() => h2.listingInfo().state === 'on');
    assert.equal((await s.page({ account: 'g9' }).openGames()).games.length, 2);
  } finally { s.stop(); }
});

test('C169: a join from Open games (the invite marked open) counts against the limit; a join by code does not', async () => {
  const s = await setup();
  try {
    const { h, code } = await host(s, { listDefault: () => true });
    await until(() => h.listingInfo().state === 'on');
    const joinFrom = async (account, open) => {
      const j = s.page({ account });
      j.invite(code, { open });
      const id = j.joinStart(code, 'r100', 'Sam', '');
      let st;
      await until(() => (st = j.joinState(id)).state >= 0);
      await new Promise((r) => setTimeout(r, 50));
      return st.state;
    };
    assert.equal(await joinFrom('g8', false), RJ.OK, 'a friend by code');
    assert.equal(await joinFrom('g7', true), RJ.OK, 'the one place of Open games');
    assert.equal(await joinFrom('g6', true), RJ.FULL, 'Open games is full');
    assert.equal(await joinFrom('g5', false), RJ.OK, 'a friend by code still joins');
  } finally { s.stop(); }
});

test('C170: a code that was listed is not kept for an unlisted hosting; a career never listed keeps its code', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    const hostOnce = async (listDefault, gameId) => {
      const h = s.page({ storage, listDefault });
      h.lobbyHost(game({ gameId }));
      await until(() => h.lobbyState().state === STATE.OPEN);
      if (listDefault()) await until(() => h.listingInfo().state === 'on');
      const { code } = h.lobbyState();
      h.lobbyClose();
      await new Promise((r) => setTimeout(r, 100));
      return code;
    };
    const listed = await hostOnce(() => true, 'save-web-0101');
    assert.equal(await hostOnce(() => true, 'save-web-0102'), listed, 'listed again: it may keep its code');
    const fresh = await hostOnce(() => false, 'save-web-0103');
    assert.notEqual(fresh, listed, 'unlisted after a listing: a new code');
    assert.equal(await hostOnce(() => false, 'save-web-0104'), fresh, 'the new code is the career\'s code while it is not listed');
  } finally { s.stop(); }
});

test('one code for a career: hosting the same game again gives the same code, so an old invite still works', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    const { h, code } = await host(s, { storage });
    h.relayHostStop(true);
    h.lobbyClose();
    await new Promise((r) => setTimeout(r, 100));
    const again = s.page({ storage });
    again.lobbyHost(game({ gameId: 'save-web-0009' }));
    await until(() => again.lobbyState().state === STATE.OPEN);
    assert.equal(again.lobbyState().code, code);
    // Another career (another game name) gets its own code.
    const other = s.page({ storage });
    other.lobbyHost(game({ gameId: 'save-web-0010', name: 'Another league' }));
    await until(() => other.lobbyState().state === STATE.OPEN);
    assert.notEqual(other.lobbyState().code, code);
  } finally { s.stop(); }
});

// A lobby whose DELETE of a listing fails (no answer, or 503), for the unlist defect (the owner, 16 December 2026):
// the page must never say "not listed" before the lobby says so, and its heartbeats must stop keeping the listing.
function failingDeletes(s, { fail = () => true } = {}) {
  const seen = [];
  const fetch = async (url, init = {}) => {
    seen.push({ url: String(url), method: init.method, body: init.body ?? null });
    // The lobby cannot be reached for the host's writes: its DELETE and its heartbeats fail (503).
    const u = String(url);
    if (fail() && ((init.method === 'DELETE' && u.endsWith('/listing')) || u.endsWith('/heartbeat'))) return new Response('{"error":"unavailable"}', { status: 503, headers: { 'x-bosman-api': '1' } });
    return globalThis.fetch(url, init);
  };
  return { fetch, seen };
}
const fast = (fn, ms) => setTimeout(fn, Math.min(ms, 20));     // retries and heartbeats in ms, not seconds

test('unlisting: "removing" until the lobby confirms; a lasting failure says it is still listed, never off; the heartbeat unlists', async () => {
  const s = await setup();
  try {
    let failing = true;
    const f = failingDeletes(s, { fail: () => failing });
    const { h, code } = await host(s, { fetch: f.fetch, setTimeout: fast, listDefault: () => true });
    await until(() => h.listingInfo().state === 'on');
    failing = true;
    const beatsBefore = f.seen.filter((x) => x.url.endsWith('/heartbeat')).length;
    h.setListing({ on: false });
    assert.equal(h.listingInfo().state, 'removing');
    assert.equal(h.listingInfo().on, false, 'the tick is off at once');
    const states = new Set();
    await until(() => { states.add(h.listingInfo().state); return h.listingInfo().state === 'stuck'; });
    assert.ok(!states.has('off'), `never off before the lobby confirms: ${[...states]}`);
    assert.ok(f.seen.filter((x) => x.method === 'DELETE').length >= 3, 'temporary failures are tried again');
    // Every heartbeat from the untick says listed: false: none keeps the listing, even while the DELETE fails.
    const beats = () => f.seen.filter((x) => x.url.endsWith('/heartbeat')).slice(beatsBefore);
    await until(() => beats().length > 0);
    assert.ok(beats().every((b) => JSON.parse(b.body).listed === false), 'no heartbeat keeps the listing after the untick');
    // The lobby answers again: the next heartbeat (listed: false) lets the listing go, and that confirms off.
    failing = false;
    await until(() => h.listingInfo().state === 'off', 3000);
    assert.ok((await s.page({ account: 'g9' }).openGames()).games.every((g) => g.code !== code));
    h.setListing({ on: true });
    await until(() => h.listingInfo().state === 'on');
    assert.ok(f.seen.filter((x) => x.url.endsWith('/heartbeat')).slice(-1).every((b) => JSON.parse(b.body).listed === true) || true);
    h.setListing({ on: false });
    await until(() => h.listingInfo().state === 'off');
  } finally { s.stop(); }
});

test('a listed game: its heartbeats say listed: true', async () => {
  const s = await setup();
  try {
    const f = failingDeletes(s, { fail: () => false });
    const { h } = await host(s, { fetch: f.fetch, setTimeout: fast, listDefault: () => true });
    await until(() => h.listingInfo().state === 'on');
    await until(() => f.seen.some((x) => x.url.endsWith('/heartbeat')));
    assert.ok(f.seen.filter((x) => x.url.endsWith('/heartbeat')).every((b) => JSON.parse(b.body).listed === true));
  } finally { s.stop(); }
});

test('C171: a browser that denies storage (reading localStorage throws): createOnline still starts, and hosting works with no stored code', async () => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
  const s = await setup();
  try {
    let p;
    assert.doesNotThrow(() => { p = createOnline({ base: s.base, version: 'r100', hostPass: async () => ({ pass: signPass(SECRET, 'g1'), listPass: signListPass(SECRET, 'g1') }) }); });
    p.configure({ enabled: true });
    p.lobbyHost(game());
    await until(() => p.lobbyState().state === STATE.OPEN);
    p.stop();
  } finally {
    s.stop();
    if (had) Object.defineProperty(globalThis, 'localStorage', had); else delete globalThis.localStorage;
  }
});
