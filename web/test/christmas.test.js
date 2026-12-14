// Christmas 2026 (christmas.js, christmas.mjs, cloud.mjs planOf; docs/superpowers/specs/2026-12-07-christmas-design.md):
// every signed-in account a Club Legend from 24 December 00:00 to 1 January 24:00 UTC, a higher level stays and none
// goes down; the end follows the draw prize's rules (a warm reminder, then two weeks), never cloudend's goodbye; an
// admin's "Pretend the date is …" on the preview.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCloud } from '../cloud.mjs';
import { createS3 } from '../s3.mjs';
import { createApp } from '../server.mjs';
import { createChristmas, deleteAfterOf, HAD_KEY, recordKey } from '../christmas.mjs';
import { createCloudEnd } from '../cloudend.mjs';
import { CHRISTMAS, cardOn, christmasLevel, pretendDay, snowOn } from '../christmas.js';
import { christmasMail } from '../drawmail.js';
import { createDraw } from '../draw.mjs';
import { createStats } from '../stats.mjs';
import { levelsFromEnv } from '../levels.mjs';
import { memberKey } from '../billing.mjs';
import { fakeGoogle, fakeS3 } from './fakes.mjs';

const T = (iso) => Date.parse(iso);
let tmp, s3fake, s3, google;
before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'cm0102-christmas-test-'));
  mkdirSync(join(tmp, 'game'));
  writeFileSync(join(tmp, 'manifest.tsv'), '');
  s3fake = await fakeS3();
  google = await fakeGoogle();
  s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
});
after(() => { s3fake.close(); google.close(); rmSync(tmp, { recursive: true, force: true }); });

// A site with the Christmas window and a clock the test moves.
async function site({ pretendOn = false, christmas = CHRISTMAS.level, stats = null } = {}) {
  const clock = { t: T('2026-12-10T12:00:00Z') };
  const cloud = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 's'.repeat(40), google: google.google,
    log: () => {}, isAdmin: (e) => e === 'boss@example.com', christmas, pretendOn, clock: () => clock.t,
    coffee: { secret: 'x', url: 'https://buymeacoffee.com/x/membership', levels: levelsFromEnv({}) } });
  const server = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'manifest.tsv'), cloud,
    ...(stats ? { stats, admins: ['boss@example.com'], channel: 'preview' } : {}) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  async function signIn(user) {
    google.user = { email_verified: true, ...user };
    const start = await fetch(`${base}/auth/google/start`, { redirect: 'manual' });
    const oauth = start.headers.getSetCookie()[0].split(';')[0];
    const atGoogle = await fetch(start.headers.get('location'), { redirect: 'manual' });
    const back = await fetch(atGoogle.headers.get('location'), { redirect: 'manual', headers: { cookie: oauth } });
    const jar = new Map(back.headers.getSetCookie().filter((c) => c.startsWith('cm_session=')).map((c) => c.split(';')[0].split('=')));
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const keep = (r) => { for (const c of r.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); } return r; };
    return {
      me: async () => (await (await fetch(`${base}/api/me`, { headers: { cookie: cookie() } })).json()),
      pretend: (day) => fetch(`${base}/api/admin/pretend`, { method: 'POST', body: JSON.stringify({ day }), headers: { cookie: cookie(), 'x-cm': '1' } }).then(keep),
    };
  }
  return { cloud, clock, signIn, at: (iso) => { clock.t = T(iso); }, close: () => server.close() };
}

test('the windows: the level 24 December 00:00 to 1 January 24:00 UTC; the card 20 December to 6 January; the snow 20 December to 1 January', () => {
  assert.equal(christmasLevel(T('2026-12-23T23:59:59.999Z')), false);
  assert.equal(christmasLevel(T('2026-12-24T00:00:00Z')), true);
  assert.equal(christmasLevel(T('2027-01-01T23:59:59.999Z')), true);
  assert.equal(christmasLevel(T('2027-01-02T00:00:00Z')), false);
  assert.deepEqual([cardOn(T('2026-12-19T23:59:59Z')), cardOn(T('2026-12-20T00:00:00Z')), cardOn(T('2027-01-06T23:59:59Z')), cardOn(T('2027-01-07T00:00:00Z'))],
    [false, true, true, false]);
  assert.deepEqual([snowOn(T('2026-12-19T23:59:59Z')), snowOn(T('2026-12-20T00:00:00Z')), snowOn(T('2027-01-01T23:59:59Z')), snowOn(T('2027-01-02T00:00:00Z'))],
    [false, true, true, false]);
  assert.equal(pretendDay('2026-12-24'), '2026-12-24');
  assert.equal(pretendDay('2026-13-24'), null);
  assert.equal(pretendDay('<b>'), null);
});

