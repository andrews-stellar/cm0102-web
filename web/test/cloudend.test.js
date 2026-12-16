// When Cloud Saves end (cloudend.mjs; the terms, from 29 December 2026): for each account with cloud saves and no Cloud
// Saves a goodbye email (sorry to see you go, tell us why, the day the cloud saves go, join again), and two weeks later their deletion,
// unless the account has Cloud Saves again. A draw winner's prize keeps its own rule (draw.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeS3 } from './fakes.mjs';
import { createS3 } from '../s3.mjs';
import { createCloudEnd } from '../cloudend.mjs';

async function setUp() {
  const fake = await fakeS3();
  const s3 = createS3({ endpoint: fake.endpoint, bucket: fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  let now = Date.parse('2026-11-30T10:00:00Z');
  const mails = [], dropped = [];
  const mailer = { on: true, fail: false, send: async (m) => { if (mailer.fail) return false; mails.push(m); return true; } };
  const plans = { 1: { cloud: true }, 2: { cloud: false }, 3: { cloud: false }, 4: { cloud: false }, 5: { cloud: true } };
  const accounts = ['1', '2', '3', '4', '5'].map((sub) => ({ sub, email: `${sub}@example.com`, name: `P ${sub}` }));
  const cloud = { planOfSub: async (sub) => plans[sub] ?? null, accounts: async () => accounts, dropCloudFiles: async (sub) => { dropped.push(sub); } };
  const end = createCloudEnd({ s3, cloud, mail: mailer, now: () => now,
    from: '2026-12-29', contact: 'hello@cm0102.app', site: 'https://cm0102.app', joinUrl: 'https://buymeacoffee.com/x/membership', log: () => {} });
  const put = (key) => s3.put(key, Buffer.from('x'), { type: 'application/octet-stream' });
  // 1: a member with cloud saves; 2: stopped paying, cloud saves; 3: no Cloud Saves and no cloud files; 4: a draw winner
  // whose prize has its own rule; 5: a member with no cloud files.
  for (const k of ['saves/1/a.gz', 'saves/2/a.gz', 'saves/2/b.gz', 'sets/2/s.zip', 'saves/4/a.gz']) await put(k);
  await s3.put('prizes/4.json', Buffer.from(JSON.stringify({ sub: '4', deleteAfter: '2027-01-14T00:00:00Z' })), { type: 'application/json' });
  return { fake, s3, end, mails, dropped, plans, mailer, at: (iso) => { now = Date.parse(iso); }, close: () => fake.close() };
}

test('before the day: nothing at all (no email to anyone, nothing deleted)', async () => {
  const s = await setUp();
  try {
    await s.end.tick();
    assert.deepEqual([s.mails.length, s.dropped.length], [0, 0]);
  } finally { await s.close(); }
});

test('from the day: an account with cloud saves and no Cloud Saves is told the day; two weeks on they go, unless it joined again', async () => {
  const s = await setUp();
  try {
    s.at('2026-12-29T00:00:00Z');
    await s.end.tick();
    assert.equal(s.mails.length, 0, 'seen once without Cloud Saves: not told yet (a failed read must not tell a member)');
    s.at('2026-12-29T01:00:00Z');
    await s.end.tick();
    assert.deepEqual(s.mails.map((m) => m.to), ['2@example.com'], 'only the account that stopped paying (not the member, not the winner, not one with nothing)');
    assert.match(s.mails[0].subject, /Sorry to see you go: download your cloud files before 12 January 2027/);
    assert.match(s.mails[0].text, /2 saves · 1 data set\./, 'each kind named');
    assert.match(s.mails[0].text, /Deletion can start on 12 January 2027: download them before 12 January 2027/);
    assert.match(s.mails[0].text, /hello@cm0102\.app/, 'where to write');
    assert.equal(s.mails[0].replyTo, 'hello@cm0102.app', 'a reply reaches the developer');
    assert.match(s.mails[0].html, /Join again/);
    assert.match(s.mails[0].html, /buymeacoffee\.com\/x\/membership/);
    await s.end.tick();
    assert.equal(s.mails.length, 1, 'told once');
    s.at('2027-01-12T00:30:00Z');
    await s.end.tick();
    assert.deepEqual(s.dropped, [], 'not before the day and hour');
    s.at('2027-01-12T01:30:00Z');
    await s.end.tick();
    assert.deepEqual(s.dropped, ['2'], 'deleted');
    await s.end.tick();
    assert.deepEqual(s.dropped, ['2'], 'once');
  } finally { await s.close(); }
});

test('joining again within the two weeks keeps the cloud saves; ending again later starts two new weeks', async () => {
  const s = await setUp();
  try {
    s.at('2026-12-29T00:00:00Z');
    await s.end.tick();
    s.at('2026-12-29T01:00:00Z');
    await s.end.tick();
    s.plans[2] = { cloud: true };
    s.at('2027-01-05T00:00:00Z');
    await s.end.tick();
    s.at('2027-01-20T00:00:00Z');
    await s.end.tick();
    assert.deepEqual(s.dropped, [], 'a member again: kept');
    s.plans[2] = { cloud: false };
    const before = s.mails.length;
    await s.end.tick();
    s.at('2027-01-20T01:00:00Z');
    await s.end.tick();
    assert.equal(s.mails.length, before + 1, 'ended again: told again');
    assert.match(s.mails.at(-1).subject, /before 3 February 2027/);
    // A member whose membership could not be read once: never told.
    s.plans[1] = { cloud: false };              // as planOf answers when the membership's read failed
    s.at('2027-01-21T00:00:00Z');
    await s.end.tick();
    s.plans[1] = { cloud: true };
    s.at('2027-01-21T01:00:00Z');
    await s.end.tick();
    assert.ok(!s.mails.some((m) => m.to === '1@example.com' && /will be deleted/.test(m.subject)), 'the member is not told');
  } finally { await s.close(); }
});

test('the two weeks start only when the email is accepted: a failed send is tried again each hour, and nothing is deleted meanwhile', async () => {
  const s = await setUp();
  try {
    s.mailer.fail = true;
    s.at('2026-12-29T00:00:00Z'); await s.end.tick();
    s.at('2026-12-29T01:00:00Z'); await s.end.tick();
    assert.equal(s.mails.length, 0, 'not sent');
    s.at('2027-01-20T00:00:00Z'); await s.end.tick();
    assert.deepEqual(s.dropped, [], 'three weeks of failed sends: nothing deleted (the player was never told)');
    s.mailer.fail = false;
    s.at('2027-01-20T01:00:00Z'); await s.end.tick();
    assert.equal(s.mails.length, 1, 'sent at last');
    assert.match(s.mails[0].subject, /before 3 February 2027/, 'two weeks from the day it was sent');
    s.at('2027-02-02T00:00:00Z'); await s.end.tick();
    assert.deepEqual(s.dropped, []);
    s.at('2027-02-03T01:30:00Z'); await s.end.tick();
    assert.deepEqual(s.dropped, ['2']);
  } finally { await s.close(); }
});

test('no mailer (no key): no one is told, so nothing is ever deleted', async () => {
  const s = await setUp();
  try {
    s.mailer.on = false; s.mailer.fail = true;
    for (const d of ['2026-12-29T00:00:00Z', '2026-12-29T01:00:00Z', '2027-03-01T00:00:00Z']) { s.at(d); await s.end.tick(); }
    assert.deepEqual(s.dropped, []);
  } finally { await s.close(); }
});

test('an account whose only cloud file is its year ledger (yearbook.js): the ledger goes an hour after, with no email (review C95)', async () => {
  const s = await setUp();
  try {
    await s.s3.put('yearledger/3.json', Buffer.from('{"ledger":{"v":1,"careers":{}}}'), { type: 'application/json' });
    await s.s3.put('yearledger/1.json', Buffer.from('{"ledger":{"v":1,"careers":{}}}'), { type: 'application/json' });
    s.at('2026-12-29T00:00:00Z');
    await s.end.tick();
    assert.ok(await s.s3.head('yearledger/3.json'), 'not at the first sight (a failed read of a plan must not delete)');
    s.at('2026-12-29T01:00:00Z');
    await s.end.tick();
    assert.equal(await s.s3.head('yearledger/3.json').catch(() => null), null, 'deleted');
    assert.ok(await s.s3.head('yearledger/1.json'), 'a member keeps theirs');
    assert.ok(!s.mails.some((m) => m.to === '3@example.com'), 'no email for a ledger alone');
    assert.ok(!s.dropped.includes('3'));
    await s.end.tick();
    assert.ok(!s.mails.some((m) => m.to === '3@example.com'));
  } finally { await s.close(); }
});

test('a prize under the rules of its draw (terms original): its cloud saves are left alone until the day its email named', async () => {
  const s = await setUp();
  try {
    await s.s3.put('prizes/4.json', Buffer.from(JSON.stringify({ sub: '4', month: '2026-11', until: '2026-12-31T00:06:00.000Z', reminded: '2026-12-26T01:00:00.000Z',
      deleteAfter: null, terms: 'original', keepUntil: '2027-12-31T00:06:00.000Z' })), { type: 'application/json' });
    for (const t of ['2026-12-29T00:00:00Z', '2026-12-29T01:00:00Z', '2027-06-01T00:00:00Z', '2027-06-01T01:00:00Z']) { s.at(t); await s.end.tick(); }
    assert.ok(!s.mails.some((m) => m.to === '4@example.com'), 'no goodbye before keepUntil');
    s.at('2027-07-01T00:00:00Z');
    await s.end.tick();
    assert.ok(!s.dropped.includes('4'), 'nothing deleted');
    s.at('2027-12-31T01:00:00Z'); await s.end.tick();
    s.at('2027-12-31T02:00:00Z'); await s.end.tick();
    assert.ok(s.mails.some((m) => m.to === '4@example.com'), 'after it, the rule for every account: told first');
    assert.ok(!s.dropped.includes('4'), 'and still nothing deleted the same day');
  } finally { await s.close(); }
});

test('C124: a prize drawn before the cut-off that the draw has not decided yet (no date, no terms, not handed over): left alone', async () => {
  const s = await setUp();
  try {
    await s.s3.put('prizes/4.json', Buffer.from(JSON.stringify({ sub: '4', month: '2026-11', from: '2026-12-01T00:06:00.000Z', until: '2026-12-31T00:06:00.000Z' })),
      { type: 'application/json' });
    for (let d = 0; d < 21; d++) for (const h of ['00:10', '01:20']) { s.at(new Date(Date.parse(`2026-12-31T${h}:00Z`) + d * 86400000).toISOString()); await s.end.tick(); }
    assert.ok(!s.mails.some((m) => m.to === '4@example.com'), 'no goodbye');
    assert.ok(!s.dropped.includes('4'), 'nothing deleted in three weeks');
  } finally { await s.close(); }
});

test('an account with only cloud tactics (no save): told, the tactics counted and named, never "0 saves"', async () => {
  const s = await setUp();
  try {
    const tct = Buffer.alloc(1476, 1).toString('base64');
    await s.s3.put('tactics/3.json', Buffer.from(JSON.stringify({ tactics: [{ name: 'a.tct', data: tct, mtime: 1 }, { name: 'b.tct', data: tct, mtime: 2 }], removed: {} })), { type: 'application/json' });
    s.at('2026-12-29T00:00:00Z');
    await s.end.tick();
    s.at('2026-12-29T01:00:00Z');
    await s.end.tick();
    const m = s.mails.find((x) => x.to === '3@example.com');
    assert.ok(m, 'told');
    assert.match(m.text, /Your files in the cloud: 2 tactics\./);
    assert.doesNotMatch(`${m.subject}${m.text}${m.html}`, /\b0 saves?\b/);
  } finally { await s.close(); }
});

// Review C172: a tactics record with no tactics (every tactic removed) is nothing to download: no email (it would send
// the player to Account for nothing), and the record goes at the second look, as a year ledger alone does. A record that
// cannot be read is still counted: told, and deleted after the two weeks.
test('an empty tactics record alone: no email, deleted at the second look; one not readable is still told', async () => {
  const s = await setUp();
  try {
    await s.s3.put('tactics/3.json', Buffer.from(JSON.stringify({ tactics: [], removed: { 'a.tct': 1 } })), { type: 'application/json' });
    s.at('2026-12-29T00:00:00Z');
    await s.end.tick();
    s.at('2026-12-29T01:00:00Z');
    await s.end.tick();
    assert.ok(!s.mails.some((m) => m.to === '3@example.com'), 'not told');
    assert.equal(await s.s3.head('tactics/3.json').catch(() => null), null, 'the empty record deleted');
    assert.equal(await s.s3.head('cloudend/3.json').catch(() => null), null, 'no record left');
    assert.ok(s.mails.some((m) => m.to === '2@example.com'), 'the others as before');
  } finally { await s.close(); }
  const u = await setUp();
  try {
    await u.s3.put('tactics/3.json', Buffer.from('not json'), { type: 'application/json' });
    u.at('2026-12-29T00:00:00Z');
    await u.end.tick();
    u.at('2026-12-29T01:00:00Z');
    await u.end.tick();
    assert.ok(u.mails.some((m) => m.to === '3@example.com'), 'an unreadable record: told');
    assert.ok(await u.s3.head('tactics/3.json'), 'and kept until the two weeks end');
  } finally { await u.close(); }
});
