// The end of the Christmas week as a Club Legend (christmas.js; the spec docs/superpowers/specs/2026-12-07-christmas-design.md;
// web/README.md, "Christmas 2026"). The level itself is cloud.mjs planOf's (a date window, for every signed-in
// account). This is what follows it: the cloud saves of an account that had Cloud Saves only through Christmas follow
// the draw prize's rules (draw.mjs), never the goodbye of cloudend.mjs.
//
// In the store (no email, no name: the account's id only):
//   christmas/2026/had.json      { at, subs: [...] }   the accounts that had cloud files before 24 December (their
//                                                       files keep the rule for every account, cloudend.mjs)
//   christmas/2026/<id>.json     { sub, until, at, reminded?, deleteAfter?, deleted?, kept? }
// Each hour (the main site only, like the draw):
// - from a day before the start: the list of accounts with cloud files from before it (had.json), once. A file counts
//   by its date (modified before the start), so a list made late is right for every file not touched since.
// - from the end, for two days: each account with cloud files, none from before Christmas, and no Cloud Saves of its
//   own (a member's stay) gets its record; no prize of the draw with its own two weeks (draw.mjs).
// - a record's reminder: the email (christmasMail), in the prize's warm words; deleteAfter is set only once it is
//   accepted: two weeks after the end, and never less than 13 whole days after the email. A failed send is tried
//   again each hour; without it nothing is ever deleted.
// - at deleteAfter: an account with Cloud Saves then keeps them (kept); else its cloud files go (cloud.mjs dropCloudFiles).
// covers(sub): whether the Christmas rule has the account's cloud files (cloudend.mjs leaves them alone then).
import { CHRISTMAS, DAY_MS } from './christmas.js';
import { christmasMail } from './drawmail.js';

const CODES = ['es', 'pt', 'it', 'fr', 'de', 'nl', 'da', 'no', 'sv'];
const tables = { en: {} };
const loaded = Promise.all(CODES.map(async (c) => { tables[c] = (await import(`./i18n-${c}.js`)).default ?? {}; }));
const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text);
const tOf = (lang) => (en, vars) => { const s = (tables[lang] ?? {})[en]; return fill(typeof s === 'string' && s ? s : en, vars); };
const locale = (lang) => (lang === 'en' || !tables[lang] ? 'en-GB' : lang);
const dayText = (t, lang) => new Date(t).toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const PREFIX = 'christmas/2026/';
export const HAD_KEY = `${PREFIX}had.json`;
export const recordKey = (sub) => `${PREFIX}${sub}.json`;
const GRACE_DAYS = 14, NOTICE_DAYS = 13, FIND_DAYS = 2;
// The last day the saves stay (deleteAfter is the start of the day after it).
export const lastDay = (deleteAfter) => new Date(Date.parse(deleteAfter) - DAY_MS).toISOString();
// deleteAfter of a reminder accepted at t: two weeks after the end, and never less than 13 whole days after t.
export function deleteAfterOf(t, until = CHRISTMAS.level.until) {
  const nextDay = Math.ceil(t / DAY_MS) * DAY_MS;
  return new Date(Math.max(Date.parse(until) + GRACE_DAYS * DAY_MS, nextDay + NOTICE_DAYS * DAY_MS)).toISOString();
}
// The draw's prizes (draw.mjs) that keep their files from cloudend and this rule. NEW_RULE_FROM: the first draw (the record's
// month) under the rule of 13 December 2026; an award drawn before it keeps the rules of its draw. Here, not in draw.mjs,
// so cloudend.mjs and this file read it without importing the draw. drawHolds(prize, t): true while an award is kept as
// its draw's rules say (terms 'original', until keepUntil), and while an award drawn before the cut-off with no date of
// deletion is not decided yet (not reminded, not handed over: the draw's tick decides it at the reminder or at the end).
export const NEW_RULE_FROM = '2026-12';
export function drawHolds(prize, t) {
  if (!prize) return false;
  if (prize.terms === 'original') return t < Date.parse(prize.keepUntil);
  return /^\d{4}-\d{2}$/.test(prize.month ?? '') && prize.month < NEW_RULE_FROM && !prize.deleteAfter && !prize.reminded && !prize.handedOver && !prize.deleted && !prize.kept;
}
// A record that the Christmas rule still holds.
export const holds = (rec) => Boolean(rec) && !rec.deleted && !rec.kept;