test('planOf: Club Legend from 24 December 00:00 to 1 January 24:00 UTC for a signed-in account, named for the account dialog', async () => {
  const s = await site();
  try {
    const p = await s.signIn({ sub: '7000001', email: 'free@example.com', name: 'Free One' });
    s.at('2026-12-23T23:59:59.999Z');
    let u = (await p.me()).user;
    assert.deepEqual([u.level, u.cloud, u.cloudFrom, u.christmas], ['free', false, null, null], 'the last moment before');
    s.at('2026-12-24T00:00:00Z');
    let me = await p.me();
    u = me.user;
    assert.deepEqual([u.level, u.cloud, u.cloudFrom], ['legend', true, 'christmas'], 'from 24 December 00:00');
    assert.deepEqual(u.christmas, { until: '2027-01-02T00:00:00Z' }, 'the account dialog names it');
    assert.equal(me.early.legend, true, 'early access with it');
    assert.equal(u.kept, null);
    s.at('2027-01-01T23:59:59.999Z');
    assert.equal((await p.me()).user.level, 'legend', 'the last moment of 1 January');
    s.at('2027-01-02T00:00:00Z');
    u = (await p.me()).user;
    assert.deepEqual([u.level, u.cloud, u.cloudFrom, u.christmas], ['free', false, null, null], '1 January 24:00: as before');
    const plan = await s.cloud.planOfSub('7000001');
    assert.equal(plan.christmasUntil, null);
    s.at('2026-12-25T10:00:00Z');
    const during = await s.cloud.planOfSub('7000001');
    assert.deepEqual([during.level, during.cloud, during.from, during.christmasUntil, during.cloudOwn, during.ownLevel],
      ['legend', true, 'christmas', '2027-01-02T00:00:00Z', false, 'free'], 'the admin page and the end\'s rule see where it comes from');
  } finally { s.close(); }
});

test('a higher level stays, and nobody\'s level goes down', async () => {
  const s = await site();
  try {
    s.at('2026-12-25T10:00:00Z');
    const levels = { free: null, squad: 'squad', legend: 'legend' };
    for (const [i, [name, gift]] of Object.entries(levels).entries()) {
      const sub = `710000${i}`;
      const p = await s.signIn({ sub, email: `l${i}@example.com`, name: `L ${i}` });
      if (gift) await s.cloud.give(sub, gift, 'test');
      s.at('2026-12-10T10:00:00Z');
      const outside = (await p.me()).user;
      s.at('2026-12-25T10:00:00Z');
      const inside = (await p.me()).user;
      assert.equal(inside.level, 'legend', `${name}: a Club Legend at Christmas`);
      assert.ok(['free', 'supporter', 'squad', 'legend'].indexOf(inside.level) >= ['free', 'supporter', 'squad', 'legend'].indexOf(outside.level), `${name}: not lower`);
      if (name === 'legend') {
        assert.equal(inside.christmas, null, 'a Club Legend already: not named a Christmas one');
        assert.equal(inside.cloudFrom, 'given', 'its own gift');
      }
      if (name === 'squad') {
        assert.deepEqual(inside.christmas, { until: '2027-01-02T00:00:00Z' }, 'raised to Club Legend by Christmas');
        assert.equal(inside.cloudFrom, 'given', 'Cloud Saves of its own: still its gift\'s');
        assert.equal((await s.cloud.planOfSub(sub)).cloudOwn, true);
      }
    }
    // An admin is a Club Legend anyway.
    const boss = await s.signIn({ sub: '7100009', email: 'boss@example.com', name: 'Boss' });
    const u = (await boss.me()).user;
    assert.deepEqual([u.level, u.christmas], ['legend', null]);
    // A prize of the draw at Christmas: the prize's, with its own end.
    const w = await s.signIn({ sub: '7100008', email: 'won@example.com', name: 'Won' });
    s3fake.objects.set('prizes/7100008.json', { body: Buffer.from(JSON.stringify({ sub: '7100008', level: 'legend', from: new Date(Date.now() - 86400000).toISOString(),
      until: new Date(Date.now() + 20 * 86400000).toISOString(), month: '2026-11' })), etag: '"p"', type: 'application/json', meta: {}, modified: new Date().toISOString() });
    const wu = (await w.me()).user;
    assert.deepEqual([wu.level, wu.cloudFrom, wu.christmas], ['legend', 'prize', null]);
  } finally { s.close(); }
});

