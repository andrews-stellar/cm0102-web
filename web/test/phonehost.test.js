// Hosting from a phone (phonehost.js, features.js online-phone-host; docs/research/2026-12-14-browser-online-play.md,
// section 10): which device is a phone, the gate, the screen wake lock, the save when the host leaves the page, and the
// relay connection that comes back at once when the page is in view again (online.js wake).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOnline as createRelay } from '../online.mjs';
import { signPass } from '../onlinepass.mjs';
import { createOnline, STATE, RJ } from '../online.js';
import { createPhoneHost, phoneKind, SAVE_EVERY_MS } from '../phonehost.js';
import { hostAccess } from '../onlineui.js';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
};

test('a phone is an iPhone, an iPad (also one that says Mac) or an Android device; the rest are PCs', () => {
  assert.equal(phoneKind(UA.iphone, 5), 'iPhone');
  assert.equal(phoneKind(UA.ipad, 5), 'iPad');
  assert.equal(phoneKind(UA.android, 5), 'Android');
  assert.equal(phoneKind(UA.windows, 0), null);
  assert.equal(phoneKind(UA.mac, 0), null);
  assert.equal(phoneKind('', 0), null);
});

const LATER = new Date(Date.now() + 5 * 86400e3).toISOString().slice(0, 10);
const me = (level, features, legend = false) => ({ user: { level }, early: { legend, features } });
test('a phone hosts only where online-phone-host is on for the player; a PC as before', () => {
  const bothEarly = { 'online-play': LATER, 'online-phone-host': LATER };
  assert.equal(hostAccess(me('legend', bothEarly, true), 'online-play', 'iPhone'), 'ok');
  assert.equal(hostAccess(me('squad', { 'online-phone-host': LATER }), 'online-play', 'iPhone'), 'phone-locked');
  assert.equal(hostAccess(me('squad', { 'online-phone-host': LATER }), 'online-play', null), 'ok');      // a PC
  assert.equal(hostAccess(me('squad', {}), 'online-play', 'Android'), 'ok');                             // both open
  assert.equal(hostAccess(me('free', { 'online-phone-host': LATER }), 'online-play', 'iPhone'), 'members');
  assert.equal(hostAccess(me('squad', bothEarly), 'online-play', 'iPhone'), 'locked');                 // online-play's own
});

// A page's document, with its visibility.
function fakeDoc() {
  const fns = [];
  return { hidden: false, addEventListener: (n, f) => fns.push(f), removeEventListener() {},
    set(h) { this.hidden = h; for (const f of fns) f(); } };
}
function fakeOnline(state = 2) {
  const o = { state, asks: 0, wakes: 0, pending: false };
  return Object.assign(o, { hostInfo: () => ({ state: o.state }), askSave() { o.asks++; o.pending = true; },
    takeSaveAsk() { const a = o.pending; o.pending = false; return a; }, wake() { o.wakes++; } });
}
function fakeLock() {
  const l = { requests: 0, refuse: false, held: null };
  l.request = async () => {
    l.requests++;
    if (l.refuse) throw Object.assign(new Error('no'), { name: 'NotAllowedError' });
    const fns = [];
    l.held = { addEventListener: (n, f) => fns.push(f), release() { l.held = null; for (const f of fns) f(); } };
    return l.held;
  };
  return l;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('while a phone hosts: the screen stays on, and the lock is asked again when the page is back in view', async () => {
  const doc = fakeDoc(), online = fakeOnline(), wakeLock = fakeLock();
  const p = createPhoneHost({ online, kind: 'Android', wakeLock, doc });
  p.tick();
  await tick();
  assert.equal(wakeLock.requests, 1);
  assert.ok(wakeLock.held);
  assert.match(p.lines()[0], /Keep this page open; switching apps pauses the game for your friends/);
  assert.ok(!p.lines().some((l) => /Auto-Lock|Screen timeout/.test(l)));
  doc.set(true);
  wakeLock.held.release();                                   // the browser lets it go when the page is hidden
  doc.set(false);
  await tick();
  assert.equal(wakeLock.requests, 2);
  assert.equal(online.wakes, 1, 'the relay connection is asked back at once');
  online.state = 0;                                          // the game closed: the lock goes
  p.tick();
  assert.equal(wakeLock.held, null);
  assert.deepEqual(p.lines(), []);
});

test('no wake lock: an iPhone is told to set Auto-Lock to Never, an Android phone its Screen timeout', async () => {
  for (const [kind, wakeLock, line] of [['iPhone', undefined, /Auto-Lock to Never.*Display & Brightness/], ['Android', Object.assign(fakeLock(), { refuse: true }), /Screen timeout/]]) {
    const changed = [];
    const p = createPhoneHost({ online: fakeOnline(), kind, wakeLock, doc: fakeDoc(), onChange: () => changed.push(1) });
    p.tick();
    await tick();
    assert.ok(p.lines().some((l) => line.test(l)), `${kind}: ${p.lines().join(' | ')}`);
    assert.ok(changed.length, 'the tab draws again');
  }
});

test('the host leaves the page: one save asked; back with no answer, the ask is taken back and the host reminded', async () => {
  const doc = fakeDoc(), online = fakeOnline(), toasts = [];
  let t = 1e6;
  const p = createPhoneHost({ online, kind: 'iPhone', doc, wakeLock: fakeLock(), toast: (x) => toasts.push(x), now: () => t });
  doc.set(true);
  assert.equal(online.asks, 1);
  doc.set(false);                                            // the engine was in the middle of a day: no answer
  assert.equal(online.pending, false, 'no save in the middle of play after the host is back');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /could not be saved when you left the page/);
  t += 1000;
  doc.set(true);                                             // again soon: no second save
  doc.set(false);
  assert.equal(online.asks, 1);
  t += SAVE_EVERY_MS;
  doc.set(true);
  assert.equal(online.asks, 2);
  online.pending = false;
  p.saved(true);                                             // the engine saved at its screen loop
  doc.set(false);
  assert.equal(toasts.length, 1, 'a saved game: no reminder');
  online.state = 0;                                          // not hosting: nothing asked
  t += SAVE_EVERY_MS;
  doc.set(true);
  assert.equal(online.asks, 2);
});

