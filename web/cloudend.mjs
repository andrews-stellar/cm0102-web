// When Cloud Saves end (the terms, from CM_CLOUD_GRACE_FROM, 29 December 2026): an account's cloud saves are kept two
// weeks after its Cloud Saves end (a membership that ends, a gift taken back), then deleted, unless it has Cloud Saves
// again by then. Each hour, from the day: an account with cloud files and no Cloud Saves gets cloudend/<id>.json { seen, deleteAfter } and an
//   email with the day (the two weeks start when the email is accepted; a failed send is tried again each hour and
//   nothing is deleted meanwhile); a year ledger or a tactics record with no tactics alone is nothing to download: it
//   goes at the second look, with no email (review C95, C172); one with Cloud Saves again loses its record (kept); at deleteAfter, still without Cloud Saves,
//   its cloud files go (cloud.mjs dropCloudFiles: saves, data sets, tactics, background pictures, the year ledger; a
//   year ledger alone goes at the second look, an hour on, with no email). Players who stopped
//   paying before the day get their two weeks from it.
// A draw winner's prize keeps its own two weeks (draw.mjs, prizes/<id>.json deleteAfter), and so do the cloud saves of the
// Christmas week (christmas.mjs).
import { cloudEndMail } from './drawmail.js';
import { drawHolds } from './christmas.mjs';

