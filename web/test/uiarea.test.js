// The owner, 16 December 2026 ("all"): each area has one home, and the other places lead to it or are gone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const html = read('index.html');

test('area 1: Settings has no Online tab; the bar\'s Online button is the one place', () => {
  assert.ok(!html.includes('settings-tab-online') && !html.includes('settings-online-panel') && !html.includes('settings-online-go'));
});

test('area 2: one cloud note in the bar, not three; Saved games has a line for each state', () => {
  assert.ok(!/id="cloud-(behind|elsewhere|reload)"/.test(html));
  assert.ok(html.includes('id="cloud-status"'));
  for (const id of ['saves-behind', 'saves-elsewhere', 'saves-reload']) assert.ok(html.includes(`id="${id}"`), id);
});

test('area 3: data sets are managed in Saved games, Databases; Squad Hub leads there', () => {
  const ed = read('editor.js');
  assert.ok(ed.includes('editor-databases'));
});

test('area 4: the Account tab is not in Settings\' tab strip (CSS) and Account has its own title', () => {
  assert.ok(/#account:not\(\[data-view="account"\]\) #settings-tab-account[^{]*\{ display: none/.test(html) || html.includes('#settings-tab-account { display: none; }'));
  assert.ok(html.includes('id="account-title-account"'));
});

test('area 5: Help\'s Membership is a link to Account, not a second description', () => {
  assert.ok(html.includes('id="help-account"') && !html.includes('Membership holds Cloud Saves'));
});

test('owner answers of 16 December 2026: Delete stays in the editor-alone mode, Privacy stays in Help', () => {
  const ed = read('editor.js');
  assert.ok(ed.includes('data-delete-set') && ed.includes('function deleteSet'), 'Squad Hub alone keeps Delete');
  assert.ok(/openDatabases \? '' : /.test(ed), 'only where Databases is not reachable');
  assert.ok(/<div id="help-cloud"[\s\S]*?href="\/privacy"[\s\S]*?<h3 data-t>As an app/.test(html), 'Help keeps a Privacy link');
  assert.ok(read('loader.js').includes("cloudBar.paused ? reloadForSync() : $('saves-open').click()") || /cloud-status'\)\.addEventListener\('click'[^\n]*reloadForSync/.test(read('loader.js')), 'the Cloud button reloads while paused');
});
