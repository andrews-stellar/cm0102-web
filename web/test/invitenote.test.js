// A friend's invite (?join=<code>, ?via=open) is used once (the owner, 17 December 2026: an old invite came back on
// every later load of an app window, "Unable To Join"). invitenote.js: the address loses it, a note in the tab's
// storage carries it over a restart before the engine has taken it, and the hop passes it on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVITE_KEY, INVITE_MS, takeInvite, inviteTaken, pendingInvite, withInvite } from '../invitenote.js';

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
  inviteTaken(s);
  const r = takeInvite({ search: '', storage: s, now: 2000 });
  assert.equal(r.code, '');
  assert.equal(r.changed, false);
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
  inviteTaken(s);
  assert.equal(pendingInvite(s, 4000), null);
  assert.equal(withInvite('https://other.example/hop?x=1', pendingInvite(s, 4000)), 'https://other.example/hop?x=1');
});

test('no storage: the invite of the address still works, and nothing throws', () => {
  const bad = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
  const r = takeInvite({ search: '?join=6YGSZ9AB', storage: bad, now: 1 });
  assert.equal(r.code, '6YGSZ9AB');
  assert.equal(r.search, '');
  assert.equal(takeInvite({ search: '', storage: null, now: 1 }).code, '');
  inviteTaken(bad);
  assert.equal(pendingInvite(bad, 1), null);
});

test('a code that is not a game code is not an invite, but leaves the address too', () => {
  const s = store();
  const r = takeInvite({ search: '?join=nope&via=open', storage: s, now: 1 });
  assert.equal(r.code, '');
  assert.equal(r.search, '');
  assert.equal(s.getItem(INVITE_KEY), null);
});
