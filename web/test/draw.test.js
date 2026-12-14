// The monthly draw (draw.mjs; docs/specs/2026-11-29-monthly-draw-spec.md): joining, who can win, one draw a month even
// with two servers, the prize and its end, the emails, the counts of use, the admin's switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeS3 } from './fakes.mjs';
import { createS3 } from '../s3.mjs';
import { createDraw, shownName, drawMonthOf } from '../draw.mjs';

async function setUp({ plans = {}, start = '2026-11-20T10:00:00Z', first = '2026-11' } = {}) {
  const fake = await fakeS3();
  const s3 = createS3({ endpoint: fake.endpoint, bucket: fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  let now = Date.parse(start);
  const mails = [];
  const accounts = [];
  const dropped = [];
  const box = { throwPlan: false };
  const cloud = { planOfSub: async (sub) => { if (box.throwPlan) throw new Error('read failed'); return plans[sub] ?? { level: 'free', paidLevel: null }; }, accounts: async () => accounts,
    dropCloudFiles: async (sub) => { dropped.push(sub); } };
  const mail = { on: true, fail: false, send: async (m) => { if (mail.fail) return false; mails.push(m); return true; } };
  const make = (pick) => createDraw({ s3, cloud, mail, now: () => now, first, site: 'https://cm0102.app', joinUrl: 'https://buymeacoffee.com/cm0102/membership', log: () => {}, pick,
    newsToken: (sub) => `tok-${sub}`, newsSub: (t) => (/^tok-/.test(t ?? '') ? t.slice(4) : null), pace: 0 });
  return { fake, s3, mails, mail, accounts, plans, dropped, draw: make((n) => 0), make, at: (iso) => { now = Date.parse(iso); }, close: () => fake.close(),
    set throwPlan(v) { box.throwPlan = v; } };
}
const user = (sub, name = 'Mike Penzin') => ({ sub, email: `${sub}@example.com`, name });
const ok = { notItaly: true, adult: true, showName: true, news: false, lang: 'en' };

test('the shown name: the first name and the first letter of the last', () => {
  assert.equal(shownName('Mike Penzin'), 'Mike P.');
  assert.equal(shownName('Ana Maria da Silva'), 'Ana S.');
  assert.equal(shownName('Prince'), 'Prince');
  assert.equal(shownName(''), 'A player');
  assert.equal(drawMonthOf(Date.parse('2026-11-20T00:00:00Z')), '2026-11', 'the month a player joins for');
});

test('joining: signed in, of age, the name shown, not living in Italy; once, until left', async () => {
  const s = await setUp();
  try {
    assert.equal((await s.draw.join(null, ok)).status, 401);
    assert.equal((await s.draw.join(user('1'), { ...ok, notItaly: false })).status, 400, 'not open in Italy: the player says they do not live there');
    assert.equal((await s.draw.join(user('1'), { ...ok, adult: false })).status, 400, 'of age');
    assert.equal((await s.draw.join(user('1'), { ...ok, showName: false })).status, 400, 'the winner is announced');
    assert.deepEqual(await s.draw.join(user('1'), ok), { ok: true });
    await s.draw.join(user('1'), { ...ok, news: true });
    const st = await s.draw.state(user('1'));
    assert.deepEqual({ joined: st.joined, entries: st.entries, month: st.month, drawOn: st.drawOn, on: st.on, news: st.news },
      { joined: true, entries: 1, month: '2026-11', drawOn: '2026-12-01', on: true, news: true }, 'joined once, the answer about news kept');
    assert.equal((await s.draw.state(null)).joined, false);
    await s.draw.leave(user('1'));
    assert.equal((await s.draw.state(user('1'))).entries, 0, 'left');
  } finally { await s.close(); }
});

test('a deleted account leaves the draw: its entry, with the email and the name, goes (forget)', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    await s.draw.join(user('2'), ok);
    await s.draw.forget('1');
    const st = await s.draw.state(user('1'));
    assert.equal(st.joined, false);
    assert.equal(st.entries, 1, 'the other player stays');
  } finally { await s.close(); }
});

