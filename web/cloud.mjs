// Accounts and cloud saves (web/README.md, "Cloud saves"): sign in with Google, and the saves of an account in an S3
// store (Tigris on Fly.io). Without its settings the server runs as before: /api/me answers { auth: false } and the
// page shows no account.
//
// Who has cloud saves: CM_CLOUD_FOR=everyone gives them to every signed-in account; else the emails in CM_CLOUD_USERS
// (comma-separated) and the accounts whose record says plan "cloud" until planUntil (accounts/<id>.json in the store:
// set by hand), the emails with a running Buy Me a Coffee membership
// (members/..., billing.mjs) and the accounts an admin gave them to have them: each account's level (planOf, levels.mjs)
// is Squad Player or higher. Everyone else keeps saves in the browser only.
//
// The store holds:
//   accounts/<google id>.json            { sub, email, name, created, seen, plan, planUntil }
//   grants/<google id>.json              { sub, email, by, at, level }: a level an admin gave (the admin page): squad or
//                                        legend; one kept before levels (no level) is squad
//   members/<sha256 of the email>.json   { email, on, until, cancelAt, id, status, level, levelId, eventAt, event, at }:
//                                        the Buy Me a Coffee membership of an email, written by its webhook
//   links/<google id>.json               { sub, member, by, at }: a membership (member: the hash of its members/ key) an
//                                        admin linked to this account (linkMember): another email at Buy Me a Coffee
//   saves/<google id>/<name, base64url>.gz the save, gzip-compressed by the page; metadata raw-size, saved (ms) and
//   sha256 (the fingerprint of the save's bytes, worked out by the page; none on saves sent before December 2026)
import { createHash, randomBytes } from 'node:crypto';
import { cleanOptions } from './gameoptions.js';
import { createReadStream } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { spool, unspool } from './spool.mjs';
import { GOOGLE, SignInError, googleFinish, googleStart, readCookies, sealer, setCookie } from './auth.mjs';
import { applyMembership, checkCoffeeSignature, memberKey, normalEmail, settleMembers } from './billing.mjs';
import { S3Error, s3FromEnv } from './s3.mjs';
import { movePhase } from './move.js';
import { atLeast, higher, levelsFromEnv, paidLevel, rank } from './levels.mjs';
import { SAVE_HEADER, checkSave } from './saves.js';
import { DATA_SET_FILES } from './dataset.js';
import { zipEntries } from './zip.js';
import { isNewer } from './preview.mjs';
import { MAX_TACTIC, pruneRemoved, validTactic } from './tacticsync.js';
import { cleanLedger, MAX_BYTES as MAX_LEDGER } from './yearledger.js';
import { inWindow, pretendDay, pretendTime } from './christmas.js';
import { deleteAfterOf, holds as holdsChristmas, lastDay, recordKey as christmasKey } from './christmas.mjs';

const SESSION = 'cm_session', OAUTH = 'cm_oauth', PRETEND = 'cm_pretend';
const SESSION_DAYS = 30;
const LAST_COFFEE = 'coffee/last.json';
const LEVEL_NAMES = { free: 'Free', supporter: 'Supporter', squad: 'Squad Player', legend: 'Club Legend' };     // the last notification of Buy Me a Coffee, for the admin page
// What one save may be, compressed and as it is. Long careers make large saves (a player's was 446 MB, 15 November
// 2026), where 64 MB and 256 MB once were the limits, set when the server held each upload in memory. The server now
// streams a save through its disk (spool.mjs), and a page with direct uploads sends it straight to the store. Fly
// secrets CM_CLOUD_MAX_PACKED_MB and CM_CLOUD_MAX_RAW_MB set others.
export const MAX_GZ = 400 << 20;
export const MAX_RAW = 1024 << 20;
export const MAX_TACTICS = 200;            // tactics of an account in the cloud (a tactic file: 1,476 bytes)
export const MAX_SET_ZIP = 48 << 20;       // a data set as a zip (the 3.9.68 data: about 61 MB, some 20 MB zipped)

const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url');
const unb64u = (s) => Buffer.from(s, 'base64url').toString('utf8');

