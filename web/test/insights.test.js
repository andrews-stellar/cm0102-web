// The insights of the statistics (web/insights.mjs, and what stats.mjs keeps for them; web/README.md, "Statistics and
// the admin panel", Insights): feature use, the funnel, the weekly cohorts, the sources and devices, the merge of two
// machines with the new fields, and the page's side (stats.js: a click on a feature, the source). Run: cd web && npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStats, deviceOf, mergeStats } from '../stats.mjs';
import { insights } from '../insights.mjs';
import { cleanSource, sourceOf } from '../usage.js';

const A = '11111111-2222-4333-8444-555555555555', B = '99999999-2222-4333-8444-555555555555', C = 'aaaaaaaa-2222-4333-8444-555555555555';
const DAY = 86400000;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_TAB = 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const MAC_FF = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0';

test('sources: the referring site as its host name only, utm_source when there is one, nothing from this site', () => {
  assert.deepEqual(sourceOf('https://www.Reddit.com/r/championshipmanager/comments/abc?ref=x#y', '', 'cm0102.app'), { ref: 'reddit.com' });
  assert.deepEqual(sourceOf('https://cm0102.app/admin', '?utm_source=Newsletter_Dec', 'cm0102.app'), { utm: 'newsletter_dec' });
  assert.deepEqual(sourceOf('', '?utm_source=forum&utm_medium=post', 'cm0102.app'), { utm: 'forum' });
  assert.deepEqual(sourceOf('', '', 'cm0102.app'), {});
  assert.deepEqual(sourceOf('android-app://com.google.android.gm/', '', 'x'), {}, 'not a web address: nothing');
  assert.deepEqual(sourceOf('not a url', 'utm_source=' + 'a'.repeat(40), ''), { utm: 'a'.repeat(40) });
  // The server cleans what it is sent: a path, a query or a whole address is no host name.
  assert.deepEqual(cleanSource({ ref: 'https://evil.example/path?email=a@b.c' }), {});
  assert.deepEqual(cleanSource({ ref: 'google.com/search?q=x' }), {});
  assert.deepEqual(cleanSource({ ref: 'WWW.Google.co.uk', utm: 'Bmac' }), { ref: 'google.co.uk', utm: 'bmac' });
  assert.deepEqual(cleanSource(null), {});
});

test('sources keep no IP address, no name of a machine and no utm_source that is not a plain name (review C188)', () => {
  assert.deepEqual(sourceOf('http://192.168.1.20:8080/admin', '', 'cm0102.app'), {});
  assert.deepEqual(cleanSource({ ref: '10.0.0.1' }), {});
  assert.deepEqual(sourceOf('https://john-smith-laptop.local/', '', 'cm0102.app'), {});
  assert.deepEqual(sourceOf('http://localhost:5173/', '', 'cm0102.app'), {});
  assert.deepEqual(cleanSource({ ref: 'intranet' }), {}, 'a name with no dot');
  assert.deepEqual(cleanSource({ ref: 'nas.lan' }), {});
  assert.deepEqual(cleanSource({ ref: 'build.internal' }), {});
  assert.deepEqual(sourceOf('http://[::1]:8080/', '', 'cm0102.app'), {});
  // A utm_source that is not a plain name goes whole, not squeezed.
  assert.deepEqual(sourceOf('', '?utm_source=alice.smith%40gmail.com', 'cm0102.app'), {});
  assert.deepEqual(sourceOf('', '?utm_source=%2B4479001234567', 'cm0102.app'), {});
  assert.deepEqual(sourceOf('', '?utm_source=Newsletter%20Dec!', 'cm0102.app'), {});
  assert.deepEqual(cleanSource({ utm: 'a'.repeat(41) }), {}, 'too long: dropped, not cut');
  assert.deepEqual(cleanSource({ ref: 'reddit.com', utm: 'x@y' }), { ref: 'reddit.com' });
});

