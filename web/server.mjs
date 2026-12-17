// The web app: serves the browser build of the recompiled game and the player's game files to a page that runs the
// game in the browser (web/README.md). The browser does all the work; this server only hands out files.
//
//   CM_GAME_DIR=<clean files> node web/server.mjs        then open http://127.0.0.1:8080 in Chrome
//
// CM_GAME_DIR  the clean files: the free release with the official patch (tools/clean_files/make_clean_files.py),
//              or the game folder of a Bosman Edition download, which holds the same files
// CM_WEB_BUILD the browser build folder (default build-web): cm0102_recomp.js, .wasm and seasons/*.tsv
// CM_ASYNCIFY_READS  how the Asyncify engine reads the large game files (web/README.md, "The game files out of
//               memory"): webkit (the default: from the browser's cache on an iPhone, iPad or Safari, in memory elsewhere),
//               all (from the cache on every browser), memory (all in memory, as before 8 December 2026). A switch back
//               without a rebuild: the page reads it from files.json.
// CM_WEB_BUILD_ASYNCIFY  a second build folder, of the Asyncify build (default build-web-asyncify, when it is there):
//              the page of a browser without JSPI (Safari, every iPad browser) runs that one (web/engine.js)
// PORT, HOST   default 8080 and 127.0.0.1
//
// The page gets exactly the files of tools/clean_files/manifest.tsv, each checked for its size, and the season
// tables that the build makes (Seasons/*.tsv, which the runtime reads from the game folder). Nothing else is served.
//
// Hosting (web/deploy): a file with a <file>.br beside it goes out brotli-compressed to a browser that takes br, and a
// request whose ?v= names the file's version (files.json) may be kept by the browser for good: the version changes
// when the file does.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { cloudFromEnv, coffeeFromEnv } from './cloud.mjs';
import { createLibrary } from './library.mjs';
import { createBackgrounds } from './backgrounds.mjs';
import { createShares } from './shares.mjs';
import { createOnlinePass } from './onlinepass.mjs';
import { createLinkDownload } from './linkdownload.mjs';
import { createEarly, isEarly, todayUTC, validDay } from './early.mjs';
import { MAX_SENT_SAVE, REPORT_STATES, createStats, statsStore } from './stats.mjs';
import { insights } from './insights.mjs';
import { createNotifier } from './notify.mjs';
import { createPreview, gameIn } from './preview.mjs';
import { s3FromEnv } from './s3.mjs';
import { moveDates, moveFromEnv, movePhase } from './move.js';
import { createDraw } from './draw.mjs';
import { createChristmas } from './christmas.mjs';
import { addressKey, createYearLink, yearLinkSecret } from './yearlink.mjs';
import { CHRISTMAS } from './christmas.js';
import { createMailer } from './mail.mjs';
import { sealer } from './auth.mjs';
import { createCloudEnd, loaded as mailTables, tOf } from './cloudend.mjs';
import { welcomeMail, signupMail } from './drawmail.js';
import { spool, unspool } from './spool.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const SEASON_TABLES = ['rules.tsv', 'names.tsv', 'clubs.tsv', 'club_records.tsv'];
// The page: these files of web/, and nothing else of it. web/deploy/stage.mjs stages the same list, and the server's own.
export const PAGE_FILES = ['index.html', 'loader.js', 'layout.js', 'touch.js', 'keyboard.js', 'saves.js', 'ui.js', 'account.js', 'savedit.js', 'dataset.js', 'keyclubs.js', 'clubgen.js', 'datasets.js', 'zip.js', 'editor.js', 'ownclub.js', 'setspanel.js', 'tactics.js', 'report.js', 'answers.js', 'play.js', 'release.js', 'progress.js', 'tacticsync.js', 'move.js', 'drawmail.js', 'drawui.js', 'blockedtext.js', 'modal.js', 'startintro.js', 'memcheck.js', 'memreload.js', 'invitenote.js', 'endtext.js', 'room.js', 'upload.js', 'lastvisit.js', 'breadcrumb.js', 'bigset.js', 'tour.js', 'cards.js', 'whatsnew.js', 'news.js', 'christmas.js', 'yearcard.js', 'yearcardart.js', 'yearledger.js', 'yearbook.js', 'snow.js', 'scout.js', 'shortlist.js', 'gamecolours.js', 'review.js', 'career.js', 'pcsave.js', 'settings.js', 'gameoptions.js', 'backgrounds.js', 'bgpics.js', 'features.js', 'early.js', 'online.js', 'onlineui.js', 'phonehost.js', 'reloadpause.js', 'preview.js', 'retry.js', 'redact.js', 'usage.js', 'i18n.js', 'i18n-es.js', 'i18n-pt.js', 'i18n-it.js', 'i18n-fr.js', 'i18n-de.js', 'i18n-nl.js', 'i18n-da.js', 'i18n-no.js', 'i18n-sv.js', 'disk.js', 'vault.js', 'stats.js', 'engine.js', 'direct.js', 'sha256.js', 'sw.js',
  'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'privacy.html', 'terms.html', 'refunds.html', 'pricing.html', 'draw-rules.html',
  // What search engines and AI assistants read (web/test/seo.test.js): robots, sitemap, llms.txt and the link-preview picture.
  'robots.txt', 'sitemap.xml', 'llms.txt', 'og-image.png',
  // The IndexNow key (web/deploy/indexnow.mjs): public by design, the engines fetch it to check the site is ours.
  'f5629c1e572cdacc7d65b4e47184948b.txt'];
// The server's own files; it also imports saves.js, savedit.js, dataset.js and zip.js of the page (PAGE_FILES).
export const SERVER_FILES = ['server.mjs', 'cloud.mjs', 'levels.mjs', 'early.mjs', 'library.mjs', 'backgrounds.mjs', 'shares.mjs', 'onlinepass.mjs', 'linkdownload.mjs', 'rgn.mjs', 'auth.mjs', 'billing.mjs', 's3.mjs', 'stats.mjs', 'insights.mjs', 'notify.mjs', 'spool.mjs', 'draw.mjs', 'mail.mjs', 'mailtest.mjs', 'cloudend.mjs', 'christmas.mjs', 'yearlink.mjs', 'yearcard-default.png', 'fonts/DejaVuSans.ttf', 'fonts/DejaVuSans-Bold.ttf', 'fonts/LICENSE-DejaVu.txt', 'package-lock.json', 'preview.mjs', 'scrub-reports.mjs', 'admin.html', 'package.json'];
const PAGES = Object.fromEntries([['/', 'index.html'], ...['privacy', 'terms', 'refunds', 'pricing', 'draw-rules'].map((p) => [`/${p}`, `${p}.html`]),
  ...PAGE_FILES.map((f) => [`/${f}`, f])]);
// The pages of the site's terms: the seller, the contact and the price come from the settings (CM_SELLER, CM_CONTACT,
// CM_PRICE), as {{SELLER}}, {{CONTACT}} and {{PRICE}} in them; {{MADE_BY}} is " by <seller>" in the footer, or nothing.
const TEMPLATED = new Set(['privacy.html', 'terms.html', 'refunds.html', 'pricing.html', 'draw-rules.html']);
// What the page keeps for a start without a connection (web/sw.js): itself, without the service worker's own file.
const NOT_SHELL = new Set(['index.html', 'sw.js', 'robots.txt', 'sitemap.xml', 'llms.txt', 'og-image.png', 'f5629c1e572cdacc7d65b4e47184948b.txt']);   // a crawler's files, not the page's
const SHELL = ['/', ...PAGE_FILES.filter((f) => !NOT_SHELL.has(f)).map((f) => `/${f}`)];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };

function manifest(path) {
  return readFileSync(path, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => {
    const [sha256, size, file] = l.split('\t');
    return { path: file, size: Number(size), sha256 };
  });
}

// The files the page loads, the ones missing or of the wrong size, and the engine's files: engine and suspend of the
// main build, engines of every build there is (the main one first).
export function inventory({ gameDir, buildDir, asyncifyDir = null, manifestPath = join(ROOT, 'tools/clean_files/manifest.tsv') }) {
  const files = [], missing = [];
  for (const m of manifest(manifestPath)) {
    const disk = join(gameDir, m.path);
    let size = -1;
    try { size = statSync(disk).size; } catch { /* missing */ }
    if (size === m.size) files.push({ path: m.path, size, disk, v: m.sha256.slice(0, 16) });
    else missing.push({ path: m.path, want: m.size, have: size });
  }
  for (const name of SEASON_TABLES) {
    const disk = join(buildDir, 'seasons', name);
    if (existsSync(disk)) {
      const st = statSync(disk);
      files.push({ path: `Seasons/${name}`, size: st.size, disk, v: `${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}` });
    }
    else missing.push({ path: `Seasons/${name}`, want: null, have: -1, hint: 'build the target seasons_rules' });
  }
  const main = engineIn(buildDir, '/engine/');
  const engines = [main, engineIn(asyncifyDir, '/engine/asyncify/')].filter((e) => e.js && e.wasm);
  // game: the release of the engines (preview.mjs), kept with each cloud save.
  return { files, missing, engine: { js: main.js, wasm: main.wasm }, suspend: main.suspend, engines, game: gameIn(buildDir, ROOT) };
}

// The engine of a build folder: its two files, how it suspends (CM0102_WEB_SUSPEND in CMakeCache.txt: jspi or
// asyncify), its version (the time of the .wasm) and the address the page loads it from.
function engineIn(dir, base) {
  const e = { base, dir, js: null, wasm: null, suspend: null, version: null };
  if (!dir) return e;
  for (const ext of ['js', 'wasm']) {
    const disk = join(dir, `cm0102_recomp.${ext}`);
    if (existsSync(disk)) e[ext] = { disk, size: statSync(disk).size, mtime: statSync(disk).mtimeMs };
  }
  try { e.suspend = /CM0102_WEB_SUSPEND:STRING=(\w+)/.exec(readFileSync(join(dir, 'CMakeCache.txt'), 'utf8'))?.[1] ?? null; }
  catch { /* no cache: not a CMake build folder */ }
  if (e.wasm) e.version = Math.floor(e.wasm.mtime).toString(36);
  return e;
}

// immutable: the request named the file's current version, so the browser may keep it for good.
// The release this server serves (/version.json, release.js): the page files and the engines, by name, size and time,
// so a deploy that changes neither keeps it and one that changes either gives a new one. Every machine of a deploy runs
// the same image, so they agree.
function releaseOf(inv) {
  const h = createHash('sha256');
  for (const f of PAGE_FILES) {
    try { const st = statSync(join(HERE, f)); h.update(`${f}:${st.size}:${Math.floor(st.mtimeMs)}\n`); } catch { h.update(`${f}:none\n`); }
  }
  for (const e of inv.engines) h.update(`${e.base}:${e.version}\n`);
  return h.digest('hex').slice(0, 12);
}

