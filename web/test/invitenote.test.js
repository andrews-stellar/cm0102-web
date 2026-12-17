// A friend's invite (?join=<code>, ?via=open) is used once (the owner, 17 December 2026: an old invite came back on
// every later load of an app window, "Unable To Join"). invitenote.js: the address loses it, a note in the tab's
// storage carries it over a restart before the engine has taken it, and the hop passes it on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVITE_KEY, INVITE_MS, LIVE_MS, takeInvite, inviteTaken, inviteForget, joinWatcher, pendingInvite, wayBack, withInvite, withBack } from '../invitenote.js';

const store = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };

test('the address loses join and via, and keeps the rest of the query', () => {
  const s = store();
  const r = takeInvite({ search: '?lang=de&join=6ygsz9ab&via=open&engine=jspi', storage: s, now: 1000 });
  assert.deepEqual([r.code, r.open], ['6YGSZ9AB', true]);
  assert.equal(r.search, '?lang=de&engine=jspi');
  assert.equal(r.changed, true);
  assert.equal(takeInvite({ search: '?join=ABCDEFGH', storage: store(), now: 1 }).search, '');
});

test('a later load without the parameter does not invite once the engine took the invite', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  inviteTaken(s, 1500);
  const r = takeInvite({ search: '', storage: s, now: 2000 });
  assert.equal(r.code, '');
  assert.equal(r.changed, false);
});

// The owner, 17 December 2026: "It's ok to load online if it was the last one, but give ability to select not online".
test('a reload during a live joined game offers the way back once, and never jumps', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB&via=open', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  const tick = joinWatcher({ storage: s, live: () => '6YGSZ9AB', leaving: () => false });
  tick(60000);                                         // the game runs: the note follows it
  const r = takeInvite({ search: '', storage: s, now: 60000 + LIVE_MS - 1 });
  assert.equal(r.code, '', 'no invite: the page does not walk to the game');
  assert.deepEqual(r.back, { code: '6YGSZ9AB', open: true });
  // Not now, or anything else: the next load offers nothing.
  assert.equal(takeInvite({ search: '', storage: s, now: 61000 }).back, null);
});

test('the way back lasts only while the game is live', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  assert.equal(takeInvite({ search: '', storage: s, now: 2000 + LIVE_MS }).back, null, 'never connected (no longer in the list): gone');
  assert.equal(s.getItem(INVITE_KEY), null);
});

test('the joined game ends (host left, game over, the player loads a save): the note goes', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  let code = '6YGSZ9AB';
  const tick = joinWatcher({ storage: s, live: () => code, leaving: () => false });
  tick(3000);
  code = '';
  tick(4000);
  assert.equal(s.getItem(INVITE_KEY), null);
  assert.equal(takeInvite({ search: '', storage: s, now: 5000 }).back, null);
});

test('the page leaving (a reload) keeps the note: the sockets close as it goes', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  let code = '6YGSZ9AB', gone = false;
  const tick = joinWatcher({ storage: s, live: () => code, leaving: () => gone });
  tick(3000);
  code = ''; gone = true;
  tick(4000);
  assert.deepEqual(takeInvite({ search: '', storage: s, now: 5000 }).back, { code: '6YGSZ9AB', open: false });
});

test('before the take, a watcher with no live game leaves a fresh invite alone', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  joinWatcher({ storage: s, live: () => '', leaving: () => false })(2000);
  assert.equal(takeInvite({ search: '', storage: s, now: 3000 }).code, '6YGSZ9AB');
});

test('inviteForget: the game is gone (no longer in the list): no way back', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  inviteForget(s);
  assert.equal(takeInvite({ search: '', storage: s, now: 3000 }).back, null);
});

test('an old note never brings an invite back', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB', storage: s, now: 1000 });
  assert.equal(takeInvite({ search: '', storage: s, now: 1000 + INVITE_MS + 1 }).code, '');
  assert.equal(s.getItem(INVITE_KEY), null, 'the stale note is taken off');
  assert.equal(takeInvite({ search: '', storage: store(), now: 1 }).code, '', 'no note, no invite');
  s.setItem(INVITE_KEY, 'not json');
  assert.equal(takeInvite({ search: '', storage: s, now: 1 }).code, '');
});