test('devices: phone, tablet or desktop, the system and the browser, from the User-Agent', () => {
  assert.deepEqual(deviceOf(IPHONE), { cls: 'phone', os: 'iPhone', br: 'Safari' });
  assert.deepEqual(deviceOf(IPAD), { cls: 'tablet', os: 'iPad', br: 'Safari' });
  assert.deepEqual(deviceOf(ANDROID_PHONE), { cls: 'phone', os: 'Android', br: 'Chrome' });
  assert.deepEqual(deviceOf(ANDROID_TAB), { cls: 'tablet', os: 'Android', br: 'Chrome' });
  assert.deepEqual(deviceOf(WINDOWS), { cls: 'desktop', os: 'Windows', br: 'Edge' });
  assert.deepEqual(deviceOf(MAC_FF), { cls: 'desktop', os: 'Mac', br: 'Firefox' });
  assert.deepEqual(deviceOf(''), { cls: 'desktop', os: 'other', br: 'other' });
});

test('a beat keeps the source of the first visit, the device, the steps reached, the days back and the features used', async () => {
  let t = Date.parse('2026-12-01T10:00:00Z');                             // a Tuesday
  const s = createStats({ now: () => t });
  await s.beat({ anon: A, session: 's1', seconds: 60, src: { ref: 'reddit.com', utm: 'post' }, uses: { online: 2, scout: 1, nope: 5, help: -3 } }, null, IPHONE);
  let p = s.data.people[`a:${A}`];
  assert.deepEqual(p.src, { ref: 'reddit.com', utm: 'post' });
  assert.deepEqual(p.dev, { cls: 'phone', os: 'iPhone', br: 'Safari' });
  assert.equal(p.steps, 1, 'a visit, no game yet');
  assert.deepEqual(p.act, []);
  const dn = Math.floor(t / DAY);
  assert.deepEqual(p.feat, { online: dn, scout: dn }, 'only known features, only a count above 0');
  assert.deepEqual(s.data.days['2026-12-01'].uses, { online: 2, scout: 1 });
  await s.beat({ anon: A, session: 's1', seconds: 60, src: { ref: 'google.com' }, game: true, uses: { online: 1 } }, null, IPHONE);
  p = s.data.people[`a:${A}`];
  assert.deepEqual(p.src, { ref: 'reddit.com', utm: 'post' }, 'the source of the first visit stays');
  assert.equal(p.steps, 1 | 2, 'started or loaded a game');
  assert.equal(s.data.days['2026-12-01'].uses.online, 3);
  t += DAY;                                                               // day 1: back, with a save
  await s.beat({ anon: A, session: 's2', seconds: 60, state: { saves: { n: 1, bytes: 9 } } }, null, IPHONE);
  t += 6 * DAY;                                                           // day 7
  await s.beat({ anon: A, session: 's3', seconds: 60 }, null, IPHONE);
  t += 30 * DAY;                                                          // day 37: past the weeks kept
  await s.beat({ anon: A, session: 's4', seconds: 60 }, null, IPHONE);
  p = s.data.people[`a:${A}`];
  assert.equal(p.steps, 1 | 2 | 4, 'has a saved game; a step reached stays');
  assert.deepEqual(p.act, [dn + 1, dn + 7], 'the days back in the first 4 weeks, as day numbers');
  // Signed in: the account's record is at the signed-in step.
  await s.beat({ anon: A, session: 's5', seconds: 60 }, { sub: '42', email: 'm@e.com', name: 'M' }, WINDOWS);
  assert.equal(s.data.people['g:42'].steps, 1 | 8, 'signed in, with no game or save in this record');
  assert.deepEqual(s.data.people['g:42'].dev, { cls: 'desktop', os: 'Windows', br: 'Edge' });
  // A person from before these fields: no days back (not in a cohort), no source made up.
  s.data.people[`a:${B}`] = { id: `a:${B}`, kind: 'anon', first: t - 100 * DAY, last: t - DAY, seconds: 0, sessions: 1, days: 1, lastDay: null, reports: 0 };
  await s.beat({ anon: B, session: 'x', seconds: 0, src: { ref: 'google.com' } }, null, MAC_FF);
  assert.equal(s.data.people[`a:${B}`].act, undefined);
  assert.equal(s.data.people[`a:${B}`].src, undefined);
  assert.deepEqual(s.data.people[`a:${B}`].dev, { cls: 'desktop', os: 'Mac', br: 'Firefox' });
});