// The version of online play (online.js, the engine's net_lobby.c version()): what the host's tab and a joiner's must
// share for a network game to stay in step, the game's release (game.txt, else bosman-base.txt) and the engines' builds
// (their wasm's time, kept across page-only deploys by cloud-deploy.sh), never the page files: a deploy of the page alone
// keeps every running game joinable (the owner's report of 16 December 2026). The JSPI and the Asyncify engine of one
// build share it: they are the same C code, and only how the engine waits for the browser differs (saves byte-identical,
// the network bytes too), so a Firefox player (Asyncify) still joins a Chrome host (JSPI). In the lobby's alphabet
// (online.mjs version: 0-9 A-Z a-z . + -, at most 24), "<game>+<10 hex>", never the 12 hex of a release, so a page of
// before this change (which sends the release) never matches and gets the version refusal, not a desync. '' with no
// engine (the page then sends the release).
export function playVersionOf(inv) {
  const builds = (inv.engines ?? []).filter((e) => e.version).map((e) => `${e.suspend ?? e.base}:${e.version}`).sort();
  if (!builds.length) return '';
  const game = /^[0-9A-Za-z.-]{1,12}$/.test(inv.game ?? '') ? inv.game : 'web';
  return `${game}+${createHash('sha256').update(`${game}\n${builds.join('\n')}\n`).digest('hex').slice(0, 10)}`;
}

// version: the version of the file sent (X-CM-Version), so a page that asked for another one can tell (retry.js).
function sendFile(req, res, disk, type, immutable = false, version = null) {
  const br = /\bbr\b/.test(req.headers['accept-encoding'] ?? '') && existsSync(`${disk}.br`);
  const file = br ? `${disk}.br` : disk;
  const st = statSync(file);
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}${br ? '-br' : ''}"`;
  const headers = { 'Content-Type': type, ETag: etag, Vary: 'Accept-Encoding',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (br) headers['Content-Encoding'] = 'br';
  if (version) headers['X-CM-Version'] = version;
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') { res.end(); return; }
  createReadStream(file).pipe(res);
}

// The Buy Me a Coffee page (CM_COFFEE_URL), when it is an https address: the page links to it (the bar, Help).
export function coffeeUrl(v) {
  try { const u = new URL(String(v ?? '')); return u.protocol === 'https:' ? u.href.replace(/\/$/, u.pathname === '/' ? '/' : '') : null; }
  catch { return null; }
}
// The YouTube channel of the how-to videos (CM_YOUTUBE_URL), when it is an https address of YouTube: the page links to
// it (its footer, Help).
export function youtubeUrl(v) {
  const href = coffeeUrl(v);
  try { return href && /^(www\.|m\.)?youtube\.com$|^youtu\.be$/.test(new URL(href).hostname) ? href : null; }
  catch { return null; }
}

function sendTemplated(req, res, file, site) {
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const contact = site.contact ? `<a href="mailto:${esc(site.contact)}">${esc(site.contact)}</a>` : 'the contact address on this site\'s project page';
  const body = Buffer.from(readFileSync(file, 'utf8').replaceAll('{{SELLER}}', esc(site.seller || 'the operator of this site'))
    .replaceAll('{{CONTACT}}', contact).replaceAll('{{PRICE}}', esc(site.price || '$5 a month'))
    .replaceAll('{{MADE_BY}}', site.seller ? ` by ${esc(site.seller)}` : ''));
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : body);
}

