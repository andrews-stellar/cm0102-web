// A 30-day backup of every deletion of an account's cloud files (the owner, 13 December 2026): dropCloudFiles moves the files
// to backup/<id>/<deleted at>/<their keys>, where no page, sync or API of the account looks; the hourly tick purges them 30
// days on; an admin restores them. The account's own deletion (DELETE /api/account) stays immediate and leaves no backup.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloud } from '../cloud.mjs';
import { createS3 } from '../s3.mjs';
import { levelsFromEnv } from '../levels.mjs';
import { fakeGoogle, fakeS3 } from './fakes.mjs';

const DAY = 86400000;
async function setUp() {
  const fake = await fakeS3();
  const s3 = createS3({ endpoint: fake.endpoint, bucket: fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const google = await fakeGoogle();
  const logs = [];
  const cloud = createCloud({ s3, clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 's'.repeat(40), google: google.google,
    log: (t) => logs.push(t), coffee: { secret: 'bmc_signing_secret_test', url: 'https://buymeacoffee.com/someone/membership', levels: levelsFromEnv({}) } });
  const put = (key, body = 'x') => s3.put(key, Buffer.from(body), { type: 'application/octet-stream', metadata: { saved: '5' } });
  for (const sub of ['7', '8']) await s3.put(`accounts/${sub}.json`, Buffer.from(JSON.stringify({ sub, email: `${sub}@example.com`, name: 'P' })), { type: 'application/json' });
  for (const k of ['saves/7/a.gz', 'saves/7/b.gz', 'sets/7/s.zip', 'backgrounds/users/7/p.jpg', 'tactics/7.json', 'yearledger/7.json', 'incoming/7/x.gz', 'unsent/7/y.gz', 'saves/8/other.gz']) await put(k, k);
  return { fake, s3, cloud, logs, close: async () => { await fake.close(); await google.close?.(); } };
}
const keys = async (s3, prefix) => (await s3.list(prefix)).map((o) => o.key).sort();

test('a deletion moves the account\'s cloud files to the backup, where the player\'s lists see none of them', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7');
    for (const p of ['saves/7/', 'sets/7/', 'backgrounds/users/7/', 'tactics/7', 'yearledger/7', 'incoming/7/', 'unsent/7/']) assert.deepEqual(await keys(s.s3, p), [], `${p} is empty`);
    assert.deepEqual(await keys(s.s3, 'saves/8/'), ['saves/8/other.gz'], 'another account is untouched');
    const backed = await keys(s.s3, 'backup/7/');
    assert.equal(backed.length, 6, 'saves (2), a data set, a picture, the tactics, the year ledger; the temporary uploads are only deleted');
    assert.ok(backed.every((k) => /^backup\/7\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\//.test(k)));
    assert.ok(backed.some((k) => k.endsWith('/saves/7/a.gz')), 'under the original key');
    assert.ok((await s.s3.head(backed.find((k) => k.endsWith('/saves/7/a.gz')))).metadata, 'the metadata went with it');
  } finally { await s.close(); }
});

test('the account\'s own deletion leaves no backup (a real, immediate erasure)', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7', { backup: false });
    assert.deepEqual(await keys(s.s3, 'backup/'), []);
    assert.deepEqual(await keys(s.s3, 'saves/7/'), []);
  } finally { await s.close(); }
});

test('day 30 purges the backup, not before; the log has the id and a count only', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7');
    const at = Date.now();
    assert.equal((await s.cloud.purgeBackups({ now: at + 29 * DAY })).purged, 0);
    assert.equal((await keys(s.s3, 'backup/7/')).length, 6, 'at day 29 it is there');
    const r = await s.cloud.purgeBackups({ now: at + 31 * DAY });
    assert.equal(r.purged, 6);
    assert.deepEqual(await keys(s.s3, 'backup/'), []);
    const line = s.logs.find((l) => /purged/.test(l));
    assert.match(line, /7/);
    assert.match(line, /6 files/);
    assert.doesNotMatch(line, /a\.gz|saves\//, 'no file name in the log');
  } finally { await s.close(); }
});

test('an admin lists an account\'s backups by date and restores them: the files return under their keys, none overwritten', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7');
    const list = await s.cloud.backupsOf('7');
    assert.equal(list.length, 1);
    assert.equal(list[0].files, 6);
    assert.ok(list[0].bytes > 0 && list[0].at);
    await s.s3.put('saves/7/a.gz', Buffer.from('newer'), { type: 'application/octet-stream' });   // played again meanwhile
    const r = await s.cloud.restoreBackup('7', list[0].at);
    assert.deepEqual([r.restored, r.skipped], [5, 1]);
    assert.deepEqual(await keys(s.s3, 'saves/7/'), ['saves/7/a.gz', 'saves/7/b.gz']);
    assert.equal((await s.s3.getBuffer('saves/7/a.gz')).toString(), 'newer', 'a file that exists again is not overwritten');
    assert.equal((await s.s3.getBuffer('sets/7/s.zip')).toString(), 'sets/7/s.zip');
    assert.deepEqual((await s.cloud.backupsOf('7')).length, 1, 'the one skipped file stays in the backup until day 30');
    assert.deepEqual(await s.cloud.backupsOf('9'), [], 'none for an account that has none');
    await assert.rejects(() => s.cloud.restoreBackup('7', 'not-a-date'), /no such backup/);
  } finally { await s.close(); }
});

