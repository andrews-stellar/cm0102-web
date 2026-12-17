// Online play in the browser (docs/specs/2026-12-14-browser-online-play-spec.md, slice 2): the page's half of the
// engine's network. The engine (src/recomp_rt/host/net_web.c, win/lobby.c, win/relay_web.c) runs on the page's thread
// with no threads of its own, so the calls that wait (the lobby's fetch, the relay's WebSockets, a host's heartbeat and
// its resume) live here, and the engine only pulls from Module.cmOnline with calls that return at once. This module
// never calls the engine: it may be asleep (JSPI or Asyncify).
//
// The lobby and relay are web/online.mjs (its own app, cm0102-online), which speaks the PC lobby's API
// (server/README.md) with the host pass, private games and the host's away time.
//
// Links. Each human manager's connection is a link: on a host, one for each channel of the relay; on a joiner, one for
// its connection to the host. The engine reads and writes bytes on a link as on a socket. A host's links outlive its
// WebSocket: when the connection breaks (a phone that switched apps), the links wait, and when it comes back the host
// says how many bytes it has from each channel ({"t":"resume"}) and sends again what the relay lacks ({"t":"resumed"}).

export const LH = { OK: 0, API_ERROR: 1, FULL_TODAY: 2, UNAVAILABLE: 3 };                      // win/lobby_http.h
export const STATE = { NONE: 0, REGISTERING: 1, OPEN: 2, REFUSED: 3, FULL_TODAY: 4, UNAVAILABLE: 5, CLOSED: 6 };   // lobby.h
export const TEST_MS = 8000;                                // the Network tab's Test: no answer within this, it ends
export const NT = { NONE: 0, RUNNING: 1, NO_ADDRESS: 3, WORKS: 4, LOBBY_DOWN: 5, FULL_TODAY: 7 };   // net_errors.h NetTest
export const RJ = { OK: 0, GONE: 1, VERSION: 2, PASSWORD: 3, ATTEMPTS: 4, FULL: 5, HOST_AWAY: 6, NAME: 7, FULL_TODAY: 8,
  RELAY_DOWN: 9, UNAVAILABLE: 10 };                                                             // win/relay.h
export const BATCH_MS = 50, QUIET_MS = 2, JOIN_MS = 10;    // relay.h RELAY_BATCH_MS, RELAY_QUIET_MS, RELAY_JOIN_MS
// The site's answer to /api/online/host-pass (onlinepass.mjs): { pass, listPass } (listPass: may list the game in Open
// games, or null), or { error } with why not: 'sign_in' (401),
// 'need_legend' or 'need_member' (403, its need), 'unavailable' (no answer, a 5xx, a page that is not the site's API).
export const PASS_REFUSALS = new Set(['no_pass', 'sign_in', 'need_legend', 'need_member']);
export async function fetchHostPass(fetch = globalThis.fetch?.bind(globalThis)) {
  let r;
  try { r = await fetch('/api/online/host-pass', { method: 'POST', headers: { 'x-cm': '1' } }); } catch { return { error: 'unavailable' }; }
  let json = null;
  try { json = await r.json(); } catch { /* not JSON */ }
  if (r.ok) return typeof json?.pass === 'string' && json.pass ? { pass: json.pass, listPass: typeof json.listPass === 'string' ? json.listPass : null,
    ...(typeof json.pcPass === 'string' ? { pcPass: json.pcPass } : {}) } : { error: 'unavailable' };
  if (r.status === 401) return { error: 'sign_in' };
  if (r.status === 403) return { error: json?.need === 'legend' ? 'need_legend' : 'need_member' };
  return { error: 'unavailable' };
}
export const PING_MS = 30000, RETRY_MS = 60000, REPLAY_BYTES = 256 * 1024, WAKE_PONG_MS = 5000;
// A host's reload is a pause (features.js online-reload-pause; docs/specs/2026-12-16-online-reload-pause.md): the page
// that reloads closes its relay socket with CLOSE_HOST_RELOAD and sends no DELETE; the relay holds the game
// RELOAD_HOLD_MS. A friend whose link ends with CLOSE_HOST_RESTARTED (the host is back with a fresh game) asks the
// relay every REJOIN_POLL_MS whether the host is connected, then its page joins again (takeRejoin).
export const CLOSE_HOST_RELOAD = 4005, CLOSE_HOST_RESTARTED = 4006, RELOAD_HOLD_MS = 300000, REJOIN_POLL_MS = 3000;
export const HOST_FRAME = 1024 * 1024, MANAGER_FRAME = 64 * 1024;                              // online.mjs caps
const CODES_STORE = 'cm0102-online-codes', CODES_KEPT = 20, JOINED_STORE = 'cm0102-online-joined';
// The browser's storage, or null where reading it throws (storage denied: a private window, site data blocked; C171).
export const browserStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
export const UNLIST_RETRY_MS = [1000, 3000, 9000];         // an unlist that failed for a while: tried again after these
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

// The version this page sends to the lobby and the engine (files.json): the version of online play (server.mjs
// playVersionOf: the game's release and the engines, not the page files), else the site's release (a server of before it).
export const onlineVersion = (info) => String(info?.play || info?.release || '');

// The refusal of a join for another version (net_lobby.c NE_VERSION in the browser), as the game's box shows it.
const VERSION_LINE = "The host and you run different versions of the site's game. Reload the page, then join again. If it "
  + 'still does not work, the host should reload the page and host the game again.';