// The routes of the statistics (stats.mjs): the page's heartbeats and error reports, and the admin page's data. A
// heartbeat or a report comes only from this site's page (the header x-cm, as the cloud wants it). The admin's data goes
// to a signed-in account of CM_ADMIN_EMAILS, or to a request with CM_ADMIN_TOKEN (Authorization: Bearer).
function readJson(req, limit) {
  return new Promise((ok, bad) => {
    const parts = [];
    let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { bad(Object.assign(new Error('too large'), { status: 413 })); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString() || '{}')); } catch { bad(Object.assign(new Error('not JSON'), { status: 400 })); } });
    req.on('error', bad);
  });
}
let reportSpooled = 0;                               // bytes of sent saves on disk now (save-body), at most two of the largest
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(status === 204 ? undefined : JSON.stringify(body));
};
// The admin page's lists: packed (gzip) for a browser that takes it, the people of the statistics are a few MB of JSON
// each minute. etag (the statistics): a request that names the version it has (If-None-Match) gets 304 and no body.
const packed = promisify(gzip);
async function bigJson(req, res, body, { etag = null } = {}) {
  const head = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(etag ? { ETag: etag } : {}) };
  // W/: a proxy that packs the answer itself marks the version weak; it is the same one.
  if (etag && String(req.headers['if-none-match'] ?? '').replace(/^W\//, '') === etag) { res.writeHead(304, head); res.end(); return; }
  const text = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  if (text.length < 1024 || !/\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''))) { res.writeHead(200, head); res.end(text); return; }
  res.writeHead(200, { ...head, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
  res.end(await packed(text, { level: 4 }));
}
// The draw's routes of the page (draw.mjs): its state for the banner (anyone), join and leave (signed in, from the
// page), the Scout's use (a winner's, from the page).
// The account of a request that writes for it: only while the account is there (cloud.mjs liveUserOf; a deleted
// account's session kept on another device is none).
const liveUser = async (cloud, req) => (cloud?.liveUserOf ? await cloud.liveUserOf(req) : cloud?.userOf(req)) ?? null;

async function drawRoute(req, res, url, { draw, cloud }) {
  const path = url.pathname, user = await liveUser(cloud, req);
  if (path === '/api/draw' && req.method === 'GET') { json(res, 200, await draw.state(user)); return; }
  // The List-Unsubscribe link opened in a browser (a mail app without one-click, RFC 2369; review C2): to the page,
  // which asks and posts, as for the email's own stop link. The GET alone changes nothing (mail scanners open links).
  if (path === '/api/draw/news-off' && (req.method === 'GET' || req.method === 'HEAD')) {
    res.writeHead(302, { Location: `/?news-off=${encodeURIComponent(url.searchParams.get('t') ?? '')}`, 'Cache-Control': 'no-store' });
    res.end();
    return;
  }
  if (req.method !== 'POST') { req.resume(); json(res, 405, { error: 'POST only' }); return; }
  // A news email's stop link (draw.mjs newsOff): the token is the right to it, so any POST may use it, a mail app's
  // one-click (List-Unsubscribe-Post, a form body) as the page's.
  if (path === '/api/draw/news-off') {
    const body = await readJson(req, 2048).catch(() => ({}));              // a form body is no JSON: the token is in the address
    const t = url.searchParams.get('t') ?? body.t;
    const r = await draw.newsOff(typeof t === 'string' ? t : '');
    json(res, r.status ?? 200, r);
    return;
  }
  const from = req.headers.origin;
  if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
  const body = await readJson(req, 2048).catch(() => ({}));
  if (path === '/api/draw/join' || path === '/api/draw/leave') {
    const r = path === '/api/draw/join' ? await draw.join(user, body) : await draw.leave(user);
    json(res, r.status ?? 200, r);
    return;
  }
  if (path === '/api/draw/use') {
    if (body.kind !== 'scout') { json(res, 400, { error: 'kind: scout' }); return; }
    if (user) await draw.use(user.sub, 'scout');
    json(res, 204, null);
    return;
  }
  json(res, 404, { error: 'not found' });
}

// The browser's own reports (Reporting API): Chrome posts a tab's crash report (and its intervention and deprecation
// reports) to the endpoint the page's Reporting-Endpoints header names, by itself, with no header of the page and
// whether or not the player allowed the statistics: nothing of the player is kept (stats.mjs crash).
const MAX_CRASH_BODY = 32 << 10;
async function crashRoute(req, res, { stats, release }) {
  if (req.method !== 'POST') { req.resume(); json(res, 405, { error: 'POST only' }); return; }
  if (String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase() !== 'application/reports+json') {
    req.resume(); json(res, 415, { error: 'application/reports+json only' }); return;
  }
  if (Number(req.headers['content-length']) > MAX_CRASH_BODY) { req.resume(); json(res, 413, { error: 'too large' }); return; }
  const body = await readJson(req, MAX_CRASH_BODY);
  const { status = 204, error } = await stats.crash(body, release(), addressKey(req.headers['fly-client-ip'] ?? req.socket?.remoteAddress ?? ''));
  json(res, error ? status : 204, error ? { error } : null);
}

// The page's Reporting-Endpoints header: crash reports go to crash-reporting (the draft) or else default (Chrome's
// docs), the other reports to default. Chrome takes only an absolute https address.
export function reportingEndpoints(origin) {
  const at = `${String(origin).replace(/\/+$/, '')}/api/crash`;
  return `default="${at}", crash-reporting="${at}"`;
}

async function statsRoute(req, res, url, { stats, cloud, admins, adminToken, supportToken = null, library, backgrounds, early, draw, release = () => null, log = (t) => console.log(t) }) {
  const path = url.pathname;
  if (path === '/api/crash') { await crashRoute(req, res, { stats, release }); return; }
  const user = await liveUser(cloud, req);
  if (path === '/api/stats/choice') {
    // The player's answer to the question about the statistics, with no id: the count of answers on the admin page.
    if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return; }
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    const body = await readJson(req, 1024);
    if (body.choice !== 'on' && body.choice !== 'off') { json(res, 400, { error: 'choice: on or off' }); return; }
    await stats.choice(body.choice === 'on');
    json(res, 204, null);
    return;
  }
  if (path === '/api/report/answers' || path === '/api/report/answers/seen') {
    // The developer's answers to this page's reports (stats.mjs answersOf): the signed-in account's by its session, and
    // the browser's by its id (?anon=, sent only when the statistics are allowed, as the reports). From this site's page.
    // POST /seen { anon, keys }: the page showed them.
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    const idsOf = (anon) => [...(user ? [`g:${user.sub}`] : []), ...(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(anon ?? '')) ? [`a:${anon}`] : [])];
    if (path === '/api/report/answers' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      json(res, 200, { answers: await stats.answersOf(idsOf(url.searchParams.get('anon'))) });
      return;
    }
    if (path === '/api/report/answers/seen' && req.method === 'POST') {
      const body = await readJson(req, 4 << 10);
      if (!Array.isArray(body?.keys) || body.keys.length > 50) { json(res, 400, { error: 'keys: the answers shown (at most 50)' }); return; }
      await stats.markSeen(idsOf(body.anon), body.keys);
      json(res, 204, null);
      return;
    }
    req.resume(); json(res, 405, { error: 'GET answers, POST answers/seen' }); return;
  }
  if (path === '/api/report/send' || path === '/api/report/save' || path === '/api/report/save-done' || path === '/api/report/save-body') {
    // A report the player sends (Send to the developer, report.js), and its save: from this site's page only. The save
    // goes straight to the store when the page may go there (the store's CORS rules: cloud.mjs, direct), else, or when
    // the store does not let the page in after all, through this server (save-body: the packed bytes, ?key=&token=).
    if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return; }
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    if (path === '/api/report/save-body') {
      const length = Number(req.headers['content-length']);
      if (!(length > 0) || length > MAX_SENT_SAVE) { req.resume(); json(res, 413, { error: `a save may be ${MAX_SENT_SAVE >> 20} MB at most, packed` }); return; }
      // The bytes go to a file on disk (spool) only after the report, its token and the length were checked, and from
      // there to the store; the machine's memory holds none of it.
      let held = 0, file = null;
      try {
        const { status = 200, ...r } = await stats.saveBody({ key: url.searchParams.get('key'), token: url.searchParams.get('token') }, async () => {
          if (reportSpooled + length > 2 * MAX_SENT_SAVE) throw Object.assign(new Error('the server is taking other saves: try again in a minute'), { status: 503 });
          reportSpooled += length;
          held = length;
          file = await spool(req, length, 'cm0102-sent-');
          return file;
        }, length);
        if (!held) req.resume();
        json(res, status, r);
      } catch (err) {
        if (!held) req.resume();                         // refused before the body was read
        throw err;
      } finally {
        reportSpooled -= held;
        unspool(file);
      }
      return;
    }
    const body = await readJson(req, path === '/api/report/send' ? 2 << 20 : 4 << 10);
    if (path === '/api/report/send') {
      const { status, ...r } = await stats.send(body, user, req.headers['user-agent']);
      json(res, r.error ? status ?? 400 : 201, r);
    } else {
      const { status = 200, ...r } = path === '/api/report/save' ? await stats.saveLink(body, Boolean(await cloud?.directReady) || Boolean(cloud?.isDirect?.()), cloud?.presign ?? null) : await stats.saveDone(body);
      json(res, status, r);
    }
    return;
  }
  if (path === '/api/stats/moved') {
    // A browser moved its saves to the new address (move.js): counted for the day, with no id.
    if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return; }
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    await stats.moved(await readJson(req, 1024));
    json(res, 204, null);
    return;
  }
  if (path === '/api/stats/beat' || path === '/api/report') {
    if (req.method !== 'POST') { json(res, 405, { error: 'POST only' }); return; }
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    const body = await readJson(req, path === '/api/report' ? 256 << 10 : 16 << 10);
    // A signed-in account's own answer (cloud.mjs statsOf) comes first, for beats and error reports alike: 'off' is
    // never kept, 'on' needs no browser id; an account not told yet counts only with the browser's yes (its id).
    const own = user && cloud?.statsOf ? await cloud.statsOf(user.sub).catch(() => null) : null;
    if (own === 'off') { json(res, 204, null); return; }
    if (path === '/api/stats/beat') {
      const why = await stats.beat(body, user, req.headers['user-agent'], { account: own === 'on' });
      json(res, why ? 400 : 204, why ? { error: why } : null);
    } else {
      const r = await stats.report(body, user, req.headers['user-agent'], { account: own === 'on' });
      json(res, r.error ? 400 : 201, r);
    }
    return;
  }
  const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
  const admin = (adminToken && bearer === adminToken) || (user && admins.has(String(user.email).toLowerCase()));
  // The support token (CM_SUPPORT_TOKEN): reads the error reports and nothing else (for investigating them from a
  // developer's session, web/README.md "Support token").
  const support = !admin && Boolean(supportToken && bearer === supportToken);
  if (support && !(((req.method === 'GET' || path === '/api/admin/report-save') && (path === '/api/admin/errors' || path === '/api/admin/report' || path === '/api/admin/report-save'))
    || (req.method === 'PUT' && path === '/api/admin/errors'))) {
    req.resume(); json(res, 403, { error: 'the support token reads the error reports and sets their state only' }); return;
  }
  if (!admin && !support) { req.resume(); json(res, user || bearer ? 403 : 401, { error: user || bearer ? 'not an admin' : 'not signed in' }); return; }
  if (path === '/api/admin/draw') {
    // The Draw tab (draw.mjs): its view, and the switches (only from the admin page, or with the token).
    if (!draw) { req.resume(); json(res, 404, { error: 'no draw on this server (it needs the store)' }); return; }
    if (req.method === 'GET') { await bigJson(req, res, await draw.adminView()); return; }
    const from = req.headers.origin;
    if (!(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) {
      req.resume(); json(res, 403, { error: 'not from the admin page' }); return;
    }
    const body = await readJson(req, 1024);
    const r = await draw.admin(String(body.action ?? ''), body.month ?? null);
    json(res, r.status ?? 200, r);
    return;
  }
  if (path === '/api/admin/backups') {
    // The 30-day backups of an account's deleted cloud files (cloud.mjs): the list by date, and a restore (only from the admin
    // page, or with the token).
    if (!cloud?.backupsOf) { req.resume(); json(res, 404, { error: 'no backups on this server (they need the store)' }); return; }
    if (req.method === 'GET') {
      const sub = /^[\w.-]{1,40}$/.test(url.searchParams.get('sub') ?? '') ? url.searchParams.get('sub') : null;
      if (!sub) { json(res, 400, { error: 'sub: the account\'s id' }); return; }
      json(res, 200, { backups: await cloud.backupsOf(sub) });
      return;
    }
    const from = req.headers.origin;
    if (req.method !== 'POST' || (!(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)))) {
      req.resume(); json(res, req.method === 'POST' ? 403 : 405, { error: req.method === 'POST' ? 'not from the admin page' : 'GET or POST' }); return;
    }
    const body = await readJson(req, 1024);
    if (!/^[\w.-]{1,40}$/.test(String(body.sub ?? ''))) { json(res, 400, { error: 'sub: the account\'s id' }); return; }
    try { json(res, 200, await cloud.restoreBackup(String(body.sub), String(body.at ?? ''))); } catch (err) { json(res, err.status ?? 500, { error: err.status ? err.message : 'the restore failed' }); }
    return;
  }
  if (path === '/api/admin/stats' && req.method === 'GET') {
    const sum = await stats.summary();
    sum.people = sum.people.map((p) => ({ ...p }));              // copies: the plans below are not statistics
    sum.accountsOn = Boolean(cloud?.planOfSub);
    // Every signed-in account is listed, even one with no play record (not counted, or not played): what its account record holds
    // (email, name, created, last sign-in), no play. Its plan comes below, with the others'.
    if (cloud?.accounts) {
      const listed = new Set(sum.people.filter((p) => p.kind === 'account').map((p) => p.id));
      let records = [];
      try { records = await cloud.accounts(); } catch (e) { console.log(`admin: accounts not read: ${e.message}`); }
      for (const r of records) {
        if (listed.has(`g:${r.sub}`)) continue;
        sum.people.push({ id: `g:${r.sub}`, kind: 'account', email: r.email, name: r.name,
          first: Date.parse(r.created) || null, last: Date.parse(r.seen) || Date.parse(r.created) || null,
          seconds: 0, sessions: 0, days: 0, reports: 0, noStats: true });
        sum.totals.people += 1; sum.totals.accounts += 1;
      }
      sum.people.sort((a, b) => (b.last ?? 0) - (a.last ?? 0));
    }
    if (cloud?.plansOf) {                                        // every account's level from the store's lists (cloud.mjs plansOf)
      const accounts = sum.people.filter((p) => p.kind === 'account' && /^g:/.test(p.id));
      let plans = new Map();
      try { plans = await cloud.plansOf(accounts.map((p) => p.id.slice(2))); } catch (e) { console.log(`admin: plans not read: ${e.message}`); }
      for (const p of accounts) p.plan = plans.get(p.id.slice(2)) ?? null;
    } else if (cloud?.planOfSub) {
      const accounts = sum.people.filter((p) => p.kind === 'account' && /^g:/.test(p.id));
      for (let i = 0; i < accounts.length; i += 8) {             // the account records, 8 at a time
        await Promise.all(accounts.slice(i, i + 8).map(async (p) => {
          try { p.plan = await cloud.planOfSub(p.id.slice(2)); } catch { p.plan = null; }
        }));
      }
    }
    // The Insights tab (insights.mjs): worked out here, with the plans; the people go to the page without the fields
    // that only these need (their days back and features), to keep the answer small.
    sum.insights = insights({ people: sum.people, days: sum.days, now: Date.parse(sum.at) });
    sum.people = sum.people.map(({ act, feat, ...p }) => p);
    // The version of what the page shows: everything but the time of the answer, so a minute with no news is a 304.
    const { at, ...rest } = sum;
    const text = JSON.stringify(rest);
    await bigJson(req, res, `{"at":${JSON.stringify(at)},${text.slice(1)}`, { etag: `"${createHash('sha1').update(text).digest('base64url')}"` });
    return;
  }
  if (path === '/api/admin/early') {
    // Early access (early.mjs): each feature's day; PUT { key, day: 'YYYY-MM-DD' | null } changes one, only from the
    // admin page (or a script with the token).
    if (!early) { req.resume(); json(res, 404, { error: 'early access needs the store (BUCKET_NAME and its key)' }); return; }
    const list = (days) => early.features.map((f) => (f.legends ? { key: f.key, name: f.name, day: null, early: true, legends: true }
      : { key: f.key, name: f.name, day: days[f.key] ?? null, early: isEarly(days[f.key]) }));
    if (req.method === 'GET') { json(res, 200, { features: list(await early.dates(true)), today: todayUTC() }); return; }
    if (req.method !== 'PUT') { req.resume(); json(res, 405, { error: 'GET or PUT' }); return; }
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    const body = await readJson(req, 4 << 10);
    if (body.day !== null && !validDay(body.day)) { json(res, 400, { error: 'day: a day YYYY-MM-DD, or null to open it now' }); return; }
    try { json(res, 200, { features: list(await early.set(String(body.key ?? ''), body.day)), today: todayUTC() }); }
    catch (err) { json(res, err.status ?? 500, { error: err.message }); }
    return;
  }
  if (path === '/api/admin/members' && req.method === 'GET') {
    // The Buy Me a Coffee memberships the server was told of (cloud.mjs, memberships).
    await bigJson(req, res, cloud?.memberships ? await cloud.memberships() : { on: false, levels: [], members: [], last: null });
    return;
  }
  if (path === '/api/admin/cloud' && req.method === 'POST') {
    // Gives an account a level (Squad Player or Club Legend), or takes the gift back. Only from the admin page.
    const from = req.headers.origin;
    if (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host)) { req.resume(); json(res, 403, { error: 'not from this site' }); return; }
    const body = await readJson(req, 4 << 10);
    const sub = /^g:([0-9A-Za-z_-]{1,64})$/.exec(String(body.id ?? ''))?.[1];
    // { id, level: 'squad' | 'legend' | null }; the first version's { id, on } is Squad Player or none.
    const level = 'level' in body ? body.level : typeof body.on === 'boolean' ? (body.on ? 'squad' : null) : undefined;
    if (!sub || ![null, 'squad', 'legend'].includes(level)) { json(res, 400, { error: 'id (g:…) and level (squad, legend or null)' }); return; }
    if (!cloud?.give) { json(res, 404, { error: 'accounts are not set up on this server' }); return; }
    const plan = await cloud.give(sub, level, user?.email ?? 'the admin token');
    json(res, plan ? 200 : 404, plan ? { id: body.id, plan } : { error: 'no such account: it signs in once first' });
    return;
  }
  if (path === '/api/admin/member-link' && req.method === 'POST') {
    // Links a Buy Me a Coffee membership (by the hash of its key, from the Members tab) to an account, or (member null)
    // takes the link away (cloud.mjs linkMember). Only from the admin page, or a script with the token.
    const from = req.headers.origin;
    if (!(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) {
      req.resume(); json(res, 403, { error: 'not from this site' }); return;
    }
    const body = await readJson(req, 4 << 10);
    const sub = /^g:([0-9A-Za-z_-]{1,64})$/.exec(String(body.id ?? ''))?.[1];
    const member = body.member === null ? null : /^[0-9a-f]{64}$/.test(String(body.member ?? '')) ? String(body.member) : undefined;
    if (!sub || member === undefined) { json(res, 400, { error: 'id (g:…) and member (the membership\'s key, or null to unlink)' }); return; }
    if (!cloud?.linkMember) { json(res, 404, { error: 'accounts are not set up on this server' }); return; }
    const r = await cloud.linkMember(sub, member, user ? 'the admin page' : 'the admin token');   // no email in the link
    json(res, r.status ?? 200, r.error ? { error: r.error } : { id: body.id, plan: r.plan });
    return;
  }
  if (path === '/api/admin/library' || path.startsWith('/api/admin/library/')) {
    // The database library (library.mjs): a change only from the admin page (or a script with the token).
    if (!library) { req.resume(); json(res, 404, { error: 'the library needs the store (BUCKET_NAME and its key)' }); return; }
    const from = req.headers.origin;
    if (req.method !== 'GET' && !(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) {
      req.resume(); json(res, 403, { error: 'not from this site' }); return;
    }
    await library.admin(req, res, url);
    return;
  }
  if (path === '/api/admin/backgrounds' || path.startsWith('/api/admin/backgrounds/')) {
    // The background sets (backgrounds.mjs): a change only from the admin page (or a script with the token).
    if (!backgrounds) { req.resume(); json(res, 404, { error: 'the backgrounds need the store (BUCKET_NAME and its key)' }); return; }
    const from = req.headers.origin;
    if (req.method !== 'GET' && !(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) {
      req.resume(); json(res, 403, { error: 'not from this site' }); return;
    }
    await backgrounds.admin(req, res, url);
    return;
  }
  if (path === '/api/admin/errors') {
    // The error reports, newest first (the Errors tab's list): { at, id, message, browser, engine, key }; each by
    // /api/admin/report?key=.
    // PUT { key, state }: a report's state (open, fixed, nofix, notneeded), from the admin page or a token.
    if (req.method === 'PUT') {
      const from = req.headers.origin;
      if (!bearer && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) { req.resume(); json(res, 403, { error: 'not from the admin page' }); return; }
      // { keys: [...], state }: several at once (the page's selection; at most 100), { saved, failed }.
      const body = await readJson(req, 16 << 10);
      const by = user?.email ?? (support ? 'support token' : 'admin token');
      const r = Array.isArray(body?.keys) ? await stats.setStates(body.keys, body?.state, by) : await stats.setState(body?.key, body?.state, by);
      json(res, r.error ? r.status ?? 400 : 200, r);
      return;
    }
    if (req.method !== 'GET') { req.resume(); json(res, 405, { error: 'GET or PUT' }); return; }
    // ?state= only the reports in that state; ?limit= no more than that many (1 to 200), the newest first.
    const want = url.searchParams.get('state'), limitArg = url.searchParams.get('limit');
    const limit = limitArg === null ? Infinity : Number(limitArg);
    if (want !== null && !REPORT_STATES.includes(want)) { json(res, 400, { error: `a state: ${REPORT_STATES.join(', ')}` }); return; }
    if (!(limit === Infinity || (Number.isInteger(limit) && limit >= 1 && limit <= 200))) { json(res, 400, { error: 'a limit from 1 to 200' }); return; }
    const all = await stats.errorsList();
    await bigJson(req, res, { reports: all.filter((r) => want === null || r.state === want).slice(0, limit) });
    return;
  }
  if (path === '/api/admin/report-answer') {
    // PUT { key, text }: the developer's answer to a report (stats.mjs setAnswer; an empty text takes it away), from the
    // admin page or the admin token; not the support token (above). The log names the report, not the text or the player.
    if (req.method !== 'PUT') { req.resume(); json(res, 405, { error: 'PUT' }); return; }
    const from = req.headers.origin;
    if (!(adminToken && bearer === adminToken) && (req.headers['x-cm'] !== '1' || (from && new URL(from).host !== req.headers.host))) {
      req.resume(); json(res, 403, { error: 'not from the admin page' }); return;
    }
    const body = await readJson(req, 16 << 10);
    const r = await stats.setAnswer(body?.key, body?.text, user?.email ?? 'admin token');
    if (!r.error) log(`admin: ${r.answer ? 'an answer to' : 'the answer taken from'} report ${r.key}`);
    json(res, r.error ? r.status ?? 400 : 200, r.error ? { error: r.error } : r);
    return;
  }
  if (path === '/api/admin/report-save') {
    // The save of an error report (web/README.md, "Support token"): the cloud save of the report's own account that the
    // report names (play, the save in play), else the one it saved last at or before the report, as gzip, its name, time
    // and which of the two in X-Save-Name, X-Saved and X-Save-Chosen (named, before). Only the key counts: the
    // account and the time are the report's (written by this server), so no other account's save is reachable. 404 for a
    // report without an account or without such a save. Each use is logged, without email.
    if (req.method !== 'GET') { req.resume(); json(res, 405, { error: 'GET' }); return; }
    const key = url.searchParams.get('key') ?? '';
    const r = await stats.reportFile(key);
    // A report the player sent: the player chose what goes with it (its saveUrl above), so nothing here (review C39).
    if (r?.sent) { json(res, 404, { error: 'a report the player sent: its own save, if any, is its saveUrl' }); return; }
    const sub = /^g:([0-9A-Za-z_-]{1,64})$/.exec(String(r?.id ?? ''))?.[1];
    const at = Date.parse(r?.at ?? '');
    const found = sub && cloud?.reportSave ? await cloud.reportSave(sub, at, r.play ?? null) : null;
    if (!found) { json(res, 404, { error: r ? 'no cloud save of this report\'s account: none named, none from before it' : 'no such report' }); return; }
    const when = found.saved ? new Date(found.saved).toISOString() : 'unknown';
    log(`admin: report-save ${key}: ${found.name} (${found.chosen}, saved ${when}) to ${support ? 'the support token' : 'an admin'}`);
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': found.r.headers['content-length'],
      'X-Save-Name': encodeURIComponent(found.name), 'X-Saved': String(found.saved ?? ''), 'X-Save-Chosen': found.chosen, 'X-Raw-Size': found.r.headers['x-amz-meta-raw-size'] ?? '',
      'Cache-Control': 'no-store' });
    found.r.pipe(res);
    return;
  }
  if (path === '/api/admin/report' && req.method === 'GET') {
    // ?tail= only the log's last lines (1 to 100000), with logLines the whole log's count: a smaller read.
    const tailArg = url.searchParams.get('tail'), tail = tailArg === null ? null : Number(tailArg);
    if (tail !== null && !(Number.isInteger(tail) && tail >= 1 && tail <= 100000)) { json(res, 400, { error: 'a tail from 1 to 100000' }); return; }
    const r = await stats.reportFile(url.searchParams.get('key') ?? '');
    if (r && tail !== null && Array.isArray(r.log)) { r.logLines = r.log.length; r.log = r.log.slice(-tail); }
    if (r) await bigJson(req, res, r); else json(res, 404, { error: 'no such report' });
    return;
  }
  json(res, 404, { error: 'not found' });
}