test('the merge of two machines keeps the new fields: uses add up, steps and features take the most, days back join', () => {
  const dn = 20423;
  const base = { people: { 'a:1': { id: 'a:1', first: dn * DAY, last: dn * DAY, seconds: 10, sessions: 1, days: 1, reports: 0, steps: 1, act: [], feat: { online: dn }, src: { ref: 'reddit.com' } } },
    days: { '2025-12-01': { active: 1, seconds: 10, sessions: 1, new: 1, reports: 0, allowed: 0, declined: 0, uses: { online: 1 } } }, today: { day: '2025-12-01', ids: [] }, reports: [] };
  const mine = structuredClone(base), theirs = structuredClone(base);
  // Here: the person came back on day 1, opened Online twice more and the Scout once, and saved.
  Object.assign(mine.people['a:1'], { last: (dn + 1) * DAY, act: [dn + 1], steps: 1 | 4, feat: { online: dn + 1, scout: dn + 1 } });
  mine.days['2025-12-01'].uses = { online: 3, scout: 1 };
  // There: back on day 3, opened Online once more and Help, started a game; and a new person with a source.
  Object.assign(theirs.people['a:1'], { last: (dn + 3) * DAY, act: [dn + 3], steps: 1 | 2, feat: { online: dn + 3, help: dn + 3 } });
  theirs.days['2025-12-01'].uses = { online: 2, help: 1 };
  theirs.people['a:2'] = { id: 'a:2', first: dn * DAY, last: dn * DAY, seconds: 0, sessions: 1, days: 1, reports: 0, steps: 1, act: [], src: { utm: 'forum' } };
  // Here: the same new person, first seen a little earlier, with another source.
  mine.people['a:2'] = { id: 'a:2', first: dn * DAY - 5000, last: dn * DAY, seconds: 0, sessions: 1, days: 1, reports: 0, steps: 1 | 2, act: [], src: { ref: 'google.com' } };
  const out = mergeStats(base, mine, theirs);
  const p = out.people['a:1'];
  assert.equal(p.steps, 1 | 2 | 4, 'the steps of both machines, not the larger number (review C189)');
  assert.deepEqual(p.act, [dn + 1, dn + 3]);
  assert.deepEqual(p.feat, { online: dn + 3, scout: dn + 1, help: dn + 3 });
  assert.deepEqual(p.src, { ref: 'reddit.com' });
  assert.deepEqual(out.days['2025-12-01'].uses, { online: 4, scout: 1, help: 1 }, 'each machine\'s opens counted once');
  assert.deepEqual(out.people['a:2'].src, { ref: 'google.com' }, 'the source of the earlier first visit');
  assert.equal(out.people['a:2'].steps, 1 | 2);
  // A record from before (no act) and one with: the days back stay with the one that has them.
  const today = { day: '2025-12-01', ids: [] };
  const old = mergeStats({ people: {}, days: {}, today }, { people: { 'a:3': { id: 'a:3', first: 1, last: 5, act: [] } }, days: {}, today },
    { people: { 'a:3': { id: 'a:3', first: 1, last: 2 } }, days: {}, today });
  assert.deepEqual(old.people['a:3'].act, []);
});

// A person as the admin route hands them to insights(): the stored record and the plan the route adds.
const day = (k) => Date.parse(`${k}T12:00:00Z`);
const dnOf = (k) => Math.floor(day(k) / DAY);
const P = (id, first, extra = {}) => ({ id, kind: id.startsWith('g:') ? 'account' : 'anon', first: day(first), last: day(first), seconds: 0, sessions: 1, days: 1, reports: 0, act: [], src: {}, steps: 1, ...extra });