test('the draw: on the 1st for the month before, once, among those who can win; the prize and the winner\'s email', async () => {
  const s = await setUp({ plans: { 3: { level: 'legend', paidLevel: 'legend' }, 4: { level: 'squad', paidLevel: 'squad' } } });
  try {
    for (const sub of ['1', '2', '3', '4']) await s.draw.join(user(sub, `Player ${sub}`), ok);
    s.at('2026-11-30T23:59:00Z');
    assert.deepEqual(await s.draw.tick(), [], 'not yet');
    s.at('2026-12-01T00:06:00Z');
    // Two servers at once: one record, one prize, one email.
    const other = s.make((n) => n - 1);
    const [a, b] = await Promise.all([s.draw.tick(), other.tick()]);
    const drawn = [...a, ...b].filter((e) => e.drawn);
    assert.equal(drawn.length, 1, `drawn once: ${JSON.stringify([a, b])}`);
    const rec = await s.draw.record('2026-11');
    assert.equal(rec.entries, 3, 'the paying Club Legend is not drawn: three can win');
    assert.ok(['1', '2', '4'].includes(rec.winner.sub));
    assert.match(rec.hash, /^[0-9a-f]{64}$/);
    assert.equal(rec.winner.shown, shownName(`Player ${rec.winner.sub}`));
    const prize = await s.draw.prizeOf(rec.winner.sub);
    assert.equal(prize.level, 'legend');
    assert.equal(prize.until, '2026-12-31T00:06:00.000Z', 'thirty days');
    assert.equal(s.mails.length, 1);
    assert.equal(s.mails[0].to, `${rec.winner.sub}@example.com`);
    assert.match(s.mails[0].subject, /You won a month of Club Legend/);
    assert.match(s.mails[0].text, /until 31 December 2026/);
    assert.match(s.mails[0].html, /<a href="https:\/\/cm0102\.app"[^>]*>Open CM 01\/02<\/a>/, 'an HTML version with its button');
    assert.match(s.mails[0].html, /Club Legend from 1 December 2026 to 31 December 2026 \(30 days\)/, 'what and until when, in the prize box');
    assert.match(s.mails[0].html, /The full Scout/);
    assert.match(s.mails[0].text, /Club Legend from 1 December 2026 to 31 December 2026/);
    assert.match(s.mails[0].html, /you joined the monthly draw/);
    assert.match(s.mails[0].text, /You won the draw of December 2026 /, 'a draw is named for the month it is held in, the prize\'s month');
    assert.deepEqual(await s.draw.tick(), [], 'the month is drawn: nothing more');
    const st = await s.draw.state(user('9'));
    assert.deepEqual(st.last, { month: '2026-11', shown: rec.winner.shown });
    assert.equal((await s.draw.state(user(rec.winner.sub))).last.you, true, 'the winner\'s own state says so (no news card for them)');
    assert.equal(st.month, '2026-12', 'the entries stay for December');
    assert.equal(st.entries, 4);
    // A winner of the last 12 months is not drawn again.
    s.at('2027-01-01T00:06:00Z');
    s.plans[3] = { level: 'free', paidLevel: null };
    await s.draw.tick();
    const jan = await s.draw.record('2026-12');
    assert.notEqual(jan.winner.sub, rec.winner.sub, 'last month\'s winner sat out');
    assert.equal(jan.entries, 3);
  } finally { await s.close(); }
});