// base: the lobby's address (https://online.cm0102.app). site: the page's own address, for the ?join= link. hostPass(): a promise of fetchHostPass's answer (a plain pass
// string is taken too), or null. version: the version of online play (onlineVersion). fetch, WebSocket, now, setTimeout, clearTimeout: the browser's (tests give
// their own).
export function createOnline({ base = '', site = globalThis.location?.origin ?? '', hostPass = async () => null, version = '', fetch = globalThis.fetch?.bind(globalThis),
  WebSocket = globalThis.WebSocket, now = () => Date.now(), setTimeout = globalThis.setTimeout, clearTimeout = globalThis.clearTimeout,
  log = () => {}, testMs = TEST_MS, wakePongMs = WAKE_PONG_MS, storage = browserStorage(), listDefault = () => false } = {}) {
  const cfg = { enabled: false, base, version, invite: '', plainPc: false, pcAddress: false, pendingLink: '', host: () => true, onHostRefused: () => {}, onJoinRefused: () => {},
    onSaved: () => {}, onOnlineSaved: () => {}, listDefault, testLine: (ms) => `Lobby reachable (${ms} ms)`,
    versionLine: () => VERSION_LINE };
  let saveAsk = false, onlineSaveAsk = false, rejoin = null, hostOff = false, test = { state: NT.NONE, ms: 0 }, testTry = 0;
  const wsBase = () => cfg.base.replace(/^http/, 'ws').replace(/\/+$/, '');
  const api = (path) => `${cfg.base.replace(/\/+$/, '')}${path}`;

  async function call(method, path, { token, body, signal } = {}) {
    try {
      const res = await fetch(api(path), { method, signal, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, keepalive: method === 'DELETE' });
      const text = await res.text();
      if (res.headers.get('x-bosman-api') !== '1') return { result: /error code: 1027/.test(text) ? LH.FULL_TODAY : LH.UNAVAILABLE, text };
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      if (res.ok) return { result: LH.OK, text, json };
      return { result: json?.error === 'full_today' ? LH.FULL_TODAY : json?.error === 'unavailable' ? LH.UNAVAILABLE : LH.API_ERROR,
        code: json?.error ?? '', json, text };
    } catch { return { result: LH.UNAVAILABLE }; }
  }

  // ---- the host's entry in the lobby ----
  // Each hosted game is a session (the owner's finding, review C146): every reply of the lobby is checked against the
  // session that asked. A reply for a session that closed, or that a next game took the place of, changes nothing, and
  // an entry that such a reply made is deleted, so it neither stays in the lobby nor gives its code to the next game.
  const host = { state: STATE.NONE, code: '', token: '', refusal: '', game: null, sentPassword: null, sentPlain: null, sentPc: null,
    busy: false, retryAt: 0, beatMs: 30000, timer: null, closed: false, session: 0, listPass: null, pcPass: null };
  // Open games (features.js online-open-games). on: this hosted game is listed; at each new hosted game it is the
  // host's choice (choice, from the tick; it lasts until that game closes) or else cfg.listDefault(game) (the owner, 16
  // December 2026: listed by default; onlineui.js says when not). nick: optional, never an email; max: the limit of
  // players, host included (2: one against one). A game is listed once it is open online, and again after each
  // register (the lobby restarted and forgot it). state: off, waiting (no open game yet), sending, on, refused (error:
  // the lobby's code, no_list_pass when the site gave no list pass), removing (unticked: until the lobby confirms),
  // stuck (the lobby did not confirm: still listed, until a heartbeat with listed: false or Try again).
  const listing = { choice: null, on: false, nick: '', max: 2, state: 'off', error: '', n: 0, was: false };   // was: listed this hosting
  // One code for a career (the owner, 16 December 2026: a friend's old link works next time): the code and host token
  // of each game name and database, in the browser (storage), at most CODES_KEPT. The lobby takes a code back with its
  // token (online.mjs register); a code another hosting holds now is refused, and the game gets a new one.
  const careerKey = (g) => `${g?.name ?? ''}|${g?.database ?? ''}`;
  function storedCodes() { try { return JSON.parse(storage?.getItem(CODES_STORE) ?? '{}') ?? {}; } catch { return {}; } }
  // listed: the code has been in Open games (C170): it is kept only for a hosting that is listed too.
  // My games (features.js online-my-games): each record also keeps what the game sent the lobby (shown), the time of
  // its last register or heartbeat, and hidden (Remove: the row goes, the code stays the career's).
  function keepCode(g, code, token, listed = null) {
    const all = storedCodes();
    const was = all[careerKey(g)];
    delete all[careerKey(g)];
    all[careerKey(g)] = { code, token, listed: listed ?? (was?.code === code && Boolean(was?.listed)), ...shown(g), at: now(),
      ...(typeof was?.career === 'string' && was.career ? { career: was.career } : {}) };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - CODES_KEPT))) delete all[k];
    try { storage?.setItem(CODES_STORE, JSON.stringify(all)); } catch { /* no storage */ }
  }
  // What My games shows of a game: the fields the game itself sends the lobby (lobby.c lobby_game_json), nothing else.
  const text = (v, n = 64) => (typeof v === 'string' ? v.slice(0, n) : '');
  const shown = (g) => ({ name: text(g?.name), database: text(g?.database),
    clubs: Array.isArray(g?.humanClubs) ? g.humanClubs.filter((c) => typeof c === 'string').slice(0, 16).map((c) => text(c)) : [],
    season: Number.isInteger(g?.season) ? g.season : 0, day: text(g?.day, 10) });
  // A heartbeat that went through: the career was played now.
  function touchCode(g) {
    const all = storedCodes(), r = all[careerKey(g)];
    if (!r || r.code !== host.code) return;
    Object.assign(r, shown(g), { at: now() });
    try { storage?.setItem(CODES_STORE, JSON.stringify(all)); } catch { /* no storage */ }
  }
  // The career's save file name (without .sav), as the engine's online save names it (net_session.c): a plain name only.
  function keepCareer(g, career) {
    if (typeof career !== 'string' || !career || career.length > 64 || /[\\/:*?"<>|]/.test(career)) return;
    const all = storedCodes(), r = all[careerKey(g)];
    if (!r || typeof r !== 'object' || r.career === career) return;
    r.career = career;
    try { storage?.setItem(CODES_STORE, JSON.stringify(all)); } catch { /* no storage */ }
  }
  function storedJoined() {
    try { const v = JSON.parse(storage?.getItem(JOINED_STORE) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
  }
  function writeJoined(all) {
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - CODES_KEPT))) delete all[k];
    try { storage?.setItem(JOINED_STORE, JSON.stringify(all)); } catch { /* no storage */ }
  }
  // A join the relay took: the code, and (asked once) the game as the lobby shows it. Not the join's name: the joiner
  // computer's key (net_lobby.c route), not a manager.
  async function keepJoined(j) {
    const all = storedJoined(), was = all[j.code];
    delete all[j.code];
    all[j.code] = { ...(was && typeof was === 'object' ? was : {}), at: now() };
    writeJoined(all);
    const r = await call('GET', `/v1/games/${j.code}`);
    if (r.result !== LH.OK || !r.json?.game) return;
    const now2 = storedJoined();
    if (!now2[j.code]) return;                          // removed meanwhile
    Object.assign(now2[j.code], shown(r.json.game));
    try { storage?.setItem(JOINED_STORE, JSON.stringify(now2)); } catch { /* no storage */ }
  }
  let sessions = 0;
  const stale = (sess) => sess !== host.session || host.closed;
  function newSession() {
    clearTimeout(host.timer);
    Object.assign(host, { session: ++sessions, state: STATE.NONE, code: '', token: '', refusal: '', busy: false, retryAt: 0,
      closed: false, sentPassword: null, sentPlain: null, sentPc: null, timer: null });
  }
  function stateFields(g) {
    return { season: g.season, day: g.day, humanClubs: g.humanClubs, awayClubs: g.awayClubs ?? [], freeSeats: g.freeSeats,
      managersOnline: g.managersOnline, pingMs: g.pingMs ?? 0 };
  }
  async function register() {
    if (host.busy || !host.game || host.closed || now() < host.retryAt) return;
    const sess = host.session;
    host.busy = true;
    host.state = STATE.REGISTERING;
    // The pass: a string, or why not ({ error }: fetchHostPass). One that did not come (the site restarting in a deploy,
    // no answer) is "not available now" and is asked again; a refusal keeps its reason for the page (the owner's report
    // of 15 December 2026: no link and no reason).
    const got = await Promise.resolve().then(hostPass).catch(() => ({ error: 'unavailable' }));
    if (stale(sess)) return;
    const pass = typeof got === 'string' && got ? got : typeof got?.pass === 'string' && got.pass ? got.pass : null;
    host.listPass = typeof got?.listPass === 'string' ? got.listPass : null;
    host.pcPass = typeof got?.pcPass === 'string' ? got.pcPass : null;
    if (!pass) {
      host.busy = false;
      const why = got?.error ?? 'no_pass';
      host.retryAt = now() + RETRY_MS;
      if (why === 'unavailable') host.state = STATE.UNAVAILABLE;
      else host.state = STATE.REFUSED, host.refusal = why;
      return;
    }
    const g = host.game;
    const body = { ...g, hostPass: pass, plainPc: cfg.plainPc, ...pcFields(), ...(host.code ? { code: host.code, hostToken: host.token } : {}) };
    let r = await call('POST', '/v1/games', { body });
    if (!stale(sess) && r.result === LH.API_ERROR && (r.code === 'not_host' || r.code === 'code_in_use') && host.code) {   // a new code
      host.code = host.token = '';
      r = await call('POST', '/v1/games', { body: { ...g, hostPass: pass, plainPc: cfg.plainPc, ...pcFields() } });
    }
    if (stale(sess)) {                                 // its game closed meanwhile: the entry it made goes
      if (r.result === LH.OK && r.json?.code && r.json?.hostToken) call('DELETE', `/v1/games/${r.json.code}`, { token: r.json.hostToken });
      return;
    }
    host.busy = false;
    if (r.result === LH.OK && r.json?.code && r.json?.hostToken) {
      host.code = r.json.code, host.token = r.json.hostToken, host.state = STATE.OPEN, host.refusal = '';
      host.sentPassword = g.password ?? '', host.sentPlain = cfg.plainPc, host.sentPc = cfg.pcAddress;
      host.beatMs = Math.min(60, Math.max(5, r.json.heartbeatSeconds | 0 || 30)) * 1000;
      keepCode(g, host.code, host.token);
      log(`online: the game is open as ${host.code}`);
      beatLater();
      sendListing();
    } else if (r.result === LH.FULL_TODAY || r.result === LH.UNAVAILABLE) {
      host.retryAt = now() + RETRY_MS, host.state = r.result === LH.FULL_TODAY ? STATE.FULL_TODAY : STATE.UNAVAILABLE;
    } else {
      host.state = STATE.REFUSED, host.refusal = r.code ?? '';
    }
  }
  // pcAddress with the site's PC pass (onlinepass.mjs; the relay takes it on only with one, C193).
  const pcFields = () => ({ pcAddress: cfg.pcAddress, ...(cfg.pcAddress && host.pcPass ? { pcPass: host.pcPass } : {}) });
  function beatLater() {
    clearTimeout(host.timer);
    host.timer = setTimeout(beat, host.beatMs);
  }
  async function beat() {
    if (host.state !== STATE.OPEN || host.closed) return;
    const sess = host.session;
    const g = host.game, body = stateFields(g);
    if ((g.password ?? '') !== host.sentPassword) body.password = g.password ?? '';
    if (cfg.plainPc !== host.sentPlain) body.plainPc = cfg.plainPc;
    if (cfg.pcAddress !== host.sentPc) Object.assign(body, pcFields());
    // Open games: listed: true keeps the listing alive; false lets it go (online.mjs), so the moment the host unticks,
    // no heartbeat keeps the game listed even when the DELETE failed (the owner's report of 16 December 2026).
    const wasOn = listing.on;
    body.listed = wasOn;
    const r = await call('POST', `/v1/games/${host.code}/heartbeat`, { token: host.token, body });
    if (stale(sess)) return;                           // the heartbeat of a game that closed: nothing follows from it
    if (r.result === LH.OK) {
      touchCode(g);
      if ('password' in body) host.sentPassword = body.password;
      if ('plainPc' in body) host.sentPlain = body.plainPc;
      if ('pcAddress' in body) host.sentPc = body.pcAddress;
      if (!wasOn && !listing.on && (listing.state === 'removing' || listing.state === 'stuck')) {   // the lobby let it go
        listing.n++, listing.state = 'off', listing.error = '';
        log('online: Open games: off (the heartbeat)');
      }
    } else if (r.result === LH.API_ERROR && r.code === 'unknown_game') {
      host.state = STATE.REGISTERING; register(); return;                               // again, with code and token
    } else if (r.result === LH.API_ERROR && r.code === 'not_host') {
      host.code = host.token = '', host.state = STATE.REGISTERING; register(); return;
    }
    beatLater();
  }

  // ---- Open games ----
  async function sendListing() {
    const n = ++listing.n, sess = host.session;          // the newest ask wins
    if (!listing.on) {
      const was = listing.state;
      // Nothing listed (never, not yet, or refused), or no game open: off at once.
      if (was === 'off' || was === 'waiting' || (was === 'refused' && listing.error === 'no_list_pass') || host.state !== STATE.OPEN || !host.code || host.closed) {
        listing.state = 'off', listing.error = '';
        return;
      }
      // Listed: "removing" until the lobby says it is gone (the DELETE, or a heartbeat with listed: false). A
      // temporary failure is tried again; a lasting one says it is still listed, with Try again (onlineui.js).
      listing.state = 'removing', listing.error = '';
      for (let i = 0; ; i++) {
        const r = await call('DELETE', `/v1/games/${host.code}/listing`, { token: host.token });
        if (n !== listing.n || stale(sess)) return;
        if (r.result === LH.OK || (r.result === LH.API_ERROR && r.code === 'unknown_game')) { listing.state = 'off'; log('online: Open games: off'); return; }
        const temporary = r.result === LH.UNAVAILABLE || r.result === LH.FULL_TODAY;
        if (!temporary || i >= UNLIST_RETRY_MS.length) {
          listing.state = 'stuck', listing.error = r.code || 'unavailable';
          log(`online: Open games: still listed (${listing.error})`);
          return;
        }
        await new Promise((res) => setTimeout(res, UNLIST_RETRY_MS[i]));
        if (n !== listing.n || stale(sess)) return;
      }
    }
    if (host.state !== STATE.OPEN || !host.code || host.closed) { listing.state = 'waiting', listing.error = ''; return; }
    if (!host.listPass) { listing.state = 'refused', listing.error = 'no_list_pass'; return; }
    listing.state = 'sending';
    const r = await call('POST', `/v1/games/${host.code}/listing`, { token: host.token, body: { ...(listing.nick ? { nick: listing.nick } : {}), max: listing.max, listPass: host.listPass } });
    if (n !== listing.n || stale(sess)) return;
    if (r.result === LH.OK) { listing.state = 'on', listing.error = ''; keepCode(host.game, host.code, host.token, true); listing.was = true; }
    else listing.state = 'refused', listing.error = r.code || 'unavailable';
    log(`online: Open games: ${listing.state}${listing.error ? ` (${listing.error})` : ''}`);
  }
  // The listed games of this page's version (another version cannot be joined from here): { ok, games }.
  async function openGames() {
    if (!cfg.base) return { ok: false, games: [] };
    const r = await call('GET', '/v1/open-games');
    if (r.result !== LH.OK || !Array.isArray(r.json?.games)) return { ok: false, games: [] };
    return { ok: true, games: r.json.games.filter((g) => g && CODE_RE.test(g.code) && g.version === cfg.version) };
  }

  // ---- the invited game, for the joiner's list and the invite walk ----
  const fetched = { list: null, game: null }, asked = { list: 0, game: 0 };
  function gameFetch(code, slot) {
    const c = String(code || (slot === 'list' ? cfg.invite : '')).toUpperCase();
    const n = ++asked[slot];                           // an older answer never takes the place of a newer one
    if (!CODE_RE.test(c)) { fetched[slot] = { result: LH.OK, body: '' }; return; }   // no invite: no row (review C130)
    fetched[slot] = null;
    call('GET', `/v1/games/${c}`).then((r) => {
      if (n === asked[slot]) fetched[slot] = { result: r.result, body: r.result === LH.OK ? r.text : '' };
      // The invite's game is no longer in the list ("Unable To Join"): the page forgets the way back to it (invitenote.js).
      if (c === cfg.invite && r.result === LH.API_ERROR && r.code === 'unknown_game') { try { cfg.onInviteGone?.(c); } catch { /* the page's own */ } }
    });
  }

  // ---- links ----
  const links = new Map();
  let nextLink = 1;
  function newLink(props) {
    const l = { id: nextLink++, rx: [], rxBytes: 0, ended: false, plain: false, ...props };
    links.set(l.id, l);
    return l;
  }
  function received(l, bytes) {
    if (l.ended) return;
    l.rx.push(bytes);
    l.rxBytes += bytes.length;
    l.got = (l.got ?? 0) + bytes.length;
  }
  function read(l, n, peek) {
    if (!l.rxBytes) return l.ended ? false : null;
    const out = new Uint8Array(Math.min(n, l.rxBytes));
    let at = 0, i = 0;
    while (at < out.length) {
      const c = l.rx[i], k = Math.min(c.length, out.length - at);
      out.set(c.subarray(0, k), at);
      at += k;
      if (!peek) {
        if (k === c.length) l.rx.shift(); else { l.rx[0] = c.subarray(k); }
      } else i++;
    }
    if (!peek) l.rxBytes -= out.length;
    return out;
  }

  // ---- the host's relay connection ----
  const relay = { code: '', token: '', ws: null, open: false, resumed: false, retry: 1000, timer: null, stopped: true, waking: null,
    channels: new Map(), incoming: [], lastFrame: 0, pinger: null, fails: 0 };
  function hostConnect() {
    if (relay.stopped || !relay.code) return;
    let ws;
    const t0 = now();
    try { ws = new WebSocket(`${wsBase()}/v1/games/${relay.code}/relay?role=host&token=${encodeURIComponent(relay.token)}&resume=1`); }
    catch (e) { log(`online: host relay: the browser would not open the socket (${e?.name ?? 'error'}: ${e?.message ?? ''})`); relay.fails++; hostRetry(); return; }
    ws.binaryType = 'arraybuffer';
    relay.ws = ws, relay.open = false, relay.resumed = false;
    ws.onopen = () => {
      if (relay.ws !== ws) { try { ws.close(1000); } catch { /* closed */ } return; }   // stopped or replaced meanwhile
      relay.open = true, relay.retry = 1000;
      if (relay.fails) log(`online: host relay: open again after ${relay.fails} failed tries`);
      else log(`online: host relay: open (${now() - t0} ms)`);
      relay.fails = 0;
      // This page's first connection for the code: a fresh game (got: null), so friends kept from a page before a reload
      // are told to join again (4006, online-reload-pause). Later ones say what each channel has.
      let got = null;
      if (!relay.fresh) {
        got = {};
        for (const [ch, l] of relay.channels) if (!l.ended) got[ch] = l.got ?? 0;
      }
      relay.fresh = false;
      ws.send(JSON.stringify({ t: 'resume', got }));
    };
    ws.onmessage = (e) => {
      if (relay.ws !== ws) return;
      if (typeof e.data === 'string') return hostText(e.data);
      const b = new Uint8Array(e.data);
      const l = relay.channels.get(b[0]);
      if (l) received(l, b.slice(1));
    };
    const closed = (e) => {
      if (relay.ws !== ws) return;
      if (!relay.open) {
        relay.fails++;
        if (relay.fails <= 3 || relay.fails % 10 === 0) log(`online: host relay: closed before open (code ${e.code}, try ${relay.fails})`);
      } else log(`online: host relay: closed (code ${e.code})`);
      relay.ws = null, relay.open = false, relay.resumed = false;
      if (e.code === 4001 || e.code === 4004 || relay.stopped) {                       // replaced, or the game closed
        for (const l of relay.channels.values()) l.ended = true;
        relay.channels.clear();
        return;
      }
      hostRetry();                                                                     // the links wait (host away)
    };
    ws.onclose = closed;
    // A refused upgrade: a browser fires error, then close; some (Node's) fire only error.
    ws.onerror = () => { if (!relay.open) closed({ code: 1006 }); };
  }
  function hostRetry() {
    clearTimeout(relay.timer);
    relay.timer = setTimeout(hostConnect, relay.retry);
    relay.retry = Math.min(relay.retry * 2, 30000);
  }
  // Back on the page (phonehost.js): a broken connection comes back now, not at the end of its wait (up to 30 s). A
  // phone may also keep a WebSocket that died while the page was frozen and says nothing: when no pong comes in
  // WAKE_PONG_MS, it is let go and the host connects again (resume).
  function wake() {
    if (relay.stopped || !relay.code) return;
    if (!relay.ws) { clearTimeout(relay.timer); relay.retry = 1000; hostConnect(); return; }
    if (!relay.open || relay.waking) return;
    const ws = relay.ws;
    relay.waking = setTimeout(() => {
      relay.waking = null;
      if (relay.ws !== ws || relay.stopped) return;
      relay.ws = null, relay.open = false, relay.resumed = false;
      try { ws.close(4100, 'no pong'); } catch { /* closed */ }
      relay.retry = 1000;
      hostConnect();
    }, wakePongMs);
    try { ws.send('ping'); relay.lastFrame = now(); } catch { /* the close comes */ }
  }
  function hostText(text) {
    if (text === 'pong') { clearTimeout(relay.waking); relay.waking = null; return; }
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (m.t === 'resumed') {
      const got = m.got ?? {};
      for (const [ch, l] of [...relay.channels]) {
        if (!(ch in got)) { l.ended = true; relay.channels.delete(ch); continue; }   // the relay let it go
        if (!resend(l, got[ch])) { l.ended = true; relay.channels.delete(ch); relay.ws?.send(JSON.stringify({ t: 'kick', ch })); }
      }
      relay.resumed = true;
      for (const l of relay.channels.values()) flushSoon(l);
    } else if (m.t === 'open' && Number.isInteger(m.ch)) {
      const old = relay.channels.get(m.ch);
      if (old) old.ended = true;
      const l = newLink({ kind: 'host', ch: m.ch, plain: m.plain === true, got: 0, sent: 0, ring: [], ringBase: 0, ringBytes: 0,
        pending: [], pendingBytes: 0, timer: null, lastFrame: 0 });
      relay.channels.set(m.ch, l);
      relay.incoming.push(l);
    } else if (m.t === 'close' && Number.isInteger(m.ch)) {
      const l = relay.channels.get(m.ch);
      if (l) { l.ended = true; relay.channels.delete(m.ch); }
    }
  }
  // Sends again from the relay's count n: the bytes kept since then, and they count as sent.
  function resend(l, n) {
    if (n === l.sent) return true;
    if (n < l.ringBase || n > l.sent) return false;
    const all = concat(l.ring, l.ringBytes);
    frames(l, all.subarray(n - l.ringBase));
    return true;
  }
  function keep(l, bytes) {
    l.ring.push(bytes);
    l.ringBytes += bytes.length;
    while (l.ring.length > 1 && l.ringBytes - l.ring[0].length >= REPLAY_BYTES) {
      l.ringBytes -= l.ring[0].length;
      l.ringBase += l.ring.shift().length;
    }
  }

  // ---- sending: batches (relay.h) ----
  function concat(parts, n) {
    const out = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  function frames(l, bytes) {                         // one or more frames of the link's own size, on the open socket
    const ws = l.kind === 'host' ? relay.ws : l.ws, max = l.kind === 'host' ? HOST_FRAME : MANAGER_FRAME;
    for (let at = 0; at < bytes.length; at += max) {
      const part = bytes.subarray(at, at + max);
      if (l.kind === 'host') {
        const f = new Uint8Array(part.length + 1);
        f[0] = l.ch;
        f.set(part, 1);
        ws.send(f);
      } else ws.send(part);
    }
  }
  function canSend(l) { return l.kind === 'host' ? relay.open && relay.resumed : l.open; }
  function flush(l) {
    clearTimeout(l.timer);
    l.timer = null;
    if (!l.pendingBytes || !canSend(l)) return;
    const bytes = concat(l.pending, l.pendingBytes);
    l.pending = [], l.pendingBytes = 0;
    frames(l, bytes);
    if (l.kind === 'host') { keep(l, bytes); l.sent += bytes.length; }
    l.lastFrame = now();
  }
  function flushSoon(l) {
    if (l.timer || !l.pendingBytes) return;
    const wait = l.kind === 'host' ? (now() - l.lastFrame >= BATCH_MS ? QUIET_MS : BATCH_MS - (now() - l.lastFrame)) : JOIN_MS;
    l.timer = setTimeout(() => flush(l), Math.max(0, wait));
  }

  // ---- the joiner ----
  const joins = new Map();
  let nextJoin = 1;
  const joinCode = { unknown_game: RJ.GONE, version_mismatch: RJ.VERSION, wrong_password: RJ.PASSWORD,
    too_many_attempts: RJ.ATTEMPTS, name_not_allowed: RJ.NAME, bad_request: RJ.NAME, plain_not_allowed: RJ.GONE, game_full: RJ.FULL };
  async function join(j) {
    const r = await call('POST', `/v1/games/${j.code}/join`, { body: { version: j.version, name: j.name, password: j.password || undefined,
      ...(cfg.inviteOpen && j.code === cfg.invite ? { via: 'open' } : {}) } });
    if (j.cancelled) return;
    if (r.result === LH.FULL_TODAY) { j.state = RJ.FULL_TODAY; return; }
    if (r.result !== LH.OK) {
      j.state = r.result === LH.API_ERROR ? joinCode[r.code] ?? RJ.UNAVAILABLE : RJ.UNAVAILABLE;
      if (r.code === 'version_mismatch') j.hostVersion = r.json?.hostVersion ?? '';
      return;
    }
    log(`online: join ${j.code}: the lobby gave a ticket; opening the relay socket`);
    const t0 = now();
    let ws;
    try { ws = new WebSocket(`${wsBase()}/v1/games/${j.code}/relay?role=manager&ticket=${encodeURIComponent(r.json.ticket)}`); }
    catch (e) { log(`online: join ${j.code}: the browser would not open the relay socket (${e?.name ?? 'error'}: ${e?.message ?? ''})`); j.state = RJ.RELAY_DOWN; return; }
    ws.binaryType = 'arraybuffer';
    const l = newLink({ kind: 'join', code: j.code, ws, open: false, pending: [], pendingBytes: 0, timer: null, lastFrame: 0, hostAway: false });
    ws.onopen = () => {
      l.open = true;
      log(`online: join ${j.code}: the relay socket is open (${now() - t0} ms)`);
      if (j.cancelled) { ws.close(1000); return; }
      j.link = l.id, j.state = RJ.OK;
      keepJoined(j);
      l.pinger = setInterval?.(() => { if (l.open && now() - l.lastFrame >= PING_MS) { ws.send('ping'); l.lastFrame = now(); } }, PING_MS);
    };
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') { received(l, new Uint8Array(e.data)); return; }
      if (e.data === '{"t":"away"}') l.hostAway = true;
      else if (e.data === '{"t":"reload"}') l.hostReload = true;
      else if (e.data === '{"t":"back"}') l.hostAway = false, l.hostReload = false;
    };
    ws.onclose = (e) => {
      const before = !l.open;
      l.open = false, l.ended = true, l.closeCode = e.code;
      clearInterval?.(l.pinger);
      if (before && !l.told) {
        l.told = true;
        log(`online: join ${j.code}: the relay refused the socket (code ${e.code}, ${now() - t0} ms)`);
        if (j.state < 0) whyRefused(j);                // a browser cannot read why: the relay says (relay-state)
      } else if (!before) log(`online: join ${j.code}: the relay socket closed (code ${e.code})`);
      if (!before && e.code === CLOSE_HOST_RESTARTED) rejoinWhenBack(j);
    };
    ws.onerror = () => { if (!l.open) ws.onclose({ code: 1006 }); };
  }
  // The host is back with a fresh game (its page reloaded): once its relay connection is there, the page joins again
  // (takeRejoin; onlineui.js loads the invite). Asked for at most RELOAD_HOLD_MS and a minute.
  function rejoinWhenBack(j) {
    const r = { code: j.code, open: Boolean(cfg.inviteOpen && j.code === cfg.invite), ready: false, until: now() + RELOAD_HOLD_MS + 60000 };
    rejoin = r;
    log(`online: join ${j.code}: the host's page reloaded and is back: joining again once it is connected`);
    const ask = async () => {
      if (rejoin !== r) return;
      const s = await call('GET', `/v1/games/${r.code}/relay-state`);
      if (rejoin !== r) return;
      if (s.result === LH.OK && s.json?.host === 'connected') { r.ready = true; return; }
      if ((s.result === LH.API_ERROR && s.code === 'unknown_game') || now() >= r.until) { rejoin = null; log(`online: join ${r.code}: the host did not come back`); return; }
      setTimeout(ask, REJOIN_POLL_MS);
    };
    ask();
  }
  // After a refused socket: host away or not connected, no seat, the game gone, or (the relay says all is well, or does
  // not answer) the relay does not answer this browser.
  async function whyRefused(j) {
    const r = await call('GET', `/v1/games/${j.code}/relay-state`);
    if (j.cancelled || j.state >= 0) return;
    if (r.result === LH.OK) {
      log(`online: join ${j.code}: relay-state host ${r.json?.host} seats ${r.json?.seats}`);
      j.state = r.json?.host !== 'connected' ? RJ.HOST_AWAY : r.json?.seats === 0 ? RJ.FULL : RJ.RELAY_DOWN;
    } else if (r.result === LH.API_ERROR && r.code === 'unknown_game') {
      log(`online: join ${j.code}: relay-state: the game is gone`);
      j.state = RJ.GONE;
    } else {
      log(`online: join ${j.code}: relay-state did not answer (${r.code || r.result})`);
      j.state = RJ.RELAY_DOWN;
    }
  }
  const setInterval = globalThis.setInterval?.bind(globalThis), clearInterval = globalThis.clearInterval?.bind(globalThis);

  const self = {
    // ---- the page ----
    configure(c = {}) { Object.assign(cfg, c); },
    // A friend's invite: the engine's next idle walks the original's screens to the game (win/invite.c).
    // open: the invite came from Open games (?via=open): its join counts against the host's Open games limit (C169).
    invite(code, { open = false } = {}) {
      const c = String(code ?? '').toUpperCase();
      if (!CODE_RE.test(c)) return false;
      cfg.invite = c, cfg.pendingLink = `cm0102://join/${c}/`, cfg.inviteOpen = Boolean(open);
      return true;
    },
    // The friend's page drops its invite: the friend joins from the PC game instead (onlineui.js), not also here.
    // Its note in the tab (invitenote.js) goes too, so a reload does not bring it back.
    dropInvite() {
      const c = cfg.invite;
      cfg.invite = '', cfg.pendingLink = '', cfg.inviteOpen = false;
      if (c) { try { cfg.onInviteGone?.(c); } catch { /* the page's own */ } }
    },
    // Joining from the PC game by address (features.js online-pc-address; onlinepc.mjs). pcInfo: the relay's address
    // for the game to type, and where the arming goes, or null (not offered by this relay). pcGame: the invited game's
    // public view ({ pcAddress, password, name }), or null. armPc: arms this computer's IPv4 for the game:
    // { ok, address, armSeconds } or { ok: false, error } (online.mjs MESSAGES codes; 'network' when there is no answer).
    async pcInfo() {
      if (!cfg.base) return null;
      const r = await call('GET', '/v1/pc');
      return r.result === LH.OK && r.json?.address && /^https:\/\//.test(r.json.arm ?? '') ? r.json : null;
    },
    async pcGame(code) {
      if (!cfg.base || !CODE_RE.test(String(code))) return null;
      const r = await call('GET', `/v1/games/${code}`);
      return r.result === LH.OK ? r.json?.game ?? null : null;
    },
    async armPc(info, code, password) {
      try {
        const res = await fetch(`${info.arm.replace(/\/+$/, '')}/v1/games/${code}/pc`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(password ? { password } : {}) });
        const j = await res.json().catch(() => null);
        if (res.ok && j?.address) return { ok: true, address: j.address, armSeconds: j.armSeconds };
        return { ok: false, error: j?.error ?? 'network' };
      } catch { return { ok: false, error: 'network' }; }
    },
    // The hosted game's name and database (reloadpause.js: the name a resume types), or null.
    hostGame: () => (host.game && !host.closed ? { name: String(host.game.name ?? ''), database: String(host.game.database ?? '') } : null),
    // relayDown: the host's relay connection failed 3 times in a row: friends cannot reach the game (onlineui.js says so).
    hostInfo: () => ({ state: host.state, code: host.code, refusal: host.refusal, offline: hostOff, session: host.session,
      relayDown: !relay.stopped && !relay.open && relay.fails >= 3 }),
    hostAway: () => [...links.values()].some((l) => l.kind === 'join' && !l.ended && l.hostAway),
    // online-reload-pause: the host's page reloaded (or closed); the game waits for it.
    hostReloading: () => [...links.values()].some((l) => l.kind === 'join' && !l.ended && l.hostAway && l.hostReload),
    // The host is back from a reload and connected: { code, open } once, for the page to join again; else null.
    takeRejoin() { if (!rejoin?.ready) return null; const r = rejoin; rejoin = null; return { code: r.code, open: r.open }; },
    rejoinWaiting: () => Boolean(rejoin),
    // The code of the game this page has joined while its relay link is live, else '' (invitenote.js joinWatcher).
    joinedCode() {
      for (const l of links.values()) if (l.kind === 'join' && l.open && !l.ended) return l.code;
      return '';
    },
    // Open games: list the hosted game with this nickname, or null to unlist it; what came of it; the finder's list.
    // Open games: the host's tick (on), nickname and limit; what came of it; the finder's list.
    setListing({ on, nick, max } = {}) {
      if (nick !== undefined) listing.nick = String(nick ?? '').trim();
      if (Number.isInteger(max) && max >= 2 && max <= 16) listing.max = max;
      if (on !== undefined) listing.choice = Boolean(on), listing.on = Boolean(on);
      sendListing();
    },
    // byDefault: no tick this hosted game yet; reserved: the career has other human managers (their places are kept).
    // Before a game is hosted (none yet, or the last one closed): the next game's, the host's choice or else listed.
    listingInfo() {
      const idle = host.state === STATE.NONE || host.state === STATE.CLOSED || host.closed;
      const on = idle ? listing.choice ?? true : listing.on;
      return { on, nick: listing.nick, max: listing.max, state: idle ? (on ? 'waiting' : 'off') : listing.state, error: idle ? '' : listing.error,
        byDefault: listing.choice === null, reserved: !idle && (host.game?.humanClubs?.length ?? 0) > 1, wasListed: !idle && listing.was };
    },
    openGames,

    // ---- My games (features.js online-my-games): this browser's careers hosted and games joined, newest first ----
    // No host token leaves here. live: the career is the game hosted now, open online.
    myGames() {
      const valid = (r) => r && typeof r === 'object' && CODE_RE.test(r.code);
      const order = (a, b) => (b.at || 0) - (a.at || 0);
      const hosted = Object.entries(storedCodes() ?? {}).filter(([, r]) => valid(r) && !r.hidden).map(([key, r]) => ({ key, ...shown(r ?? {}),
        clubs: Array.isArray(r.clubs) ? r.clubs.filter((c) => typeof c === 'string') : [], season: Number.isInteger(r.season) ? r.season : 0,
        at: Number(r.at) || 0, code: r.code, listed: Boolean(r.listed), career: text(r.career), live: host.state === STATE.OPEN && !host.closed && host.code === r.code })).sort(order);
      const joined = Object.entries(storedJoined()).filter(([code, r]) => CODE_RE.test(code) && r && typeof r === 'object').map(([code, r]) => ({ code,
        ...shown({ ...r, humanClubs: r.clubs }), at: Number(r.at) || 0 })).sort(order);
      return { hosted, joined };
    },
    // Remove: a hosted career's row is hidden (its code stays, so a friend's old link works when it is hosted again,
    // which shows it again); a joined game is forgotten.
    forgetGame(kind, key) {
      if (kind === 'hosted') {
        const all = storedCodes();
        if (!all?.[key] || typeof all[key] !== 'object') return;
        all[key].hidden = true;
        try { storage?.setItem(CODES_STORE, JSON.stringify(all)); } catch { /* no storage */ }
      } else if (kind === 'joined') {
        const all = storedJoined();
        delete all[key];
        writeJoined(all);
      }
    },
    // The code Host again gives this career (lobbyHost's rule, C170): 'same', or 'new' (none kept, or one that was in Open
    // games for a hosting that is not listed).
    hostAgainCode(key, listOn) {
      const kept = storedCodes()?.[key];
      return kept && CODE_RE.test(kept.code) && typeof kept.token === 'string' && (!kept.listed || listOn) ? 'same' : 'new';
    },
    // Whether a game's host is online now (the lobby's relay-state): connected, away, not_connected, gone (no such game
    // in the lobby), or unknown (no answer).
    async hostOnline(code) {
      if (!cfg.base || !CODE_RE.test(code)) return 'unknown';
      const r = await call('GET', `/v1/games/${code}/relay-state`);
      if (r.result === LH.OK && ['connected', 'away', 'not_connected'].includes(r.json?.host)) return r.json.host;
      return r.result === LH.API_ERROR && r.code === 'unknown_game' ? 'gone' : 'unknown';
    },

    // ---- the engine (Module.cmOnline) ----
    enabled: () => cfg.enabled && Boolean(cfg.base) && (cfg.allowed ? Boolean(cfg.allowed()) : true),
    // Hosting: a member (Squad Player and up), or a Club Legend while online-play is early (onlineui.js). The engine's
    // Start Network Game is refused without it (host/net_web.c), and the page says why.
    canHost: () => self.enabled() && Boolean(cfg.host()),
    hostRefused: () => { try { cfg.onHostRefused(); } catch { /* the page's own */ } },
    version: () => cfg.version,
    // The words of a join refused for another version, in the page's language (loader.js); the engine draws them.
    versionLine: () => String(cfg.versionLine() || VERSION_LINE),
    // waits for the account. The invite taken: the page's note of it goes (invitenote.js: an invite is used once).
    takeLink() {
      if (!self.enabled()) return '';
      const l = cfg.pendingLink; cfg.pendingLink = '';
      if (l) { try { cfg.onInviteTaken?.(); } catch { /* the page's own */ } }
      return l;
    },

    lobbyHost(json) {
      let g;
      try { g = JSON.parse(json); } catch { return; }
      const fresh = host.closed || host.state === STATE.CLOSED || !host.session;
      if (fresh) newSession();      // a new hosted game
      host.game = g;
      if (fresh) {
        const kept = storedCodes()[careerKey(g)];
        try { listing.on = listing.choice ?? Boolean(cfg.listDefault(g)); } catch { listing.on = false; }
        // C170 (the owner, 16 December 2026): a code that was in Open games, which anyone could read, is not the code of
        // an unlisted hosting: that one gets a new code, which becomes the career's.
        if (kept && CODE_RE.test(kept.code) && typeof kept.token === 'string' && (!kept.listed || listing.on)) host.code = kept.code, host.token = kept.token;
        listing.n++;
        listing.state = listing.on ? 'waiting' : 'off', listing.error = '', listing.was = false;
      }
      const again = host.state === STATE.FULL_TODAY || host.state === STATE.UNAVAILABLE
        || (host.state === STATE.REFUSED && PASS_REFUSALS.has(host.refusal));     // the pass is asked again now and then
      if (host.state === STATE.NONE || (again && now() >= host.retryAt)) register();
    },
    // Ask for the pass again now (the player signed in, or became a member): a refusal of the pass, or a lobby that was
    // not available, is tried again at the next lobbyHost.
    hostRetry() {
      if (host.closed || host.busy) return;
      const passRefused = host.state === STATE.REFUSED && PASS_REFUSALS.has(host.refusal);
      if (passRefused || host.state === STATE.UNAVAILABLE || host.state === STATE.FULL_TODAY) {
        host.retryAt = 0;
        if (passRefused) host.state = STATE.NONE, host.refusal = '';
      }
    },
    // The engine: this game hosts while the game's Online play option is off (win/net_lobby.c), so no entry is made.
    hostOffline(on) { hostOff = Boolean(on); },
    lobbyClose() {
      if (host.closed) return;
      host.closed = true;
      clearTimeout(host.timer);
      if (host.state === STATE.OPEN && host.code) call('DELETE', `/v1/games/${host.code}`, { token: host.token });
      host.state = host.state === STATE.NONE ? STATE.NONE : STATE.CLOSED;
      host.code = host.token = '';
      listing.choice = null, listing.n++;                         // the listing went with the game; the next decides anew
      listing.state = listing.on ? 'waiting' : 'off';
    },
    // The Options box's Network tab (win/options_screen.c, through net_lobby.c and net_test.c): the game code's link,
    // as Online -> Host and join gives it (onlineui.js inviteUrl), and its Test: the browser's own lobby answers.
    inviteLink: (code) => (site && CODE_RE.test(String(code)) ? `${site.replace(/\/+$/, '')}/?join=${code}` : ''),
    // A try that has no answer within testMs ends as "the lobby does not answer", so Test can run again (the owner,
    // 16 December 2026): the timer ends it even where a stalled fetch ignores the abort, and a late answer of an
    // ended try changes nothing.
    testStart() {
      if (test.state === NT.RUNNING) return;
      if (!cfg.base) { test = { state: NT.NO_ADDRESS, ms: 0 }; return; }
      test = { state: NT.RUNNING, ms: 0 };
      const n = ++testTry, t0 = now(), abort = typeof AbortController === 'function' ? new AbortController() : null;
      const end = (state, ms, why) => {
        if (n !== testTry || test.state !== NT.RUNNING) return;
        clearTimeout(timer);
        test = { state, ms };
        log(`online: connection test: ${state === NT.WORKS ? `works (${ms} ms)` : `failed (${why})`}`);
      };
      const timer = setTimeout(() => { abort?.abort(); end(NT.LOBBY_DOWN, 0, `no answer in ${testMs} ms`); }, testMs);
      call('GET', '/v1/health', { signal: abort?.signal }).then((r) => {
        if (r.result === LH.OK) end(NT.WORKS, Math.max(0, now() - t0));
        else end(r.result === LH.FULL_TODAY ? NT.FULL_TODAY : NT.LOBBY_DOWN, 0, r.result);
      });
    },
    // line: the page's own words for a success ("Lobby reachable": the Test checks the lobby, not the connection used
    // to play); '' for the rest, which the engine words (net_errors.c net_test_text).
    testState: () => ({ ...test, line: test.state === NT.WORKS ? String(cfg.testLine(test.ms) ?? '') : '' }),
    lobbyState: () => ({ state: host.state, code: host.code, token: host.token, refusal: host.refusal }),
    lobbyGameFetch(code) { gameFetch(code, code ? 'game' : 'list'); },
    lobbyGameTake(list) { const k = list ? 'list' : 'game', a = fetched[k]; fetched[k] = null; return a; },

    relayHost(code, token) {
      if (relay.code === code && relay.token === token && !relay.stopped) return;
      self.relayHostStop(false);
      Object.assign(relay, { code, token, stopped: false, retry: 1000, fails: 0, fresh: true });
      hostConnect();
      relay.pinger = setInterval?.(() => { if (relay.open && now() - relay.lastFrame >= PING_MS) { relay.ws.send('ping'); relay.lastFrame = now(); } }, PING_MS);
    },
    relayHostStop(finish, closeCode = 1000) {
      if (relay.stopped) return;
      relay.stopped = true;
      clearTimeout(relay.timer);
      clearInterval?.(relay.pinger);
      clearTimeout(relay.waking);
      relay.waking = null;
      if (finish) for (const l of relay.channels.values()) flush(l);
      for (const l of relay.channels.values()) l.ended = true;
      relay.channels.clear();
      relay.incoming = [];
      if (relay.ws) { try { relay.ws.close(closeCode, closeCode === CLOSE_HOST_RELOAD ? 'reload' : undefined); } catch { /* closed */ } }
      relay.ws = null, relay.open = false, relay.code = relay.token = '';
    },
    // Phone hosting (phonehost.js): the page is back in view; whether this page hosts a game with its relay connection.
    wake,
    hosting: () => !relay.stopped && Boolean(relay.code),
    // The host's save when it leaves the page (phonehost.js): the page asks once, the engine takes the ask at its screen
    // loop (win/net_session.c) and says whether it saved.
    askSave() { saveAsk = true; },
    takeSaveAsk() { const a = saveAsk; saveAsk = false; return a; },
    hostSaved(saved) { try { cfg.onSaved(Boolean(saved)); } catch { /* the page's own */ } },
    // The online save (online-reload-pause, reloadpause.js): the page asks now and then while it hosts; the engine
    // takes the ask at its screen loop (win/net_session.c) and writes "<game> (online).sav", never the career's own save.
    // files: { online, career }, the file names without .sav, when it saved.
    askOnlineSave() { onlineSaveAsk = true; },
    takeOnlineSaveAsk() { const a = onlineSaveAsk; onlineSaveAsk = false; return a; },
    onlineSaved(saved, files = null) {
      // My games' Host again (restoreNetworkGame) needs the career's save file name: the online save names it.
      if (saved && host.game && !host.closed) keepCareer(host.game, files?.career);
      try { cfg.onOnlineSaved(Boolean(saved), files); } catch { /* the page's own */ }
    },
    relayTake() { const l = relay.incoming.shift(); return l && !l.ended ? { link: l.id, ch: l.ch } : null; },

    joinStart(code, version, name, password) {
      const j = { id: nextJoin++, code: String(code).toUpperCase(), version, name, password, state: -1, link: 0, hostVersion: '' };
      joins.set(j.id, j);
      join(j);
      return j.id;
    },
    joinState(id) {
      const j = joins.get(id);
      if (!j) return { state: RJ.UNAVAILABLE };
      if (j.state >= 0) {
        joins.delete(id);
        // The page says it in the player's language too (onlineui.js: the host away, a phone that switched apps).
        if (j.state !== RJ.OK) { try { cfg.onJoinRefused(j.state, { open: Boolean(cfg.inviteOpen && j.code === cfg.invite) }); } catch { /* the page's own */ } }
      }
      return { state: j.state, link: j.link, hostVersion: j.hostVersion };
    },
    joinCancel(id) { const j = joins.get(id); if (j) { j.cancelled = true; joins.delete(id); } },

    linkRecv(id, n, peek) { const l = links.get(id); return l ? read(l, n, peek) : false; },
    linkAvail(id) { const l = links.get(id); return !l ? -1 : l.rxBytes ? l.rxBytes : l.ended ? -1 : 0; },
    linkSend(id, bytes) {
      const l = links.get(id);
      if (!l || l.ended) return -1;
      l.pending.push(bytes);
      l.pendingBytes += bytes.length;
      flushSoon(l);
      return bytes.length;
    },
    linkClose(id) {
      const l = links.get(id);
      if (!l) return;
      links.delete(id);
      flush(l);
      if (l.kind === 'host') {
        if (!l.ended && relay.ws && relay.open) relay.ws.send(JSON.stringify({ t: 'kick', ch: l.ch }));
        if (relay.channels.get(l.ch) === l) relay.channels.delete(l.ch);
      } else if (l.ws) { try { l.ws.close(1000); } catch { /* closed */ } }
      l.ended = true;
    },
    linkPlain: (id) => (links.get(id)?.plain ? 1 : 0),
    // The page ends: the entry closes, and every connection and timer stops. reload (online-reload-pause): the host's
    // page reloads or closes and its game waits: no DELETE, and the relay socket closes with 4005, not 1000.
    stop({ reload = false } = {}) {
      if (reload && host.state === STATE.OPEN && host.code) {
        host.closed = true;
        clearTimeout(host.timer);
        log(`online: the page reloads: ${host.code} waits for it`);
      } else self.lobbyClose();
      self.relayHostStop(false, reload ? CLOSE_HOST_RELOAD : 1000);
      rejoin = null;
      for (const l of links.values()) if (l.kind === 'join') { clearInterval?.(l.pinger); try { l.ws?.close(1000); } catch { /* closed */ } }
      links.clear();
    },
    // Tests: the host's connection breaks with no normal close, as when a phone freezes the tab (the relay sees any
    // code but 1000 as the host away).
    // stay: the page does not connect again (a phone page that iOS has paused), so the host stays away.
    _breakHost(stay = false, code = 4100) { if (stay) { relay.stopped = true; clearTimeout(relay.timer); clearInterval?.(relay.pinger); } try { relay.ws?.close(code, 'test'); } catch { /* closed */ } },
  };
  return self;
}