// A data set's name as the store takes it: a folder name of Databases (datasets.js cleanName).
export function validSetName(name) {
  return typeof name === 'string' && name.length >= 1 && name.length <= 60 && !/[\u0000-\u001f\u007f\\/:*?"<>|]/.test(name)
    && name.trim() === name && !name.startsWith('.');
}

// What a zip of a data set holds: null and its size, or why it is not one (the 20 files in one folder).
export function inspectSetZip(zip) {
  let entries;
  try { entries = zipEntries(zip); } catch (e) { return { why: e.message }; }
  const by = new Map();
  for (const e of entries) {
    const i = e.name.lastIndexOf('/'), base = e.name.slice(i + 1).toLowerCase();
    if (DATA_SET_FILES.includes(base)) by.set(base, e);
  }
  if (by.size !== DATA_SET_FILES.length) return { why: `it does not hold the ${DATA_SET_FILES.length} database files` };
  return { why: null, rawSize: [...by.values()].reduce((a, e) => a + e.size, 0) };
}

// A save's name as the store takes it: a .sav file name of the save folder, without a folder part.
// A save's fingerprint as the page sends it (64 hex digits, lower case), or null: anything else is left out.
export const shaOf = (v) => (typeof v === 'string' && /^[0-9a-f]{64}$/.test(v) ? v : null);

export function validSaveName(name) {
  return typeof name === 'string' && name.length >= 5 && name.length <= 120 && /\.sav$/i.test(name)
    && !/[\u0000-\u001f\\/:*?"<>|]/.test(name) && name.trim() === name && name.toLowerCase() !== 'temp_save_file.sav';
}

function send(res, status, body, headers = {}) {
  const text = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(text);
}

// The id of an account for the page (/api/me user.id): a hash of its sub, never its email (yearbook.js keys an account's
// own records in the browser by it).
export const accountId = (sub) => createHash('sha256').update(`cm0102-account:${sub}`).digest('hex').slice(0, 16);

// The body in one Buffer. With a Content-Length (the page's fetch sends one) the Buffer is made at that size and filled,
// so an upload is held once, not twice (its parts and their copy).
function readBody(req, limit) {
  return new Promise((resolveBody, reject) => {
    const length = Number(req.headers['content-length']);
    const whole = Number.isInteger(length) && length >= 0 && length <= limit ? Buffer.allocUnsafe(length) : null;
    const chunks = [];
    let n = 0, over = false;
    req.on('data', (c) => {
      if (over) return;
      if (n + c.length > (whole ? whole.length : limit)) { over = true; chunks.length = 0; return; }
      if (whole) c.copy(whole, n); else chunks.push(c);
      n += c.length;
    });
    req.on('end', () => (over ? reject(Object.assign(new Error('too large'), { status: 413 }))
      : resolveBody(whole ? whole.subarray(0, n) : Buffer.concat(chunks))));
    req.on('error', reject);
  });
}

// What the gzip file holds (a save on disk, spool.mjs): its length and whether it is a saved game of CM 01/02 (the
// header of saves.js), read through without keeping it.
function inspectSave(path, maxRaw) {
  return new Promise((resolveInspect) => {
    const g = createGunzip(), src = createReadStream(path);
    const head = [];
    let total = 0, headLen = 0, settled = false;
    const done = (v) => { if (!settled) { settled = true; src.destroy(); resolveInspect(v); } };
    g.on('data', (c) => {
      total += c.length;
      if (headLen < SAVE_HEADER) { head.push(c); headLen += c.length; }
      if (total > maxRaw) { done({ why: `it is larger than ${maxRaw >> 20} MB` }); g.destroy(); }
    });
    g.on('end', () => {
      const h = Buffer.concat(head);
      done({ why: checkSave(new Uint8Array(h.buffer, h.byteOffset, h.length), total), total });
    });
    g.on('error', () => done({ why: 'the upload is not gzip data' }));
    src.on('error', () => done({ why: 'the upload was not kept' }));
    src.pipe(g);
  });
}

const popupPage = (ok, why) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${ok ? 'Signed in' : 'Not signed in'}</title><body style="font:16px system-ui;background:#0b0d10;color:#e8eaed;padding:24px">
<p>${ok ? 'Signed in. This window closes by itself.' : `Not signed in: ${String(why).replace(/[&<>"']/g, '')}`}</p>
<script>try { new BroadcastChannel('cm-account').postMessage(${JSON.stringify({ ok, why: ok ? null : String(why) })}); } catch {}
${ok ? 'setTimeout(() => window.close(), 300);' : ''}</script>`;

// coffee: { secret, url, levels } to sell Cloud Saves as a Buy Me a Coffee membership, or null: the webhook's signing
// secret, the membership page, and the names or ids of the levels that give Cloud Saves (none named: every level).
// price: how the page names the price ("$5 a month").
// The release of the engine a page loaded, which it names on each sync call (x-cm-game, account.js): a page of another
// release than this server's (a tab left open across a promote of the preview, web/deploy/README.md "Preview") gets
// 409 reload and no work is done, so it never brings a save of the new engine into the old one's folder nor sends its
// saves as the new release's. A page with no header loaded before the header was sent, when the live release was this.
export const PAGES_BEFORE_RELEASE_HEADER = '0.8.1';
const tabGameOf = (req) => {
  const h = req.headers['x-cm-game'];
  return typeof h === 'string' && /^\d+\.\d+\.\d+$/.test(h) ? h : PAGES_BEFORE_RELEASE_HEADER;
};

export function createCloud({ s3, clientId, clientSecret, sessionSecret, publicUrl = null, cloudFor = 'listed', cloudUsers = [],
  upgradeUrl = null, maxSaves = 30, maxSets = 5, maxPacked = MAX_GZ, maxRaw = MAX_RAW, google = GOOGLE, coffee = null, price = '$5 a month', log = (t) => console.log(t),
  onAccountDeleted = () => {}, onMemberStarts = () => {}, onAccountCreated = () => {}, beforeAccountCreated = async () => {}, uploadBudget = 160 << 20, isAdmin = () => false, early = null, direct: directWanted = true, origins = ['*'],
  storeTtl = 10 * 60e3, linkStores = [], recheck = [60e3, 5 * 60e3, 30 * 60e3], game = null, preview = null, move = null, clock = () => Date.now(),
  christmas = null, pretendOn = false, christmasLive = true }) {
  // christmas: the Christmas week's window (christmas.js CHRISTMAS.level), every signed-in account a Club Legend in it;
  // null: none (the tests' default). pretendOn: an admin's "Pretend the date is …" (Help, the preview only: server.mjs).
  // game: the release of this site's engine (preview.mjs gameIn), kept with each save (metadata game); a save of a newer
  // release (made on the preview) is never sent over and never brought into this site's user folder (account.js).
  // preview: preview.mjs, whose current() /api/me offers.
  // The upload's release: the tab's, which the release check below has made the same as this server's.
  const stampOf = (req) => (game ? { game: tabGameOf(req) } : {});
  // A save held on this site: of a newer release, or of a withdrawn preview (preview.mjs held). Its release, or null.
  const newerOf = async (h) => {
    const of = h?.metadata?.game;
    if (!of) return null;
    return (preview ? await preview.held(of).catch(() => isNewer(of, game)) : isNewer(of, game)) ? of : null;
  };
  const gone = async () => (preview ? await preview.withdrawn().catch(() => []) : []);
  const refuseNewer = (res, h) => { send(res, 409, { error: 'newer', game: h.metadata.game }); };
  const seal = sealer(sessionSecret);
  // A save may be maxPacked bytes, compressed (MAX_GZ unless a test sets less); the saves list tells the page, so a save
  // larger than that is not sent at all (account.js).
  const mbOf = (n) => Math.round(n / 1048576);
  const tooPacked = `a save may be ${mbOf(maxPacked)} MB at most, compressed`;
  // Direct: the page sends a save or a data set to the store, and gets one from it, with a link that this server signs
  // (s3.presign), so the files do not pass this machine. An upload goes to incoming/<account>/ first; the server then
  // checks it and copies it to its place (the store copies; the bytes do not come here). The store must let the page's
  // origin in (CORS): the server sets the bucket's rules at the start. When that fails, or with direct off, the page
  // goes through this server as before (putSave, getSave).
  // direct: true (set the rules, and go direct when that works), 'given' (the rules were set by hand in the store's
  // console: CM_DIRECT=on) or false (CM_DIRECT=off).
  let direct = false;
  // The store's address that the pages' links name (presign): s3's own, or another address of the same bucket that
  // passed the check (linkStores, { s3, name }: Tigris has two hosts, each with the bucket in the host or the path; on
  // the live site, 17 November 2026, fly.storage.tigris.dev answered the preflight without Access-Control-Allow-Origin).
  let links = s3, linkName = null;
  const candidates = () => [{ s3, name: null }, ...linkStores];
  // The way a page would go, tried by this server at its start: a signed upload link as the pages get them (content-type
  // and content-length signed), and first the browser's preflight for it from the site's own address. On the live site
  // the pages' uploads to the store failed, "the connection to the store failed", where the server had set the rules
  // (15 November 2026): a page cannot tell a refused preflight from a refused signature. The upload carries the headers
  // of a save's (putSave), and the file then comes back with a download link as a page gets it, which must carry
  // Access-Control-Allow-Origin too. null: all of it works; else why not.
  async function checkDirect(store = s3) {
    const key = `meta/direct-check-${randomBytes(6).toString('hex')}.txt`, body = Buffer.from('ok');
    const link = store.presign('PUT', key, { headers: { 'content-type': 'text/plain', 'content-length': body.length,
      'x-amz-meta-raw-size': body.length, 'x-amz-meta-saved': Date.now() } });
    const { 'content-length': _, ...headers } = link.headers;
    const origin = origins.find((o) => o !== '*') ?? null;
    const allowed = (r) => { const a = r.headers.get('access-control-allow-origin'); return a === '*' || a === origin; };
    try {
      if (origin) {
        const pre = await fetch(link.url, { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'PUT',
          'access-control-request-headers': Object.keys(headers).join(',') } });
        const allow = pre.headers.get('access-control-allow-origin');
        if (!pre.ok || !allowed(pre))
          return `the bucket's CORS rules do not let ${origin} send (the preflight: HTTP ${pre.status}, ${allow ? `allowed ${allow}` : 'no Access-Control-Allow-Origin'})`;
      }
      const put = await fetch(link.url, { method: 'PUT', body, headers: { ...(origin ? { origin } : {}),
        ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])) } });
      if (!put.ok) return `the store refused a signed upload link (HTTP ${put.status}: ${(await put.text()).replace(/\s+/g, ' ').slice(0, 200)})`;
      const get = await fetch(store.presign('GET', key).url, { headers: origin ? { origin } : {} });
      const back = Buffer.from(await get.arrayBuffer());
      if (!get.ok || !back.equals(body)) return `a signed download link did not bring the file back (HTTP ${get.status})`;
      if (origin && !allowed(get)) return `a download from the store has no Access-Control-Allow-Origin for ${origin}`;
      return null;
    } finally {
      await s3.delete(key).catch(() => {});
    }
  }
  const tryDirect = async (store = s3) => {
    try { return await checkDirect(store); } catch (err) { return `the check of a signed upload link failed (${err.message})`; }
  };
  // What the bucket holds, as its rules come back from the store (for the log of a check that failed).
  async function rulesHeld() {
    try {
      const r = await s3.getCors?.();
      if (r === undefined) return '';
      return r ? `; the bucket holds: origins ${r.origins.join(', ') || 'none'}; methods ${r.methods.join(', ') || 'none'}` : '; the bucket holds no CORS rules';
    } catch (err) { return `; its rules could not be read back (${err.message})`; }
  }
  const after = (ms) => (ms < 60e3 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60e3)} min`);
  // Each address of the store in turn (candidates): the first that passes the check names the pages' links. null when
  // one does, else each one's reason.
  async function findWay() {
    const whys = [];
    for (const c of candidates()) {
      const why = await tryDirect(c.s3);
      if (!why) { links = c.s3; linkName = c.name; direct = true; return null; }
      whys.push(c.name ? `at ${c.name}: ${why}` : why);
    }
    return whys;
  }
  // No address passed: once more after each pause of recheck (rules may take a while to reach every place of the
  // store), and direct goes on at the first that works.
  async function afterFailure(whys) {
    log(`cloud: ${whys[0]}${await rulesHeld()}: saves and data sets go through this server (web/deploy/README.md, "Straight to Tigris")`);
    for (const w of whys.slice(1)) log(`cloud: and ${w}`);
    if (!recheck.length) return;
    log(`cloud: checks again in ${recheck.map(after).join(', ')}`);
    laterChecks(recheck).catch((err) => log(`cloud: the checks of the store stopped: ${err.message}`));
  }
  async function laterChecks() {
    let waited = 0;
    for (const ms of recheck) {
      await new Promise((r) => { const t = setTimeout(r, ms - waited); t.unref?.(); });
      waited = ms;
      if (!await findWay()) {
        log(`cloud: the check works ${after(ms)} after the start${linkName ? ` at ${linkName}` : ''}: saves and data sets now go straight between the browser and the store`);
        sweepIncoming();
        return;
      }
    }
    log(`cloud: the last check failed too: saves and data sets go through this server until the next start`);
  }
  const directReady = (async () => {
    if (!directWanted || !s3.presign) return;
    if (directWanted !== 'given') {
      try { await s3.putCors(origins); } catch (err) {
        log(`cloud: the store's CORS rules were not set (${err.message}): saves and data sets go through this server. Set them in the`
          + ` store's console and CM_DIRECT=on (web/deploy/README.md, "Straight to Tigris")`);
        return;
      }
    }
    const whys = await findWay();
    if (whys) {
      await afterFailure(whys);
      return;
    }
    const from = origins.find((o) => o !== '*');
    log(`cloud: saves and data sets go straight between the browser and the store (${directWanted === 'given' ? 'CORS rules set in the store\'s console, CM_DIRECT=on' : `CORS for ${origins.join(', ')}`}; checked${
      from ? ` from ${from}` : ''}: a signed upload link and the browser's preflight work${linkName ? `; the links name ${linkName}, in place of the configured address, which did not pass` : ''})`);
  })();
  // The store's own id (meta/store.json, made at the first start on a bucket): the lists name it, so a page whose saves
  // went to another bucket (BUCKET_NAME or the key changed) sends them again instead of taking them as removed.
  let storeId = null, storeAt = 0;
  async function theStore() {
    if (storeId && Date.now() - storeAt < storeTtl) return storeId;
    storeAt = Date.now();
    const buf = await s3.getBuffer('meta/store.json');
    if (buf) storeId = JSON.parse(buf.toString()).id;
    else {
      storeId = randomBytes(9).toString('hex');
      await s3.put('meta/store.json', Buffer.from(JSON.stringify({ id: storeId, created: new Date().toISOString() })), { type: 'application/json' });
      log(`cloud: a new store (meta/store.json ${storeId}): pages send their saves and data sets to it again`);
    }
    return storeId;
  }
  const incomingKey = (sub, ext) => `incoming/${sub}/${Date.now()}-${randomBytes(6).toString('hex')}.${ext}`;
  const incomingOf = (sub, key, ext) => typeof key === 'string' && new RegExp(`^incoming/${sub}/\\d+-[0-9a-f]{12}\\.${ext}$`).test(key);
  // Uploads that were never finished: gone after a day (each 6 hours, and at the start).
  async function sweepIncoming() {
    try {
      for (const o of await s3.list('incoming/')) if (Date.parse(o.modified) < Date.now() - 86400e3) await s3.delete(o.key);
    } catch (err) { log(`cloud: incoming uploads not swept: ${err.message}`); }
  }
  if (directWanted && s3.presign) {
    directReady.then(() => { if (direct) sweepIncoming(); });
    setInterval(() => { if (direct) sweepIncoming(); }, 6 * 3600e3).unref?.();
  }
  // The uploads in memory at once (readBody holds each whole, for its check and its signature): a data set, at most
  // MAX_SET_ZIP (a save goes through the disk instead: putSave). Past uploadBudget an upload is turned away with 503 and goes at the next sync, so a
  // few players saving at once cannot run the server's small machine out of memory (web/deploy/README.md).
  let held = 0;
  const hold = (req, res, max) => {
    const n = Math.min(Number(req.headers['content-length']) || max, max);
    if (held + n > uploadBudget && held > 0) {
      req.resume();
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '30', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'the server is busy with other uploads: it goes at the next sync' }));
      return null;
    }
    held += n;
    let freed = false;
    return () => { if (!freed) { freed = true; held -= n; } };
  };
  const users = new Set(cloudUsers.map((e) => e.trim().toLowerCase()).filter(Boolean));
  const accounts = new Map();               // google id -> { account, at }: the record, read at most once a minute

  // The site a request belongs to: CM_PUBLIC_URL, or, during the move to it (move.js: from its day until the old
  // address sends visitors on, 'notice' and 'moveOnly'), the old address the request came to, as the move names it.
  // The old address is then a site of its own: its page changes the cloud (the Origin check below), its sign-in comes
  // back to it (Google keeps its callback until then: the move's spec), its sign-out works. Only an address in the
  // move's list, so the Host header chooses nothing else.
  const hostOf = (o) => { try { return new URL(o).host; } catch { return null; } };
  const oldOrigin = (req) => {
    const o = move?.from?.find((x) => hostOf(x) === req.headers.host);
    const phase = o ? movePhase(move, o, clock()) : null;
    return phase === 'notice' || phase === 'moveOnly' ? o : null;
  };
  const origin = (req) => oldOrigin(req) ?? publicUrl ?? `${String(req.headers['x-forwarded-proto'] ?? 'http').split(',')[0].trim()}://${req.headers.host}`;
  const secure = (req) => origin(req).startsWith('https:');
  const sessionOf = (req) => seal.open('s', readCookies(req)[SESSION]);
  // A session counts while its account is there. Every sign-in writes the account's record and deleting the account
  // removes it, so a cookie kept on another device stops at its next request (docs/cm0102-web-re-review-2026-12-05.md,
  // R1). account() keeps a record a minute; this server's deletion forgets it at once. A store that does not answer
  // leaves the session as it is: an outage signs no one out.
  async function liveSession(req) {
    const user = sessionOf(req);
    if (!user) return null;
    try { return (await account(user.sub)) ? user : null; } catch { return user; }
  }
  const accountKey = (sub) => `accounts/${sub}.json`;
  const grantKey = (sub) => `grants/${sub}.json`;
  const saveKey = (sub, name) => `saves/${sub}/${b64u(name)}.gz`;
  // A note that a tab closed while a save of it was not in the cloud yet (notes below): one per save and device.
  const noteKey = (sub, name, device) => `unsent/${sub}/${b64u(name)}.${device}.json`;
  const setKey = (sub, name) => `sets/${sub}/${b64u(name)}.zip`;

  async function account(sub, fresh = false) {
    const c = accounts.get(sub);
    if (!fresh && c && Date.now() - c.at < 60000) return c.account;
    const buf = await s3.getBuffer(accountKey(sub));
    const a = buf ? JSON.parse(buf.toString()) : null;
    accounts.set(sub, { account: a, at: Date.now() });
    return a;
  }

  // Cloud Saves an admin gave: grants/<google id>.json, { sub, email, by, at }, a file that only give writes (the sign-in
  // writes the account record, and a record written from an old copy lost a gift kept in it).
  // Kept in memory for a minute, like the record; fresh reads for the admin page and /api/me.
  const grants = new Map();
  async function grant(sub, fresh = false) {
    const c = grants.get(sub);
    if (!fresh && c && Date.now() - c.at < 60000) return c.grant;
    const buf = await s3.getBuffer(grantKey(sub));
    const g = buf ? JSON.parse(buf.toString()) : null;
    grants.set(sub, { grant: g, at: Date.now() });
    return g;
  }

  // The Buy Me a Coffee membership of an email (members/..., billing.mjs), kept in memory for a minute like the record,
  // by its key in the store (a link, below, names a membership by that key only).
  const members = new Map();
  async function member(email, fresh = false) {
    const e = normalEmail(email);
    if (!coffee || !e) return null;
    return memberAt(memberKey(e), fresh);
  }
  async function memberAt(key, fresh = false) {
    if (!coffee) return null;
    const c = members.get(key);
    if (!fresh && c && Date.now() - c.at < 60000) return settled(c.member);
    const buf = await s3.getBuffer(key);
    const m = buf ? JSON.parse(buf.toString()) : null;
    members.set(key, { member: m, at: Date.now() });
    return settled(m);
  }

  // A membership an admin linked to an account (the admin page, Members): a supporter who pays Buy Me a Coffee with
  // another email than their Google sign-in. links/<google id>.json { sub, member: the hash of members/<hash>.json, by,
  // at }: no email. Its own file, as a gift is (the sign-in writes the account record). One membership per account, one
  // account per membership. planOf counts a linked membership that runs as the account's paid level, so its renewals
  // and its end follow by themselves.
  const linkKey = (sub) => `links/${sub}.json`;
  const memberKeyOf = (hash) => `members/${hash}.json`;
  const hashOf = (key) => /^members\/([0-9a-f]{64})\.json$/.exec(key)?.[1] ?? null;
  const memberLinks = new Map();
  async function memberLink(sub, fresh = false) {
    const c = memberLinks.get(sub);
    if (!fresh && c && Date.now() - c.at < 60000) return c.link;
    const buf = await s3.getBuffer(linkKey(sub));
    const l = buf ? JSON.parse(buf.toString()) : null;
    memberLinks.set(sub, { link: l, at: Date.now() });
    return l;
  }
  // Every record under a prefix, for the admin page's lists (the accounts, the memberships, the links, the gifts, the
  // prizes). The store's list (one request for each 1000 objects) names the version of each (its ETag), and only a
  // record that is new or changed since the last time is read; the others are the ones read then. So the lists are as
  // fresh as a read of each record, for a handful of requests. (Before: a read of each record at each call, and the
  // admin page's statistics some seven reads an account, each minute: 14,000 requests and 55 s for 2,000 accounts,
  // docs/research/admin-memory.md.) Calls at the same moment share one pass. { at: when the list was asked, records:
  // Map key -> the record (not to be changed: the next call gives the same object), failed: the keys not read }.
  const snaps = new Map();                 // prefix -> { byKey: Map key -> { etag, value }, running }
  function snapshot(prefix) {
    const snap = snaps.get(prefix) ?? { byKey: new Map(), running: null };
    snaps.set(prefix, snap);
    snap.running ??= (async () => {
      const at = Date.now();
      const listed = (await s3.list(prefix)).filter((o) => o.key.endsWith('.json'));
      const next = new Map(), changed = [], failed = new Set();
      for (const o of listed) {
        const had = snap.byKey.get(o.key);
        if (had && o.etag && had.etag === o.etag) next.set(o.key, had); else changed.push(o);
      }
      for (let i = 0; i < changed.length; i += 16) {               // 16 records at a time
        await Promise.all(changed.slice(i, i + 16).map(async (o) => {
          try { const b = await s3.getBuffer(o.key); if (b) next.set(o.key, { etag: o.etag, value: JSON.parse(b.toString()) }); }
          catch { failed.add(o.key); }                             // not read: left out, and read again the next time
        }));
      }
      snap.byKey = next;
      return { at, records: new Map([...next].map(([k, v]) => [k, v.value])), failed };
    })().finally(() => { snap.running = null; });
    return snap.running;
  }
  async function allLinks() {
    const { records } = await snapshot('links/');
    return [...records.values()].filter((l) => l && l.sub && /^[0-9a-f]{64}$/.test(l.member ?? ''));
  }
  // A Buy Me a Coffee membership: whether it runs now, its site level (levels.mjs, CM_LEVELS), and whether it gives
  // Membership (Squad Player and up).
  const running = (m) => Boolean(m?.on && (!m.until || Date.parse(m.until) > Date.now()));
  const memberLevel = (m) => (coffee ? paidLevel(m, coffee.levels) : { level: 'supporter', known: false });
  const levelGives = (m) => atLeast(memberLevel(m).level, 'squad');
  const memberOn = (m) => running(m) && levelGives(m);
  // A record of an email's memberships as it stands now: the best running one at the top (billing.mjs, review C120).
  // Every read of a members/ record goes through it.
  const rankOf = (m) => rank(memberLevel(m).level);
  const settled = (m) => settleMembers(m, Date.now(), rankOf);

  // An account's level (levels.mjs): the highest of what it pays (a Buy Me a Coffee
  // membership: its level), what an admin gave (grants/), the server's lists (CM_CLOUD_FOR, CM_CLOUD_USERS, a plan set
  // by hand in the record: squad) and being an admin (legend). { level, cloud, from, paid, gift, record, grant,
  // member }: from is 'membership' while a paid level gives Membership, else 'given' while the level
  // does, else null. fresh: read the store, not the minute's copy.
  // A prize of the monthly draw (draw.mjs): prizes/<id>.json, Club Legend from..until. Kept a minute, like a grant.
  const prizes = new Map();
  async function prize(sub, fresh = false) {
    const c = prizes.get(sub);
    let p = c && !fresh && Date.now() - c.at < 60000 ? c.prize : undefined;
    if (p === undefined) {
      const buf = await s3.getBuffer(`prizes/${sub}.json`);
      p = buf ? JSON.parse(buf.toString()) : null;
      prizes.set(sub, { prize: p, at: Date.now() });
    }
    return prizeNow(p);
  }
  const prizeNow = (p) => (p && Date.parse(p.from) <= Date.now() && Date.now() < Date.parse(p.until) ? p : null);
  // What planOf reads, each from the store or the minute's memory. plansOf (the admin page) gives its own, from the
  // store's lists, so the admin's answer never goes through, or into, the memory that sign-in and the gates read.
  const READS = { account, grant, memberLink, memberAt, prize };

  // at: the time the Christmas week is judged at (an admin's pretend day); asPlayer: the account as a player without a
  // level of its own (the pretend: what a player sees that day). Neither changes a gate of the server: /api/me only.
  async function planOf(user, fresh = false, { at = clock(), asPlayer = false, reads = READS } = {}) {
    let a = null, g = null, m = null, won = null, readFailed = false;   // readFailed: a part not read, the level may be low
    try { a = await reads.account(user.sub, fresh); } catch (err) { readFailed = true; log(`cloud: account ${user.sub} not read: ${err.message}`); }
    const email = String(user.email ?? '').trim().toLowerCase();
    const subOn = a?.plan === 'cloud' && (!a.planUntil || Date.parse(a.planUntil) > Date.now());
    let paid = null;
    try { m = coffee && email ? await reads.memberAt(memberKey(email), fresh) : null; } catch (err) { readFailed = true; log(`cloud: membership of ${user.sub} not read: ${err.message}`); }
    if (running(m)) {
      const pl = memberLevel(m);
      if (!paid || rank(pl.level) > rank(paid.level)) paid = { level: pl.level, known: pl.known, from: 'membership', until: m.until, cancelAt: m.cancelAt };
    }
    // A membership an admin linked to this account (another email at Buy Me a Coffee): the same, as its paid level.
    let lm = null;
    try {
      const l = await reads.memberLink(user.sub, fresh);
      lm = l && coffee ? await reads.memberAt(memberKeyOf(l.member), fresh) : null;
    } catch (err) { readFailed = true; log(`cloud: linked membership of ${user.sub} not read: ${err.message}`); }
    if (running(lm)) {
      const pl = memberLevel(lm);
      if (!paid || rank(pl.level) > rank(paid.level)) paid = { level: pl.level, known: pl.known, from: 'membership', until: lm.until, cancelAt: lm.cancelAt, linked: true };
    }
    try { g = await reads.grant(user.sub, fresh); } catch (err) { readFailed = true; log(`cloud: grant ${user.sub} not read: ${err.message}`); }
    try { won = await reads.prize(user.sub, fresh); } catch (err) { readFailed = true; log(`cloud: prize ${user.sub} not read: ${err.message}`); }
    const kept = g ?? a?.given ?? null;                               // an admin's gift (a.given: the first version's)
    const gift = kept ? { level: kept.level === 'legend' ? 'legend' : 'squad', by: kept.by ?? null, at: kept.at ?? null } : null;
    const listed = cloudFor === 'everyone' || users.has(email) || subOn ? 'squad' : 'free';
    const admin = isAdmin(email) ? 'legend' : 'free';
    // asPlayer (an admin's pretend day): the account as its payment alone makes it, without a gift, a list, the admin
    // or a prize; so an admin who pays sees what a paying player sees, one who does not what a free player sees.
    if (asPlayer) won = null;
    // A player who pays for Membership (Squad Player or Club Legend by payment, not by Christmas): the page leaves the
    // Christmas gift's words about free Cloud Saves out for them.
    const paying = Boolean(paid && atLeast(paid.level, 'squad'));
    const own = asPlayer ? paid?.level ?? 'free' : [paid?.level ?? 'free', gift?.level ?? 'free', listed, admin].reduce(higher, 'free');   // apart from a prize
    // Christmas (christmas.js): every signed-in account a Club Legend in the week; a higher level stays, none goes down.
    const xmas = Boolean(christmas) && (christmasLive || asPlayer) && inWindow(christmas, at);   // christmasLive false: the pretend only
    const level = [own, won ? 'legend' : 'free', xmas ? 'legend' : 'free'].reduce(higher, 'free');
    const cloud = atLeast(level, 'squad');
    const from = !cloud ? null : paid && atLeast(paid.level, 'squad') ? paid.from
      : won && !(gift && rank(gift.level) >= rank('legend')) && rank(listed) < rank('legend') && admin !== 'legend' ? 'prize'
      : xmas && !won && !atLeast(own, 'squad') ? 'christmas' : 'given';
    // The account dialog names it while Christmas raises the level: { until }.
    const xmasGift = xmas && !won && rank(own) < rank('legend') ? { until: christmas.until } : null;
    return { level, cloud, cloudOwn: atLeast(own, 'squad'), ownLevel: own, readFailed, from, paid, gift, record: a, grant: kept, member: m, linked: lm, prize: won,
      christmas: xmasGift, paying };
  }

  // The admin page (server.mjs): an account's level, read fresh, and the level an admin gives or takes back.
  async function planOfSub(sub, fresh = true, reads = READS) {
    const a = await reads.account(sub, fresh);
    if (!a) return null;
    const p = await planOf({ sub, email: a.email }, fresh, { reads });
    return { level: p.level, cloud: p.cloud, from: p.from, given: Boolean(p.gift), givenLevel: p.gift?.level ?? null, givenAt: p.gift?.at ?? null,
      until: p.paid?.until ?? null, cancelAt: p.paid?.cancelAt ?? null, paidLevel: p.paid?.level ?? null, paidFrom: p.paid?.from ?? null,
      known: p.paid?.known ?? true, bmcLevel: p.member?.level ?? null, admin: Boolean(isAdmin(String(a.email ?? '').toLowerCase())),
      prizeUntil: p.prize?.until ?? null, christmasUntil: p.christmas?.until ?? null, cloudOwn: p.cloudOwn, ownLevel: p.ownLevel, readFailed: p.readFailed };
  }
  // The admin page's People: the level of each of these accounts, Map google id -> what planOfSub gives. The records
  // come from the lists above (snapshot) and are handed to planOf as its reads, so the levels are worked out by planOf
  // itself with no read of the store for an account, and nothing of the list goes into the minute's memory that
  // sign-in and the players' gates read (review C111: a list asked before an account was deleted put the account
  // back there for a minute). A record the list could not read is read from the store, as before the lists.
  async function plansOf(subs) {
    const [acc, gr, li, pr, me] = await Promise.all([snapshot('accounts/'), snapshot('grants/'), snapshot('links/'), snapshot('prizes/'),
      coffee ? snapshot('members/') : null]);
    const from = (snap, key, read) => (snap && !snap.failed.has(key) ? snap.records.get(key) ?? null : read());
    const reads = {
      account: (sub) => from(acc, accountKey(sub), () => account(sub, true)),
      grant: (sub) => from(gr, grantKey(sub), () => grant(sub, true)),
      memberLink: (sub) => from(li, linkKey(sub), () => memberLink(sub, true)),
      memberAt: async (key) => settled(await from(me, key, () => memberAt(key, true))),
      prize: async (sub) => (pr.failed.has(`prizes/${sub}.json`) ? prize(sub, true) : prizeNow(pr.records.get(`prizes/${sub}.json`) ?? null)),
    };
    const out = new Map();
    for (const sub of subs) {
      try { out.set(sub, await planOfSub(sub, false, reads)); } catch { out.set(sub, null); }
    }
    return out;
  }
  // level: 'squad' or 'legend' gives that level, null takes the gift back.
  async function give(sub, level, by) {
    const a = await account(sub, true);
    if (!a) return null;
    if (level) {
      const g = { sub, email: a.email ?? null, by: String(by ?? 'admin').slice(0, 200), at: new Date().toISOString(), level };
      await s3.put(grantKey(sub), Buffer.from(JSON.stringify(g)), { type: 'application/json' });
      grants.set(sub, { grant: g, at: Date.now() });
    } else {
      await s3.delete(grantKey(sub));
      grants.set(sub, { grant: null, at: Date.now() });
      if (a.given) {                            // a gift of the first version, in the record itself
        const { given, ...rest } = a;
        await s3.put(accountKey(sub), Buffer.from(JSON.stringify(rest)), { type: 'application/json' });
        accounts.set(sub, { account: rest, at: Date.now() });
      }
    }
    log(`cloud: account ${sub}: ${level ? `${level} given` : 'the gift taken back'} by an admin`);
    return planOfSub(sub);
  }
  // The admin page: links the membership members/<hash>.json to account sub, or (hash null) takes the link away.
  // { status, error } when it cannot: no such account or membership (404), linked to another account (409, the admin
  // unlinks it there first), else the account's plan (planOfSub).
  async function linkMember(sub, hash, by) {
    const a = await account(sub, true);
    if (!a) return { status: 404, error: 'no such account: it signs in once first' };
    if (hash === null) {
      await s3.delete(linkKey(sub));
      memberLinks.set(sub, { link: null, at: Date.now() });
      log(`cloud: account ${sub}: the linked membership taken away by an admin`);
      return { plan: await planOfSub(sub) };
    }
    const m = await memberAt(memberKeyOf(hash), true);
    if (!m?.email) return { status: 404, error: 'no such membership' };
    const other = (await allLinks()).find((l) => l.member === hash && l.sub !== sub);
    if (other) return { status: 409, error: `this membership is linked to g:${other.sub}: unlink it there first` };
    // The account of the membership's own email has it already (planOf): a link elsewhere would give two accounts the
    // level (review C71).
    const own = (await allAccounts()).find((x) => x.sub !== sub && normalEmail(x.email) === normalEmail(m.email));
    if (own) return { status: 409, error: `the account g:${own.sub} signs in with this membership's own email and has it already` };
    const l = { sub, member: hash, by: String(by ?? 'admin').slice(0, 200), at: new Date().toISOString() };
    await s3.put(linkKey(sub), Buffer.from(JSON.stringify(l)), { type: 'application/json' });
    memberLinks.set(sub, { link: l, at: Date.now() });
    log(`cloud: account ${sub}: a membership linked by an admin`);
    return { plan: await planOfSub(sub) };
  }
  const hasCloud = async (user) => (await planOf(user)).cloud;

  // What the page offers: the price, and how to buy (a Buy Me a Coffee membership, or a link).
  const offer = () => cloudFor === 'everyone'
    ? { price: 'Free with an account', free: true, url: null }
    : coffee ? { price, free: false, url: coffee.url, coffee: true }
    : { price, free: false, url: upgradeUrl };

  function finishSignIn(res, mode, ok, why = null) {
    if (mode === 'popup') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(popupPage(ok, why));
    } else {
      res.writeHead(303, { Location: ok ? '/?account=signed-in' : `/?account=error&why=${encodeURIComponent(why)}`, 'Cache-Control': 'no-store' });
      res.end();
    }
  }

  async function signInStart(req, res, url) {
    const mode = url.searchParams.get('mode') === 'popup' ? 'popup' : 'page';
    const start = googleStart({ clientId, redirectUri: `${origin(req)}/auth/google/callback`, google });
    setCookie(res, OAUTH, seal.seal('o', { state: start.state, verifier: start.verifier, mode }, 600), { maxAge: 600, secure: secure(req) });
    res.writeHead(302, { Location: start.url, 'Cache-Control': 'no-store' });
    res.end();
  }

  async function signInCallback(req, res, url) {
    const o = seal.open('o', readCookies(req)[OAUTH]);
    setCookie(res, OAUTH, null, { secure: secure(req) });
    const mode = o?.mode ?? 'page';
    if (url.searchParams.get('error')) { finishSignIn(res, mode, false, url.searchParams.get('error') === 'access_denied' ? 'cancelled' : url.searchParams.get('error')); return; }
    if (!o || !url.searchParams.get('state') || o.state !== url.searchParams.get('state')) {
      finishSignIn(res, mode, false, 'the sign-in took too long or came from another page: try again');
      return;
    }
    let user;
    try {
      user = await googleFinish({ code: url.searchParams.get('code') ?? '', verifier: o.verifier, clientId, clientSecret,
        redirectUri: `${origin(req)}/auth/google/callback`, google });
    } catch (err) {
      log(`cloud: sign-in failed: ${err.message}`);
      finishSignIn(res, mode, false, err instanceof SignInError ? err.message : 'Google could not be reached');
      return;
    }
    try {
      const had = await account(user.sub, true);
      // An account deleted before, whose cleanup is not done yet: it is finished first (server.mjs finishPending), so no
      // retry of it can reach the new account's data; when it cannot be, the sign-in fails and can be tried again.
      if (!had) await beforeAccountCreated(user.sub);
      const now = new Date().toISOString();
      const record = { plan: 'free', planUntil: null, ...had, sub: user.sub, email: user.email, name: user.name,
        created: had?.created ?? now, seen: now,                 // a plan set by hand stays as it was
        // A new account's play is counted (the sign-in dialog says so; a No said in the browser before does not carry
        // over); an older account keeps its answer, or has none until the page's notice (statsOf).
        ...(had ? {} : { stats: 'on', statsTold: now }) };
      await s3.put(accountKey(user.sub), Buffer.from(JSON.stringify(record)), { type: 'application/json' });
      accounts.set(user.sub, { account: record, at: Date.now() });
      if (!had) {
        log(`cloud: new account ${user.sub}`);
        // A membership of its email that runs (Buy Me a Coffee, members/ by email; planOf reads it at every request): the
        // level is there at once. Said in the log, without the email; no second welcome of the membership (that one
        // comes from its webhook only, onMemberStarts).
        try {
          const m = await member(user.email, true);
          if (running(m) && levelGives(m)) log(`cloud: account ${user.sub}: membership restored (${memberLevel(m).level})`);
        } catch { /* only the log line */ }
        // The welcome email (server.mjs), in the language the browser asks for first, when the page has it.
        const lang = String(req.headers['accept-language'] ?? '').split(',').map((l) => l.trim().slice(0, 2).toLowerCase())
          .find((l) => ['en', 'es', 'pt', 'it', 'fr', 'de', 'nl', 'da', 'no', 'nb', 'nn', 'sv'].includes(l)) ?? 'en';
        try { await onAccountCreated({ sub: user.sub, email: user.email, name: user.name ?? '', lang: ['nb', 'nn'].includes(lang) ? 'no' : lang }); }
        catch (err) { log(`cloud: the welcome of ${user.sub}: ${err.message}`); }
      }
    } catch (err) {
      // No record, no session (liveSession): the sign-in fails and can be tried again.
      log(`cloud: account ${user.sub} not written: ${err.message}`);
      finishSignIn(res, mode, false, 'the account could not be kept: try again');
      return;
    }
    setCookie(res, SESSION, seal.seal('s', user, SESSION_DAYS * 86400), { maxAge: SESSION_DAYS * 86400, secure: secure(req) });
    finishSignIn(res, mode, true);
  }

  // Usage statistics of an account (stats.mjs, the privacy page): 'on' (its play is counted, with or without the
  // browser's yes), 'off' (never counted), or null: an account made before accounts were counted, not told yet.
  const statsValue = (record) => (record?.stats === 'on' || record?.stats === 'off' ? record.stats : null);
  async function statsOf(sub) { return statsValue(await account(sub)); }
  async function setStats(req, res, user) {
    const body = await readBody(req, 1024).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null);
    if (typeof body?.on !== 'boolean') { send(res, 400, { error: 'on: true or false' }); return; }
    const record = await changeRecord(user.sub, (had) => ({ ...had, stats: body.on ? 'on' : 'off', statsTold: had.statsTold ?? new Date().toISOString() }));
    if (!record) { send(res, 404, { error: 'no account record: sign in again' }); return; }
    log(`cloud: account ${user.sub}: statistics ${record.stats}`);
    send(res, 200, { stats: record.stats });
  }

  // What the page showed an account once (whatsnew.js): the last release whose What's new it saw (news, a release id of
  // news.js) and whether it saw the first-visit tour, so a new device does not show them again. Only forward: an older
  // release id does not replace a newer one, and the tour stays seen.
  const RELEASE_ID = /^\d{4}-\d{2}-\d{2}[a-z]?$/;
  const shownOf = (record) => ({ news: RELEASE_ID.test(record?.shown?.news ?? '') ? record.shown.news : null, tour: record?.shown?.tour === true });
  async function setShown(req, res, user) {
    const body = await readBody(req, 1024).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null);
    const news = body?.news, tour = body?.tour;
    if ((news !== undefined && !RELEASE_ID.test(String(news))) || (tour !== undefined && tour !== true) || (news === undefined && tour === undefined)) {
      send(res, 400, { error: 'news: a release id YYYY-MM-DD, and/or tour: true' }); return;
    }
    const record = await changeRecord(user.sub, (had) => {
      const was = shownOf(had);
      return { ...had, shown: { news: news && (!was.news || news > was.news) ? news : was.news, tour: was.tour || tour === true } };
    });
    if (!record) { send(res, 404, { error: 'no account record: sign in again' }); return; }
    send(res, 200, { shown: shownOf(record) });
  }

  // A read, change and write of one account's record, one after another per account in this server: two requests at
  // the same moment (two quick changes of the game's options, a statistics answer beside them) each change the record
  // the other left, not the one both read. (Two server machines at the same instant are not ordered: the store has no
  // conditional write.) change(record) returns the new record, or null to write nothing.
  const recordLocks = new Map();
  function changeRecord(sub, change) {
    const before = recordLocks.get(sub) ?? Promise.resolve();
    const run = before.then(async () => {
      const had = await account(sub, true);
      if (!had) return null;
      const next = change(had);
      if (!next) return had;
      await s3.put(accountKey(sub), Buffer.from(JSON.stringify(next)), { type: 'application/json' });
      accounts.set(sub, { account: next, at: Date.now() });
      return next;
    });
    const tail = run.catch(() => {});
    recordLocks.set(sub, tail);
    tail.then(() => { if (recordLocks.get(sub) === tail) recordLocks.delete(sub); });
    return run;
  }

  // The game's options the player chose (gameoptions.js), kept in the account record so every device of the account
  // starts the game with them. The page sends only what changed ({ changes }), merged into what the record has; only the
  // kept options with the engine's words, the rest dropped. An older page's whole set ({ options }) merges the same way.
  async function setOptions(req, res, user) {
    const body = await readBody(req, 8192).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null);
    const changes = body?.changes ?? body?.options;
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) { send(res, 400, { error: 'changes: { name: value }' }); return; }
    const add = cleanOptions(changes);
    const record = await changeRecord(user.sub, (had) => ({ ...had, options: { ...cleanOptions(had.options), ...add } }));
    if (!record) { send(res, 404, { error: 'no account record: sign in again' }); return; }
    log(`cloud: account ${user.sub}: game options ${Object.entries(add).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    send(res, 200, { options: cleanOptions(record.options) });
  }

  // The files an account without Cloud Saves still has in the cloud, for Account (download them before they go): the
  // number of its saves, tactics and data sets, and the day they go (cloudend.mjs's record once told, or a prize's two
  // weeks), or null when there are none.
  const keptCache = new Map();
  async function tacticsCount(sub) {
    const b = await s3.getBuffer(tacticsKey(sub)).catch(() => null);
    try { return b ? (JSON.parse(b.toString()).tactics ?? []).length : 0; } catch { return 0; }
  }
  async function keptOf(sub) {
    const c = keptCache.get(sub);
    if (c && Date.now() - c.at < 60000) return c.kept;
    const count = (await s3.list(`saves/${sub}/`)).filter((o) => o.key.endsWith('.gz')).length;
    const sets = (await s3.list(`sets/${sub}/`)).filter((o) => o.key.endsWith('.zip')).length, tactics = await tacticsCount(sub);
    let until = null, xmasEnd = false;
    if (count || sets || tactics) {
      const read = async (k) => { const b = await s3.getBuffer(k).catch(() => null); return b ? JSON.parse(b.toString()) : null; };
      const rec = await read(`cloudend/${sub}.json`), prize = await read(`prizes/${sub}.json`);
      until = (rec?.told && !rec.deleted ? rec.deleteAfter : null) ?? (prize?.reminded && prize.deleteAfter && !prize.deleted ? prize.deleteAfter : null);
      // After Christmas (christmas.mjs): the warm line, and the last day the saves stay once the reminder went.
      const xmas = await read(christmasKey(sub));
      if (holdsChristmas(xmas)) { xmasEnd = true; until ??= xmas.reminded && xmas.deleteAfter ? lastDay(xmas.deleteAfter) : null; }
    }
    const kept = count || sets || tactics ? { count, tactics, sets, until, ...(xmasEnd ? { christmas: true } : {}) } : null;
    keptCache.set(sub, { kept, at: Date.now() });
    return kept;
  }

  // The pretend day after Christmas: the account's cloud saves as a player's whose Cloud Saves came only through
  // Christmas would see them, reminded at the end (christmas.mjs), until the day they would go.
  async function pretendKept(sub, at) {
    if (!christmas || at < Date.parse(christmas.until)) return null;
    const deleteAfter = deleteAfterOf(Date.parse(christmas.until), christmas.until);
    if (at >= Date.parse(deleteAfter)) return null;
    const count = (await s3.list(`saves/${sub}/`)).filter((o) => o.key.endsWith('.gz')).length;
    return count ? { count, until: lastDay(deleteAfter), christmas: true } : null;
  }
  // Help's "Pretend the date is …" (an admin on the preview): the day in a cookie of the browser, null clears it.
  async function setPretend(req, res, user) {
    const body = await readBody(req, 1024).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null);
    if (!pretendOn || !isAdmin(String(user.email ?? '').toLowerCase())) { send(res, 403, { error: 'for admins on the preview' }); return; }
    const day = body?.day == null ? null : pretendDay(body.day);
    if (body?.day != null && !day) { send(res, 400, { error: 'day: YYYY-MM-DD, or null' }); return; }
    setCookie(res, PRETEND, day, { maxAge: day ? 7 * 86400 : 0, secure: secure(req) });
    log(`cloud: an admin pretends the date is ${day ?? 'today (off)'}`);
    send(res, 200, { pretend: day });
  }

  // What is in early access now (early.mjs), and whether this account has it: a Club Legend.
  // features: still early (a Club Legend's); opened: open to everyone in the last days (What's new, whatsnew.js).
  const earlyFor = async (level) => ({ legend: level === 'legend', features: await early?.early().catch(() => ({})) ?? {},
    opened: await early?.opened?.().catch(() => ({})) ?? {} });
  async function me(req, res) {
    const user = await liveSession(req);
    if (!user && sessionOf(req)) setCookie(res, SESSION, null, { secure: secure(req) });   // its account is gone
    if (!user) {
      const runs = await preview?.current().catch(() => null) ?? null;
      send(res, 200, { auth: true, user: null, offer: offer(), maxSaves, early: await earlyFor('free'), ...(runs ? { preview: runs } : {}) });
      return;
    }
    // An admin's pretend day (Help, the preview only): the page as a player without a level sees it that day.
    const pretend = pretendOn && isAdmin(String(user.email ?? '').toLowerCase()) ? pretendDay(readCookies(req)[PRETEND]) : null;
    const p = await planOf(user, true, pretend ? { at: pretendTime(pretend), asPlayer: true } : {});   // fresh: a gift or a payment shows at the page's next load
    setCookie(res, SESSION, seal.seal('s', user, SESSION_DAYS * 86400), { maxAge: SESSION_DAYS * 86400, secure: secure(req) });
    // A preview of the next release runs (preview.mjs): the page offers it to a Club Legend, and shows everyone else
    // that Club Legends have it.
    const runs = await preview?.current().catch(() => null) ?? null;
    send(res, 200, { auth: true, offer: offer(), maxSaves, early: await earlyFor(p.level), ...(runs ? { preview: runs } : {}), ...(pretend ? { pretend } : {}), user: {
      id: accountId(user.sub),                                  // the page keeps an account's own records under it (yearbook.js)
      email: user.email, name: user.name, picture: user.picture, level: p.level, cloud: p.cloud, cloudFrom: p.from,
      until: p.from === 'membership' ? p.paid.until : null,
      cancelAt: p.from === 'membership' ? p.paid.cancelAt ?? null : null,
      // A membership of a level that gives no Cloud Saves, or one that ended: the page says which.
      member: p.member ? { level: p.member.level, on: memberOn(p.member), until: p.member.until, siteLevel: memberLevel(p.member).level } : null,
      admin: Boolean(isAdmin(String(user.email ?? '').toLowerCase())),   // the page shows the Admin panel button
      stats: statsValue(p.record),
      options: cleanOptions(p.record?.options),     // the game's options the player chose (gameoptions.js)
      shown: shownOf(p.record),                     // the What's new and the tour this account saw (whatsnew.js)
      prize: p.prize ? { month: p.prize.month, until: p.prize.until } : null,
      christmas: p.christmas,                       // Christmas Club Legend: { until } (christmas.js)
      paying: p.paying,                             // pays for Membership: no Christmas words about free Cloud Saves
      paidLevel: p.paying ? p.paid.level : null,    // the level paid for: a Club Legend by payment gets no draw invitation
      kept: p.cloud ? null : pretend ? await pretendKept(user.sub, pretendTime(pretend)).catch(() => null) : await keptOf(user.sub).catch(() => null),        // saves left in the cloud, to download (Account)     // a month of Club Legend won in the draw (draw.mjs)                     // 'on', 'off', or null: not told yet (the page's notice)
    } });
  }

  // A notification of Buy Me a Coffee (billing.mjs). Membership events write the member record of the supporter's email;
  // the others (coffees, extras) are taken and left. A test event of the dashboard (live_mode false) is only logged.
  // The last notification (its type and what came of it, no email) is kept for the admin page: coffee/last.json.
  const noteLast = (type, result) => s3.put(LAST_COFFEE, Buffer.from(JSON.stringify({ at: new Date().toISOString(), type: type || null, result })),
    { type: 'application/json' }).catch((err) => log(`cloud: the last Buy Me a Coffee notification not kept: ${err.message}`));
  async function coffeeWebhook(req, res) {
    if (!coffee) { req.resume(); send(res, 404, { error: 'no memberships here' }); return; }
    const raw = await readBody(req, 1 << 20);
    const why = checkCoffeeSignature(req.headers['x-signature-sha256'], raw, coffee.secret);
    if (why) {
      log(`cloud: Buy Me a Coffee notification refused: ${why}`);
      await noteLast(null, `refused: ${why} (BMC_WEBHOOK_SECRET is not the webhook's signing secret)`);
      send(res, 401, { error: why }); return;
    }
    let event;
    try { event = JSON.parse(raw.toString()); } catch { send(res, 400, { error: 'not JSON' }); return; }
    const type = String(event?.type ?? '');
    if (event?.live_mode === false) {
      log(`cloud: Buy Me a Coffee test event ${type}: the signature holds`);
      await noteLast(type, 'a test event: the signature holds');
      send(res, 200, { test: true }); return;
    }
    if (!type.startsWith('membership.') || !event.data?.id) {
      await noteLast(type, 'not a membership (a one-off coffee or an extra): nothing to do');
      send(res, 200, { ignored: type }); return;
    }
    const email = normalEmail(event.data.supporter_email);
    if (!email) {
      log(`cloud: Buy Me a Coffee ${type} ${event.data.id}: no supporter email`);
      await noteLast(type, 'no supporter email in it: nothing to do');
      send(res, 200, { ignored: 'no email' }); return;
    }
    const had = await member(email, true);
    const next = applyMembership(had, event, Date.now(), rankOf);
    if (!next) { await noteLast(type, 'older than the last event of that membership: nothing to do'); send(res, 200, { ignored: 'older than the last event' }); return; }
    await s3.put(memberKey(email), Buffer.from(JSON.stringify(next)), { type: 'application/json' });
    members.set(memberKey(email), { member: next, at: Date.now() });
    const pl = memberLevel(next), label = LEVEL_NAMES[pl.level];
    // Another membership of the email that does not run (an abandoned attempt, incomplete_expired): the running one
    // stays the record (applyMembership). Logged and noted, no email.
    if (next.id !== event.data.id) {
      const status = String(event.data.status ?? '?');
      log(`cloud: membership ${event.data.id}: ${type}, ${status}: not running; Cloud Saves stay with membership ${next.id}`);
      await noteLast(type, `membership ${event.data.id} is ${status}: Cloud Saves stay with membership ${next.id} (${memberOn(next) ? `Membership on (${label})` : `${label}: no Membership at this level`})`);
      send(res, 200, { ok: true, kept: next.id }); return;
    }
    if (!pl.known) log(`cloud: membership ${next.id}: the level ${next.level ?? next.levelId ?? '?'} is not in CM_LEVELS: counted as Supporter`);
    log(`cloud: membership ${next.id} (${next.level ?? 'no level'}: ${label}): ${type}, ${next.status}, Cloud Saves ${memberOn(next) ? `on until ${next.until}` : 'off'}`);
    // A membership that starts (or starts again after it ended), or moves up a level: the welcome email (server.mjs).
    const before = running(had) ? memberLevel(had).level : null;
    if (running(next) && (before === null || rank(pl.level) > rank(before))) {
      try { await onMemberStarts({ email, level: pl.level, upgrade: before !== null }); } catch (err) { log(`cloud: the welcome of ${next.id}: ${err.message}`); }
    }
    await noteLast(type, !pl.known ? `the level ${next.level ?? next.levelId ?? '?'} is not in CM_LEVELS: counted as Supporter${running(next) ? '' : ', and it has ended'}`
      : !running(next) ? 'Membership off' : memberOn(next) ? `Membership on (${label})` : `${label}: no Membership at this level`);
    send(res, 200, { ok: true });
  }

  // Every account record in the store, for the admin page: People lists each account, whether or not it sends
  // statistics (an account that said No to them shows what its record holds). [{ sub, email, name, created, seen }].
  async function allAccounts() {
    const list = [...(await snapshot('accounts/')).records.values()];
    return list.filter((r) => r && r.sub).map((r) => ({ sub: r.sub, email: r.email ?? '', name: r.name ?? '', created: r.created ?? null, seen: r.seen ?? null }));
  }

  // A membership record that nothing needs any more (review C52): over (not running), and no account has its email. A
  // deletion keeps the record of a membership still in its paid period (deleteAccount), so that signing in again
  // gives it back; once that period is over it goes. Each 6 hours and a minute after the start; no email in the log.
  //
  // A renewal of Buy Me a Coffee may write the record between the sweep's read and its removal (the owner, 7 December
  // 2026): the sweep removes only the version it read. Where the store honours If-Match on a DELETE (S3 does; Tigris's
  // docs say a failed condition on a DELETE answers 412 but list If-Match only for PutObject), it is a DELETE with
  // If-Match. Where it does not (deleteHonoursIfMatch finds out once, on a scratch key), the record is blanked with a
  // conditional PUT instead, which Tigris documents: { on: false, swept }, nothing of the member, the key kept. A
  // refused removal (412: written meanwhile), or one that failed, keeps the record and the cache as they are. Only a 412
  // with the object still there proves the store honours If-Match (review C56): any other answer means the safe way, and
  // is asked again at the next sweep; a yes is kept for the server's life.
  let honours = null;
  function deleteHonoursIfMatch() {
    honours ??= (async () => {
      const key = `meta/probe-delete-${randomBytes(6).toString('hex')}`;
      try {
        const first = await s3.put(key, Buffer.from('1'), { type: 'text/plain' });
        await s3.put(key, Buffer.from('2'), { type: 'text/plain' });
        const removed = await s3.delete(key, { ifMatch: first });
        const ok = !removed && (await s3.head(key)) !== null;
        log(ok ? 'cloud: the store honours If-Match on DELETE: membership records are removed only as read'
          : 'cloud: the store does not honour If-Match on DELETE: membership records that are over are blanked with a conditional write instead');
        return ok;
      } catch (err) {
        log(`cloud: the store's If-Match on DELETE not checked (${err.message}): membership records are blanked with a conditional write`);
        return false;
      } finally { await s3.delete(key).catch(() => {}); }
    })();
    const asked = honours;
    asked.then((yes) => { if (!yes && honours === asked) honours = null; });      // a no is asked again next time
    return asked;
  }
  // A membership record removed only at the version read (etag): a DELETE with If-Match where the store honours it,
  // else blanked with a conditional PUT. true when removed, false when the store answers 412 (written meanwhile: a
  // renewal); throws on any other answer. The sweep and Delete account use it.
  async function removeMemberAt(key, etag) {
    return (await deleteHonoursIfMatch())
      ? s3.delete(key, { ifMatch: etag })
      : (await s3.put(key, Buffer.from(JSON.stringify({ on: false, swept: new Date().toISOString() })), { type: 'application/json', ifMatch: etag })) !== null;
  }
  async function sweepMembers() {
    try {
      const keys = (await s3.list('members/')).filter((o) => o.key.endsWith('.json')).map((o) => o.key);
      if (!keys.length) return 0;
      let held = null, linked = null, gone = 0, kept = 0;
      for (const key of keys) {
        let got, m;
        try { got = await s3.getWithEtag(key); m = got ? settled(JSON.parse(got.body.toString())) : null; } catch { continue; }
        if (m && !m.email) {
          // A blank (removeMemberAt on a store that ignores If-Match on DELETE): its key is still a hash of the email,
          // and the privacy page says a membership that is over is deleted (review C58). A day after it was made it
          // goes: read again, and removed only if it is still that very blank (same ETag); with If-Match too where the
          // store honours it. Between that second read and the DELETE (one request, milliseconds, once per blank) a
          // renewal written over it could still be lost on such a store; the next event of that membership writes it
          // again.
          if (m.on || !(Date.parse(m.swept) < Date.now() - 86400e3)) continue;
          try {
            const again = await s3.getWithEtag(key);
            if (!again || again.etag !== got.etag) { kept++; continue; }
            if (await s3.delete(key, { ifMatch: got.etag })) gone++; else kept++;
          } catch (err) { log(`cloud: a blank membership record not removed (${err.message}): kept`); }
          continue;
        }
        if (!m || running(m)) continue;
        held ??= new Set((await allAccounts()).map((a) => normalEmail(a.email)));
        if (held.has(normalEmail(m.email))) continue;
        linked ??= new Set((await allLinks()).map((l) => memberKeyOf(l.member)));
        if (linked.has(key)) continue;                               // an admin linked it to an account
        let removed = false;
        try {
          removed = await removeMemberAt(key, got.etag);
        } catch (err) { log(`cloud: a membership record not swept (${err.message}): kept`); }
        if (!removed) { kept++; continue; }                         // written meanwhile (a renewal): it stays, and its cache
        members.delete(key);
        gone++;
      }
      if (gone) log(`cloud: ${gone} membership record(s) over, with no account, removed`);
      if (kept) log(`cloud: ${kept} membership record(s) written while the sweep ran: kept`);
      return gone;
    } catch (err) { log(`cloud: membership records not swept: ${err.message}`); return 0; }
  }
  if (coffee) {
    setTimeout(sweepMembers, 60e3).unref?.();
    setInterval(sweepMembers, 6 * 3600e3).unref?.();
  }

  // The admin page (server.mjs): every membership the server was told of, newest first, and the last notification.
  async function memberships() {
    if (!coffee) return { on: false, levels: null, members: [], last: null };
    // The four reads at once. Which account has each: the one an admin linked it to, and the one whose Google email
    // is the membership's.
    const [all, last, links, accountList] = await Promise.all([snapshot('members/'),
      s3.getBuffer(LAST_COFFEE).then((b) => (b ? JSON.parse(b.toString()) : null)).catch(() => null), allLinks().catch(() => []), allAccounts().catch(() => [])]);
    const list = [...all.records.values()].map((m) => (m?.email ? settled(m) : null));
    const linkedTo = new Map(links.map((l) => [l.member, `g:${l.sub}`]));
    const byEmail = new Map(accountList.map((a) => [normalEmail(a.email), `g:${a.sub}`]));
    return { on: true, levels: coffee.levels, last,
      members: list.filter(Boolean).map((m) => ({ email: m.email, key: hashOf(memberKey(m.email)), linkedTo: linkedTo.get(hashOf(memberKey(m.email))) ?? null,
        account: byEmail.get(normalEmail(m.email)) ?? null, level: m.level, siteLevel: memberLevel(m).level, known: memberLevel(m).known,
        status: m.status, cloud: memberOn(m), levelGives: levelGives(m),
        until: m.until, cancelAt: m.cancelAt, event: m.event, at: m.at })).sort((a, b) => String(b.at).localeCompare(String(a.at))) };
  }

  async function listSaves(user) {
    const objects = (await s3.list(`saves/${user.sub}/`)).filter((o) => o.key.endsWith('.gz'));
    const withdrawn = await gone();
    const saves = await Promise.all(objects.map(async (o) => {
      const name = unb64u(o.key.slice(o.key.lastIndexOf('/') + 1, -3));
      const h = await s3.head(o.key);
      if (!h || !validSaveName(name)) return null;
      return { name, etag: h.etag, size: h.size, rawSize: Number(h.metadata['raw-size']) || null,
        saved: Number(h.metadata.saved) || Date.parse(o.modified) || null, sha: shaOf(h.metadata.sha256),
        ...(h.metadata.game ? { game: h.metadata.game } : {}), ...(await newerOf(h) ? { newer: true } : {}),
        ...(h.metadata.game && h.metadata.game !== game && withdrawn.includes(h.metadata.game) ? { withdrawn: true } : {}) };
    }));
    return saves.filter(Boolean).sort((a, b) => (b.saved ?? 0) - (a.saved ?? 0));
  }

  // The save of an error report, for the support token (server.mjs, /api/admin/report-save): the cloud save of account
  // sub named name (the save in play that the report names), else the one it saved last at or before at (ms), as
  // { name, saved, chosen: 'named' | 'before', r } with r the store's answer (a stream), or null. Only that one save goes
  // out: neither the list nor the other names.
  async function reportSave(sub, at, name = null) {
    if (typeof sub !== 'string' || !/^[0-9A-Za-z_-]{1,64}$/.test(sub)) return null;
    if (validSaveName(name)) {
      const r = await s3.get(saveKey(sub, name));
      if (r) return { name, saved: Number(r.headers['x-amz-meta-saved']) || null, chosen: 'named', r };
    }
    const found = await saveBefore(sub, at);
    return found && { ...found, chosen: 'before' };
  }

  async function saveBefore(sub, at) {
    if (!Number.isFinite(at)) return null;
    let best = null;
    for (const o of (await s3.list(`saves/${sub}/`)).filter((x) => x.key.endsWith('.gz'))) {
      const name = unb64u(o.key.slice(o.key.lastIndexOf('/') + 1, -3));
      if (!validSaveName(name)) continue;
      const h = await s3.head(o.key);
      const saved = h ? Number(h.metadata.saved) || Date.parse(o.modified) || 0 : 0;
      if (saved && saved <= at && (!best || saved > best.saved)) best = { name, key: o.key, saved };
    }
    const r = best && await s3.get(best.key);
    return r ? { name: best.name, saved: best.saved, r } : null;
  }

  // The notes of saves not in the cloud yet (docs/research/2026-12-06-cloud-save-copies.md, "Left open"). A page whose
  // tab closes while a save is only in that browser leaves one (?unsent, a keepalive request: no save bytes): the save's
  // name, the time of its version, and the device ({ device: its id, deviceName }). The account's other devices see them
  // in the list. A note goes once the cloud has that version or a newer one (an upload clears it, and the list drops one
  // the cloud has caught up with), and NOTE_DAYS after it was left.
  const NOTE_DAYS = 14;
  // At most this many notes per account (a few devices for each save it may keep; code review C19): a note past it is
  // refused (507), one already there may be left again, and a list reads no more than this many.
  const maxNotes = maxSaves * 4;
  const noteOf = (body) => {
    const device = typeof body?.device === 'string' && /^[A-Za-z0-9_-]{8,40}$/.test(body.device) ? body.device : null;
    const deviceName = typeof body?.deviceName === 'string' ? body.deviceName.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) : '';
    const saved = Number(body?.saved);
    return device && deviceName && Number.isFinite(saved) && saved > 0 ? { device, deviceName, saved: Math.floor(saved) } : null;
  };
  async function writeNote(req, res, user, name) {
    const note = noteOf(await readBody(req, 1024).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null));
    if (!note) { send(res, 400, { error: 'a note names its device ({ device, deviceName }) and the time of the save (saved)' }); return; }
    const h = await s3.head(saveKey(user.sub, name));
    if (!(Number(h?.metadata.saved) >= note.saved)) {
      const key = noteKey(user.sub, name, note.device), there = await s3.list(`unsent/${user.sub}/`);
      if (there.length >= maxNotes && !there.some((o) => o.key === key)) {
        send(res, 507, { error: `an account keeps ${maxNotes} notes of saves not in the cloud at most` });
        return;
      }
      await s3.put(key, Buffer.from(JSON.stringify({ name, ...note, at: Date.now() })), { type: 'application/json' });
    }
    send(res, 204);
  }
  async function notesOf(sub, prefix = `unsent/${sub}/`) {
    const notes = await Promise.all((await s3.list(prefix)).slice(0, maxNotes).map(async (o) => {
      try { return { key: o.key, ...JSON.parse((await s3.getBuffer(o.key)).toString()) }; } catch { return null; }
    }));
    return notes.filter(Boolean);
  }
  // The account's notes for the list: one of NOTE_DAYS ago, or of a version the cloud has (saves: the list), is deleted.
  async function listNotes(user, saves) {
    const saved = new Map(saves.map((s) => [s.name, s.saved ?? 0]));
    const out = [];
    for (const n of await notesOf(user.sub)) {
      if (!(n.at > Date.now() - NOTE_DAYS * 86400e3) || saved.get(n.name) >= n.saved) await s3.delete(n.key).catch(() => {});
      else out.push({ name: n.name, device: n.device, deviceName: n.deviceName, saved: n.saved, at: n.at });
    }
    return out;
  }
  // The markers of saves the player deleted on purpose (DELETE /api/saves/<name>?deleted=1, Saved games' Delete of a save in
  // the cloud; not "Remove from the cloud", which keeps it in that browser): { name, at } at deleted/<sub>/<name>.json. The list gives them to the page (deleted), and a browser of the account
  // removes the older copies of that save made before at (account.js tidyCopies). A save gone without one (a store wipe,
  // dropCloudFiles, an upload that was lost) leaves its copies alone. A marker goes when a save of that name goes up again,
  // after DELETED_DAYS (as an ended membership's, billing.mjs), and with the account (eraseDeleted, Delete Account).
  const DELETED_DAYS = 40;
  const deletedKey = (sub, name) => `deleted/${sub}/${b64u(name)}.json`;
  async function markDeleted(sub, name) {
    await s3.put(deletedKey(sub, name), Buffer.from(JSON.stringify({ name, at: Date.now() })), { type: 'application/json' })
      .catch((err) => log(`cloud: the deletion of a save not marked (${err.message}): the other browsers keep its older copies`));
  }
  const unmarkDeleted = (sub, name) => s3.delete(deletedKey(sub, name)).catch(() => {});
  async function listDeleted(sub) {
    const out = [];
    for (const o of (await s3.list(`deleted/${sub}/`).catch(() => [])).slice(0, 200)) {
      let m = null;
      try { m = JSON.parse((await s3.getBuffer(o.key)).toString()); } catch { continue; }     // unreadable: not listed, kept
      if (!validSaveName(m?.name) || !Number.isFinite(m?.at)) continue;
      if (!(m.at > Date.now() - DELETED_DAYS * 86400e3)) { await s3.delete(o.key).catch(() => {}); continue; }
      out.push({ name: m.name, at: m.at });
    }
    return out;
  }
  async function eraseDeleted(sub) {
    for (const o of await s3.list(`deleted/${sub}/`)) await s3.delete(o.key);
  }
  // A version of a save reached the cloud: the notes of that version, or of an older one, go.
  async function clearNotes(sub, name, saved) {
    for (const n of await notesOf(sub, `unsent/${sub}/${b64u(name)}.`)) if (!(n.saved > saved)) await s3.delete(n.key).catch(() => {});
  }

  // A save through this server goes to a file on its disk, is checked from there and streamed to the store: the
  // machine's memory holds none of it. At most two of the largest on disk at once; past that, 503 and the next sync.
  let spooled = 0;
  async function putSave(req, res, user, name) {
    const length = Number(req.headers['content-length']);
    if (length > maxPacked) { req.resume(); send(res, 413, { error: tooPacked }); return; }
    const n = Math.min(length || maxPacked, maxPacked);
    if (spooled + n > 2 * maxPacked && spooled > 0) {
      req.resume();
      res.writeHead(503, { 'Content-Type': 'application/json', 'Retry-After': '30', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: 'the server is busy with other uploads: it goes at the next sync' }));
      return;
    }
    spooled += n;
    let file = null;
    try {
      file = await spool(req, maxPacked);
      await storeSave(req, res, user, name, file);
    } finally { spooled -= n; unspool(file); }
  }

  async function storeSave(req, res, user, name, file) {
    const { why, total } = await inspectSave(file.path, maxRaw);
    if (why) { send(res, 422, { error: `${name} was not stored: ${why}` }); return; }
    const key = saveKey(user.sub, name);
    const current = await s3.head(key);
    if (await newerOf(current)) { refuseNewer(res, current); return; }
    const base = req.headers['x-base-etag'];
    if (base !== undefined && (base === 'none' ? current !== null : current?.etag !== base)) {
      send(res, 409, { error: 'changed', cloud: current && { etag: current.etag, rawSize: Number(current.metadata['raw-size']) || null,
        saved: Number(current.metadata.saved) || null, sha: shaOf(current.metadata.sha256) } });
      return;
    }
    if (!current && (await s3.list(`saves/${user.sub}/`)).length >= maxSaves) {
      send(res, 507, { error: `the cloud holds ${maxSaves} saves at most: remove one first` });
      return;
    }
    const savedAt = Number(req.headers['x-save-time']);
    const saved = Number.isFinite(savedAt) && savedAt > 0 ? Math.floor(savedAt) : Date.now();
    const sha = shaOf(req.headers['x-save-sha256']);
    const etag = await s3.putFile(key, file, { type: 'application/gzip', metadata: { 'raw-size': total, saved, ...(sha ? { sha256: sha } : {}), ...stampOf(req) } });
    await clearNotes(user.sub, name, saved).catch((err) => log(`cloud: the notes of ${name} not cleared: ${err.message}`));
    await unmarkDeleted(user.sub, name);
    send(res, 200, { name, etag, size: file.size, rawSize: total, saved, sha });
  }

  // The direct steps of a save (direct above). ?direct=put (POST { size, rawSize, saved, base }): the checks of an
  // upload before it goes, and a link to send it with. ?direct=done (POST { key, base }): the upload is checked and takes
  // its place. ?direct=get (GET): a link to get it with. With direct off each answers { direct: false }.
  async function directSave(req, res, user, name, how, method) {
    const body = method === 'POST' ? await readBody(req, 4096).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null) : null;
    if (!direct) { send(res, 200, { direct: false }); return; }
    const key = saveKey(user.sub, name);
    if (how === 'get' && method === 'GET') {
      const h = await s3.head(key);
      if (!h) { send(res, 404, { error: `${name} is not in the cloud` }); return; }
      if (await newerOf(h)) { refuseNewer(res, h); return; }     // never into this site's user folder (review C30)
      send(res, 200, { direct: true, url: links.presign('GET', key).url, etag: h.etag, size: h.size,
        rawSize: Number(h.metadata['raw-size']) || null, saved: Number(h.metadata.saved) || null, sha: shaOf(h.metadata.sha256) });
      return;
    }
    if (method !== 'POST' || !body) { send(res, 400, { error: 'POST a JSON body' }); return; }
    const conflict = async (base) => {
      const current = await s3.head(key);
      if (await newerOf(current)) { refuseNewer(res, current); return true; }
      if (base !== undefined && (base === 'none' ? current !== null : current?.etag !== base)) {
        send(res, 409, { error: 'changed', cloud: current && { etag: current.etag, rawSize: Number(current.metadata['raw-size']) || null,
          saved: Number(current.metadata.saved) || null, sha: shaOf(current.metadata.sha256) } });
        return true;
      }
      if (!current && (await s3.list(`saves/${user.sub}/`)).length >= maxSaves) {
        send(res, 507, { error: `the cloud holds ${maxSaves} saves at most: remove one first` });
        return true;
      }
      return false;
    };
    if (how === 'put') {
      const size = Math.floor(Number(body.size)), rawSize = Math.floor(Number(body.rawSize));
      const saved = Number.isFinite(Number(body.saved)) && Number(body.saved) > 0 ? Math.floor(Number(body.saved)) : Date.now();
      if (!(size > 0) || size > maxPacked) { send(res, 413, { error: tooPacked }); return; }
      if (!(rawSize > 0) || rawSize > maxRaw) { send(res, 422, { error: `${name} was not stored: it is larger than ${maxRaw >> 20} MB` }); return; }
      if (await conflict(body.base ?? undefined)) return;
      const upload = incomingKey(user.sub, 'gz');
      const sha = shaOf(body.sha256);
      const link = links.presign('PUT', upload, { headers: { 'content-type': 'application/gzip', 'content-length': size,
        'x-amz-meta-raw-size': rawSize, 'x-amz-meta-saved': saved, ...(sha ? { 'x-amz-meta-sha256': sha } : {}), ...(game ? { 'x-amz-meta-game': tabGameOf(req) } : {}) } });
      const { 'content-length': _, ...headers } = link.headers;    // the browser sets the length of the body itself
      send(res, 200, { direct: true, url: link.url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])), key: upload });
      return;
    }
    if (how === 'done') {
      const upload = body.key;
      if (!incomingOf(user.sub, upload, 'gz')) { send(res, 400, { error: 'not an upload of this account' }); return; }
      const h = await s3.head(upload);
      if (!h) { send(res, 404, { error: 'the upload did not reach the cloud' }); return; }
      const total = Number(h.metadata['raw-size']), saved = Number(h.metadata.saved) || Date.now();
      const head = h.size <= maxPacked ? await gzipHead(upload, SAVE_HEADER) : null;
      const why = h.size > maxPacked ? `it is larger than ${mbOf(maxPacked)} MB, compressed` : head === null ? 'the upload is not gzip data'
        : checkSave(new Uint8Array(head.buffer, head.byteOffset, head.length), total);
      if (why) { await s3.delete(upload); send(res, 422, { error: `${name} was not stored: ${why}` }); return; }
      if (await conflict(body.base ?? undefined)) { await s3.delete(upload); return; }
      await s3.copy(upload, key);
      await s3.delete(upload);
      const now = await s3.head(key);
      await clearNotes(user.sub, name, saved).catch((err) => log(`cloud: the notes of ${name} not cleared: ${err.message}`));
      await unmarkDeleted(user.sub, name);
      send(res, 200, { name, etag: now.etag, size: now.size, rawSize: total, saved, sha: shaOf(h.metadata.sha256) });
      return;
    }
    send(res, 400, { error: 'direct=put, done or get' });
  }

  // The first bytes of a gzip object of the store (its header), without the rest: null when it is not gzip data.
  async function gzipHead(key, want) {
    const r = await s3.get(key);
    if (!r) return null;
    return new Promise((resolveHead) => {
      const g = createGunzip(), parts = [];
      let n = 0, settled = false;
      const finish = (v) => { if (settled) return; settled = true; r.destroy(); g.destroy(); resolveHead(v); };
      g.on('data', (c) => { parts.push(c); n += c.length; if (n >= want) finish(Buffer.concat(parts)); });
      g.on('end', () => finish(Buffer.concat(parts)));
      g.on('error', () => finish(null));
      r.on('error', () => finish(null));
      r.pipe(g);
    });
  }

  // The direct steps of a data set, as directSave: put ({ size, saved, base }), done ({ key, base }: the zip is read
  // here for its check, at most MAX_SET_ZIP) and get.
  async function directSet(req, res, user, name, key, how, method) {
    const body = method === 'POST' ? await readBody(req, 4096).then((b) => JSON.parse(b.toString() || '{}')).catch(() => null) : null;
    if (!direct) { send(res, 200, { direct: false }); return; }
    if (how === 'get' && method === 'GET') {
      const h = await s3.head(key);
      if (!h) { send(res, 404, { error: `${name} is not in the cloud` }); return; }
      send(res, 200, { direct: true, url: links.presign('GET', key).url, etag: h.etag, size: h.size, saved: Number(h.metadata.saved) || null });
      return;
    }
    if (method !== 'POST' || !body) { send(res, 400, { error: 'POST a JSON body' }); return; }
    const conflict = async (base) => {
      const current = await s3.head(key);
      if (base !== undefined && (base === 'none' ? current !== null : current?.etag !== base)) { send(res, 409, { error: 'changed' }); return true; }
      if (!current && (await s3.list(`sets/${user.sub}/`)).length >= maxSets) {
        send(res, 507, { error: `the cloud holds ${maxSets} data sets at most: remove one first` });
        return true;
      }
      return false;
    };
    if (how === 'put') {
      const size = Math.floor(Number(body.size));
      const saved = Number.isFinite(Number(body.saved)) && Number(body.saved) > 0 ? Math.floor(Number(body.saved)) : Date.now();
      if (!(size > 0) || size > MAX_SET_ZIP) { send(res, 413, { error: `a data set may be ${MAX_SET_ZIP >> 20} MB at most, zipped` }); return; }
      if (await conflict(body.base ?? undefined)) return;
      const upload = incomingKey(user.sub, 'zip');
      const link = links.presign('PUT', upload, { headers: { 'content-type': 'application/zip', 'content-length': size, 'x-amz-meta-saved': saved } });
      const { 'content-length': _, ...headers } = link.headers;
      send(res, 200, { direct: true, url: link.url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])), key: upload });
      return;
    }
    if (how === 'done') {
      const upload = body.key;
      if (!incomingOf(user.sub, upload, 'zip')) { send(res, 400, { error: 'not an upload of this account' }); return; }
      const h = await s3.head(upload);
      if (!h) { send(res, 404, { error: 'the upload did not reach the cloud' }); return; }
      const saved = Number(h.metadata.saved) || Date.now();
      const { why, rawSize } = h.size > MAX_SET_ZIP ? { why: `it is larger than ${MAX_SET_ZIP >> 20} MB, zipped` } : inspectSetZip(await s3.getBuffer(upload));
      if (why) { await s3.delete(upload); send(res, 422, { error: `${name} was not stored: ${why}` }); return; }
      if (await conflict(body.base ?? undefined)) { await s3.delete(upload); return; }
      await s3.copy(upload, key, { type: 'application/zip', metadata: { 'raw-size': rawSize, saved } });
      await s3.delete(upload);
      const now = await s3.head(key);
      send(res, 200, { name, etag: now.etag, size: now.size, rawSize, saved });
      return;
    }
    send(res, 400, { error: 'direct=put, done or get' });
  }

  // file: the player's own download of the save (Saved games, Download), not the sync: a save held on this site (of a
  // newer release, or of a withdrawn preview) goes too. The sync's GET of one is refused (review C30): the preview may
  // have sent it after the list the sync planned from.
  async function getSave(res, user, name, file = false) {
    const r = await s3.get(saveKey(user.sub, name));
    if (!r) { send(res, 404, { error: `${name} is not in the cloud` }); return; }
    const of = r.headers['x-amz-meta-game'];
    if (!file && await newerOf({ metadata: { game: of } })) { r.destroy(); refuseNewer(res, { metadata: { game: of } }); return; }
    res.writeHead(200, { 'Content-Type': 'application/gzip', 'Content-Length': r.headers['content-length'], ETag: r.headers.etag,
      'X-Raw-Size': r.headers['x-amz-meta-raw-size'] ?? '', 'X-Saved': r.headers['x-amz-meta-saved'] ?? '',
      'X-Save-SHA256': shaOf(r.headers['x-amz-meta-sha256']) ?? '', 'Cache-Control': 'no-store' });
    r.pipe(res);
  }

  // The data sets of an account: zips of the 20 database files (datasets.js), metadata raw-size and saved.
  async function dataSets(req, res, user, path, method, url) {
    if (path === '/api/datasets') {
      if (method !== 'GET') { send(res, 405, { error: 'GET only' }); return; }
      const objects = (await s3.list(`sets/${user.sub}/`)).filter((o) => o.key.endsWith('.zip'));
      const sets = (await Promise.all(objects.map(async (o) => {
        const name = unb64u(o.key.slice(o.key.lastIndexOf('/') + 1, -4)), h = await s3.head(o.key);
        return h && validSetName(name) ? { name, etag: h.etag, size: h.size, rawSize: Number(h.metadata['raw-size']) || null, saved: Number(h.metadata.saved) || null } : null;
      }))).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
      send(res, 200, { sets, maxSets, store: await theStore() });
      return;
    }
    let name;
    try { name = decodeURIComponent(path.slice('/api/datasets/'.length)); } catch { name = null; }
    if (!validSetName(name)) { req.resume(); send(res, 400, { error: 'not a data set name' }); return; }
    const key = setKey(user.sub, name);
    if (url.searchParams.has('direct')) return directSet(req, res, user, name, key, url.searchParams.get('direct'), method);
    if (method === 'GET') {
      const r = await s3.get(key);
      if (!r) { send(res, 404, { error: `${name} is not in the cloud` }); return; }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': r.headers['content-length'], ETag: r.headers.etag,
        'X-Saved': r.headers['x-amz-meta-saved'] ?? '', 'Cache-Control': 'no-store' });
      r.pipe(res);
      return;
    }
    if (method === 'DELETE') { await s3.delete(key); send(res, 204); return; }
    if (method !== 'PUT') { send(res, 405, { error: 'GET, PUT or DELETE' }); return; }
    if (Number(req.headers['content-length']) > MAX_SET_ZIP) { req.resume(); send(res, 413, { error: `a data set may be ${MAX_SET_ZIP >> 20} MB at most, zipped` }); return; }
    const free = hold(req, res, MAX_SET_ZIP);
    if (!free) return;
    try { await storeSet(req, res, user, name, key); } finally { free(); }
  }

  async function storeSet(req, res, user, name, key) {
    const body = await readBody(req, MAX_SET_ZIP);
    const { why, rawSize } = inspectSetZip(body);
    if (why) { send(res, 422, { error: `${name} was not stored: ${why}` }); return; }
    const current = await s3.head(key), base = req.headers['x-base-etag'];
    if (base !== undefined && (base === 'none' ? current !== null : current?.etag !== base)) { send(res, 409, { error: 'changed' }); return; }
    if (!current && (await s3.list(`sets/${user.sub}/`)).length >= maxSets) {
      send(res, 507, { error: `the cloud holds ${maxSets} data sets at most: remove one first` });
      return;
    }
    const savedAt = Number(req.headers['x-save-time']);
    const saved = Number.isFinite(savedAt) && savedAt > 0 ? Math.floor(savedAt) : Date.now();
    const etag = await s3.put(key, body, { type: 'application/zip', metadata: { 'raw-size': rawSize, saved } });
    send(res, 200, { name, etag, size: body.length, rawSize, saved });
  }

  // The tactics of an account (tacticsync.js): one record, tactics/<sub>.json, { tactics: [{ name, data (base64),
  // mtime }], removed: { name: time } }, written only over the version the page last read (x-base-etag; 409 else), so
  // two devices merge instead of writing over each other.
  const tacticsKey = (sub) => `tactics/${sub}.json`;
  async function tactics(req, res, user, method) {
    const key = tacticsKey(user.sub);
    if (method === 'GET') {
      const r = await s3.get(key);
      if (!r) { send(res, 200, { tactics: [], removed: {}, etag: null, maxTactics: MAX_TACTICS }); return; }
      const chunks = [];
      for await (const c of r) chunks.push(c);
      // A damaged record (review C173): an error that names it, never an empty list (a member's sync would merge over
      // it and write it away). The record stays as it is.
      let kept;
      try { kept = JSON.parse(Buffer.concat(chunks).toString()); } catch (err) {
        log(`cloud: account ${user.sub}: its tactics record could not be read (${err.message})`);
        send(res, 500, { error: 'the cloud\'s tactics could not be read' });
        return;
      }
      send(res, 200, { tactics: kept.tactics ?? [], removed: kept.removed ?? {}, etag: r.headers.etag, maxTactics: MAX_TACTICS });
      return;
    }
    if (method !== 'PUT') { req.resume(); send(res, 405, { error: 'GET or PUT' }); return; }
    let body;
    try { body = JSON.parse((await readBody(req, (MAX_TACTICS + 1) * (MAX_TACTIC * 2) + (1 << 20))).toString()); }
    catch (err) { send(res, err.status === 413 ? 413 : 400, { error: err.status === 413 ? 'too many tactics' : 'not JSON' }); return; }
    const list = Array.isArray(body?.tactics) ? body.tactics : null, removed = body?.removed;
    if (!list || typeof removed !== 'object' || removed === null || Array.isArray(removed)) { send(res, 400, { error: 'tactics and removed, please' }); return; }
    if (list.length > MAX_TACTICS) { send(res, 413, { error: `the cloud keeps ${MAX_TACTICS} tactics at most` }); return; }
    const clean = [];
    for (const t of list) {
      const data = typeof t?.data === 'string' ? Buffer.from(t.data, 'base64') : null;
      if (!data || !validTactic(t?.name, data.length) || !(Number(t.mtime) > 0)) {
        send(res, 422, { error: `${String(t?.name).slice(0, 100)} is not a tactic the cloud keeps` });
        return;
      }
      clean.push({ name: t.name, data: data.toString('base64'), mtime: Math.floor(Number(t.mtime)) });
    }
    // The removals kept are the newest of the last 400 days (pruneRemoved, as the page prunes them before it compares).
    const gone = pruneRemoved(Object.fromEntries(Object.entries(removed).filter(([n, at]) => validTactic(n, 1) && Number(at) > 0)
      .map(([n, at]) => [n, Math.floor(Number(at))])));
    const current = await s3.head(key), base = req.headers['x-base-etag'];
    if (base === undefined || (base === 'none' ? current !== null : current?.etag !== base)) { send(res, 409, { error: 'changed' }); return; }
    const etag = await s3.put(key, Buffer.from(JSON.stringify({ tactics: clean, removed: gone })), { type: 'application/json' });
    send(res, 200, { etag });
  }

  // The year ledger of an account (yearledger.js, yearbook.js): one record, yearledger/<sub>.json, { ledger }, the
  // seasons the page has seen with the day it first saw each; written only over the version the page last read
  // (x-base-etag; 409 else), so two devices merge (the earliest day wins) instead of writing over each other. Checked
  // and cut to its limits (cleanLedger) before it is kept.
  const ledgerKey = (sub) => `yearledger/${sub}.json`;
  // Each request names the account the page means (x-cm-account, /api/me user.id): a page that has not seen a switch of
  // account in another tab (its cookie is the other account's now) is refused, and never writes its ledger there.
  async function yearLedger(req, res, user, method) {
    const key = ledgerKey(user.sub);
    if (method === 'GET') {
      const r = await s3.get(key);
      if (!r) { send(res, 200, { ledger: null, etag: null, account: accountId(user.sub) }); return; }
      const chunks = [];
      for await (const c of r) chunks.push(c);
      let ledger = null;
      try { ledger = cleanLedger(JSON.parse(Buffer.concat(chunks).toString()).ledger); } catch { /* unreadable: the page writes it again */ }
      send(res, 200, { ledger, etag: r.headers.etag, account: accountId(user.sub) });
      return;
    }
    if (method !== 'PUT') { req.resume(); send(res, 405, { error: 'GET or PUT' }); return; }
    if (req.headers['x-cm-account'] !== accountId(user.sub)) { req.resume(); send(res, 403, { error: 'another account' }); return; }
    let ledger;
    try { ledger = cleanLedger(JSON.parse((await readBody(req, MAX_LEDGER)).toString()).ledger); }
    catch (err) { send(res, err.status === 413 ? 413 : 400, { error: err.status === 413 ? 'the year ledger is too big' : 'not a year ledger' }); return; }
    // Written by the store only over that version (If-Match), or only while there is none (If-None-Match: *): two devices
    // on the same version cannot both write (the owner's ask of 10 December 2026); the other gets 409 and merges again.
    const base = req.headers['x-base-etag'];
    if (base === undefined) { send(res, 409, { error: 'changed' }); return; }
    const etag = await s3.put(key, Buffer.from(JSON.stringify({ ledger })), { type: 'application/json', ...(base === 'none' ? { ifAbsent: true } : { ifMatch: base }) });
    if (!etag) { send(res, 409, { error: 'changed' }); return; }
    send(res, 200, { etag });
  }

  // An account's files in the cloud: its saves (and their notes), data sets, tactics, background pictures (backgrounds.mjs) and unfinished
  // uploads (the account stays). The draw calls it two weeks after a prize that brought them (draw.mjs).
  // A 30-day backup of every deletion of an account's cloud files (the owner, 13 December 2026): the files are copied on the
  // store (the bytes do not come here) to backup/<id>/<deleted at>/<their own keys>, then deleted. Nothing of the page, the sync
  // or the account's API lists backup/. purgeBackups (hourly, server.mjs) removes a backup 30 days after it was made; an admin
  // lists and restores them (backupsOf, restoreBackup; the admin page). The account's own deletion (backup: false) is immediate.
  const BACKUP_DAYS = 30;
  const bkStamp = (t) => new Date(t).toISOString().replace(/[:.]/g, '-');
  const bkTime = (stamp) => Date.parse(stamp.replace(/^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/, '$1:$2:$3.$4Z'));
  async function dropCloudFiles(sub, { backup = true } = {}) {
    if (backup) {
      const keep = [];
      for (const p of [`saves/${sub}/`, `sets/${sub}/`, `backgrounds/users/${sub}/`]) for (const o of await s3.list(p)) keep.push(o.key);
      for (const k of [tacticsKey(sub), ledgerKey(sub)]) if (await s3.head(k).catch(() => null)) keep.push(k);
      const stamp = bkStamp(Date.now());
      for (const k of keep) await s3.copy(k, `backup/${sub}/${stamp}/${k}`);     // all copied before any is deleted
      for (const k of keep) await s3.delete(k);
    } else {
      for (const o of await s3.list(`saves/${sub}/`)) await s3.delete(o.key);
      for (const o of await s3.list(`sets/${sub}/`)) await s3.delete(o.key);
      for (const o of await s3.list(`backgrounds/users/${sub}/`)) await s3.delete(o.key);
      await s3.delete(tacticsKey(sub));
      await s3.delete(ledgerKey(sub));
    }
    for (const o of await s3.list(`incoming/${sub}/`)) await s3.delete(o.key);      // temporary uploads: no backup
    for (const o of await s3.list(`unsent/${sub}/`)) await s3.delete(o.key);
    log(`cloud: account ${sub}: its cloud files deleted${backup ? ' (kept 30 days in the backup)' : ''}`);
  }
  // Every backup of an account goes (Delete Account: a real erasure, so the backups of earlier deletions go with the account).
  // The prefix ends in a slash: backup/7/ is not backup/70/. A failed delete throws: the account is not reported deleted.
  async function eraseBackups(sub) {
    for (const o of await s3.list(`backup/${sub}/`)) await s3.delete(o.key);
  }
  // The backups of an account, newest first: [{ at, files, bytes }] (at: the stamp of the move).
  async function backupsOf(sub) {
    const by = new Map();
    for (const o of await s3.list(`backup/${sub}/`)) {
      const stamp = o.key.slice(`backup/${sub}/`.length).split('/')[0];
      const e = by.get(stamp) ?? { at: stamp, files: 0, bytes: 0 };
      e.files++; e.bytes += o.size;
      by.set(stamp, e);
    }
    return [...by.values()].sort((x, y) => (x.at < y.at ? 1 : -1));
  }
  // Back to the account, each under its own key; one that exists again is not overwritten. The files restored leave the backup.
  async function restoreBackup(sub, at) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/.test(String(at ?? ''))) throw Object.assign(new Error('no such backup'), { status: 404 });
    // An account that is gone (Delete Account erased it): nothing is written back for it (review C123).
    if (!(await s3.head(accountKey(sub)).catch(() => null))) throw Object.assign(new Error('no such account'), { status: 404 });
    const prefix = `backup/${sub}/${at}/`, objs = await s3.list(prefix);
    if (!objs.length) throw Object.assign(new Error('no such backup'), { status: 404 });
    let restored = 0, skipped = 0;
    for (const o of objs) {
      const key = o.key.slice(prefix.length);
      if (await s3.head(key).catch(() => null)) { skipped++; continue; }
      await s3.copy(o.key, key);
      await s3.delete(o.key);
      restored++;
    }
    log(`cloud: account ${sub}: ${restored} files restored from the backup of ${at}${skipped ? ` (${skipped} left: they exist again)` : ''}`);
    return { restored, skipped };
  }
  // Each hour: a backup 30 days old goes, and every backup of an account that is gone (a deletion made before Delete Account
  // erased them, review C123). The log has the account and a count, no names.
  async function purgeBackups({ now = Date.now() } = {}) {
    const old = new Map(), all = new Map();
    for (const o of await s3.list('backup/')) {
      const [sub, stamp] = o.key.slice('backup/'.length).split('/');
      if (!sub) continue;
      (all.get(sub) ?? all.set(sub, []).get(sub)).push(o.key);
      const t = bkTime(stamp ?? '');
      if (!(now - t >= BACKUP_DAYS * 86400000)) continue;                       // not a date: kept (fail-safe)
      (old.get(sub) ?? old.set(sub, []).get(sub)).push(o.key);
    }
    let purged = 0;
    for (const [sub, list] of all) {
      // The account record is read now; a read that fails keeps the backups (fail-safe), only an absent record erases them.
      const there = await s3.getBuffer(accountKey(sub)).then((b) => Boolean(b), () => true);
      if (there) continue;
      for (const k of list) await s3.delete(k);
      purged += list.length;
      old.delete(sub);
      log(`cloud: backup of ${sub}: ${list.length} files erased (the account is gone)`);
    }
    for (const [sub, list] of old) {
      for (const k of list) await s3.delete(k);
      purged += list.length;
      log(`cloud: backup of ${sub}: ${list.length} files purged (30 days)`);
    }
    // The markers of saves removed on purpose, DELETED_DAYS after they were written (the list's time: one write each).
    let markers = 0;
    for (const o of await s3.list('deleted/')) {
      if (!(now - Date.parse(o.modified) >= DELETED_DAYS * 86400000)) continue;     // not a date: kept
      await s3.delete(o.key).catch(() => {});
      markers++;
    }
    if (markers) log(`cloud: ${markers} markers of deleted saves purged (${DELETED_DAYS} days)`);
    return { purged, markers };
  }

  async function deleteAccount(req, res, user) {
    // A membership that renews would be paid for an account that is gone: it is canceled first.
    // The membership is Buy Me a Coffee's, kept by its email, not the account's: while it runs (paid until its period's
    // end, after a cancel), it stays, and the next sign-in with that email has its level at once. A player deleted the
    // account twice, signing in again each time, and lost the level he had paid for (7 December 2026). One that is over
    // goes with the account.
    // A renewal may be written while this runs (the owner, 7 December 2026): the record is read with its ETag and
    // removed only at that version (removeMemberAt). A record that changed (a 412, or another ETag at a second read of
    // one that runs) is read again and checked again, before anything of the account goes: a renewal that makes it
    // renew again stops the deletion with the 409.
    const key = memberKey(user.email);
    // Any membership of the email that renews: the top or one beside it (review C120).
    const renews = (m) => [m, ...Object.values(m?.others ?? {})].some((x) => Boolean(x?.on && !x.cancelAt && x.status === 'active'));
    const read = async () => {
      const got = await s3.getWithEtag(key);
      let m = null;
      try { m = got ? settled(JSON.parse(got.body.toString())) : null; } catch { m = null; }
      return { m: m?.email ? m : null, etag: got?.etag ?? null };   // a blank record (no email) is none
    };
    // A record that cannot be read is no "none" (review C57): a membership that renews would be missed, and the account
    // deleted under it. 503, nothing deleted.
    const unread = (err) => {
      log(`cloud: account ${user.sub}: its membership not read (${err.message}): nothing deleted`);
      send(res, 503, { error: 'the account was not deleted: try again in a minute' });
    };
    let cur;
    try { cur = await read(); } catch (err) { unread(err); return; }
    // A membership an admin linked to this account (another email): one that renews would be paid for an account that is
    // gone, as its own would. It stays with its email either way; the link goes with the account.
    let linked;
    try {
      const l = await memberLink(user.sub, true);
      linked = l ? await memberAt(memberKeyOf(l.member), true) : null;
    } catch (err) { unread(err); return; }
    if (renews(linked)) {
      send(res, 409, { error: 'Cancel your Buy Me a Coffee membership first (on Buy Me a Coffee), then delete the account.' });
      return;
    }
    for (let i = 0; ; i++) {
      if (renews(cur.m)) {
        send(res, 409, { error: 'Cancel your Buy Me a Coffee membership first (on Buy Me a Coffee), then delete the account.' });
        return;
      }
      if (!cur.m) break;
      if (i >= 3) { send(res, 503, { error: 'the account was not deleted: your membership is changing right now, try again in a minute' }); return; }
      if (running(cur.m)) {
        // It stays; read once more, in case a renewal came right after the read, and check that one too.
        let again;
        try { again = await read(); } catch (err) { unread(err); return; }
        if (again.etag !== cur.etag) { cur = again; continue; }
        log(`cloud: account ${user.sub} deleted; its membership runs until ${cur.m.until ?? 'its period ends'} and stays with its email`);
        break;
      }
      let removed;
      try { removed = await removeMemberAt(key, cur.etag); } catch (err) {
        log(`cloud: account ${user.sub}: its membership record not removed (${err.message}): nothing deleted`);
        send(res, 503, { error: 'the account was not deleted: try again in a minute' });
        return;
      }
      if (removed) { members.delete(key); break; }
      try { cur = await read(); } catch (err) { unread(err); return; }   // written meanwhile: read again, check again
    }
    await dropCloudFiles(user.sub, { backup: false });        // the player's own request: erased at once, no backup
    await eraseBackups(user.sub);                             // and the backups of earlier deletions (a prize end, cloudend)
    await eraseDeleted(user.sub);                             // and the markers of saves removed on purpose
    await s3.delete(grantKey(user.sub));
    await s3.delete(linkKey(user.sub));
    memberLinks.delete(user.sub);
    await s3.delete(accountKey(user.sub));
    accounts.delete(user.sub);
    setCookie(res, SESSION, null, { secure: secure(req) });
    log(`cloud: account ${user.sub} deleted`);
    try { await onAccountDeleted(user.sub); } catch (err) { log(`cloud: after the deletion of ${user.sub}: ${err.message}`); }
    send(res, 204);
  }

  async function handle(req, res, url) {
    const path = url.pathname, method = req.method;
    if (path === '/api/coffee/webhook' && method === 'POST') return coffeeWebhook(req, res);    // signed by Buy Me a Coffee
    // A change comes only from this site's page: a header that a form or another site cannot send without asking
    // first, and the Origin of this site when the browser names one. The cookies are SameSite=Lax as well.
    if (method !== 'GET' && method !== 'HEAD') {
      const from = req.headers.origin;
      // site: where a page can change the cloud (account.js says so in place of "sign in again").
      if (req.headers['x-cm'] !== '1' || (from && from !== origin(req))) { req.resume(); send(res, 403, { error: 'not from this site', ...(publicUrl ? { site: publicUrl } : {}) }); return; }
    }
    if (path === '/api/me' && method === 'GET') return me(req, res);
    if (path === '/auth/google/start' && method === 'GET') return signInStart(req, res, url);
    if (path === '/auth/google/callback' && method === 'GET') return signInCallback(req, res, url);
    if (path === '/auth/logout' && method === 'POST') { setCookie(res, SESSION, null, { secure: secure(req) }); send(res, 204); return; }

    const user = await liveSession(req);
    if (path === '/api/account/stats' && method === 'POST') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      return setStats(req, res, user);
    }
    if (path === '/api/account/shown' && method === 'POST') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      return setShown(req, res, user);
    }
    if (path === '/api/admin/pretend' && method === 'POST') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      return setPretend(req, res, user);
    }
    if (path === '/api/account/options' && method === 'POST') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      return setOptions(req, res, user);
    }
    if (path === '/api/account' && method === 'DELETE') {
      if (!user) { send(res, 401, { error: 'not signed in' }); return; }
      return deleteAccount(req, res, user);
    }
    // Without Cloud Saves (a membership that ended), the player's own export from Account (?file=1, a GET, no direct
    // link): the tactics and data sets left in the cloud can be read until they go (cloudend.mjs), like the saves. The
    // sync's calls (no file=1) stay refused, so a page without Cloud Saves never syncs, writes or removes them.
    const exportOnly = method === 'GET' && url.searchParams.get('file') === '1' && !url.searchParams.has('direct');
    if (path === '/api/tactics') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      if (!exportOnly && !(await hasCloud(user))) { req.resume(); send(res, 403, { error: 'cloud saves are not on this account\'s plan' }); return; }
      return tactics(req, res, user, method);
    }
    if (path === '/api/yearledger') {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      if (!(await hasCloud(user))) { req.resume(); send(res, 403, { error: 'cloud saves are not on this account\'s plan' }); return; }
      return yearLedger(req, res, user, method);
    }
    if (path === '/api/datasets' || path.startsWith('/api/datasets/')) {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      if (!exportOnly && !(await hasCloud(user))) { req.resume(); send(res, 403, { error: 'cloud saves are not on this account\'s plan' }); return; }
      return dataSets(req, res, user, path, method, url);
    }
    if (path === '/api/saves' || path === '/api/saves/' || path.startsWith('/api/saves/')) {
      if (!user) { req.resume(); send(res, 401, { error: 'not signed in' }); return; }
      // Without Cloud Saves (a membership that ended): the account's own saves left in the cloud can still be listed and
      // downloaded until they go (cloudend.mjs), read only: no upload, no deletion, no sync.
      const readOnly = method === 'GET' && (!url.searchParams.has('direct') || url.searchParams.get('direct') === 'get');
      if (!readOnly && !(await hasCloud(user))) { req.resume(); send(res, 403, { error: 'cloud saves are not on this account\'s plan' }); return; }
      // A sync call of a page of another release (PAGES_BEFORE_RELEASE_HEADER): 409 reload, before any work. Not the
      // player's own download to a file (?file=1), nor the note of a save not in the cloud yet (?unsent): no sync.
      const noSync = url.searchParams.get('file') === '1' || (url.searchParams.has('unsent') && method === 'POST');
      // An account without Cloud Saves only reads what is left (its own downloads): nothing to pause.
      if (game && !noSync && tabGameOf(req) !== game && (!readOnly || await hasCloud(user))) {
        req.resume();
        send(res, 409, { error: 'reload', game, tab: tabGameOf(req) });
        return;
      }
      if (path === '/api/saves') {
        if (method !== 'GET') { send(res, 405, { error: 'GET only' }); return; }
        const saves = await listSaves(user);
        send(res, 200, { saves, unsent: await listNotes(user, saves), deleted: await listDeleted(user.sub), maxSaves, maxPacked, maxRaw, store: await theStore() });
        return;
      }
      let name;
      try { name = decodeURIComponent(path.slice('/api/saves/'.length)); } catch { name = null; }
      if (!validSaveName(name)) { req.resume(); send(res, 400, { error: 'not a save name' }); return; }
      if (url.searchParams.has('unsent') && method === 'POST') return writeNote(req, res, user, name);
      if (url.searchParams.has('direct')) return directSave(req, res, user, name, url.searchParams.get('direct'), method);
      if (method === 'GET') return getSave(res, user, name, url.searchParams.get('file') === '1');
      if (method === 'PUT') return putSave(req, res, user, name);
      // ?deleted=1: Saved games' Delete (the save goes everywhere), not "Remove from the cloud" (it stays in that browser):
      // only then a marker (review C142).
      if (method === 'DELETE') {
        await s3.delete(saveKey(user.sub, name));
        if (url.searchParams.get('deleted') === '1') await markDeleted(user.sub, name);
        send(res, 204);
        return;
      }
      send(res, 405, { error: 'GET, PUT or DELETE' });
      return;
    }
    send(res, 404, { error: 'not found' });
  }

  return {
    // The account signed in on this request ({ sub, email, name }), or null: statistics and the admin page.
    userOf: (req) => sessionOf(req),
    // The same, only while the account is there (liveSession): for a request that writes for the account.
    liveUserOf: (req) => liveSession(req),
    // Whether the account's record is there now (a fresh read): a write that ran beside a deletion checks it after.
    hasAccount: async (sub) => Boolean(await account(sub, true)),
    // Resolves once the store's CORS rules are set, or found not to be: whether the page may go to the store directly.
    directReady: directReady.then(() => direct),
    // Whether pages go straight to the store now (a later check may turn it on), and the address their links name
    // (null: the configured one).
    isDirect: () => direct,
    linkName: () => linkName,
    // A link of the store at that address (a sent report's save, stats.mjs).
    presign: (method, key, opts) => links.presign(method, key, opts),
    reportSave,
    planOf,
    planOfSub,
    plansOf,
    give,
    linkMember,
    accounts: allAccounts,
    sweepMembers,                                  // review C52 (tests)
    deleteHonoursIfMatch,                          // tests
    dropCloudFiles, backupsOf, restoreBackup, purgeBackups, eraseBackups, eraseDeleted,
    statsOf,
    memberships,
    async handle(req, res, url) {
      try {
        await handle(req, res, url);
      } catch (err) {
        if (res.headersSent) { res.destroy(err); return; }
        if (err.status === 413) { send(res, 413, { error: url.pathname.startsWith('/api/datasets') ? `a data set may be ${MAX_SET_ZIP >> 20} MB at most, zipped` : tooPacked }); return; }
        log(`cloud: ${req.method} ${url.pathname}: ${err.message}`);
        send(res, err instanceof S3Error || err.code === 'ECONNREFUSED' || /S3/.test(err.message) ? 502 : 500,
          { error: err instanceof S3Error ? 'the cloud store did not take the request: try again later' : 'the server failed: try again later' });
      }
    },
  };
}

