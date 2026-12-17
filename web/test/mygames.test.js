// Online, My games (docs/specs/2026-12-16-online-my-games.md): the careers this browser hosted and the games it joined,
// from online.js's records in the browser's storage, against the lobby and relay app (online.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnline as createRelay } from '../online.mjs';
import { signPass, signListPass } from '../onlinepass.mjs';
import { createOnline, STATE, RJ } from '../online.js';

const SECRET = 'a-test-secret-of-some-length';
const until = async (f, ms = 3000) => { const end = Date.now() + ms; let v; while (!(v = await f()) && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); assert.ok(v); };
const game = (o = {}) => JSON.stringify({ gameId: 'save-web-0001', name: 'Sunday League', hostName: 'Matt Smith', version: 'r100',
  database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Arsenal', 'Spurs'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0, ...o });
const memoryStorage = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

async function setup() {
  const relay = createRelay({ secret: SECRET, origins: [], trustProxy: false, log: () => {} });
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.server.address().port}`;
  const pages = [];
  const page = (o = {}) => {
    const p = createOnline({ base, version: 'r100', storage: o.storage ?? memoryStorage(), listDefault: () => false,
      hostPass: async () => ({ pass: signPass(SECRET, 'g1'), listPass: signListPass(SECRET, 'g1') }), ...o });
    p.configure({ enabled: true });
    pages.push(p);
    return p;
  };
  return { page, stop: () => { for (const p of pages) p.stop(); relay.close(); } };
}
async function host(s, o = {}, g = {}) {
  const h = s.page(o);
  h.lobbyHost(game(g));
  await until(() => h.lobbyState().state === STATE.OPEN);
  const { code, token } = h.lobbyState();
  h.relayHost(code, token);
  await new Promise((r) => setTimeout(r, 100));
  return { h, code };
}

test('My games: a hosted career is listed with what the game shows, never its token or the host computer\'s name', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    let t = 5000;
    const { h, code } = await host(s, { storage, now: () => t });
    const [row, ...rest] = h.myGames().hosted;
    assert.equal(rest.length, 0);
    assert.deepEqual({ ...row }, { key: 'Sunday League|3.9.68', name: 'Sunday League', database: '3.9.68',
      clubs: ['Arsenal', 'Spurs'], season: 2001, day: '2001-07-14', at: 5000, code, listed: false, career: '', live: true });
    assert.ok(!JSON.stringify(h.myGames()).includes(h.lobbyState().token), 'no host token');
    assert.ok(!storage.m.get('cm0102-online-codes').includes('Matt Smith'), 'the host computer\'s name is not stored');
    h.relayHostStop(true);
    h.lobbyClose();
    assert.equal(h.myGames().hosted[0].live, false, 'not live once closed');
    // A new page (another day) reads the same list from the storage.
    const later = s.page({ storage });
    assert.equal(later.myGames().hosted[0].code, code);
  } finally { s.stop(); }
});

test('My games: Remove hides a career but keeps its code; hosting it again brings it back with the same code', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    const { h, code } = await host(s, { storage });
    h.relayHostStop(true);
    h.lobbyClose();
    await new Promise((r) => setTimeout(r, 100));
    h.forgetGame('hosted', 'Sunday League|3.9.68');
    assert.equal(h.myGames().hosted.length, 0);
    const again = await host(s, { storage }, { gameId: 'save-web-0002' });
    assert.equal(again.code, code, 'the friend\'s old link still works');
    assert.equal(again.h.myGames().hosted.length, 1, 'back in the list');
  } finally { s.stop(); }
});

test('My games: C170, Host again says whether the code stays (a listed code is not kept for an unlisted hosting)', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    const { h } = await host(s, { storage, listDefault: () => true });
    await until(() => h.listingInfo().state === 'on');
    assert.equal(h.myGames().hosted[0].listed, true);
    h.relayHostStop(true);
    h.lobbyClose();
    assert.equal(h.hostAgainCode('Sunday League|3.9.68', true), 'same');
    assert.equal(h.hostAgainCode('Sunday League|3.9.68', false), 'new');
    assert.equal(h.hostAgainCode('No such career|x', false), 'new');
  } finally { s.stop(); }
});

test('My games: a game joined is listed (its name, clubs, season); a refused join is not', async () => {
  const s = await setup();
  try {
    const { code } = await host(s);
    const storage = memoryStorage();
    let t = 9000;
    const j = s.page({ storage, now: () => t });
    const bad = j.joinStart('ZZZZZZZZ', 'r100', 'Sam', '');
    await until(() => j.joinState(bad).state >= 0);
    assert.equal(j.myGames().joined.length, 0);
    const id = j.joinStart(code, 'r100', 'Sam Jones', '');
    let js;
    await until(() => (js = j.joinState(id)).state >= 0);
    assert.equal(js.state, RJ.OK);
    await until(() => j.myGames().joined[0]?.name);
    assert.deepEqual({ ...j.myGames().joined[0] }, { code, name: 'Sunday League', database: '3.9.68',
      clubs: ['Arsenal', 'Spurs'], season: 2001, day: '2001-07-14', at: 9000 });
    assert.ok(!storage.m.get('cm0102-online-joined').includes('Sam Jones'), 'not the joiner computer\'s name');
    assert.equal(await j.hostOnline(code), 'connected');
    assert.equal(await j.hostOnline('ZZZZZZZZ'), 'gone');
    j.forgetGame('joined', code);
    assert.equal(j.myGames().joined.length, 0);
  } finally { s.stop(); }
});

test('My games: storage denied or broken never throws (C171)', () => {
  const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  for (const storage of [null, throwing, { getItem: () => '{not json', setItem() {} }, { getItem: () => '[1,2]', setItem() {} }]) {
    const p = createOnline({ base: 'http://127.0.0.1:1', storage });
    assert.deepEqual(p.myGames(), { hosted: [], joined: [] });
    p.forgetGame('hosted', 'x|y');
    p.forgetGame('joined', 'ABCDEFGH');
    assert.equal(p.hostAgainCode('x|y', true), 'new');
  }
});

test('My games, Host again: the career\'s save file name is kept when the online save names it (reloadpause.js), for the walk', async () => {
  const s = await setup();
  try {
    const storage = memoryStorage();
    const { h } = await host(s, { storage });
    assert.equal(h.myGames().hosted[0].career, '', 'not known before an online save');
    h.onlineSaved(false, null);
    assert.equal(h.myGames().hosted[0].career, '');
    h.onlineSaved(true, { online: 'Sunday 01 (online)', career: 'Sunday 01' });
    assert.equal(h.myGames().hosted[0].career, 'Sunday 01');
    h.relayHostStop(true);
    h.lobbyClose();
    await new Promise((r) => setTimeout(r, 100));
    const again = await host(s, { storage }, { gameId: 'save-web-0003' });
    assert.equal(again.h.myGames().hosted[0].career, 'Sunday 01', 'a new hosting of the career keeps it');
    again.h.onlineSaved(true, { career: '../x' });
    assert.equal(again.h.myGames().hosted[0].career, 'Sunday 01', 'a name with a path is not taken');
  } finally { s.stop(); }
});
