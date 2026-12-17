// Usage statistics and error reports (web/README.md, "Statistics and the admin panel").
//
// The page sends a heartbeat each minute while the game runs (stats.js): the seconds played since the last one (the tab
// visible, an input in the last 5 minutes), and what its user folder holds (saves, older copies, data sets). A person
// is an account (signed in with Google: "g:" and Google's id) or, without one, a browser: "a:" and a random id that
// the page keeps in localStorage. No IP address and no name of an anonymous player is kept. When a browser signs in,
// its anonymous record points at the account, and the account lists the browser.
//
// Everything lives in one object of the store (stats/stats.json), kept in memory and written every FLUSH ms when it
// changed and when the server stops. Fly may run two machines of the app, so a write first reads the object again
// and adds this machine's changes since its last read to what is there (merge): the counts of both machines stay.
// Error reports go to reports/<day>/<time>-<random>.json, and the last ones stay listed in the object.
// A report the player sends (Send to the developer, report.js) goes there too, with a longer log and a note; its save,
// when the player sends one, goes beside it as <time>-<random>.sav.gz, straight from the page to the store with a link
// this server signs (saveLink, saveDone), as the cloud saves do; when the store does not let the page in (its CORS rules),
// the page sends it through this server (saveBody). Both go with the other report files after 90 days.
import { randomBytes } from 'node:crypto';
import { validSaveName } from './cloud.mjs';
import { withoutNames } from './redact.js';
import { FEATURE_KEYS, cleanSource } from './usage.js';

const KEY = 'stats/stats.json';
const FLUSH = 120000;
const KEEP_DAYS = 400;              // daily totals and people idle this long go (the privacy page says 13 months)
const REPORT_KEY = /^reports\/\d{4}-\d{2}-\d{2}\/\d+-[a-z0-9]+\.json$/;
const STATES = 'reports/states.json';             // the state of each report (states, setState)
const ANSWERS = 'reports/answers.json';           // the developer's answers, by the id of the report's player (setAnswer)
export const MAX_ANSWER = 2000;                   // characters of an answer
const ANSWERS_A_PLAYER = 20;                      // answers kept for one id, the newest
export const REPORT_STATES = ['open', 'fixed', 'nofix', 'notneeded', 'feature', 'claude'];
const FLUSH_TRIES = 3;              // writes of the object that another writer can beat, a flush
export const MAX_STATES_AT_ONCE = 100;   // reports set to a state in one request
const KEEP_REPORTS = 200;           // reports listed in the object
const REPORT_DAYS = 90;             // report files older than this go (the privacy page says so)
const MAX_SENT_LOG = 2000;          // lines of the log in a report the player sent
export const MAX_SENT_SAVE = 400 << 20;   // a save the player sent, packed (gzip), straight or through this server (on disk)
const SENT_REPORTS_A_DAY = 200;    // reports sent a day, on this machine (each up to about 800 KB of log)
const SENT_SAVES_A_DAY = 40;        // saves sent a day, on this machine: a bound on what the store takes
const SENT_BYTES_A_DAY = 4 * 2 ** 30;           // and their packed bytes (4 GB)
const NOTICE_MS = 90000;            // the notice of a sent report waits this long for its save (notify.mjs)
const MAX_BEAT_SECONDS = 180;       // a beat counts at most this much play: the page sends one each minute
const BACK_DAYS = 28;                // the days back after the first visit that a person's record keeps (act: weeks 1 to 4)
const MAX_USES = 50;                // opens of one feature a beat counts at most
const ANON = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const NO_BOX = 'No error box: sent from Help';
// The browser's own reports (the Reporting API, POST /api/crash): Chrome's crash report of a tab, with its reason when
// it knows one (oom, unresponsive), and its intervention and deprecation reports. No id, IP, account or query is kept:
// the type, the reason, the page's path, the browser and system (browserOf), when, and this server's release.
export const CRASH_TYPES = ['crash', 'intervention', 'deprecation'];
const CRASH_REASONS = ['oom', 'unresponsive'];
const KEEP_CRASHES = 1000;          // crash reports listed in the object, the newest (crashes only: review C182)
const CRASHES_A_MINUTE = 60;        // crash reports taken on this machine, then refused for the rest of the minute
const CRASHES_A_DAY = 3000;         // and a day
const NOTE_IDS_A_DAY = 100;         // deprecation and intervention ids counted a day (browserNotes); a new one past it is not
const REPORTS_AN_ADDRESS = 10;      // reports of any type from one address a minute (in memory only, never stored)
const CRASHES_AN_ADDRESS_A_DAY = 30; // and crash reports from one address a day (in memory only: review C182)
const MAX_CRASH_AGE = 3600e3;       // a report older than an hour is not taken (Chrome sends within about a minute)
const CRASH_JOIN_BEFORE = 90e3;     // a crash this long before the stopped visit was last alive (its minutes are rounded)
const CRASH_JOIN_AFTER = 5 * 60e3;  // or this long after (an unresponsive tab is killed some seconds after it hung)
const day = (t) => new Date(t).toISOString().slice(0, 10);
const count = (v) => {
  const n = Math.floor(Number(v?.n)), b = Math.floor(Number(v?.bytes));
  return { n: Number.isFinite(n) && n >= 0 ? Math.min(n, 1e6) : 0, bytes: Number.isFinite(b) && b >= 0 ? Math.min(b, 1e13) : 0 };
};
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, max);
const clone = (v) => JSON.parse(JSON.stringify(v));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const PERSON_COUNTS = ['seconds', 'sessions', 'days', 'reports'];
const dayNo = (t) => Math.floor(t / 86400000);

// The fields of the insights (insights.mjs) in a merge of two records of one person: the steps reached (both's), the days back
// (both machines'), the last day of each feature (the later), the source of the earlier first visit.
function mergeInsight(p, m, t) {
  if (m.steps !== undefined || t.steps !== undefined) p.steps = (m.steps ?? 0) | (t.steps ?? 0);
  if (m.act || t.act) {
    const first = dayNo(p.first);
    p.act = [...new Set([...(t.act ?? []), ...(m.act ?? [])])].filter((d) => d > first && d - first <= BACK_DAYS).sort((a, b) => a - b);
  }
  if (m.feat || t.feat) {
    p.feat = { ...(t.feat ?? {}) };
    for (const [k, d] of Object.entries(m.feat ?? {})) p.feat[k] = Math.max(p.feat[k] ?? 0, d);
  }
  const src = (m.first ?? Infinity) < (t.first ?? Infinity) ? m.src ?? t.src : t.src ?? m.src;
  if (src) p.src = src; else delete p.src;
}
const DAY_COUNTS = ['seconds', 'sessions', 'new', 'reports', 'allowed', 'declined', 'moved', 'movedSaves'];