test('a site without the window (the tests, CM_CHRISTMAS=off): no Christmas level', async () => {
  const s = await site({ christmas: null });
  try {
    s.at('2026-12-25T10:00:00Z');
    const p = await s.signIn({ sub: '7200001', email: 'off@example.com', name: 'Off' });
    assert.equal((await p.me()).user.level, 'free');
  } finally { s.close(); }
});

test('pretend the date: an admin on the preview sees the page as a player without a level would that day; nobody else can', async () => {
  const s = await site({ pretendOn: true });
  try {
    s.at('2026-12-10T10:00:00Z');
    const boss = await s.signIn({ sub: '7300001', email: 'boss@example.com', name: 'Boss' });
    let me = await boss.me();
    assert.deepEqual([me.pretend, me.user.level, me.user.admin], [undefined, 'legend', true]);
    assert.equal((await boss.pretend('2026-12-20')).status, 200);
    me = await boss.me();
    assert.deepEqual([me.pretend, me.user.level, me.user.cloud, me.early.legend, me.user.admin], ['2026-12-20', 'free', false, false, true],
      '20 December: a player without a level (the admin panel stays)');
    await boss.pretend('2026-12-24');
    me = await boss.me();
    assert.deepEqual([me.pretend, me.user.level, me.user.cloudFrom, me.user.christmas], ['2026-12-24', 'legend', 'christmas', { until: '2027-01-02T00:00:00Z' }]);
    // After Christmas: the cloud saves as they would be kept, until the last day.
    s3fake.objects.set('saves/7300001/a.gz', { body: Buffer.from('x'), etag: '"a"', type: 'application/gzip', meta: {}, modified: new Date().toISOString() });
    await boss.pretend('2027-01-02');
    me = await boss.me();
    assert.deepEqual([me.user.level, me.user.cloud, me.user.kept], ['free', false, { count: 1, until: '2027-01-15T00:00:00.000Z', christmas: true }]);
    await boss.pretend('2027-01-16');
    assert.equal((await boss.me()).user.kept, null, 'gone after the two weeks');
    assert.equal((await s.cloud.planOfSub('7300001')).level, 'legend', 'the server\'s own gates: the admin as ever');
    await boss.pretend(null);
    me = await boss.me();
    assert.deepEqual([me.pretend, me.user.level], [undefined, 'legend'], 'off again');
    assert.equal((await boss.pretend('24 Dec')).status, 400);
    const player = await s.signIn({ sub: '7300002', email: 'player@example.com', name: 'Player' });
    assert.equal((await player.pretend('2026-12-24')).status, 403, 'not an admin');
    assert.equal((await player.me()).pretend, undefined);
  } finally { s.close(); }
  const main = await site({ pretendOn: false });
  try {
    const boss = await main.signIn({ sub: '7300001', email: 'boss@example.com', name: 'Boss' });
    assert.equal((await boss.pretend('2026-12-24')).status, 403, 'the main site: never');
  } finally { main.close(); }
});

