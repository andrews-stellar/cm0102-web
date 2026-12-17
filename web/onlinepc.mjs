// Joining from the standard PC game with no download (features.js online-pc-address; docs/specs/2026-12-17-online-pc-by-address.md).
// The server side of what CM01/02.app Link does on the friend's PC (desktop/README.md): a public TCP port 6667 that
// takes the standard 3.9.68 game's connection and carries it to the relay as a human manager with a plain ticket.
//
// What the original allows (docs/research/2026-10-27-network-code-reading.md, sections 2 and 3):
// - A typed address in Join Network Game is parsed with sscanf("%d.%d.%d.%d") (parse_ipv4_address 0x8ae0d0) and joined
//   by a TCP connect to port 6667 (Network::host_or_join_game 0x77ab15, TcpIp::connect_to_host 0x8ae640). Nothing else
//   is sent: no game name, no code, no password (there is no hello packet, section 3, "The join handshake").
// - The game list's CM3 LIST SERVER REQ goes only to each adapter's subnet broadcast (TcpIp::send_datagram 0x8aec90
//   with no target; sent at 0x81f906, 0x81fc2d, 0x81fddc), never to a typed address. So the list cannot show a game of
//   a server on the internet, and this bridge opens no UDP port at all (no list answer, no amplification).
// So a connection says only where it comes from. The friend arms it first, on the invite page, over IPv4 (review C128,
// C129): POST /v1/games/<code>/pc (online.mjs) checks the game password as any join does, and arms the friend's IPv4
// for ARM_SECONDS. The first connection from that address uses the arming up; a connection with none is closed at once.
//
// Limits, in memory only (no address is logged or stored; the maps go with their time window):
// - arming: ARMS_PER_ADDRESS calls and ARM_FAILS_PER_ADDRESS failures (an unknown code, a game that does not take PC
//   friends, a wrong password) per address in ARM_WINDOW_MS: a code guess limit. One arming per address at a time.
// - connections: CONNS_PER_ADDRESS open and CONN_RATE_PER_ADDRESS a minute per address, MAX_CONNS in all.
// - a connection: the PROXY header within PROXY_MS (Fly's proxy_proto handler gives the friend's address), at most
//   PENDING_BYTES before the relay takes it, IDLE_MS with no byte either way, and the original's framing (a 4-byte
//   little-endian length of 1 to 49,999, Network::send_packet 0x77ac30: 0 or less is an error box at 0x77ac43, 50,000
//   or more is dropped at 0x77acb4). A malformed length ends the connection.
import net from 'node:net';
import { createRequire } from 'node:module';

const WebSocket = createRequire(import.meta.url)('ws');

export const PC_PORT = 6667;                          // the original's port, UDP and TCP (section 2)
export const ARM_SECONDS = 120;
export const ARM_WINDOW_MS = 10 * 60 * 1000;
export const ARMS_PER_ADDRESS = 10;
export const ARM_FAILS_PER_ADDRESS = 5;
export const MAX_ADDRESSES = 20000;                   // addresses with a count or an arming; past it, new ones are refused
export const CONNS_PER_ADDRESS = 3;
export const CONN_RATE_PER_ADDRESS = 10;
export const MAX_CONNS = 300;
export const PROXY_MS = 5000;
export const PROXY_LINE_MAX = 107;                    // the PROXY protocol v1 line, CRLF included
export const PENDING_BYTES = 64 * 1024;
export const TO_GAME_QUEUE = 4 * 1024 * 1024;        // a game that does not read this much is ended (relay.c, 4 MiB)
export const IDLE_MS = 5 * 60 * 1000;                 // the game sends a keepalive after 30 s with no screen (0x7fe212)
export const MAX_PACKET = 50000;

