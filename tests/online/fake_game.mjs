// The parts the end-to-end tests of a friend on the standard PC game share (link_e2e.mjs: CM01/02.app Link;
// pc_e2e.mjs: joining by address, web/onlinepc.mjs), so that both bridges meet the same game and the same host.
//
// - game(port, address): a fake standard 3.9.68 game's TCP connection: a packet is a 4-byte little-endian length sent
//   one byte at a time, then the body (Network::send_packet 0x77ac30, docs/research/2026-10-27-network-code-reading.md,
//   section 3); it reads whole packets back.
// - host(base, code, token): the relay's host side (one channel byte, then the stream), with resume (a phone host), as
//   the browser host speaks it (web/online.js); it answers an open channel with "SCREEN 1" and a click with a screen.
import net from 'node:net';
import { createRequire } from 'node:module';

const WebSocket = createRequire(new URL('../../web/package.json', import.meta.url))('ws');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(what, f, ms = 8000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (f()) return;
  throw new Error(`timed out: ${what}`);
}
export const pkt = (body) => { const b = Buffer.from(body); const h = Buffer.alloc(4); h.writeUInt32LE(b.length); return Buffer.concat([h, b]); };
export const REQ = Buffer.from('CM3 LIST SERVER REQ\0', 'latin1');

export function host(base, code, token) {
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

export function game(tcpPort, address = '127.0.0.1') {
  const g = { packets: [], buf: Buffer.alloc(0), ended: false };
  g.connect = () => new Promise((resolve, reject) => {
    g.sock = net.connect(tcpPort, address, resolve);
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