test('a paying Club Legend and an admin are never drawn, a given Club Legend can be; a plan not read makes the draw wait an hour', async () => {
  const legend = { level: 'legend', cloud: true, cloudOwn: true, ownLevel: 'legend' };
  const s = await setUp({ plans: { 1: { ...legend, paidLevel: 'squad', givenLevel: 'legend' }, 2: { ...legend, paidLevel: null, admin: true },
    4: { ...legend, paidLevel: 'legend' },
    3: { level: 'squad', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad', readFailed: true } } });
  try {
    for (const sub of ['1', '2', '3', '4']) await s.draw.join(user(sub), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    assert.equal(await s.draw.record('2026-11'), null, 'a plan not read: no draw yet (it could leave out a player who can win)');
    s.throwPlan = true;
    s.at('2026-12-01T01:06:00Z');
    await s.draw.tick();
    assert.equal(await s.draw.record('2026-11'), null, 'a lookup that threw: no draw yet');
    s.throwPlan = false;
    s.plans[3] = { ...s.plans[3], readFailed: false };
    s.at('2026-12-01T02:06:00Z');
    await s.draw.tick();
    const r = await s.draw.record('2026-11');
    assert.equal(r.entries, 2, 'the admin is not in it; the given Club Legend is');
    assert.equal(r.winner.sub, '1', 'the given Club Legend can win');
  } finally { await s.close(); }
});

test('the prize ends by itself; five days before, one reminder', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    assert.equal((await s.draw.prizeOf('1')).active, true);
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 2);
    assert.match(s.mails[1].subject, /Your month of Club Legend ends on 31 December 2026/);
    assert.match(s.mails[1].html, /<a href="https:\/\/buymeacoffee\.com\/cm0102\/membership"[^>]*>Become a Club Legend<\/a>/, 'the button: Buy Me a Coffee\'s membership page');
    assert.match(s.mails[1].text, /1@example\.com/, 'join with this account\'s email, so the level turns on by itself');
    assert.match(s.mails[1].text, /until 14 January 2027/, 'the cloud saves: two weeks after the prize, then deleted');
    assert.match(s.mails[1].html, /deleted for good/);
    await s.draw.tick();
    assert.equal(s.mails.length, 2, 'one reminder');
    s.at('2026-12-31T00:07:00Z');
    assert.equal((await s.draw.prizeOf('1')).active, false, 'ended');
  } finally { await s.close(); }
});

test('a winner who pays for Squad Player: the reminder says the cloud saves stay with that level, nothing about deleting them', async () => {
  // cloudOwn: Cloud Saves apart from the prize (cloud.mjs planOfSub), here the paid Squad Player membership.
  const s = await setUp({ plans: { 1: { level: 'squad', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad' } } });
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    s.plans[1] = { level: 'legend', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad' };
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 2, 'one reminder');
    const m = s.mails[1];
    assert.match(m.subject, /Your month of Club Legend ends on 31 December 2026/);
    assert.doesNotMatch(m.text + m.html, /deleted/, 'no word of deleting cloud saves');
    assert.match(m.text, /back to your Squad Player level/);
    assert.match(m.text, /cloud saves stay/);
    assert.match(m.html, /Become a Club Legend/, 'still the invitation to keep Club Legend');
    s.plans[1] = { level: 'squad', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad' };
    s.at('2027-01-20T01:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, [], 'nothing deleted');
  } finally { await s.close(); }
});

test('a winner who is a Club Legend already (a gift, or joined after winning): early access and cloud saves stay; not asked to become one', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    s.plans[1] = { level: 'legend', paidLevel: 'legend', cloud: true, cloudOwn: true, ownLevel: 'legend' };
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 2, 'one reminder');
    const m = s.mails[1];
    assert.match(m.subject, /Your month of Club Legend ends on 31 December 2026/);
    assert.match(m.text, /You stay a Club Legend: your early access and cloud saves stay\./);
    assert.doesNotMatch(m.text + m.html, /Become a Club Legend|become a Club Legend|deleted|ends with the prize/, 'not asked to join, nothing deleted, nothing ends');
    s.at('2027-01-20T01:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, [], 'nothing deleted');
  } finally { await s.close(); }
});

test('the membership could not be read: no reminder and not marked sent; the next hour, once it is read, the right one', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    const squad = { level: 'legend', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad' };
    s.plans[1] = { ...squad, cloudOwn: false, ownLevel: 'free', readFailed: true };   // planOf when the membership's read failed
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 1, 'a read that failed: nothing sent (it would say the cloud saves go)');
    assert.equal((await s.draw.prizeOf('1')).reminded, undefined, 'not marked sent');
    const real = s.plans[1];
    s.plans[1] = undefined;
    s.throwPlan = true;                                           // the lookup itself throws (the account's read failed)
    s.at('2026-12-26T02:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 1, 'a lookup that threw: nothing sent');
    s.throwPlan = false;
    s.plans[1] = { ...real, readFailed: false, cloudOwn: true, ownLevel: 'squad' };
    s.at('2026-12-26T03:00:00Z');
    await s.draw.tick();
    assert.equal(s.mails.length, 2, 'read at last: sent');
    assert.match(s.mails[1].text, /back to your Squad Player level/);
    assert.doesNotMatch(s.mails[1].text, /deleted/);
  } finally { await s.close(); }
});

test('two weeks after the prize, the membership could not be read: nothing deleted that hour; deleted the next, once read', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();                                          // the reminder: the two weeks
    s.plans[1] = { level: 'free', paidLevel: null, cloud: false, cloudOwn: false, ownLevel: 'free', readFailed: true };
    s.at('2027-01-14T01:00:00Z');
    await s.draw.tick();
    s.throwPlan = true;
    s.at('2027-01-14T02:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, [], 'a read that failed or threw: nothing deleted');
    s.throwPlan = false;
    s.plans[1] = { level: 'free', paidLevel: null, cloud: false, cloudOwn: false, ownLevel: 'free', readFailed: false };
    s.at('2027-01-14T03:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, ['1'], 'read: no Cloud Saves, deleted');
  } finally { await s.close(); }
});

test('draws before the cut-off: two weeks after the prize its cloud saves are deleted, unless Cloud Saves then; a winner who had saves keeps the original rules', async () => {
  const s = await setUp({ plans: { 2: { level: 'free', paidLevel: null, cloud: false } }, first: '2026-01' });
  try {
    // 2 had cloud saves before the draw (a member once): these draws come before NEW_RULE_FROM, so the rules of their time.
    await s.s3.put('saves/2/b.sav.gz', Buffer.from('x'), { type: 'application/gzip' });
    for (const sub of ['1', '2', '3']) await s.draw.join(user(sub), ok);
    const draws = ['1', '2', '3'].map((sub, i) => ({ month: `2026-${String(9 + i).padStart(2, '0')}`, sub }));
    s.at('2026-12-01T00:06:00Z');
    // One prize each, as three months' draws would give them (the record says who won each month).
    const { createHash } = await import('node:crypto');
    for (const d of draws) {
      const other = s.make(() => 0);
      for (const e of ['1', '2', '3'].filter((x) => x !== d.sub)) await other.leave(user(e));
      await other.admin('draw', d.month);
      for (const e of ['1', '2', '3'].filter((x) => x !== d.sub)) await other.join(user(e), ok);
    }
    void createHash;
    const p1 = await s.draw.prizeOf('1'), p2 = await s.draw.prizeOf('2');
    assert.ok(p1.deleteAfter && !p2.deleteAfter, 'the draw, as at 505b650f: a date only for a winner with no cloud files');
    s.plans[3] = { level: 'legend', paidLevel: 'legend', cloud: true };   // 3 became a Club Legend in time
    s.at('2026-12-26T01:00:00Z');
    await s.draw.tick();                                 // the reminders, which the deletion needs
    assert.ok((await s.draw.prizeOf('1')).deleteAfter, 'the date, with the reminder, for one certain to have had no saves before');
    assert.equal((await s.draw.prizeOf('2')).terms, 'original', 'one who had saves: the original rules, no date');
    s.at('2026-12-31T00:07:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, [], 'not yet: the prize just ended');
    s.at('2027-01-14T01:00:00Z');
    await s.draw.tick();
    assert.deepEqual([...s.dropped].sort(), ['1'], 'two weeks on: the winner with no saves before and no Cloud Saves now; not the one who had saves');
    assert.ok((await s.draw.prizeOf('1')).deleted);
    assert.equal((await s.draw.prizeOf('3')).kept, 'Cloud Saves');
    await s.draw.tick();
    assert.deepEqual([...s.dropped].sort(), ['1'], 'once');
  } finally { await s.close(); }
});

test('the admin: paused, skip a month, draw now; no one to draw; months before the first are not drawn', async () => {
  const s = await setUp();
  try {
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    assert.deepEqual((await s.draw.record('2026-11')).winner, null, 'no entries: no winner, recorded');
    assert.equal(await s.draw.record('2026-10'), null, 'before the first month: nothing');
    await s.draw.join(user('1'), ok);
    await s.draw.admin('pause');
    assert.equal((await s.draw.state(null)).on, false);
    s.at('2027-01-01T00:06:00Z');
    assert.deepEqual(await s.draw.tick(), [], 'paused: no draw');
    assert.equal((await s.draw.admin('draw', '2026-10')).status, 400, 'not a month before the first');
    assert.equal((await s.draw.admin('draw', '2027-01')).status, 400, 'not a month that has not ended');
    assert.equal((await s.draw.admin('draw', '2026-12')).winner.sub, '1', 'Draw now, paused or not');
    await s.draw.admin('resume');
    await s.draw.admin('skip', '2027-01');
    s.at('2027-02-01T00:06:00Z');
    await s.draw.tick();
    assert.equal((await s.draw.record('2027-01')).skipped, true);
    const view = await s.draw.adminView();
    assert.equal(view.paused, false);
    assert.equal(view.first, '2026-11');
    assert.deepEqual(view.draws.map((d) => d.month), ['2027-01', '2026-12', '2026-11'], 'newest first');
    assert.equal(view.entries.length, 1);
    assert.equal(view.entries[0].email, '1@example.com');
    assert.equal(view.entries[0].country, undefined, 'no country is kept');
  } finally { await s.close(); }
});

test('the counts of use: only while a prize runs', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    await s.draw.use('1', 'day');
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    await s.draw.use('1', 'day');
    await s.draw.use('1', 'day');                    // the same day: once
    s.at('2026-12-02T10:00:00Z');
    await s.draw.use('1', 'day');
    await s.draw.use('1', 'save');
    await s.draw.use('1', 'scout');
    await s.draw.use('1', 'scout');
    await s.draw.use('1', 'library');
    await s.draw.use('2', 'save');                   // no prize: nothing
    await s.draw.flush();
    const view = await s.draw.adminView();
    assert.deepEqual(view.draws[0].use, { days: 2, saves: 1, scout: 2, library: 1 });
  } finally { await s.close(); }
});

test('the routes: the banner for everyone, join and leave from the page only, the admin\'s tab for an admin only, the use counted', async () => {
  const s = await setUp();
  const { createApp } = await import('../server.mjs');
  const { createStats } = await import('../stats.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'cm0102-draw-test-'));
  mkdirSync(join(tmp, 'game')); mkdirSync(join(tmp, 'build'));
  writeFileSync(join(tmp, 'game', 'cm0102.exe'), 'MZ');
  writeFileSync(join(tmp, 'm.tsv'), 'x\t2\tcm0102.exe\n');
  const users = { u1: user('1'), boss: user('99', 'The Boss'), gone: user('3') };
  const used = [];
  const draw = { ...s.draw, use: async (sub, kind) => { used.push(`${sub} ${kind}`); } };
  // gone: the session of an account deleted on another device (cloud.mjs liveUserOf: none).
  const cloud = { userOf: (req) => users[req.headers.cookie] ?? null, liveUserOf: async (req) => (req.headers.cookie === 'gone' ? null : users[req.headers.cookie] ?? null),
    handle: (req, res) => { res.writeHead(200); res.end('{}'); } };
  const server = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'm.tsv'), cloud, draw,
    stats: createStats(), admins: ['99@example.com'] });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { cookie, body, headers = {} } = {}) => fetch(`${base}${path}`, { method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    const st = await (await call('GET', '/api/draw')).json();
    assert.equal(st.joined, false);
    assert.equal(st.drawOn, '2026-12-01');
    assert.equal((await call('POST', '/api/draw/join', { cookie: 'u1', body: ok })).status, 403, 'only from the page (its header)');
    assert.equal((await call('POST', '/api/draw/join', { body: ok, headers: { 'x-cm': '1' } })).status, 401, 'signed in only');
    assert.equal((await call('POST', '/api/draw/join', { cookie: 'gone', body: ok, headers: { 'x-cm': '1' } })).status, 401, 'a deleted account\'s session');
    assert.equal((await call('POST', '/api/draw/join', { cookie: 'u1', body: { ...ok, notItaly: false }, headers: { 'x-cm': '1' } })).status, 400);
    assert.equal((await call('POST', '/api/draw/join', { cookie: 'u1', body: ok, headers: { 'x-cm': '1' } })).status, 200);
    assert.equal((await (await call('GET', '/api/draw', { cookie: 'u1' })).json()).joined, true);
    assert.equal((await call('POST', '/api/draw/use', { cookie: 'u1', body: { kind: 'scout' }, headers: { 'x-cm': '1' } })).status, 204);
    assert.equal((await call('POST', '/api/draw/use', { cookie: 'u1', body: { kind: 'day' }, headers: { 'x-cm': '1' } })).status, 400, 'the page reports only the Scout');
    await call('GET', '/api/me', { cookie: 'u1' });
    assert.deepEqual(used, ['1 scout', '1 day'], 'the Scout from the page; a day from /api/me');
    assert.equal((await call('GET', '/api/admin/draw', { cookie: 'u1' })).status, 403, 'not an admin');
    const view = await (await call('GET', '/api/admin/draw', { cookie: 'boss' })).json();
    assert.equal(view.entries.length, 1);
    assert.equal((await call('POST', '/api/admin/draw', { cookie: 'boss', body: { action: 'pause' } })).status, 403, 'only from the admin page');
    assert.equal((await call('POST', '/api/admin/draw', { cookie: 'boss', body: { action: 'pause' }, headers: { 'x-cm': '1' } })).status, 200);
    assert.equal((await (await call('GET', '/api/draw')).json()).on, false);
    // A news email's stop link: the mail app's one-click POST (a form body, no header of the page), or the page's.
    await s.draw.join(user('1'), { ...ok, news: true });
    const oneClick = await fetch(`${base}/api/draw/news-off?t=tok-1`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    assert.equal(oneClick.status, 200);
    assert.equal((await (await call('GET', '/api/draw', { cookie: 'u1' })).json()).news, false, 'news off');
    assert.equal((await call('POST', '/api/draw/news-off', { body: { t: 'tok-1' }, headers: { 'x-cm': '1' } })).status, 200, 'from the page too');
    assert.equal((await call('POST', '/api/draw/news-off?t=nonsense')).status, 400);
    // The header's link opened in a browser (a mail app without one-click, RFC 2369; review C2): it goes to the page,
    // which asks and posts, as for the body's link. The GET alone changes nothing (a mail scanner opens links too).
    await s.draw.join(user('1'), { ...ok, news: true });
    const opened = await fetch(`${base}/api/draw/news-off?t=tok-1`, { redirect: 'manual' });
    assert.equal(opened.status, 302);
    assert.equal(opened.headers.get('location'), '/?news-off=tok-1');
    assert.equal((await (await call('GET', '/api/draw', { cookie: 'u1' })).json()).news, true, 'a GET alone changes nothing');
    assert.equal((await fetch(`${base}/api/draw/news-off?t=${encodeURIComponent('a&b c')}`, { redirect: 'manual' })).headers.get('location'), '/?news-off=a%26b%20c');
    assert.equal((await call('GET', '/api/draw/join')).status, 405, 'the other routes: still POST only');
    assert.equal((await call('POST', '/api/draw/leave', { cookie: 'u1', headers: { 'x-cm': '1' } })).status, 200);
    assert.equal((await (await call('GET', '/api/draw', { cookie: 'u1' })).json()).joined, false);
  } finally {
    server.close();
    rmSync(tmp, { recursive: true, force: true });
    await s.close();
  }
});

test('a prize whose reminder was never accepted: its cloud saves are not deleted by the draw (the rule for every account tells first)', async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('1'), ok);
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    s.mail.fail = true;
    for (const d of ['2026-12-26T01:00:00Z', '2026-12-28T01:00:00Z', '2026-12-31T00:07:00Z', '2027-01-20T00:00:00Z']) { s.at(d); await s.draw.tick(); }
    assert.deepEqual(s.dropped, [], 'never told: never deleted');
    const p = await s.draw.prizeOf('1');
    assert.ok(!p.deleteAfter, 'no date was ever given: cloudend.mjs\'s rule for every account, which tells first, applies');
  } finally { await s.close(); }
});

