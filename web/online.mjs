// The lobby and relay of online play in the browser (docs/specs/2026-12-14-browser-online-play-spec.md, slice 1;
// docs/research/2026-12-14-browser-online-play.md). Its own Fly app, cm0102-online (web/deploy/online/), so that a
// deploy of the site never cuts a running game.
//
// It speaks the API of the PC Bosman Edition's lobby and relay (server/README.md, "API contract (version 1)"), so the
// game's network code (src/recomp_rt/win/lobby.c, relay.c) works with it as it is. The differences:
// - A new game needs a host pass (onlinepass.mjs): the register body carries hostPass, from cm0102.app's
//   /api/online/host-pass for a member. At most MAX_GAMES_PER_ACCOUNT open games for each account.
// - Games are private (the owner, 14 December 2026): GET /v1/games lists none; a friend joins by the game's code.
// - Open games (features.js online-open-games; the owner, 16 December 2026): a host may list its game for anyone to find,
//   POST /v1/games/<code>/listing { nick?, max, listPass } with its host token (the list pass from cm0102.app says the
//   account may list: onlinepass.mjs), and unlist it with DELETE. GET /v1/open-games gives the listed games with a
//   place free and a host connected to the relay: the nickname, the clubs, the database, the date, the players of the
//   host's limit (max, 2 to 16; 2 when none, one against one; the original has no limit of its own but its 16 places)
//   and whether PC players may join. The limit is Open games' only (C169, the owner, 16 December 2026): it counts the
//   host and the players who joined from Open games (a join with via: "open", its ticket and channel marked so);
//   friends with the link or code always join, up to the original's 16. Once Open games' places are taken, the game
//   leaves the list at once, and the lobby and the relay refuse an Open games join (game_full). A listing shows for LIST_SECONDS after the listing or the host's last heartbeat (a host
//   whose page stopped beating is not shown, and is again at its next heartbeat); it goes with the game. Off by default: a game is never listed unless its host asks.
// - Everything is in memory. A restart ends the games; a host registers again with its code and token (the token is
//   a keyed hash of the code, so it still checks after a restart), and its human managers join again.
// - No invite page here: the invite link is on cm0102.app (slice 3).
// - A friend on the standard PC game joins through our desktop app (spec, slice 6): its join asks for a plain ticket
//   ("client": "plain"), which only a game whose host allows it (plainPc) gives; the relay marks the channel
//   {"t":"open","ch":n,"plain":true}, and the host lets it in without its BOSMAN HELLO check.
// - Or with no download (features.js online-pc-address; onlinepc.mjs): the game types this app's own IPv4 address in
//   Join Network Game. Its host turns on pcAddress too. The friend's invite page arms the friend's IPv4 first, once and
//   for a short while, with the game password checked here as for any join: POST /v1/games/<code>/pc, called on an
//   address that has only an IPv4 record (review C128, C129). GET /v1/pc gives that address and the arming's.
// - Host away (spec, hosting from a phone): a host that connects with resume=1 may lose its connection for up to
//   HOST_AWAY_SECONDS (a phone that switched apps). Its human managers stay connected and get {"t":"away"}; their bytes
//   are held; the game does not expire. The host comes back with the same token and first sends
//   {"t":"resume","got":{"<ch>":<bytes it has from that channel>}} (or "got": null for a fresh start: the old
//   channels end). The relay answers {"t":"resumed","got":{"<ch>":<bytes it has from the host for that channel>}},
//   sends each channel's bytes from the host's count, then the managers get {"t":"back"}. The host sends again its own
//   bytes from the relay's count. Such a host does not use channel 255 (its frames to 255 are dropped).
// - A host's reload (features.js online-reload-pause; docs/specs/2026-12-16-online-reload-pause.md): its page closes with
//   4005 and sends no DELETE. The game is held RELOAD_HOLD_SECONDS, also with no friend connected; friends get
//   {"t":"away"} then {"t":"reload"}. The host back with its code and token and a new gameId takes the code again, and
//   the friends' channels end with 4006 (host_restarted), as at a resume line with got: null: their pages join again.
// - The page calls it from cm0102.app: answers carry CORS headers for CM_ONLINE_ORIGINS, and a WebSocket with an
//   Origin header must come from one of them (the PC game sends none).
//
// Privacy (spec 0.7.0, Q26): no log line holds an internet address, a token or a name. Addresses are kept only as
// hashes with a random salt that is never stored, in memory, for the limits.
import http from 'node:http';
import { createHash, randomBytes, timingSafeEqual, pbkdf2Sync } from 'node:crypto';
import { WebSocketServer } from 'ws';
import { keyed, verifyPass, verifyListPass, verifyPcPass } from './onlinepass.mjs';
import { nameAllowed } from './onlinefilter.mjs';
import { ARM_SECONDS, createPcBridge, ipv4Of } from './onlinepc.mjs';

