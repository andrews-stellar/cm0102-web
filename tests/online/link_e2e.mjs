// End-to-end test of CM01/02.app Link on Linux (docs/specs/2026-12-14-browser-online-play-spec.md, slice 6).
//
//   node tests/online/link_e2e.mjs <link-cli>        (cargo build -p link-core --bin link-cli in desktop/)
//
// The parts: the real relay app (web/online.mjs) on a local port; a host that speaks the relay's host side, as the
// browser host will (slice 2); the app's bridge core as the test program link-cli; and a fake standard 3.9.68 game
// that speaks the original's list packets (CM3 LIST SERVER REQ and ACK, 119 bytes) and its TCP packets (a 4-byte
// little-endian length, sent one byte at a time, then the body; Network::send_packet 0x77ac30).
//
// What it checks: the list answer (asked and unasked), the game's TCP connection through the relay with the plain
// flag, packets both ways, the host away and back with the held bytes, a second connection with a new ticket after
// the first closed, the host leaving, and the refusals (wrong password, a host that does not take PC friends).
// Not here: a browser host (slice 2 builds it) and the real 3.9.68 program (desktop/README.md, "Tests").
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import dgram from 'node:dgram';
import net from 'node:net';
import { createInterface } from 'node:readline';
import { createOnline } from '../../web/online.mjs';
import { signPass } from '../../web/onlinepass.mjs';

const WebSocket = createRequire(new URL('../../web/package.json', import.meta.url))('ws');
const CLI = process.argv[2];
if (!CLI) { console.error('usage: node tests/online/link_e2e.mjs <link-cli>'); process.exit(2); }

const SECRET = 'link-e2e-secret-of-some-length';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (f()) return;
  throw new Error(`timed out: ${what}`);
}
const freePort = (type) => new Promise((resolve) => {
  if (type === 'udp') { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); return; }
  const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

// --- The relay and a game ---
const online = createOnline({ secret: SECRET, trustProxy: false, log: () => {} });
await new Promise((r) => online.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${online.server.address().port}`;
const call = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
let ids = 0;
async function register(o) {
  const r = await call('POST', '/v1/games', { gameId: `link-e2e-${++ids}-0000`, hostPass: signPass(SECRET, `acct${ids}`), name: 'Sunday League',
    hostName: 'Matt', version: '0.8.1', database: 'Original', season: 2001, day: '2001-07-14', humanClubs: ['Leeds'], freeSeats: 3,
    managersOnline: 1, ...o });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
}

// --- The host: the relay's host side (1 channel byte, then the stream), with resume (a phone host) ---
const pkt = (body) => { const b = Buffer.from(body); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
function host(code, token) {
  const h = { opens: [], closes: [], streams: {}, got: {}, packets: [], texts: [] };
  h.connect = () => new Promise((resolve) => {
    h.ws = new WebSocket(`${base.replace('http', 'ws')}/v1/games/${code}/relay?role=host&token=${token}&resume=1`);
    h.ws.on('open', () => { h.ws.send(JSON.stringify({ t: 'resume', got: h.got })); resolve(); });
    h.ws.on('message', (d, binary) => {
      if (!binary) {
        const m = JSON.parse(d.toString()); h.texts.push(m);
        if (m.t === 'open') { h.opens.push(m); h.streams[m.ch] = Buffer.alloc(0); h.got[m.ch] = 0; h.send(m.ch, 'SCREEN 1'); }
        if (m.t === 'close') { h.closes.push(m.ch); delete h.got[m.ch]; }
        return;
      }
      const ch = d[0];
      h.got[ch] += d.length - 1;
      let s = Buffer.concat([h.streams[ch], d.subarray(1)]);
      while (s.length >= 4 && s.length >= 4 + s.readUInt32LE(0)) {
        const body = s.subarray(4, 4 + s.readUInt32LE(0)).toString();
        s = s.subarray(4 + body.length);
        h.packets.push({ ch, body });
        if (body.startsWith('CLICK')) h.send(ch, `SCREEN after ${body}`);
      }
      h.streams[ch] = s;
    });
  });
  h.send = (ch, body) => h.ws.send(Buffer.concat([Buffer.from([ch]), pkt(body)]));
  return h;
}

// --- The standard game: its list socket and its TCP connection ---
const REQ = Buffer.from('CM3 LIST SERVER REQ\0', 'latin1');
function game(tcpPort) {
  const g = { packets: [], buf: Buffer.alloc(0), ended: false };
  g.connect = () => new Promise((resolve, reject) => {
    g.sock = net.connect(tcpPort, '127.0.0.1', resolve);
    g.sock.on('error', reject);
    g.sock.on('data', (d) => {
      g.buf = Buffer.concat([g.buf, d]);
      while (g.buf.length >= 4 && g.buf.length >= 4 + g.buf.readUInt32LE(0)) {
        const n = g.buf.readUInt32LE(0);
        g.packets.push(g.buf.subarray(4, 4 + n).toString());
        g.buf = g.buf.subarray(4 + n);
      }
    });
    g.sock.on('end', () => { g.ended = true; });
    g.sock.on('close', () => { g.ended = true; });
  });
  // As send_packet 0x77ac30: four 1-byte sends of the length, then the body.
  g.send = async (body) => {
    const p = pkt(body);
    for (let i = 0; i < 4; i++) { g.sock.write(p.subarray(i, i + 1)); await sleep(1); }
    g.sock.write(p.subarray(4));
  };
  return g;
}

// --- The app's bridge core ---
function link(args) {
  const p = spawn(CLI, ['--relay', base, ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  const l = { p, events: [], exited: false };
  createInterface({ input: p.stdout }).on('line', (line) => l.events.push(JSON.parse(line)));
  p.on('exit', () => { l.exited = true; });
  l.has = (name, f = () => true) => l.events.some((e) => e.event === name && f(e));
  l.count = (name) => l.events.filter((e) => e.event === name).length;
  return l;
}

let failed = 0;
async function step(name, f) {
  try { await f(); console.log(`ok - ${name}`); } catch (e) { failed++; console.log(`not ok - ${name}\n  ${e.stack}`); }
}

const g1 = await register({ plainPc: true, password: 'blue moon' });
const h = host(g1.code, g1.hostToken);
await h.connect();
const [tcpPort, listPort, gameListPort] = [await freePort('tcp'), await freePort('udp'), await freePort('udp')];
const cli = link(['--code', `cm0102link://join/${g1.code}`, '--password', 'blue moon', '--listen', `127.0.0.1:${tcpPort}`,
  '--list-port', `127.0.0.1:${listPort}`, '--answer-to', `127.0.0.1:${gameListPort}`]);