// The object as the store holds it now (theirs), with this machine's changes since it last read it (from base to
// mine) added. A count adds this machine's part to theirs; any other field of a person comes from the record that saw
// the person last. What this machine removed (an account deleted, a person or a day pruned) goes.
export function mergeStats(base, mine, theirs) {
  const out = clone(theirs);
  out.people ??= {};
  out.days ??= {};
  const notNew = [];                         // new here, but the other machine had them first: counted new once
  for (const id of new Set([...Object.keys(mine.people), ...Object.keys(base.people ?? {})])) {
    const m = mine.people[id], b = base.people?.[id], t = out.people[id];
    if (!m) { delete out.people[id]; continue; }
    if (b && same(m, b)) continue;                          // not changed here: theirs as it is
    if (!t) { out.people[id] = m; continue; }
    if (!b) notNew.push(day(m.first));
    const p = (m.last ?? 0) >= (t.last ?? 0) ? { ...t, ...m } : { ...m, ...t };
    for (const f of PERSON_COUNTS) p[f] = (t[f] ?? 0) + (m[f] ?? 0) - (b?.[f] ?? 0);
    p.first = Math.min(t.first ?? m.first, m.first ?? t.first);
    if (m.devices || t.devices) p.devices = [...new Set([...(t.devices ?? []), ...(m.devices ?? [])])].slice(-20);
    const account = m.account !== b?.account ? m.account : t.account;
    if (account) p.account = account; else delete p.account;
    mergeInsight(p, m, t);
    out.people[id] = p;
  }
  for (const k of new Set([...Object.keys(mine.days), ...Object.keys(base.days ?? {})])) {
    const m = mine.days[k], b = base.days?.[k], t = out.days[k];
    if (!m) { delete out.days[k]; continue; }
    const d = { ...(t ?? {}), active: Math.max(t?.active ?? 0, m.active ?? 0) };
    for (const f of DAY_COUNTS) d[f] = (t?.[f] ?? 0) + (m[f] ?? 0) - (b?.[f] ?? 0);
    if (m.uses || t?.uses) {                    // the opens of each feature, as the counts: this machine's part added
      d.uses = {};
      for (const f of new Set([...Object.keys(t?.uses ?? {}), ...Object.keys(m.uses ?? {})])) {
        const n = (t?.uses?.[f] ?? 0) + (m.uses?.[f] ?? 0) - (b?.uses?.[f] ?? 0);
        if (n > 0) d.uses[f] = n;
      }
    }
    out.days[k] = d;
  }
  for (const k of notNew) if (out.days[k]?.new > 0) out.days[k].new--;
  const today = [mine.today, out.today].filter((x) => x?.day).sort((a, b) => (a.day < b.day ? 1 : -1))[0] ?? mine.today;
  out.today = { day: today.day, ids: [...new Set([...(mine.today?.day === today.day ? mine.today.ids : []),
    ...(out.today?.day === today.day ? out.today.ids : [])])] };
  const kept = new Set((mine.reports ?? []).map((r) => r.key));
  const seen = new Set((base.reports ?? []).map((r) => r.key).filter((k) => !kept.has(k)));   // removed here (90 days)
  // An entry this machine has not changed since it read it gives way to the stored one (the one-off scrub of the names,
  // scrub-reports.mjs, or a later change of another writer); a new one or one changed here stays.
  const stored = new Map((out.reports ?? []).map((r) => [r.key, r]));
  const before = new Map((base.reports ?? []).map((r) => [r.key, JSON.stringify(r)]));
  const ours = (mine.reports ?? []).map((r) => (stored.has(r.key) && before.get(r.key) === JSON.stringify(r) ? stored.get(r.key) : r));
  out.reports = [...ours, ...(out.reports ?? [])].filter((r) => !seen.has(r.key) && seen.add(r.key))
    .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, KEEP_REPORTS);
  // The counts of deprecations and interventions by day: a count adds this machine's part to theirs, as the days do.
  out.browserNotes ??= {};
  for (const d of new Set([...Object.keys(mine.browserNotes ?? {}), ...Object.keys(base.browserNotes ?? {})])) {
    const m = mine.browserNotes?.[d], b = base.browserNotes?.[d] ?? {};
    if (!m) { delete out.browserNotes[d]; continue; }
    const o = { ...(out.browserNotes[d] ?? {}) };
    for (const k of new Set([...Object.keys(m), ...Object.keys(b)])) o[k] = (o[k] ?? 0) + (m[k] ?? 0) - (b[k] ?? 0);
    out.browserNotes[d] = o;
  }
  const crashSeen = new Set();
  const crashGone = new Set((base.crashes ?? []).map((c) => c.key).filter((k) => !(mine.crashes ?? []).some((c) => c.key === k)));
  out.crashes = [...(mine.crashes ?? []), ...(out.crashes ?? [])].filter((c) => !crashGone.has(c.key) && !crashSeen.has(c.key) && crashSeen.add(c.key))
    .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, KEEP_CRASHES);
  out.version = 1;
  return out;
}