export const API = 1;
export const HEARTBEAT_SECONDS = 30;
export const EXPIRE_SECONDS = 90;
export const TICKET_SECONDS = 60;
export const MAX_GAMES_PER_ACCOUNT = 2;
export const MAX_OPEN_GAMES = 300;
export const MAX_MANAGERS = 16;
export const MAX_BODY_BYTES = 4096;
export const MAX_FRAME_BYTES = 1024 * 1024;
export const MAX_QUEUED_BYTES = 4 * 1024 * 1024;     // a socket that does not read this much is ended (relay.c, 4 MiB)
export const ALL_MANAGERS = 255;
export const CALL_LIMIT = 180;                        // calls in 60 s from one address (server/README.md, "Floods")
export const WRITE_LIMIT = 20;                        // registers, joins and closes in 60 s from one address
export const MAX_FAILED_PER_ADDRESS = 5;              // wrong passwords in one minute, for one game
export const MAX_FAILED_PER_GAME = 30;
export const HOST_AWAY_SECONDS = 600;
export const LIST_SECONDS = 70;                       // a listing without a heartbeat (every 30 s) goes after this
export const MAX_LISTED_SHOWN = 100;                  // the newest listings that GET /v1/open-games gives
export const MANAGER_FRAME_BYTES = 64 * 1024;     // a human manager sends clicks (about 70 bytes); a bigger frame closes it
export const CHANNEL_QUEUE_BYTES = 1024 * 1024;    // a channel's bytes waiting toward the host; past it, that channel ends (C136)
export const REPLAY_BYTES = 64 * 1024;           // a channel's bytes to a resume host kept for a resend
export const HELD_BYTES = 256 * 1024;            // a channel's bytes held while its host is away; past it, the channel ends
export const CLOSE_HOST_LEFT = 4000, CLOSE_REPLACED = 4001, CLOSE_KICKED = 4003, CLOSE_GAME_CLOSED = 4004;
// A host's page that reloads (or closes) closes its socket with CLOSE_HOST_RELOAD (features.js online-reload-pause;
// docs/specs/2026-12-16-online-reload-pause.md): the game is held RELOAD_HOLD_SECONDS (the owner, 16 December 2026: 5
// minutes), with or without friends. The host back with a fresh game (a resume line with got: null, or a register of its
// own away code with a new gameId) ends the friends' channels with CLOSE_HOST_RESTARTED, so their pages join again.
export const CLOSE_HOST_RELOAD = 4005, CLOSE_HOST_RESTARTED = 4006, RELOAD_HOLD_SECONDS = 300;
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

const MESSAGES = {
  bad_request: ['The request was not valid', 400], name_not_allowed: ['That name is not allowed', 400],
  not_found: ['Not found', 404], method_not_allowed: ['Not allowed', 405], unknown_game: ['The game is no longer open', 404],
  not_host: ['Only the host can do this', 401], no_pass: ['Hosting needs a membership', 401],
  too_many_games: ['You already have 2 open online games', 429], game_already_open: ['This game is already open online', 409],
  version_mismatch: ['The host plays a different version', 409], wrong_password: ['Wrong password', 403],
  too_many_attempts: ['Too many wrong passwords, try again in a minute', 429], bad_ticket: ['The join step expired, join again', 401],
  relay_full: ['The game has 16 human managers', 409], plain_not_allowed: ['This game does not take friends on the PC game', 403], host_not_connected: ['The host is not connected', 409],
  upgrade_required: ['This address needs a WebSocket connection', 426], lobby_full: ['Online games are full, try again later', 503],
  unavailable: ['Online games are not available now, try again later', 503], forbidden: ['Not allowed from this site', 403],
  no_list_pass: ['Listing a game in Open games is not open to you yet', 403],
  game_full: ['The game has all the players its host wants', 409], code_in_use: ['This game code is hosted now', 409],
  pc_ipv6: ['Joining from the PC game needs an IPv4 connection', 409], pc_busy: ['Someone at this internet address is joining from the PC game now, try again in 2 minutes', 409],
  pc_too_many: ['Too many tries from this internet address, try again in 10 minutes', 429],
};

// --- Fields (server/src/validate.ts, the same rules) ---

class FieldError extends Error {
  constructor(field, code = 'bad_request') { super(field); this.field = field; this.code = code; }
}
const LATIN1_TEXT = /^[\x20-\x7e\xa0-\xff]+$/;
const obj = (b) => { if (typeof b !== 'object' || b === null || Array.isArray(b)) throw new FieldError('body'); return b; };
function text(o, field, max) {
  const v = o[field];
  if (typeof v !== 'string') throw new FieldError(field);
  const t = v.trim();
  if (!t.length || t.length > max || !LATIN1_TEXT.test(t)) throw new FieldError(field);
  return t;
}
function playerName(o, field) {
  const t = text(o, field, 40);
  if (!nameAllowed(t)) throw new FieldError(field, 'name_not_allowed');
  return t;
}
function int(o, field, min, max) {
  const v = o[field];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new FieldError(field);
  return v;
}
function version(o) {
  if (typeof o.version !== 'string' || !/^[0-9A-Za-z.+-]{1,24}$/.test(o.version)) throw new FieldError('version');
  return o.version;
}
function day(o) {
  if (typeof o.day !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(o.day)) throw new FieldError('day');
  return o.day;
}
function clubs(o, field = 'humanClubs') {
  const v = o[field];
  if (!Array.isArray(v) || v.length > MAX_MANAGERS) throw new FieldError(field);
  return v.map((_, i) => {
    let t;
    try { t = text(v, i, 40); } catch { throw new FieldError(field); }
    if (!nameAllowed(t)) throw new FieldError(field, 'name_not_allowed');
    return t;
  });
}
function password(o) {
  const v = o.password;
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || v.length > 64) throw new FieldError('password');
  return v;
}
function flag(o, field) {
  if (o[field] === undefined) return null;
  if (typeof o[field] !== 'boolean') throw new FieldError(field);
  return o[field];
}
export function parseRegister(body) {
  const o = obj(body);
  if (typeof o.gameId !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(o.gameId)) throw new FieldError('gameId');
  const opt = (f, read) => (o[f] === undefined || o[f] === null ? null : read());
  return {
    gameId: o.gameId,
    hostPass: typeof o.hostPass === 'string' ? o.hostPass : null,
    info: {
      name: playerName(o, 'name'), hostName: playerName(o, 'hostName'), version: version(o), database: playerName(o, 'database'),
      season: int(o, 'season', 1900, 2200), day: day(o), humanClubs: clubs(o),
      awayClubs: o.awayClubs === undefined ? [] : clubs(o, 'awayClubs'),
      freeSeats: int(o, 'freeSeats', 0, MAX_MANAGERS), managersOnline: int(o, 'managersOnline', 0, MAX_MANAGERS),
      pingMs: o.pingMs === undefined ? 0 : int(o, 'pingMs', 0, 9999),
    },
    plainPc: flag(o, 'plainPc') ?? false,
    pcAddress: flag(o, 'pcAddress') ?? false,
    pcPass: typeof o.pcPass === 'string' ? o.pcPass : null,
    password: password(o),
    code: opt('code', () => { if (typeof o.code !== 'string' || !CODE_RE.test(o.code)) throw new FieldError('code'); return o.code; }),
    hostToken: opt('hostToken', () => { if (typeof o.hostToken !== 'string' || o.hostToken.length > 128) throw new FieldError('hostToken'); return o.hostToken; }),
  };
}
export function parseHeartbeat(body) {
  if (body === null || body === undefined) return {};
  const o = obj(body), out = {};
  if (o.season !== undefined) out.season = int(o, 'season', 1900, 2200);
  if (o.day !== undefined) out.day = day(o);
  if (o.humanClubs !== undefined) out.humanClubs = clubs(o);
  if (o.awayClubs !== undefined) out.awayClubs = clubs(o, 'awayClubs');
  if (o.freeSeats !== undefined) out.freeSeats = int(o, 'freeSeats', 0, MAX_MANAGERS);
  if (o.managersOnline !== undefined) out.managersOnline = int(o, 'managersOnline', 0, MAX_MANAGERS);
  if (o.pingMs !== undefined) out.pingMs = int(o, 'pingMs', 0, 9999);
  const plainPc = flag(o, 'plainPc');
  const pw = o.password === undefined ? undefined : password(o);
  return { info: out, password: pw, plainPc, pcAddress: flag(o, 'pcAddress'), pcPass: typeof o.pcPass === 'string' ? o.pcPass : null, listed: flag(o, 'listed') };
}
// A listing's nickname (none: the clubs say who): at most 24 characters, filtered as names are, never an email
// address; its limit of players, host included: 2 to 16, 2 when none.
export function parseListing(body) {
  const o = obj(body);
  let nick = null;
  if (o.nick !== undefined && o.nick !== null && !(typeof o.nick === 'string' && !o.nick.trim())) {
    nick = text(o, 'nick', 24);
    if (nick.includes('@') || !nameAllowed(nick)) throw new FieldError('nick', 'name_not_allowed');
  }
  const max = o.max === undefined ? 2 : int(o, 'max', 2, MAX_MANAGERS);
  return { nick, max, listPass: typeof o.listPass === 'string' ? o.listPass : null };
}
export function parseJoin(body) {
  const o = obj(body);
  if (o.client !== undefined && o.client !== 'plain') throw new FieldError('client');
  const plain = o.client === 'plain';
  // The standard game has no Bosman version: a plain join sends none, or any.
  if (o.via !== undefined && o.via !== 'open') throw new FieldError('via');
  return { version: plain && o.version === undefined ? null : version(o), name: playerName(o, 'name'), password: password(o), plain,
    open: !plain && o.via === 'open' };
}