// The address as the PC game connects from it: an IPv4 address in dotted text, or null (IPv6 cannot be the game's).
export function ipv4Of(address) {
  const a = String(address ?? '').replace(/^::ffff:/i, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(a);
  if (!m || m.slice(1).some((p) => Number(p) > 255 || (p.length > 1 && p[0] === '0'))) return null;
  return a;
}

// The PROXY protocol v1 line (haproxy.org proxy-protocol.txt, 2.1): "PROXY TCP4 <src> <dst> <sport> <dport>\r\n".
// Returns { wait: true } until the line is whole, { error } for anything else, or { address, rest }.
export function parseProxyV1(buf) {
  const end = buf.indexOf('\r\n');
  if (end < 0) return buf.length >= PROXY_LINE_MAX || (buf.length >= 6 && buf.subarray(0, 6).toString('latin1') !== 'PROXY ') ? { error: 'proxy' } : { wait: true };
  if (end + 2 > PROXY_LINE_MAX) return { error: 'proxy' };
  const p = buf.subarray(0, end).toString('latin1').split(' ');
  const port = (s) => /^\d{1,5}$/.test(s) && Number(s) <= 65535 && !(s.length > 1 && s[0] === '0');
  if (p.length !== 6 || p[0] !== 'PROXY' || p[1] !== 'TCP4' || !ipv4Of(p[2]) || !ipv4Of(p[3]) || !port(p[4]) || !port(p[5])) return { error: 'proxy' };
  return { address: p[2], rest: buf.subarray(end + 2) };
}

// The original's TCP framing, one connection's stream from the game: push() gives the whole packets (length and body,
// as the relay passes them on), or throws on a malformed length.
export class FrameReader {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    while (this.buf.length >= 4) {
      const n = this.buf.readInt32LE(0);
      if (n <= 0 || n >= MAX_PACKET) throw new Error('malformed');
      if (this.buf.length < 4 + n) break;
      out.push(this.buf.subarray(0, 4 + n));
      this.buf = this.buf.subarray(4 + n);
    }
    return out;
  }
}