// cloud: { planOfSub, accounts, dropCloudFiles }; window: { from, until } (christmas.js CHRISTMAS.level).
export function createChristmas({ s3, cloud, mail = null, log = () => {}, now = () => Date.now(), window = CHRISTMAS.level, site = '', joinUrl = '' }) {
  const from = Date.parse(window.from), until = Date.parse(window.until);
  const getJson = async (key) => { const b = await s3.getBuffer(key); return b ? JSON.parse(b.toString()) : null; };
  const putJson = (key, v) => s3.put(key, Buffer.from(JSON.stringify(v)), { type: 'application/json' });
  const langOf = async (sub) => { const e = await getJson(`draw/entries/${sub}.json`).catch(() => null); return tables[e?.lang] ? e.lang : 'en'; };
  // The account's cloud files (cloudend.mjs's list): { any, before: any of them from before the start }.
  async function filesOf(sub) {
    const objs = [...await s3.list(`saves/${sub}/`), ...await s3.list(`sets/${sub}/`), ...await s3.list(`backgrounds/users/${sub}/`),
      ...(await s3.list(`tactics/${sub}.json`)).filter((o) => o.key === `tactics/${sub}.json`)];
    const dated = objs.map((o) => Date.parse(o.modified) || Infinity);   // a date not read: not from before
    return { any: dated.length > 0, before: dated.some((d) => d < from) };
  }

  let had = null;                                                  // the list, once read or made
  async function hadList() {
    if (had) return had;
    const h = await getJson(HAD_KEY);
    if (h) had = new Set(h.subs);
    return had;
  }
  async function makeHadList() {
    if (await hadList()) return had;
    const subs = [];
    for (const a of await cloud.accounts()) if ((await filesOf(a.sub)).before) subs.push(a.sub);
    await putJson(HAD_KEY, { at: new Date(now()).toISOString(), subs });
    had = new Set(subs);
    log(`christmas: ${subs.length} account(s) had cloud files before Christmas: their files keep the rule for every account${now() >= from ? ' (the list was made after the start, from the files\' dates)' : ''}`);
    return had;
  }

  async function covers(sub) {
    const t = now();
    if (t < until) return false;
    const h = await hadList().catch(() => null);
    if (h?.has(sub)) return false;
    const rec = await getJson(recordKey(sub)).catch(() => undefined);
    if (rec === undefined) return true;                            // not read: cloudend waits an hour
    if (rec) return holds(rec);
    return t < until + FIND_DAYS * DAY_MS;                         // not found yet: the next tick looks
  }

  async function remind(a, rec) {
    const deleteAfter = deleteAfterOf(now(), window.until);
    await loaded;
    const lang = await langOf(a.sub);
    const sent = Boolean(a.email && mail?.on) && await mail.send({ to: a.email,
      ...christmasMail(tOf(lang), { until: dayText(lastDay(deleteAfter), lang), email: a.email, site, joinUrl: joinUrl || site }) }).catch(() => false);
    if (!sent) {
      if (!rec.tries) log(`christmas: ${a.sub}: the reminder was not sent; tried again each hour, nothing deleted until it is`);
      await putJson(recordKey(a.sub), { ...rec, tries: (rec.tries ?? 0) + 1 });
      return false;
    }
    await putJson(recordKey(a.sub), { ...rec, reminded: new Date(now()).toISOString(), deleteAfter });
    log(`christmas: ${a.sub}: reminded; its cloud saves stay until ${deleteAfter}`);
    return true;
  }

  async function tick() {
    const t = now(), done = [];
    if (t < from - DAY_MS) return done;
    const h = await makeHadList();
    if (t < until) return done;
    for (const a of await cloud.accounts()) {
      if (h.has(a.sub)) continue;
      let rec = await getJson(recordKey(a.sub));
      if (rec && !holds(rec)) continue;
      if (!rec && t >= until + FIND_DAYS * DAY_MS) continue;       // found in the two days, or not the Christmas's
      // A lookup that failed (it threw, or a part was not read): nothing now, the next hour tries again.
      const plan = await cloud.planOfSub(a.sub).catch((err) => { log(`christmas: the plan of ${a.sub} not read: ${err.message}`); return undefined; });
      if (plan === undefined || plan?.readFailed) continue;
      if (!plan) continue;
      if (!rec) {
        if (plan.cloud) continue;
        const prize = await getJson(`prizes/${a.sub}.json`).catch(() => null);
        if (prize?.deleteAfter && !prize.kept && !prize.deleted) continue;     // the prize's own two weeks (draw.mjs)
        if (drawHolds(prize, t)) continue;                                         // the rules of its draw (draw.mjs originalTerms)
        if (!(await filesOf(a.sub)).any) continue;
        rec = { sub: a.sub, until: window.until, at: new Date(t).toISOString() };
        await putJson(recordKey(a.sub), rec);
        done.push({ found: a.sub });
      }
      if (plan.cloud) {                                            // a member now: the cloud saves stay
        await putJson(recordKey(a.sub), { ...rec, kept: 'Cloud Saves' });
        log(`christmas: ${a.sub} has Cloud Saves: its cloud saves stay`);
        continue;
      }
      if (!rec.reminded) { if (await remind(a, rec)) done.push({ reminded: a.sub }); continue; }
      if (rec.deleteAfter && t >= Date.parse(rec.deleteAfter)) {
        await cloud.dropCloudFiles(a.sub);
        await putJson(recordKey(a.sub), { ...rec, deleted: new Date(t).toISOString() });
        log(`christmas: ${a.sub}: two weeks after Christmas: its cloud saves deleted`);
        done.push({ deleted: a.sub });
      }
    }
    return done;
  }

  // An account deleted (server.mjs forgetSteps): its record goes.
  const forget = (sub) => s3.delete(recordKey(sub));

  let timer = null;
  return {
    tick, covers, forget,
    start() {
      const run = () => tick().catch((e) => log(`christmas: the hourly check failed: ${e.message}`));
      setTimeout(run, 45000);
      timer = setInterval(run, 3600000);
    },
    stop() { clearInterval(timer); },
  };
}