// The other addresses of a Tigris bucket for the pages' links, in the order they are tried after the configured one:
// t3.storage.dev (Tigris's canonical endpoint) with the bucket in the host, then in the path, then
// fly.storage.tigris.dev (which `fly storage create` sets) the other way round from the configured one. Each is
// { s3, name }; none for any other store. All reach the same bucket with the same key (docs.fly.io/tigris).
const T3 = 'https://t3.storage.dev', FLY_TIGRIS = 'https://fly.storage.tigris.dev';
export function linkStoresOf(env = process.env) {
  const now = String(env.AWS_ENDPOINT_URL_S3 ?? '').replace(/\/+$/, '');
  if (now !== T3 && now !== FLY_TIGRIS) return [];
  const path = env.CM_S3_PATH_STYLE === '1';
  const ways = [[T3, false], [T3, true], [FLY_TIGRIS, false], [FLY_TIGRIS, true]].filter(([e, p]) => !(e === now && p === path));
  return ways.map(([endpoint, p]) => ({
    s3: s3FromEnv({ ...env, AWS_ENDPOINT_URL_S3: endpoint, CM_S3_PATH_STYLE: p ? '1' : '0' }),
    name: `${endpoint}${p ? ', the bucket in the path' : ''}`,
  })).filter((w) => w.s3);
}

