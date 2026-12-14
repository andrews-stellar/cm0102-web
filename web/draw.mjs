// The monthly draw (docs/specs/2026-11-29-monthly-draw-spec.md; web/README.md, "The monthly draw"): each month one
// signed-in player who joined wins a month of Club Legend.
//
// In the store:
//   draw/state.json            { paused, skip: ['YYYY-MM'] }                      the admin's switches
//   draw/entries/<id>.json     { sub, email, name, shown, news, lang, joined }   a player in the draw (no country kept)
//   draws/<YYYY-MM>.json       { month, at, by, entries, hash, winner: { sub, email, shown } | null, prize, skipped? }
//   prizes/<id>.json           { sub, level: 'legend', from, until, month, deleteAfter?, reminded?, deleted?, kept? }
//                              cloud.mjs reads it (the level). deleteAfter: set with the reminder, five days before the end,
//                              for a winner whose own plan has no Cloud Saves (the owner, 13 December 2026): two weeks after
//                              the end (never less than 13 whole days after the email) the cloud saves are deleted, whenever they
//                              were made, unless the account has Cloud Saves at that moment (a member, a gift, Club Legend: kept).
//                              A winner who pays (own Cloud Saves) gets no deleteAfter and no word of deleting: they stay.
//                              This rule is for draws held from 1 January 2027 (NEW_RULE_FROM). An award drawn before it keeps
//                              the rules published then (505b650f): the draw wrote deleteAfter only for a winner with no cloud
//                              files; at the reminder (originalTerms) a winner who had files from before the prize, or one
//                              where that cannot be told for sure, gets terms: 'original', no deleteAfter, and keepUntil (the
//                              prize end + 1 year, the day the email names) unless they pay: cloudend.mjs and christmas.mjs
//                              leave those files alone until then.
//   draw/use/<YYYY-MM>/<id>.json  { days: [...], saves, scout, library }          a winner's use in the prize month
// On the 1st of each month, from 00:05 UTC, the month before is drawn (tick, each hour): one record a month, written
// only if absent (the store's If-None-Match), so the two machines of Fly draw it once. Who can win: an entry (the player
// said they are of age and do not live in Italy, where the draw is not open), no prize in the last 12 months, not paying
// for Club Legend already.
import { createHash, randomInt } from 'node:crypto';
import { winnerMail, reminderMail, resultsMail } from './drawmail.js';
import { deleteAfterOf, NEW_RULE_FROM } from './christmas.mjs';

const PRIZE_DAYS = 30, REMIND_DAYS = 5, SITTING_OUT_DAYS = 365, DAY = 86400000;
const DRAW_AFTER_MS = 5 * 60000;                                   // 00:05 UTC on the 1st
const GRACE_DAYS = 14;                // the original rules: a prize's cloud saves deleted this long after it ends
// NEW_RULE_FROM (christmas.mjs): the first draw under the rule of 13 December 2026 (the record's month '2026-12': the
// entries of December 2026, drawn on 1 January 2027). A fixed month, never today's date: every award drawn before it keeps
// the rules published at its draw.
export { NEW_RULE_FROM };
const CODES = ['es', 'pt', 'it', 'fr', 'de', 'nl', 'da', 'no', 'sv'];

export const drawMonthOf = (t) => new Date(t).toISOString().slice(0, 7);
// A draw's record is kept under the month whose entries it drew (draws/<YYYY-MM>.json), and the draw is held on the
// 1st of the month after: players see it named for that month, the one its prize starts in (the December 2026 draw).
const nextMonth = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7); };
const prevMonth = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7); };
const json = (b) => Buffer.from(JSON.stringify(b));

// The winner's name as announced: the first name and the first letter of the last.
export function shownName(name) {
  const w = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!w.length) return 'A player';
  return w.length === 1 ? w[0].slice(0, 30) : `${w[0].slice(0, 30)} ${w.at(-1)[0].toUpperCase()}.`;
}

