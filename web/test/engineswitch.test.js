// Tests of the engine switch (engine.js forcedEngine, pickEngine, readsFromCache): ?engine=asyncify, or localStorage
// cm0102-engine = asyncify, makes a browser with JSPI run the Asyncify build, to test its cache reads on an iPhone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forcedEngine, pickEngine, readsFromCache } from '../engine.js';

const both = { engines: [{ base: '/engine/', suspend: 'jspi', version: 'j1' }, { base: '/engine/asyncify/', suspend: 'asyncify', version: 'a1' }] };
const jspiOnly = { engines: [both.engines[0]] };

test('forcedEngine: the address, the stored value, the address wins', () => {
  assert.equal(forcedEngine('', null), null);
  assert.equal(forcedEngine('?engine=asyncify', null), 'asyncify');
  assert.equal(forcedEngine('?a=1&engine=Asyncify', null), 'asyncify');
  assert.equal(forcedEngine('', 'asyncify'), 'asyncify');
  assert.equal(forcedEngine('?engine=jspi', 'asyncify'), 'jspi');
  assert.equal(forcedEngine('?engine=', 'asyncify'), null);
  assert.equal(forcedEngine('?engine=nonsense', null), null);
  assert.equal(forcedEngine('', 'off'), null);
});

test('pickEngine: without the option nothing changes', () => {
  assert.equal(pickEngine(both, true, null).suspend, 'jspi');
  assert.equal(pickEngine(both, false, null).suspend, 'asyncify');
  assert.equal(pickEngine(both, true, null).forced, undefined);
});

test('pickEngine: forced takes the Asyncify build in a browser with JSPI, marked forced', () => {
  const e = pickEngine(both, true, 'asyncify');
  assert.equal(e.suspend, 'asyncify');
  assert.equal(e.base, '/engine/asyncify/');
  assert.equal(e.forced, 'asyncify');
});

test('pickEngine: forced with no Asyncify build offered is the normal choice', () => {
  assert.equal(pickEngine(jspiOnly, true, 'asyncify').suspend, 'jspi');
  assert.equal(pickEngine(jspiOnly, true, 'asyncify').forced, undefined);
});

test('readsFromCache: a forced Asyncify engine reads from the cache, on a computer and with asyncifyReads memory', () => {
  const forced = (r) => ({ chosen: { suspend: 'asyncify', forced: 'asyncify' }, ...(r ? { asyncifyReads: r } : {}) });
  for (const r of [undefined, 'memory', 'webkit', 'all']) {
    assert.equal(readsFromCache(forced(r), { webkit: false, suspending: true }), true, String(r));
    assert.equal(readsFromCache(forced(r), { webkit: true, suspending: true }), true, String(r));
  }
  // not forced: as before
  assert.equal(readsFromCache({ chosen: { suspend: 'asyncify' }, asyncifyReads: 'webkit' }, { webkit: false }), false);
  assert.equal(readsFromCache({ chosen: { suspend: 'asyncify' }, asyncifyReads: 'webkit' }, { webkit: true }), true);
});

// Firefox gets the Asyncify build although it has JSPI: six Firefox players (155 to 162) on the JSPI engine saw the
// run's promise rejected with undefined and no error (docs/research/2026-12-16-claude-marked-errors.md, group 4).
import { isFirefox } from '../engine.js';

const UA = {
  firefoxWin: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:162.0) Gecko/20100101 Firefox/162.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:155.0) Gecko/20100101 Firefox/155.0',
  firefoxAndroid: 'Mozilla/5.0 (Android 15; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0',
  chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15',
  firefoxIos: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/140.0 Mobile/15E148 Safari/605.1.15',
};

test('isFirefox: Firefox on a computer and on Android; not Chrome, Edge, Safari, nor Firefox on an iPhone (WebKit)', () => {
  for (const k of ['firefoxWin', 'firefoxLinux', 'firefoxAndroid']) assert.equal(isFirefox(UA[k]), true, k);
  for (const k of ['chrome', 'edge', 'safari', 'firefoxIos']) assert.equal(isFirefox(UA[k]), false, k);
  assert.equal(isFirefox(''), false);
});

test('pickEngine: Firefox with JSPI gets the Asyncify build, marked firefox', () => {
  const e = pickEngine(both, true, null, true);
  assert.equal(e.suspend, 'asyncify');
  assert.equal(e.base, '/engine/asyncify/');
  assert.equal(e.firefox, true);
  assert.equal(e.forced, undefined);
});

test('pickEngine: Firefox with no Asyncify build offered keeps the JSPI build; other browsers as before', () => {
  assert.equal(pickEngine(jspiOnly, true, null, true).suspend, 'jspi');
  assert.equal(pickEngine(jspiOnly, true, null, true).firefox, undefined);
  assert.equal(pickEngine(both, true, null, false).suspend, 'jspi');
  assert.equal(pickEngine(both, true, null, false).firefox, undefined);
  // ?engine=asyncify in Firefox: the forced mark, as anywhere
  assert.equal(pickEngine(both, true, 'asyncify', true).forced, 'asyncify');
});

test('readsFromCache: Firefox on the Asyncify build reads from the cache as on JSPI, unless the server says memory', () => {
  const ff = (r) => ({ chosen: { suspend: 'asyncify', firefox: true }, asyncifyReads: r });
  assert.equal(readsFromCache(ff('webkit'), { webkit: false }), true);
  assert.equal(readsFromCache(ff('all'), { webkit: false }), true);
  assert.equal(readsFromCache(ff('memory'), { webkit: false }), false);
  assert.equal(readsFromCache({ chosen: { suspend: 'asyncify', firefox: true } }, { webkit: false }), false, 'a server from before: memory');
});

// The way back (review C168): ?engine=jspi, or localStorage cm0102-engine = jspi, gives Firefox the JSPI build again.
test('forcedEngine: jspi, from the address or stored; the address wins; ?engine= is the normal choice', () => {
  assert.equal(forcedEngine('?engine=jspi', null), 'jspi');
  assert.equal(forcedEngine('?engine=JSPI', null), 'jspi');
  assert.equal(forcedEngine('', 'jspi'), 'jspi');
  assert.equal(forcedEngine('?engine=asyncify', 'jspi'), 'asyncify');
  assert.equal(forcedEngine('?engine=', 'jspi'), null);
});

test('pickEngine: Firefox with ?engine=jspi gets the JSPI build, marked forced', () => {
  const e = pickEngine(both, true, 'jspi', true);
  assert.equal(e.suspend, 'jspi');
  assert.equal(e.base, '/engine/');
  assert.equal(e.forced, 'jspi');
  assert.equal(e.firefox, undefined);
  assert.equal(readsFromCache({ chosen: e }, { suspending: true }), true, 'JSPI reads from the cache, as before');
});

test('pickEngine: ?engine=jspi in a browser without JSPI, or with no JSPI build offered, is the normal choice', () => {
  assert.equal(pickEngine(both, false, 'jspi', true).suspend, 'asyncify');
  assert.equal(pickEngine(both, false, 'jspi', true).forced, undefined);
  const asyncifyOnly = { engines: [both.engines[1]] };
  assert.equal(pickEngine(asyncifyOnly, true, 'jspi', true).suspend, 'asyncify');
  assert.equal(pickEngine(asyncifyOnly, true, 'jspi', true).forced, undefined);
  // in Chrome it is the JSPI build anyway, marked forced
  assert.equal(pickEngine(both, true, 'jspi', false).forced, 'jspi');
});