// The browser and the system of a User-Agent, in a few words: no version past the major one, no device model.
export function browserOf(ua = '') {
  const s = String(ua);
  const os = /iPad/.test(s) ? 'iPad' : /iPhone/.test(s) ? 'iPhone' : /Android/.test(s) ? 'Android' : /Mac OS X|Macintosh/.test(s)
    ? (/Mobile\//.test(s) && /Safari/.test(s) && !/Chrome|CriOS/.test(s) ? 'iPad' : 'Mac') : /Windows/.test(s) ? 'Windows' : /CrOS/.test(s) ? 'ChromeOS'
      : /Linux/.test(s) ? 'Linux' : 'other';
  const m = (re) => s.match(re)?.[1];
  const name = m(/Edg\/(\d+)/) ? `Edge ${m(/Edg\/(\d+)/)}` : m(/OPR\/(\d+)/) ? `Opera ${m(/OPR\/(\d+)/)}` : m(/Firefox\/(\d+)/) ? `Firefox ${m(/Firefox\/(\d+)/)}`
    : m(/(?:Chrome|CriOS)\/(\d+)/) ? `Chrome ${m(/(?:Chrome|CriOS)\/(\d+)/)}` : m(/Version\/(\d+)[.\d]* .*Safari/) ? `Safari ${m(/Version\/(\d+)[.\d]* .*Safari/)}` : 'other';
  return `${name} · ${os}`;
}

// The device of a User-Agent for the insights: its class (phone, tablet or desktop), its system and its browser's name
// (browserOf's, without the version).
export function deviceOf(ua = '') {
  const s = String(ua);
  const [br, os] = browserOf(s).split(' · ');
  const cls = os === 'iPad' || (/Android/.test(s) && !/Mobile/.test(s)) || /Tablet/.test(s) ? 'tablet'
    : os === 'iPhone' || /Mobi|Android/.test(s) ? 'phone' : 'desktop';
  return { cls, os, br: br.replace(/ \d+$/, '') };
}

// store: { get(key) -> Buffer|null, put(key, Buffer) } or null (in memory only). now(): the time (tests).
// notify: the notice to the developer of a sent report (notify.mjs), or null. noticeMs: how long it waits for the save.
// site: this site's address for the notice's link to the admin page (CM_SITE_URL; never a request's Host, which a
// sender could set to any address), or '' for none.
export function createStats({ store = null, log = (t) => console.log(t), now = () => Date.now(), flushMs = FLUSH, notify = null, noticeMs = NOTICE_MS, site = '', tag = null } = {}) {
  // tag: { channel: 'preview', game } on the Club Legends preview (preview.mjs): each report says so, and the admin
  // page's Errors tab marks it Preview.
  const tagged = tag?.channel ? { channel: tag.channel, ...(tag.game ? { game: tag.game } : {}) } : {};
  let data = { version: 1, people: {}, days: {}, today: { day: day(now()), ids: [] }, reports: [], crashes: [], browserNotes: {} };
  let dirty = false, timer = null, prunedReports = 0;
  let sentToday = { day: '', reports: 0, saves: 0, bytes: 0 };
  let crashCount = { minute: 0, n: 0, day: '', dayN: 0 };   // crash reports taken on this machine (crash)
  const byAddress = new Map();               // address -> reports this minute (crash); emptied each minute, never stored
  let addressMinute = 0;
  const crashesByAddress = new Map();        // address -> crash reports today (crash); emptied each day, never stored
  let addressDay = '';
  const today = () => { const d = day(now()); if (sentToday.day !== d) sentToday = { day: d, reports: 0, saves: 0, bytes: 0 }; return sentToday; };
  let base = clone(data);                    // the object as this machine last read or wrote it (mergeStats)
  const todayIds = new Set();

  const ready = (async () => {
    if (!store) return;
    try {
      const buf = await store.get(KEY);
      if (buf) {
        const d = JSON.parse(buf.toString());
        data = { ...data, ...d };
        base = clone(data);
        if (data.today?.day === day(now())) for (const id of data.today.ids ?? []) todayIds.add(id);
      }
    } catch (e) { log(`stats: not read: ${e.message}`); }
  })();

  // The notices of sent reports not yet gone: key -> { timer, go }. Each goes when its save is stored or after
  // noticeMs, once.
  const notices = new Map();
  const mbs = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
  function noticeText(r, save) {
    const said = r.message && r.message !== NO_BOX ? `: "${r.message.slice(0, 160)}"` : ' from Help';
    const what = [r.browser, r.engine].filter(Boolean).join(', ');
    const saved = save?.done ? `Save: ${save.name}, ${mbs(save.size)} packed${save.rawSize ? ` (${mbs(save.rawSize)})` : ''}.`
      : save ? `A save is on its way: ${save.name}.` : 'No save.';
    return `CM 01/02: A player sent a report${said}${what ? ` (${what})` : ''}${r.note ? ', with a note' : ''}. ${saved}${site ? ` ${site.replace(/\/+$/, '')}/admin` : ''}`;
  }
  function noticeLater(key, report) {
    if (!notify?.on) return;
    // Only what the notice says: the report itself (its log of up to 2,000 lines) is not held while it waits.
    const r = { message: report.message, browser: report.browser, engine: report.engine, note: Boolean(report.note) };
    // save: the save as stored here; none, at the end of the wait: the report file says (Fly may run two machines, and
    // the save may have reached the other one).
    const go = async (save = null) => {
      const n = notices.get(key);
      if (!n) return;
      clearTimeout(n.timer);
      notices.delete(key);
      if (!save && store) {
        try { save = JSON.parse((await store.get(key)).toString()).save ?? null; } catch { /* as sent: no save */ }
      }
      await notify.notice(noticeText(r, save));
    };
    const timer = setTimeout(() => go(), noticeMs);
    timer.unref?.();
    notices.set(key, { timer, go, summary: r });
  }

  const dayOf = (k) => (data.days[k] ??= { active: 0, seconds: 0, sessions: 0, new: 0, reports: 0, allowed: 0, declined: 0 });

  // The day turned: yesterday's count of active people stays, today's list starts again.
  function rollDay(t) {
    const k = day(t);
    if (data.today.day === k) return;
    if (data.today.day) dayOf(data.today.day).active = todayIds.size;
    todayIds.clear();
    data.today = { day: k, ids: [] };
  }

  function person(id, t, fields) {
    let p = data.people[id];
    if (!p) {
      // saves, older and sets come with the first beat that reports the folder (the admin page reads them as 0 till then)
      // src: where the first visit came from; steps: the steps of the funnel reached, as bits; act: the days back (insights.mjs)
      p = data.people[id] = { id, first: t, last: t, seconds: 0, sessions: 0, days: 0, lastDay: null, reports: 0, src: cleanSource(fields.src), steps: 1, act: [] };
      dayOf(day(t)).new++;
    }
    delete fields.src;
    Object.assign(p, fields);
    return p;
  }
  // What a beat says for the insights (insights.mjs): the device, the steps reached, a day back, the features used.
  function insight(p, body, user, ua, t) {
    if (ua) p.dev = deviceOf(ua);
    // visit 1, game 2, saved 4, signed in 8 (usage.js STEPS); a record from before has none: insights.mjs works them out
    const steps = 1 | (body.game === true ? 2 : 0) | ((p.saves?.n ?? 0) > 0 ? 4 : 0) | (user ? 8 : 0);
    if (p.steps !== undefined) p.steps |= steps;
    const dn = dayNo(t), first = dayNo(p.first);
    if (p.act && dn > first && dn - first <= BACK_DAYS && !p.act.includes(dn)) p.act.push(dn);
    const uses = body.uses && typeof body.uses === 'object' ? body.uses : {};
    for (const f of FEATURE_KEYS) {
      const n = Math.floor(Number(uses[f]));
      if (!(n > 0)) continue;
      const d = dayOf(day(t));
      d.uses ??= {};
      d.uses[f] = (d.uses[f] ?? 0) + Math.min(n, MAX_USES);
      (p.feat ??= {})[f] = dn;
    }
  }

  // One heartbeat. user: { sub, email, name } when signed in, else null. Returns null, or why it was not taken.
  // account: the account's play is counted on its own answer (cloud.mjs statsOf), so the browser need send no id.
  async function beat(body, user, ua = '', { account = false } = {}) {
    await ready;
    const anon = ANON.test(String(body?.anon ?? '')) ? String(body.anon) : null;
    if (!anon && !(user && account)) return 'no browser id';
    const t = now();
    rollDay(t);
    const id = user ? `g:${user.sub}` : `a:${anon}`;
    const p = person(id, t, { ...(user ? { kind: 'account', email: text(user.email, 200), name: text(user.name, 100) } : { kind: 'anon' }), src: body.src });
    const k = day(t);
    let seconds = Math.floor(Number(body.seconds));
    seconds = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_BEAT_SECONDS) : 0;
    const session = text(body.session, 40);
    if (session && session !== p.session) { p.session = session; p.sessions++; dayOf(k).sessions++; }
    if (p.lastDay !== k) { p.lastDay = k; p.days++; }
    p.last = t;
    p.seconds += seconds;
    dayOf(k).seconds += seconds;
    if (body.state) { p.saves = count(body.state.saves); p.older = count(body.state.older); p.sets = count(body.state.sets); }
    if (ua) p.browser = browserOf(ua);
    insight(p, body, user, ua, t);
    p.engine = text(body.engine, 40);
    p.vault = Boolean(body.vault);
    if (body.lang) p.lang = text(body.lang, 16);         // the browser's language (navigator.language), as it is
    if (user) {
      p.cloud = Boolean(body.cloud);
      if (anon) {
        p.devices = [...new Set([...(p.devices ?? []), `a:${anon}`])].slice(-20);
        const a = data.people[`a:${anon}`];
        if (a && a.account !== id) a.account = id;        // the browser's play before the sign-in belongs to the account
      }
    }
    if (!todayIds.has(id)) { todayIds.add(id); data.today.ids.push(id); }
    dirty = true;
    return null;
  }

  // An error report of the page: kept as a file of its own; the last ones are listed. account: as for beat.
  async function report(body, user, ua = '', { account = false } = {}) {
    await ready;
    const anon = ANON.test(String(body?.anon ?? '')) ? String(body.anon) : null;
    if (!anon && !(user && account)) return { error: 'no browser id' };
    const t = now();
    rollDay(t);
    const id = user ? `g:${user.sub}` : `a:${anon}`;
    const r = {
      // No name of a save or a data set (redact.js), also from a page of before the page took them out itself.
      at: new Date(t).toISOString(), id, message: withoutNames([text(body.message, 500)])[0], engine: text(body.engine, 40), browser: browserOf(ua),
      where: text(body.where, 200), log: withoutNames((Array.isArray(body.log) ? body.log : []).slice(-60).map((l) => text(l, 400))),
      ...(user && validSaveName(body.play) ? { play: body.play } : {}), ...tagged,   // an account's only (review C40)
    };
    const key = `reports/${day(t)}/${t}-${Math.random().toString(36).slice(2, 8)}.json`;
    if (store) {
      try { await store.put(key, Buffer.from(JSON.stringify(r, null, 1))); } catch (e) { log(`stats: report not written: ${e.message}`); }
    }
    // A sudden stop (loader.js): when its visit was last alive, from its log ("last alive 3 min ago"), to find the
    // browser's crash report of that visit (errorsList).
    const ago = body.where === 'sudden stop' ? r.log.map((l) => /last visit was last alive (\d+) min ago/.exec(l)?.[1]).find(Boolean) : null;
    const aliveAt = ago != null ? t - Number(ago) * 60e3 : null;
    data.reports.unshift({ at: r.at, id, message: r.message, browser: r.browser, engine: r.engine, key, ...(aliveAt ? { aliveAt } : {}), ...tagged });
    data.reports.length = Math.min(data.reports.length, KEEP_REPORTS);
    dayOf(day(t)).reports++;
    if (data.people[id]) data.people[id].reports = (data.people[id].reports ?? 0) + 1;
    dirty = true;
    return { key };
  }

  // A report the player sent (report.js): the message of the error box (or none, from Help), a note, the log of the
  // visit and what the page says of itself (where). It needs no consent of the statistics: the player sends it. With a
  // store, the answer has a token, which lets that page add a save.
  async function send(body, user, ua = '') {
    await ready;
    const anon = String(body?.anon ?? '');
    const t = now();
    rollDay(t);
    const id = user ? `g:${user.sub}` : ANON.test(anon) ? `a:${anon}` : 'a:unknown';
    if (today().reports >= SENT_REPORTS_A_DAY) return { status: 429, error: 'the server takes no more reports today: try again tomorrow' };
    sentToday.reports++;
    const note = String(body?.note ?? '').replace(/[\u0000-\u0009\u000b-\u001f]/g, ' ').slice(0, 2000);
    const token = store ? randomBytes(16).toString('hex') : null;
    const r = {
      at: new Date(t).toISOString(), id, sent: true, message: text(body?.message, 500) || NO_BOX, note,
      engine: text(body?.engine, 40), browser: browserOf(ua), where: text(body?.where, 400),
      log: (Array.isArray(body?.log) ? body.log : []).slice(-MAX_SENT_LOG).map((l) => text(l, 400)),
      ...(token ? { token } : {}), save: null, ...tagged,
    };
    const key = `reports/${day(t)}/${t}-${Math.random().toString(36).slice(2, 8)}.json`;
    if (store) {
      try { await store.put(key, Buffer.from(JSON.stringify(r, null, 1))); } catch (e) { log(`stats: report not written: ${e.message}`); return { error: 'the report was not stored: try again later' }; }
    }
    data.reports.unshift({ at: r.at, id, message: r.message, browser: r.browser, engine: r.engine, key, sent: true, note: note.slice(0, 200), ...tagged });
    data.reports.length = Math.min(data.reports.length, KEEP_REPORTS);
    dayOf(day(t)).reports++;
    if (data.people[id]) data.people[id].reports = (data.people[id].reports ?? 0) + 1;
    dirty = true;
    noticeLater(key, r);
    return { key, token, saves: Boolean(token) };
  }

  // The report file of a sent report whose token is this one, or why not.
  async function sentReport(key, token) {
    if (!store || typeof key !== 'string' || !/^reports\/\d{4}-\d{2}-\d{2}\/\d+-[a-z0-9]+\.json$/.test(key)) return { status: 404, error: 'no such report' };
    const buf = await store.get(key);
    const r = buf ? JSON.parse(buf.toString()) : null;
    if (!r?.sent) return { status: 404, error: 'no such report' };
    if (!r.token || typeof token !== 'string' || token !== r.token) return { status: 403, error: 'not the page that sent this report' };
    return { r };
  }

  // A link to send the save of a sent report with ({ key, token, name, size, rawSize }): the size is the packed one,
  // which the link signs. direct: the page may send it to the store (its CORS rules); { direct: false } else, and the page
  // sends it through this server (saveBody). sign: the cloud's presign, whose links name the store's address that passed
  // its check (cloud.mjs, "linkStores"); else the store's own.
  async function saveLink(body, direct = false, sign = null) {
    const { r, status, error } = await sentReport(body?.key, body?.token);
    if (!r) return { status, error };
    const size = Math.floor(Number(body?.size)), rawSize = Math.floor(Number(body?.rawSize));
    if (!(size > 0) || size > MAX_SENT_SAVE) return { status: 413, error: `a save may be ${MAX_SENT_SAVE >> 20} MB at most, packed` };
    today();
    if (sentToday.saves >= SENT_SAVES_A_DAY || sentToday.bytes + size > SENT_BYTES_A_DAY)
      return { status: 503, error: 'the server takes no more saves today: try again tomorrow' };
    sentToday.saves++;
    sentToday.bytes += size;
    const saveKey = body.key.replace(/\.json$/, '.sav.gz');
    r.save = { name: text(body?.name, 120), size, rawSize: rawSize >= 0 ? rawSize : null, key: saveKey, done: false };   // 0: an empty file
    await store.put(body.key, Buffer.from(JSON.stringify(r, null, 1)));
    const presign = sign ?? store.presign;
    if (!direct || !presign) return { direct: false };
    const link = presign('PUT', saveKey, { headers: { 'content-type': 'application/gzip', 'content-length': size } });
    const { 'content-length': _, ...headers } = link.headers;    // the browser sets the length of the body itself
    return { direct: true, url: link.url, headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, String(v)])) };
  }

  // The save of a sent report through this server ({ key, token }), after saveLink announced it: for a page that the
  // store does not let in. read() gives its packed bytes; it is called only once the report, its token and the length
  // (the request's) match what was announced, so a request that would not be taken holds no memory.
  async function saveBody(body, read, length) {
    const { r, status, error } = await sentReport(body?.key, body?.token);
    if (!r) return { status, error };
    if (!r.save) return { status: 400, error: 'no save was announced' };
    if (length !== r.save.size) return { status: 400, error: `the save was announced as ${r.save.size} bytes, packed` };
    const got = await read();                           // its bytes, or the file on disk it went to ({ path, size, sha256 })
    const size = got.path ? got.size : got.length;
    if (size !== r.save.size) return { status: 400, error: `the save came with ${size} of its ${r.save.size} bytes` };
    await (store.putFile ?? store.put)(r.save.key, got, 'application/gzip');
    return finishSave(body.key, r, size);
  }

  // The save reached the store ({ key, token }): the report says so, and its token goes.
  async function saveDone(body) {
    const { r, status, error } = await sentReport(body?.key, body?.token);
    if (!r) return { status, error };
    if (!r.save) return { status: 400, error: 'no save was announced' };
    const h = await store.head(r.save.key);
    if (!h) return { status: 404, error: 'the save did not reach the store' };
    return finishSave(body.key, r, h.size);
  }

  // The save is in the store: the report says so, and its token goes.
  async function finishSave(key, r, size) {
    r.save = { ...r.save, size, done: true };
    delete r.token;
    await store.put(key, Buffer.from(JSON.stringify(r, null, 1)));
    const listed = data.reports.find((x) => x.key === key);
    if (listed) { listed.save = { name: r.save.name, size, rawSize: r.save.rawSize }; dirty = true; }
    notices.get(key)?.go({ name: r.save.name, size, rawSize: r.save.rawSize, done: true });
    return { status: 200, ok: true, size };
  }

  // A player's answer to the question about the statistics (stats.js): a count of the day, nothing of the player.
  async function choice(allowed) {
    await ready;
    const t = now();
    rollDay(t);
    const d = dayOf(day(t));
    d[allowed ? 'allowed' : 'declined'] = (d[allowed ? 'allowed' : 'declined'] ?? 0) + 1;
    dirty = true;
  }

  // A browser moved its saves to the new address (move.js): counts of the day, nothing of the player.
  async function moved({ saves = 0 } = {}) {
    await ready;
    const t = now();
    rollDay(t);
    const d = dayOf(day(t));
    const n = Math.floor(Number(saves));
    d.moved = (d.moved ?? 0) + 1;
    d.movedSaves = (d.movedSaves ?? 0) + (Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : 0);
    dirty = true;
  }

  // The browser's reports (POST /api/crash, application/reports+json): an array of { type, age, url, user_agent, body }.
  // Only crash, intervention and deprecation. A crash keeps its reason (oom, unresponsive or none), the page's path, the
  // browser and system, when it happened (now - age) and release (this server's, when the report came; engine:
  // ?engine= of the address, asyncify or jspi), in the list `crashes`. A deprecation or an intervention is only counted,
  // by its id and the day (browserNotes): a browser sends one for each page load that uses such a feature, and they
  // must not push the crashes out (review C182). address: the sender's (yearlink.mjs addressKey), for its own limit in
  // memory only. A batch is taken whole or not at all, so the browser's retry of a refused one counts once (review
  // C183). { taken } or { error, status }.
  async function crash(list, release = null, address = '') {
    await ready;
    if (!Array.isArray(list) || !list.length || list.length > 20) return { error: 'an array of 1 to 20 reports', status: 400 };
    const t = now(), minute = Math.floor(t / 60e3), d = day(t);
    if (crashCount.minute !== minute) crashCount = { ...crashCount, minute, n: 0 };
    if (crashCount.day !== d) crashCount = { ...crashCount, day: d, dayN: 0 };
    if (addressMinute !== minute) { byAddress.clear(); addressMinute = minute; }
    if (addressDay !== d) { crashesByAddress.clear(); addressDay = d; }
    const crashes = [], notes = [];
    for (const r of list) {
      if (!r || typeof r !== 'object' || !CRASH_TYPES.includes(r.type) || typeof r.url !== 'string' || typeof r.user_agent !== 'string') continue;
      let u;
      try { u = new URL(r.url); } catch { continue; }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') continue;
      const age = Number(r.age ?? 0);
      if (!Number.isFinite(age) || age < 0 || age > MAX_CRASH_AGE) continue;
      const body = r.body && typeof r.body === 'object' ? r.body : {};
      if (r.type !== 'crash') {
        if (/^[\w.-]{1,60}$/.test(String(body.id ?? ''))) notes.push(`${r.type}\n${body.id}`);
        continue;
      }
      const engine = u.searchParams.get('engine');
      const at = t - age;
      // Whether the tab was on screen (the owner, 17 December 2026): visible or hidden only.
      const visibility = body.visibility_state === 'visible' || body.visibility_state === 'hidden' ? body.visibility_state : null;
      crashes.push({ at: new Date(at).toISOString(), type: 'crash', reason: CRASH_REASONS.includes(body.reason) ? body.reason : null, path: text(u.pathname, 100),
        browser: browserOf(r.user_agent), ...(release ? { release: text(release, 40) } : {}), ...(engine === 'asyncify' || engine === 'jspi' ? { engine } : {}),
        ...(visibility ? { visibility } : {}), ...tagged,
        key: `${at}-${randomBytes(4).toString('hex')}` });
    }
    if (!crashes.length && !notes.length) return { error: 'no report of type crash, intervention or deprecation (with an id), of the last hour', status: 400 };
    const fromThere = byAddress.get(address) ?? 0, crashedThere = crashesByAddress.get(address) ?? 0;
    if (fromThere + crashes.length + notes.length > REPORTS_AN_ADDRESS || crashedThere + crashes.length > CRASHES_AN_ADDRESS_A_DAY
      || crashCount.n + crashes.length > CRASHES_A_MINUTE || crashCount.dayN + crashes.length > CRASHES_A_DAY) {
      return { error: 'too many reports: try later', status: 429 };
    }
    if (byAddress.size < 10000 || byAddress.has(address)) byAddress.set(address, fromThere + crashes.length + notes.length);
    if (crashes.length && (crashesByAddress.size < 50000 || crashesByAddress.has(address))) crashesByAddress.set(address, crashedThere + crashes.length);
    data.crashes.unshift(...crashes.reverse());
    data.crashes.length = Math.min(data.crashes.length, KEEP_CRASHES);
    crashCount.n += crashes.length; crashCount.dayN += crashes.length;
    const today = (data.browserNotes ??= {})[d] ??= {};
    for (const k of notes) if (k in today || Object.keys(today).length < NOTE_IDS_A_DAY) today[k] = (today[k] ?? 0) + 1;
    dirty = true;
    return { taken: crashes.length + notes.length };
  }

  // The crash report of each sudden stop, where one fits: the same browser and system, its time within
  // CRASH_JOIN_BEFORE before to CRASH_JOIN_AFTER after the visit was last alive; the nearest, each crash once.
  // key -> the crash (its reason: 'oom', 'unresponsive', or null: Chrome said none; its visibility, when told).
  function crashOfStops(reports) {
    const crashes = (data.crashes ?? []).filter((c) => c.type === 'crash').map((c) => ({ ...c, t: Date.parse(c.at) }));
    const used = new Set(), out = new Map();
    for (const r of reports) {
      if (!r.aliveAt) continue;
      let best = null;
      for (const c of crashes) {
        if (used.has(c.key) || c.browser !== r.browser || c.t < r.aliveAt - CRASH_JOIN_BEFORE || c.t > r.aliveAt + CRASH_JOIN_AFTER) continue;
        if (!best || Math.abs(c.t - r.aliveAt) < Math.abs(best.t - r.aliveAt)) best = c;
      }
      if (best) { used.add(best.key); out.set(r.key, best); }
    }
    return out;
  }

  // The browser's reports of the last 30 days by type and reason, most first: [{ type, reason, n, last }] (last: a
  // crash's time; a deprecation's or intervention's day).
  function crashCounts() {
    const since = new Date(now() - 30 * 86400e3).toISOString(), by = new Map();
    const add = (type, reason, n, at) => {
      const k = `${type}\n${reason ?? ''}`;
      const g = by.get(k) ?? { type, reason: reason ?? null, n: 0, last: at };
      g.n += n; if (at > g.last) g.last = at;
      by.set(k, g);
    };
    for (const c of data.crashes ?? []) if (c.at >= since) add(c.type, c.reason, 1, c.at);
    for (const [d, counts] of Object.entries(data.browserNotes ?? {})) {
      if (d < since.slice(0, 10)) continue;
      for (const [k, n] of Object.entries(counts)) { const [type, id] = k.split('\n'); add(type, id, n, d); }
    }
    return [...by.values()].sort((a, b) => b.n - a.n || (a.type < b.type ? -1 : 1));
  }

  // A report file for the admin page; a sent save comes with a link to get it (an hour).
  async function reportFile(key) {
    if (!REPORT_KEY.test(key) || !store) return null;
    const buf = await store.get(key);
    if (!buf) return null;
    const { token, ...r } = JSON.parse(buf.toString());
    if (r.save?.done && store.presign) r.saveUrl = store.presign('GET', r.save.key, { expires: 3600 }).url;
    return r;
  }

  // The state of each report (the admin's: Errors tab, or the support token): reports/states.json { key: { state, by,
  // at } }; a report with none is open. Read fresh before each change and written at once, one change at a time here
  // (two machines at the same instant: the later write wins, a change the admin sees and can make again). A change
  // reads the file first and is not made when that read fails: only a file that storage says is not there is empty.
  let statesCache = null, statesAt = 0, statesQueue = Promise.resolve();
  async function readStates() {
    const buf = await store.get(STATES);                 // null: not there; throws: not read
    statesCache = buf ? JSON.parse(buf.toString()) : {};
    statesAt = now();
    return statesCache;
  }
  // For the lists: the last read on a failed one (or none), so the page still shows its reports.
  async function states() {
    if (!store) return statesCache ??= {};
    if (statesCache && now() - statesAt < 10000) return statesCache;
    try { return await readStates(); } catch (e) { log(`stats: states not read: ${e.message}`); return statesCache ?? {}; }
  }
  // A change to the file under the queue: change(all) changes the copy and says whether to write it.
  function changeStates(change) {
    const run = statesQueue.then(async () => {
      if (!store) { change(statesCache ??= {}); return true; }
      let all;
      try { all = { ...(await readStates()) }; } catch (e) { log(`stats: states not read, not changed: ${e.message}`); return false; }
      if (!change(all)) return true;
      await store.put(STATES, Buffer.from(JSON.stringify(all)));
      statesCache = all; statesAt = now();
      return true;
    });
    statesQueue = run.catch(() => {});
    return run;
  }
  async function setState(key, state, by) {
    if (!REPORT_STATES.includes(state)) return { error: 'a state: open, fixed, nofix, notneeded, feature or claude' };
    if (!REPORT_KEY.test(String(key)) || (!data.reports.some((r) => r.key === key) && !(store && await store.get(key)))) return { error: 'no such report', status: 404 };
    const done = await changeStates((all) => {
      if (state === 'open') delete all[key];
      else all[key] = { state, by: String(by ?? ''), at: new Date(now()).toISOString() };
      return true;
    });
    return done ? { key, state } : { error: 'the states could not be read; try again', status: 503 };
  }

  // Several reports to one state at once (the Errors tab's selection): one read and one write of the file. { saved:
  // [key], failed: [{ key, error }] }; a key that is no report is refused alone, the others are saved.
  async function setStates(keys, state, by) {
    if (!REPORT_STATES.includes(state)) return { error: 'a state: open, fixed, nofix, notneeded, feature or claude' };
    if (!Array.isArray(keys) || !keys.length || keys.length > MAX_STATES_AT_ONCE) return { error: `keys: 1 to ${MAX_STATES_AT_ONCE} reports` };
    const saved = [], failed = [];
    for (const key of [...new Set(keys.map(String))]) {
      if (REPORT_KEY.test(key) && (data.reports.some((r) => r.key === key) || (store && await store.get(key).catch(() => null)))) saved.push(key);
      else failed.push({ key, error: 'no such report' });
    }
    if (!saved.length) return { saved, failed };
    const done = await changeStates((all) => {
      for (const key of saved) {
        if (state === 'open') delete all[key];
        else all[key] = { state, by: String(by ?? ''), at: new Date(now()).toISOString() };
      }
      return true;
    });
    return done ? { state, saved, failed } : { error: 'the states could not be read; try again', status: 503 };
  }

  // The reports for the admin page's Errors tab (and the support token): each with its state and the developer's answer.
  async function errorsList() {
    await ready;
    const [st, ans] = await Promise.all([states(), answers()]);
    const chrome = crashOfStops(data.reports ?? []);
    return (data.reports ?? []).map((r) => ({ ...r, state: st[r.key]?.state ?? 'open', ...(ans[r.key] ? { answer: ans[r.key] } : {}),
      ...(chrome.has(r.key) ? { chrome: chrome.get(r.key).reason ?? 'none', ...(chrome.get(r.key).visibility ? { chromeVisibility: chrome.get(r.key).visibility } : {}) } : {}) }));
  }

  // The developer's answers to reports (web/README.md, "Answers to reports"): reports/answers.json { id: [{ key, text, at,
  // seen }] }, by the id the report itself carries (g:<sub> for an account, a:<uuid> for a browser), so an answer reaches
  // only the page that holds that id. The text is the admin's, as written (no personal data: the admin box says so).
  // Read fresh before each change and written at once, one change at a time here, as the states.
  let answersCache = null, answersAt = 0, answersQueue = Promise.resolve();
  async function readAnswers() {
    const buf = await store.get(ANSWERS);
    answersCache = buf ? JSON.parse(buf.toString()) : {};
    answersAt = now();
    return answersCache;
  }
  async function answersById() {
    if (!store) return answersCache ??= {};
    if (answersCache && now() - answersAt < 10000) return answersCache;
    try { return await readAnswers(); } catch (e) { log(`stats: answers not read: ${e.message}`); return answersCache ?? {}; }
  }
  // A change, one at a time here. Two machines may change the file at once (an admin's answer, a player's seen): the
  // write names the version it read (If-Match, or If-None-Match for a new file, as the stats flush), and a write that
  // another came before reads the file again and applies its change again, FLUSH_TRIES times at most (review C73).
  // false: not read, or beaten each time (the caller says so; nothing is written over the other's change).
  function changeAnswers(change) {
    const run = answersQueue.then(async () => {
      if (!store) {
        const all = answersCache ??= {};
        if (change(all)) pruneAnswers(all);
        return true;
      }
      const versioned = typeof store.getWithEtag === 'function';
      for (let tries = 1; tries <= FLUSH_TRIES; tries++) {
        let all, etag = null;
        try {
          if (versioned) {
            const got = await store.getWithEtag(ANSWERS);
            all = got ? JSON.parse(got.body.toString()) : {};
            etag = got?.etag ?? null;
          } else {
            const buf = await store.get(ANSWERS);
            all = buf ? JSON.parse(buf.toString()) : {};
          }
        } catch (e) { log(`stats: answers not read, not changed: ${e.message}`); return false; }
        answersCache = clone(all); answersAt = now();
        if (!change(all)) return true;
        pruneAnswers(all);
        const written = await store.put(ANSWERS, Buffer.from(JSON.stringify(all)), versioned ? (etag ? { ifMatch: etag } : { ifAbsent: true }) : undefined);
        if (versioned && written === null) continue;     // another machine wrote it first: read again, change again
        answersCache = all; answersAt = now();
        return true;
      }
      log(`stats: answers not changed: the file changed ${FLUSH_TRIES} times meanwhile`);
      return false;
    });
    answersQueue = run.catch(() => {});
    return run;
  }
  // The last 90 days (as the reports), the newest ANSWERS_A_PLAYER an id.
  function pruneAnswers(all) {
    const oldest = new Date(now() - REPORT_DAYS * 86400000).toISOString();
    for (const id of Object.keys(all)) {
      all[id] = all[id].filter((a) => a.at >= oldest).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, ANSWERS_A_PLAYER);
      if (!all[id].length) delete all[id];
    }
  }
  // { key: { text, at, seen } } for the admin's list.
  async function answers() {
    const out = {};
    for (const list of Object.values(await answersById())) for (const { key, text, at, seen } of list) out[key] = { text, at, seen };
    return out;
  }
  // The admin's answer to a report (key); an empty text takes it away. A new text is unseen again.
  async function setAnswer(key, textIn, by) {
    const t = String(textIn ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim();
    if (t.length > MAX_ANSWER) return { error: `an answer may have ${MAX_ANSWER} characters at most`, status: 400 };
    if (!REPORT_KEY.test(String(key)) || !store && !data.reports.some((r) => r.key === key)) return { error: 'no such report', status: 404 };
    let id = data.reports.find((r) => r.key === key)?.id;
    if (store) {
      const buf = await store.get(key).catch(() => null);
      if (!buf) return { error: 'no such report', status: 404 };
      id = JSON.parse(buf.toString()).id;
    }
    if (!/^g:[0-9A-Za-z_-]{1,64}$/.test(String(id)) && !(String(id).startsWith('a:') && ANON.test(String(id).slice(2)))) {
      return { error: 'this report has no player id: an answer cannot reach anyone', status: 400 };
    }
    const at = new Date(now()).toISOString();
    const done = await changeAnswers((all) => {
      const list = (all[id] ?? []).filter((a) => a.key !== key);
      if (t) list.push({ key, text: t, at, seen: false, by: String(by ?? '') });
      all[id] = list;
      return true;
    });
    if (!done) return { error: 'the answers could not be read or changed meanwhile; try again', status: 503 };
    return { key, answer: t ? { text: t, at, seen: false } : null };
  }
  // The answers of these ids (the page's own: its account, its browser), the newest first.
  async function answersOf(ids) {
    const all = await answersById(), out = [];
    for (const id of new Set(ids)) if (id && Object.hasOwn(all, id)) for (const { key, text, at, seen } of all[id]) out.push({ key, text, at, seen });
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  // The page showed these answers: seen, for its own ids only.
  async function markSeen(ids, keys) {
    const want = new Set(keys.map(String));
    return changeAnswers((all) => {
      let changed = false;
      for (const id of new Set(ids)) for (const a of (id && Object.hasOwn(all, id) ? all[id] : [])) if (want.has(a.key) && !a.seen) { a.seen = true; changed = true; }
      return changed;
    });
  }

  // An account that was deleted: its record goes, and its browsers no longer point at it; its answers go.
  async function forget(sub) {
    await ready;
    const id = `g:${sub}`;
    await changeAnswers((all) => { if (!Object.hasOwn(all, id)) return false; delete all[id]; return true; }).catch(() => {});
    delete data.people[id];
    for (const p of Object.values(data.people)) if (p.account === id) delete p.account;
    dirty = true;
  }

  function prune(t) {
    const oldest = t - KEEP_DAYS * 86400000, oldestDay = day(oldest);
    for (const [id, p] of Object.entries(data.people)) if (p.last < oldest) delete data.people[id];
    for (const k of Object.keys(data.days)) if (k < oldestDay) delete data.days[k];
  }

  // Report files older than REPORT_DAYS go, once a day.
  async function pruneReports(t) {
    if (!store?.list || !store?.delete || t - prunedReports < 86400000) return 0;
    prunedReports = t;
    const oldest = day(t - REPORT_DAYS * 86400000);
    let n = 0;
    try {
      for (const o of await store.list('reports/')) {
        const d = /^reports\/(\d{4}-\d{2}-\d{2})\//.exec(o.key)?.[1];
        if (d && d < oldest) { await store.delete(o.key); n++; }
      }
    } catch (e) { log(`stats: old reports not removed: ${e.message}`); }
    data.reports = data.reports.filter((r) => r.at.slice(0, 10) >= oldest);
    data.crashes = (data.crashes ?? []).filter((c) => c.at.slice(0, 10) >= oldest);
    for (const d of Object.keys(data.browserNotes ?? {})) if (d < oldest) delete data.browserNotes[d];
    // Answers older than the reports go too (changeAnswers keeps the last 90 days).
    const cut = new Date(t - REPORT_DAYS * 86400000).toISOString();
    await changeAnswers((all) => Object.values(all).some((list) => list.some((a) => a.at < cut))).catch((e) => log(`stats: old answers not removed: ${e.message}`));
    // Their states go with them (the state, who set it and when).
    try {
      await changeStates((all) => {
        const gone = Object.keys(all).filter((k) => (/^reports\/(\d{4}-\d{2}-\d{2})\//.exec(k)?.[1] ?? '') < oldest);
        for (const k of gone) delete all[k];
        return gone.length > 0;
      });
    } catch (e) { log(`stats: old states not removed: ${e.message}`); }
    return n;
  }

  async function flush() {
    await pruneReports(now());
    if (!dirty || !store) return false;
    const t = now();
    rollDay(t);
    prune(t);
    data.today.ids = [...todayIds];
    dirty = false;
    // Written with If-Match on the version read (If-None-Match when there was none), so a write of another machine or
    // of the one-off scrub of the reports (scrub-reports.mjs) between the read and the write is merged in, not written
    // over: on a 412 the object is read again and merged again, a few times at most; then the changes wait for the next
    // flush. A store without versions (the tests' memory store) is written as before.
    const versioned = typeof store.getWithEtag === 'function';
    for (let tries = 1; ; tries++) {
      let theirs = null, etag = null;
      try {
        if (versioned) {
          const got = await store.getWithEtag(KEY);
          theirs = got ? JSON.parse(got.body.toString()) : null;
          etag = got?.etag ?? null;
        } else {
          const buf = await store.get(KEY);
          theirs = buf ? JSON.parse(buf.toString()) : null;
        }
      } catch (e) { dirty = true; log(`stats: not read before the write: ${e.message}`); return false; }
      // From here to the put nothing waits, so a beat that comes meanwhile lands in the merged object.
      const merged = theirs ? mergeStats(base, data, theirs) : data;
      data = merged;
      base = clone(merged);
      todayIds.clear();
      if (data.today?.day === day(now())) for (const id of data.today.ids ?? []) todayIds.add(id);
      const lost = () => { base = theirs ? clone(theirs) : clone({ ...merged, people: {}, days: {}, reports: [] }); };   // the changes count again next time
      let written;
      try {
        written = await store.put(KEY, Buffer.from(JSON.stringify(merged)), versioned ? (etag ? { ifMatch: etag } : { ifAbsent: true }) : undefined);
      } catch (e) {
        lost();
        dirty = true;
        log(`stats: not written: ${e.message}`);
        return false;
      }
      if (!versioned || written !== null) return true;
      lost();                                        // another writer came first: read again, merge again
      if (tries >= FLUSH_TRIES) { dirty = true; log(`stats: not written: the object changed ${tries} times meanwhile; the next flush tries again`); return false; }
    }
  }

  // What the admin page shows: totals, the days, the people (with their linked browsers) and the last reports.
  async function summary() {
    await ready;
    const t = now();
    rollDay(t);
    const people = Object.values(data.people);
    const persons = people.filter((p) => !p.account);    // a browser that signed in counts with its account
    const since = (days) => persons.filter((p) => p.last >= t - days * 86400000).length;
    const sum = (f) => persons.reduce((a, p) => a + f(p), 0);
    const days = Object.entries(data.days).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-90)
      .map(([k, v]) => ({ day: k, ...v, active: k === data.today.day ? todayIds.size : v.active }));
    if (!days.some((d) => d.day === data.today.day)) days.push({ day: data.today.day, active: todayIds.size, seconds: 0, sessions: 0, new: 0, reports: 0, allowed: 0, declined: 0 });
    // The people of the last 30 days by their browser's language: its first part (pt-BR and pt-PT are pt), most first.
    const byLang = new Map();
    for (const p of persons) {
      if (!(p.last >= t - 30 * 86400000)) continue;
      const lang = p.lang ? String(p.lang).toLowerCase().split(/[-_]/)[0] : '?';
      byLang.set(lang, (byLang.get(lang) ?? 0) + 1);
    }
    const languages = [...byLang].map(([lang, people]) => ({ lang, people })).sort((a, b) => b.people - a.people || (a.lang < b.lang ? -1 : 1));
    return {
      languages,
      at: new Date(t).toISOString(),
      totals: {
        people: persons.length, accounts: persons.filter((p) => p.kind === 'account').length, anonymous: persons.filter((p) => p.kind === 'anon').length,
        cloud: persons.filter((p) => p.cloud).length,
        activeToday: todayIds.size, active7: since(7), active30: since(30),
        // hours: every record, so a browser's play before it signed in counts too
        hours: people.reduce((a, p) => a + p.seconds, 0) / 3600, saves: sum((p) => p.saves?.n ?? 0), savesBytes: sum((p) => p.saves?.bytes ?? 0),
        older: sum((p) => p.older?.n ?? 0), olderBytes: sum((p) => p.older?.bytes ?? 0), sets: sum((p) => p.sets?.n ?? 0),
        setsBytes: sum((p) => p.sets?.bytes ?? 0), reports7: data.reports.filter((r) => Date.parse(r.at) >= t - 7 * 86400000).length,
        // the answers to the question about the statistics in the last 30 days (players who said no are counted only here)
        moved: days.reduce((a, d) => a + (d.moved ?? 0), 0), movedSaves: days.reduce((a, d) => a + (d.movedSaves ?? 0), 0),
        allowed30: days.filter((d) => d.day >= day(t - 30 * 86400000)).reduce((a, d) => a + (d.allowed ?? 0), 0),
        declined30: days.filter((d) => d.day >= day(t - 30 * 86400000)).reduce((a, d) => a + (d.declined ?? 0), 0),
      },
      days,
      people: people.sort((a, b) => b.last - a.last),
      reports: (await errorsList()).slice(0, 100),
      crashes: crashCounts(),
    };
  }

  function start() {
    if (!store || timer) return;
    timer = setInterval(() => { flush(); }, flushMs);
    timer.unref?.();
  }
  // The statistics first: Fly gives a machine that stops a few seconds. Then the notices still waiting for a save, for
  // at most 3 s.
  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    await flush();
    await Promise.race([Promise.all([...notices.values()].map((n) => n.go())), new Promise((ok) => { const t = setTimeout(ok, 3000); t.unref?.(); })]);
  }

  return { ready, beat, choice, moved, report, crash, send, saveLink, saveDone, saveBody, reportFile, states, setState, setStates, errorsList, answers, setAnswer, answersOf, markSeen, forget, flush, summary, start, stop, get data() { return data; },
    pendingNotices: () => [...notices.values()].map((n) => n.summary) };
}

// The store of an S3 client (s3.mjs): getBuffer and put; head and presign for the saves that players send.
export function statsStore(s3) {
  if (!s3) return null;
  return { get: (key) => s3.getBuffer(key), getWithEtag: (key) => s3.getWithEtag(key),
    // ifMatch, ifAbsent (s3.mjs): null when another version is there
    put: (key, buf, opts = {}) => s3.put(key, buf, { type: 'application/json', ...opts }),
    list: (prefix) => s3.list(prefix), delete: (key) => s3.delete(key), head: (key) => s3.head(key),
    putFile: (key, v, type) => (v?.path ? s3.putFile(key, v, { type }) : s3.put(key, v, { type })),
    ...(s3.presign ? { presign: (method, key, opts) => s3.presign(method, key, opts) } : {}) };
}