// cloud: accounts and cloud saves (cloud.mjs), or null for none. site: { seller, contact, price } for the terms pages.
// stats: the statistics (stats.mjs), or null for none; statsMode: 'optin' (the page asks first: nothing is sent or stored
// for them before a yes) or 'optout' (on unless the player turns them off). admins: the emails of the admin page; adminToken: a token for it instead.
// library, backgrounds: the database library (library.mjs) and the background pictures (backgrounds.mjs), or null.
// channel: 'preview' on the Club Legends preview (preview.mjs, CM_CHANNEL): the game's files only for a Club Legend or
// an admin; mainUrl: the main site, where the others are sent back to. stopped: the preview withdrawn
// (CM_PREVIEW_STOPPED, cloud-deploy.sh --stop-preview): every visitor goes to the main site. previewAudience(): who the
// preview is for now, 'legends' (Club Legends and admins) or 'admins' (the owner's beta; preview.mjs audience).
// CM_ASYNCIFY_READS: where the Asyncify engine's large game files are read from (loader.js, lazyEngine).
export const ASYNCIFY_READS = ['webkit', 'all', 'memory'];
// yearInvite: false for a site whose pages must not show the year story's invite (the checks' stand-in site, demo-site.mjs:
// the other checks never meet it in its window); files.json says so. The real sites leave it on.
// The site's other address for the hop (docs/web-port/ios-reload-memory.md, section 8): CM_HOP_URL, else the app's
// fly.dev address when the site has an address of its own (CM_PUBLIC_URL) that is another one. off: none.
export function hopFromEnv(env) {
  const own = (env.CM_PUBLIC_URL ?? '').replace(/\/+$/, '');
  if (!own || env.CM_HOP_URL === 'off') return null;
  if (env.CM_HOP_URL) return env.CM_HOP_URL;
  const fly = env.FLY_APP_NAME ? `https://${env.FLY_APP_NAME}.fly.dev` : '';
  return fly && fly !== own ? `${fly}/hop` : null;
}