test('a PC is no phone: no lock, no lines, no save on leaving', async () => {
  const doc = fakeDoc(), online = fakeOnline(), wakeLock = fakeLock();
  const p = createPhoneHost({ online, kind: null, wakeLock, doc });
  p.tick();
  doc.set(true);
  doc.set(false);
  await tick();
  assert.equal(wakeLock.requests, 0);
  assert.equal(online.asks, 0);
  assert.deepEqual(p.lines(), []);
});

test('online.js: the engine takes a save ask once, and its answer reaches the page', () => {
  const o = createOnline({});
  const answers = [];
  o.configure({ onSaved: (ok) => answers.push(ok) });
  assert.equal(o.takeSaveAsk(), false);
  o.askSave();
  assert.equal(o.takeSaveAsk(), true);
  assert.equal(o.takeSaveAsk(), false);
  o.hostSaved(1);
  assert.deepEqual(answers, [true]);
});

// ---- the relay connection back at once (online.js wake), against the real relay ----
const SECRET = 'a-test-secret-of-some-length';
const until = async (f, ms = 3000) => { const end = Date.now() + ms; let v; while (!(v = f()) && Date.now() < end) await new Promise((r) => setTimeout(r, 5)); assert.ok(v); };
const game = () => JSON.stringify({ gameId: 'save-web-0001', name: 'Sunday League', hostName: 'PC-1234abcd', version: 'r100',
  database: '3.9.68', season: 2001, day: '2001-07-14', humanClubs: ['Arsenal'], awayClubs: [], freeSeats: 15, managersOnline: 1, pingMs: 0 });
const bytes = (...b) => new Uint8Array(b);
const readAll = (p, link) => { const b = p.linkRecv(link, 1 << 20, false); return b ? [...b] : b; };
// The page's own waits of a second and more (the reconnect's 1, 2, 4 … 30 s) take a minute here, so only wake brings
// the host back in the test's time.
const slowRetries = (f, ms, ...a) => setTimeout(f, ms >= 1000 ? ms * 60 : ms, ...a);

