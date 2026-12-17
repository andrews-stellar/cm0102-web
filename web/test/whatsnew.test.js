// What's new's own logic (web/whatsnew.js): which releases a player has not seen, and what the panel holds for them.
// The panel and the flow on the page: whatsnew-check.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { panelContent, unseen, listed } from '../whatsnew.js';
import { FEATURES } from '../features.js';
import { NEWS } from '../news.js';

const news = [
  { id: '2026-12-20', date: '2026-12-20', game: 'G3', fixed: ['F3'] },
  { id: '2026-12-07', date: '2026-12-07', game: 'G2', fixed: ['F2a', 'F2b'] },
  { id: '2026-11-20', date: '2026-11-20', fixed: ['F1'] },
];
const features = ['a', 'b', 'c', 'd'].map((key) => ({ key, title: key.toUpperCase(), line: 'L', where: 'saves' }));
const DAY = '2026-12-21';

test('the releases not seen: those after the one seen; with none seen, the latest only', () => {
  assert.deepEqual(unseen(news, '2026-11-20').map((r) => r.id), ['2026-12-20', '2026-12-07']);
  assert.deepEqual(unseen(news, '2026-12-20'), []);
  assert.deepEqual(unseen(news, null).map((r) => r.id), ['2026-12-20']);
  assert.deepEqual(unseen([], null), []);
});

test('the panel of a player who missed two releases: both game updates and fixes, the features opened since the one seen', () => {
  const me = { early: { legend: false, features: { d: '2026-12-30' }, opened: { a: '2026-12-01', b: '2026-12-10', c: '2026-11-10' } }, offer: { url: 'https://x' } };
  const c = panelContent(me, { news, features, seen: '2026-11-20', day: DAY });
  assert.equal(c.id, '2026-12-20');
  assert.deepEqual(c.game, ['G3', 'G2']);
  assert.deepEqual(c.fixed, ['F3', 'F2a', 'F2b']);
  assert.deepEqual(c.fresh.map((f) => f.key), ['a', 'b'], 'opened after 20 November: not c, opened before');
  assert.deepEqual(c.soon.map((f) => [f.key, f.day]), [['d', '2026-12-30']], 'what comes, with its day');
  assert.equal(c.join, 'https://x', 'Become a Club Legend for one who is not');
});

test('a Club Legend: the features early for them are new for them, nothing to come, no Become a Club Legend', () => {
  const me = { early: { legend: true, features: { d: '2026-12-30' }, opened: { b: '2026-12-10' } }, offer: { url: 'https://x' } };
  const c = panelContent(me, { news, features, seen: '2026-12-07', day: DAY });
  assert.deepEqual(c.game, ['G3']);
  assert.deepEqual(c.fresh.map((f) => [f.key, f.early]), [['b', false], ['d', true]], 'b opened since 7 December; d in early access');
  assert.deepEqual(c.soon, []);
  assert.equal(c.join, null);
});

test('from Help, the latest seen: the latest release, features opened since the release before it; nothing for none', () => {
  const me = { early: { legend: false, features: {}, opened: { a: '2026-12-01', b: '2026-12-10' } } };
  const c = panelContent(me, { news, features, seen: '2026-12-20', day: DAY });
  assert.deepEqual(c.game, ['G3']);
  assert.deepEqual(c.fresh.map((f) => f.key), ['b']);
  assert.equal(c.join, null, 'nothing to come: no link');
  assert.equal(panelContent(me, { news: [], features, seen: null, day: DAY }), null);
});

test('the site\'s own news and features: an id per release, newest first, and every feature with its words and place', () => {
  assert.ok(NEWS.length >= 1);
  assert.ok(NEWS.every((r) => /^\d{4}-\d{2}-\d{2}[a-z]?$/.test(r.id) && /^\d{4}-\d{2}-\d{2}$/.test(r.date)));
  assert.deepEqual(NEWS.map((r) => r.id), [...NEWS.map((r) => r.id)].sort().reverse(), 'newest first');
  assert.match(NEWS.at(-1).game, /Off means the original game\.$/);
  const places = ['squad-hub', 'saves', 'options', 'patches', 'colours', 'backgrounds', 'online', 'online-games', 'online-mine', 'pinch'];
  // Every feature of What's new's list has its words and place; a Club Legends' "for good" (legends: true) is not on it.
  for (const f of FEATURES.filter(listed)) assert.ok(f.title && f.line && places.includes(f.where), f.key);
});

