// Joining from the PC game by address (features.js online-pc-address): the bridge (onlinepc.mjs) and its arming route
// in the relay (online.mjs). The game's packets are the vectors CM01/02.app Link's tests read too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import WebSocket from 'ws';
import { createOnline } from '../online.mjs';
import { signPass, signPcPass, createOnlinePass, verifyPcPass } from '../onlinepass.mjs';
import { ARM_FAILS_PER_ADDRESS, ARM_SECONDS, ARMS_PER_ADDRESS, CONNS_PER_ADDRESS, FrameReader, MAX_ADDRESSES,
  createPcBridge, ipv4Of, parseProxyV1 } from '../onlinepc.mjs';

const VECTORS = JSON.parse(readFileSync(new URL('../../tests/online/vectors/game-packets.json', import.meta.url), 'utf8'));
const hex = (s) => Buffer.from(s, 'hex');
const SECRET = 'a-test-secret-of-some-length';
const pkt = (body) => { const b = Buffer.from(body); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what = 'the condition') => { for (let i = 0; i < 300 && !f(); i++) await sleep(10); assert.ok(f(), what); };

test('the game\'s framing: the shared vectors', () => {
  for (const v of VECTORS.framing) {
    const r = new FrameReader();
    let got = [], error = false;
    try { for (const c of v.chunks) got = got.concat(r.push(hex(c))); } catch { error = true; }
    assert.equal(error, Boolean(v.error), v.name);
    if (!v.error) assert.deepEqual(got.map((b) => b.toString('hex')), v.packets, v.name);
  }
});

test('addresses: IPv4 only, in plain dotted text', () => {
  assert.equal(ipv4Of('81.2.69.160'), '81.2.69.160');
  assert.equal(ipv4Of('::ffff:81.2.69.160'), '81.2.69.160');
  for (const a of ['2001:db8::1', '256.1.1.1', '01.2.3.4', '1.2.3', '1.2.3.4 ', '', null, 'localhost']) assert.equal(ipv4Of(a), null, String(a));
});

test('the PROXY line (Fly\'s proxy_proto handler): TCP4 only, whole and well formed', () => {
  const ok = parseProxyV1(Buffer.from('PROXY TCP4 81.2.69.160 10.0.0.1 51234 6667\r\nrest'));
  assert.deepEqual([ok.address, ok.rest.toString()], ['81.2.69.160', 'rest']);
  assert.deepEqual(parseProxyV1(Buffer.from('PROXY TCP4 81.2.6')), { wait: true });
  for (const bad of ['PROXY TCP6 2001:db8::1 2001:db8::2 1 2\r\n', 'PROXY UNKNOWN\r\n', 'PROXY TCP4 81.2.69.160 10.0.0.1 99999 6667\r\n',
    'PROXY TCP4 81.2.69.160 10.0.0.1 1 2 3\r\n', 'GET / HTTP/1.1\r\n', 'NICK x', `PROXY TCP4 ${'1'.repeat(120)}`]) {
    assert.ok(parseProxyV1(Buffer.from(bad)).error, bad);
  }
});

test('arming limits: tries and failures per address, one game at a time, single use', () => {
  let t = 0;
  const b = createPcBridge({ ticket: () => null, relayUrl: () => '', now: () => t });
  try {
    for (let i = 0; i < ARM_FAILS_PER_ADDRESS; i++) { assert.equal(b.mayArm('81.2.69.1'), true); b.armFailed('81.2.69.1'); }
    assert.equal(b.mayArm('81.2.69.1'), false, 'a code guess limit');
    assert.equal(b.mayArm('81.2.69.2'), true, 'another address is not touched');
    for (let i = 1; i < ARMS_PER_ADDRESS; i++) assert.equal(b.mayArm('81.2.69.2'), true);
    assert.equal(b.mayArm('81.2.69.2'), false, 'at most ARMS_PER_ADDRESS tries');
    t += 10 * 60 * 1000;
    assert.equal(b.mayArm('81.2.69.1'), true, 'the counts go with their window');
    assert.equal(b.arm('81.2.69.3', 'AAAAAAAA'), true);
    assert.equal(b.arm('81.2.69.3', 'AAAAAAAA'), true, 'the same game again: the window starts anew');
    assert.equal(b.arm('81.2.69.3', 'BBBBBBBB'), false, 'another game while armed (C128)');
    t += ARM_SECONDS * 1000;
    assert.equal(b.arm('81.2.69.3', 'BBBBBBBB'), true, 'after the window');
  } finally { b.close(); }
});