// The emails' language: the page's tables (i18n-<code>.js), as the page fills them.
const tables = { en: {} };
const loaded = Promise.all(CODES.map(async (c) => { tables[c] = (await import(`./i18n-${c}.js`)).default ?? {}; }));
const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text);
const translator = (lang) => (en, vars) => { const s = (tables[lang] ?? {})[en]; return fill(typeof s === 'string' && s ? s : en, vars); };
const locale = (lang) => (lang === 'en' || !tables[lang] ? 'en-GB' : lang);
const dayText = (iso, lang) => new Date(iso).toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthText = (m, lang) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(locale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' });

// s3: the store; cloud: { planOfSub, accounts }; mail: mail.mjs; first: the first month drawn ('YYYY-MM'); site: the
// address the emails name; pick(n): a random index (crypto's, a test's).
// joinUrl: where a player becomes a member (Buy Me a Coffee's membership page; else the site).
// newsToken(sub) and newsSub(token): the signed token of a news email's stop link, and the account it names (null: none).
// Without them no news is sent (an email with no way to stop it is not sent). pace: ms between two news emails (Resend
// takes 10 a second).
export function createDraw({ s3, cloud, mail = null, log = () => {}, now = () => Date.now(), first = '2026-11', site = '', joinUrl = '', pick = (n) => randomInt(n),
  newsToken = null, newsSub = null, pace = 250 }) {
  const getJson = async (key) => { const b = await s3.getBuffer(key); return b ? JSON.parse(b.toString()) : null; };
  const listJson = async (prefix) => {
    const keys = (await s3.list(prefix)).map((o) => o.key).filter((k) => k.endsWith('.json'));
    const out = [];
    for (let i = 0; i < keys.length; i += 8) out.push(...await Promise.all(keys.slice(i, i + 8).map((k) => getJson(k).catch(() => null))));
    return out.filter(Boolean);
  };
  const settings = async () => ({ paused: false, skip: [], ...(await getJson('draw/state.json').catch(() => null)) });
  const entryKey = (sub) => `draw/entries/${sub}.json`;
  let entriesCache = null;                                          // { at, list }: the banner's count, a minute old at most
  const entries = async (fresh = false) => {
    if (!fresh && entriesCache && now() - entriesCache.at < 60000) return entriesCache.list;
    const list = await listJson('draw/entries/');
    entriesCache = { at: now(), list };
    return list;
  };
  const record = (month) => getJson(`draws/${month}.json`);
  // Whether the account has cloud files from before t: true (one is, or its date cannot be read), false (none, for sure),
  // null (a list failed: cannot be told). The store's date of a file is its last write, so a file written before t is
  // proof it was there; a later date proves nothing on its own (an overwrite stamps it anew).
  async function filesBefore(sub, t) {
    try {
      const objs = [...await s3.list(`saves/${sub}/`), ...await s3.list(`sets/${sub}/`), ...await s3.list(`backgrounds/users/${sub}/`),
        ...(await s3.list(`tactics/${sub}.json`)).filter((o) => o.key === `tactics/${sub}.json`)];
      return objs.some((o) => { const d = Date.parse(o.modified); return Number.isNaN(d) || d < t; });
    } catch (err) { log(`draw: the cloud files of ${sub} not listed: ${err.message}`); return null; }
  }
  // An award drawn before NEW_RULE_FROM keeps the original rules unless it is certain the winner had no cloud files
  // before the prize: the draw itself found none (it wrote deleteAfter; a winner with files got none) and no file now in
  // the store is dated before the prize began. Anything else (files then, a file dated before, a list that failed, a
  // record without the draw's date) keeps the original rules.
  async function originalTerms(p) {
    if (!(p.month < NEW_RULE_FROM)) return false;
    if (!p.deleteAfter) return true;
    return (await filesBefore(p.sub, Date.parse(p.from))) !== false;
  }
  async function prizeOf(sub) {
    const p = await getJson(`prizes/${sub}.json`).catch(() => null);
    return p ? { ...p, active: Date.parse(p.from) <= now() && now() < Date.parse(p.until) } : null;
  }

  async function join(user, body = {}) {
    if (!user) return { status: 401, error: 'not signed in' };
    if (body.notItaly !== true) return { status: 400, error: 'the draw is not open in Italy' };
    if (body.adult !== true) return { status: 400, error: 'only players of age can join' };
    if (body.showName !== true) return { status: 400, error: 'the winner\'s name is announced' };
    const had = await getJson(entryKey(user.sub)).catch(() => null);
    const lang = ['en', ...CODES].includes(body.lang) ? body.lang : 'en';
    const e = { sub: user.sub, email: user.email ?? null, name: String(user.name ?? '').slice(0, 100), shown: shownName(user.name),
      news: body.news === true, lang, joined: had?.joined ?? new Date(now()).toISOString() };
    await s3.put(entryKey(user.sub), json(e), { type: 'application/json' });
    entriesCache = null;
    if (!had) log(`draw: ${user.sub} joined`);
    return { ok: true };
  }
  // An account deleted (server.mjs, cloud.mjs onAccountDeleted): its entry goes, with the email and the name in it.
  async function forget(sub) {
    await s3.delete(entryKey(sub));
    entriesCache = null;
  }
  async function leave(user) {
    if (!user) return { status: 401, error: 'not signed in' };
    await s3.delete(entryKey(user.sub));
    entriesCache = null;
    log(`draw: ${user.sub} left`);
    return { ok: true };
  }

  // The banner's state: on or paused, this month's draw day and entries, the player's entry, last month's winner,
  // and the player's prize while it runs.
  async function state(user) {
    const st = await settings(), list = await entries();
    const month = drawMonthOf(now());
    const mine = user ? list.find((e) => e.sub === user.sub) : null;
    let last = null;
    for (let m = prevMonth(month), i = 0; i < 3 && m >= first; m = prevMonth(m), i++) {
      const r = await record(m).catch(() => null);
      if (r?.winner) { last = { month: m, shown: r.winner.shown, ...(user && r.winner.sub === user.sub ? { you: true } : {}) }; break; }
    }
    const prize = user ? await prizeOf(user.sub) : null;
    return { on: !st.paused, month, drawOn: `${nextMonth(month)}-01`, entries: list.length, joined: Boolean(mine), news: Boolean(mine?.news),
      last, prize: prize?.active ? { month: prize.month, until: prize.until } : null };
  }

  // Draws month (or records it skipped). null: another machine wrote its record first, or it is there already.
  async function drawMonth(month, { by = 'the schedule', skipped = false } = {}) {
    if (await record(month)) return null;
    const at = new Date(now()).toISOString();
    if (skipped) {
      const r = { month, at, by, skipped: true, entries: 0, winner: null, prize: null };
      return (await s3.put(`draws/${month}.json`, json(r), { type: 'application/json', ifAbsent: true })) ? r : null;
    }
    const all = await entries(true);
    const recent = (await listJson('draws/')).filter((r) => r.winner && now() - Date.parse(r.at) < SITTING_OUT_DAYS * DAY).map((r) => r.winner.sub);
    const can = [];
    for (const e of all.sort((a, b) => (a.sub < b.sub ? -1 : 1))) {
      if (recent.includes(e.sub)) continue;
      // Not drawn: an account gone, one that pays for Club Legend (the prize would give it nothing), or an admin (the
      // rules: not open to us). A Club Legend given by an admin can win. A plan not read (the lookup threw, or a part of it was not read) could leave out a player who can
      // win: no draw now, the next hour tries again.
      let plan;
      try { plan = await cloud.planOfSub(e.sub); } catch (err) { log(`draw: ${month} waits: the plan of ${e.sub} not read: ${err.message}`); return null; }
      if (plan?.readFailed) { log(`draw: ${month} waits: the plan of ${e.sub} not read in full`); return null; }
      if (!plan || plan.paidLevel === 'legend' || plan.admin) continue;
      can.push(e);
    }
    const hash = createHash('sha256').update(can.map((e) => e.sub).join('\n')).digest('hex');
    const w = can.length ? can[pick(can.length)] : null;
    const prize = w ? { from: at, until: new Date(now() + PRIZE_DAYS * DAY).toISOString() } : null;
    const r = { month, at, by, entries: can.length, hash, winner: w ? { sub: w.sub, email: w.email, shown: w.shown } : null, prize };
    if (!await s3.put(`draws/${month}.json`, json(r), { type: 'application/json', ifAbsent: true })) return null;   // the other machine drew it
    log(`draw: ${month} drawn: ${can.length} could win; ${w ? `the winner ${w.sub} (${w.shown})` : 'no winner'}`);
    if (w) {
      // No deleteAfter yet (the owner, 13 December 2026): the reminder five days before the end sets it, from the plan then, for
      // a winner who does not pay. No look at whether saves came before the prize, and no file's date.
      // A month before NEW_RULE_FROM (drawn late by an admin) is drawn as the original rules did: deleteAfter only for a
      // winner with no cloud files now (a list that failed counts as files).
      const early = month < NEW_RULE_FROM && (await filesBefore(w.sub, Infinity)) === false
        ? { deleteAfter: new Date(Date.parse(prize.until) + GRACE_DAYS * DAY).toISOString() } : {};
      await s3.put(`prizes/${w.sub}.json`, json({ sub: w.sub, level: 'legend', ...prize, month, ...early }), { type: 'application/json' });
      await loaded;
      const tr = translator(w.lang);
      const m = winnerMail(tr, { name: w.shown.split(' ')[0], month: monthText(nextMonth(month), w.lang), from: dayText(prize.from, w.lang), until: dayText(prize.until, w.lang), site });
      if (w.email) await mail?.send({ to: w.email, ...m });
      news = announce(month, w, all).catch((err) => log(`draw: the news of ${month} stopped: ${err.message}`));
    }
    return r;
  }

  // After a draw with a winner, to each player in it who asked for news: who won, the next draw, Club Legend now. Not to
  // the winner (the prize's email), nor to one who pays for Club Legend or is an admin, nor to one whose plan was not
  // read. One email at a time (pace), in the background.
  let news = Promise.resolve();
  async function announce(month, w, list) {
    if (!mail || !newsToken) return;
    await loaded;
    const base = site.replace(/\/+$/, '');
    let sent = 0;
    for (const listed of list) {
      if (!listed.news || !listed.email || listed.sub === w.sub) continue;
      // The player's answer as it is now, read just before the email: a stop (or a leave) during the batch is kept. Not
      // read: no email on a guess.
      let e;
      try { e = await getJson(entryKey(listed.sub)); } catch (err) { log(`draw: the news to ${listed.sub} not sent: the entry not read: ${err.message}`); continue; }
      if (!e?.news || !e.email) continue;
      const plan = await cloud.planOfSub(e.sub).catch(() => null);
      if (!plan || plan.readFailed || plan.paidLevel === 'legend' || plan.admin) continue;
      const tok = encodeURIComponent(newsToken(e.sub));
      const tr = translator(e.lang);
      const m = resultsMail(tr, { name: e.shown.split(' ')[0], winner: w.shown, month: monthText(nextMonth(month), e.lang),
        next: dayText(`${nextMonth(nextMonth(month))}-01T00:00:00Z`, e.lang), email: e.email, joinUrl: joinUrl || site, site,
        stopUrl: `${base}/?news-off=${tok}` });
      if (await mail.send({ to: e.email, ...m, headers: { 'List-Unsubscribe': `<${base}/api/draw/news-off?t=${tok}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } })) sent++;
      if (pace) await new Promise((ok) => setTimeout(ok, pace));
    }
    log(`draw: the news of ${month} sent to ${sent} player(s)`);
  }
  // A news email's stop link: the entry stays, with no more news.
  async function newsOff(token) {
    const sub = newsSub?.(token) ?? null;
    if (!sub) return { status: 400, error: 'that link is not valid' };
    let e;
    try { e = await getJson(entryKey(sub)); } catch (err) {
      log(`draw: the news stop of ${sub} not read: ${err.message}`);
      return { status: 503, error: 'the server could not read it: try again' };
    }
    if (e?.news) {
      await s3.put(entryKey(sub), json({ ...e, news: false }), { type: 'application/json' });
      entriesCache = null;
      log(`draw: ${sub} stopped the news`);
    }
    return { ok: true };
  }

  // Each hour: the month before, once it is the 1st after 00:05 UTC; the prizes' reminders.
  async function tick() {
    const done = [];
    const due = prevMonth(drawMonthOf(now()));
    const st = await settings();
    if (due >= first && now() >= Date.parse(`${nextMonth(due)}-01T00:00:00Z`) + DRAW_AFTER_MS && !(await record(due))) {
      if (st.skip.includes(due)) { if (await drawMonth(due, { skipped: true })) done.push({ skipped: due }); }
      else if (!st.paused) { if (await drawMonth(due)) done.push({ drawn: due }); }
    }
    for (const p of await listJson('prizes/')) {
      // C124: an award drawn before NEW_RULE_FROM that ends with no reminder accepted keeps the rules of its draw all the
      // same (the safe side; no email, so nothing else was promised): terms 'original' and keepUntil, as at the reminder.
      if (p.month < NEW_RULE_FROM && !p.reminded && !p.terms && !p.handedOver && !p.deleted && !p.kept && now() >= Date.parse(p.until)
        && await originalTerms(p)) {
        const keep = new Date(p.until);
        keep.setUTCFullYear(keep.getUTCFullYear() + 1);
        await s3.put(`prizes/${p.sub}.json`, json({ ...p, deleteAfter: null, terms: 'original', keepUntil: keep.toISOString() }), { type: 'application/json' });
        log(`draw: the prize of ${p.sub} ended with no reminder sent: it keeps the rules of its draw (its cloud saves stay until ${keep.toISOString()})`);
        continue;
      }
      // Two weeks after the end: the prize's cloud saves go, unless the account has Cloud Saves now (a member).
      // Ended without the reminder accepted (the player was never told the day): no deletion by the draw; the account
      // goes to the rule for every account (cloudend.mjs), which tells first.
      if (p.deleteAfter && !p.reminded && !p.deleted && !p.kept && now() >= Date.parse(p.until)) {
        await s3.put(`prizes/${p.sub}.json`, json({ ...p, deleteAfter: null, handedOver: new Date(now()).toISOString() }), { type: 'application/json' });
        log(`draw: the prize of ${p.sub} ended with no reminder sent: its cloud saves follow the rule for every account`);
        continue;
      }
      if (p.deleteAfter && p.reminded && !p.deleted && !p.kept && now() >= Date.parse(p.deleteAfter)) {
        // A lookup that failed (it threw, or a part was not read): nothing deleted now; tried again at the next hour.
        const plan = await cloud.planOfSub(p.sub).catch((err) => { log(`draw: the plan of ${p.sub} not read: ${err.message}`); return undefined; });
        if (plan === undefined || plan?.readFailed) continue;
        if (plan?.cloud) {
          await s3.put(`prizes/${p.sub}.json`, json({ ...p, kept: 'Cloud Saves' }), { type: 'application/json' });
          log(`draw: the prize of ${p.sub} ended; its cloud saves stay (the account has Cloud Saves)`);
        } else {
          await cloud.dropCloudFiles?.(p.sub);
          await s3.put(`prizes/${p.sub}.json`, json({ ...p, deleted: new Date(now()).toISOString() }), { type: 'application/json' });
          log(`draw: the prize of ${p.sub} ended two weeks ago: its cloud saves deleted`);
          done.push({ deleted: p.sub });
        }
        continue;
      }
      const left = Date.parse(p.until) - now();
      if (p.reminded || left <= 0 || left > REMIND_DAYS * DAY) continue;
      const e = await getJson(entryKey(p.sub)).catch(() => null);
      const to = e?.email ?? (await record(p.month).catch(() => null))?.winner?.email;
      await loaded;
      const lang = e?.lang ?? 'en';
      // The cloud saves: a winner who pays keeps them with the membership (no date). Any other: deleted two weeks after the end,
      // never less than 13 whole days after this email (christmas.mjs deleteAfterOf), unless the account has Cloud Saves then.
      // A winner with a level of its own that keeps Cloud Saves: a Squad Player (who pays, or a gift) goes back to it with
      // the cloud saves kept; a Club Legend keeps it all. No word of deleting them (two weeks on, the deletion checks again
      // and keeps them). A lookup that failed (it threw, or a part was not read): no reminder now, and not marked sent, so
      // it is tried again at the next hour (a wrong level would tell a member the cloud saves go).
      const plan = await cloud.planOfSub(p.sub).catch((err) => { log(`draw: the plan of ${p.sub} not read: ${err.message}`); return undefined; });
      if (plan === undefined || plan?.readFailed) continue;
      const own = plan?.cloudOwn ? (plan.ownLevel === 'legend' ? 'legend' : 'squad') : null;
      // An award under the original rules (originalTerms): the email and the schedule of 505b650f. No deleteAfter, so the draw
      // never deletes; the cloud saves are kept until the prize end + 1 year, the day the email names (none for a winner
      // who pays: they stay with the membership), then the rule for every account (cloudend.mjs) tells first.
      if (await originalTerms(p)) {
        const keep = new Date(p.until);
        keep.setUTCFullYear(keep.getUTCFullYear() + 1);
        const sent = Boolean(to) && await mail?.send({ to, ...reminderMail(translator(lang), { until: dayText(p.until, lang), keepUntil: dayText(keep.toISOString(), lang),
          surely: false, own, email: to, joinUrl: joinUrl || site, site }) }).catch(() => false);
        if (!sent) continue;
        await s3.put(`prizes/${p.sub}.json`, json({ ...p, reminded: new Date(now()).toISOString(), deleteAfter: null, terms: 'original',
          ...(own ? {} : { keepUntil: keep.toISOString() }) }), { type: 'application/json' });
        log(`draw: the prize of ${p.sub} keeps the rules of its draw: its cloud saves are not deleted by the draw`);
        done.push({ reminded: p.sub });
        continue;
      }
      const deleteAfter = own ? null : deleteAfterOf(now(), p.until);
      // Marked reminded only when the email is accepted: a failed send is tried again at the next hour.
      const sent = Boolean(to) && await mail?.send({ to, ...reminderMail(translator(lang), { until: dayText(p.until, lang), keepUntil: deleteAfter ? dayText(deleteAfter, lang) : '',
        own, email: to, joinUrl: joinUrl || site, site }) }).catch(() => false);
      if (!sent) continue;
      await s3.put(`prizes/${p.sub}.json`, json({ ...p, reminded: new Date(now()).toISOString(), deleteAfter }), { type: 'application/json' });
      done.push({ reminded: p.sub });
    }
    return done;
  }

  // The admin's switches: 'pause', 'resume', 'skip'/'unskip' a month, 'draw' a month now.
  async function admin(action, month = null) {
    const st = await settings();
    if (action === 'pause' || action === 'resume') st.paused = action === 'pause';
    else if (action === 'skip' || action === 'unskip') {
      if (!/^\d{4}-\d{2}$/.test(month ?? '')) return { status: 400, error: 'month: YYYY-MM' };
      st.skip = action === 'skip' ? [...new Set([...st.skip, month])] : st.skip.filter((m) => m !== month);
    } else if (action === 'draw') {
      if (!/^\d{4}-\d{2}$/.test(month ?? '')) return { status: 400, error: 'month: YYYY-MM' };
      if (month < first) return { status: 400, error: `the draw starts with ${first}` };
      if (month >= drawMonthOf(now())) return { status: 400, error: 'that month has not ended' };
      if (await record(month)) return { status: 409, error: 'that month is drawn already' };
      const r = await drawMonth(month, { by: 'an admin' });
      return r ?? { status: 409, error: 'that month is drawn already' };
    } else return { status: 400, error: 'action: pause, resume, skip, unskip or draw' };
    await s3.put('draw/state.json', json(st), { type: 'application/json' });
    log(`draw: ${action}${month ? ` ${month}` : ''} by an admin`);
    return { ok: true, ...st };
  }

  // A winner's use in the prize month: days the page was opened signed in, saves sent to the cloud, Scout searches,
  // databases taken from the library. Counted here and added to the store's counts at each flush.
  const pending = new Map();                                       // `${month}/${sub}` -> { days: Set, saves, scout, library }
  const prizeCache = new Map();
  async function use(sub, kind) {
    if (!sub || !['day', 'save', 'scout', 'library'].includes(kind)) return;
    let c = prizeCache.get(sub);
    if (!c || now() - c.at > 60000) { c = { at: now(), prize: await prizeOf(sub).catch(() => null) }; prizeCache.set(sub, c); }
    const p = c.prize;
    if (!p || !(Date.parse(p.from) <= now() && now() < Date.parse(p.until))) return;
    const k = `${p.month}/${sub}`;
    const u = pending.get(k) ?? { days: new Set(), saves: 0, scout: 0, library: 0 };
    if (kind === 'day') u.days.add(new Date(now()).toISOString().slice(0, 10));
    else if (kind === 'save') u.saves++;
    else u[kind]++;
    pending.set(k, u);
  }
  async function flush() {
    const all = [...pending];
    pending.clear();
    for (const [k, u] of all) {
      const key = `draw/use/${k}.json`;
      const had = (await getJson(key).catch(() => null)) ?? { days: [], saves: 0, scout: 0, library: 0 };
      await s3.put(key, json({ days: [...new Set([...had.days, ...u.days])].sort(), saves: had.saves + u.saves, scout: had.scout + u.scout,
        library: had.library + u.library }), { type: 'application/json' });
    }
  }

  // The admin's Draw tab: the switches, this month's entries, each draw with its winner's use and level now, and the
  // new accounts of each month.
  async function adminView() {
    const st = await settings();
    const list = await entries(true);
    const draws = (await listJson('draws/')).sort((a, b) => (a.month < b.month ? 1 : -1));
    for (const d of draws) {
      if (!d.winner) continue;
      const u = await getJson(`draw/use/${d.month}/${d.winner.sub}.json`).catch(() => null);
      d.use = { days: u?.days?.length ?? 0, saves: u?.saves ?? 0, scout: u?.scout ?? 0, library: u?.library ?? 0 };
      d.plan = await cloud.planOfSub(d.winner.sub).catch(() => null);
    }
    const newAccounts = {};
    for (const a of await cloud.accounts().catch(() => [])) if (a.created) { const m = a.created.slice(0, 7); newAccounts[m] = (newAccounts[m] ?? 0) + 1; }
    const month = drawMonthOf(now());
    return { first, paused: st.paused, skip: st.skip, month, drawOn: `${nextMonth(month)}-01`, mailOn: Boolean(mail?.on),
      entries: list.map((e) => ({ sub: e.sub, email: e.email, name: e.name, shown: e.shown, news: e.news, lang: e.lang, joined: e.joined }))
        .sort((a, b) => (a.joined < b.joined ? 1 : -1)), draws, newAccounts };
  }

  let timer = null, flusher = null;
  return {
    join, leave, forget, state, tick, admin, adminView, record, prizeOf, use, flush, newsOff,
    newsSent: () => news,                                          // the last draw's news, once all are sent
    start() {
      const run = () => tick().catch((e) => log(`draw: the hourly check failed: ${e.message}`));
      setTimeout(run, 30000);
      timer = setInterval(run, 3600000);
      flusher = setInterval(() => flush().catch((e) => log(`draw: use not written: ${e.message}`)), 120000);
    },
    async stop() { clearInterval(timer); clearInterval(flusher); await flush().catch(() => {}); },
  };
}
