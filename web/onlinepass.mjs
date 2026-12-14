// The host pass of online play in the browser (docs/specs/2026-12-14-browser-online-play-spec.md, slice 1).
//
// A member hosts a network game; a friend joins free. The relay app (online.mjs, its own Fly app) knows no accounts,
// so the main server gives a signed-in member a short pass, and the relay checks it when a game registers. Both apps
// hold the same secret, CM_ONLINE_SECRET (fly secrets set, never in the code). Without it the main server gives no
// pass and the relay registers no game.
//
//   POST /api/online/host-pass   a signed-in account → { pass, expireSeconds }
//                                 401 signed out, 403 not a member at the level, 503 online play not set up
//
// Who may host: Squad Player and higher (levels.mjs). While the feature online-play is early (early.mjs; also before
// its line is in features.js, so its 14 days do not start before players can use it), Club Legends only.
//
// The pass: p1.<account>.<expiry ms>.<signature>. <account> is a keyed hash of the account id (no email, no id the
// relay could look up), so the relay can count an account's open games. The signature is an HMAC of the rest.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { atLeast } from './levels.mjs';
import { isEarly } from './early.mjs';

export const FEATURE = 'online-play';
export const PASS_SECONDS = 6 * 3600;              // an evening; the page asks for a new one when it runs out
const b64 = (buf) => Buffer.from(buf).toString('base64url');
// A key for one use, from the one secret: a pass can never be taken for a host token or the other way round.
export const keyed = (secret, use, text) => createHmac('sha256', secret).update(`${use}|${text}`).digest();

export function signPass(secret, sub, now = Date.now()) {
  const account = b64(keyed(secret, 'account', String(sub))).slice(0, 22);
  const exp = now + PASS_SECONDS * 1000;
  return `p1.${account}.${exp}.${b64(keyed(secret, 'pass', `${account}|${exp}`))}`;
}

// The account of a good pass, or null (wrong form, wrong signature, out of date).
export function verifyPass(secret, pass, now = Date.now()) {
  if (!secret || typeof pass !== 'string' || pass.length > 200) return null;
  const m = /^p1\.([A-Za-z0-9_-]{22})\.(\d{13,16})\.([A-Za-z0-9_-]{43})$/.exec(pass);
  if (!m) return null;
  const [, account, exp, sig] = m;
  if (Number(exp) <= now || Number(exp) > now + PASS_SECONDS * 1000) return null;
  const want = keyed(secret, 'pass', `${account}|${exp}`);
  const given = Buffer.from(sig, 'base64url');
  return given.length === want.length && timingSafeEqual(given, want) ? account : null;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

// userOf(req): the signed-in account { sub } or null (or a promise of it: cloud.mjs liveUserOf); levelOf(user): its level; early: early.mjs's store (or null).
export function createOnlinePass({ secret, userOf, levelOf, early = null, now = () => Date.now() }) {
  async function minLevel() {
    let day = null;
    try { day = (await early?.dates())?.[FEATURE] ?? null; } catch { day = null; }
    return !day || isEarly(day, now()) ? 'legend' : 'squad';
  }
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
      const need = await minLevel();
      if (!atLeast(await levelOf(user), need)) {
        send(res, 403, { error: need === 'legend' ? 'hosting is for Club Legends while it is new' : 'hosting needs a Squad Player membership', need });
        return true;
      }
      send(res, 200, { pass: signPass(secret, user.sub, now()), expireSeconds: PASS_SECONDS });
      return true;
    },
  };
}
