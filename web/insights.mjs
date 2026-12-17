// The insights of the admin page's Insights tab (web/README.md, "Statistics and the admin panel", Insights), worked out
// from what the statistics keep (stats.mjs): which features players use, where new players stop, whether they come
// back, and where they come from. Only people who allowed the statistics are in them: the records are theirs.
//
// A person is a record with no account, or an account with the browsers that signed in to it (their first visit, their
// source, their steps, their days back and their features count with the account).
import { FEATURE_NAMES, STEPS, STEP_NAMES } from './usage.js';

const DAY = 86400000;
export const PERIODS = [7, 30, 90];
const COHORT_WEEKS = 12;
// The windows of the cohort table, as days after the first visit: [from, to], both included.
export const WINDOWS = [['d1', 'Day 1', 1, 1], ['w1', 'Week 1', 1, 7], ['w2', 'Week 2', 8, 14], ['w3', 'Week 3', 15, 21], ['w4', 'Week 4', 22, 28]];
const MEMBER = new Set(['squad', 'legend']);       // Membership: Squad Player and up (GLOSSARY.md)
const CLASS_NAMES = { phone: 'Phone', tablet: 'Tablet', desktop: 'Desktop' };
const TOP = 8;                                     // rows of a list; the rest are Other

const dayNo = (t) => Math.floor(t / DAY);
const dayKey = (dn) => new Date(dn * DAY).toISOString().slice(0, 10);

// The steps a record reached, as bits (1 << the step's place in STEPS); for a record from before they were kept, from
// what it holds.
const stepsOf = (p) => (p.steps !== undefined ? p.steps
  : 1 | ((p.seconds ?? 0) > 0 ? 2 : 0) | ((p.saves?.n ?? 0) > 0 ? 4 : 0) | (p.kind === 'account' ? 8 : 0));

// The people: each account with its browsers, each browser that has none. Accounts the admin route lists with no play
// record (noStats) are not counted.
function persons(people) {
  const byAccount = new Map();
  for (const p of people) if (p.account) (byAccount.get(p.account) ?? byAccount.set(p.account, []).get(p.account)).push(p);
  const out = [];
  for (const p of people) {
    if (p.account || p.noStats) continue;
    const all = [p, ...(byAccount.get(p.id) ?? [])];
    const earliest = all.reduce((a, b) => ((b.first ?? Infinity) < (a.first ?? Infinity) ? b : a));
    // The days back count only when the earliest record kept them: a newer record's are from its own first visit, and
    // the person's cohort is the earliest's (review C190).
    const tracked = earliest.act ? all.filter((r) => r.act) : [];
    const feat = {};
    for (const r of all) for (const [k, d] of Object.entries(r.feat ?? {})) feat[k] = Math.max(feat[k] ?? 0, d);
    let steps = all.reduce((a, r) => a | stepsOf(r), 0);
    if (MEMBER.has(p.plan?.level)) steps |= 16;
    out.push({
      first: earliest.first, last: Math.max(...all.map((r) => r.last ?? 0)), steps, feat, dev: p.dev ?? null,
      // the source of the first visit: unknown (undefined) for a record from before sources were kept
      src: earliest.src,
      act: tracked.length ? [...new Set(tracked.flatMap((r) => r.act))] : null,
    });
  }
  return out;
}

// [{ name, people }] most first, the rest past TOP as Other.
function ranked(counts) {
  const rows = [...counts].map(([name, people]) => ({ name, people })).sort((a, b) => b.people - a.people || a.name.localeCompare(b.name, 'en'));
  if (rows.length <= TOP) return rows;
  return [...rows.slice(0, TOP - 1), { name: 'Other', people: rows.slice(TOP - 1).reduce((a, r) => a + r.people, 0) }];
}
const tally = (list, of) => {
  const m = new Map();
  for (const x of list) { const k = of(x); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return m;
};

// people: the admin route's people (stats summary, with plans); days: [{ day, uses }]; now: the time.
// { periods: { 7|30|90: { features, funnel, sources, devices } }, cohorts, windows }
export function insights({ people = [], days = [], now = Date.now() } = {}) {
  const all = persons(people);
  const today = dayNo(now);
  const periods = {};
  for (const n of PERIODS) {
    const from = today - (n - 1), fromT = from * DAY;
    // Features: the people who opened each in the period, and its opens.
    const opens = {};
    for (const d of days) if (d.day >= dayKey(from)) for (const [k, v] of Object.entries(d.uses ?? {})) opens[k] = (opens[k] ?? 0) + v;
    const users = {};
    for (const p of all) for (const [k, d] of Object.entries(p.feat)) if (d >= from) users[k] = (users[k] ?? 0) + 1;
    const features = Object.keys(FEATURE_NAMES).filter((k) => users[k] || opens[k])
      .map((key) => ({ key, name: FEATURE_NAMES[key], people: users[key] ?? 0, opens: opens[key] ?? 0 }))
      .sort((a, b) => b.people - a.people || b.opens - a.opens);
    // The funnel: the people first seen in the period who reached each step and every step before it (review C189).
    const fresh = all.filter((p) => p.first >= fromT);
    const funnel = STEPS.map((step, i) => ({ step, name: STEP_NAMES[step], people: fresh.filter((p) => (p.steps & ((2 << i) - 1)) === (2 << i) - 1).length }));
    // Sources: the people first seen in the period by the site before and utm_source; those from before sources
    // were kept are only counted.
    const known = fresh.filter((p) => p.src);
    const sources = { sites: ranked(tally(known, (p) => p.src.ref ?? 'Direct or unknown')), utm: ranked(tally(known, (p) => p.src.utm)), unknown: fresh.length - known.length };
    // Devices: the people seen in the period.
    const seen = all.filter((p) => p.last >= fromT && p.dev);
    const devices = { cls: ranked(tally(seen, (p) => CLASS_NAMES[p.dev.cls])), os: ranked(tally(seen, (p) => p.dev.os)), br: ranked(tally(seen, (p) => p.dev.br)) };
    periods[n] = { features, funnel, sources, devices };
  }
  // Cohorts: the people first seen in each of the last weeks (Monday to Sunday, UTC), and the share of those for whom
  // a window has passed who came back in it (null: it has passed for no one yet).
  const monday = today - ((new Date(today * DAY).getUTCDay() + 6) % 7);
  const cohorts = [];
  for (let w = COHORT_WEEKS - 1; w >= 0; w--) {
    const start = monday - 7 * w;
    const group = all.filter((p) => p.act && dayNo(p.first) >= start && dayNo(p.first) < start + 7);
    const row = { week: dayKey(start), people: group.length };
    for (const [key, , a, b] of WINDOWS) {
      const due = group.filter((p) => dayNo(p.first) + b < today);
      row[key] = due.length ? due.filter((p) => p.act.some((d) => d - dayNo(p.first) >= a && d - dayNo(p.first) <= b)).length / due.length : null;
      row[`${key}n`] = due.length;
    }
    cohorts.push(row);
  }
  return { periods, cohorts, windows: WINDOWS.map(([key, name]) => ({ key, name })) };
}