export function createApp({ hopUrl = null, yearInvite = true, channel = null, mainUrl = 'https://cm0102.app', stopped = false, previewAudience = async () => 'legends', gameDir, buildDir, asyncifyDir = null, manifestPath, cloud = null, site = {}, stats = null, statsMode = 'optin', admins = [],
  asyncifyReads = 'webkit', adminToken = null, supportToken = null, log = (t) => console.log(t), releaseCacheMs = 10000, library = null, backgrounds = null, shares = null, onlinePass = null, onlineUrl = null, early = null, move = null, publicUrl = null, draw = null, now = () => Date.now(), yearLink = null, linkDownload = null }) {
  // The move to a new address (move.js): its dates for the page, and after them the old address sends visitors on.
  const moveInfo = move?.to && move.start ? { to: move.to, from: move.from ?? [], ...moveDates(move) } : null;   // ends null: never sent on
  const canonical = (publicUrl ?? moveInfo?.to ?? '').replace(/\/+$/, '');
  const wwwHost = (() => { try { const h = new URL(canonical).host; return h && !h.startsWith('www.') ? `www.${h}` : null; } catch { return null; } })();
  const oldHosts = new Set((moveInfo?.from ?? []).map((o) => { try { return new URL(o).host; } catch { return null; } }).filter(Boolean));
  let inv = inventory({ gameDir, buildDir, asyncifyDir, manifestPath });
  let released = { at: 0, release: null };              // /version.json's answer and when it was worked out
  const adminSet = new Set(admins.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const token = adminToken && adminToken.length >= 16 ? adminToken : null;
  const support = supportToken && supportToken.length >= 16 && supportToken !== token ? supportToken : null;
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      // The hop: a page of the site comes here by its other address (another site for the browser) and is sent straight
      // back to the site's own address. WebKit gives the page that comes back a process of its own, where a reload
      // keeps the old one and what its pages left (an iPhone out of memory after reloads). Only ever to the site's
      // own address, whatever the query says; the query goes along (the page's own: fresh, engine).
      if (url.pathname === '/hop') {
        if (!canonical) { res.writeHead(404, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }); res.end('no hop here\n'); return; }
        res.writeHead(302, { Location: `${canonical}/${url.search}`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (wwwHost && req.headers.host === wwwHost) {     // www: the one address (the sign-in knows only that one)
        res.writeHead(301, { Location: `${canonical}${url.pathname}${url.search}`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (moveInfo && oldHosts.has(req.headers.host) && url.pathname !== '/healthz'
        && movePhase(moveInfo, moveInfo.from.find((o) => new URL(o).host === req.headers.host), now()) === 'gone') {
        res.writeHead(301, { Location: `${moveInfo.to}${url.pathname}${url.search}`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (stats && (url.pathname === '/api/crash' || url.pathname === '/api/stats/beat' || url.pathname === '/api/stats/choice' || url.pathname === '/api/stats/moved' || url.pathname === '/api/report'
        || url.pathname.startsWith('/api/report/') || (url.pathname.startsWith('/api/admin/') && url.pathname !== '/api/admin/pretend'))) {
        // /api/admin/pretend is the cloud's (cloud.mjs setPretend: an admin's own signed-in session), review C79.
        statsRoute(req, res, url, { stats, cloud, admins: adminSet, adminToken: token, supportToken: support, library, backgrounds, early, draw, log,
          release: () => { try { return released.release ?? releaseOf(inv); } catch { return null; } } }).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, err.status ?? 500, { error: err.status ? err.message : 'the server failed' });
        });
        return;
      }
      if (channel === 'preview' && stopped && url.pathname !== '/healthz') {
        res.writeHead(302, { Location: `${mainUrl.replace(/\/+$/, '')}/`, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (url.pathname === '/healthz') {            // Fly's check (web/deploy/fly.toml): the server answers
        res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : 'ok\n');
        return;
      }
      if (url.pathname === '/admin') { sendFile(req, res, join(HERE, 'admin.html'), TYPES['.html']); return; }
      if (draw && url.pathname.startsWith('/api/draw')) { drawRoute(req, res, url, { draw, cloud }).catch((err) => json(res, err.status ?? 500, { error: err.status ? err.message : 'the server failed' })); return; }
      // A winner's use of Club Legend in the prize month (draw.mjs): the days the page opened signed in, the saves sent
      // to the cloud, the databases taken from the library.
      if (draw && cloud) {
        const u = url.pathname.startsWith('/api/') ? cloud.userOf(req) : null;
        if (u) {
          if (url.pathname === '/api/me') draw.use(u.sub, 'day').catch(() => {});
          else if (url.pathname.startsWith('/api/saves/') && ((req.method === 'PUT' && !url.searchParams.has('direct')) || url.searchParams.get('direct') === 'done')) draw.use(u.sub, 'save').catch(() => {});
          else if (url.pathname.startsWith('/api/library/') && url.searchParams.get('direct') === 'get') draw.use(u.sub, 'library').catch(() => {});
        }
      }
      if (library && (url.pathname === '/api/library' || url.pathname.startsWith('/api/library/'))) {   // for everyone (library.mjs)
        library.handle(req, res, url).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, err.status ?? 500, { error: err.status ? err.message : 'the server failed' });
        });
        return;
      }
      if (backgrounds && (url.pathname === '/api/backgrounds' || url.pathname.startsWith('/api/backgrounds/'))) {   // backgrounds.mjs
        backgrounds.handle(req, res, url).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, err.status ?? 500, { error: err.status ? err.message : 'the server failed' });
        });
        return;
      }
      if (yearLink && (url.pathname.startsWith('/y/') || url.pathname === '/api/yearcard/link')) {          // a shared "Your 2026 in CM" card's link (yearlink.mjs)
        yearLink.handle(req, res, url).then((mine) => {
          if (!mine) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); }
        }).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, 500, { error: 'the server failed' });
        });
        return;
      }
      if (onlinePass && url.pathname === '/api/online/host-pass') {     // online play's host pass (onlinepass.mjs)
        onlinePass.handle(req, res, url).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, 500, { error: 'the server failed' });
        });
        return;
      }
      if (linkDownload && url.pathname.startsWith('/download/')) {     // CM01/02.app Link's installer (linkdownload.mjs)
        linkDownload.handle(req, res, url).then((mine) => {
          if (!mine) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); }
        }).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, 500, { error: 'the server failed' });
        });
        return;
      }
      if (shares && (url.pathname === '/api/shares' || url.pathname.startsWith('/s/'))) {   // the Season review's links (shares.mjs)
        shares.handle(req, res, url).then((mine) => {
          if (!mine) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found'); }
        }).catch((err) => {
          if (res.headersSent) { res.destroy(err); return; }
          json(res, err.status ?? 500, { error: err.status ? err.message : 'the server failed' });
        });
        return;
      }
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/')) {
        if (cloud) { cloud.handle(req, res, url); return; }
        req.resume();
        if (url.pathname === '/api/me') {                // no accounts: no one is a Club Legend, so early things wait for their day
          Promise.all([early ? early.early().catch(() => ({})) : {}, early ? early.opened().catch(() => ({})) : {}])
            .then(([features, opened]) => json(res, 200, { auth: false, early: { legend: false, features, opened } }));
          return;
        }
        json(res, 404, { error: 'accounts are not set up on this server' });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
      const path = decodeURIComponent(url.pathname), v = url.searchParams.get('v');
      // The preview: the game (its list, engines and files) for a Club Legend or an admin only; the page itself, the
      // sign-in and the account are for everyone, so a Club Legend can sign in here.
      if (channel === 'preview' && (path === '/files.json' || path.startsWith('/engine/') || path.startsWith('/game/'))) {
        Promise.all([previewLevel(req), previewAudience().catch(() => 'admins')]).then(([who, audience]) => {
          if (audience === 'admins' ? who?.admin : who?.level === 'legend') { serveFiles(req, res, path, v); return; }
          json(res, 403, { error: audience === 'admins' ? 'the preview is for admins now' : 'the preview is for Club Legends', preview: true,
            for: audience, signedIn: who !== null, main: mainUrl });
        }).catch(() => json(res, 503, { error: 'the server could not tell your level: try again' }));
        return;
      }
      serveFiles(req, res, path, v);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(err.message);
    }
  });
  // The visitor: { level (levels.mjs; an admin is a Club Legend), admin (an email of CM_ADMIN_EMAILS) }, or null when
  // signed out.
  async function previewLevel(req) {
    const u = cloud?.userOf(req);
    return u ? { level: (await cloud.planOf(u)).level, admin: adminSet.has(String(u.email ?? '').toLowerCase()) } : null;
  }
  function serveFiles(req, res, path, v) {
    try {
      if (PAGES[path] && TEMPLATED.has(PAGES[path])) { sendTemplated(req, res, join(HERE, PAGES[path]), site); return; }
      // The game's page names where the browser sends its crash reports (stats.mjs crash): this site's own address.
      const ownHost = /^[\w.-]+(:\d+)?$/.test(String(req.headers.host ?? '')) ? req.headers.host : null;
      if (path === '/' && stats && (canonical || ownHost)) res.setHeader('Reporting-Endpoints', reportingEndpoints(canonical || `https://${ownHost}`));
      if (PAGES[path]) { sendFile(req, res, join(HERE, PAGES[path]), TYPES[PAGES[path].slice(PAGES[path].lastIndexOf('.'))]); return; }
      if (path === '/version.json') {
        // Every open page asks every 10 minutes and when it comes back into view: the answer is kept 10 s, not worked
        // out (every game file looked at) for each.
        if (Date.now() - released.at >= releaseCacheMs) {
          inv = inventory({ gameDir, buildDir, asyncifyDir, manifestPath });
          released = { at: Date.now(), release: releaseOf(inv), play: playVersionOf(inv) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ release: released.release, play: released.play }));   // play: release.js updateAsk
        return;
      }
      if (path === '/files.json') {
        inv = inventory({ gameDir, buildDir, asyncifyDir, manifestPath });   // a rebuild or new files count without a restart
        const body = JSON.stringify({
          files: inv.files.map(({ path: p, size, v: version }) => ({ path: p, size, v: version })),
          totalBytes: inv.files.reduce((a, f) => a + f.size, 0),
          missing: inv.missing,
          engine: Boolean(inv.engine.js && inv.engine.wasm),
          engineBytes: inv.engine.wasm?.size ?? 0,
          engineVersion: inv.engine.wasm ? Math.floor(inv.engine.wasm.mtime).toString(36) : null,
          suspend: inv.suspend,
          engines: inv.engines.map((e) => ({ base: e.base, suspend: e.suspend, version: e.version, bytes: e.wasm.size })),
          asyncifyReads: ASYNCIFY_READS.includes(asyncifyReads) ? asyncifyReads : 'webkit',   // CM_ASYNCIFY_READS
          shell: SHELL,
          coffee: coffeeUrl(site.coffee),
          youtube: youtubeUrl(site.youtube),                                // the video guides (CM_YOUTUBE_URL)
          maker: site.seller ? String(site.seller).slice(0, 80) : null,
          ...(yearInvite ? {} : { yearInvite: false }),                    // the checks' stand-in site: no year story invite
          library: Boolean(library),                                       // Get a database (library.mjs)      // the footer's "Made with ♥ by" (CM_SELLER)
          stats: stats ? { mode: statsMode } : null,
          move: moveInfo,                                                  // the move to a new address (move.js)
          hop: canonical ? hopUrl : null,                                  // the site's other address, for a fresh process (/hop above)
          release: releaseOf(inv),
          play: playVersionOf(inv),                                        // the version of online play (online.js)
          game: inv.game,                                                  // the release of the engines (preview.mjs)
          channel,                                                         // 'preview' on the Club Legends preview
          online: onlineUrl,                                               // online play's lobby and relay (CM_ONLINE_URL, online.js)
        });
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(body);
        return;
      }
      const asked = /^(\/engine\/(?:asyncify\/)?)cm0102_recomp\.(js|wasm)$/.exec(path);
      const build = asked && inv.engines.find((e) => e.base === asked[1]);
      if (build) {
        sendFile(req, res, build[asked[2]].disk, TYPES[`.${asked[2]}`], v !== null && v === build.version, build.version);
        return;
      }
      if (path.startsWith('/game/')) {
        const f = inv.files.find((x) => x.path === path.slice(6));    // only listed files: no path leaves the list
        if (f) { sendFile(req, res, f.disk, 'application/octet-stream', v !== null && v === f.v, f.v); return; }
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain' });
      res.end(err.message);
    }
  }
}