test('insights: features by people and opens, the funnel, sources and devices, for 7, 30 and 90 days', () => {
  const now = day('2026-12-17');
  const people = [
    P('a:1', '2026-12-15', { steps: 3, src: { ref: 'reddit.com' }, dev: { cls: 'phone', os: 'iPhone', br: 'Safari' }, feat: { online: dnOf('2026-12-16'), scout: dnOf('2026-11-30') }, last: day('2026-12-16') }),
    P('a:2', '2026-12-14', { steps: 7, src: { ref: 'reddit.com', utm: 'post' }, dev: { cls: 'desktop', os: 'Windows', br: 'Chrome' }, feat: { online: dnOf('2026-12-14') } }),
    P('a:3', '2026-12-12', { steps: 1, src: {}, dev: { cls: 'desktop', os: 'Mac', br: 'Safari' } }),
    // A browser that signed in: it counts with its account, which is a member; the account's own record is later.
    P(`a:${A}`, '2026-12-11', { account: 'g:7', steps: 7, src: { ref: 'champman0102.net' }, feat: { help: dnOf('2026-12-11') } }),
    P('g:7', '2026-12-13', { steps: 1 | 8, src: {}, plan: { level: 'squad' }, dev: { cls: 'tablet', os: 'iPad', br: 'Safari' }, feat: { online: dnOf('2026-12-13') }, last: day('2026-12-17') }),
    // A Club Legend, first seen 20 days ago; a Supporter (not a member) 60 days ago.
    P('g:8', '2026-11-27', { steps: 15, plan: { level: 'legend' }, src: { ref: 'google.com' } }),
    P('g:9', '2026-10-18', { steps: 15, plan: { level: 'supporter' } }),
    // An account the route lists with no play record: not counted (it did not allow the statistics, or never played).
    P('g:10', '2026-12-16', { noStats: true, steps: undefined, act: undefined, src: undefined }),
    // From before sources were kept: in the funnel, left out of the sources.
    P('a:4', '2026-12-12', { src: undefined, act: undefined, steps: undefined, seconds: 120, saves: { n: 1, bytes: 1 } }),
  ];
  const days = [{ day: '2026-11-30', uses: { scout: 4 } }, { day: '2026-12-13', uses: { online: 1 } }, { day: '2026-12-16', uses: { online: 5, help: 1 } }];
  const r = insights({ people, days, now });
  const w = r.periods[7], m = r.periods[30], q = r.periods[90];
  // Features: people who used it in the period, and its opens.
  const f7 = Object.fromEntries(w.features.map((f) => [f.key, f]));
  assert.deepEqual([f7.online.people, f7.online.opens, f7.online.name], [3, 6, 'Online']);
  assert.equal(f7.scout, undefined, 'a feature no one used in the period is left out');
  assert.equal(w.features[0].key, 'online', 'most people first');
  const f30 = Object.fromEntries(m.features.map((f) => [f.key, f]));
  assert.deepEqual([f30.online.people, f30.online.opens], [3, 6]);
  assert.deepEqual([f30.scout.people, f30.scout.opens], [1, 4]);
  assert.deepEqual([f30.help.people, f30.help.opens], [1, 1], 'a browser\'s use counts with its account');
  // The funnel: people first seen in the period who reached each step and every step before it.
  assert.deepEqual(w.funnel.map((s) => s.people), [5, 4, 3, 1, 1], 'g:7 is first seen on 11 Dec (its browser), a member; a:4 played and saved');
  assert.equal(w.funnel[0].name, 'First visit');
  assert.deepEqual(m.funnel.map((s) => s.people), [6, 5, 4, 2, 2]);
  assert.deepEqual(q.funnel.map((s) => s.people), [7, 6, 5, 3, 2], 'a Supporter is signed in, not a member');
  // Sources: people first seen in the period, by site and by utm_source; those from before are left out and counted.
  assert.deepEqual(w.sources.sites, [{ name: 'reddit.com', people: 2 }, { name: 'champman0102.net', people: 1 }, { name: 'Direct or unknown', people: 1 }]);
  assert.deepEqual(w.sources.utm, [{ name: 'post', people: 1 }]);
  assert.equal(w.sources.unknown, 1);
  // Devices: people seen in the period.
  assert.deepEqual(w.devices.cls, [{ name: 'Desktop', people: 2 }, { name: 'Phone', people: 1 }, { name: 'Tablet', people: 1 }]);
  assert.deepEqual(w.devices.br[0], { name: 'Safari', people: 3 });
  assert.equal(w.devices.os.length, 4);
});

