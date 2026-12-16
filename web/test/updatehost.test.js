// The bar's New version button (release.js, loader.js) while this tab hosts an online game: reloading ends the game for
// the friends in it, so the page asks first, and says whether online play needs the new version (version.json play,
// server.mjs playVersionOf). The owner's decision of 16 December 2026. Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { updateAsk, watchRelease } from '../release.js';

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