const GRACE_DAYS = 14, DAY = 86400000;
const CODES = ['es', 'pt', 'it', 'fr', 'de', 'nl', 'da', 'no', 'sv'];
const tables = { en: {} };
export const loaded = Promise.all(CODES.map(async (c) => { tables[c] = (await import(`./i18n-${c}.js`)).default ?? {}; }));
const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : text);
export const tOf = (lang) => (en, vars) => { const s = (tables[lang] ?? {})[en]; return fill(typeof s === 'string' && s ? s : en, vars); };
const tnOf = (lang) => (n, forms, vars = {}) => {
  const e = (tables[lang] ?? {})[forms.one];
  let cat = 'other';
  try { cat = new Intl.PluralRules(lang).select(n); } catch { /* other */ }
  const s = e && typeof e === 'object' ? (e[cat] ?? e.other) : (n === 1 ? forms.one : forms.other);
  return fill(s, { ...vars, n });
};
const locale = (lang) => (lang === 'en' || !tables[lang] ? 'en-GB' : lang);
const dayText = (t, lang) => new Date(t).toLocaleDateString(locale(lang), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// cloud: { planOfSub, accounts, dropCloudFiles }; from: 'YYYY-MM-DD' the rule starts; joinUrl: where to join again;
// contact: the developer's address (CM_CONTACT), where a reply to the email goes.
// christmas: christmas.mjs, whose covers(sub) says the Christmas rule has the account's cloud files (no goodbye then).
export function createCloudEnd({ s3, cloud, mail = null, log = () => {}, now = () => Date.now(), from = '2026-12-29', site = '', joinUrl = '', contact = '', christmas = null }) {
  const getJson = async (key) => { const b = await s3.getBuffer(key).catch(() => null); return b ? JSON.parse(b.toString()) : null; };
  const putJson = (key, v) => s3.put(key, Buffer.from(JSON.stringify(v)), { type: 'application/json' });
  const start = Date.parse(`${from}T00:00:00Z`);
  const langOf = async (sub) => { const e = await getJson(`draw/entries/${sub}.json`); return tables[e?.lang] ? e.lang : 'en'; };
  const filesOf = async (sub) => {
    const saves = (await s3.list(`saves/${sub}/`)).length, sets = (await s3.list(`sets/${sub}/`)).length;
    // The tactics are one record (cloud.mjs): the email counts the tactics in it. A record not read counts as one, so
    // the account is still told (and its file still goes when the two weeks end). A record with no tactics (each one
    // removed) is nothing to download (review C172): like the year ledger, it goes without an email.
    const record = await s3.getBuffer(`tactics/${sub}.json`).catch(() => null);
    let tactics = 0;
    if (record) { try { tactics = (JSON.parse(record.toString()).tactics ?? []).length; } catch { tactics = 1; } }
    const emptyTactics = Boolean(record) && !tactics;
    const pictures = (await s3.list(`backgrounds/users/${sub}/`)).length;      // a Club Legend's backgrounds (backgrounds.mjs)
    // The year ledger (yearbook.js, cloud.mjs) is no file the player keeps: it goes too, but alone it needs no email.
    const ledger = Boolean(await s3.head(`yearledger/${sub}.json`).catch(() => null));
    return { saves, tactics, sets, pictures, any: saves + sets + tactics + pictures > 0, ledger, emptyTactics };
  };

  async function tick() {
    await loaded;
    const done = [];
    const accounts = await cloud.accounts();
    if (now() < start) return done;
    for (const a of accounts) {
      const key = `cloudend/${a.sub}.json`;
      const rec = await getJson(key);
      const plan = await cloud.planOfSub(a.sub).catch(() => null);
      if (!plan) continue;
      if (plan.cloud) {                                   // Cloud Saves on (again): nothing to delete
        if (rec && !rec.deleted) { await s3.delete(key); log(`cloudend: ${a.sub} has Cloud Saves again: its cloud saves stay`); }
        continue;
      }
      if (rec?.deleted) continue;
      const prize = await getJson(`prizes/${a.sub}.json`);
      if (prize?.deleteAfter && !prize.kept) continue;    // the prize's own two weeks (draw.mjs)
      // A prize under the rules of its draw (draw.mjs originalTerms): kept until keepUntil, or not decided yet (christmas.mjs drawHolds).
      if (drawHolds(prize, now())) continue;
      // After Christmas (christmas.mjs): cloud saves that came only through the Christmas week keep its warm rule. Not
      // read: an hour later.
      if (christmas && await christmas.covers(a.sub).catch(() => true)) continue;
      if (!rec) {
        // Seen once without Cloud Saves: noted, told only if still so an hour later (a failed read of a membership
        // must not tell a paying member their saves go).
        const f = await filesOf(a.sub);
        if (f.any || f.ledger || f.emptyTactics) await putJson(key, { seen: new Date(now()).toISOString() });
        continue;
      }
      if (!rec.deleteAfter) {
        if (now() - Date.parse(rec.seen) < 50 * 60000) continue;
        const f = await filesOf(a.sub);
        if (!f.any) {
          // Only the year ledger (review C95): seen twice without Cloud Saves, an hour apart: it goes, without an email.
          if (f.ledger) { await s3.delete(`yearledger/${a.sub}.json`); log(`cloudend: ${a.sub}: no Cloud Saves: its year ledger deleted`); }
          if (f.emptyTactics) { await s3.delete(`tactics/${a.sub}.json`); log(`cloudend: ${a.sub}: no Cloud Saves: its empty tactics record deleted`); }
          await s3.delete(key);
          continue;
        }
        // The two weeks start only when the email is accepted: without it (no mailer, no address, a refusal) the record
        // stays pending, the send is tried again at the next hour, and nothing is deleted.
        const deleteAfter = new Date(now() + GRACE_DAYS * DAY).toISOString();
        const lang = await langOf(a.sub);
        const sent = Boolean(a.email && mail?.on) && await mail.send({ to: a.email, ...(contact ? { replyTo: contact } : {}),
          ...cloudEndMail(tOf(lang), tnOf(lang), { email: a.email, saves: f.saves, tactics: f.tactics, sets: f.sets, pictures: f.pictures, on: dayText(deleteAfter, lang), site, contact, joinUrl: joinUrl || site }) })
          .catch(() => false);
        if (!sent) {
          await putJson(key, { ...rec, tries: (rec.tries ?? 0) + 1, lastTry: new Date(now()).toISOString() });
          if (!rec.tries) log(`cloudend: ${a.sub}: the email was not sent; tried again each hour, nothing deleted until it is`);
          continue;
        }
        await putJson(key, { ...rec, told: new Date(now()).toISOString(), deleteAfter });
        log(`cloudend: ${a.sub} has cloud saves and no Cloud Saves: told; they go on ${deleteAfter}`);
        done.push({ told: a.sub });
        continue;
      }
      if (now() >= Date.parse(rec.deleteAfter)) {
        const fresh = await cloud.planOfSub(a.sub).catch(() => null);      // once more, just before
        if (!fresh || fresh.cloud) continue;
        await cloud.dropCloudFiles(a.sub);
        await putJson(key, { ...rec, deleted: new Date(now()).toISOString() });
        log(`cloudend: ${a.sub}: two weeks without Cloud Saves: its cloud saves deleted`);
        done.push({ deleted: a.sub });
      }
    }
    return done;
  }

  let timer = null;
  return {
    tick,
    start() {
      const run = () => tick().catch((e) => log(`cloudend: the hourly check failed: ${e.message}`));
      setTimeout(run, 60000);
      timer = setInterval(run, 3600000);
    },
    stop() { clearInterval(timer); },
  };
}