async function setup(hostOpts = {}) {
  const relay = createRelay({ secret: SECRET, origins: [], trustProxy: false, log: () => {} });
  await new Promise((r) => relay.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${relay.server.address().port}`;
  const pages = [];
  const page = (o = {}) => {
    const p = createOnline({ base, version: 'r100', hostPass: async () => signPass(SECRET, 'g1'), ...o });
    p.configure({ enabled: true });
    pages.push(p);
    return p;
  };
  const h = page({ setTimeout: slowRetries, ...hostOpts });
  h.lobbyHost(game());
  await until(() => h.lobbyState().state === STATE.OPEN);
  const { code, token } = h.lobbyState();
  h.relayHost(code, token);
  const j = page();
  await new Promise((r) => setTimeout(r, 100));
  const id = j.joinStart(code, 'r100', 'Sam', '');
  let js;
  await until(() => (js = j.joinState(id)).state >= 0);
  assert.equal(js.state, RJ.OK);
  let tk;
  await until(() => (tk = h.relayTake()));
  return { h, j, hostLink: tk.link, joinLink: js.link, stop: () => { for (const p of pages) p.stop(); relay.close(); } };
}

test('back on the page: a broken host connection comes back at once, and play goes on with nothing lost', async () => {
  const s = await setup();
  try {
    const { h, j, hostLink, joinLink } = s;
    h._breakHost();                                          // the phone switched apps: its connection went
    await until(() => j.hostAway(), 3000);
    h.linkSend(hostLink, bytes(7, 8));                       // kept by the page
    j.linkSend(joinLink, bytes(9));                          // held by the relay
    await new Promise((r) => setTimeout(r, 1500));
    assert.ok(j.hostAway(), 'without wake, the next try is a minute away here');
    h.wake();
    await until(() => !j.hostAway(), 3000);
    await until(() => h.linkAvail(hostLink) === 1 && j.linkAvail(joinLink) === 2);
    assert.deepEqual(readAll(h, hostLink), [9]);
    assert.deepEqual(readAll(j, joinLink), [7, 8]);
  } finally { s.stop(); }
});

test('back on the page: a connection that died while the page was frozen (no pong) is let go and resumed', async () => {
  // A WebSocket that goes deaf and dumb, as one a phone kept through a frozen page: nothing goes out, nothing comes in.
  let deaf = false;
  class Zombie extends WebSocket {
    send(d) { if (!deaf) super.send(d); }
    set onmessage(f) { super.onmessage = (e) => { if (!deaf) f(e); }; }
    get onmessage() { return super.onmessage; }
  }
  const s = await setup({ WebSocket: Zombie, wakePongMs: 300 });
  try {
    const { h, j, hostLink, joinLink } = s;
    deaf = true;
    h.linkSend(hostLink, bytes(1, 2, 3));                    // into the dead socket: the relay never gets them
    await new Promise((r) => setTimeout(r, 200));
    h.wake();                                                // its ping goes nowhere, so no pong comes
    deaf = false;                                            // the next socket works
    await until(() => j.linkAvail(joinLink) === 3, 4000);
    assert.deepEqual(readAll(j, joinLink), [1, 2, 3], 'sent again from the page\'s 256 KB');
    j.linkSend(joinLink, bytes(4));
    await until(() => h.linkAvail(hostLink) === 1);
    assert.deepEqual(readAll(h, hostLink), [4]);
  } finally { s.stop(); }
});

// C156 (the owner's finding): a lock the browser grants after hosting ended is let go at once, and nothing is kept.
test('a wake lock that arrives after the game ended is released at once', async () => {
  const doc = fakeDoc(), online = fakeOnline();
  let grant;
  const released = [];
  const wakeLock = { request: () => new Promise((r) => { grant = () => r({ addEventListener() {}, release() { released.push(1); } }); }) };
  const p = createPhoneHost({ online, kind: 'Android', wakeLock, doc });
  p.tick();                                                  // hosting: the request is pending
  online.state = 0;                                          // the host ends the game before the browser answers
  p.tick();
  grant();
  await tick();
  assert.equal(released.length, 1, 'the late lock is released');
  assert.equal(p.state.lock, null, 'nothing is kept');
});

test('a wake lock asked again on return, that arrives after the page was hidden again, is released', async () => {
  const doc = fakeDoc(), online = fakeOnline();
  let grant;
  const released = [];
  const wakeLock = { request: () => new Promise((r) => { grant = () => r({ addEventListener() {}, release() { released.push(1); } }); }) };
  const p = createPhoneHost({ online, kind: 'Android', wakeLock, doc });
  doc.set(true);
  doc.set(false);                                            // back in view: the request is pending
  doc.set(true);                                             // hidden again before the browser answers
  grant();
  await tick();
  assert.equal(released.length, 1);
  assert.equal(p.state.lock, null);
});

test('a wake lock that arrives after stop() is released', async () => {
  let grant;
  const released = [];
  const wakeLock = { request: () => new Promise((r) => { grant = () => r({ addEventListener() {}, release() { released.push(1); } }); }) };
  const p = createPhoneHost({ online: fakeOnline(), kind: 'iPhone', wakeLock, doc: fakeDoc() });
  p.tick();
  p.stop();                                                  // the page ends while the request is pending
  grant();
  await tick();
  assert.equal(released.length, 1);
  assert.equal(p.state.lock, null);
});

// C157: hidden and back while the request is pending: the late lock goes, and a new one is asked, so the host keeps one.
test('hidden and back while the request is pending: the host still ends with a lock', async () => {
  const doc = fakeDoc(), online = fakeOnline();
  const grants = [];
  let held = null;
  const wakeLock = { requests: 0, request() {
    this.requests++;
    return new Promise((r) => grants.push(() => { const l = { addEventListener() {}, release() { if (held === l) held = null; } }; held = l; r(l); }));
  } };
  const p = createPhoneHost({ online, kind: 'Android', wakeLock, doc });
  p.tick();                                                  // hosting: the first request is pending
  doc.set(true);                                             // hidden
  doc.set(false);                                            // back, the first request still pending
  grants.shift()();                                          // the late lock: let go
  await tick(); await tick();
  assert.equal(wakeLock.requests, 2, 'asked again');
  grants.shift()();
  await tick();
  assert.ok(p.state.lock, 'a lock is held');
  assert.ok(!p.lines().some((l) => /Auto-Lock|Screen timeout/.test(l)));
});
