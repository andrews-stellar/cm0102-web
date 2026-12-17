// End-to-end test of joining from the standard PC game by address (features.js online-pc-address; web/onlinepc.mjs).
//
//   node tests/online/pc_e2e.mjs                    (npm ci in web/ first)
//
// The parts: the real relay app (web/online.mjs) with its PC port on local ports; a stand-in for Fly's proxy that puts
// the PROXY line (proxy_proto handler) before each connection, as on Fly; a host that speaks the relay's host side, as
// the browser host does (tests/online/fake_game.mjs, shared with link_e2e.mjs); the friend's invite page's calls (GET
// /v1/pc, GET /v1/games/<code>, POST /v1/games/<code>/pc); and a fake standard 3.9.68 game over real UDP and TCP.
//
// What it checks: the list question gets no answer (the bridge opens no UDP port: the original's list never asks a
// server on the internet), a connection with no arming is closed, the wrong password arms nothing, an armed game joins
// as a plain channel, packets both ways, the host away and back, the arming used up, the host turning it off, the host
// leaving. Not here: the real 3.9.68 program, and Fly itself (web/deploy/README.md, "Joining from the PC game by address").
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import net from 'node:net';
import { createOnline } from '../../web/online.mjs';
import { signPass, signPcPass } from '../../web/onlinepass.mjs';
import { REQ, game, host as relayHost, sleep, until } from './fake_game.mjs';

const SECRET = 'pc-e2e-secret-of-some-length';
const online = createOnline({ secret: SECRET, trustProxy: false, log: () => {},
  pc: { address: '127.0.0.1', arm: 'https://pc.online.example', proxyProto: true } });
await new Promise((r) => online.server.listen(0, '127.0.0.1', r));
await new Promise((r) => online.pc.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${online.server.address().port}`;
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

// Fly's proxy: takes the game's connection on the public port and opens one to the app with the PROXY line first.
const fly = net.createServer((c) => {
  const up = net.connect(online.pc.server.address().port, '127.0.0.1', () => {
    up.write(`PROXY TCP4 ${c.remoteAddress.replace(/^::ffff:/, '')} 127.0.0.1 ${c.remotePort} 6667\r\n`);
    c.pipe(up); up.pipe(c);
  });
  const end = () => { c.destroy(); up.destroy(); };
  c.on('error', end); up.on('error', end); c.on('close', end); up.on('close', end);
});
await new Promise((r) => fly.listen(0, '127.0.0.1', r));
const PORT = fly.address().port;

let failed = 0;
async function step(name, f) {
  try { await f(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack}`); }
}
const reg = await call('POST', '/v1/games', { gameId: 'pc-e2e-1-0000', hostPass: signPass(SECRET, 'acct1'), name: 'Sunday League', hostName: 'Matt',
  version: '0.8.1', database: 'Original', season: 2001, day: '2001-07-14', humanClubs: ['Leeds'], freeSeats: 3, managersOnline: 1,
  plainPc: true, pcAddress: true, pcPass: signPcPass(SECRET, 'acct1'), password: 'blue moon' });
assert.equal(reg.status, 201);
const { code, hostToken } = reg.body;
const h = relayHost(base, code, hostToken);
await h.connect();
const arm = (password) => call('POST', `/v1/games/${code}/pc`, password === undefined ? {} : { password });
const closedSoon = async (g) => { try { await g.connect(); } catch { return; } await until('closed', () => g.ended, 3000); };
let g;

try {
  await step('the game list asks and gets no answer: no UDP port is open', async () => {
    const list = dgram.createSocket('udp4');
    const got = [];
    list.on('message', (m) => got.push(m));
    list.on('error', () => {});
    await new Promise((r) => list.bind(0, '127.0.0.1', r));
    list.send(REQ, online.pc.server.address().port, '127.0.0.1');
    list.send(REQ, PORT, '127.0.0.1');
    await sleep(300);
    list.close();
    assert.equal(got.length, 0);
  });

  await step('typed address with no arming: the connection is closed, the host sees nothing', async () => {
    await closedSoon(game(PORT));
    assert.equal(h.opens.length, 0);
  });

  await step('the invite page: the address, the game offers it, a wrong password arms nothing', async () => {
    assert.equal((await call('GET', '/v1/pc')).body.address, '127.0.0.1');
    const v = (await call('GET', `/v1/games/${code}`)).body.game;
    assert.deepEqual([v.pcAddress, v.password, v.name], [true, true, 'Sunday League']);
    assert.equal((await arm('red sun')).body.error, 'wrong_password');
    await closedSoon(game(PORT));
    assert.equal(h.opens.length, 0);
  });

  await step('armed: the game joins as a plain channel and gets the host\'s screen', async () => {
    const r = await arm('blue moon');
    assert.deepEqual([r.status, r.body.address], [200, '127.0.0.1']);
    g = game(PORT);
    await g.connect();
    await until('the open line', () => h.opens.length === 1);
    assert.equal(h.opens[0].plain, true);
    await until('the first screen', () => g.packets.includes('SCREEN 1'));
  });

  await step('clicks go to the host whole, screens come back, a long packet too', async () => {
    await g.send('CLICK 1');
    await until('the answer', () => g.packets.includes('SCREEN after CLICK 1'));
    const big = 'CLICK ' + 'x'.repeat(40000);
    await g.send(big);
    await until('the long packet', () => h.packets.some((p) => p.body === big));
  });

  await step('the host is away and back: the click is held, nothing lost or doubled', async () => {
    h.ws.close(4100);
    await sleep(100);
    await g.send('CLICK while away');
    await sleep(200);
    assert.equal(g.ended, false);
    await h.connect();
    await until('the held click', () => h.packets.some((p) => p.body === 'CLICK while away'));
    await until('its screen', () => g.packets.includes('SCREEN after CLICK while away'));
    assert.equal(h.packets.filter((p) => p.body === 'CLICK while away').length, 1);
  });

  await step('the game leaves; the arming was used up; armed again, it joins again', async () => {
    g.sock.end();
    await until('the host is told', () => h.closes.length === 1);
    await closedSoon(game(PORT));
    assert.equal(h.opens.length, 1);
    await arm('blue moon');
    g = game(PORT);
    await g.connect();
    await until('the second open', () => h.opens.length === 2 && h.opens[1].plain === true);
    await until('its screen', () => g.packets.includes('SCREEN 1'));
  });

  await step('the host turns it off: no arming', async () => {
    await call('POST', `/v1/games/${code}/heartbeat`, { pcAddress: false }, { Authorization: `Bearer ${hostToken}` });
    assert.equal((await arm('blue moon')).body.error, 'plain_not_allowed');
    assert.equal((await call('GET', `/v1/games/${code}`)).body.game.pcAddress, undefined);
  });

  await step('the host leaves: the game\'s connection ends', async () => {
    assert.equal((await call('DELETE', `/v1/games/${code}`, undefined, { Authorization: `Bearer ${hostToken}` })).status, 200);
    await until('the game sees the end', () => g.ended);
  });
} finally {
  h.ws?.terminate();
  fly.close();
  online.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
