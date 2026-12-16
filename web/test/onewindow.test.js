// The owner, 16 December 2026: "invite and online are separate buttons, it should be one window". The host's invite
// lives in the Online window (Host and join); the bar has no Invite button and the page has no floating host card.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ui = readFileSync(new URL('../onlineui.js', import.meta.url), 'utf8');

test('the bar has no Invite button and the page no floating host card', () => {
  assert.ok(!html.includes('online-invite-open'), 'the bar\'s Invite button is gone');
  assert.ok(!html.includes('online-host-card'), 'the floating host card is gone');
  assert.ok(!ui.includes('online-invite-open') && !ui.includes('online-host-card') && !ui.includes('drawHostCard'));
});

test('Host and join holds the code with its copy icon, the link, Copy link and Share', () => {
  for (const id of ['online-host-code', 'online-host-copy-code', 'online-host-link', 'online-host-copy', 'online-host-share']) {
    assert.ok(ui.includes(`'${id}'`) || ui.includes(`id="${id}"`), id);
  }
});