// The files of the manifest whose SHA-256 differs from it (a folder that is not the clean files).
// An account's deletion forgets it everywhere else (statistics, shares, the draw): each step on its own, so one that
// fails leaves the others done. The first round is awaited (the deletion's answer comes after it); a failed step is
// tried again after each of waits, in the background. With s3, the steps still to do are kept in forget/<sub>.json
// (removed when none is left), so a restart takes them up again (forgetLeftovers). Each deletion has a generation of its
// own (gen, in the record): a retry runs only while its generation is the one pending, so once a sign-in has finished
// the cleanup (finishPending) and made the account again, no older retry touches the new account's data. The account's
// own record is the guard as well (exists: is accounts/<sub>.json there?): a round of another machine that ends after
// the sign-in would otherwise put its record back under its own generation and revive its retries (review C1, 5
// December 2026). With the account there, no round starts and no record is kept. Returns
// { failed: the first round's failures, retried: a promise of the steps still failed at the end }.
const FORGET = 'forget/';
const pending = new Map();                                 // sub -> { gen, busy }: this machine's cleanups left
const recordOf = async (s3, sub) => {
  const b = await s3.getBuffer(`${FORGET}${sub}.json`);
  return b ? JSON.parse(b.toString()) : null;
};
export async function forgetAccount(sub, steps, { s3 = null, log = (t) => console.log(t), waits = [5e3, 60e3, 10 * 60e3], gen = randomUUID(), exists = null } = {}) {
  // The account made again (a sign-in finished the cleanup): this deletion's record goes, and nothing more runs.
  const madeAgain = async () => {
    if (!exists) return false;
    try { if (!(await exists(sub))) return false; } catch { return false; }  // the store not answering: as before
    if (s3 && (await recordOf(s3, sub).catch(() => null))?.gen === gen) await s3.delete(`${FORGET}${sub}.json`).catch(() => {});
    return true;
  };
  const ours = async () => {
    if (pending.get(sub)?.gen !== gen) return false;
    if (await madeAgain()) return false;
    if (!s3) return true;
    try { return (await recordOf(s3, sub))?.gen === gen; } catch { return true; }   // the store not answering: try anyway
  };
  const keep = async (left) => {
    if (!s3) return;
    try {
      if (await madeAgain()) return;
      if (left.length) await s3.put(`${FORGET}${sub}.json`, JSON.stringify({ steps: left, gen, at: new Date().toISOString() }), { type: 'application/json' });
      else if ((await recordOf(s3, sub).catch(() => null))?.gen === gen) await s3.delete(`${FORGET}${sub}.json`);
    } catch (err) { log(`account deleted: the record of what is left for ${sub} not kept: ${err.message}`); }
  };
  const round = (names) => {
    const run = (async () => {
      const got = await Promise.allSettled(names.map((n) => Promise.resolve().then(() => steps[n](sub))));
      const failed = names.filter((n, i) => got[i].status === 'rejected');
      failed.forEach((n) => log(`account deleted: the ${n} of ${sub} not forgotten yet: ${got[names.indexOf(n)].reason?.message}`));
      return failed;
    })();
    const p = pending.get(sub);
    if (p?.gen === gen) p.busy = run.catch(() => {});
    return run;
  };
  pending.set(sub, { gen, busy: null });
  const failed = await round(Object.keys(steps));
  if (failed.length) await keep(failed);
  else if (pending.get(sub)?.gen === gen) pending.delete(sub);
  const retried = (async () => {
    let left = failed;
    for (const ms of waits) {
      if (!left.length) break;
      await new Promise((ok) => setTimeout(ok, ms));
      if (!(await ours())) { log(`account deleted: the cleanup of ${sub} was finished elsewhere (a sign-in, or another machine)`); return []; }
      const now = await round(left);
      if (now.length !== left.length) await keep(now);
      left = now;
    }
    if (pending.get(sub)?.gen === gen) pending.delete(sub);
    if (left.length) log(`account deleted: the ${left.join(', ')} of ${sub} not forgotten after ${waits.length + 1} tries${s3 ? ': kept for the next start' : ''}`);
    else if (failed.length) log(`account deleted: the ${failed.join(', ')} of ${sub} forgotten on a later try`);
    return left;
  })();
  return { failed, retried };
}

// Before an account is made again (cloud.mjs beforeAccountCreated): the cleanup of its earlier deletion, if any is left,
// is finished now, and every older retry stops. Throws when a step still fails (the sign-in fails, to be tried again).
export async function finishPending(sub, steps, { s3 = null, log = (t) => console.log(t) } = {}) {
  const mine = pending.get(sub);
  pending.delete(sub);                                    // no older retry of this machine starts a round now
  await mine?.busy;                                       // and one running ends first
  const record = s3 ? await recordOf(s3, sub) : null;
  if (!record && !mine) return;
  const names = (record?.steps ?? Object.keys(steps)).filter((n) => steps[n]);
  const got = await Promise.allSettled(names.map((n) => Promise.resolve().then(() => steps[n](sub))));
  const failed = names.filter((n, i) => got[i].status === 'rejected');
  if (failed.length) {
    if (s3) await s3.put(`${FORGET}${sub}.json`, JSON.stringify({ steps: failed, gen: randomUUID(), at: new Date().toISOString() }), { type: 'application/json' });
    throw new Error(`the ${failed.join(', ')} of the deleted account ${sub} not forgotten yet`);
  }
  if (s3) await s3.delete(`${FORGET}${sub}.json`);
  log(`account deleted: the cleanup of ${sub} finished before its new sign-in`);
}

// At the start: each deletion whose cleanup was left (forget/<sub>.json) runs again, its steps left only, under the
// record's generation. Returns the forgetAccount results.
// The steps of an account's deletion beyond the account itself: each module's forget(sub), and the account's 30-day backups of
// earlier deletions (cloud.mjs eraseBackups; review C123), and the markers of saves removed on purpose (eraseDeleted), so a
// cleanup left by a restart erases them too.
export const deletionSteps = ({ stats = null, shares = null, draw = null, christmas = null, cloud = null } = {}) => Object.fromEntries(
  [['statistics', stats], ['shares', shares], ['draw', draw], ['christmas', christmas], ['backups', cloud?.eraseBackups ? { forget: (sub) => cloud.eraseBackups(sub) } : null],
    ['deletions', cloud?.eraseDeleted ? { forget: (sub) => cloud.eraseDeleted(sub) } : null]]
    .filter(([, m]) => m).map(([n, m]) => [n, (s) => m.forget(s)]));

export async function forgetLeftovers(s3, steps, opts = {}) {
  const out = [];
  for (const { key } of await s3.list(FORGET)) {
    const sub = key.slice(FORGET.length).replace(/\.json$/, '');
    let record = null;
    try { record = JSON.parse((await s3.getBuffer(key))?.toString() ?? 'null'); } catch { /* unreadable: every step */ }
    if (!record) record = { steps: Object.keys(steps), gen: randomUUID() };
    // The account made again since (a sign-in finished the cleanup, review C1): the record is stale, nothing runs.
    if (opts.exists && await opts.exists(sub).catch(() => false)) { await s3.delete(key); continue; }
    const todo = Object.fromEntries((record.steps ?? []).filter((n) => steps[n]).map((n) => [n, steps[n]]));
    const r = await forgetAccount(sub, todo, { ...opts, s3, gen: record.gen ?? randomUUID() });
    if (!r.failed.length && (await recordOf(s3, sub).catch(() => null))?.gen === record.gen) await s3.delete(key);
    out.push(r);
  }
  return out;
}

// The draw's news emails: the token of a stop link and the account it names (draw.mjs newsToken, newsSub).
export function newsLinks(secret) {
  if (!secret) return {};
  const seal = sealer(secret);
  return { newsToken: (sub) => seal.seal('news', { sub }, 400 * 86400), newsSub: (t) => seal.open('news', t)?.sub ?? null };
}

export async function verify(inv, manifestPath = join(ROOT, 'tools/clean_files/manifest.tsv')) {
  const { createHash } = await import('node:crypto');
  const want = new Map(manifest(manifestPath).map((m) => [m.path, m.sha256]));
  const bad = [];
  for (const f of inv.files) {
    if (!want.has(f.path)) continue;                    // the season tables come from the build
    const h = createHash('sha256');
    for await (const chunk of createReadStream(f.disk)) h.update(chunk);
    if (h.digest('hex') !== want.get(f.path)) bad.push(f.path);
  }
  return bad;
}