test('memory: the counts are capped and pruned', () => {
  let t = 0;
  const b = createPcBridge({ ticket: () => null, relayUrl: () => '', now: () => t });
  try {
    for (let i = 0; i < MAX_ADDRESSES; i++) b.mayArm(`10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`);
    assert.equal(b.counts().addresses, MAX_ADDRESSES);
    assert.equal(b.mayArm('81.2.69.9'), false, 'full: a new address is refused, nothing grows');
    t += 10 * 60 * 1000;
    assert.equal(b.mayArm('81.2.69.9'), true, 'old counts went');
    assert.ok(b.counts().addresses < 10);
  } finally { b.close(); }
});

// --- The relay with the bridge ---
async function start(o = {}) {
  const online = createOnline({ secret: SECRET, origins: ['https://cm0102.app'], trustProxy: o.trustProxy ?? false, log: () => {},
    pc: { address: '203.0.113.7', arm: 'https://pc.online.example', proxyProto: o.proxyProto ?? false, limits: o.limits ?? {} } });
  await new Promise((r) => online.server.listen(0, '127.0.0.1', r));
  await new Promise((r) => online.pc.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${online.server.address().port}`;
  const call = async (method, path, body, headers = {}) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  let n = 0;
  // A host that may offer it (online-pc-address) sends its PC pass with pcAddress (C193); pcPass: null sends none.
  const register = async (g = {}) => { n++; return (await call('POST', '/v1/games', { gameId: `pc-test-${n}-0000`, hostPass: signPass(SECRET, `a${n}`), name: 'Sunday League',
    hostName: 'Matt', version: '0.8.1', database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Leeds'], freeSeats: 15, managersOnline: 1,
    ...(g.pcAddress && g.pcPass === undefined ? { pcPass: signPcPass(SECRET, `a${n}`) } : {}), ...g })).body; };
  const host = async (code, token) => {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/v1/games/${code}/relay?role=host&token=${token}`);
    const h = { ws, texts: [], bytes: Buffer.alloc(0) };
    ws.on('message', (d, binary) => { if (binary) h.bytes = Buffer.concat([h.bytes, d]); else h.texts.push(JSON.parse(d.toString())); });
    await new Promise((r) => ws.once('open', r));
    return h;
  };
  const game = () => new Promise((resolve) => {
    const s = net.connect(online.pc.server.address().port, '127.0.0.1');
    const g = { s, got: Buffer.alloc(0), closed: false };
    s.on('data', (d) => { g.got = Buffer.concat([g.got, d]); });
    s.on('close', () => { g.closed = true; });
    s.on('error', () => {});
    s.once('connect', () => resolve(g));
  });
  return { online, call, register, host, game, stop: () => online.close() };
}

test('GET /v1/pc names the address; a game offers it only with plainPc and pcAddress', async () => {
  const s = await start();
  try {
    assert.deepEqual((await s.call('GET', '/v1/pc')).body, { address: '203.0.113.7', arm: 'https://pc.online.example', armSeconds: ARM_SECONDS });
    const a = await s.register({ plainPc: true });
    assert.equal((await s.call('GET', `/v1/games/${a.code}`)).body.game.pcAddress, undefined);
    const b = await s.register({ plainPc: true, pcAddress: true });
    assert.equal((await s.call('GET', `/v1/games/${b.code}`)).body.game.pcAddress, true);
    const view = (await s.call('GET', `/v1/games/${b.code}`)).body.game;
    assert.deepEqual(Object.keys(view).sort(), ['awayClubs', 'code', 'database', 'day', 'freeSeats', 'hostName', 'humanClubs', 'managersOnline', 'name',
      'password', 'pcAddress', 'pingMs', 'season', 'version'].sort(), 'no account, no address');
    const c = await s.register({ pcAddress: true });
    assert.equal((await s.call('GET', `/v1/games/${c.code}`)).body.game.pcAddress, undefined, 'not without plainPc');
  } finally { s.stop(); }
  const off = createOnline({ secret: SECRET, trustProxy: false, log: () => {} });
  await new Promise((r) => off.server.listen(0, '127.0.0.1', r));
  try {
    assert.equal((await fetch(`http://127.0.0.1:${off.server.address().port}/v1/pc`)).status, 404, 'not configured: nothing offered');
    assert.equal(off.pc, null);
  } finally { off.close(); }
});