const gameList = dgram.createSocket('udp4');
const acks = [];
gameList.on('message', (m, from) => acks.push({ m, from }));
await new Promise((r) => gameList.bind(gameListPort, '127.0.0.1', r));
let g = game(tcpPort);

try {
  await step('the app finds the game and checks the password', async () => {
    await until('waiting', () => cli.has('waiting') || cli.exited);
    const info = cli.events.find((e) => e.event === 'game');
    assert.equal(info.game.name, 'Sunday League');
    assert.equal(info.game.password, true);
    assert.deepEqual(cli.events.find((e) => e.event === 'waiting').addresses, ['127.0.0.1']);
  });

  await step('the game list: the invited game only, asked and unasked', async () => {
    await until('an unasked answer', () => acks.length > 0, 5000);
    gameList.send(REQ, listPort, '127.0.0.1');
    await until('the answer to the question', () => cli.has('listAnswered'));
    for (const { m, from } of acks) {
      assert.equal(m.length, 119);
      assert.equal(m.subarray(0, 19).toString('latin1'), 'CM3 LIST SERVER ACK');
      assert.equal(m.subarray(69, 69 + 13).toString('latin1'), 'Sunday League');
      assert.equal(m[69 + 13], 0);
      assert.equal(from.address, '127.0.0.1', 'the row\'s address is where the game connects');
    }
  });

  await step('the game joins: a plain channel, the host\'s screen arrives', async () => {
    await g.connect();
    await until('joined', () => cli.has('joined'));
    await until('the open line', () => h.opens.length === 1);
    assert.equal(h.opens[0].plain, true, 'the relay marks the channel plain');
    await until('the first screen', () => g.packets.includes('SCREEN 1'));
  });

  await step('a click goes to the host whole, and its screen comes back', async () => {
    await g.send('CLICK 1');
    await until('the host has the click', () => h.packets.some((p) => p.body === 'CLICK 1'));
    await until('the answer', () => g.packets.includes('SCREEN after CLICK 1'));
    const big = 'CLICK ' + 'x'.repeat(40000);                // a long packet passes in several frames
    await g.send(big);
    await until('the long packet', () => h.packets.some((p) => p.body === big));
  });

  await step('the host is away: the friend stays, the click is held, nothing lost or doubled', async () => {
    h.ws.close(4100);                                       // a phone that switched apps
    await until('away', () => cli.has('hostAway'));
    await g.send('CLICK while away');
    await sleep(200);
    assert.equal(g.ended, false);
    await h.connect();
    await until('back', () => cli.has('hostBack'));
    await until('the held click', () => h.packets.some((p) => p.body === 'CLICK while away'));
    await until('its screen', () => g.packets.includes('SCREEN after CLICK while away'));
    assert.equal(h.packets.filter((p) => p.body === 'CLICK while away').length, 1);
  });

  await step('the game leaves; a second connection joins with a new ticket', async () => {
    g.sock.end();
    await until('ended', () => cli.has('ended', (e) => e.reason === 'game_left'));
    await until('the host is told', () => h.closes.length === 1);
    const g2 = game(tcpPort);
    await g2.connect();
    await until('joined again', () => cli.count('joined') === 2);
    await until('the second open', () => h.opens.length === 2 && h.opens[1].plain === true);
    await until('its screen', () => g2.packets.includes('SCREEN 1'));
    g = g2;
  });

  await step('the host leaves: the game\'s connection ends', async () => {
    assert.equal((await call('DELETE', `/v1/games/${g1.code}`, undefined, { Authorization: `Bearer ${g1.hostToken}` })).status, 200);
    await until('host_left', () => cli.has('ended', (e) => e.reason === 'host_left'));
    await until('the game sees the end', () => g.ended);
  });

  await step('a wrong game password is refused before any game connects', async () => {
    const g2 = await register({ plainPc: true, password: 'right' });
    const l = link(['--code', g2.code, '--password', 'wrong', '--listen', `127.0.0.1:${await freePort('tcp')}`]);
    await until('exit', () => l.exited);
    assert.ok(l.has('error', (e) => e.code === 'wrong_password'), JSON.stringify(l.events));
  });

  await step('a host that does not take friends on the PC game', async () => {
    const g3 = await register({});
    const l = link(['--code', g3.code, '--listen', `127.0.0.1:${await freePort('tcp')}`]);
    await until('exit', () => l.exited);
    assert.ok(l.has('error', (e) => e.code === 'plain_not_allowed'), JSON.stringify(l.events));
  });

  await step('a game that is not open', async () => {
    const l = link(['--code', '22222222', '--listen', `127.0.0.1:${await freePort('tcp')}`]);
    await until('exit', () => l.exited);
    assert.ok(l.has('error', (e) => e.code === 'unknown_game'), JSON.stringify(l.events));
  });
} finally {
  cli.p.kill();
  gameList.close();
  h.ws?.terminate();
  online.close();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
