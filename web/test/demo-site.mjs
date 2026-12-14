// The site of the screens review (screens.mjs): the server with the stand-in
// engine, the game's own database as a small data set (fakes.mjs), accounts with the stand-ins of Google and the store,
// a database library of three examples and the background pictures (backgrounds.mjs). startDemoSite() → { BASE, tmp, s3, close }.
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server.mjs';
import { createCloud } from '../cloud.mjs';
import { createS3 } from '../s3.mjs';
import { levelsFromEnv } from '../levels.mjs';
import { createStats, statsStore } from '../stats.mjs';
import { createLibrary } from '../library.mjs';
import { createBackgrounds } from '../backgrounds.mjs';
import { createShares } from '../shares.mjs';
import { createEarly } from '../early.mjs';
import { writeZip } from '../zip.js';
import { fakeDataSet, fakeGoogle, fakeS3 } from './fakes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// Two small JPEGs (32x20, green and blue with a light diagonal), for the example set of the backgrounds.
const EXAMPLE_JPEGS = [
  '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'].map((b) => Buffer.from(b, 'base64'));

// features: the page's features in early access (features.js), for the early check.
// move: { start: 'YYYY-MM-DD' }: the move to a new address (move.js), with http://127.0.0.1:<port> as the old address and
// http://localhost:<port> as the new one (two addresses of one server, as Fly serves both).
// draw: true: the monthly draw (draw.mjs), its emails kept in mails.
// backgroundSet: true: a published set of the backgrounds, "Example grounds", of two pictures (EXAMPLE_JPEGS) with their
// thumbnails; its id is 00000000000000b0, the pictures' 00000000000000c0 and 00000000000000c1.
// yearInvite: the year story's invite before the game (loader.js); off unless a check asks for it (christmas-check).
export async function startDemoSite({ yearInvite = false, adminToken, withLibrary = true, features = [], move = null, draw: withDraw = false, statsMode, backgroundSet = false, online = null } = {}) {   // online: the lobby's address (CM_ONLINE_URL), or null   // withLibrary false: a server with no library
  // The site, as the checks make it: the game's own database as a small data set, the stand-in engine.
  const tmp = mkdtempSync(join(tmpdir(), 'cm0102-videos-'));
  const game = join(tmp, 'game'), build = join(tmp, 'build-web');
  mkdirSync(join(game, 'Data'), { recursive: true });
  mkdirSync(join(build, 'seasons'), { recursive: true });
  const exe = Buffer.from('MZ the game');
  writeFileSync(join(game, 'cm0102.exe'), exe);
  const sha = (b) => createHash('sha256').update(b).digest('hex');
  let manifest = `${sha(exe)}\t${exe.length}\tcm0102.exe\n`;
  for (const [name, bytes] of Object.entries(fakeDataSet())) {
    writeFileSync(join(game, 'Data', name), bytes);
    manifest += `${sha(bytes)}\t${bytes.length}\tData/${name}\n`;
  }
  writeFileSync(join(tmp, 'manifest.tsv'), manifest);
  for (const t of ['rules', 'names', 'clubs', 'club_records']) writeFileSync(join(build, 'seasons', `${t}.tsv`), 'x\n');
  copyFileSync(join(HERE, 'fake-emscripten.js'), join(build, 'cm0102_recomp.js'));
  writeFileSync(join(build, 'cm0102_recomp.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]));
  writeFileSync(join(build, 'CMakeCache.txt'), 'CM0102_WEB_SUSPEND:STRING=asyncify\n');
  // Accounts (signed out in the videos: the plans and the sign-in), as sold on the site.
  const s3fake = await fakeS3(), google = await fakeGoogle();
  const coffee = process.env.CM_COFFEE_URL || 'https://buymeacoffee.com';
  const s3 = createS3({ endpoint: s3fake.endpoint, bucket: s3fake.bucket, accessKeyId: 'tid_test', secretAccessKey: 'tsec_test', pathStyle: true });
  const early = createEarly({ s3, features });
  const cloud = createCloud({ s3, early,
    clientId: google.clientId, clientSecret: google.clientSecret, sessionSecret: 'v'.repeat(40), google: google.google, price: '$5 a month',
    coffee: { secret: 'video', url: `${coffee.replace(/\/+$/, '')}/membership`, levels: levelsFromEnv({}) }, log: () => {} });
  // The database library, with three databases as the admin page would add them (library.mjs: the index and the zips).
  const library = createLibrary({ s3, levelOf: async (req) => { const u = cloud.userOf(req); return u ? (await cloud.planOf(u)).level : 'free'; } });
  const libEntries = [];
  for (const [i, [name, season, note]] of [['2024/25 squads', 2024, 'Example: a database of the 2024/25 season'],
    ['2018/19 squads', 2018, 'Example: a database of the 2018/19 season'], ['2011/12 squads', 2011, 'Example: a database of the 2011/12 season']].entries()) {
    const zip = await writeZip(Object.entries(fakeDataSet()).map(([n, data]) => ({ name: `${name.replace('/', '-')}/${n}`, data })));
    const id = `00000000000000a${i}`;
    await s3.put(`library/${id}.zip`, Buffer.from(zip), { type: 'application/zip' });
    libEntries.push({ id, name: name.replace('/', '-'), season, note, size: zip.length, rawSize: zip.length, added: new Date().toISOString() });
  }
  await s3.put('library/index.json', Buffer.from(JSON.stringify({ entries: libEntries })), { type: 'application/json' });
  // The background pictures: the admin is the token (the admin page of the checks), a Club Legend has own pictures.
  const backgrounds = createBackgrounds({ s3, userOf: (req) => cloud.userOf(req), levelOf: async (user) => (await cloud.planOf(user)).level,
    isAdmin: (req) => Boolean(adminToken) && req.headers.authorization === `Bearer ${adminToken}` });
  if (backgroundSet) {
    const set = { id: '00000000000000b0', name: 'Example grounds', published: true, added: new Date().toISOString(), pictures: [] };
    for (const [i, jpg] of EXAMPLE_JPEGS.entries()) {
      const pic = `00000000000000c${i}`;
      await s3.put(`backgrounds/sets/${set.id}/${pic}.jpg`, jpg, { type: 'image/jpeg' });
      await s3.put(`backgrounds/sets/${set.id}/${pic}.thumb.jpg`, jpg, { type: 'image/jpeg' });
      set.pictures.push({ id: pic, w: 32, h: 20, size: jpg.length });
    }
    await s3.put('backgrounds/index.json', Buffer.from(JSON.stringify({ sets: [set] })), { type: 'application/json' });
  }
  const shares = createShares({ s3, userOf: (req) => cloud.userOf(req), levelOf: async (user) => (await cloud.planOf(user)).level, early });
  const mails = [];
  const news = (await import('../server.mjs')).newsLinks('v'.repeat(40));          // the draw's news stop links, as the server makes them
  const draw = withDraw ? (await import('../draw.mjs')).createDraw({ s3, cloud, mail: { on: true, send: async (m) => { mails.push(m); return true; } },
    first: withDraw.first ?? '2026-11', site: 'https://cm0102.app', ...news, pace: 0 }) : null;
  let port = 0;
  if (move) {                                         // the port first: the addresses name it
    const probe = (await import('node:net')).createServer();
    await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    port = probe.address().port;
    await new Promise((r) => probe.close(r));
  }
  const server = createApp({ yearInvite, draw, move: move ? { to: `http://localhost:${port}`, from: [`http://127.0.0.1:${port}`], start: move.start } : null, gameDir: game, buildDir: build, manifestPath: join(tmp, 'manifest.tsv'), cloud, library: withLibrary ? library : null, backgrounds, shares,
    stats: createStats({ store: statsStore(null) }), statsMode: statsMode ?? 'optout', adminToken, early, onlineUrl: online,
    site: { seller: process.env.CM_SELLER || '', price: '$5 a month', coffee, youtube: process.env.CM_YOUTUBE_URL } });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}`;
  const NEW = `http://localhost:${server.address().port}`;
  const close = async () => {
    server.close();
    s3fake.close();
    google.close();
    rmSync(tmp, { recursive: true, force: true });
  };
  return { BASE, NEW, tmp, s3, google, close, draw, mails, newsToken: news.newsToken };
}
