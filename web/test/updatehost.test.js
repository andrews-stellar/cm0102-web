// The bar's New version button (release.js, loader.js) while this tab hosts an online game: reloading ends the game for
// the friends in it, so the page asks first, and says whether online play needs the new version (version.json play,
// server.mjs playVersionOf). The owner's decision of 16 December 2026. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { serverPlay, updateAsk, watchRelease } from '../release.js';

test('the question of New version: hosting asks first, and says whether online play needs the new version', () => {
  // Not hosting: as before (a game in play asks about the unsaved part; no game: no question).
  assert.equal(updateAsk({ hosting: false, inGame: false }), null);
  assert.equal(updateAsk({ hosting: false, inGame: true, play: 'a', newPlay: 'b' }), 'game');
  // Hosting: always asked, whatever the game screen says.
  assert.equal(updateAsk({ hosting: true, inGame: false, play: '0.8.1+aaa', newPlay: '0.8.1+aaa' }), 'host-same');
  assert.equal(updateAsk({ hosting: true, inGame: true, play: '0.8.1+aaa', newPlay: '0.8.1+bbb' }), 'host-new');
  // A server that does not say (or this page knows no version of its own): the plain warning.
  assert.equal(updateAsk({ hosting: true, inGame: true, play: '0.8.1+aaa', newPlay: '' }), 'host');
  assert.equal(updateAsk({ hosting: true, inGame: true, play: '', newPlay: '0.8.1+aaa' }), 'host');
});

test('watchRelease hands the server\'s version of online play with the new release', async () => {
  const got = [];
  const listeners = [];
  globalThis.document ??= { hidden: false, addEventListener: (_e, f) => listeners.push(f), removeEventListener: () => {} };
  const w = watchRelease({ current: 'r1', everyMs: 1e9, get: async () => ({ release: 'r2', play: '0.8.1+aaa' }), onNew: (...a) => got.push(a) });
  await w.check();
  w.stop();
  assert.deepEqual(got, [['r2', '0.8.1+aaa']]);
});

// Review C178: watchRelease stops at the first new release, so its play can be stale. A page-only deploy, then an engine
// deploy while the host plays on: at the click the page asks the server again, and the question says online play needs it.
test('C178: at the click, the server is asked again; a second deploy of another engine gives host-new', async () => {
  let answer = { release: 'r2', play: '0.8.1+aaa' };
  const got = [];
  const w = watchRelease({ current: 'r1', everyMs: 1e9, get: async () => answer, onNew: (...a) => got.push(a) });
  await w.check();
  w.stop();
  assert.equal(updateAsk({ hosting: true, play: '0.8.1+aaa', newPlay: got[0][1] }), 'host-same', 'the page-only deploy');
  answer = { release: 'r3', play: '0.8.1+bbb' };                     // the engine deploy, later
  assert.equal(await serverPlay({ get: async () => answer }), '0.8.1+bbb');
  assert.equal(updateAsk({ hosting: true, play: '0.8.1+aaa', newPlay: await serverPlay({ get: async () => answer }) }), 'host-new');
  // No answer (offline, an error, a server that does not say): '', so the plain warning ('host'), never "does not need".
  assert.equal(await serverPlay({ get: async () => { throw new Error('offline'); } }), '');
  assert.equal(await serverPlay({ get: async () => null }), '');
  assert.equal(await serverPlay({ get: async () => ({ release: 'r3' }) }), '');
  assert.equal(updateAsk({ hosting: true, play: '0.8.1+aaa', newPlay: '' }), 'host');
});