test('the admin\'s routes: the list and the restore need the admin token; the restore only from the admin page', async () => {
  const s = await setUp();
  const { createApp } = await import('../server.mjs');
  const { createStats } = await import('../stats.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'cm0102-backup-'));
  mkdirSync(join(tmp, 'game')); mkdirSync(join(tmp, 'build'));
  writeFileSync(join(tmp, 'game', 'cm0102.exe'), 'MZ');
  writeFileSync(join(tmp, 'm.tsv'), 'x\t2\tcm0102.exe\n');
  const TOKEN = 'an-admin-token-of-16-chars';
  const server = createApp({ gameDir: join(tmp, 'game'), buildDir: join(tmp, 'build'), manifestPath: join(tmp, 'm.tsv'), cloud: s.cloud, stats: createStats(), adminToken: TOKEN });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, path, { token = TOKEN, body, headers = {} } = {}) => fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
  try {
    await s.cloud.dropCloudFiles('7');
    assert.equal((await call('GET', '/api/admin/backups?sub=7', { token: null })).status, 401, 'not signed in');
    assert.equal((await call('GET', '/api/admin/backups?sub=7', { token: 'wrong-token-of-16-chars' })).status, 403);
    const list = await (await call('GET', '/api/admin/backups?sub=7')).json();
    assert.equal(list.backups.length, 1);
    assert.equal(list.backups[0].files, 6);
    assert.equal((await call('GET', '/api/admin/backups?sub=../x')).status, 400);
    assert.equal((await call('POST', '/api/admin/backups', { token: 'wrong-token-of-16-chars', body: { sub: '7', at: list.backups[0].at } })).status, 403);
    const bad = await call('POST', '/api/admin/backups', { body: { sub: '7', at: 'nope' } });
    assert.equal(bad.status, 404);
    const ok = await call('POST', '/api/admin/backups', { body: { sub: '7', at: list.backups[0].at } });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { restored: 6, skipped: 0 });
    assert.deepEqual(await keys(s.s3, 'saves/7/'), ['saves/7/a.gz', 'saves/7/b.gz']);
    assert.deepEqual((await (await call('GET', '/api/admin/backups?sub=7')).json()).backups, [], 'a restored backup is empty');
  } finally { await new Promise((r) => server.close(r)); rmSync(tmp, { recursive: true, force: true }); await s.close(); }
});

// Review C123 (the owner: Delete Account is a real erasure).
test('C123: a restore is refused for an account that no longer exists', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7');
    const [b] = await s.cloud.backupsOf('7');
    await s.s3.delete('accounts/7.json');                         // the account was deleted
    await assert.rejects(() => s.cloud.restoreBackup('7', b.at), (e) => e.status === 404 && /no such account/.test(e.message));
    assert.deepEqual(await keys(s.s3, 'saves/7/'), [], 'nothing came back');
  } finally { await s.close(); }
});

test('C123: the hourly sweep erases the backups of an account that is gone (deleted before this fix), not of one that is there', async () => {
  const s = await setUp();
  try {
    await s.cloud.dropCloudFiles('7');
    await s.cloud.dropCloudFiles('8');
    await s.s3.delete('accounts/7.json');
    const r = await s.cloud.purgeBackups({ now: Date.now() + DAY });            // only one day on: not the 30 days
    assert.deepEqual(await keys(s.s3, 'backup/7/'), [], 'the deleted account\'s backups go');
    assert.equal((await keys(s.s3, 'backup/8/')).length, 1, 'another account\'s stay');
    assert.equal(r.purged, 6);
    assert.ok(s.logs.some((l) => /backup of 7: 6 files erased \(the account is gone\)/.test(l)));
  } finally { await s.close(); }
});

test('C123: the deletion\'s forget steps include the backups, so a cleanup left by a restart (forgetLeftovers) erases them too', async () => {
  const s = await setUp();
  const { deletionSteps, forgetLeftovers } = await import('../server.mjs');
  try {
    await s.cloud.dropCloudFiles('7');
    await s.s3.delete('accounts/7.json');
    await s.s3.put('forget/7.json', Buffer.from(JSON.stringify({ steps: ['backups'], gen: 'g1', at: new Date().toISOString() })), { type: 'application/json' });
    const steps = deletionSteps({ cloud: s.cloud });
    assert.ok(steps.backups, 'the step exists');
    await forgetLeftovers(s.s3, steps, { exists: async (sub) => Boolean(await s.s3.getBuffer(`accounts/${sub}.json`)), log: () => {}, waits: [] });
    assert.deepEqual(await keys(s.s3, 'backup/7/'), []);
  } finally { await s.close(); }
});

// Follow-up 3 of the deep review: the markers of saves removed on purpose (deleted/) expire after 40 days in the hourly
// purge too, for an account whose page never lists them again.
test('the hourly purge removes the markers of saves removed on purpose after 40 days, not before', async () => {
  const s = await setUp();
  try {
    await s.s3.put('deleted/7/YS5zYXY.json', Buffer.from(JSON.stringify({ name: 'a.sav', at: Date.now() })), { type: 'application/json' });
    const at = Date.now();
    assert.equal((await s.cloud.purgeBackups({ now: at + 39 * DAY })).markers, 0);
    assert.equal((await keys(s.s3, 'deleted/7/')).length, 1, 'at day 39 it is there');
    assert.equal((await s.cloud.purgeBackups({ now: at + 41 * DAY })).markers, 1);
    assert.deepEqual(await keys(s.s3, 'deleted/'), []);
  } finally { await s.close(); }
});