test('the funnel counts a step only when the player reached it and every step before (review C189)', () => {
  const now = day('2026-12-17');
  const people = [
    P('g:1', '2026-12-15', { steps: 1 | 8 }),                                   // signed in for the draw, never played
    P('g:2', '2026-12-15', { steps: 1 | 8, plan: { level: 'squad' } }),         // a member who never played
    P('a:1', '2026-12-15', { steps: 1 | 2 }),
  ];
  assert.deepEqual(insights({ people, days: [], now }).periods[7].funnel.map((s) => s.people), [3, 1, 0, 0, 0]);
  // A beat: a new account with no game and no save is not at "game".
  const s = createStats({ now: () => now });
  return s.beat({ anon: A, session: 'x', seconds: 0 }, { sub: '5', email: 'a@b.c', name: 'A' }, WINDOWS, { account: true }).then(() => {
    assert.deepEqual(insights({ people: Object.values(s.data.people), days: [], now }).periods[7].funnel.map((f) => f.people), [1, 0, 0, 0, 0]);
  });
});

test('insights: weekly cohorts by first visit, with the share back on day 1 and in weeks 1 to 4, once each has passed', () => {
  const now = day('2026-12-17');                                     // a Thursday; its week starts Monday 14 December
  const back = (first, ...offsets) => offsets.map((o) => dnOf(first) + o);
  const people = [
    // The week of 9 November: two people, one back on day 1 and in weeks 1 and 4, one never back.
    P('a:1', '2026-11-10', { act: back('2026-11-10', 1, 3, 25) }),
    P('a:2', '2026-11-12', { act: [] }),
    // The week of 7 December: one back on day 1; weeks 2 to 4 have not passed for it.
    P('a:3', '2026-12-08', { act: back('2026-12-08', 1) }),
    // This week: day 1 has passed for one of the two only.
    P('a:4', '2026-12-14', { act: [] }),
    P('a:5', '2026-12-16', { act: [] }),
    // A browser that signed in on its second day: its days back join its account's.
    P(`a:${A}`, '2026-11-11', { account: 'g:1', act: [] }),
    P('g:1', '2026-11-12', { act: back('2026-11-11', 1, 9) }),
    // From before the days back were kept: in no cohort.
    P('a:6', '2026-11-10', { act: undefined }),
    // A browser from before (no days back) that played every day, then signed in this week: the account's days back
    // are counted from its own first visit, so the person is in no cohort (review C190).
    P(`a:${B}`, '2026-11-17', { act: undefined, account: 'g:2' }),
    P('g:2', '2026-12-15', { act: [dnOf('2026-12-16')] }),
  ];
  const { cohorts } = insights({ people, days: [], now });
  assert.equal(cohorts.length, 12, 'the last 12 weeks');
  const byWeek = Object.fromEntries(cohorts.map((c) => [c.week, c]));
  const nov9 = byWeek['2026-11-09'];
  assert.equal(nov9.people, 3);
  assert.deepEqual([nov9.d1, nov9.w1, nov9.w2, nov9.w3, nov9.w4], [2 / 3, 2 / 3, 1 / 3, 0, 1 / 3]);
  const dec7 = byWeek['2026-12-07'];
  assert.equal(dec7.people, 1);
  assert.deepEqual([dec7.d1, dec7.w1, dec7.w2, dec7.w3, dec7.w4], [1, 1, null, null, null], 'a week not passed yet is empty');
  const dec14 = byWeek['2026-12-14'];
  assert.equal(dec14.people, 2);
  assert.equal(dec14.d1, 0, 'only a:4 has had its day 1');
  assert.equal(dec14.w1, null);
  assert.equal(byWeek['2026-11-30'].people, 0);
  assert.equal(byWeek['2026-11-16'].people, 0, 'not counted as never back in the week of its old first visit');
  assert.equal(byWeek['2026-11-30'].d1, null);
});
