// The invite link's share text, the code copy and the browser tip (onlineui.js), and the manifest's link handling
// (Android Chrome opens in-scope links in the installed app: handle_links, launch_handler).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inviteMessage, browserTipWanted } from '../onlineui.js';
import { FEATURES } from '../features.js';

test('the share text carries the link, the code and the Home Screen note', () => {
  const m = inviteMessage('ABCD2345', 'https://cm0102.app/?join=ABCD2345');
  assert.match(m, /^Join my CM01\/02 game: https:\/\/cm0102\.app\/\?join=ABCD2345\./);
  assert.match(m, /Home Screen/);
  assert.match(m, /Network Play/);
  assert.match(m, /code ABCD2345\.$/);
});

test('the browser tip: a phone in a browser only, until it is dismissed', () => {
  const base = { phone: 'iPhone', standalone: false, dismissed: '' };
  assert.equal(browserTipWanted(base), true);
  assert.equal(browserTipWanted({ ...base, phone: null }), false, 'not on a computer');
  assert.equal(browserTipWanted({ ...base, standalone: true }), false, 'not inside the app');
  assert.equal(browserTipWanted({ ...base, dismissed: '1' }), false);
  assert.equal(browserTipWanted({ ...base, dismissed: '1', joinCode: 'ABCD2345' }), true, 'a new invite shows it again');
  assert.equal(browserTipWanted({ ...base, dismissed: 'ABCD2345', joinCode: 'ABCD2345' }), false);
});

test('the browser tip is for everyone from the first day (the owner, 16 December 2026)', () => {
  assert.ok(FEATURES.some((f) => f.key === 'browser-tip' && f.everyone === true));
});

test('the manifest opens in-scope links in the installed app and keeps ?join=', () => {
  const m = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.handle_links, 'preferred');
  const mode = [].concat(m.launch_handler?.client_mode);
  assert.ok(mode.includes('navigate-new'), 'the launch URL, with its query, is what the app loads');
  assert.ok(!mode.includes('focus-existing'), 'focus-existing would drop the ?join= parameter');
  assert.equal(m.scope, '/');
});
