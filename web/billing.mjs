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
// player may join twice. So the record is the membership of the newest event, except that an event of another
// membership that does not run never replaces one that runs: the other running memberships are kept beside the
// record (others, by id), and when the record's own membership ends, a running one of them takes its place.
// The webhook tells such an event by the record's id: not the event's.
const runs = (r, now) => Boolean(r?.on && (!r.until || Date.parse(r.until) > now));
export function applyMembership(record, event, now = Date.now()) {
  const m = event.data;
  const before = record && record.id === m.id ? record : record?.others?.[m.id];
  if (before && Number(before.eventAt) > Number(event.created)) return null;
  const p = membershipOf(m, now);
  const next = {
    email: normalEmail(m.supporter_email), on: p.on, until: p.until, cancelAt: p.cancelAt, id: m.id, status: m.status,
    level: m.membership_level_name ?? null, levelId: m.membership_level_id ?? null, eventAt: event.created ?? null,
    event: event.type, at: new Date(now).toISOString(),
  };
  // The other memberships of the email that still run, this one left out.
  const others = {};
  for (const r of [...Object.values(record?.others ?? {}), record]) {
    if (r && r.id !== m.id && runs(r, now)) { const { email, others: _, ...rest } = r; others[r.id] = rest; }
  }
  if (!runs(next, now)) {
    // This one does not run: a running other, the one that runs longest, is the record.
    const keep = Object.values(others).sort((a, b) => (Date.parse(b.until) || Infinity) - (Date.parse(a.until) || Infinity))[0];
    if (keep) { delete others[keep.id]; return withOthers({ email: next.email, ...keep }, others); }
  }
  return withOthers(next, others);
}
const withOthers = (r, others) => (Object.keys(others).length ? { ...r, others } : r);
