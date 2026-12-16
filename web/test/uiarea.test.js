// The owner, 16 December 2026 ("all"): each area has one home, and the other places lead to it or are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html');

test('area 1: Settings has no Online tab; the bar\'s Online button is the one place', () => {
  assert.ok(!html.includes('settings-tab-online') && !html.includes('settings-online-panel') && !html.includes('settings-online-go'));
});
