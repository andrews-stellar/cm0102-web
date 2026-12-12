// The start box's first sentence (startintro.js): the size of the download, or that the files are here already. A start with a
// few small files missing said "0.0 MB of game files download into this browser once (467 MB are here already)" (the owner's
// screenshot of the preview, 12 December 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { introSize } from '../startintro.js';

const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
const t = (key, vars = {}) => key.replace(/\{(\w+)\}/g, (_, k) => vars[k]);
const MB = 1048576, TOTAL = 467 * MB;

test('a first visit: the full size, once', () => {
  assert.equal(introSize({ toGet: TOTAL, have: 0, t, mb }), '467 MB of game files download into this browser once.');
});
test('part of the files here: the size to come, and what is here', () => {
  assert.equal(introSize({ toGet: 120 * MB, have: TOTAL - 120 * MB, t, mb }), '120 MB of game files download into this browser once (347 MB are here already).');
});
test('every file here: they are here already', () => {
  assert.equal(introSize({ toGet: 0, have: TOTAL, t, mb }), 'The game files are in this browser already.');
});
test('a few small files missing: never "0.0 MB"; the small ones named in KB, the rest here already', () => {
  const s = introSize({ toGet: 20_000, have: TOTAL - 20_000, t, mb });
  assert.doesNotMatch(s, /0\.0 MB/);
  assert.equal(s, 'The game files are in this browser already, apart from a few small ones (20 KB).');
  assert.match(introSize({ toGet: 100, have: TOTAL - 100, t, mb }), /\(1 KB\)/, 'at least 1 KB');
});
test('just over the line of 0.05 MB the size shows in MB', () => {
  assert.match(introSize({ toGet: 60_000, have: TOTAL - 60_000, t, mb }), /^0\.1 MB of game files download into this browser once \(/);
});
