// The account and the cloud saves on the page (web/README.md, "Cloud saves"). The server (cloud.mjs) signs in with
// Google and keeps the saves of an account in its store; this file shows the account, and keeps the saves of the user
// folder and the cloud the same:
//
// - Before the game starts, the saves made on other devices come into the user folder, so Load Game lists them.
// - After each save, the new or changed save goes up.
// - A save changed on both sides since they were last the same (two devices at once) is kept twice, nothing is lost:
//   the other device's version under "<name> (other device).sav", this device's under its own name, in both places.
// - A save removed from the cloud (in Saved games) stays in this browser and does not go up again, unless it changes.
// - While the game runs, a save of the user folder is never replaced from the cloud: only new ones come in.
//
// What was last the same is kept in the user folder itself (.cloud-sync.json): per save, the cloud's ETag and the size
// and time of the local file at that moment, with its fingerprint (sha, the SHA-256 of its bytes) when known; and the
// fingerprints worked out for the local files (prints: name -> { size, mtime, sha }), so each version is read once.
import { openModal } from './modal.js';
import { SAVE_DIR, heldInCloud, listSaves, ownerOfCopy, readBlobNow, removeOrphanCopies, saveName, storeSaveStream, storedFirst } from './saves.js';
import { downDirect, upDirect } from './direct.js';
import { fingerprint } from './sha256.js';
import { setPretend } from './christmas.js';
import { toDisk } from './disk.js';
import { writeZip } from './zip.js';
import { language, onLanguage, priceText, t, tn } from './i18n.js';

const STATE = `${SAVE_DIR}/.cloud-sync.json`;
const CHANGE = { 'x-cm': '1' };                   // what the server wants on a change (cloud.mjs)
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const at = (name) => `/api/saves/${encodeURIComponent(name)}`;
// Dates in the page's language, or the browser's own format when the page is in English.
const dateLocale = () => (language() === 'en' ? undefined : language());
const when = (time) => new Date(time).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });

// The account as the server sees it: { auth: false } (no accounts on this server), { auth: true, user: null } (signed
// out), or the user; null when the server could not be asked (no connection).
export async function fetchMe(timeoutMs = 8000) {
  try {
    const r = await fetch('/api/me', { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

const PAUSES = [3000, 10000];   // the pauses before a request of the cloud saves is tried again
// A save packed for the cloud, and a cloud save unpacked: through a file on the browser's disk (disk.js), not whole in the
// page's memory. { blob, done, onDisk }; done() once the bytes are kept elsewhere.
const gzip = (blob) => toDisk(blob.stream().pipeThrough(new CompressionStream('gzip')));

// Cloud saves that this device does not bring down by itself: the last try closed the tab (an iPhone, 18 November 2026:
// iOS closed it while a 446 MB save came at the start, and again at each start after). The next start leaves such a
// save in the cloud (loader.js, from the sudden-stop mark of lastvisit.js), and the Account dialog has it with "Get it
// here". { name: since (ms) } in localStorage, for this browser.
const KEPT_KEY = 'cm0102-cloud-kept';
// The names (lower case) the sync file of this browser knows as saves of the cloud, kept or lost from it: a visit of an
// account with no Cloud Saves runs no sync, but the older copies of those saves still stay (saves.js removeOrphanCopies).
export function syncedNames(FS) {
  try {
    const s = JSON.parse(FS.readFile(STATE, { encoding: 'utf8' }));
    return new Set([...Object.entries(s.saves ?? {}).filter(([, e]) => heldInCloud(e)).map(([n]) => n), ...Object.keys(s.lost ?? {})].map((n) => n.toLowerCase()));
  } catch { return new Set(); }
}
// The start's tidy-up of older copies (loader.js), after the cloud sync. A copy goes when its save is not here and the cloud
// does not keep it: neither held nor lost (syncedNames, cloud.keeps). A lost save's copies stay (a store wipe, a drop, an
// error never counts as a deletion), except those made before a marker of the player's own Delete of that save on another
// device (state.deleted, from the list's deleted; cloud.mjs markDeleted). A save the cloud holds keeps every copy. Never
// throws: an exception here would leave the game loading for ever; it is logged, and nothing more is removed. { n, bytes }.
export function tidyCopies(FS, { cloud = null, all = false, log = () => {} } = {}) {
  let gone = { n: 0, bytes: 0 };
  try {
    let s = {};
    try { s = JSON.parse(FS.readFile(STATE, { encoding: 'utf8' })) ?? {}; } catch { /* no sync file */ }
    const lower = (o, keep = () => true) => new Map(Object.entries(o ?? {}).filter(([, e]) => keep(e)).map(([n, e]) => [n.toLowerCase(), e]));
    const held = lower(s.saves, heldInCloud), lost = lower(s.lost), marks = lower(s.deleted);
    const keep = (name, f) => {
      const low = name.toLowerCase();
      if (held.has(low) || cloud?.holds?.(name)) return true;
      if (!lost.has(low) && !cloud?.keeps(name)) return false;
      const at = marks.get(low) ?? cloud?.deletedAt?.(name);
      return !(at > +f.mtime);                         // no marker, or the copy is newer than the removal: it stays
    };
    gone = removeOrphanCopies(FS, { inCloud: keep, log, all });
  } catch (e) { log(`page: older copies not tidied: ${e?.message ?? e}`); }
  try { cloud?.forgetLost(listSaves(FS).backups.map((f) => ownerOfCopy(f.name)).filter(Boolean)); }
  catch (e) { log(`page: cloud saves: the names of lost saves not tidied: ${e?.message ?? e}`); }
  return gone;
}

export function keptInCloud() { try { return JSON.parse(localStorage.getItem(KEPT_KEY) ?? '{}') ?? {}; } catch { return {}; } }
export function keepInCloud(name, on = true) {
  const k = keptInCloud();
  if (on) k[name] = Date.now(); else delete k[name];
  try { localStorage.setItem(KEPT_KEY, JSON.stringify(k)); } catch { /* not kept: it comes down as before */ }
}

// A cloud save downloaded as the .sav file the game reads, unpacked as it comes (file=1: a save this site holds, of a
// newer release or a withdrawn preview, goes too; review C29). Resolves to its size in bytes; throws on a failure.
export async function downloadCloudSave(name) {
  const r = await fetch(`/api/saves/${encodeURIComponent(name)}?file=1`, { cache: 'no-store', credentials: 'same-origin' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const blob = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  return blob.size;
}
// A name for the game played on the main site when the cloud holds a save of the same name from the preview (a newer
// release), free among the names taken (lower case).
export function mainSiteName(name, taken) {
  return saveName(`${name.slice(0, -4)} (main site).sav`, taken);
}
// A name for the other device's version of name, free among the names taken (lower case).
export function otherDeviceName(name, taken) {
  return saveName(`${name.slice(0, -4)} (other device).sav`, taken);
}

// A large save goes up at most every BIG_EVERY_MS, and when the tab is left (force): a player who saves a game of
// 690 MB every few game days would otherwise send it again at each save (about 300 MB packed, minutes on a home
// connection), and the sync of the others would wait behind it. Its first upload goes at once. Not on an iPhone, an
// iPad or an Android phone (hold: false): they stop a page seconds after it is left, before a large upload is done, so
// the save waited and the other device played the older copy (docs/research/2026-12-06-cloud-save-copies.md).
export const BIG_SAVE = 100 << 20;
export const BIG_EVERY_MS = 10 * 60000;

// The plan of one sync: what to do with each save, from the local files, the cloud's list and the state. A save changed
// both here and in the cloud: the one here goes up over the cloud's when it is the newer (its time against the cloud's
// saved); else both are kept, the cloud's as "… (other device)".
// local: Map name -> { size, mtime, sha }, cloud: Map name -> { etag, rawSize, saved, sha }, state: name -> { etag, size,
// mtime, sha, removed, upAt, sending }. held: the large saves that wait (BIG_EVERY_MS). Each job has why, for the log.
//
// sha: the fingerprint of a save, the SHA-256 of its bytes (hex). The cloud keeps it with each save sent since
// December 2026 (metadata, beside raw-size and saved); here it is known for a version once worked out (fingerprints).
// Two versions with fingerprints are the same save exactly when the fingerprints are equal, whatever their times: a
// save sent again, or brought down and saved at another time, is never kept twice. Without a fingerprint on either side,
// the length and the save time decide, as before.
//
// A cloud copy that this device sent itself is not a change made elsewhere: an upload can go through after its tab
// closed (a save sent when the tab is left), and the page then never records its etag. The next start took the cloud's
// new etag for another device's save and brought it down as "… (other device)", at every reload (an iPhone, 21 November
// 2026). The copy is this device's when it is the file here, or the version this device was sending (state.sending,
// written before an upload starts).
//
// The cloud's version that is already here under another name (the "… (other device)" copy of an earlier sync that was
// cut before both versions went up) is not brought down again: the save here goes up over it (docs/research/
// 2026-12-06-cloud-save-copies.md: each cut sync made one more "(other device) (2)").
//
// A cloud save of a newer release (newer: made on the Club Legends preview, preview.mjs) is never brought here and never
// sent over: the engine here would read it wrong. A save here of the same name that changed (the game played here) is
// set aside before the game starts (replace): renamed "<name> (main site).sav" and sent under that name ('aside'), so
// both games stay. While the game runs it waits. Once this site runs that release, the cloud's save is like any other.
// unreadable: the saves here that the browser can no longer read (vault.js, unreadable: name -> { size, mtime }). Not in
// local, but their records stay, and the failure may pass (review C45).
export function planSync(local, cloud, state, { replace = true, now = Date.now(), force = false, hold = true, unreadable = new Map() } = {}) {
  const jobs = [], settle = {}, forget = [], held = [];
  const record = (etag, l, sha = l.sha) => (sha ? { etag, size: l.size, mtime: l.mtime, sha } : { etag, size: l.size, mtime: l.mtime });
  for (const name of new Set([...local.keys(), ...cloud.keys(), ...Object.keys(state)])) {
    const l = local.get(name), c = cloud.get(name), e = state[name];
    const localChanged = Boolean(l) && (!e || e.size !== l.size || e.mtime !== l.mtime);
    // v is the cloud's version: by fingerprints when both have one, else the same length and the same save time to the
    // millisecond (the upload names the file's own mtime as saved).
    const isCopyOf = (v) => {
      if (!v || !c) return false;
      if (v.sha && c.sha) return v.sha === c.sha;
      return c.rawSize === v.size && c.saved === v.mtime;
    };
    // The cloud's version already kept here as one of this save's "… (other device)" copies.
    const copies = `${name.slice(0, -4)} (other device)`.toLowerCase();
    const keptAs = () => [...local].find(([n, v]) => n.toLowerCase().startsWith(copies) && isCopyOf(v))?.[0] ?? null;
    if (!l && !c) { forget.push(name); continue; }
    if (c?.newer) {                                               // made on the preview: it stays in the cloud
      if (l && (!e || localChanged) && replace) jobs.push({ do: 'aside', name, why: `the cloud's is of a newer release (${c.game}): the save here goes up as another save` });
      continue;
    }
    if (!c) {                                                     // only here
      // removed from the cloud: in Saved games (removed), on another device (it had a cloud copy: etag), or too large
      // for it. A save never sent (a kept copy whose first upload was cut: etag null) goes up.
      if (e && !localChanged && (e.removed || e.tooBig || e.etag)) { if (!e.removed) settle[name] = { ...e, removed: true }; continue; }
      jobs.push({ do: 'up', name, base: 'none', why: 'only here' });
      continue;
    }
    // A save here that the browser cannot read now: the cloud's replaces it only when the record is the version the cloud
    // has (the state's size and time); else the cloud's comes in beside it as "… (other device)" (copy), once, and the
    // record stays: it may read again, with play that did not go up.
    const u = !l ? unreadable.get(name) : null;
    if (u && !(e && e.size === u.size && e.mtime === u.mtime)) {
      if (!keptAs()) jobs.push({ do: 'copy', name, why: 'cannot be read here, and the one here may be newer than the cloud\'s: the cloud\'s comes in beside it' });
      continue;
    }
    if (!l) { jobs.push({ do: 'down', name, why: 'only in the cloud' }); continue; }        // a new save from elsewhere
    if (!e) {
      // Both, never synced here (the first sign-in on a device with a copy): the same save by fingerprints, else when its
      // length and time agree.
      const same = l.sha && c.sha ? l.sha === c.sha : c.rawSize === l.size && Math.abs((c.saved ?? 0) - l.mtime) < 2000;
      if (same) settle[name] = record(c.etag, l, l.sha ?? c.sha);
      else if (l.mtime > (c.saved ?? 0)) jobs.push({ do: 'up', name, base: c.etag, why: 'here and in the cloud, never synced on this device; the save here is the newer' });
      else if (keptAs()) jobs.push({ do: 'up', name, base: c.etag, why: `here and in the cloud, never synced on this device; the cloud's is kept here already as ${keptAs()}` });
      else jobs.push({ do: 'both', name, cloud: c, why: 'here and in the cloud, never synced on this device; the cloud\'s is the newer' });
      continue;
    }
    // The cloud's etag changed but not its bytes (the same save sent again): not a change made elsewhere.
    const resent = c.etag !== e.etag && Boolean(c.sha && e.sha) && c.sha === e.sha;
    if (resent) settle[name] = { ...e, etag: c.etag };
    const cloudChanged = c.etag !== e.etag && !resent;
    if (cloudChanged && isCopyOf(l)) { settle[name] = record(c.etag, l, l.sha ?? c.sha); continue; }
    if (cloudChanged && isCopyOf(e.sending)) {                    // this device's upload; the save here changed since
      jobs.push({ do: 'up', name, base: c.etag, why: 'changed here since this device sent the cloud\'s copy' });
      continue;
    }
    if (!localChanged && !cloudChanged) continue;
    if (!localChanged) { if (replace) jobs.push({ do: 'down', name, why: 'changed in the cloud, not here' }); continue; }
    if (!cloudChanged) {
      if (!force && hold && l.size >= BIG_SAVE && e.upAt && now >= e.upAt && now - e.upAt < BIG_EVERY_MS) { held.push(name); continue; }
      jobs.push({ do: 'up', name, base: c.etag, why: resent ? 'changed here (the cloud has the same bytes under a new etag)' : 'changed here' });
      continue;
    }
    // Changed on both sides: the newer save wins when it is the one here (it goes up over the cloud's; the store keeps
    // the cloud's earlier versions). When the cloud's is the newer, both are kept, so the game played here is not lost;
    // unless the cloud's is here already as a kept copy.
    if (l.mtime > (c.saved ?? 0)) { jobs.push({ do: 'up', name, base: c.etag, why: 'changed here and in the cloud; the save here is the newer' }); continue; }
    const kept = keptAs();
    if (kept) { jobs.push({ do: 'up', name, base: c.etag, why: `changed here and in the cloud; the cloud's is kept here already as ${kept}` }); continue; }
    jobs.push({ do: 'both', name, cloud: c, why: 'changed here and in the cloud; the cloud\'s is the newer' });
  }
  return { jobs, settle, forget, held };
}

// This device, as the account's other devices name it in a note of a save not in the cloud yet (leaveNotes): its kind and
// its browser from the user agent ("iPhone (Safari)", "Windows (Chrome)"). Proper names: not translated. touch: the
// screen's touch points (an iPad asks for the Mac's pages and says Macintosh).
export function deviceName(ua = '', touch = 0) {
  const kind = /iPad/.test(ua) || (/Macintosh/.test(ua) && touch > 1) ? 'iPad' : /iPhone|iPod/.test(ua) ? 'iPhone'
    : /Android/.test(ua) ? 'Android' : /CrOS/.test(ua) ? 'Chromebook' : /Windows/.test(ua) ? 'Windows'
      : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg(A|iOS)?\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : '';
  return kind && browser ? `${kind} (${browser})` : kind || browser || 'Browser';
}
// This browser's id among the account's devices (kept in its storage), and its name.
function thisDevice() {
  let id = null;
  try {
    id = localStorage.getItem('cm-device');
    if (!/^[A-Za-z0-9_-]{8,40}$/.test(id ?? '')) { id = crypto.randomUUID().replace(/-/g, ''); localStorage.setItem('cm-device', id); }
  } catch { id ??= crypto.randomUUID?.().replace(/-/g, '') ?? null; }
  return { id, name: deviceName(globalThis.navigator?.userAgent, globalThis.navigator?.maxTouchPoints ?? 0) };
}

// game: the release of the engine this page loaded (files.json game, fixed for the tab's life). Each sync call names it
// (x-cm-game); a server of another release (a promote of the preview while this tab stayed open) answers 409 reload,
// and the sync pauses until the page is reloaded (paused): the saves here stay as they are, and play, save, load and
// Download go on; what is not in the cloud goes after the reload.
// unreadable(): the saves here the browser can no longer read, name -> { size, mtime } (vault.js, unreadable).
export function createCloudSync({ FS, sync, log, toast, account, onWrote = () => {}, holdBig = true, device = thisDevice(), game = null, unreadable = () => new Map() }) {
  let state = { account, saves: {} };
  try {
    const kept = JSON.parse(FS.readFile(STATE, { encoding: 'utf8' }));
    if (kept.account === account && kept.saves) state = kept;
    else if (kept.saves) {
      // Another account signs in here: its records go, but the older copies in this browser belong to the browser's files, not to
      // an account (review C121). The names its cloud held or had lost stay known as lost; each is cleared when the save is here
      // again, when the player removes it, or when no copy of it is left.
      const names = { ...(kept.lost ?? {}), ...Object.fromEntries(Object.entries(kept.saves).filter(([, e]) => heldInCloud(e)).map(([n]) => [n, Date.now()])) };
      // They are the other account's: a marker of this account never matches them (review C143), and its markers stay behind.
      if (Object.keys(names).length) { state.lost = names; state.inherited = Object.fromEntries(Object.keys(names).map((n) => [n, 1])); }
    }
  } catch { /* the first sync on this browser */ }
  let chain = Promise.resolve(), busy = new Set(), held = new Set(), stopped = false, full = false, last = null, count = null, max = null;
  let limits = { packed: 0, raw: 0 };            // what the cloud takes of one save (the saves list), 0: not told
  let notes = [];                                 // the list's notes of saves not in the cloud yet (cloud.mjs, ?unsent)
  let newerSaves = [];                            // the list's saves of a newer release, made on the preview (planSync)
  const noted = new Set(), noting = new Set();    // the notes the server took, and those on their way: '<name> <time>'
  const listeners = new Set();
  const changed = () => { for (const f of listeners) f(); };
  let paused = null;                               // { game: the server's release } once it asked for a reload
  let otherSite = null;                            // the site whose page changes the cloud, when the server refused this one
  const PAUSED = 'cloud sync paused until the page is reloaded';
  // fetch for the sync's own calls to this server: with the tab's release; a 409 reload pauses the sync for good.
  const call = async (url, opts = {}) => {
    if (paused) throw Object.assign(new Error(PAUSED), { paused: true, key: 'Cloud sync waits for a reload of the page.' });
    const own = typeof url === 'string' && url.startsWith('/');
    const r = await fetch(url, own && game ? { ...opts, headers: { ...(opts.headers ?? {}), 'x-cm-game': game } } : opts);
    if (own && r.status === 409) {
      const j = await r.clone().json().catch(() => null);
      if (j?.error === 'reload') {
        paused = { game: typeof j.game === 'string' ? j.game : null };
        log(`page: cloud saves: the site runs ${paused.game ?? 'another release'} now and this page ${game ?? 'an older one'}: the sync waits for a reload`);
        changed();
        throw Object.assign(new Error(PAUSED), { paused: true, key: 'Cloud sync waits for a reload of the page.' });
      }
    }
    // Refused as not from this site (cloud.mjs): the server names the site whose page changes the cloud; when that is
    // another address than this page's, the panel says to open the game there in place of "sign in again".
    if (own && r.status === 403 && !otherSite) {
      const j = await r.clone().json().catch(() => null);
      const site = typeof j?.site === 'string' && /^https?:\/\/[^/\s]+$/.test(j.site) ? j.site : null;
      if (j?.error === 'not from this site' && site && site !== (typeof location === 'undefined' ? '' : location.origin)) {
        otherSite = site;
        log(`page: cloud saves: refused here; they work at ${site}`);
        toast(t('Cloud Saves work at {site}: open the game there.', { site: new URL(site).host }), { kind: 'bad', ms: 10000 });
      }
    }
    return r;
  };
  const keep = () => { FS.writeFile(STATE, JSON.stringify(state)); sync(); };
  // The markers of removals (state.deleted), and the lost names inherited from another account (state.inherited), are kept
  // only while their name is lost.
  const pruneMarks = () => {
    for (const k of ['deleted', 'inherited']) {
      if (!state[k]) continue;
      for (const n of Object.keys(state[k])) if (!state.lost?.[n]) delete state[k][n];
      if (!Object.keys(state[k]).length) delete state[k];
    }
  };
  const inVault = (name) => { try { return Boolean(FS.lookupPath(`${SAVE_DIR}/${name}`).node?.vault); } catch { return false; } };
  const stat = (name) => {
    const st = FS.stat(`${SAVE_DIR}/${name}`);
    return { size: st.size, mtime: +new Date(st.mtime) };
  };
  // The fingerprint of a local file's version, when worked out before (prints), or of the version last the same in both
  // places (its state).
  const printOf = (name, v) => {
    const p = state.prints?.[name], e = state.saves[name];
    if (p && p.size === v.size && p.mtime === v.mtime) return p.sha;
    return e?.sha && e.size === v.size && e.mtime === v.mtime ? e.sha : undefined;
  };
  const remember = (name, v, sha) => { if (sha) (state.prints ??= {})[name] = { size: v.size, mtime: v.mtime, sha }; };
  // A local file's fingerprint, read from its stored copy in a worker (sha256.js); null when the file changed meanwhile.
  async function printFile(name) {
    await storedFirst(FS, `${SAVE_DIR}/${name}`);
    const before = stat(name);
    let bytes = readBlobNow(FS, `${SAVE_DIR}/${name}`);
    if (bytes instanceof Promise) bytes = await bytes;
    const sha = await fingerprint(new Blob([bytes]));
    bytes = null;
    const now = stat(name);
    if (!sha || now.size !== before.size || now.mtime !== before.mtime) return null;
    remember(name, before, sha);
    return sha;
  }
  // An answer of 500 and up (the server, or the cloud store behind it, did not take it) can be tried again.
  const fail = (what, r) => Object.assign(new Error(`${what}: HTTP ${r.status}`), { again: r.status >= 500 });

  // A request that the server or the store did not take, or that lost its connection, is tried twice more after a
  // pause; then the job waits for the next sync (each minute: loader.js).
  async function retrying(what, request, signal, pauses = PAUSES) {
    for (let i = 0; ; i++) {
      try {
        const r = await request();
        if (r.status >= 500 && i < pauses.length) throw fail(what, r);
        return r;
      } catch (err) {
        const again = err.again || err instanceof TypeError;    // TypeError: fetch lost the connection
        if (!again || i >= pauses.length || signal?.aborted) throw err;
        log(`page: cloud saves: ${err.message}; again in ${pauses[i] / 1000} s`);
        await new Promise((ok, no) => {
          const t = setTimeout(ok, pauses[i]);
          signal?.addEventListener('abort', () => { clearTimeout(t); no(signal.reason); }, { once: true });
        });
      }
    }
  }

  // A save the cloud does not take for its size: it stays here, the sync goes on with the others, and it is not sent
  // again until it changes (state: tooBig with its size and time; planSync then leaves it). A player's log had a 413
  // that stopped the whole sync, so the saves after it never went up, and the sync, failed as a whole, packed and sent
  // that save again each minute (15 November 2026).
  // why: the English, for the log; shown: the same in the page's language (a reason from the server stays as it came).
  function tooBig(name, before, why, shown = why) {
    const e = state.saves[name];
    if (!(e?.tooBig && e.size === before.size && e.mtime === before.mtime)) {
      toast(t('{name} is too large for Cloud Saves ({why}): it stays in this browser. Download it in Saved games to keep a copy.', { name, why: shown }), { kind: 'bad', ms: 12000 });
      log(`page: cloud saves: ${name} is too large for the cloud (${why}): it stays here`);
    }
    state.saves[name] = { etag: e?.etag ?? null, size: before.size, mtime: before.mtime, tooBig: true };
    return { tooBig: true };
  }

  async function up(name, base, signal) {
    await storedFirst(FS, `${SAVE_DIR}/${name}`);              // a save just written: read the stored copy, not memory
    const before = stat(name);
    const known = printOf(name, before);                        // its fingerprint, when this version's is known
    let bytes = readBlobNow(FS, `${SAVE_DIR}/${name}`);       // with the stat above: the same version of the file
    if (bytes instanceof Promise) bytes = await bytes;          // a placeholder: from the browser's storage
    const rawSize = bytes.size ?? bytes.length;
    const mb = (n) => `${(n / 1048576).toFixed(0)} MB`;
    if (limits.raw && rawSize > limits.raw) {
      return tooBig(name, before, `${mb(rawSize)}; the cloud takes ${mb(limits.raw)}`, t('{size}; the cloud takes {most}', { size: mb(rawSize), most: mb(limits.raw) }));
    }
    // The version going up, kept before it goes: if the tab closes after the store took it but before its answer came, the
    // next start knows the cloud's copy for this device's own (planSync), not another device's.
    state.saves[name] = { ...(state.saves[name] ?? {}), sending: { size: rawSize, mtime: before.mtime } };
    keep();
    // Its fingerprint in a worker while it is packed (the game does not wait for either); it goes with it as metadata.
    const blob = new Blob([bytes]);
    bytes = null;
    const printing = known ?? fingerprint(blob);
    const packed = await gzip(blob), body = packed.blob;        // a Blob: the same body for each try
    try {
      const sha = (await printing) ?? null;
      if (sha) {
        remember(name, before, sha);
        state.saves[name] = { ...state.saves[name], sending: { size: rawSize, mtime: before.mtime, sha } };
        keep();
      }
      return await send(name, base, signal, before, body, rawSize, sha);
    } finally { await packed.done(); }
  }
  async function send(name, base, signal, before, body, rawSize, sha) {
    const mb = (n) => `${(n / 1048576).toFixed(0)} MB`;
    if (limits.packed && body.size > limits.packed) {
      return tooBig(name, before, `${mb(body.size)} packed; the cloud takes ${mb(limits.packed)}`, t('{size} packed; the cloud takes {most}', { size: mb(body.size), most: mb(limits.packed) }));
    }
    // Straight to the store (direct.js), or through the server when that is off.
    let way = 'through the server';                              // for the log: which way the file went
    const r = await retrying(`${name} up`, async () => {
      const d = await upDirect({ url: at(name), body, base, signal, log, send: call, fields: { rawSize, saved: before.mtime, ...(sha ? { sha256: sha } : {}) } });
      way = d ? 'straight to the store' : 'through the server';
      return d ?? call(at(name), { method: 'PUT', body, signal, headers: { ...CHANGE, 'x-base-etag': base, 'x-save-time': String(before.mtime),
        ...(sha ? { 'x-save-sha256': sha } : {}) } });
    }, signal);
    if (r.status === 409) {
      const j = await r.json();
      // The cloud's save is of a newer release (the preview's, preview.mjs): never sent over; the next sync sets this aside.
      if (j.error === 'newer') { log(`page: cloud saves: ${name}: the cloud's is of a newer release (${j.game}): not sent over it`); return { newer: j.game }; }
      return { conflict: j.cloud };
    }
    if (r.status === 413 || r.status === 422) {                 // the server's own word on its size (an older page's limit)
      const why = (await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`;
      if (r.status === 413 || /larger than/.test(why)) return tooBig(name, before, why);
    }
    if (r.status === 507) {
      if (!full) toast((await r.json()).error, { kind: 'bad', ms: 8000 });
      full = true;
      return {};
    }
    if (r.status === 401 || r.status === 403) { stopped = true; return {}; }
    if (!r.ok) throw fail(`${name} up`, r);
    const j = await r.json();
    state.saves[name] = { etag: j.etag, size: rawSize, mtime: before.mtime, upAt: Date.now(), ...(sha ? { sha } : {}) };
    log(`page: ${name} is in the cloud (${(j.size / 1048576).toFixed(1)} MB compressed, ${way})`);
    return { up: true };
  }

  // The cloud's save into the user folder as file (its own name, or another one).
  async function down(name, file, signal) {
    let link = null;                                            // the store's link, its ETag and time (direct.js)
    const r = await retrying(`${name} down`, async () => {
      link = await downDirect({ url: at(name), signal, log, send: call });
      return link?.response ?? call(at(name), { cache: 'no-store', signal });
    }, signal);
    // The cloud's save is of a release this site holds (the preview sent it after the list, or its preview was
    // withdrawn): never into the user folder (review C30). The next list marks it, and planSync leaves it there.
    if (r.status === 409) {
      const j = await r.json().catch(() => ({}));
      if (j.error === 'newer') { log(`page: cloud saves: ${name} in the cloud is now of the release ${j.game}: not brought here`); return null; }
    }
    if (!r.ok) throw fail(`${name} down`, r);
    const etag = link?.etag ?? r.headers.get('etag'), saved = Number(link?.saved ?? r.headers.get('x-saved')) || Date.now();
    // The fingerprint of the version fetched, as the answer that brought it says (none when it has none), never the list's:
    // another device may have sent a newer version since the list (code review C17).
    const print = link?.response === r ? link.sha ?? null : r.headers.get('x-save-sha256') || null;
    // Unpacked as it comes and stored in parts (storeSaveStream, vault.adoptStream): never whole in the page's memory. An
    // iPhone kept the whole save in memory, and iOS closed the tab at each start (18 November 2026).
    const why = await storeSaveStream(FS, file, r.body.pipeThrough(new DecompressionStream('gzip')), { mtime: saved });
    if (why) { log(`page: ${name} from the cloud was not taken: ${why}`); return null; }
    log(`page: ${name} came from the cloud (${(stat(file).size / 1048576).toFixed(1)} MB, ${link?.response === r ? 'straight from the store' : 'through the server'}, ${inVault(file) ? 'into the browser\'s storage in parts' : 'unpacked whole'})`);
    onWrote();
    const got = stat(file);
    remember(file, got, print);
    return { etag, saved, ...got, ...(print ? { sha: print } : {}) };
  }

  // Changed on both sides: the cloud's version comes in under another name and goes up under it, then this device's
  // version goes up under the name.
  async function keepBoth(name, cloudNow, cloudNames, signal) {
    const taken = new Set([...listSaves(FS).saves.map((f) => f.name), ...Object.keys(state.saves), ...cloudNames].map((n) => n.toLowerCase()));
    const other = otherDeviceName(name, taken);
    const theirs = await down(name, other, signal);
    if (!theirs) return;
    // The cloud's version is kept here now (as other): for this save it is no longer a change to bring in, so a sync cut
    // before both uploads are done does not bring it down again as "(other device) (2)" (each cut made one more:
    // docs/research/2026-12-06-cloud-save-copies.md). Its own size and time stay, so the save here still goes up. other
    // has no state until it is in the cloud: a cut first upload sends it at the next sync (not "removed from the cloud").
    const e = state.saves[name];
    state.saves[name] = { ...(e ?? {}), etag: theirs.etag ?? cloudNow?.etag ?? null, sha: theirs.sha };
    if (!e) state.saves[name].size = -1;                        // never synced here: the save here counts as changed
    if (!state.saves[name].sha) delete state.saves[name].sha;
    keep();
    const o = await up(other, 'none', signal);
    if (o.conflict) return;                       // that name came up elsewhere meanwhile: the next sync sorts it out
    const mine = await up(name, theirs.etag ?? cloudNow?.etag ?? 'none', signal);
    if (mine.up) toast(t('{name} was also saved on another device. That version is kept as {other}.', { name, other }), { ms: 9000 });
    log(`page: ${name} changed here and elsewhere: the other version is ${other}`);
  }

  // The cloud holds a save of this name from the preview (a newer release): the save here is renamed "<name> (main
  // site).sav" and goes up under that name, so neither game is lost; the cloud's stays as it is.
  async function setAside(name, cloudNow, signal) {
    const taken = new Set([...listSaves(FS).saves.map((f) => f.name), ...Object.keys(state.saves), ...cloudNow.keys()].map((n) => n.toLowerCase()));
    const aside = mainSiteName(name, taken);
    FS.rename(`${SAVE_DIR}/${name}`, `${SAVE_DIR}/${aside}`);
    delete state.saves[name];
    keep();
    onWrote();
    const game = cloudNow.get(name)?.game;
    log(`page: cloud saves: ${name}: the cloud's was made on the preview (${game}); the save here is now ${aside}`);
    const u = await up(aside, 'none', signal);
    if (u.up) toast(t('{name} in the cloud was made on the preview ({release}). The game you played here is kept as {other}.', { name, release: game, other: aside }), { ms: 9000 });
  }

  // One sync with the cloud. replace: a save of the user folder may be replaced by a newer one of the cloud (not
  // while the game runs). onStep(text) tells what it does.
  async function once({ replace, signal, force = false, onStep = () => {} }) {
    if (stopped || paused) return;
    const r = await call('/api/saves', { cache: 'no-store', signal });
    if (r.status === 401 || r.status === 403) { stopped = true; changed(); return; }
    if (!r.ok) throw fail('the cloud list', r);
    const { saves, maxSaves, store, maxPacked = 0, maxRaw = 0, unsent = [], deleted = [] } = await r.json();
    notes = Array.isArray(unsent) ? unsent : [];
    newerSaves = saves.filter((s) => s.newer).map((s) => ({ name: s.name, game: s.game, ...(s.withdrawn ? { withdrawn: true } : {}) }));
    limits = { packed: maxPacked, raw: maxRaw };
    // Another store than the last sync's (its bucket changed): what went up before is not there, and it goes up again
    // rather than count as removed from the cloud ("Only here").
    // The names the old store held stay known as lost (an unknown or reset store never counts as a deletion on purpose),
    // so their older copies here stay.
    if (store && state.store !== store) {
      if (state.store) log('page: cloud saves: the cloud store is another one: the saves here go up to it again');
      for (const [n, e] of Object.entries(state.saves)) if (heldInCloud(e)) (state.lost ??= {})[n] = Date.now();
      state.saves = {};                         // each save as on a first sign-in: the same in both places, or up
      state.store = store;
    }
    count = saves.length;
    max = maxSaves;
    const local = new Map(listSaves(FS).saves.map((f) => {
      const v = { size: f.size, mtime: +f.mtime }, sha = printOf(f.name, v);
      return [f.name, sha ? { ...v, sha } : v];
    }));
    const cloud = new Map(saves.map((s) => [s.name, s]));
    // Fingerprints of the local versions that a decision needs (the cloud's changed and has one, of the same length:
    // the same save, or another?), worked out now in a worker; most syncs need none.
    for (const [n, l] of local) {
      if (l.sha || signal?.aborted) continue;
      const needs = (cn, c) => c?.sha && c.rawSize === l.size && state.saves[cn]?.etag !== c.etag;
      const of = [...cloud].find(([cn, c]) => (cn === n || n.toLowerCase().startsWith(`${cn.slice(0, -4)} (other device)`.toLowerCase())) && needs(cn, c));
      if (!of) continue;
      const sha = await printFile(n).catch(() => null);
      if (sha) l.sha = sha;
    }
    const plan = planSync(local, cloud, state.saves, { replace, force, hold: holdBig, unreadable: unreadable() });
    for (const job of plan.jobs) log(`page: cloud saves: ${job.name}: ${job.do === 'both' ? 'kept twice' : job.do} (${job.why})`);
    for (const n of Object.keys(plan.settle)) if (state.saves[n]?.etag !== plan.settle[n].etag && !plan.settle[n].removed) log(`page: cloud saves: ${n}: the cloud has this very file (sent from here), nothing to move`);
    held = new Set(plan.held);
    Object.assign(state.saves, plan.settle);
    // A save the cloud had, now in neither place (the account's cloud files were dropped, or another device removed it): its record
    // goes, but the name stays in state.lost, so its older copies here are not taken for the copies of a deleted save (a cloud
    // deletion never removes the browser's files). A name is cleared when the save is here again, when the player removes it in
    // Saved games, or when no copy of it is left (forgetLost); at most the names of the cloud's saves (30) at any time.
    for (const n of plan.forget) { if (heldInCloud(state.saves[n])) (state.lost ??= {})[n] = Date.now(); delete state.saves[n]; }
    const here = new Set([...local.keys()].map((n) => n.toLowerCase()));
    if (state.lost) for (const n of Object.keys(state.lost)) if (here.has(n.toLowerCase())) delete state.lost[n];
    // The player's own removals on another device (the list's markers): kept for the lost names only, the newest of each.
    const lostBy = new Map(Object.keys(state.lost ?? {}).filter((n) => !state.inherited?.[n]).map((n) => [n.toLowerCase(), n]));
    const marked = JSON.stringify(state.deleted ?? {});
    for (const d of Array.isArray(deleted) ? deleted : []) {
      const n = typeof d?.name === 'string' && lostBy.get(d.name.toLowerCase());
      if (n && Number.isFinite(d.at) && !(state.deleted?.[n] >= d.at)) (state.deleted ??= {})[n] = d.at;
    }
    pruneMarks();
    if (JSON.stringify(state.deleted ?? {}) !== marked) keep();
    let i = 0;
    const failed = [], kept = [], keptHere = keptInCloud();
    for (const job of plan.jobs) {
      i++;
      if (full && job.do === 'up' && job.base === 'none') continue;
      if (job.do !== 'up' && keptHere[job.name]) { kept.push(job.name); continue; }   // left in the cloud on this device
      busy.add(job.name);
      changed();
      const step = { name: job.name, i, n: plan.jobs.length };
      onStep(job.do === 'down' ? t('Getting {name} ({i} of {n})', step) : t('Saving {name} ({i} of {n})', step), job);
      try {
        if (job.do === 'down') {
          const got = await down(job.name, job.name, signal);
          if (got) state.saves[job.name] = { etag: got.etag, size: got.size, mtime: got.mtime, ...(got.sha ? { sha: got.sha } : {}) };
        } else if (job.do === 'aside') {
          await setAside(job.name, cloud, signal);
        } else if (job.do === 'copy') {
          const taken = new Set([...listSaves(FS).saves.map((f) => f.name), ...Object.keys(state.saves), ...cloud.keys(), ...unreadable().keys()].map((n) => n.toLowerCase()));
          const other = otherDeviceName(job.name, taken);
          if (await down(job.name, other, signal)) log(`page: cloud saves: ${job.name} cannot be read here: the cloud's copy is kept as ${other}, beside it`);
        } else if (job.do === 'up') {
          const u = await up(job.name, job.base, signal);
          if (u.conflict) await keepBoth(job.name, u.conflict, cloud.keys(), signal);
        } else {
          await keepBoth(job.name, job.cloud, cloud.keys(), signal);
        }
      } catch (err) {
        // One save that did not go (the server or the store failed it, after the tries): the others still go, and it
        // waits for the next sync. A lost connection or a stop ends the sync.
        if (err.name === 'AbortError' || err.name === 'TimeoutError' || err instanceof TypeError || !err.again) throw err;
        log(`page: cloud saves: ${err.message}; it goes at the next sync`);
        failed.push(job.name);
      } finally {
        busy.delete(job.name);
        keep();
        changed();
      }
      if (stopped) break;
    }
    if (plan.jobs.length || Object.keys(plan.settle).length || plan.forget.length) keep();
    last = Date.now();
    if (plan.jobs.some((j) => j.do !== 'down')) count = null;     // the count changed; the next list tells it
    changed();
    // failed: the names that go at the next sync; held: the large saves that wait their time (BIG_EVERY_MS); kept: the
    // cloud saves left in the cloud on this device (keepInCloud)
    return Object.assign(plan.jobs.filter((j) => !kept.includes(j.name)), { failed, held: plan.held, kept });
  }

  // Runs one sync after the ones before it. Resolves to the jobs (with failed: the saves that wait for the next sync),
  // or null when it failed as a whole (no connection, or the cloud's list not read).
  function run(opts = {}) {
    const job = chain.then(() => once(opts)).then((jobs) => jobs ?? Object.assign([], { failed: [], held: [], kept: [] })).catch((err) => {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') return null;
      log(`page: cloud saves: ${err.message ?? err}`);
      return null;
    });
    chain = job;
    return job;
  }

  return {
    run,
    stop() { stopped = true; changed(); },
    get stopped() { return stopped; },
    // The address where Cloud Saves work, when this one was refused as not that site (the move: cloud.mjs).
    get otherSite() { return otherSite; },
    // { game } once the server asked for a reload (another release than this page's): the sync waits for it.
    get paused() { return paused; },
    onChange(f) { listeners.add(f); return () => listeners.delete(f); },
    info: () => ({ last, count, max, full }),
    // How a save of the user folder stands: 'cloud', 'up' (on its way), 'later' (a large save that waits its time),
    // 'here' (removed from the cloud), 'big' (too large for the cloud) or 'waiting'.
    status(name, file) {
      if (busy.has(name)) return 'up';
      if (held.has(name)) return 'later';
      const e = state.saves[name];
      if (!e) return 'waiting';
      if (e.tooBig && e.size === file.size && e.mtime === +file.mtime) return 'big';
      if (e.removed) return 'here';
      return e.size === file.size && e.mtime === +file.mtime ? 'cloud' : 'waiting';
    },
    // The saves of the user folder whose last version is not in the cloud yet (on its way, waiting its time, or waiting
    // for the next sync): the bar says so (loader.js), so a player does not go on with an older copy elsewhere.
    // With the cloud full, a save never in it cannot go (the page said so): only new versions of saves it holds count.
    behind() {
      if (stopped) return [];
      return listSaves(FS).saves.filter((f) => ['up', 'later', 'waiting'].includes(this.status(f.name, f))
        && !(full && !state.saves[f.name]?.etag)).map((f) => f.name);
    },
    // The tab closes (pagehide, or hidden) with saves not in the cloud yet: a note of each to the server, a keepalive
    // request that outlives the page (no save bytes: its name, the time of the version, this device). The account's
    // other devices see it (elsewhere) until that version or a newer one is in the cloud. Each version's note once: one
    // on its way is not sent again, and one the server did not take (an error, 503, 507, no connection) goes at the next
    // hide or close.
    leaveNotes() {
      if (stopped || !device.id) return Promise.resolve();
      const files = new Map(listSaves(FS).saves.map((f) => [f.name, f]));
      return Promise.all(this.behind().map((name) => {
        const saved = +files.get(name).mtime, id = `${name} ${saved}`;
        if (noted.has(id) || noting.has(id)) return null;
        noting.add(id);
        return fetch(`${at(name)}?unsent`, { method: 'POST', keepalive: true, headers: { ...CHANGE, 'content-type': 'application/json' },
          body: JSON.stringify({ device: device.id, deviceName: device.name, saved }) })
          .then((r) => {
            if (r.ok) noted.add(id);
            log(`page: cloud saves: ${name} is not in the cloud yet: ${r.ok ? 'a note of it left for the other devices' : `the note was not taken (HTTP ${r.status}); again at the next hide`}`);
          })
          .catch(() => {})
          .finally(() => noting.delete(id));
      }).filter(Boolean)).then(() => {});
    },
    // The notes of the account's other devices (the last list's): a save there that is not in the cloud yet,
    // { name, deviceName, saved }. A warning only (loader.js); the note goes once the cloud has that version.
    elsewhere() { return stopped ? [] : notes.filter((n) => n.device !== device.id && n.name && n.deviceName); },
    // The cloud's saves of a newer release (made on the preview), { name, game }: they stay in the cloud (planSync).
    newer() { return stopped ? [] : newerSaves; },
    // Whether the cloud keeps a save of this name (from this device or another): its older copies here stay.
    keeps(name) { return heldInCloud(state.saves[name]) || Boolean(state.lost?.[name]); },
    // Whether the cloud holds it (its record has a version there): every older copy stays.
    holds(name) { return heldInCloud(state.saves[name]); },
    // The time of the player's own removal of a lost save on another device (the list's marker), or undefined.
    deletedAt(name) {
      const low = name.toLowerCase();
      return Object.entries(state.deleted ?? {}).find(([n]) => n.toLowerCase() === low)?.[1];
    },
    // The names in state.lost that have no older copy left here (names compared without case) go: the set stays small.
    forgetLost(copyOwners) {
      if (!state.lost) return;
      const have = new Set([...copyOwners].map((n) => n.toLowerCase()));
      let n = 0;
      for (const name of Object.keys(state.lost)) if (!have.has(name.toLowerCase())) { delete state.lost[name]; n++; }
      pruneMarks();
      if (n) keep();
    },
    // deleted: the player deletes the save (Saved games' Delete), not only takes it out of the cloud: the server keeps a
    // marker, and the account's other browsers remove its older copies made before it (review C142).
    async remove(name, { deleted = false } = {}) {
      const r = await call(`${at(name)}${deleted ? '?deleted=1' : ''}`, { method: 'DELETE', headers: CHANGE });
      if (!r.ok && r.status !== 404) throw fail(`${name} remove`, r);
      const f = listSaves(FS).saves.find((s) => s.name === name);
      state.saves[name] = f ? { etag: null, size: f.size, mtime: +f.mtime, removed: true } : undefined;
      if (!f) delete state.saves[name];
      if (state.lost) for (const n of Object.keys(state.lost)) if (n.toLowerCase() === name.toLowerCase()) delete state.lost[n];   // the player's own removal: its older copies may go
      pruneMarks();
      full = false;
      count = count === null ? null : Math.max(0, count - 1);
      keep();
      changed();
    },
  };
}

// The two plans, side by side: what the page shows a player who has no Cloud Saves (account dialog, start box).
// The two plans. The free game is the one everybody has (the green border): players read a highlighted plan as the one
// they must take, and the $5 card looked like the only way in. Cloud Saves is marked an optional add-on.
// In the page's language (i18n.js), the price as the server gives it.
export function plansHtml(offer, maxSaves = 30) {
  return `<div class="plans">
    <div class="plan on"><span class="tag">${esc(t('Included · no account'))}</span><h4>${esc(t('The game'))}</h4><div class="price">${esc(t('Free'))}</div><ul>
      <li>${esc(t('The whole game, in your browser'))}</li><li>${esc(t('Your saves stay in this browser'))}</li><li>${esc(t('Download and upload saves as files'))}</li></ul></div>
    <div class="plan pro"><span class="tag">${esc(t('Optional add-on'))}</span><h4>${esc(t('Membership'))}</h4><div class="price">${esc(priceText(offer?.price))}</div><ul>
      <li>${esc(t('Cloud Saves: your saves on every computer and iPad, backed up right after each save, up to {n} in the cloud', { n: maxSaves }))}</li>
      <li>${esc(t('The Scout: find players by age, potential and attributes in your saved games'))}</li></ul></div>
  </div>`;
}
// The site's terms, by their English names (the pages are in English): LEGAL_LINKS as they are, legalLinks() with
// "(English)" after them in another language.
export const LEGAL_LINKS = ['pricing', 'terms', 'refunds', 'privacy'].map((p) =>
  `<a href="/${p}" target="_blank" rel="noopener">${p[0].toUpperCase()}${p.slice(1)}</a>`).join(' · ');
export const legalLinks = () => (language() === 'en' ? LEGAL_LINKS : `${LEGAL_LINKS} <span>${esc(t('(English)'))}</span>`);
const day = (time) => new Date(time).toLocaleDateString(dateLocale(), { dateStyle: 'medium' });
// The last day of a window that ends at until (1 January 24:00 is 2 January 00:00): "1 January".
const christmasDay = (until) => new Date(Date.parse(until) - 1).toLocaleDateString(dateLocale(), { day: 'numeric', month: 'long', timeZone: 'UTC' });

// The Account button and dialog: the plans, the sign-in, buying and managing Membership (Cloud Saves and the Scout). isRunning: whether a game
// runs (then the sign-in must not leave the page); leave(): the page is about to be left on purpose.
export function mountAccount({ log, toast, isRunning, isStandalone, leave }) {
  const dialog = $('account'), body = $('account-body'), note = $('account-note'), button = $('account-open');
  let me = null, cloud = null;
  const listeners = new Set();
  const say = (text, bad = false) => { note.textContent = text; note.className = bad ? 'small bad' : 'small'; };
  const buyable = () => Boolean(me?.offer?.coffee || me?.offer?.url);

  function render() {
    const u = me?.user, offer = me?.offer;
    button.hidden = !me?.auth;
    button.classList.toggle('on', Boolean(u?.cloud));
    button.querySelector('span').textContent = u ? (u.name || u.email).split(/[\s@]/)[0].slice(0, 14) : t('Sign in');
    button.setAttribute('aria-label', u ? t('Account: {email}', { email: u.email }) : t('Sign in'));
    if (!me?.auth) { body.innerHTML = ''; return; }
    const legal = `<p class="small legal">${legalLinks()}</p>`;
    if (!u) {
      body.innerHTML = `<p>${esc(t('Play for free, or become a member: Cloud Saves keep your saved games on all your devices, and the Scout finds players for your career.'))}</p>
        ${plansHtml(offer, me.maxSaves)}
        <p class="small">${esc(t('Membership needs a Google account: signing in is how your saves know they are yours, on any device. Signing in alone changes nothing else in the game.'))}</p>
        <p class="small">${esc(t('While you are signed in, your usage statistics (play time, how many saves and data sets you have, the browser\'s language) count for your account. You can turn them off any time in Settings, Options.'))}</p>
        <div class="row"><button class="primary" id="account-signin">${esc(t('Sign in with Google'))}</button></div>${legal}`;
      $('account-signin').onclick = signIn;
      return;
    }
    const signedIn = `<p>${u.cloud ? t('Signed in as <b>{email}</b> · Member', { email: esc(u.email) }) : t('Signed in as <b>{email}</b> · Free plan', { email: esc(u.email) })}</p>`;
    // The account's level (levels.mjs) and what it gives.
    // At Christmas (christmas.js) a level raised by it is named so, with its last day.
    // A paying player (u.paying: Membership by payment) gets the thank-you, never the gift's words about free saves.
    const levelText = { legend: u.christmas?.until && u.paying
      ? t('Club Legend until {date}: early access to new seasons and features. A Christmas thank-you for your support.', { date: christmasDay(u.christmas.until) })
      : u.christmas?.until
      ? t('Christmas Club Legend until {date}: early access to new seasons and features, Cloud Saves and the full Scout. Our Christmas gift to you.', { date: christmasDay(u.christmas.until) })
      : t('Club Legend: early access to new seasons and features, Cloud Saves and the full Scout.'),
      squad: t('Squad Player: Cloud Saves and the full Scout.'), supporter: t('Supporter: thank you for the support.') }[u.level];
    const level = levelText ? `<p class="small"><b>${esc(levelText)}</b></p>` : '';
    const own = `<div class="row"><button id="account-signout">${esc(t('Sign out'))}</button><button id="account-delete">${esc(t('Delete account…'))}</button>
      ${u.admin ? `<button id="account-admin">${esc(t('Admin panel'))}</button>` : ''}</div>`;
    if (u.cloud) {
      const info = cloud?.info();
      const term = u.cloudFrom === 'membership'
        ? (u.cancelAt ? esc(t('Canceled: your membership ends on {date}.', { date: day(u.cancelAt) }))
          : u.until ? esc(t('Renews by itself; paid until {date}.', { date: day(u.until) })) : '')
        : u.cloudFrom === 'prize' && u.prize ? esc(t('Won in the monthly draw: Club Legend until {date}.', { date: day(u.prize.until) }))
        : u.cloudFrom === 'christmas' ? ''
        : offer?.free ? '' : esc(t('Given to this account.'));
      // Saves left in the cloud on this device (keepInCloud): bringing one here closed the tab last time.
      const keptNames = Object.keys(keptInCloud());
      const kept = keptNames.length ? `<p class="small">${esc(keptNames.length > 1
        ? t('Left in the cloud on this device: the last try to bring them here closed the tab, most likely for its memory. The game here runs without them.')
        : t('Left in the cloud on this device: the last try to bring it here closed the tab, most likely for its memory. The game here runs without it.'))}</p>
        ${keptNames.map((n, i) => `<div class="row"><span class="small">${esc(n)}</span><button data-kept="${i}">${esc(t('Get it here'))}</button></div>`).join('')}` : '';
      const member = u.cloudFrom === 'membership' && offer?.url
        ? `<div class="row"><button id="account-member">${esc(t('Your membership'))}</button>
          <span class="small">${esc(t('on Buy Me a Coffee: change, pause or cancel it there'))}</span></div>` : '';
      body.innerHTML = `${signedIn}${level}<p class="small">${esc(info?.count != null
        ? t('Cloud Saves are on. Each save you make here goes to the cloud, and when the game starts, this browser gets the saves you made elsewhere. {count} of {max} saves are in the cloud.', { count: info.count, max: info.max })
        : t('Cloud Saves are on. Each save you make here goes to the cloud, and when the game starts, this browser gets the saves you made elsewhere.'))}</p>
        <p class="small">${term} ${cloud?.stopped && cloud.otherSite ? esc(t('Cloud Saves work at {site}: open the game there.', { site: new URL(cloud.otherSite).host }))
          : cloud?.stopped ? esc(t('Cloud saves stopped: sign in again.')) : info?.last ? esc(t('Last sync: {when}.', { when: when(info.last) })) : ''}</p>
        ${kept}${member}${own}${legal}`;
      for (const b of body.querySelectorAll('button[data-kept]')) b.onclick = () => {
        const name = keptNames[Number(b.dataset.kept)];
        if (!confirm(t('Bring {name} to this device? The last try closed the tab; if it closes again, the game leaves it in the cloud once more.', { name }))) return;
        keepInCloud(name, false);
        log(`page: cloud saves: ${name}: brought here again, as asked`);
        render();
        cloud?.run?.({ replace: false });
      };
      if (member) $('account-member').onclick = () => window.open(offer.url, '_blank', 'noopener');
    } else {
      // Files left in the cloud after Cloud Saves ended (cloud.mjs keptOf): saves, tactics and data sets, read only;
      // download them before they go. Each save on its own (a .sav file, unpacked as it comes): no zip, so no limit of
      // size (a zip holds 4 GB); the tactics as one .zip, each data set as its own .zip (Saved games takes both back).
      // After Christmas (christmas.mjs): the prize's warm words in place of the plain line.
      const k = u.kept ?? {};
      const others = [
        k.tactics ? tn(k.tactics, { one: '{n} tactic is still in the cloud: download it to keep it.', other: '{n} tactics are still in the cloud: download them to keep them.' }) : '',
        k.sets ? tn(k.sets, { one: '{n} data set is still in the cloud: download it to keep it.', other: '{n} data sets are still in the cloud: download them to keep them.' }) : '',
        !k.count && k.until && (k.tactics || k.sets) ? t('They can be deleted from {date}: download them before then.', { date: day(k.until) }) : '',
      ].filter(Boolean).map((x) => `<b>${esc(x)}</b>`).join(' ');
      const how = `${k.count ? esc(t('Each one downloads on its own, as the .sav file the game reads (Saved games, Upload a save… takes it back).')) : ''}
        ${k.tactics ? esc(t('The tactics download as one .zip (Saved games, Upload a save… takes it back).')) : ''}
        ${k.sets ? esc(t('Each data set downloads as a .zip (Saved games, Databases, Upload a data set… takes it back).')) : ''}`;
      const kept = k.count && k.christmas && k.until && !u.paying ? `<div class="kept" data-christmas-end><p class="small"><b>${esc(t('Hope you enjoyed Christmas as a Club Legend. Your cloud saves stay until {date}: download them, or keep them with a membership.', { date: new Date(k.until).toLocaleDateString(dateLocale(), { dateStyle: 'medium', timeZone: 'UTC' }) }))}</b>
        ${others} ${how}</p>
        <div id="account-kept-list" class="small">${esc(t('Loading…'))}</div></div>`
        : k.count || k.tactics || k.sets ? `<div class="kept"><p class="small">${k.count ? `<b>${esc(k.until
        ? tn(k.count, { one: '{n} save is still in the cloud, until {date}: download it before then.', other: '{n} saves are still in the cloud, until {date}: download them before then.' }, { date: day(k.until) })
        : tn(k.count, { one: '{n} save is still in the cloud: download it to keep it.', other: '{n} saves are still in the cloud: download them to keep them.' }))}</b>` : ''}
        ${others} ${how}</p>
        <div id="account-kept-list" class="small">${esc(t('Loading…'))}</div></div>` : '';
      body.innerHTML = `${signedIn}${level}${kept}<p class="small">${esc(t('Your saves stay in this browser, and Saved games downloads them as files.'))}</p>
        ${plansHtml(offer, me.maxSaves)}
        ${u.member && !u.member.on && u.member.level && offer?.coffee
          ? `<p class="small bad">${esc(t('Your Buy Me a Coffee membership ({level}) is not a level that gives Membership here: change its level on Buy Me a Coffee.', { level: u.member.level }))}</p>` : ''}
        ${!buyable() ? `<p class="small">${esc(t('Membership is not on sale yet.'))}</p>`
          : offer.coffee ? `<div class="row"><button class="primary" id="account-buy">${esc(t('Become a member · {price}', { price: priceText(offer.price) }))}</button></div>
          <p class="small">${t('You become a member on Buy Me a Coffee: join with this account\'s email, <b>{email}</b>, and Cloud Saves and the Scout turn on by themselves. Renews every month or year; cancel any time. A full refund within 14 days of any payment. Joined with another email? Send us a report (Help, Send to the developer) and we will link it.', { email: esc(u.email) })}</p>`
          : `<div class="row"><button class="primary" id="account-buy">${esc(t('Become a member · {price}', { price: priceText(offer.price) }))}</button></div>`}
        ${own}${legal}`;
      if (buyable()) $('account-buy').onclick = buy;
      if (kept) showKept();
    }
    $('account-signout').onclick = signOut;
    $('account-delete').onclick = deleteAccount;
    // The statistics in a tab of their own, so the game here goes on (CM_ADMIN_EMAILS lists the admins).
    if (u.admin) $('account-admin').onclick = () => window.open('/admin', '_blank', 'noopener');
  }

  // The files left in the cloud (read only, cloud.mjs): the saves listed with their size, each with its own Download;
  // the tactics as one .zip; each data set with its own Download (?file=1: the player's export, never the sync).
  async function showKept() {
    const box = $('account-kept-list'), k = me?.user?.kept ?? {};
    const json = async (url) => { const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
    // Each list on its own: one that fails to load says so, with Retry, and the others stay listed and downloadable.
    const lists = [
      { kind: 'saves', on: Boolean(k.count || !(k.tactics || k.sets)), load: () => json('/api/saves').then((j) => j.saves ?? []),
        failed: () => t('The saves in the cloud did not load.') },
      { kind: 'tactics', on: Boolean(k.tactics), load: () => json('/api/tactics?file=1').then((j) => j.tactics ?? []),
        failed: () => t('The tactics in the cloud did not load.') },
      { kind: 'sets', on: Boolean(k.sets), load: () => json('/api/datasets?file=1').then((j) => j.sets ?? []),
        failed: () => t('The data sets in the cloud did not load.') },
    ].filter((l) => l.on);
    const load = async (l) => { try { l.list = await l.load(); l.why = null; } catch (e) { l.list = []; l.why = e.message ?? String(e); log(`page: the ${l.kind} left in the cloud did not load: ${l.why}`); } };
    await Promise.all(lists.map(load));
    const render = () => {
      if (!box?.isConnected) return;
      const listOf = (key) => lists.find((l) => l.kind === key)?.list ?? [];
      const list = listOf('saves'), tactics = listOf('tactics'), sets = listOf('sets');
      // Every download of the box, in order: a save, the tactics' zip, a data set.
      const items = [...list.map((s) => ({ name: s.name, label: `${s.name} · ${(Math.max(s.rawSize ?? s.size, 1) / 1048576).toFixed(1)} MB`, get: () => savedFile(s.name) })),
        ...(tactics.length ? [{ name: TACTICS_ZIP, label: tn(tactics.length, { one: '{n} tactic, as one .zip', other: '{n} tactics, as one .zip' }), get: () => tacticsZip(tactics) }] : []),
        ...sets.map((s) => ({ name: `${s.name}.zip`, label: `${s.name} · ${(Math.max(s.size, 1) / 1048576).toFixed(1)} MB`, get: () => setFile(s.name) }))];
      const onlySaves = lists.every((l) => l.kind === 'saves');
      const failed = lists.filter((l) => l.why);
      box.innerHTML = `${items.length > 1 ? `<div class="row"><button class="primary" id="account-kept-all">${esc(t('Download all'))}</button>
        <span>${esc(onlySaves ? t('one save after the other, each a file of its own (the browser may ask once to allow several downloads)')
          : t('one file after the other (the browser may ask once to allow several downloads)'))}</span></div>` : ''}
        ${items.map((x, i) => `<div class="row"><span>${esc(x.label)}</span>
        <button data-kept-save="${i}">${esc(t('Download'))}</button></div>`).join('')}
        ${failed.map((l) => `<div class="row"><span class="bad">${esc(l.failed())}</span>
        <button data-kept-retry="${l.kind}">${esc(t('Try again'))}</button></div>`).join('')}`;
      const buttons = [...box.querySelectorAll('[data-kept-save]')];
      for (const b of buttons) b.onclick = () => downloadKept(items[Number(b.dataset.keptSave)], b);
      for (const b of box.querySelectorAll('[data-kept-retry]')) b.onclick = async () => {
        const l = lists.find((x) => x.kind === b.dataset.keptRetry);
        b.disabled = true;
        await load(l);
        render();
      };
      // Download all: every file listed, one after the other (each finished before the next starts).
      const all = box.querySelector('#account-kept-all');
      if (all) all.onclick = async () => {
        all.disabled = true;
        let got = 0;
        for (const [i, x] of items.entries()) {
          say(t('Downloading {done} of {total}: {name}…', { done: i + 1, total: items.length, name: x.name }));
          if (await downloadKept(x, buttons[i], { quiet: true })) got++;
        }
        all.disabled = false;
        say(got === items.length ? (onlySaves ? t('All {n} saves downloaded.', { n: got }) : t('All {n} files downloaded.', { n: got }))
          : onlySaves ? t('{got} of {total} saves downloaded: press Download beside the others to try again.', { got, total: items.length })
          : t('{got} of {total} files downloaded: press Download beside the others to try again.', { got, total: items.length }), got !== items.length);
      };
    };
    render();
  }
  const TACTICS_ZIP = 'Tactics.zip';
  const fetchOk = async (url) => { const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
  // A save: the .sav file the game reads, unpacked as it comes.
  const savedFile = async (name) => new Response((await fetchOk(`/api/saves/${encodeURIComponent(name)}`)).body.pipeThrough(new DecompressionStream('gzip'))).blob();
  // The tactics: their .tct files in one .zip (Saved games, Upload a save… puts each under Tactics).
  const tacticsZip = async (list) => new Blob([await writeZip(list.map((x) => ({ name: x.name, data: Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0)) })))], { type: 'application/zip' });
  // A data set: its .zip as the cloud keeps it (Saved games, Databases, Upload a data set… takes it back).
  const setFile = async (name) => (await fetchOk(`/api/datasets/${encodeURIComponent(name)}?file=1`)).blob();
  // One file: true when it downloaded. quiet: Download all says the progress itself.
  async function downloadKept({ name, get }, btn, { quiet = false } = {}) {
    btn.disabled = true;
    if (!quiet) say(t('Downloading {name}…', { name }));
    try {
      const blob = await get();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 120000);
      if (!quiet) say(t('{name} downloaded.', { name }));
      log(`page: a file left in the cloud downloaded: ${name} (${blob.size} bytes)`);
      await new Promise((r) => setTimeout(r, 400));     // the browser takes each download before the next
      return true;
    } catch (e) {
      log(`page: a file left in the cloud not downloaded: ${name}: ${e.message}`);
      if (!quiet) say(t('{name} did not download: {why}. Try again.', { name, why: e.message }), true);
      return false;
    } finally { btn.disabled = false; }
  }

  function signIn() {
    if (!isRunning()) { leave(); location.href = `/auth/google/start?mode=page`; return; }
    const w = isStandalone() ? null : window.open(`/auth/google/start?mode=popup`, 'cm-sign-in', 'popup,width=500,height=680');
    if (w) { say(t('Finish the sign-in in the small window.')); return; }
    // An app on the home screen, or a blocked window: the sign-in leaves the page, so the game must be saved first.
    body.querySelector('.row').innerHTML = `<button class="primary" id="account-signin-leave">${esc(t('Saved: sign in now'))}</button>`;
    say(t('Signing in here leaves this page and starts it again. Save your game in the game first.'));
    $('account-signin-leave').onclick = () => { leave(); location.href = `/auth/google/start?mode=page`; };
  }

  // While the player joins on Buy Me a Coffee (another tab): Buy Me a Coffee tells the server, and the page asks every
  // few seconds for 20 minutes, and at once when the player comes back to this tab. legend: the player joins as a Club
  // Legend (an early thing's Become a Club Legend, early.js): the wait ends at that level, not at Membership.
  let memberWait = null;
  function waitForMember(legend = false) {
    if (memberWait) { if (legend) memberWait.legend = true; return; }
    const until = Date.now() + 20 * 60e3;
    const check = async () => {
      if (!memberWait) return;
      const had = Boolean(me?.user?.cloud);
      await refresh();
      if (memberWait.legend ? me?.user?.level === 'legend' : me?.user?.cloud) {
        stop();
        if (!had) toast(t('Thank you for joining! You are a member: Cloud Saves are on, and the Scout shows all its matches.'), { ms: 8000 });
        log(`page: ${me.user.level === 'legend' ? 'Club Legend' : 'Cloud Saves on'} after joining`);
      } else if (Date.now() > until) stop();
    };
    const seen = () => { if (document.visibilityState === 'visible') check(); };
    const timer = setInterval(check, 5000);
    const stop = () => { clearInterval(timer); document.removeEventListener('visibilitychange', seen); memberWait = null; };
    document.addEventListener('visibilitychange', seen);
    memberWait = { stop, legend };
  }

  async function buy() {
    const offer = me?.offer;
    if (offer?.coffee) {
      window.open(offer.url, '_blank', 'noopener');
      say(t('Join on Buy Me a Coffee with {email}. Your membership turns on here a moment after.', { email: me.user.email }));
      log('page: membership page opened');
      waitForMember();
      return;
    }
    if (offer?.url) window.open(offer.url, '_blank', 'noopener');
  }

  async function signOut() {
    await fetch('/auth/logout', { method: 'POST', headers: CHANGE }).catch(() => {});
    cloud?.stop();
    await refresh();
    say(t('Signed out. Your saves stay in this browser.'));
  }

  // Delete account. A member (Squad Player or Club Legend: paid, given or won) is told first what it ends, in the Account
  // tab, with Sign out as the main choice and Delete account the last one: a member deleted the account twice to switch
  // or start over, and lost what was given to it (7 December 2026). A paid membership that runs stays with its email
  // (cloud.mjs deleteAccount). Everyone else: the question as before.
  function deleteAccount() {
    const level = { squad: 'Squad Player', legend: 'Club Legend' }[me?.user?.level];
    if (!level) { if (confirm(t('Delete your account and every save of it in the cloud? The saves in this browser stay.'))) reallyDelete(); return; }
    body.innerHTML = `<div class="delete-member" data-delete-member>
      <p><b>${esc(t('You are a {level}. Deleting your account deletes its cloud saves and the level given to it here; signing in again later starts a new account.', { level }))}</b></p>
      <p class="small">${esc(t('A membership paid on Buy Me a Coffee stays with your email and comes back when you sign in again.'))}</p>
      <p>${esc(t('To use another Google account, choose Sign out.'))}</p>
      <div class="row"><button class="primary" id="delete-signout">${esc(t('Sign out'))}</button><button id="delete-cancel">${esc(t('Cancel'))}</button>
        <span class="spacer"></span><button class="danger" id="delete-confirm">${esc(t('Delete account'))}</button></div></div>`;
    $('delete-signout').onclick = signOut;
    $('delete-cancel').onclick = render;
    $('delete-confirm').onclick = () => {
      if (confirm(t('Delete your account and every save of it in the cloud? The saves in this browser stay.'))) reallyDelete(); else render();
    };
  }
  async function reallyDelete() {
    const r = await fetch('/api/account', { method: 'DELETE', headers: CHANGE }).catch(() => null);
    if (!r?.ok) { say((await r?.json().catch(() => null))?.error ?? t('The account was not deleted: try again.'), true); return; }
    cloud?.stop();
    await refresh();
    say(t('Your account and its cloud saves are deleted. The saves in this browser stay.'));
    log('page: account deleted');
  }

  // What the listeners follow: the account, Membership, and the level (a Squad Player who becomes a Club Legend keeps
  // Membership, and an early thing unlocks).
  const key = (m) => `${m?.user?.email ?? ''}|${Boolean(m?.user?.cloud)}|${m?.user?.level ?? ''}|${Boolean(m?.early?.legend)}|${m?.user?.stats}`;
  async function refresh() {
    const before = key(me);
    me = (await fetchMe()) ?? me;
    setPretend(me?.pretend ?? null);              // an admin's pretend day (Help, the preview): christmas.js's clock
    render();
    if (key(me) !== before) for (const f of listeners) f(me);
    return me;
  }

  // The Account tab of Settings (settings.js): this dialog with that tab chosen.
  const open = () => { say(''); render(); selectTab(); openModal(dialog); };
  const selectTab = () => {
    dialog.dataset.view = 'account';
    dialog.setAttribute('aria-labelledby', 'account-title-account');
    for (const b of document.querySelectorAll('#settings-tabs [role="tab"]')) {
      const on = b.dataset.tab === 'account';
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      const panel = $(b.getAttribute('aria-controls'));
      if (panel) panel.hidden = !on;
    }
  };
  onLanguage(() => render());                    // the button's label, and the dialog when it is open
  button.onclick = open;
  $('account-close').onclick = () => dialog.close();
  // The small sign-in window tells this page when it is done (cloud.mjs, popupPage).
  try {
    new BroadcastChannel('cm-account').onmessage = async (e) => {
      if (!e.data?.ok) { say(t('Not signed in: {why}', { why: e.data?.why ?? t('unknown') }), true); return; }
      await refresh();
      if (me?.user) toast(t('Signed in as {email}', { email: me.user.email }));
    };
  } catch { /* no BroadcastChannel: the dialog's next opening shows the account */ }
  // Back from the sign-in that left the page.
  const q = new URLSearchParams(location.search);
  if (q.has('account')) {
    const ok = q.get('account') === 'signed-in', why = q.get('why');
    history.replaceState(null, '', '/');
    if (!ok) setTimeout(() => toast(t('Not signed in: {why}', { why: why ?? t('unknown') }), { kind: 'bad', ms: 8000 }));
  }

  const ready = refresh();
  if (q.get('account') === 'signed-in') {
    ready.then((m) => {
      if (m?.user) toast(m.user.cloud ? t('Signed in as {email}. Cloud Saves are on.', { email: m.user.email }) : t('Signed in as {email}', { email: m.user.email }), { ms: 6000 });
    });
  }
  return {
    ready,                                       // resolves to the account, once asked
    get me() { return me; },
    open,
    refresh() { say(''); render(); },             // the Account tab chosen in Settings
    // A line for a player who could have Cloud Saves and has not (Saved games, after a save), or null.
    promo() {
      if (!me?.auth || me.user?.cloud || me.offer?.free === undefined) return null;
      return me.offer.free ? t('Sign in with Google to keep your saves on all your devices too, for free.')
        : t('Membership keeps your saves on all your devices too, and its Scout finds players: {price}.', { price: priceText(me.offer.price) });
    },
    setCloud(c) { cloud = c; c?.onChange(() => { if (dialog.open) render(); }); render(); },
    onAccountChange(f) { listeners.add(f); },
    // The account's answer about the statistics (cloud.mjs setStats): true when the server took it.
    async setStats(on) {
      const r = await fetch('/api/account/stats', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify({ on }) }).catch(() => null);
      if (!r?.ok) return false;
      await refresh();
      return true;
    },
    // Changes of the game's options (gameoptions.js), merged into the account's (cloud.mjs setOptions): true when taken.
    async setOptions(changes) {
      const r = await fetch('/api/account/options', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify({ changes }) }).catch(() => null);
      if (!r?.ok) return false;
      // The account's copy, in place: no account change for the rest of the page (Squad Hub would redraw).
      const kept = await r.json().catch(() => null);
      if (me?.user && kept?.options) me.user.options = kept.options;
      return true;
    },
    // What the account saw (whatsnew.js; cloud.mjs setShown): { news: release id } and/or { tour: true }. Kept in place,
    // as the options: true when the server took it.
    async setShown(seen) {
      if (!me?.user) return false;
      const r = await fetch('/api/account/shown', { method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify(seen) }).catch(() => null);
      if (!r?.ok) return false;
      const kept = await r.json().catch(() => null);
      if (me?.user && kept?.shown) me.user.shown = kept.shown;
      return true;
    },
    // The player opened Become a Club Legend (early.js): ask the server until the level comes.
    waitForLegend() { waitForMember(true); },
  };
}
