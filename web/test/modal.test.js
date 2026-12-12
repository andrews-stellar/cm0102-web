// openModal (modal.js): a dialog opens with the focus on itself, not on its first control; one already open is left alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openModal } from '../modal.js';

const fake = (open = false) => {
  const calls = [];
  return { open, tabIndex: 0, calls, showModal() { this.open = true; calls.push('showModal'); }, focus(o) { calls.push(['focus', o?.preventScroll]); } };
};

test('openModal: opens, then the dialog itself takes the focus (tabindex -1), without scrolling', () => {
  const d = fake();
  openModal(d);
  assert.deepEqual(d.calls, ['showModal', ['focus', true]]);
  assert.equal(d.tabIndex, -1);
});

test('openModal: a dialog that is open already keeps the focus where it is', () => {
  const d = fake(true);
  openModal(d);
  assert.deepEqual(d.calls, []);
});
