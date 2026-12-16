// Why the game ended, for the player (endtext.js): a save the game refused to load (its season box before the end of
// the original's Restore Saved Game, "Setup..cpp 1044") is said plainly, not as an error to send to the developer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refusedLoad } from '../endtext.js';

const report = [
  'recomp: the save /user/_outside/temp_save_file.sav has no season part and lacks 24 key competition names',
  'cm0102_recomp: the save C:\\temp_save_file.sav has renamed competitions but no season part, so the game does not load it.',
  'recomp: season box: Load Game: This save is incomplete. Load an earlier save.',
  'recomp: message box from 0x40000000: Load Game: This save is incomplete. Load an earlier save.',
  'recomp: message box from 0x81c668: Error: v3.9.68 Setup..cpp 1044',
  'recomp: display report written (at quit)',
];

test('a refused load before the end: the box\'s text and the save\'s name', () => {
  assert.deepEqual(refusedLoad(report), { box: 'This save is incomplete. Load an earlier save.', save: 'temp_save_file.sav' });
  assert.deepEqual(refusedLoad(['recomp: season box: Load Game: This saved game cannot be loaded. Its season data is damaged, or it comes from a newer version of the Bosman Edition.',
    'recomp: message box from 0x81c668: Error: v3.9.68 Setup..cpp 1044']).box, 'This saved game cannot be loaded. Its season data is damaged, or it comes from a newer version of the Bosman Edition.');
});

test('not a refused load: another error, or a refusal long before an end of another kind', () => {
  assert.equal(refusedLoad(['recomp: message box from 0x5a1234: Error: v3.9.68 Match.cpp 99']), null);
  assert.equal(refusedLoad(['recomp: season box: Load Game: This save is incomplete. Load an earlier save.', 'recomp: message box from 0x5a1234: Error: v3.9.68 Match.cpp 99']), null,
    'the end came from another error');
});

test('a save of a database too different: its box and the save\'s name', () => {
  assert.deepEqual(refusedLoad([
    "recomp: the save /user/Career.sav has no season part and its database lacks 127 key ids (after 186 key competition names went to records of the same id): a database too different from this game's",
    "cm0102_recomp: the save C:\\Career.sav has a database too different from this game's, so the game does not load it.",
    "recomp: season box: Load Game: This save's database is too different from this game's to load it.",
    'recomp: message box from 0x81c668: Error: v3.9.68 Setup..cpp 1044']),
  { box: "This save's database is too different from this game's to load it.", save: 'Career.sav' });
});

import { gameFileUnread } from '../endtext.js';

test('a game file the cache and server could not give: said plainly, with the full disk when the log names it', () => {
  const base = ["page: the browser's cache did not give the game file Data/language.ldb (The operation was aborted. )",
    "page: the browser's cache no longer has the game file Data/language.ldb: load the page again",
    'recomp: message box from 0x66eccc: Error: v3.9.68 Langlib..cpp 479',
    'recomp: message box from 0x5d736c: Error: v3.9.68 game_config..cpp 131'];
  assert.deepEqual(gameFileUnread(base), { path: 'Data/language.ldb', full: false });
  assert.deepEqual(gameFileUnread(['page: not kept for a start without a connection: NS_ERROR_FILE_NO_DEVICE_SPACE', ...base]),
    { path: 'Data/language.ldb', full: true });
  assert.deepEqual(gameFileUnread(['page: x: QuotaExceededError', ...base]).full, true);
});

test('not a game file that failed: another error ends as before', () => {
  assert.equal(gameFileUnread(['page: not kept: NS_ERROR_FILE_NO_DEVICE_SPACE', 'recomp: message box from 0x5a1234: Error: v3.9.68 Match.cpp 99']), null);
});
