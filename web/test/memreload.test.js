// The automatic reload after the engine's memory was refused at the start (memreload.js): once per failure, no loop,
// never while a save is being written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RELOAD_KEY, reloadOnce, takeReloadNote } from '../memreload.js';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const run = (o) => {
  const logs = [];
  let reloads = 0;
  return reloadOnce({ log: (l) => logs.push(l), reload: () => { reloads++; }, sleep: async () => {}, ...o })
    .then((r) => ({ r, logs, reloads: () => reloads }));
};

test('a first refusal reloads once and leaves the note', async () => {
  const s = store();
  const { r, logs, reloads } = await run({ reloaded: false, storage: s, now: () => 1000 });
  assert.equal(r, true);
  assert.equal(reloads(), 1);
  assert.equal(s.getItem(RELOAD_KEY), '1000');
  assert.match(logs.at(-1), /loads again by itself, once/);
});

test('the load that comes back takes the note off, and a refusal there shows the box (no loop)', async () => {
  const s = store();
  let page = 0;
  // Simulates loads of a tab whose engine is refused every time: each load takes the note, then the refusal decides.
  const load = async () => {
    page++;
    const note = takeReloadNote(s, 5000);
    const { r } = await run({ reloaded: note.reloaded, storage: s, now: () => 4000 });
    return { note, r };
  };
  const first = await load();
  assert.deepEqual([first.note.reloaded, first.r], [false, true]);
  const second = await load();
  assert.deepEqual([second.note, second.r], [{ reloaded: true, ago: 1000 }, false]);   // the box
  assert.equal(s.getItem(RELOAD_KEY), null);           // nothing left: the tab is as before the failure
  assert.equal(page, 2);
});

test('the note holds for one load only', () => {
  const s = store();
  s.setItem(RELOAD_KEY, '10');
  assert.equal(takeReloadNote(s, 30).reloaded, true);
  assert.deepEqual(takeReloadNote(s, 40), { reloaded: false, ago: null });
});

test('a note that is no time still counts as a reload', () => {
  const s = store();
  s.setItem(RELOAD_KEY, 'x');
  assert.deepEqual(takeReloadNote(s), { reloaded: true, ago: null });
});

test('no storage, or one that does not keep the note: no reload', async () => {
  for (const storage of [null, { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => {} }]) {
    const { r, reloads, logs } = await run({ reloaded: false, storage });
    assert.equal(r, false);
    assert.equal(reloads(), 0);
    assert.match(logs.at(-1), /keeps no note/);
  }
  assert.deepEqual(takeReloadNote(null), { reloaded: false, ago: null });
  assert.deepEqual(takeReloadNote({ getItem: () => { throw new Error('denied'); } }), { reloaded: false, ago: null });
});

test('a save being written: the reload waits for it to end', async () => {
  const s = store();
  let writing = 3, t = 0;
  const { r, reloads, logs } = await run({ reloaded: false, storage: s, now: () => t,
    saving: () => writing > 0, sleep: async (ms) => { t += ms; writing--; } });
  assert.equal(r, true);
  assert.equal(writing, 0);                            // reloaded only once the write ended
  assert.equal(reloads(), 1);
  assert.ok(logs.some((l) => /waits for it/.test(l)));
});

test('a save still being written after the wait: no reload, and no note left', async () => {
  const s = store();
  let t = 0;
  const { r, reloads, logs } = await run({ reloaded: false, storage: s, now: () => t, waitMs: 1000, pollMs: 250,
    saving: () => true, sleep: async (ms) => { t += ms; } });
  assert.equal(r, false);
  assert.equal(reloads(), 0);
  assert.equal(s.getItem(RELOAD_KEY), null);
  assert.match(logs.at(-1), /still being written after 1 s: no automatic reload/);
});

test('the automatic reload itself: no reload, the box', async () => {
  const s = store();
  const { r, reloads, logs } = await run({ reloaded: true, storage: s, saving: () => { throw new Error('not asked'); } });
  assert.equal(r, false);
  assert.equal(reloads(), 0);
  assert.equal(s.getItem(RELOAD_KEY), null);
  assert.match(logs[0], /after the automatic reload too/);
});

// Review finding (move card): a load that shows the move's result (what moved, what did not) must not reload by
// itself, or the card and its list of files that did not move are gone for good. The box comes over the card.
test('a load that shows a result the player must read: no reload, no note left', async () => {
  const s = store();
  const { r, reloads, logs } = await run({ reloaded: false, storage: s, keep: () => 'the move\'s result' });
  assert.equal(r, false);
  assert.equal(reloads(), 0);
  assert.equal(s.getItem(RELOAD_KEY), null);
  assert.match(logs.at(-1), /the page shows the move's result: no automatic reload/);
});