test('arming: the password is checked, refusals count toward the guess limit, IPv6 is refused (C129)', async () => {
  const s = await start();
  try {
    const g = await s.register({ plainPc: true, pcAddress: true, password: 'derby' });
    assert.equal((await s.call('POST', `/v1/games/${g.code}/pc`, {})).body.error, 'host_not_connected');
    const h = await s.host(g.code, g.hostToken);
    assert.equal((await s.call('POST', `/v1/games/${g.code}/pc`, { password: 'no' })).body.error, 'wrong_password');
    assert.equal((await s.call('POST', `/v1/games/${g.code}/pc`, { password: 'derby' }, { Origin: 'https://elsewhere.example' })).body.error, 'forbidden',
      'another site cannot arm its visitor');
    const ok = await s.call('POST', `/v1/games/${g.code}/pc`, { password: 'derby' }, { Origin: 'https://cm0102.app' });
    assert.deepEqual([ok.status, ok.body], [200, { address: '203.0.113.7', armSeconds: ARM_SECONDS }]);
    const other = await s.register({ plainPc: true, pcAddress: true });
    const h2 = await s.host(other.code, other.hostToken);
    assert.equal((await s.call('POST', `/v1/games/${other.code}/pc`, {})).body.error, 'pc_busy', 'one arming per address');
    // Guessing codes: each unknown code is a failure; past the limit even a right one is refused.
    for (let i = 0; i < ARM_FAILS_PER_ADDRESS - 1; i++) assert.equal((await s.call('POST', `/v1/games/2222222${i + 2}/pc`, {})).body.error, 'unknown_game');
    const lim = await s.call('POST', `/v1/games/${g.code}/pc`, { password: 'derby' });
    assert.deepEqual([lim.status, lim.body.error], [429, 'pc_too_many']);
    h.ws.terminate(); h2.ws.terminate();
  } finally { s.stop(); }
  const v6 = await start({ trustProxy: true });
  try {
    const g = await v6.register({ plainPc: true, pcAddress: true });
    await v6.host(g.code, g.hostToken);
    assert.equal((await v6.call('POST', `/v1/games/${g.code}/pc`, {}, { 'Fly-Client-IP': '2001:db8::5' })).body.error, 'pc_ipv6');
    assert.equal((await v6.call('POST', `/v1/games/${g.code}/pc`, {}, { 'Fly-Client-IP': '81.2.69.160' })).status, 200);
    assert.equal((await v6.call('POST', `/v1/games/${(await v6.register({ plainPc: true })).code}/pc`, {}, { 'Fly-Client-IP': '81.2.69.161' })).body.error,
      'plain_not_allowed', 'a game whose host did not turn it on');
  } finally { v6.stop(); }
});

test('a connection with no arming is closed at once; an armed one joins once, as a plain channel', async () => {
  const s = await start();
  try {
    const g = await s.register({ plainPc: true, pcAddress: true });
    const h = await s.host(g.code, g.hostToken);
    const stranger = await s.game();
    await until(() => stranger.closed, 'closed with no arming (C128)');
    assert.equal(h.texts.length, 0);
    assert.equal((await s.call('POST', `/v1/games/${g.code}/pc`, {})).status, 200);
    const pc = await s.game();
    await until(() => h.texts.length === 1, 'the open line');
    assert.deepEqual(h.texts[0], { t: 'open', ch: 0, plain: true });
    // The game's five sends of one packet reach the host as the packet; the host's screen reaches the game.
    const p = pkt('CLICK 1');
    for (let i = 0; i < 4; i++) { pc.s.write(p.subarray(i, i + 1)); await sleep(2); }
    pc.s.write(p.subarray(4));
    await until(() => h.bytes.length === 1 + p.length, 'the click');
    assert.deepEqual(h.bytes, Buffer.concat([Buffer.from([0]), p]));
    h.ws.send(Buffer.concat([Buffer.from([0]), pkt('SCREEN')]));
    await until(() => pc.got.equals(pkt('SCREEN')), 'the screen');
    const again = await s.game();
    await until(() => again.closed, 'the arming was used up');
    pc.s.end();
    await until(() => h.texts.some((m) => m.t === 'close' && m.ch === 0), 'the host is told');
    h.ws.terminate();
  } finally { s.stop(); }
});