test('a feature not for the list (a Club Legends\' "for good", or one with no words): never in New for you or Coming soon', () => {
  const list = [{ key: 'a', title: 'A', line: 'L', where: 'saves' }, { key: 'p', name: 'Preview', legends: true }, { key: 'n', name: 'No words' }];
  const early = { legend: true, features: { a: '2026-12-30', p: '2026-12-30', n: '2026-12-30' }, opened: { p: '2026-12-10', n: '2026-12-10' } };
  assert.deepEqual(panelContent({ early }, { news, features: list, seen: '2026-11-20', day: DAY }).fresh.map((f) => f.key), ['a']);
  assert.deepEqual(panelContent({ early: { ...early, legend: false } }, { news, features: list, seen: '2026-11-20', day: DAY }).soon.map((f) => f.key), ['a']);
  assert.ok(!listed(list[1]) && !listed(list[2]) && listed(list[0]));
});

test('a note with words of its own for a paying player (news.js notePaying), and the other note for everyone else', () => {
  const xmas = [{ id: '2026-12-24', date: '2026-12-24', note: 'FREE WEEK', notePaying: 'THANK YOU', show: 'yearcard' }, ...news];
  const free = panelContent({ user: { paying: false }, early: {} }, { news: xmas, features, seen: '2026-12-20', day: '2026-12-24' });
  const paying = panelContent({ user: { paying: true }, early: {} }, { news: xmas, features, seen: '2026-12-20', day: '2026-12-24' });
  const out = panelContent(null, { news: xmas, features, seen: '2026-12-20', day: '2026-12-24' });
  assert.deepEqual([free.note, paying.note, out.note], [['FREE WEEK'], ['THANK YOU'], ['FREE WEEK']]);
  assert.ok(!NEWS.find((r) => r.id === '2026-12-24').notePaying.includes('Cloud Saves'), 'the paying words say nothing of free Cloud Saves');
});

test('the online play entry (2026-12-18): a note with a heading and an Open Online button, between Christmas and 7 December', () => {
  const ids = NEWS.map((r) => r.id);
  assert.ok(ids.indexOf('2026-12-24') < ids.indexOf('2026-12-18') && ids.indexOf('2026-12-18') < ids.indexOf('2026-12-07'));
  const r = NEWS.find((x) => x.id === '2026-12-18');
  assert.equal(r.date, '2026-12-18');
  assert.equal(r.show, 'online');
  assert.ok(FEATURES.find((f) => f.where === 'online' && listed(f)), 'the place the button takes the player is a place of the page');
  assert.match(r.note, /28 December/);
  assert.match(r.note, /Open games lists games you can join: Club Legends first, everyone from 30 December\./, 'Open games opens to all on 30 December (online-open-games, /api/me 17 December)');
  assert.match(r.note, /Mike$/);
  const c = panelContent(null, { news: NEWS.filter((x) => x.id !== '2026-12-24'), features, seen: '2026-12-07', day: '2026-12-19' });
  assert.deepEqual(c.notes.map((n) => [n.title, n.show]), [['Online play', 'online']]);
  assert.ok(c.fixed.length >= 9);
});

test('a player back on 24 December who last saw 7 December: two note sections in release order, each with its own heading and button', () => {
  const c = panelContent(null, { news: NEWS, features, seen: '2026-12-07', day: '2026-12-24' });
  assert.deepEqual(c.notes.map((n) => [n.title, n.show]), [['Merry Christmas', 'yearcard'], ['Online play', 'online']]);
  assert.match(c.notes[0].text, /^Merry Christmas!/);
  assert.match(c.notes[1].text, /^Online play is here!/);
  assert.deepEqual(c.note, c.notes.map((n) => n.text), 'the plain list stays');
});