test('a restart before the engine took the invite keeps it (memory reload, stale reload)', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB&via=open', storage: s, now: 1000 });
  const r = takeInvite({ search: '?lang=fr', storage: s, now: 5000 });
  assert.deepEqual([r.code, r.open, r.search, r.changed], ['6YGSZ9AB', true, '?lang=fr', false]);
});

test('the hop keeps a fresh invite once', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB&via=open', storage: s, now: 1000 });
  const to = new URL(withInvite('https://other.example/hop?x=1', pendingInvite(s, 2000)));
  assert.equal(to.searchParams.get('join'), '6YGSZ9AB');
  assert.equal(to.searchParams.get('via'), 'open');
  assert.equal(to.searchParams.get('x'), '1');
  // Back from the hop: read from the address again, then used: no more.
  const back = takeInvite({ search: to.search, storage: s, now: 3000 });
  assert.equal(back.code, '6YGSZ9AB');
  inviteTaken(s, 3500);
  assert.equal(pendingInvite(s, 4000), null, 'a taken invite is not passed on');
  assert.equal(withInvite('https://other.example/hop?x=1', pendingInvite(s, 4000)), 'https://other.example/hop?x=1');
});

test('no storage: the invite of the address still works, and nothing throws', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const r = takeInvite({ search: '?join=6YGSZ9AB', storage: bad, now: 1 });
  assert.equal(r.code, '6YGSZ9AB');
  assert.equal(r.search, '');
  assert.equal(takeInvite({ search: '', storage: null, now: 1 }).code, '');
  inviteTaken(bad, 1);
  inviteForget(bad);
  joinWatcher({ storage: bad, live: () => 'ABCDEFGH', leaving: () => false })(1);
  assert.equal(pendingInvite(bad, 1), null);
});

test('a code that is not a game code is not an invite, but leaves the address too', () => {
  const s = store();
  const r = takeInvite({ search: '?join=nope&via=open', storage: s, now: 1 });
  assert.equal(r.code, '');
  assert.equal(r.search, '');
  assert.equal(s.getItem(INVITE_KEY), null);
});

// C191: the page's own restarts mid-game (out of memory: Start again through the hop, Open in a new tab) offer the way
// back too. A same-tab reload has the note; the hop's other site and a noopener tab do not: the address carries it.
test('the hop and a new tab carry the way back in their address, and the page offers it, once', () => {
  const s = store();
  takeInvite({ search: '?join=6YGSZ9AB&via=open', storage: s, now: 1000 });
  inviteTaken(s, 2000);
  assert.equal(pendingInvite(s, 3000), null, 'no invite to walk to');
  const to = new URL(withBack(withInvite('https://other.example/hop?x=1', pendingInvite(s, 3000)), wayBack(s, 3000)));
  assert.equal(to.searchParams.get('join'), null, 'never a join: the restart must not walk to the game');
  assert.equal(to.searchParams.get('back'), '6YGSZ9AB');
  assert.equal(to.searchParams.get('via'), 'open');
  const fresh = store();                                 // a new tab: none of this tab's storage
  const r = takeInvite({ search: to.search, storage: fresh, now: 4000 });
  assert.deepEqual([r.code, r.back, r.search, r.changed], ['', { code: '6YGSZ9AB', open: true }, '?x=1', true]);
  assert.equal(takeInvite({ search: '?x=1', storage: fresh, now: 5000 }).back, null, 'offered once');
  // The same tab back from the hop: its old note goes too.
  assert.deepEqual(takeInvite({ search: to.search, storage: s, now: 4000 }).back, { code: '6YGSZ9AB', open: true });
  assert.equal(s.getItem(INVITE_KEY), null);
  assert.equal(wayBack(s, 5000), null);
  assert.equal(withBack('https://x.example/', null), 'https://x.example/');
  assert.equal(takeInvite({ search: '?back=nope', storage: store(), now: 1 }).back, null, 'not a code: nothing, but out of the address');
});
