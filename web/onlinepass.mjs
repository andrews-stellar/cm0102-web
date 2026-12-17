// The host pass of online play in the browser (docs/specs/2026-12-14-browser-online-play-spec.md, slice 1).
//
// A member hosts a network game; a friend joins free. The relay app (online.mjs, its own Fly app) knows no accounts,
// so the main server gives a signed-in member a short pass, and the relay checks it when a game registers. Both apps
// hold the same secret, CM_ONLINE_SECRET (fly secrets set, never in the code). Without it the main server gives no
// pass and the relay registers no game.
//
//   POST /api/online/host-pass   a signed-in account → { pass, listPass?, expireSeconds }
//                                 401 signed out, 403 not a member at the level, 503 online play not set up
//
// Who may host: Squad Player and higher (levels.mjs). While the feature online-play is early (early.mjs; also before
// its line is in features.js, so its 14 days do not start before players can use it), Club Legends only.
//
// The list pass (Open games, features.js online-open-games): l1.<account>.<expiry ms>.<signature>, signed with its own
// key, given beside the host pass when the account may list its game for anyone to find: a Club Legend while Open games
// is early (or has no day yet), then every host. The relay lists a game only with one of the game's own account.
//
// The PC pass (joining from the PC game by address, features.js online-pc-address; review C193): c1.<account>.<expiry
// ms>.<signature>, its own key, beside the host pass for a Club Legend while that feature is early (or has no day yet),
// then for every host. The relay offers a game's PC port only with one of the game's own account.
//
// The pass: p1.<account>.<expiry ms>.<signature>. <account> is a keyed hash of the account id (no email, no id the
// relay could look up), so the relay can count an account's open games. The signature is an HMAC of the rest.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { atLeast } from './levels.mjs';
import { isEarly } from './early.mjs';

export const FEATURE = 'online-play';
export const LIST_FEATURE = 'online-open-games';
export const PC_FEATURE = 'online-pc-address';
export const PASS_SECONDS = 6 * 3600;              // an evening; the page asks for a new one when it runs out
const b64 = (buf) => Buffer.from(buf).toString('base64url');
// A key for one use, from the one secret: a pass can never be taken for a host token or the other way round.
export const keyed = (secret, use, text) => createHmac('sha256', secret).update(`${use}|${text}`).digest();

const sign = (kind, use) => (secret, sub, now = Date.now()) => {
  const account = b64(keyed(secret, 'account', String(sub))).slice(0, 22);
  const exp = now + PASS_SECONDS * 1000;
  return `${kind}.${account}.${exp}.${b64(keyed(secret, use, `${account}|${exp}`))}`;
};
// The account of a good pass, or null (wrong form, wrong signature, out of date).
const verify = (kind, use) => (secret, pass, now = Date.now()) => {
  if (!secret || typeof pass !== 'string' || pass.length > 200) return null;
  const m = /^([a-z]\d)\.([A-Za-z0-9_-]{22})\.(\d{13,16})\.([A-Za-z0-9_-]{43})$/.exec(pass);
  if (!m || m[1] !== kind) return null;
  const [, , account, exp, sig] = m;
  if (Number(exp) <= now || Number(exp) > now + PASS_SECONDS * 1000) return null;
  const want = keyed(secret, use, `${account}|${exp}`);
  const given = Buffer.from(sig, 'base64url');
  return given.length === want.length && timingSafeEqual(given, want) ? account : null;
};
export const signPass = sign('p1', 'pass'), verifyPass = verify('p1', 'pass');
export const signListPass = sign('l1', 'list'), verifyListPass = verify('l1', 'list');
export const signPcPass = sign('c1', 'pc'), verifyPcPass = verify('c1', 'pc');

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// userOf(req): the signed-in account { sub } or null (or a promise of it: cloud.mjs liveUserOf); levelOf(user): its level; early: early.mjs's store (or null).
export function createOnlinePass({ secret, userOf, levelOf, early = null, now = () => Date.now() }) {
  // A feature's day; no day (not in features.js yet, or the store did not answer) counts as early.
  async function stillEarly(key) {
    let day = null;
    try { day = (await early?.dates())?.[key] ?? null; } catch { day = null; }
    return !day || isEarly(day, now());
  }
  async function minLevel() { return (await stillEarly(FEATURE)) ? 'legend' : 'squad'; }
  return {
    on: Boolean(secret),
    minLevel,
    // true when the request was this module's
    async handle(req, res, url) {
      if (url.pathname !== '/api/online/host-pass') return false;
      req.resume();
      if (req.method !== 'POST') { send(res, 405, { error: 'POST only' }); return true; }
      if (!secret) { send(res, 503, { error: 'online play is not set up on this server' }); return true; }
      const user = await userOf(req);               // cloud.mjs liveUserOf is async
      if (!user) { send(res, 401, { error: 'sign in to host a network game' }); return true; }
      const need = await minLevel(), level = await levelOf(user);
      if (!atLeast(level, need)) {
        send(res, 403, { error: need === 'legend' ? 'hosting is for Club Legends while it is new' : 'hosting needs a Squad Player membership', need });
        return true;
      }
      const mayList = level === 'legend' || !(await stillEarly(LIST_FEATURE));
      const mayPc = level === 'legend' || !(await stillEarly(PC_FEATURE));
      send(res, 200, { pass: signPass(secret, user.sub, now()), ...(mayList ? { listPass: signListPass(secret, user.sub, now()) } : {}),
        ...(mayPc ? { pcPass: signPcPass(secret, user.sub, now()) } : {}), expireSeconds: PASS_SECONDS });
      return true;
    },
  };
}