// --- Helpers ---

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const sameText = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};
export function randomCode() {
  let out = '';
  while (out.length < 8) for (const b of randomBytes(16)) if (b < 248 && out.length < 8) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}
// The part of an address that names one home connection: an IPv6 home gets a /64.
export function addressPrefix(address) {
  const a = String(address ?? 'unknown').replace(/^::ffff:/, '');
  if (!a.includes(':')) return a;
  const [head, tail = ''] = a.toLowerCase().split('::');
  const h = head === '' ? [] : head.split(':'), t = tail === '' ? [] : tail.split(':');
  const groups = a.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':');
}
const hashPassword = (pw, salt) => pbkdf2Sync(pw, salt, 20000, 32, 'sha256');

// secret: CM_ONLINE_SECRET (the same as the main server's). origins: the pages that may call it (CORS, WebSocket
// Origin). now(): the clock (tests). trustProxy: read Fly-Client-IP (on Fly; off in tests, which use the socket).
// pc: joining from the PC game by address (onlinepc.mjs), or null: { address: this app's IPv4 that the game types, arm:
// the IPv4-only https address of this app for the arming, proxyProto: the TCP port's PROXY line (Fly) }.
export function createOnline({ secret, origins = ['https://cm0102.app'], now = () => Date.now(), log = (t) => console.log(t), trustProxy = true, pc = null } = {}) {
  if (!secret) throw new Error('online: CM_ONLINE_SECRET is not set');
  const salt = randomBytes(32);                       // for the address hashes; never stored
  const games = new Map();                            // code -> game
  const byGameId = new Map();                         // gameId -> code
  const limits = new Map();                           // address hash -> { since, calls, writes }
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES + 1 });

  const clientAddress = (req) => (trustProxy && req.headers['fly-client-ip']) || req.socket.remoteAddress;
  const addressKey = (req) => createHash('sha256').update(salt).update(addressPrefix(clientAddress(req))).digest('hex');
  const hostToken = (code) => b64(keyed(secret, 'host', code));
  const isHost = (code, token) => typeof token === 'string' && sameText(token, hostToken(code));

  // --- HTTP answers ---
  function cors(req) {
    const o = req.headers.origin;
    // A page reads X-Bosman-Api (online.js: an answer without it is not the lobby's) only when the answer exposes it.
    return o && origins.includes(o) ? { 'Access-Control-Allow-Origin': o, 'Access-Control-Expose-Headers': 'X-Bosman-Api, Retry-After', Vary: 'Origin' } : {};
  }
  function json(req, res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Bosman-Api': String(API), 'Cache-Control': 'no-store', ...cors(req), ...headers });
    res.end(JSON.stringify(body));
  }
  function fail(req, res, error, extra = {}, headers = {}) {
    const [message, status] = MESSAGES[error];
    json(req, res, status, { error, message, ...extra }, headers);
  }
  function readBody(req, required) {
    return new Promise((resolve, reject) => {
      let n = 0; const parts = [];
      req.on('data', (c) => { n += c.length; if (n > MAX_BODY_BYTES) { reject(new FieldError('body')); req.destroy(); } else parts.push(c); });
      req.on('end', () => {
        const t = Buffer.concat(parts).toString('utf8');
        if (!t.trim()) { if (required) reject(new FieldError('body')); else resolve(null); return; }
        try { resolve(JSON.parse(t)); } catch { reject(new FieldError('body')); }
      });
      req.on('error', reject);
    });
  }
  const bearer = (req) => /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? null;

  // At most CALL_LIMIT calls and WRITE_LIMIT writes in 60 s from one address.
  function within(key, write) {
    const t = now();
    let l = limits.get(key);
    if (!l || t - l.since >= 60000) { l = { since: t, calls: 0, writes: 0 }; limits.set(key, l); }
    l.calls++;
    if (write) l.writes++;
    return l.calls <= CALL_LIMIT && l.writes <= WRITE_LIMIT;
  }

  // --- Games ---
  const pcOffered = (g) => Boolean(bridge && g.plainPc && g.pcAddress);
  const view = (g) => ({ code: g.code, ...g.info, password: g.password !== null, ...(pcOffered(g) ? { pcAddress: true } : {}) });
  // Open games. Players: the host and the human managers who came from Open games (C169). Friends with the link or
  // code, and the places a career keeps for its managers, are the host's own and do not count.
  const players = (g) => 1 + g.openChans.size;
  const atLimit = (g) => Boolean(g.listing) && players(g) >= g.listing.max;     // Open games' places are taken
  const listed = (g, t) => g.listing && g.listing.until > t && g.host && !g.awayUntil && g.info.freeSeats > 0 && players(g) < g.listing.max
    && g.managers.size < MAX_MANAGERS;
  const openView = (g) => ({ code: g.code, nick: g.listing.nick, clubs: g.info.humanClubs, database: g.info.database, season: g.info.season,
    day: g.info.day, players: players(g), max: g.listing.max, plainPc: g.plainPc, password: g.password !== null, version: g.info.version });
  const gamesOf = (account, except) => [...games.values()].filter((g) => g.account === account && g.code !== except).length;
  function closeSockets(g, hostCode, hostReason) {
    for (const ws of g.managers.values()) safeClose(ws, CLOSE_HOST_LEFT, 'host_left');
    g.managers.clear();
    g.plain.clear();
    g.openChans.clear();
    g.chans.clear();
    g.awayUntil = 0;
    if (g.host) safeClose(g.host, hostCode, hostReason);
    g.host = null;
  }
  function remove(g, hostCode = CLOSE_GAME_CLOSED) {
    if (games.get(g.code) !== g) return;
    games.delete(g.code);
    if (byGameId.get(g.gameId) === g.code) byGameId.delete(g.gameId);
    closeSockets(g, hostCode, 'game_closed');
  }
  function prune() {
    const t = now(), limit = t - EXPIRE_SECONDS * 1000;
    for (const g of [...games.values()]) {
      if (g.awayUntil > t) continue;                 // its host is away: the game waits
      if (g.awayUntil) awayOver(g);
      if (g.lastSeen <= limit) remove(g);
    }
    for (const [k, l] of limits) if (now() - l.since >= 60000) limits.delete(k);
  }
  const passwordRecord = (pw) => { if (pw === null) return null; const s = randomBytes(16); return { salt: s, hash: hashPassword(pw, s) }; };

  // pcAddress on only with a PC pass of the game's own account (online-pc-address is Club Legends first; C193).
  const pcAllowed = (on, pass, account) => on === true && verifyPcPass(secret, pass, now()) === account;
  function register(input, account) {
    const { gameId, info, code: oldCode, hostToken: oldToken } = input;
    input = { ...input, pcAddress: pcAllowed(input.pcAddress, input.pcPass, account) };
    if ((oldCode === null) !== (oldToken === null)) return ['bad_request', { field: oldCode === null ? 'code' : 'hostToken' }];
    if (oldCode !== null) {
      // Again, after a lost heartbeat or a restart of this app.
      if (!isHost(oldCode, oldToken)) return ['not_host'];
      const old = games.get(oldCode);
      if (old && old.account !== account) return ['not_host'];
      // One code for a career (a new hosting, a new gameId, with the stored code): not while that game is hosted. Its own
      // host back from a reload (online-reload-pause: away, not connected) takes it: the friends are told to join again.
      if (old && old.gameId !== gameId && old.host) return ['code_in_use'];
      const takeBack = Boolean(old && old.gameId !== gameId && old.awayUntil > now());
      const open = byGameId.get(gameId);
      if (open !== undefined && open !== oldCode) return ['game_already_open', { code: open }];
      if (gamesOf(account, oldCode) >= MAX_GAMES_PER_ACCOUNT) return ['too_many_games'];
      if (!old && games.size >= MAX_OPEN_GAMES) return ['lobby_full'];
      if (takeBack) {
        for (const ch of [...old.managers.keys()]) endChannel(old, ch, CLOSE_HOST_RESTARTED, 'host_restarted');
        old.awayUntil = 0;
        old.listing = null;
      }
      if (old) {
        if (byGameId.get(old.gameId) === oldCode) byGameId.delete(old.gameId);
        Object.assign(old, { gameId, info, plainPc: input.plainPc, pcAddress: input.pcAddress, password: passwordRecord(input.password), lastSeen: now() });
      } else {
        games.set(oldCode, newGame(oldCode, gameId, account, info, input.password, input.plainPc, input.pcAddress));
      }
      byGameId.set(gameId, oldCode);
      return [null, 200, oldCode];
    }
    const open = byGameId.get(gameId);
    if (open !== undefined) return ['game_already_open', { code: open }];
    if (gamesOf(account) >= MAX_GAMES_PER_ACCOUNT) return ['too_many_games'];
    if (games.size >= MAX_OPEN_GAMES) return ['lobby_full'];
    let code;
    do code = randomCode(); while (games.has(code));
    games.set(code, newGame(code, gameId, account, info, input.password, input.plainPc, input.pcAddress));
    byGameId.set(gameId, code);
    return [null, 201, code];
  }
  function newGame(code, gameId, account, info, pw, plainPc = false, pcAddress = false) {
    return { code, gameId, account, info, plainPc, pcAddress, password: passwordRecord(pw), lastSeen: now(), host: null, managers: new Map(),
      plain: new Set(), openChans: new Set(), chans: new Map(), resume: false, resumed: true, awayUntil: 0, listing: null,
      usedTickets: new Map(), failed: { since: 0, count: 0 }, failedBy: new Map() };
  }

  function join(g, input, addrKey) {
    if (input.open && atLimit(g)) return ['game_full'];
    if (input.plain && !g.plainPc) return ['plain_not_allowed'];
    if (!input.plain && input.version !== g.info.version) return ['version_mismatch', { hostVersion: g.info.version }];
    if (g.password !== null) {
      const t = now();
      const fresh = (f) => (f && t - f.since < 60000 ? f : { since: t, count: 0 });
      g.failed = fresh(g.failed);
      const mine = fresh(g.failedBy.get(addrKey));
      g.failedBy.set(addrKey, mine);
      if (mine.count >= MAX_FAILED_PER_ADDRESS || g.failed.count >= MAX_FAILED_PER_GAME) return ['too_many_attempts'];
      const ok = input.password !== null && timingSafeEqual(hashPassword(input.password, g.password.salt), g.password.hash);
      if (!ok) { mine.count++; g.failed.count++; return ['wrong_password']; }
    }
    return [null, mint(g, input.plain ? 'p' : input.open ? 'o' : 'm')];
  }
  function mint(g, kind) {
    const exp = now() + TICKET_SECONDS * 1000, nonce = b64(randomBytes(12));
    return `${exp}.${nonce}.${kind}.${b64(keyed(secret, 'ticket', `${g.code}|${exp}|${nonce}|${kind}`))}`;
  }
  // The PC game's connection from an armed address (onlinepc.mjs): a plain ticket, made here, as the password was
  // checked at the arming. Only while the host still takes PC friends by address.
  const bridge = pc ? createPcBridge({ ticket: (code) => { const g = games.get(code); return g && pcOffered(g) ? mint(g, 'p') : null; },
    relayUrl: () => `ws://127.0.0.1:${server.address().port}`, now, proxyProto: Boolean(pc.proxyProto), log, ...(pc.limits ?? {}) }) : null;
  function checkTicket(g, ticket) {
    const p = String(ticket ?? '').split('.');
    if (p.length !== 4 || !/^\d{1,16}$/.test(p[0]) || !/^[mpo]$/.test(p[2])) return null;
    const exp = Number(p[0]), t = now();
    if (exp <= t || exp > t + TICKET_SECONDS * 1000) return null;
    if (!sameText(p[3], b64(keyed(secret, 'ticket', `${g.code}|${exp}|${p[1]}|${p[2]}`)))) return null;
    if (p[2] === 'p' && !g.plainPc) return null;      // the host turned plain joins off since
    for (const [n, e] of g.usedTickets) if (e <= t) g.usedTickets.delete(n);
    if (g.usedTickets.has(p[1])) return null;
    g.usedTickets.set(p[1], exp);
    return { plain: p[2] === 'p', open: p[2] === 'o' };
  }

  // --- Routes ---
  async function route(req, res) {
    const url = new URL(req.url, 'http://online');
    const parts = url.pathname.split('/').filter(Boolean);
    const method = req.method;
    if (url.pathname === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok\n'); return; }
    if (method === 'OPTIONS') {
      res.writeHead(204, { ...cors(req), 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
      res.end();
      return;
    }
    const write = method === 'DELETE' || (method === 'POST' && (parts.length === 2 || parts[3] === 'join' || parts[3] === 'listing' || parts[3] === 'pc'));
    const addrKey = addressKey(req);
    if (!within(addrKey, write)) { req.resume(); fail(req, res, 'unavailable', {}, { 'Retry-After': '60' }); return; }
    prune();
    if (parts[0] !== 'v1') { req.resume(); fail(req, res, 'not_found'); return; }
    if (parts.length === 2 && parts[1] === 'health') { req.resume(); method === 'GET' ? json(req, res, 200, { ok: true, api: API }) : fail(req, res, 'method_not_allowed'); return; }
    if (parts.length === 2 && parts[1] === 'pc') {
      req.resume();
      if (method !== 'GET') { fail(req, res, 'method_not_allowed'); return; }
      bridge ? json(req, res, 200, { address: pc.address, arm: pc.arm, armSeconds: ARM_SECONDS }) : fail(req, res, 'not_found');
      return;
    }
    if (parts.length === 2 && parts[1] === 'open-games') {
      req.resume();
      if (method !== 'GET') { fail(req, res, 'method_not_allowed'); return; }
      const t = now();
      const shown = [...games.values()].filter((g) => listed(g, t)).sort((a, b) => b.listing.since - a.listing.since).slice(0, MAX_LISTED_SHOWN);
      json(req, res, 200, { games: shown.map(openView), listSeconds: LIST_SECONDS });
      return;
    }
    if (parts[1] !== 'games') { req.resume(); fail(req, res, 'not_found'); return; }
    if (parts.length === 2) {
      if (method === 'GET') { req.resume(); json(req, res, 200, { games: [], heartbeatSeconds: HEARTBEAT_SECONDS }); return; }
      if (method !== 'POST') { req.resume(); fail(req, res, 'method_not_allowed'); return; }
      const input = parseRegister(await readBody(req, true));
      const account = verifyPass(secret, input.hostPass, now());
      if (!account) { fail(req, res, 'no_pass'); return; }
      const [error, a, b] = register(input, account);
      if (error) { fail(req, res, error, a); return; }
      json(req, res, a, { code: b, hostToken: hostToken(b), heartbeatSeconds: HEARTBEAT_SECONDS, expireSeconds: EXPIRE_SECONDS });
      return;
    }
    const code = parts[2];
    if (!CODE_RE.test(code) || parts.length > 4) { req.resume(); fail(req, res, 'unknown_game'); return; }
    const g = games.get(code);
    if (parts.length === 3) {
      req.resume();
      if (method === 'GET') { g ? json(req, res, 200, { game: view(g) }) : fail(req, res, 'unknown_game'); return; }
      if (method !== 'DELETE') { fail(req, res, 'method_not_allowed'); return; }
      if (!g) { fail(req, res, 'unknown_game'); return; }
      if (!isHost(code, bearer(req))) { fail(req, res, 'not_host'); return; }
      remove(g);
      json(req, res, 200, { ok: true });
      return;
    }
    if (parts[3] === 'heartbeat') {
      if (method !== 'POST') { req.resume(); fail(req, res, 'method_not_allowed'); return; }
      const beat = parseHeartbeat(await readBody(req, false));
      if (!g) { fail(req, res, 'unknown_game'); return; }
      if (!isHost(code, bearer(req))) { fail(req, res, 'not_host'); return; }
      Object.assign(g.info, beat.info);
      // Open games: listed: true keeps a listing (it shows while these come); false ends it (the host unticked: a DELETE
      // that failed is made good); a heartbeat without it keeps nothing.
      if (beat.listed === false) g.listing = null;
      else if (beat.listed === true && g.listing) g.listing.until = now() + LIST_SECONDS * 1000;
      if (beat.password !== undefined) g.password = passwordRecord(beat.password);
      if (beat.plainPc !== null) g.plainPc = beat.plainPc;
      if (beat.pcAddress !== null) g.pcAddress = pcAllowed(beat.pcAddress, beat.pcPass, g.account);
      g.lastSeen = now();
      json(req, res, 200, { ok: true });
      return;
    }
    if (parts[3] === 'join') {
      if (method !== 'POST') { req.resume(); fail(req, res, 'method_not_allowed'); return; }
      const input = parseJoin(await readBody(req, true));
      if (!g) { fail(req, res, 'unknown_game'); return; }
      const [error, ticket] = join(g, input, addrKey);
      if (error) { fail(req, res, error, ticket); return; }
      json(req, res, 200, { ticket, expireSeconds: TICKET_SECONDS });
      return;
    }
    // Arms the caller's IPv4 for a connection of the PC game (onlinepc.mjs): the password is checked as for a join (its
    // limits too), and failures count toward the address's guess limit.
    if (parts[3] === 'pc') {
      if (method !== 'POST' || !bridge) { req.resume(); fail(req, res, bridge ? 'method_not_allowed' : 'not_found'); return; }
      // Only the site's own pages (a browser always names its page): another site cannot arm its visitor's address.
      if (req.headers.origin && !origins.includes(req.headers.origin)) { req.resume(); fail(req, res, 'forbidden'); return; }
      const address = ipv4Of(clientAddress(req));
      if (!address) { req.resume(); fail(req, res, 'pc_ipv6'); return; }
      if (!bridge.mayArm(address)) { req.resume(); fail(req, res, 'pc_too_many', {}, { 'Retry-After': '600' }); return; }
      const body = obj(await readBody(req, false) ?? {});
      const pw = password(body);
      if (!g || !pcOffered(g)) { bridge.armFailed(address); fail(req, res, g ? 'plain_not_allowed' : 'unknown_game'); return; }
      if (!g.host || g.awayUntil) { fail(req, res, 'host_not_connected'); return; }
      const [error, extra] = join(g, { plain: true, version: null, password: pw, open: false }, addrKey);
      if (error) { if (error === 'wrong_password') bridge.armFailed(address); fail(req, res, error, extra); return; }
      if (!bridge.arm(address, g.code)) { fail(req, res, 'pc_busy'); return; }
      json(req, res, 200, { address: pc.address, armSeconds: ARM_SECONDS });
      return;
    }
    if (parts[3] === 'listing') {
      if (method !== 'POST' && method !== 'DELETE') { req.resume(); fail(req, res, 'method_not_allowed'); return; }
      const input = method === 'POST' ? parseListing(await readBody(req, true)) : (req.resume(), null);
      if (!g) { fail(req, res, 'unknown_game'); return; }
      if (!isHost(code, bearer(req))) { fail(req, res, 'not_host'); return; }
      if (!input) { g.listing = null; json(req, res, 200, { ok: true }); return; }
      if (verifyListPass(secret, input.listPass, now()) !== g.account) { fail(req, res, 'no_list_pass'); return; }
      g.listing = { nick: input.nick, max: input.max, since: g.listing?.since ?? now(), until: now() + LIST_SECONDS * 1000 };
      json(req, res, 200, { ok: true, listSeconds: LIST_SECONDS });
      return;
    }
    if (parts[3] === 'relay') { req.resume(); fail(req, res, 'upgrade_required'); return; }
    // Whether a friend can join now, and why not: a browser cannot read why the relay refused its socket (the owner's
    // report of 15 December 2026, "the relay does not answer"), so the page asks here after a refused socket.
    if (parts[3] === 'relay-state') {
      req.resume();
      if (method !== 'GET') { fail(req, res, 'method_not_allowed'); return; }
      if (!g) { fail(req, res, 'unknown_game'); return; }
      const host = g.host && !g.awayUntil ? 'connected' : g.awayUntil > now() ? 'away' : 'not_connected';
      json(req, res, 200, { host, seats: Math.max(0, MAX_MANAGERS - g.managers.size) });
      return;
    }
    req.resume();
    fail(req, res, 'not_found');
  }

  // --- The relay ---
  function refuseUpgrade(socket, error) {
    const [message, status] = MESSAGES[error];
    const body = JSON.stringify({ error, message });
    socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nContent-Type: application/json\r\nX-Bosman-Api: 1\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
  }
  function upgrade(req, socket, head) {
    const url = new URL(req.url, 'http://online');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 4 || parts[0] !== 'v1' || parts[1] !== 'games' || parts[3] !== 'relay') return refuseUpgrade(socket, 'not_found');
    if (req.headers.origin && !origins.includes(req.headers.origin)) return refuseUpgrade(socket, 'forbidden');
    if (!within(addressKey(req), false)) return refuseUpgrade(socket, 'unavailable');
    prune();
    const g = games.get(parts[2]);
    if (!g) return refuseUpgrade(socket, 'unknown_game');
    const role = url.searchParams.get('role');
    if (role === 'host') {
      if (!isHost(g.code, url.searchParams.get('token'))) return refuseUpgrade(socket, 'not_host');
      const resume = url.searchParams.get('resume') === '1';
      wss.handleUpgrade(req, socket, head, (ws) => hostOpened(g, ws, resume));
      return;
    }
    if (role === 'manager') {
      if (!g.host || g.awayUntil) return refuseUpgrade(socket, 'host_not_connected');
      let ch = 0;
      while (g.managers.has(ch)) ch++;
      if (ch >= MAX_MANAGERS) return refuseUpgrade(socket, 'relay_full');
      if (atLimit(g) && url.searchParams.get('ticket')?.split('.')[2] === 'o') return refuseUpgrade(socket, 'game_full');
      const ticket = checkTicket(g, url.searchParams.get('ticket'));
      if (!ticket) return refuseUpgrade(socket, 'bad_ticket');
      g.managers.set(ch, null);                        // the channel is taken while the upgrade finishes
      socket.on('close', () => { if (g.managers.get(ch) === null) g.managers.delete(ch); });
      wss.handleUpgrade(req, socket, head, (ws) => managerOpened(g, ws, ch, ticket.plain, ticket.open));
      return;
    }
    refuseUpgrade(socket, 'bad_request');
  }
  const pass = (ws, data) => {
    if (!ws || ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount > MAX_QUEUED_BYTES) { safeClose(ws, 1008, 'slow'); return; }
    ws.send(data);
  };
  const sendText = (ws, o) => { if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(o)); };   // C135: never a null socket
  const openLine = (g, ch) => (g.plain.has(ch) ? { t: 'open', ch, plain: true } : { t: 'open', ch });
  const live = (g) => g.host && g.resumed && !g.awayUntil;

  // A channel's bytes to a resume host: { base, up, chunks: [{ off, buf }], down }. up: bytes the manager sent; the
  // chunks hold [base, up), the bytes the host may still lack; down: bytes the host sent to the channel.
  const chanOf = (g, ch) => {
    let c = g.chans.get(ch);
    if (!c) { c = { base: 0, up: 0, chunks: [], down: 0 }; g.chans.set(ch, c); }
    return c;
  };
  function keep(c, buf, limit) {                       // keeps at least the last `limit` bytes
    c.chunks.push({ off: c.up, buf });
    c.up += buf.length;
    while (c.chunks.length > 1 && c.up - c.chunks[1].off >= limit) c.chunks.shift();
    c.base = c.chunks[0].off;
  }
  function from(c, n) {                                // the bytes from count n, or null when they are gone
    if (n < c.base || n > c.up) return null;
    return Buffer.concat(c.chunks.map(({ off, buf }) => (off + buf.length <= n ? null : off >= n ? buf : buf.subarray(n - off))).filter(Boolean));
  }
  function endChannel(g, ch, code, reason) {
    const m = g.managers.get(ch);
    g.managers.delete(ch);
    g.plain.delete(ch);
    g.openChans.delete(ch);
    g.chans.delete(ch);
    safeClose(m, code, reason);
    if (live(g)) sendText(g.host, { t: 'close', ch });
  }
  function awayOver(g) {                               // the host did not come back in time
    g.awayUntil = 0;
    if (g.host && !g.resumed) g.resumed = true;       // a host that never sent its resume line starts afresh
    for (const ch of [...g.managers.keys()]) endChannel(g, ch, CLOSE_HOST_LEFT, 'host_left');
  }

  function hostOpened(g, ws, resume) {
    if (games.get(g.code) !== g) { safeClose(ws, CLOSE_GAME_CLOSED, 'game_closed'); return; }
    const old = g.host;
    g.host = ws;
    g.lastSeen = now();                                // C138: a host's connection counts as a heartbeat
    if (old) safeClose(old, CLOSE_REPLACED, 'replaced');
    g.resume = resume;
    g.resumed = !resume;
    if (!resume) {
      // As the PC host: a new connection learns the managers that are still connected.
      g.awayUntil = 0;
      g.chans.clear();
      for (const [ch, m] of g.managers) if (m) sendText(ws, openLine(g, ch));
    } else if (!g.awayUntil) {
      g.awayUntil = now() + HOST_AWAY_SECONDS * 1000;  // until its resume line: the managers' bytes are held
    }
    ws.on('message', (data, binary) => {
      if (g.host !== ws) return;
      if (!binary) {
        const t = data.toString();
        if (t === 'ping') { ws.send('pong'); return; }
        let m; try { m = JSON.parse(t); } catch { return; }
        if (m?.t === 'resume' && !g.resumed) { resumed(g, ws, m.got); return; }
        if (m?.t === 'kick' && Number.isInteger(m.ch)) safeClose(g.managers.get(m.ch), CLOSE_KICKED, 'kicked');
        return;
      }
      if (!g.resumed || data.length < 1) return;
      const ch = data[0], payload = data.subarray(1);
      if (ch === ALL_MANAGERS) { if (!g.resume) for (const m of g.managers.values()) pass(m, payload); return; }
      if (ch >= MAX_MANAGERS || !g.managers.get(ch)) return;
      if (g.resume) chanOf(g, ch).down += payload.length;
      pass(g.managers.get(ch), payload);
    });
    ws.on('close', (code) => {
      if (g.host !== ws) return;                       // a replaced connection
      g.host = null;
      if (code === 1000) { remove(g); return; }        // the game stopped hosting (relay.c: a normal close)
      const reload = code === CLOSE_HOST_RELOAD;
      if (g.resume && games.get(g.code) === g && (g.managers.size || reload)) {
        if (!g.awayUntil || reload) g.awayUntil = now() + (reload ? RELOAD_HOLD_SECONDS : HOST_AWAY_SECONDS) * 1000;
        // The exact away line first: old pages compare the whole text (online.js); new pages also read reload.
        for (const m of g.managers.values()) { sendText(m, { t: 'away' }); if (reload) sendText(m, { t: 'reload' }); }
        return;
      }
      g.awayUntil = 0;
      for (const ch of [...g.managers.keys()]) endChannel(g, ch, CLOSE_HOST_LEFT, 'host_left');
    });
    ws.on('error', () => {});
  }
  // A resume host's first line: got = { ch: bytes it has from that channel }, or null for a fresh start.
  function resumed(g, ws, got) {
    const answer = {};
    if (got === null || typeof got !== 'object') {
      // A fresh game (the page was reloaded): the friends may join again (online-reload-pause).
      for (const ch of [...g.managers.keys()]) endChannel(g, ch, CLOSE_HOST_RESTARTED, 'host_restarted');
    } else {
      for (const ch of [...g.managers.keys()]) {
        const n = got[ch];
        const c = chanOf(g, ch);
        const rest = Number.isInteger(n) ? from(c, n) : null;
        if (rest === null) { endChannel(g, ch, CLOSE_HOST_LEFT, 'host_left'); continue; }
        answer[ch] = c.down;
      }
    }
    g.resumed = true;
    g.awayUntil = 0;
    g.lastSeen = now();                                // C138: a host back from away counts as seen now
    sendText(ws, { t: 'resumed', got: answer });
    for (const ch of Object.keys(answer).map(Number)) {
      const rest = from(chanOf(g, ch), got[ch]);
      if (rest.length) toHost(g, ch, g.managers.get(ch), Buffer.concat([Buffer.from([ch]), rest]));
      sendText(g.managers.get(ch), { t: 'back' });
    }
    // Channels the host knew that ended while it was away.
    if (got && typeof got === 'object') for (const k of Object.keys(got)) if (!g.managers.has(Number(k))) sendText(ws, { t: 'close', ch: Number(k) });
  }
  // A channel's bytes toward the host. Each channel has its own share of what waits for a slow host: past
  // CHANNEL_QUEUE_BYTES that channel ends (1008), never the host (C136; relay.c ends the channel that is behind).
  function toHost(g, ch, m, out) {
    if (!g.host || g.host.readyState !== g.host.OPEN || !m) return;
    if ((m.waiting ?? 0) + out.length > CHANNEL_QUEUE_BYTES) { endChannel(g, ch, 1008, 'slow'); return; }
    m.waiting = (m.waiting ?? 0) + out.length;
    g.host.send(out, () => { m.waiting -= out.length; });
  }
  function managerOpened(g, ws, ch, plain, fromOpen = false) {
    if (games.get(g.code) !== g || !live(g)) { g.managers.delete(ch); safeClose(ws, CLOSE_HOST_LEFT, 'host_left'); return; }
    g.managers.set(ch, ws);
    if (plain) g.plain.add(ch); else g.plain.delete(ch);
    if (fromOpen) g.openChans.add(ch); else g.openChans.delete(ch);
    g.chans.delete(ch);
    sendText(g.host, openLine(g, ch));
    ws.on('message', (data, binary) => {
      if (!binary) {
        if (data.toString() === 'ping') ws.send('pong');
        else safeClose(ws, 1003, 'binary_only');
        return;
      }
      if (data.length > MANAGER_FRAME_BYTES) { safeClose(ws, 1009, 'too_big'); return; }
      if (g.managers.get(ch) !== ws) return;
      if (g.resume) {
        const c = chanOf(g, ch);
        keep(c, Buffer.from(data), live(g) ? REPLAY_BYTES : Infinity);
        if (!live(g)) {
          if (c.up - c.base > HELD_BYTES + REPLAY_BYTES) endChannel(g, ch, CLOSE_HOST_LEFT, 'host_left');
          return;
        }
      } else if (!g.host) { safeClose(ws, CLOSE_HOST_LEFT, 'host_left'); return; }
      const out = Buffer.allocUnsafe(data.length + 1);
      out[0] = ch;
      data.copy(out, 1);
      toHost(g, ch, ws, out);
    });
    ws.on('close', () => {
      if (g.managers.get(ch) !== ws) return;
      g.managers.delete(ch);
      g.plain.delete(ch);
      g.openChans.delete(ch);
      g.chans.delete(ch);
      if (live(g)) sendText(g.host, { t: 'close', ch });
    });
    ws.on('error', () => {});
  }

  const server = http.createServer((req, res) => {
    route(req, res).catch((e) => {
      if (res.headersSent) { res.destroy(); return; }
      if (e instanceof FieldError) fail(req, res, e.code, { field: e.field });
      else { log(`online: a request failed (${e?.name ?? 'error'})`); fail(req, res, 'unavailable'); }
    });
  });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    try { upgrade(req, socket, head); } catch { refuseUpgrade(socket, 'unavailable'); }
  });
  const timer = setInterval(prune, 5000);
  timer.unref();
  return {
    server,
    pc: bridge,                                        // its server listens on the game's port (main, below)
    close() { clearInterval(timer); for (const g of [...games.values()]) remove(g); wss.close(); server.close(); bridge?.close(); },
    // Test hooks: no address and no token.
    counts: () => ({ games: games.size, limits: limits.size }),
    dump: () => JSON.stringify([...games.values()].map((g) => ({ ...g, host: !!g.host, managers: [...g.managers.keys()] })), (k, v) => (Buffer.isBuffer(v) ? v.toString('hex') : v instanceof Map ? [...v.keys()] : v)),
  };
}

