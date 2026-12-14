// Payments for Cloud Saves (web/README.md, "Cloud saves", "Payments"). Players buy them as a Buy Me a Coffee membership:
// Buy Me a Coffee takes the payment and tells this server about the membership with signed
// webhooks that name the supporter's email; the account of that Google email has Cloud Saves while the membership runs.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const DAY = 86400000;

// ---- Buy Me a Coffee memberships ----
// The webhook (bmc-webhooks-openapi.json, "Signature verification"): x-signature-sha256 is the hex HMAC-SHA256 of the
// raw body with the webhook's signing secret. null when it holds, else why not.
export function checkCoffeeSignature(header, rawBody, secret) {
  if (typeof header !== 'string' || !header) return 'no x-signature-sha256';
  const want = createHmac('sha256', secret).update(rawBody).digest();
  const hex = header.trim().replace(/^sha256=/i, '');
  const got = /^[0-9a-f]+$/i.test(hex) ? Buffer.from(hex, 'hex') : Buffer.alloc(0);
  return got.length === want.length && timingSafeEqual(got, want) ? null : 'an x-signature-sha256 that does not match';
}

// The store's record of the memberships of an email: members/<sha256 of the email>.json. The key holds no email.
export const normalEmail = (email) => String(email ?? '').trim().toLowerCase();
export const memberKey = (email) => `members/${createHash('sha256').update(normalEmail(email)).digest('hex')}.json`;

// Buy Me a Coffee's times are Unix seconds; one in milliseconds is read as such.
const msOf = (t) => (t == null || !Number.isFinite(Number(t)) ? null : Number(t) < 1e11 ? Number(t) * 1000 : Number(t));
const yes = (v) => v === true || v === 'true';

// What a membership's state gives: { on, until, cancelAt }. An active one runs to the end of its period, plus three days
// for the renewal's webhook to come; one canceled at the period's end runs to that end; one canceled at once or
// paused ends Cloud Saves.
export function membershipOf(m, now = Date.now()) {
  const end = msOf(m.current_period_end);
  const iso = (t) => new Date(t).toISOString();
  const atEnd = yes(m.cancel_at_period_end);
  if (m.status === 'active' && !yes(m.paused)) {
    if (atEnd && end) return { on: true, until: iso(end), cancelAt: iso(end) };
    return { on: true, until: iso((end ?? now) + 3 * DAY), cancelAt: null };
  }
  if (m.status === 'canceled' && atEnd && end && end > now) return { on: true, until: iso(end), cancelAt: iso(end) };
  return { on: false, until: null, cancelAt: null };
}

// The member record after a membership event, or null when the event changes nothing (older than the last one of the
// same membership; Buy Me a Coffee retries a delivery up to four times, an hour apart at most).
//
// One record per email, but an email can have more than one membership: Buy Me a Coffee (Stripe) leaves an abandoned
// first attempt (a card that needed confirming, a second try) that ends as incomplete_expired a day later, and a
// player may join twice. So the record holds every membership of the email that runs: the best of them at the top
// (settleMembers), the others beside it (others, by id). A membership that stopped running keeps only its last event
// time (ended, by id), so that a retried older event of it changes nothing (review C119). When none runs, the top is
// the membership of the newest event, as before. The webhook tells an event that did not become the top by the
// record's id. rankOf(membership): its site level's rank (cloud.mjs); without it, every level counts the same.
const ENDED_KEPT = 40 * 86400;                                   // seconds a marker of an ended membership is kept
const runs = (r, now) => Boolean(r?.on && (!r.until || Date.parse(r.until) > now));
export function applyMembership(record, event, now = Date.now(), rankOf = () => 0) {
  const m = event.data;
  const had = record?.email ? record : null;
  const before = had?.id === m.id ? had.eventAt : had?.others?.[m.id]?.eventAt ?? had?.ended?.[m.id];
  if (before != null && Number(before) > Number(event.created)) return null;
  const p = membershipOf(m, now);
  const next = {
    email: normalEmail(m.supporter_email), on: p.on, until: p.until, cancelAt: p.cancelAt, id: m.id, status: m.status,
    level: m.membership_level_name ?? null, levelId: m.membership_level_id ?? null, eventAt: event.created ?? null,
    event: event.type, at: new Date(now).toISOString(),
  };
  const rest = had ? [entryOf(had), ...Object.values(had.others ?? {})].filter((r) => r.id !== m.id) : [];
  const ended = { ...had?.ended };
  delete ended[m.id];
  return settle(next.email, [entryOf(next), ...rest], ended, next.id, now, rankOf);
}

// A record as it stands now: the best running membership at the top. Time can end the top while one of the others still
// runs (review C120), so every reader of a record reads it through this. A blank record (no email) or none: as it is.
export function settleMembers(record, now = Date.now(), rankOf = () => 0) {
  if (!record?.email) return record;
  return settle(record.email, [entryOf(record), ...Object.values(record.others ?? {})], { ...record.ended }, record.id, now, rankOf);
}

const entryOf = ({ email, others, ended, ...r }) => r;
function settle(email, entries, ended, newest, now, rankOf) {
  const live = entries.filter((r) => runs(r, now));
  const end = (r) => (r.until ? Date.parse(r.until) : Infinity);
  const top = live.sort((a, b) => rankOf(b) - rankOf(a) || end(b) - end(a))[0] ?? entries.find((r) => r.id === newest) ?? entries[0];
  const others = {};
  for (const r of entries) {
    if (r.id === top.id) continue;
    if (runs(r, now)) others[r.id] = r; else if (r.eventAt != null) ended[r.id] = r.eventAt;
  }
  delete ended[top.id];
  for (const [id, at] of Object.entries(ended)) if (!(Number(at) > now / 1000 - ENDED_KEPT)) delete ended[id];
  return { email, ...top, ...(Object.keys(others).length ? { others } : {}), ...(Object.keys(ended).length ? { ended } : {}) };
}