test("after the draw, those who asked for news hear who won, that they are in the next draw, and how to be a Club Legend now", async () => {
  const s = await setUp({ plans: { 5: { level: 'legend', paidLevel: 'legend' }, 6: { level: 'legend', admin: true } } });
  try {
    await s.draw.join(user('1', 'Ana Silva'), { ...ok, news: true });           // the winner (pick 0: the first by id)
    await s.draw.join(user('2', 'Bruno Costa'), { ...ok, news: true, lang: 'pt' });
    await s.draw.join(user('3', 'Carl Berg'), ok);                               // no news asked for
    await s.draw.join(user('4', 'Dora Lind'), { ...ok, news: true });
    await s.draw.join(user('5', 'Eve Paid'), { ...ok, news: true });             // pays for Club Legend already
    await s.draw.join(user('6', 'Finn Admin'), { ...ok, news: true });           // an admin
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    await s.draw.newsSent();
    const to = s.mails.map((m) => m.to).sort();
    assert.deepEqual(to, ['1@example.com', '2@example.com', '4@example.com'], 'the winner\'s own email, and the news to 2 and 4 only');
    const dora = s.mails.find((m) => m.to === '4@example.com');
    assert.match(dora.subject, /The December 2026 draw: Ana S\. won/);
    assert.match(dora.text, /Thank you for taking part, Dora!/);
    assert.match(dora.text, /1 January 2027/, 'the next draw\'s day');
    assert.match(dora.text, /You are in it already/);
    assert.match(dora.text, /4@example\.com/, 'the email to become a Club Legend with');
    assert.match(dora.html, /href="https:\/\/buymeacoffee\.com\/cm0102\/membership"[^>]*>Become a Club Legend</);
    assert.match(dora.html, /href="https:\/\/cm0102\.app\/\?news-off=tok-4"[^>]*>Stop these emails</);
    assert.match(dora.text, /https:\/\/cm0102\.app\/\?news-off=tok-4/);
    assert.deepEqual(dora.headers, { 'List-Unsubscribe': '<https://cm0102.app/api/draw/news-off?t=tok-4>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    const bruno = s.mails.find((m) => m.to === '2@example.com');
    assert.notEqual(bruno.subject, dora.subject, 'in the language the player joined in');
    // Stop: news off, the entry stays; a token of no one changes nothing.
    assert.equal((await s.draw.newsOff('nonsense')).status, 400);
    assert.deepEqual(await s.draw.newsOff('tok-4'), { ok: true });
    assert.equal((await s.draw.state(user('4'))).news, false);
    assert.equal((await s.draw.state(user('4'))).joined, true, 'still in the draw');
    s.mails.length = 0;
    s.at('2027-01-01T00:06:00Z');
    await s.draw.tick();
    await s.draw.newsSent();
    assert.ok(!s.mails.some((m) => m.to === '4@example.com'), 'no news after the stop');
  } finally { await s.close(); }
});

test("no stop link, no news: a draw without newsToken sends only the winner's email", async () => {
  const s = await setUp();
  try {
    const d = createDraw({ s3: s.s3, cloud: { planOfSub: async () => ({ level: 'free' }), accounts: async () => [] }, mail: s.mail, now: () => Date.parse('2026-12-01T00:06:00Z'),
      first: '2026-11', site: 'https://cm0102.app', log: () => {}, pick: () => 0, pace: 0 });
    await d.join(user('1'), { ...ok, news: true });
    await d.join(user('2'), { ...ok, news: true });
    await d.tick();
    await d.newsSent();
    assert.deepEqual(s.mails.map((m) => m.to), ['1@example.com']);
  } finally { await s.close(); }
});

test("the news reads each player's answer again just before their email: a stop during the batch is kept", async () => {
  const s = await setUp();
  try {
    for (const [sub, name] of [['1', 'Ana Silva'], ['2', 'Bruno Costa'], ['4', 'Dora Lind'], ['5', 'Erik Moe']]) await s.draw.join(user(sub, name), { ...ok, news: true });
    const send = s.mail.send;
    s.mail.send = async (m) => {
      if (m.to === '2@example.com') await s.draw.newsOff('tok-4');           // Dora stops while Bruno's email goes
      if (m.to === '2@example.com') s.fake.faults.failGets = 3, s.fake.faults.failGetMatch = /entries\/5\.json$/;   // Erik's answer cannot be read (the store client tries 3 times)
      return send(m);
    };
    s.at('2026-12-01T00:06:00Z');
    await s.draw.tick();
    await s.draw.newsSent();
    assert.deepEqual(s.mails.map((m) => m.to).sort(), ['1@example.com', '2@example.com'],
      'not to Dora (stopped meanwhile), nor to Erik (his answer not read: no email on a guess)');
  } finally { await s.close(); }
});

test("a stop link whose entry cannot be read says so (try again), and changes nothing", async () => {
  const s = await setUp();
  try {
    await s.draw.join(user('4'), { ...ok, news: true });
    Object.assign(s.fake.faults, { failGets: 3, failGetMatch: /entries\/4\.json$/ });   // the store client tries 3 times
    const r = await s.draw.newsOff('tok-4');
    assert.equal(r.status, 503, JSON.stringify(r));
    assert.equal((await s.draw.state(user('4'))).news, true, 'still on: nothing was done');
    assert.deepEqual(await s.draw.newsOff('tok-4'), { ok: true }, 'the next try works');
    assert.equal((await s.draw.state(user('4'))).news, false);
  } finally { await s.close(); }
});

// The prize's cloud saves (the owner, 13 December 2026): a winner who pays (Cloud Saves of their own) keeps them with the
// membership, no date and no word of deleting. Any other winner: deleted two weeks after the prize ends (never less than 13
// whole days after the email that tells the date), whenever the saves were made, unless the account has Cloud Saves at
// that moment. Decided at the reminder, from the plan then; no look at saves from before the prize or at any file's date.
const winAt = async (s, sub, saveModified) => {
  await s.draw.join(user(sub), ok);
  if (saveModified) s.fake.objects.set(`saves/${sub}/old.sav`, { body: Buffer.from('save'), etag: '"s"', type: 'application/octet-stream', meta: {}, modified: saveModified });
  s.at('2027-01-01T00:10:00Z');                                  // the draw of December, in the Christmas week's two days
  await s.draw.tick();
  return s.draw.prizeOf(sub);
};
const prizeAt = async (s, sub) => JSON.parse((await s.s3.getBuffer(`prizes/${sub}.json`)).toString());
const remind = async (s, p) => { s.at(new Date(Date.parse(p.until) - 3 * 86400000).toISOString()); await s.draw.tick(); return prizeAt(s, '1'); };
const squadOwn = { level: 'squad', paidLevel: 'squad', cloud: true, cloudOwn: true, ownLevel: 'squad' };

test('a non-paying winner gets deleteAfter = the prize end + 14 days, with the reminder, whatever saves they had or when they were made', async () => {
  for (const modified of ['2026-11-25T10:00:00.000Z', '2026-12-28T15:00:00.000Z', null]) {
    const s = await setUp({ start: '2026-11-20T10:00:00Z' });
    try {
      const p = await winAt(s, '1', modified);
      assert.equal(p.deleteAfter, undefined, 'no date at the draw');
      const r = await remind(s, p);
      assert.equal(r.deleteAfter, new Date(Date.parse(p.until) + 14 * 86400000).toISOString(), `saves modified ${modified}`);
      const day = new Date(r.deleteAfter).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
      const mail = s.mails.find((m) => /ends on/.test(m.subject));
      assert.match(mail.text, new RegExp(`stay in the cloud until ${day}; then they are deleted for good`));
      assert.match(mail.text, /your cloud saves stay/i, 'and that becoming a Club Legend keeps them');
      assert.doesNotMatch(mail.text, /12 months|may be deleted/);
    } finally { await s.close(); }
  }
});

test('a paying winner (Cloud Saves of their own, a membership or a gift) gets no deleteAfter and no word of deleting; the saves stay', async () => {
  const s = await setUp({ start: '2026-11-20T10:00:00Z' });
  try {
    const p = await winAt(s, '1', '2026-11-25T10:00:00.000Z');
    s.plans['1'] = squadOwn;                                      // paying by the time of the reminder
    const r = await remind(s, p);
    assert.equal(r.deleteAfter, null, 'no date');
    assert.ok(r.reminded);
    const mail = s.mails.find((m) => /ends on/.test(m.subject));
    assert.match(mail.text, /your cloud saves stay with it/, 'the saves stay with the membership');
    assert.doesNotMatch(mail.text, /deleted for good/);
    s.at('2027-03-01T00:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, [], 'nothing is ever deleted');
  } finally { await s.close(); }
});

test('a plan that cannot be read at the reminder waits for the next hour; the date comes with the email', async () => {
  const s = await setUp({ start: '2026-11-20T10:00:00Z' });
  try {
    const p = await winAt(s, '1', null);
    s.throwPlan = true;
    s.at(new Date(Date.parse(p.until) - 3 * 86400000).toISOString());
    await s.draw.tick();
    assert.equal((await prizeAt(s, '1')).reminded, undefined, 'not told, no date');
    s.throwPlan = false;
    s.at(new Date(Date.parse(p.until) - 3 * 86400000 + 3600000).toISOString());
    await s.draw.tick();
    assert.ok((await prizeAt(s, '1')).deleteAfter);
  } finally { await s.close(); }
});

test('at day 14: a winner who joined (Cloud Saves then) keeps the saves; one with old saves and no membership loses them', async () => {
  for (const [joined, kept] of [[true, true], [false, false]]) {
    const s = await setUp({ start: '2026-11-20T10:00:00Z' });
    try {
      const p = await winAt(s, '1', '2026-11-25T10:00:00.000Z');
      const r = await remind(s, p);                              // told the date, not paying
      if (joined) s.plans['1'] = squadOwn;                       // joined before day 14
      s.at(new Date(Date.parse(r.deleteAfter) + 3600000).toISOString());
      await s.draw.tick();
      const after = await prizeAt(s, '1');
      assert.deepEqual(s.dropped, kept ? [] : ['1'], joined ? 'joined in time: nothing is deleted' : 'no membership: the cloud files go');
      assert.equal(Boolean(after.kept), kept);
      assert.equal(Boolean(after.deleted), !kept);
    } finally { await s.close(); }
  }
});

// The award drawn on 1 December 2026 (the record's month 2026-11) and any drawn before NEW_RULE_FROM keep the rules
// published at their draw (505b650f): a winner who had cloud files before the prize, or one where that cannot be told for
// sure, gets the original email ("after that they may be deleted"), no deleteAfter and no deletion by the draw; only one
// certain to have had none gets the rule of 13 December 2026. Draws from 1 January 2027 have the new rule whatever.
const fileAt = (s, key, modified) => s.fake.objects.set(key, { body: Buffer.from('save'), etag: '"s"', type: 'application/octet-stream', meta: {}, modified });
const decemberAward = async (s, before = null) => {
  await s.draw.join(user('1'), ok);
  if (before) fileAt(s, 'saves/1/old.sav.gz', before);
  s.at('2026-12-01T00:06:00Z');                                  // the draw held on 1 December 2026
  await s.draw.tick();
  return prizeAt(s, '1');
};
const reminderOf = (s) => s.mails.find((m) => /ends on/.test(m.subject));

test('the December award: a winner who had cloud saves before the prize keeps the original rules (email and schedule)', async () => {
  const s = await setUp();
  try {
    const p = await decemberAward(s, '2026-11-25T10:00:00.000Z');
    assert.equal(p.month, '2026-11');
    assert.equal(p.deleteAfter, undefined, 'the draw, as at 505b650f: no date for a winner with cloud files');
    fileAt(s, 'saves/1/old.sav.gz', '2026-12-20T10:00:00.000Z');   // overwritten in the prize: the store's date is new now
    const r = await remind(s, p);
    assert.ok(r.reminded);
    assert.equal(r.terms, 'original');
    assert.equal(r.deleteAfter, null, 'no deletion date');
    assert.equal(r.keepUntil, '2027-12-31T00:06:00.000Z', 'kept until the day the email names: the prize end + 1 year');
    const mail = reminderOf(s);
    assert.match(mail.text, /stay in the cloud until 31 December 2027; after that they may be deleted for good/);
    assert.doesNotMatch(mail.text, /then they are deleted for good/);
    for (const t of ['2027-01-14T01:00:00Z', '2027-02-01T00:00:00Z', '2027-12-30T00:00:00Z']) { s.at(t); await s.draw.tick(); }
    assert.deepEqual(s.dropped, [], 'the draw never deletes them');
  } finally { await s.close(); }
});

test('the December award: the draw found no files, but one in the store is dated before the prize: the original rules', async () => {
  const s = await setUp();
  try {
    const p = await decemberAward(s);
    assert.ok(p.deleteAfter, 'the draw found no files');
    fileAt(s, 'sets/1/old.zip', '2026-11-20T10:00:00.000Z');       // a list that missed it at the draw
    const r = await remind(s, p);
    assert.equal(r.terms, 'original');
    assert.equal(r.deleteAfter, null);
    assert.match(reminderOf(s).text, /may be deleted for good/);
    s.at('2027-01-20T00:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, []);
  } finally { await s.close(); }
});

test('the December award: a check that fails or cannot be told keeps the original rules', async () => {
  // a list that fails at the reminder; a record with no date from its draw (written by a later code, or changed)
  for (const kind of ['list fails', 'no date from the draw']) {
    const s = await setUp();
    try {
      let p = await decemberAward(s);
      if (kind === 'list fails') {
        const list = s.s3.list;
        s.s3.list = async (prefix, ...rest) => { if (prefix.startsWith('saves/1/')) throw new Error('the store is down'); return list.call(s.s3, prefix, ...rest); };
      } else {
        const { deleteAfter, ...rest } = p;
        void deleteAfter;
        await s.s3.put('prizes/1.json', Buffer.from(JSON.stringify(rest)), { type: 'application/json' });
        p = rest;
      }
      const r = await remind(s, p);
      assert.equal(r.terms, 'original', kind);
      assert.equal(r.deleteAfter, null, kind);
      assert.match(reminderOf(s).text, /may be deleted for good/, kind);
      s.at('2027-01-20T00:00:00Z');
      await s.draw.tick();
      assert.deepEqual(s.dropped, [], kind);
    } finally { await s.close(); }
  }
});

test('the December award: certain there were no older files (none at the draw, none dated before): the new rule', async () => {
  const s = await setUp();
  try {
    const p = await decemberAward(s);
    fileAt(s, 'saves/1/new.sav.gz', '2026-12-10T10:00:00.000Z');   // made with the prize
    const r = await remind(s, p);
    assert.equal(r.terms, undefined);
    assert.equal(r.deleteAfter, '2027-01-14T00:06:00.000Z', 'the prize end + 14 days');
    assert.match(reminderOf(s).text, /until 14 January 2027; then they are deleted for good/);
  } finally { await s.close(); }
});

test('a draw after the cut-off (1 January 2027) gets the new rule, whatever saves the winner had', async () => {
  const s = await setUp();
  try {
    const p = await winAt(s, '1', '2026-11-25T10:00:00.000Z');
    assert.equal(p.month, '2026-12');
    const r = await remind(s, p);
    assert.equal(r.terms, undefined);
    assert.equal(r.deleteAfter, new Date(Date.parse(p.until) + 14 * 86400000).toISOString());
    assert.match(reminderOf(s).text, /then they are deleted for good/);
  } finally { await s.close(); }
});

test('C124: a December award whose reminder is never accepted still keeps the original rules when the prize ends', async () => {
  const s = await setUp();
  try {
    const p = await decemberAward(s, '2026-11-25T10:00:00.000Z');
    s.mail.fail = true;                                          // the mail provider refuses every reminder
    for (let t = Date.parse(p.until) - 5 * 86400000 + 3600000; t < Date.parse(p.until); t += 12 * 3600000) { s.at(new Date(t).toISOString()); await s.draw.tick(); }
    assert.equal((await prizeAt(s, '1')).reminded, undefined, 'never told');
    s.at(new Date(Date.parse(p.until) + 3600000).toISOString());
    await s.draw.tick();
    const r = await prizeAt(s, '1');
    assert.equal(r.terms, 'original', 'the rules of its draw, without the email');
    assert.equal(r.keepUntil, '2027-12-31T00:06:00.000Z');
    assert.equal(r.deleteAfter, null);
    s.at('2027-02-01T00:00:00Z');
    await s.draw.tick();
    assert.deepEqual(s.dropped, []);
  } finally { await s.close(); }
});