function safeClose(ws, code, reason) {
  try { ws?.close(code, reason); } catch { /* already closed */ }
}

// Started as the Fly app (web/deploy/online/): node online.mjs
if (import.meta.url === `file://${process.argv[1]}`) {
  const origins = (process.env.CM_ONLINE_ORIGINS ?? 'https://cm0102.app').split(',').map((s) => s.trim()).filter(Boolean);
  // Joining from the PC game by address (web/deploy/README.md, "Joining from the PC game by address"): only with the
  // app's dedicated IPv4 named. CM_PC_ARM_URL: an https address of this app with only an A record.
  const pcAddress = ipv4Of(process.env.CM_PC_ADDRESS), pcArm = process.env.CM_PC_ARM_URL ?? '';
  const pc = pcAddress && /^https:\/\/[a-z0-9.-]+$/.test(pcArm) ? { address: pcAddress, arm: pcArm, proxyProto: process.env.CM_PC_PROXY_PROTO !== '0' } : null;
  const online = createOnline({ secret: process.env.CM_ONLINE_SECRET, origins, pc });
  const port = Number(process.env.PORT ?? 8080);
  online.server.listen(port, '0.0.0.0', () => console.log(`online play: lobby and relay on port ${port}, for ${origins.join(', ')}`));
  if (online.pc) {
    const pcPort = Number(process.env.CM_PC_PORT ?? 6667);
    online.pc.server.listen(pcPort, '0.0.0.0', () => console.log(`online play: the PC game joins on port ${pcPort}`));
  }
}