test('a malformed packet ends the connection; the host leaving ends the game\'s', async () => {
  const s = await start();
  try {
    const g = await s.register({ plainPc: true, pcAddress: true });
    const h = await s.host(g.code, g.hostToken);
    await s.call('POST', `/v1/games/${g.code}/pc`, {});
    const bad = await s.game();
    await until(() => h.texts.length === 1);
    bad.s.write(Buffer.from('NICK guest\r\n'));
    await until(() => bad.closed, 'dropped');
    assert.equal(h.bytes.length, 0, 'nothing of it reached the host');
    await s.call('POST', `/v1/games/${g.code}/pc`, {});
    const pc = await s.game();
    await until(() => h.texts.filter((m) => m.t === 'open').length === 2);
    h.ws.close(1000);
    await until(() => pc.closed, 'the host left');
  } finally { s.stop(); }
});

test('connection limits: per address at once and a minute, in all, the idle and PROXY timeouts', async () => {
  const s = await start({ limits: { idleMs: 300, maxConns: 6, connRate: CONNS_PER_ADDRESS + 2 } });
  try {
    const g = await s.register({ plainPc: true, pcAddress: true });
    const h = await s.host(g.code, g.hostToken);
    const held = [];
    for (let i = 0; i < CONNS_PER_ADDRESS + 1; i++) {
      await s.call('POST', `/v1/games/${g.code}/pc`, {});
      held.push(await s.game());
    }
    await until(() => held[CONNS_PER_ADDRESS].closed, 'past CONNS_PER_ADDRESS at once');
    assert.ok(held.slice(0, CONNS_PER_ADDRESS).every((c) => !c.closed));
    await until(() => held.every((c) => c.closed), 'idle connections end');
    // A minute's rate (armed connections; an unarmed one is not counted, C192): 4 so far, one more is let in, then none.
    await s.call('POST', `/v1/games/${g.code}/pc`, {});
    const fifth = await s.game();
    await until(() => h.texts.filter((m) => m.t === 'open').length === CONNS_PER_ADDRESS + 1, 'within the rate');
    fifth.s.destroy();
    await s.call('POST', `/v1/games/${g.code}/pc`, {});
    const late = await s.game();
    await sleep(100);
    assert.ok(late.closed, 'past the rate an armed connection is refused too');
    h.ws.terminate();
  } finally { s.stop(); }
  const t = await start({ limits: { maxConns: 2 } });
  try {
    const a = await t.game(), b = await t.game(), c = await t.game();
    await until(() => a.closed && b.closed && c.closed, 'all closed, none armed');
  } finally { t.stop(); }
  const p = await start({ proxyProto: true, limits: { proxyMs: 200 } });
  try {
    const g = await p.register({ plainPc: true, pcAddress: true });
    const h = await p.host(g.code, g.hostToken);
    const silent = await p.game();
    await until(() => silent.closed, 'no PROXY line in time');
    const junk = await p.game();
    junk.s.write('GET / HTTP/1.1\r\n\r\n');
    await until(() => junk.closed, 'not a PROXY line');
    await p.call('POST', `/v1/games/${g.code}/pc`, {});
    const other = await p.game();                     // the arming is for 127.0.0.1; the PROXY line says another address
    other.s.write('PROXY TCP4 81.2.69.160 203.0.113.7 50000 6667\r\n');
    await until(() => other.closed, 'another address');
    const pc = await p.game();
    pc.s.write(Buffer.concat([Buffer.from('PROXY TCP4 127.0.0.1 203.0.113.7 50001 6667\r\n'), pkt('KEEPALIVE')]));
    await until(() => h.bytes.length === 1 + pkt('KEEPALIVE').length, 'the armed address, with its first packet');
    pc.s.destroy();
    h.ws.terminate();
  } finally { p.stop(); }
});