// The end: a store with accounts 1..6, plans the test sets, and a mailer.
async function endSetUp() {
  const fake = await fakeS3();
  const store = createS3({ endpoint: fake.endpoint, bucket: fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  let now = T('2026-12-20T10:00:00Z');
  const mails = [], dropped = [];
  const mailer = { on: true, fail: false, send: async (m) => { if (mailer.fail) return false; mails.push(m); return true; } };
  // 1: cloud files from before Christmas (a member whose membership ends at Christmas); 2: cloud saves only through
  // Christmas; 3: signed in, nothing in the cloud; 4: a member who joins at Christmas; 5: a draw winner with the prize's
  // own two weeks; 6: cloud saves through Christmas, mail refused.
  const plans = { 1: { cloud: false }, 2: { cloud: false }, 3: { cloud: false }, 4: { cloud: true }, 5: { cloud: false }, 6: { cloud: false } };
  const accounts = ['1', '2', '3', '4', '5', '6'].map((sub) => ({ sub, email: `${sub}@example.com`, name: `P ${sub}` }));
  const cloud = { planOfSub: async (sub) => plans[sub] ?? null, accounts: async () => accounts, dropCloudFiles: async (sub) => { dropped.push(sub); } };
  const put = (key, modified) => { fake.objects.set(key, { body: Buffer.from('x'), etag: '"x"', type: 'application/octet-stream', meta: {}, modified }); };
  put('saves/1/a.gz', '2026-11-30T10:00:00.000Z');
  const xmas = createChristmas({ s3: store, cloud, mail: { on: true, send: (m) => (m.to === '6@example.com' ? Promise.resolve(false) : mailer.send(m)) },
    now: () => now, site: 'https://cm0102.app', joinUrl: 'https://buymeacoffee.com/x/membership', log: () => {} });
  const end = createCloudEnd({ s3: store, cloud, mail: mailer, now: () => now, christmas: xmas, from: '2026-12-29', site: 'https://cm0102.app', log: () => {} });
  return { fake, store, xmas, end, mails, dropped, plans, put, at: (iso) => { now = T(iso); }, close: () => fake.close() };
}
const rec = async (s, sub) => { const b = await s.store.getBuffer(recordKey(sub)); return b ? JSON.parse(b.toString()) : null; };

test('the end: a warm reminder to an account whose cloud saves came only through Christmas, two weeks, then they go; never the goodbye', async () => {
  const s = await endSetUp();
  try {
    s.at('2026-12-10T10:00:00Z');
    assert.deepEqual(await s.xmas.tick(), [], 'long before: nothing');
    assert.equal(await s.store.getBuffer(HAD_KEY), null);
    s.at('2026-12-23T06:00:00Z');
    await s.xmas.tick();
    assert.deepEqual(JSON.parse((await s.store.getBuffer(HAD_KEY)).toString()).subs, ['1'], 'the day before: who had cloud files');
    // Christmas: cloud saves of 2, 5 and 6 (5's prize has its own rule).
    s.put('saves/2/a.gz', '2026-12-26T10:00:00.000Z');
    s.put('saves/2/b.gz', '2026-12-27T10:00:00.000Z');
    s.put('saves/5/a.gz', '2026-12-26T10:00:00.000Z');
    s.put('saves/6/a.gz', '2026-12-26T10:00:00.000Z');
    s.put('saves/4/a.gz', '2026-12-26T10:00:00.000Z');
    s.put('saves/1/a.gz', '2026-12-28T10:00:00.000Z');                // touched at Christmas: still from before
    await s.store.put('prizes/5.json', Buffer.from(JSON.stringify({ sub: '5', deleteAfter: '2027-01-14T00:00:00Z' })), { type: 'application/json' });
    s.at('2026-12-30T10:00:00Z');
    assert.deepEqual(await s.xmas.tick(), [], 'during the week: nothing');
    assert.equal(await s.xmas.covers('2'), false);
    // The end.
    s.at('2027-01-02T00:30:00Z');
    assert.equal(await s.xmas.covers('2'), true, 'before its record: covered already (cloudend waits)');
    assert.equal(await s.xmas.covers('1'), false, 'cloud files from before: the rule for every account');
    const done = await s.xmas.tick();
    assert.deepEqual(done, [{ found: '2' }, { reminded: '2' }, { found: '6' }], 'only 2 reminded; 6\'s email was refused');
    assert.equal(s.mails.length, 1);
    const m = s.mails[0];
    assert.equal(m.to, '2@example.com');
    assert.match(m.text, /Hope you enjoyed Christmas as a Club Legend\. Your cloud saves stay until 15 January 2027: download them, or keep them with a membership\./);
    assert.doesNotMatch(m.text + m.html, /sorry to see you go/i, 'never the goodbye');
    assert.equal((await rec(s, '2')).deleteAfter, '2027-01-16T00:00:00.000Z', 'two weeks after the end');
    assert.equal((await rec(s, '6')).deleteAfter, undefined, 'no reminder accepted: no day');
    // cloudend: the goodbye goes to 1 only (its own membership ended), never to 2 or 6.
    await s.end.tick();
    s.at('2027-01-02T01:40:00Z');
    await s.end.tick();
    await s.xmas.tick();
    assert.deepEqual(s.mails.filter((x) => /sorry to see you go/i.test(x.subject)).map((x) => x.to), ['1@example.com']);
    assert.equal(s.mails.filter((x) => x.to === '2@example.com').length, 1, 'reminded once');
    // Two weeks on.
    s.at('2027-01-15T23:30:00Z');
    await s.xmas.tick();
    assert.deepEqual(s.dropped, [], 'not before the day');
    s.at('2027-01-16T00:30:00Z');
    await s.xmas.tick();
    assert.ok(s.dropped.includes('2'), '2\'s cloud saves deleted');
    assert.ok(!s.dropped.includes('6'), 'never deleted without an accepted reminder');
    assert.ok(!s.dropped.includes('4') && !s.dropped.includes('5'), 'a member, and the prize\'s own rule');
    assert.ok((await rec(s, '2')).deleted);
    assert.equal(await s.xmas.covers('2'), false, 'done: a later end is the rule for every account');
    await s.xmas.tick();
    assert.equal(s.dropped.filter((x) => x === '2').length, 1, 'once');
  } finally { s.close(); }
});

test('the end: joining within the two weeks keeps the cloud saves; a reminder late gives 13 whole days at least', async () => {
  const s = await endSetUp();
  try {
    s.at('2026-12-23T06:00:00Z');
    await s.xmas.tick();
    s.put('saves/2/a.gz', '2026-12-26T10:00:00.000Z');
    s.at('2027-01-02T00:30:00Z');
    await s.xmas.tick();
    s.plans[2] = { cloud: true };
    s.at('2027-01-10T00:30:00Z');
    await s.xmas.tick();
    assert.equal((await rec(s, '2')).kept, 'Cloud Saves');
    s.at('2027-01-17T00:30:00Z');
    await s.xmas.tick();
    assert.deepEqual(s.dropped, [], 'kept');
    assert.equal(deleteAfterOf(T('2027-01-02T00:30:00Z')), '2027-01-16T00:00:00.000Z');
    assert.equal(deleteAfterOf(T('2027-01-05T09:00:00Z')), '2027-01-19T00:00:00.000Z', 'reminded late: still 13 whole days');
  } finally { s.close(); }
});

test('the end: a list of who had cloud files made late counts files by their date', async () => {
  const s = await endSetUp();
  try {
    s.put('saves/2/a.gz', '2026-12-24T03:00:00.000Z');                // made at Christmas, before the list
    s.at('2026-12-24T05:00:00Z');                                      // the server was down the day before
    await s.xmas.tick();
    assert.deepEqual(JSON.parse((await s.store.getBuffer(HAD_KEY)).toString()).subs, ['1']);
  } finally { s.close(); }
});

test('the reminder email: the spec\'s words, a download, a membership; in another language too', () => {
  const t = (en, vars) => (vars ? en.replace(/\{(\w+)\}/g, (_, k) => vars[k]) : en);
  const m = christmasMail(t, { until: '15 January 2027', email: 'p@example.com', site: 'https://cm0102.app', joinUrl: 'https://buymeacoffee.com/x/membership' });
  assert.equal(m.subject, 'Hope you enjoyed Christmas as a Club Legend');
  assert.match(m.html, /download them, or keep them with a membership/);
  assert.match(m.html, /buymeacoffee\.com\/x\/membership/);
  assert.doesNotMatch(m.text, /sorry|goodbye/i);
});

test('C79: pretend works on a server with statistics on (as every server with an admin is), not only through the cloud route', async () => {
  const s = await site({ pretendOn: true, stats: createStats() });
  try {
    const boss = await s.signIn({ sub: '7400001', email: 'boss@example.com', name: 'Boss' });
    assert.equal((await boss.pretend('2026-12-24')).status, 200, 'the admin');
    assert.equal((await boss.me()).pretend, '2026-12-24');
    const player = await s.signIn({ sub: '7400002', email: 'p2@example.com', name: 'P2' });
    assert.equal((await player.pretend('2026-12-24')).status, 403, 'a player');
  } finally { s.close(); }
});

test('C80: the December draw on 1 January: a winner has no date until the reminder, whatever the files\' dates (the owner, 13 December 2026)', async () => {
  const fake = await fakeS3();
  const store = createS3({ endpoint: fake.endpoint, bucket: fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  try {
    let now = T('2026-12-20T10:00:00Z');
    const cloud = { planOfSub: async () => ({ level: 'legend', paidLevel: null, cloud: true }), accounts: async () => [], dropCloudFiles: async () => {} };
    const mails = [];
    const draw = createDraw({ s3: store, cloud, mail: { on: true, send: async (m) => { mails.push(m); return true; } }, now: () => now, first: '2026-11',
      site: 'https://cm0102.app', log: () => {}, pick: () => 0 });
    await draw.join({ sub: '9', email: '9@example.com', name: 'Nine W' }, { notItaly: true, adult: true, showName: true, lang: 'en' });
    await store.put('draws/2026-11.json', Buffer.from(JSON.stringify({ month: '2026-11', winner: null })), { type: 'application/json' });
    const put = (key, modified) => { fake.objects.set(key, { body: Buffer.from('x'), etag: '"x"', type: 'application/octet-stream', meta: {}, modified }); };
    put('saves/9/a.gz', '2026-12-26T10:00:00.000Z');                 // uploaded in the week, as a Christmas Club Legend
    now = T('2027-01-01T01:00:00Z');
    await draw.tick();
    const prize = JSON.parse((await store.getBuffer('prizes/9.json')).toString());
    assert.equal(prize.deleteAfter, undefined, 'the date comes with the reminder, from the plan then; no file date is looked at');
    now = T('2027-01-27T01:00:00Z');                                 // five days before the end
    await draw.tick();
    const after = JSON.parse((await store.getBuffer('prizes/9.json')).toString());
    assert.ok(after.deleteAfter, 'a winner who does not pay: end + 14 days');
  } finally { fake.close(); }
});

// A Buy Me a Coffee membership that runs, as the webhook writes it (members/<hash of the email>.json).
const paidMember = (email, level) => s3fake.objects.set(memberKey(email), { body: Buffer.from(JSON.stringify({ id: 1, email, on: true, status: 'active', level,
  until: '2099-01-01T00:00:00Z' })), etag: '"m"', type: 'application/json', meta: {}, modified: new Date().toISOString() });

test('paying players: /api/me says so, from the payment alone (not Christmas, not a gift); no kept line after Christmas; an admin pretending keeps the real payment', async () => {
  const s = await site({ pretendOn: true });
  try {
    s.at('2026-12-25T10:00:00Z');
    paidMember('paysquad@example.com', 'Squad Player');
    const squad = await s.signIn({ sub: '7500001', email: 'paysquad@example.com', name: 'Pays' });
    let u = (await squad.me()).user;
    assert.deepEqual([u.paying, u.level, u.cloudFrom], [true, 'legend', 'membership'], 'a paying Squad Player at Christmas');
    assert.deepEqual(u.christmas, { until: '2027-01-02T00:00:00Z' }, 'raised by Christmas: the page names it in the paying words');
    paidMember('paylegend@example.com', 'Club Legend');
    const legend = await s.signIn({ sub: '7500002', email: 'paylegend@example.com', name: 'Legend' });
    u = (await legend.me()).user;
    assert.deepEqual([u.paying, u.christmas], [true, null], 'a paying Club Legend: no Christmas line at all');
    assert.equal(u.paidLevel, 'legend', 'the level paid for: the page leaves out the draw\'s invitation');
    assert.equal((await squad.me()).user.paidLevel, 'squad');
    const free = await s.signIn({ sub: '7500003', email: 'freeone@example.com', name: 'Free' });
    assert.equal((await free.me()).user.paying, false, 'Christmas alone is not paying');
    assert.equal((await free.me()).user.paidLevel, null);
    await s.cloud.give('7500003', 'squad', 'test');
    assert.equal((await free.me()).user.paying, false, 'nor is a gift');
    // After Christmas a paying player has Cloud Saves: no kept line, no warm line.
    s3fake.objects.set('saves/7500001/a.gz', { body: Buffer.from('x'), etag: '"a"', type: 'application/gzip', meta: {}, modified: new Date().toISOString() });
    s.at('2027-01-03T10:00:00Z');
    u = (await squad.me()).user;
    assert.deepEqual([u.paying, u.cloud, u.kept], [true, true, null]);
    // An admin who pays, pretending 2 January: sees what a paying player sees (no kept line), and is paying.
    paidMember('boss@example.com', 'Squad Player');
    s3fake.objects.set('saves/7500009/a.gz', { body: Buffer.from('x'), etag: '"a"', type: 'application/gzip', meta: {}, modified: new Date().toISOString() });
    const boss = await s.signIn({ sub: '7500009', email: 'boss@example.com', name: 'Boss' });
    await boss.pretend('2027-01-02');
    u = (await boss.me()).user;
    assert.deepEqual([u.paying, u.cloud, u.kept, u.level], [true, true, null, 'squad'], 'the real payment, no admin level');
    await boss.pretend('2026-12-24');
    u = (await boss.me()).user;
    assert.deepEqual([u.paying, u.level, u.christmas], [true, 'legend', { until: '2027-01-02T00:00:00Z' }]);
  } finally { s.close(); }
});

test('a draw prize under the rules of its draw (terms original): the Christmas rule leaves its cloud saves alone', async () => {
  const s = await endSetUp();
  try {
    s.at('2026-12-23T06:00:00Z');
    await s.xmas.tick();
    s.put('saves/5/a.gz', '2026-12-26T10:00:00.000Z');              // its only file, written at Christmas
    await s.store.put('prizes/5.json', Buffer.from(JSON.stringify({ sub: '5', month: '2026-11', until: '2026-12-31T00:06:00.000Z', reminded: '2026-12-26T01:00:00.000Z',
      deleteAfter: null, terms: 'original', keepUntil: '2027-12-31T00:06:00.000Z' })), { type: 'application/json' });
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-03T00:30:00Z', '2027-01-20T00:30:00Z']) { s.at(t); await s.xmas.tick(); }
    assert.equal(await rec(s, '5'), null, 'no Christmas record');
    assert.ok(!s.dropped.includes('5'));
    assert.ok(!s.mails.some((m) => m.to === '5@example.com'));
  } finally { await s.close(); }
});

test('C124: a draw prize drawn before the cut-off and not decided yet: the Christmas rule leaves it alone', async () => {
  const s = await endSetUp();
  try {
    s.at('2026-12-23T06:00:00Z');
    await s.xmas.tick();
    s.put('saves/5/a.gz', '2026-12-26T10:00:00.000Z');
    await s.store.put('prizes/5.json', Buffer.from(JSON.stringify({ sub: '5', month: '2026-11', from: '2026-12-01T00:06:00.000Z', until: '2026-12-31T00:06:00.000Z' })),
      { type: 'application/json' });
    for (const t of ['2027-01-02T00:30:00Z', '2027-01-03T00:30:00Z', '2027-01-20T00:30:00Z']) { s.at(t); await s.xmas.tick(); }
    assert.equal(await rec(s, '5'), null, 'no Christmas record');
    assert.ok(!s.dropped.includes('5'));
  } finally { await s.close(); }
});