// The folders under dir, up to depth levels down, that hold a cm0102.exe (any case): where a copy of the game folder
// landed when it went one folder deeper than meant.
export function findGameDirs(dir, depth = 3) {
  const found = [];
  const walk = (d, left) => {
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.isFile() && e.name.toLowerCase() === 'cm0102.exe')) found.push(d);
    if (left > 0) for (const e of entries) if (e.isDirectory() && !e.name.startsWith('.')) walk(join(d, e.name), left - 1);
  };
  walk(dir, depth);
  return found.sort((x, y) => x.split(/[\\/]/).length - y.split(/[\\/]/).length || x.localeCompare(y));   // the shallowest first
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const gameDir = process.env.CM_GAME_DIR ? resolve(process.env.CM_GAME_DIR) : null;
  if (!gameDir || !existsSync(join(gameDir, 'cm0102.exe'))) {
    if (!gameDir) console.error('Set CM_GAME_DIR to the folder of the clean files (with cm0102.exe and Data). See web/README.md.');
    else if (!existsSync(gameDir)) console.error(`CM_GAME_DIR: ${gameDir} does not exist. See web/README.md, step 1.`);
    else {
      const found = findGameDirs(gameDir).filter((d) => d !== gameDir);
      console.error(found.length ? `CM_GAME_DIR: ${gameDir} has no cm0102.exe, but ${found[0]} has. Use CM_GAME_DIR=${found[0]}`
        : `CM_GAME_DIR: ${gameDir} has no cm0102.exe, and no folder under it has one. Copy the game folder there (web/README.md, step 1).`);
    }
    process.exit(2);
  }
  const buildDir = resolve(process.env.CM_WEB_BUILD ?? join(ROOT, 'build-web'));
  const asyncifyDir = resolve(process.env.CM_WEB_BUILD_ASYNCIFY ?? join(ROOT, 'build-web-asyncify'));
  const inv = inventory({ gameDir, buildDir, asyncifyDir });
  const mb = (n) => `${(n / 1048576).toFixed(0)} MB`;
  console.log(`game files: ${inv.files.length} (${mb(inv.files.reduce((a, f) => a + f.size, 0))}) from ${gameDir}`);
  if (!process.env.CM_WEB_SKIP_VERIFY) {
    const bad = await verify(inv);
    if (bad.length) {
      console.error(`${bad.length} files differ from the clean files (tools/clean_files/manifest.tsv), first: ${bad.slice(0, 5).join(', ')}`);
      process.exit(3);
    }
    console.log('game files: every SHA-256 matches the clean files');
  }
  if (inv.missing.length) console.log(`missing or of another size: ${inv.missing.length}, first: ${inv.missing.slice(0, 5).map((m) => m.path).join(', ')}`);
  console.log(inv.engine.js && inv.engine.wasm ? `engine: ${buildDir}/cm0102_recomp.wasm (${mb(inv.engine.wasm.size)}, ${inv.suspend ?? 'unknown'} build)`
    : `engine: not built in ${buildDir} (web/README.md, step 3)`);
  const second = inv.engines.find((e) => e.dir === asyncifyDir);
  console.log(second ? `second engine, for browsers without JSPI: ${asyncifyDir}/cm0102_recomp.wasm (${mb(second.wasm.size)}, ${second.suspend ?? 'unknown'} build)`
    : 'second engine: none, so Safari and iPad browsers cannot play (web/README.md, "Other browsers")');
  if (second) console.log(`the Asyncify engine's large game files: ${{ webkit: 'from the browser\'s cache on an iPhone, iPad or Safari, in memory elsewhere', all: 'from the browser\'s cache', memory: 'in memory' }[process.env.CM_ASYNCIFY_READS ?? 'webkit'] ?? 'from the browser\'s cache on an iPhone, iPad or Safari (CM_ASYNCIFY_READS is not webkit, all or memory)'} (CM_ASYNCIFY_READS)`);
  // Statistics: in the bucket when there is one (BUCKET_NAME and the keys), else in memory only. CM_STATS=off: none.
  // A notice to the developer for each report a player sends (notify.mjs): CM_REPORT_WEBHOOK. Its link to the admin page
  // is CM_SITE_URL, else CM_PUBLIC_URL, else the app's address on Fly.
  const notify = createNotifier({ url: process.env.CM_REPORT_WEBHOOK ?? '' });
  const siteUrl = process.env.CM_SITE_URL ?? process.env.CM_PUBLIC_URL ?? (process.env.FLY_APP_NAME ? `https://${process.env.FLY_APP_NAME}.fly.dev` : '');
  const stats = process.env.CM_STATS === 'off' ? null : createStats({ store: statsStore(s3FromEnv(process.env)), notify, site: siteUrl,
    tag: process.env.CM_CHANNEL === 'preview' ? { channel: 'preview', game: inv.game } : null });
  stats?.start();
  const admins = (process.env.CM_ADMIN_EMAILS ?? '').split(',');
  const adminEmails = new Set(admins.map((e) => e.trim().toLowerCase()).filter(Boolean));
  // Early access (early.mjs): the features' days in the bucket.
  const store = s3FromEnv(process.env);
  const early = store ? createEarly({ s3: store, log: (t) => console.log(t) }) : null;
  // The Club Legends preview (preview.mjs): CM_CHANNEL=preview on its app. It runs no scheduled work of the site (the
  // draw, the end of Cloud Saves, the move), so nothing is sent twice; the main site offers it while it runs.
  const channel = process.env.CM_CHANNEL === 'preview' ? 'preview' : null;
  const preview = createPreview({ s3: store, channel, url: process.env.CM_PUBLIC_URL ?? null, game: inv.game, log: (t) => console.log(t),
    audienceFor: process.env.CM_PREVIEW_FOR ?? null });           // cloud-deploy.sh --preview --legends / --admins
  console.log(channel ? `the preview: ${inv.game ?? 'no release known'}, for Club Legends and admins, or admins only (a beta: preview.mjs audience; CM_CHANNEL=preview)`
    : `release ${inv.game ?? 'not known'}; the preview, when one runs, is offered to Club Legends`);
  // cloud-deploy.sh --stop-preview sets CM_PREVIEW_STOPPED=1: the preview is withdrawn without a promote (review C29).
  const stopped = Boolean(channel) && process.env.CM_PREVIEW_STOPPED === '1';
  if (stopped) preview.withdraw().catch((err) => console.log(`preview: not withdrawn: ${err.message}`));
  else if (channel) preview.announce().catch((err) => console.log(`preview: not announced: ${err.message}`));
  if (stopped) console.log('the preview: withdrawn (CM_PREVIEW_STOPPED): every visitor goes to the main site');
  if (!channel) preview.mainRuns().catch((err) => console.log(`preview: the main site's release not written: ${err.message}`));
  if (!channel) preview.withdrawn().then((gone) => { if (inv.game && gone.includes(inv.game)) console.log(`release ${inv.game} was withdrawn as a preview: its saves count as this site's; give the next build a new number`); }).catch(() => {});
  let welcome = async () => {}, hello = async () => {};    // set below, once the mailer is there
  // The steps of an account's deletion beyond the account itself (forgetAccount); each module is set further down.
  // Whether an account is there (cloud.mjs keeps it as accounts/<id>.json): a deletion's cleanup stops once it is.
  const accountThere = async (sub) => Boolean(await store.getBuffer(`accounts/${sub}.json`));
  let christmas = null;                                    // christmas.mjs, made below
  const forgetSteps = () => deletionSteps({ stats, shares, draw, christmas, cloud });
  // The move to a new address (move.js): CM_MOVE_DATE (YYYY-MM-DD) starts it; the new address is CM_MOVE_TO, else
  // CM_PUBLIC_URL; the old ones CM_MOVE_OLD (comma separated), else the app's fly.dev address.
  const move = moveFromEnv(process.env, channel);
  console.log(move ? `the move: from ${move.from.join(', ')} to ${move.to}, from ${move.start}; the old address runs the game until ${moveDates(move).stops}, sends visitors on ${moveDates(move).ends ?? 'never'} (move.js)` : 'the move: none (CM_MOVE_DATE)');
  const { cloud, missing } = cloudFromEnv(process.env, undefined, { onAccountDeleted: async (sub) => { await forgetAccount(sub, forgetSteps(), { s3: store, exists: accountThere }); }, beforeAccountCreated: (sub) => finishPending(sub, forgetSteps(), { s3: store }), onMemberStarts: (m) => welcome(m), onAccountCreated: (a) => hello(a),
    isAdmin: (email) => Boolean(stats) && adminEmails.has(email), early, game: inv.game, preview, move,
    // Christmas 2026 (christmas.js): every signed-in account a Club Legend in the week (CM_CHRISTMAS=off: none); an
    // admin's "Pretend the date is …" only on the preview.
    // CM_CHRISTMAS_PREVIEW=off on the preview's app: the week's level is not given there (the preview stays for whom it
    // is for), while an admin's pretend day still shows it.
    christmas: process.env.CM_CHRISTMAS === 'off' ? null : CHRISTMAS.level, pretendOn: channel === 'preview',
    christmasLive: !(channel === 'preview' && process.env.CM_CHRISTMAS_PREVIEW === 'off') });
  const someSet = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'CM_SESSION_SECRET', 'BUCKET_NAME'].some((k) => process.env[k]);
  const coffee = coffeeFromEnv(process.env);
  console.log(cloud ? `accounts and cloud saves: on${process.env.CM_CLOUD_FOR === 'everyone' ? ', for every account'
    : coffee ? `, sold as a Buy Me a Coffee membership (${coffee.levels.names ? `levels ${coffee.levels.names.join(' < ')}: Supporter < Squad Player < Club Legend, CM_LEVELS` : `levels that give Cloud Saves: ${coffee.levels.legacyCloud.join(', ') || 'every level'} (BMC_CLOUD_LEVELS: CM_LEVELS replaces it, web/deploy/README.md)`})`
    : ', no payments (BMC_WEBHOOK_SECRET and CM_COFFEE_URL, web/deploy/README.md)'}`
    : `accounts and cloud saves: off${someSet ? `, missing ${missing.join(', ')}` : ''} (web/README.md, "Cloud saves")`);
  const port = Number(process.env.PORT ?? 8080), host = process.env.HOST ?? '127.0.0.1';
  const site = { seller: process.env.CM_SELLER, contact: process.env.CM_CONTACT, price: process.env.CM_PRICE, coffee: process.env.CM_COFFEE_URL, youtube: process.env.CM_YOUTUBE_URL };
  if (coffee && (!site.seller || !site.contact))
    console.log('payments: set CM_SELLER and CM_CONTACT, which the terms, refunds and privacy pages name');
  console.log(stats ? `statistics: on (${process.env.CM_STATS === 'optout' ? 'opt-out' : 'opt-in: the page asks first'}), ${s3FromEnv(process.env) ? 'kept in the bucket' : 'in memory only'}; admin page /admin for ${admins.filter((e) => e.trim()).length} email(s)${process.env.CM_ADMIN_TOKEN ? ' and the token' : ''}`
    : 'statistics: off (CM_STATS=off)');
  if (stats) console.log(notify.on ? 'report notices: on (CM_REPORT_WEBHOOK)' : 'report notices: off (CM_REPORT_WEBHOOK, web/deploy/README.md)');
  // The database library: in the same bucket; its links name the address the pages reach (cloud.mjs presign).
  const library = store ? createLibrary({ s3: store, presign: (m, k, o) => (cloud?.presign ?? store.presign)(m, k, o),
    isDirect: () => Boolean(cloud?.isDirect?.()), log: (t) => console.log(t),
    // The asker's level: a database still early is for Club Legends (early.mjs, levels.mjs).
    levelOf: async (req) => { const u = cloud?.userOf(req); return u ? (await cloud.planOf(u)).level : 'free'; } }) : null;
  // The background pictures: in the same bucket, as the library. The admin is an account of CM_ADMIN_EMAILS or the token.
  const adminToken = process.env.CM_ADMIN_TOKEN && process.env.CM_ADMIN_TOKEN.length >= 16 ? process.env.CM_ADMIN_TOKEN : null;
  const backgrounds = store ? createBackgrounds({ s3: store, presign: (m, k, o) => (cloud?.presign ?? store.presign)(m, k, o),
    isDirect: () => Boolean(cloud?.isDirect?.()), log: (t) => console.log(t), userOf: (req) => cloud?.liveUserOf(req) ?? null,
    levelOf: async (user) => (await cloud.planOf(user)).level,
    isAdmin: (req) => (adminToken && /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] === adminToken)
      || adminEmails.has(String(cloud?.userOf(req)?.email ?? '').toLowerCase()) }) : null;
  // The Season review's share links (shares.mjs): in the same bucket; the links name CM_PUBLIC_URL, else the request's host.
  const shares = store && cloud ? createShares({ s3: store, userOf: (req) => cloud.liveUserOf(req), hasAccount: (sub) => cloud.hasAccount(sub), levelOf: async (user) => (await cloud.planOf(user)).level,
    early, site: () => (process.env.CM_PUBLIC_URL ?? '').replace(/\/+$/, ''), log: (t) => console.log(t) }) : null;
  // Online play's host pass (onlinepass.mjs): with accounts and CM_ONLINE_SECRET, the secret the relay app holds too.
  const onlinePass = cloud && process.env.CM_ONLINE_SECRET ? createOnlinePass({ secret: process.env.CM_ONLINE_SECRET,
    userOf: (req) => cloud.liveUserOf(req), levelOf: async (user) => (await cloud.planOf(user)).level, early }) : null;
  console.log(onlinePass ? 'online play host pass: on (/api/online/host-pass)' : 'online play host pass: off (it needs accounts and CM_ONLINE_SECRET)');
  console.log(shares ? 'share links: on (Season review, Share; /s/<id>)' : 'share links: off (they need the bucket and accounts)');
  console.log(backgrounds ? 'background pictures: on (admin page, Backgrounds; players: Settings, Backgrounds)' : 'background pictures: off (they need the bucket)');
  console.log(library ? 'database library: on (admin page, Library; players: Saved games, Data sets, Get a database)' : 'database library: off (it needs the bucket)');
  // The monthly draw (draw.mjs): with the store and accounts. Its emails by Resend (RESEND_API_KEY, CM_MAIL_FROM); the
  // first month drawn: CM_DRAW_FIRST (YYYY-MM, default 2026-11); CM_DRAW=off: none.
  const mailer = createMailer({ apiKey: process.env.RESEND_API_KEY || null, from: process.env.CM_MAIL_FROM || 'CM 01/02 Web <draw@cm0102.app>', log: (t) => console.log(t) });
  const draw = !channel && store && cloud && process.env.CM_DRAW !== 'off' ? createDraw({ s3: store, cloud, mail: mailer, log: (t) => console.log(t),
    first: /^\d{4}-\d{2}$/.test(process.env.CM_DRAW_FIRST ?? '') ? process.env.CM_DRAW_FIRST : '2026-11',
    site: (process.env.CM_PUBLIC_URL ?? siteUrl ?? '').replace(/\/+$/, ''), joinUrl: coffee?.url ?? '',
    // A news email's stop link: the account sealed with the session secret, good for 400 days.
    ...newsLinks(process.env.CM_SESSION_SECRET) }) : null;
  draw?.start();
  // A deletion's cleanup left by the last run (forgetAccount): taken up again now.
  if (store && cloud) forgetLeftovers(store, forgetSteps(), { exists: accountThere }).catch((err) => console.log(`account deleted: the leftovers not read: ${err.message}`));
  // The welcome email to a new member (cloud.mjs onMemberStarts): in the language of the account with that email, if it
  // joined the draw (the page's language then), else English. Replies go to CM_CONTACT.
  const contact = /@/.test(process.env.CM_CONTACT ?? '') ? process.env.CM_CONTACT.trim() : '';
  // The welcome on a first sign-in (cloud.mjs onAccountCreated), in the browser's language.
  hello = async ({ email, name, lang }) => {
    await mailTables;
    if (email) await mailer.send({ to: email, ...(contact ? { replyTo: contact } : {}),
      ...signupMail(tOf(lang), { name, email, site: (process.env.CM_PUBLIC_URL ?? siteUrl ?? '').replace(/\/+$/, ''), joinUrl: coffee?.url || process.env.CM_PUBLIC_URL || '', contact }) });
  };
  welcome = async ({ email, level, upgrade }) => {
    await mailTables;
    const sub = (await cloud?.accounts().catch(() => []) ?? []).find((a) => String(a.email).toLowerCase() === email)?.sub;
    const entry = sub && store ? await store.getBuffer(`draw/entries/${sub}.json`).then((b) => (b ? JSON.parse(b.toString()) : null)).catch(() => null) : null;
    const lang = entry?.lang ?? 'en';
    await mailer.send({ to: email, ...(contact ? { replyTo: contact } : {}),
      ...welcomeMail(tOf(lang), { email, level, site: (process.env.CM_PUBLIC_URL ?? siteUrl ?? '').replace(/\/+$/, ''), contact }) });
  };
  // When Cloud Saves end (cloudend.mjs, the terms): a goodbye email, two weeks, then the cloud saves go.
  // CM_CLOUD_GRACE_FROM (YYYY-MM-DD, default 2026-12-29) starts it; replies go to CM_CONTACT. CM_CLOUD_GRACE=off: none.
  // After the Christmas week (christmas.mjs): the cloud saves it brought follow the draw prize's rule, a warm reminder
  // then two weeks; never cloudend's goodbye. The main site only, like the draw.
  christmas = !channel && store && cloud && process.env.CM_CHRISTMAS !== 'off' ? createChristmas({ s3: store, cloud, mail: mailer, log: (t) => console.log(t),
    site: (process.env.CM_PUBLIC_URL ?? siteUrl ?? '').replace(/\/+$/, ''), joinUrl: coffee?.url ?? '' }) : null;
  christmas?.start();
  // A shared year card's link (yearlink.mjs): short links kept in the store 90 days; their sweep on the main site only
  // (the preview shares the bucket).
  const yearLink = createYearLink({ site: () => (process.env.CM_PUBLIC_URL ?? '').replace(/\/+$/, ''), secret: yearLinkSecret(process.env),
    s3: store, log: (t) => console.log(t) });
  if (!channel && store) yearLink.start();
  const cloudEnd = !channel && store && cloud && process.env.CM_CLOUD_GRACE !== 'off' ? createCloudEnd({ s3: store, cloud, mail: mailer, christmas, log: (t) => console.log(t),
    from: /^\d{4}-\d{2}-\d{2}$/.test(process.env.CM_CLOUD_GRACE_FROM ?? '') ? process.env.CM_CLOUD_GRACE_FROM : '2026-12-29',
    site: (process.env.CM_PUBLIC_URL ?? siteUrl ?? '').replace(/\/+$/, ''), joinUrl: coffee?.url ?? '',
    contact: /@/.test(process.env.CM_CONTACT ?? '') ? process.env.CM_CONTACT.trim() : '' }) : null;
  cloudEnd?.start();
  // The 30-day backups of deleted cloud files (cloud.mjs purgeBackups): each hour, on the main site only.
  if (!channel && store && cloud?.purgeBackups) {
    const purge = () => cloud.purgeBackups().catch((e) => console.log(`cloud: the backups' purge failed: ${e.message}`));
    setTimeout(purge, 120000).unref?.();
    setInterval(purge, 3600000).unref?.();
  }
  console.log(draw ? `the draw: on, drawn on the 1st of each month; emails ${mailer.on ? 'by Resend' : 'off (RESEND_API_KEY)'}` : 'the draw: off (it needs the store and accounts, or CM_DRAW=off)');
  const server = createApp({ asyncifyReads: process.env.CM_ASYNCIFY_READS ?? 'webkit', channel, stopped, previewAudience: () => preview.audience(), mainUrl: (process.env.CM_MAIN_URL ?? 'https://cm0102.app').replace(/\/+$/, ''), draw, gameDir, buildDir, asyncifyDir, cloud, site, stats, statsMode: process.env.CM_STATS === 'optout' ? 'optout' : 'optin', admins,
    adminToken: process.env.CM_ADMIN_TOKEN ?? null, supportToken: process.env.CM_SUPPORT_TOKEN ?? null, library, backgrounds, shares, onlinePass, onlineUrl: /^https?:\/\/[^\s]+$/.test(process.env.CM_ONLINE_URL ?? '') ? process.env.CM_ONLINE_URL.replace(/\/+$/, '') : null, early, move, publicUrl: process.env.CM_PUBLIC_URL ?? null, hopUrl: hopFromEnv(process.env),
    // A shared year card's short link (yearlink.mjs, made above): its figures kept 90 days in the store.
    yearLink, linkDownload: createLinkDownload({ log: (t) => console.log(t) }) });
  server.listen(port, host, () => console.log(`open http://${host}:${port} in Chrome`));
  // Fly stops a machine with SIGINT (fly.toml kill_signal) or SIGTERM: the statistics are written first.
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, async () => { await stats?.stop(); await draw?.stop(); process.exit(0); });
}