// The origins the bucket's CORS rules let in: CM_CORS_ORIGINS (comma separated), else CM_PUBLIC_URL and the app's
// fly.dev address (FLY_APP_NAME, which Fly sets), else any (a link of presign is the key to its one object anyway).
export function corsOrigins(env = process.env) {
  const named = env.CM_CORS_ORIGINS ? env.CM_CORS_ORIGINS.split(',') : [env.CM_PUBLIC_URL, env.FLY_APP_NAME && `https://${env.FLY_APP_NAME}.fly.dev`];
  const list = [...new Set(named.map((o) => (o ?? '').trim().replace(/\/+$/, '')).filter(Boolean))];
  return list.length ? list : ['*'];
}

// The cloud of the environment, or null and the settings that are missing.
// isAdmin(email): whether the account may open the admin page (server.mjs: CM_ADMIN_EMAILS).
export function cloudFromEnv(env = process.env, log, { onAccountDeleted, onMemberStarts, onAccountCreated, beforeAccountCreated, isAdmin, early = null, game = null, preview = null, move = null,
  christmas = null, pretendOn = false, christmasLive = true } = {}) {
  const missing = [];
  for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'CM_SESSION_SECRET', 'AWS_ENDPOINT_URL_S3', 'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY', 'BUCKET_NAME']) if (!env[k]) missing.push(k);
  if (env.CM_SESSION_SECRET && env.CM_SESSION_SECRET.length < 32) missing.push('CM_SESSION_SECRET (32 characters or more)');
  if (missing.length) return { cloud: null, missing };
  const cloud = createCloud({
    s3: s3FromEnv(env), clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET, sessionSecret: env.CM_SESSION_SECRET,
    publicUrl: env.CM_PUBLIC_URL ? env.CM_PUBLIC_URL.replace(/\/+$/, '') : null,
    cloudFor: env.CM_CLOUD_FOR === 'everyone' ? 'everyone' : 'listed', cloudUsers: (env.CM_CLOUD_USERS ?? '').split(','),
    upgradeUrl: env.CM_UPGRADE_URL || null, maxSaves: Number(env.CM_CLOUD_MAX_SAVES) || 30, maxSets: Number(env.CM_CLOUD_MAX_SETS) || 5, log,
    maxPacked: (Number(env.CM_CLOUD_MAX_PACKED_MB) || MAX_GZ >> 20) << 20, maxRaw: (Number(env.CM_CLOUD_MAX_RAW_MB) || MAX_RAW >> 20) << 20,
    price: env.CM_PRICE || '$5 a month', coffee: coffeeFromEnv(env), onAccountDeleted, onMemberStarts, onAccountCreated, beforeAccountCreated, isAdmin, early,
    uploadBudget: (Number(env.CM_UPLOAD_BUDGET_MB) || 160) << 20,
    // Direct to the store (createCloud, "direct"): off with CM_DIRECT=off; on without setting the rules with CM_DIRECT=on
    // (they were set in the store's console). The bucket's CORS rules let in the site's own addresses: CM_PUBLIC_URL
    // and the app's fly.dev address, or CM_CORS_ORIGINS (comma separated) in their place.
    direct: env.CM_DIRECT === 'off' ? false : env.CM_DIRECT === 'on' ? 'given' : true,
    origins: corsOrigins(env),
    linkStores: linkStoresOf(env),
    game, preview, move, christmas, pretendOn, christmasLive,
  });
  return { cloud, missing };
}

// Buy Me a Coffee's settings, or null (no membership on sale): BMC_WEBHOOK_SECRET, the webhook's signing secret, and
// the membership page, BMC_MEMBERSHIP_URL or else CM_COFFEE_URL's /membership. CM_LEVELS (comma separated): the
// level names or ids, lowest to highest, that are Supporter, Squad Player and Club Legend (levels.mjs); the older
// BMC_CLOUD_LEVELS alone still works.
export function coffeeFromEnv(env = process.env) {
  const page = (env.CM_COFFEE_URL ?? '').trim().replace(/\/+$/, '');
  const url = (env.BMC_MEMBERSHIP_URL ?? '').trim() || (page ? `${page}/membership` : '');
  if (!env.BMC_WEBHOOK_SECRET || !/^https:\/\//.test(url)) return null;
  return { secret: env.BMC_WEBHOOK_SECRET, url, levels: levelsFromEnv(env) };
}