test('C193: pcAddress needs the account\'s PC pass, on register and on the heartbeat', async () => {
  const s = await start();
  try {
    const offered = async (code) => (await s.call('GET', `/v1/games/${code}`)).body.game.pcAddress === true;
    const none = await s.register({ plainPc: true, pcAddress: true, pcPass: null });
    assert.equal(await offered(none.code), false, 'no pass: not offered');
    const h = await s.host(none.code, none.hostToken);
    assert.equal((await s.call('POST', `/v1/games/${none.code}/pc`, {})).body.error, 'plain_not_allowed');
    const beat = (code, token, body) => s.call('POST', `/v1/games/${code}/heartbeat`, body, { Authorization: `Bearer ${token}` });
    await beat(none.code, none.hostToken, { pcAddress: true });
    assert.equal(await offered(none.code), false, 'a heartbeat with no pass');
    await beat(none.code, none.hostToken, { pcAddress: true, pcPass: signPcPass(SECRET, 'another account') });
    assert.equal(await offered(none.code), false, 'another account\'s pass');
    await beat(none.code, none.hostToken, { pcAddress: true, pcPass: signPass(SECRET, 'a1') });
    assert.equal(await offered(none.code), false, 'a host pass is not a PC pass');
    await beat(none.code, none.hostToken, { pcAddress: true, pcPass: signPcPass(SECRET, 'a1') });
    assert.equal(await offered(none.code), true, 'its own PC pass');
    await beat(none.code, none.hostToken, { pcAddress: false });
    assert.equal(await offered(none.code), false, 'off needs no pass');
    const forged = await s.register({ plainPc: true, pcAddress: true, pcPass: 'c1.xxxxxxxxxxxxxxxxxxxxxx.9999999999999.' + 'x'.repeat(43) });
    assert.equal(await offered(forged.code), false, 'a forged pass');
    h.ws.terminate();
  } finally { s.stop(); }
});

test('C193: the site gives the PC pass to a Club Legend while early, then to every host', async () => {
  let day = '2999-01-01';
  const levels = { g1: 'legend', g2: 'squad' };
  const mod = createOnlinePass({ secret: SECRET, userOf: (req) => req.user, levelOf: async (u) => levels[u.sub],
    early: { dates: async () => ({ 'online-play': '2000-01-01', 'online-pc-address': day }) } });
  const ask = async (sub) => {
    const res = { writeHead(st) { this.status = st; }, end(b) { this.body = JSON.parse(b); } };
    await mod.handle({ method: 'POST', resume() {}, user: { sub } }, res, new URL('http://x/api/online/host-pass'));
    return res.body;
  };
  assert.ok(verifyPcPass(SECRET, (await ask('g1')).pcPass), 'a Club Legend while early');
  assert.equal((await ask('g2')).pcPass, undefined, 'a member while early: none');
  day = '2000-01-02';
  assert.ok(verifyPcPass(SECRET, (await ask('g2')).pcPass), 'open: every host');
});

test('C192: connections with no arming leave no record, so they cannot crowd out an arming', async () => {
  const b = createPcBridge({ ticket: () => null, relayUrl: () => '', proxyProto: true });
  await new Promise((r) => b.server.listen(0, '127.0.0.1', r));
  try {
    const port = b.server.address().port;
    const conns = [];
    for (let i = 0; i < 300; i++) {
      conns.push(new Promise((resolve) => {
        const c = net.connect(port, '127.0.0.1', () => c.write(`PROXY TCP4 10.0.${i >> 8}.${i & 255} 203.0.113.7 5000 6667\r\n`));
        c.on('close', resolve); c.on('error', () => {});
      }));
    }
    await Promise.all(conns);
    assert.equal(b.counts().addresses, 0, 'no record for an address with no arming');
    assert.equal(b.mayArm('203.0.113.9'), true);
  } finally { b.close(); }
});