// ticket(code): a plain ticket for the game (online.mjs), or null when the game is gone or takes no PC friends now.
// relayUrl(): the relay's own WebSocket address (ws://127.0.0.1:<port>). proxyProto: read the PROXY line first (on Fly).
// idleMs, proxyMs, maxConns, connRate: the limits above (tests give smaller ones).
export function createPcBridge({ ticket, relayUrl, now = () => Date.now(), proxyProto = false, log = () => {},
  idleMs = IDLE_MS, proxyMs = PROXY_MS, maxConns = MAX_CONNS, connRate = CONN_RATE_PER_ADDRESS }) {
  const arms = new Map();                             // address -> { code, until }
  const counts = new Map();                           // address -> { since, arms, fails, minute, conns, open }
  let open = 0;

  const countOf = (a, make = true) => {
    const t = now();
    let c = counts.get(a);
    if (c && t - c.since >= ARM_WINDOW_MS && !c.open) { counts.delete(a); c = undefined; }
    if (!c && make) {
      if (counts.size >= MAX_ADDRESSES) prune();
      if (counts.size >= MAX_ADDRESSES) return null;
      c = { since: t, arms: 0, fails: 0, minute: t, conns: 0, open: 0 };
      counts.set(a, c);
    }
    return c ?? null;
  };
  function prune() {
    const t = now();
    for (const [a, r] of arms) if (r.until <= t) arms.delete(a);
    for (const [a, c] of counts) if (t - c.since >= ARM_WINDOW_MS && !c.open) counts.delete(a);
  }

  // --- Arming (online.mjs calls these around its own checks) ---
  // Whether this address may try an arming now; counts the try.
  function mayArm(address) {
    const c = countOf(address);
    if (!c) return false;
    c.arms++;
    return c.arms <= ARMS_PER_ADDRESS && c.fails < ARM_FAILS_PER_ADDRESS;
  }
  function armFailed(address) { const c = countOf(address); if (c) c.fails++; }
  // Arms the address for the game: false when it is armed for another game now (one at a time, review C128).
  function arm(address, code) {
    const t = now(), r = arms.get(address);
    if (r && r.until > t && r.code !== code) return false;
    if (!r && arms.size >= MAX_ADDRESSES) { prune(); if (arms.size >= MAX_ADDRESSES) return false; }
    arms.set(address, { code, until: t + ARM_SECONDS * 1000 });
    return true;
  }
  function takeArm(address) {
    const r = arms.get(address);
    arms.delete(address);
    return r && r.until > now() ? r.code : null;
  }

  // --- The game's connections ---
  const server = net.createServer({ pauseOnConnect: false }, (sock) => {
    sock.on('error', () => {});
    sock.setNoDelay(true);
    if (open >= maxConns) { sock.destroy(); return; }
    open++;
    let address = null, counted = null, ws = null, ended = false, idle = null;
    const reader = new FrameReader();
    let head = Buffer.alloc(0), pending = [], pendingBytes = 0;
    const end = () => {
      if (ended) return;
      ended = true;
      open--;
      if (counted) counted.open--;
      clearTimeout(idle);
      clearTimeout(proxyTimer);
      sock.destroy();
      if (ws) { try { ws.readyState === WebSocket.CONNECTING ? ws.terminate() : ws.close(1000); } catch { /* closed */ } }
    };
    const touch = () => { clearTimeout(idle); idle = setTimeout(end, idleMs); };
    const proxyTimer = proxyProto ? setTimeout(end, proxyMs) : null;
    touch();
    sock.on('close', end);

    function start(a, rest) {
      clearTimeout(proxyTimer);
      address = ipv4Of(a);
      // An address with no arming leaves no record (C192): it is closed before anything is counted for it.
      if (!address || !arms.has(address)) return end();
      const c = countOf(address);
      if (!c) return end();
      const t = now();
      if (t - c.minute >= 60000) c.minute = t, c.conns = 0;
      c.conns++;
      if (c.conns > connRate || c.open >= CONNS_PER_ADDRESS) return end();
      c.open++;
      counted = c;
      const code = takeArm(address);                  // no arming: closed at once (C128)
      const tk = code && ticket(code);
      if (!tk) return end();
      ws = new WebSocket(`${relayUrl()}/v1/games/${code}/relay?role=manager&ticket=${encodeURIComponent(tk)}`,
        { headers: { 'fly-client-ip': address }, maxPayload: 2 * 1024 * 1024 });
      ws.on('open', () => {
        if (ended) return;
        for (const p of pending) ws.send(p);
        pending = [], pendingBytes = 0;
        log('online pc: a game joined');
      });
      ws.on('message', (data, binary) => {
        if (!binary || ended) return;                 // away, back, reload: the game has no screen for them
        touch();
        if (sock.writableLength > TO_GAME_QUEUE) return end();
        sock.write(data);
      });
      ws.on('close', end);
      ws.on('error', end);
      if (rest.length) fromGame(rest);
    }
    function fromGame(chunk) {
      let packets;
      try { packets = reader.push(chunk); } catch { return end(); }   // a malformed length: dropped
      for (const p of packets) {
        if (ws.readyState === WebSocket.OPEN) ws.send(p);
        else if ((pendingBytes += p.length) > PENDING_BYTES) return end();
        else pending.push(p);
      }
      if (reader.buf.length > PENDING_BYTES + MAX_PACKET) end();
    }
    sock.on('data', (d) => {
      if (ended) return;
      touch();
      if (ws) return fromGame(d);
      head = Buffer.concat([head, d]);
      const p = parseProxyV1(head);
      if (p.error) return end();
      if (!p.wait) start(p.address, p.rest);
    });
    if (!proxyProto) start(sock.remoteAddress, Buffer.alloc(0));
  });
  server.maxConnections = maxConns + 10;
  const timer = setInterval(prune, 30000);
  timer.unref();

  return {
    server, mayArm, armFailed, arm,
    close() { clearInterval(timer); server.close(); },
    // Test hooks: counts only, no address.
    counts: () => ({ arms: arms.size, addresses: counts.size, open }),
  };
}
