// "Your 2026 in CM" (Christmas 2026: christmas.js CHRISTMAS.card, 20 December to 6 January; the spec
// docs/superpowers/specs/2026-12-07-christmas-design.md; web/README.md, "Christmas 2026"). A story of the player's year,
// slide by slide as Spotify's Wrapped tells one (the owner's mockups, docs/design/year-story/), made in the browser from
// the player's own saves (the user folder: local saves and the cloud saves the page has brought here), and at its end
// the card, a PNG to share. The saves never leave the browser and are only read (career.js, as the Season review reads
// them). When the story opens, the card's figures alone (yearcardart.js: the numbers and names on the card) go to the
// server, which keeps them 90 days under a short link (POST /api/yearcard/link, yearlink.mjs: /y/<id>), with no account
// and no address; then they are deleted.
// For every player, signed in or not, no early access: a Christmas gift (features.js `year-story`, everyone: true).
//
// What it tells is only what the saves can tell truthfully: the careers, the finished seasons and their matches, the
// trophies won, the biggest win and the worst defeat, the best scorer and the player of a season, the biggest signing
// and sale. Play time is not in a save, so it is left out. A slide the saves have nothing for is skipped.
import { openModal } from './modal.js';
import { openCareer } from './career.js';
import { feeText, SITE } from './review.js';
import { listSaves } from './saves.js';
import { cardOn } from './christmas.js';
import { language, onLanguage, t, tn } from './i18n.js';
import { onPageKey } from './keyboard.js';
import { cardFigures, drawCardArt, drawSlideArt, PORTRAIT, seasonText, typeName } from './yearcardart.js';
const PAGE_FONT = (size, weight = 400) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

export const YEAR = 2026;
export const CARD = PORTRAIT;                                      // a portrait picture: whole in a phone's feed and stories
export const SLIDE_MS = 6000;
// The story's loading (the owner, 11 December 2026): one loop of the intro (index.html, .ys-loading's animations, the
// same 2.8 s). It always plays whole, the first slide only at the end of a loop (slow saves: of a later one); reduced
// motion: a still intro of INTRO_STILL_MS.
export const INTRO_MS = 2800, INTRO_STILL_MS = 1000;
// The intro: the wordmark (text, our own), a ball rolled into the net, light snow, and the line.
const BALL = '<svg viewBox="0 0 26 26" class="ys-ball" aria-hidden="true"><circle cx="13" cy="13" r="12" fill="#fff"/><path fill="#111" d="m13 8.2 4.3 3.1-1.6 5.1h-5.4l-1.6-5.1Z"/><path fill="none" stroke="#111" stroke-width="1.2" d="M13 1v7.2M17.3 11.3l7-2.3M15.7 16.4l4.3 6M10.3 16.4l-4.3 6M8.7 11.3l-7-2.3"/></svg>';
const introHtml = () => `<div class="ys-slide ys-bg-green ys-loading" role="status">
  <div class="ys-flakes" aria-hidden="true">${'<i></i>'.repeat(7)}</div>
  <div class="ys-wordmark">CM <b>01/02</b><small>${esc(t('Your 2026 in CM'))}</small></div>
  <div class="ys-pitch" aria-hidden="true">
    <svg class="ys-goal" viewBox="0 0 64 72" aria-hidden="true"><path d="M3 72V3h58v69" fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"/></svg>
    <div class="ys-net"></div>
    <div class="ys-track">${BALL}</div>
  </div>
  <p class="ys-p">${esc(t('Looking through your seasons…'))}</p></div>`;                                      // a slide's time before the next (none with reduced motion)
const HOLD_MS = 250;                                               // a press this long pauses (a hold), not a tap
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const raw = (s) => `<span data-raw>${esc(s)}</span>`;
const SITE_URL = `https://${SITE}`;
// The link of a share: the site's short page of this card (https://cm0102.app/y/<id>, yearlink.mjs), whose preview in
// Facebook, X and WhatsApp is the card itself, drawn by the server from the figures it keeps 90 days (the owner, 10
// December 2026: a short link). The page asks for it as soon as the story opens, so it is ready on a tap, on the card and
// on each slide's picture. Until it is back (or if it fails) a share carries the site's bare address; an icon tapped
// meanwhile opens its window at once and sends it on when the link comes.
let figures = null, signed = null, asking = null;
const cardLink = () => signed ?? SITE_URL;
function askLink(f, log) {
  signed = null;
  const mine = asking = fetch('/api/yearcard/link', { method: 'POST', headers: { 'x-cm': '1' }, body: JSON.stringify(f) })
    .then((r) => (r.ok ? r.json() : null)).then((j) => (typeof j?.url === 'string' ? j.url : null)).catch(() => null)
    // The short link (/y/<id>) on the address of the site that made it, this page's (review C90: a link made on the
    // preview names the preview, which serves it; after the promote the main site names itself).
    .then((url) => {
      let path = null;
      try { const u = new URL(url); if (/^\/y\/[A-Za-z0-9_-]{11}$/.test(u.pathname)) path = u.pathname; } catch { /* none */ }
      if (mine === asking) { signed = path ? `${location.origin}${path}` : null; if (!path) log('page: year card: no short link, the bare address'); }
      return signed;
    });
  return mine;
}
// The line of a post (the share sheet's text, and the links below the card, which cannot carry the picture).
const postText = () => t('My {year} in Championship Manager 01/02, played in the browser:', { year: YEAR });
// The sites' own share pages (a link: they cannot take the picture), their marks in white on their own colours (the
// owner, 10 December 2026: Facebook #1877F2, X black with a light border, WhatsApp #25D366), drawn inline: no script
// of theirs.
const POSTS = [
  ['facebook', 'Facebook', (text, url) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
    '<path fill="#fff" d="M14 8h3V4h-3c-2.8 0-4.5 1.7-4.5 4.6V11H7v4h2.5v9h4v-9h3l.5-4h-3.5V8.9c0-.6.4-.9 1-.9Z"/>'],
  ['x', 'X', (text, url) => `https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`,
    '<path fill="#fff" d="M17.8 3h3.1l-6.8 7.8L22 21h-6.3l-4.9-6.4L5.2 21H2.1l7.3-8.3L2 3h6.4l4.4 5.9L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z"/>'],
  ['whatsapp', 'WhatsApp', (text, url) => `https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`,
    '<path fill="#fff" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm5.6 14.2c-.2.6-1.3 1.2-1.8 1.3-.5.1-1 .1-1.7-.1-.4-.1-.9-.3-1.5-.6-2.7-1.2-4.4-3.9-4.6-4.1-.1-.2-1.1-1.5-1.1-2.8s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.1.1.3 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.7 1.2 1.5 1.9 1 .9 1.9 1.2 2.2 1.3.3.1.4.1.6-.1l.8-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.4.2.5.3.1.2.1.7-.1 1.2Z"/>'],
];
const SHARE_ICON = '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12m0-12-4 4m4-4 4 4M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>';
const DOWNLOAD_ICON = '<path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19h14"/>';
const svg = (paths, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" focusable="false">${paths}</svg>`;

// The careers of the saves: [{ manager, first: 'year/club' of its first season, seasons: [review or { running }] }].
// A career in two saves (a copy under another name) counts once: the one with the most seasons.
// The year's figures, over the finished seasons of every career: the record (matches, wins, draws, losses, goals), the
// biggest win and worst defeat (by the margin, then the goals, then the earlier), the best scorer of a season (goals),
// the player of a season (the best average), the biggest signing and sale (fee), the trophies won, the clubs, and the
// manager type (managerType).
export function yearSummary(careers) {
  const byKey = new Map();
  for (const c of careers) {
    const key = `${c.manager}|${c.first}`;
    if (!byKey.has(key) || byKey.get(key).seasons.length < c.seasons.length) byKey.set(key, c);
  }
  const list = [...byKey.values()];
  const finished = list.flatMap((c) => c.seasons.filter((s) => !s.running));
  const trophies = finished.flatMap((s) => (s.trophies ?? []).filter((x) => x.won).map((x) => ({ compName: x.compName, clubName: s.clubName, year: s.year })));
  const clubs = [...new Set(list.flatMap((c) => c.seasons.map((s) => s.clubName)).filter(Boolean))];
  // The first of the best (a later one only when strictly better: the earlier season wins a tie).
  const best = (xs, by) => xs.reduce((a, x) => (!a || by(x) > by(a) ? x : a), null);
  const of = (s, x) => ({ ...x, clubName: s.clubName, year: s.year });
  const signing = best(finished.filter((s) => s.signing?.fee > 0).map((s) => of(s, s.signing)), (x) => x.fee);
  const sale = best(finished.filter((s) => s.sale?.fee > 0).map((s) => of(s, s.sale)), (x) => x.fee);
  const scorer = best(finished.filter((s) => s.topScorer?.goals > 0).map((s) => of(s, s.topScorer)), (x) => x.goals);
  const pots = best(finished.filter((s) => s.playerOfSeason?.rating > 0).map((s) => of(s, s.playerOfSeason)), (x) => x.rating * 1000 + x.apps);
  const match = (key, sign) => best(finished.filter((s) => s[key]).map((s) => of(s, s[key])),
    (g) => sign * (g.us - g.them) * 1000 + (sign > 0 ? g.us : g.them));
  const biggestWin = match('biggestWin', 1), worstDefeat = match('worstDefeat', -1);
  const record = finished.reduce((r, s) => {
    const x = s.record ?? {};
    return { p: r.p + (x.p ?? 0), w: r.w + (x.w ?? 0), d: r.d + (x.d ?? 0), l: r.l + (x.l ?? 0), gf: r.gf + (x.gf ?? 0), ga: r.ga + (x.ga ?? 0) };
  }, { p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0 });
  const out = { careers: list.length, seasons: finished.length, running: list.filter((c) => c.seasons.some((s) => s.running)).length, clubs, trophies,
    signing, sale, scorer, pots, biggestWin, worstDefeat, record };
  out.type = managerType(out);
  return out;
}

// The manager type, from the numbers alone (docs/design/year-story/README.md), the first rule that holds:
//   winner    The Serial Winner: 3 trophies or more, and at least one a finished season.
//   spender   The Big Spender: a signing of £15m or more.
//   attacker  The Attacker: 2 goals a match or more, over 10 matches at least.
//   builder   The Builder: anyone else with a finished season.
// null with no finished season (the story has no type slide then, and the card no type).
export const BIG_SPENDER_FEE = 15e6;
export function managerType(s) {
  if (!s.seasons) return null;
  if (s.trophies.length >= 3 && s.trophies.length >= s.seasons) return 'winner';
  if ((s.signing?.fee ?? 0) >= BIG_SPENDER_FEE) return 'spender';
  if (s.record.p >= 10 && s.record.gf >= 2 * s.record.p) return 'attacker';
  return 'builder';
}

// The slides of the story, in order, each only when the saves have something for it (the owner's list, 10 December
// 2026). No career at all: none (the story says so instead). The last is always the card.
export function storySlides(s) {
  if (!s?.careers) return [];
  return [
    'intro',
    s.clubs.length && 'clubs',
    s.record.p > 0 && 'work',
    s.biggestWin && 'night',
    (s.scorer || s.pots) && 'hero',
    (s.signing || s.sale) && 'money',
    s.trophies.length && 'cabinet',
    s.worstDefeat && 'hurt',
    s.type && 'type',
    'final',
  ].filter(Boolean);
}

// One slide's words and numbers, as the page shows it and its picture draws it (yearcardart.js drawSlideArt): { back,
// snow, kicker, head, headRaw (a name: not translated), big, tone, bigFirst, sub, score, teams, bar, stats, chips, type,
// line, foot; subRaw: the save's own words, not translated }. i18n: { t, tn, fee(amount), num(n) }.
export function slideView(kind, s, { t, tn, fee, num = (n) => String(n) }) {
  const where = (g) => [g.compName, seasonText(g.year)].filter(Boolean).join(', ');
  const teams = (g) => (g.opponent ? t('{club} v {opponent}', { club: g.clubName, opponent: g.opponent }) : g.clubName);
  switch (kind) {
    case 'intro': {
      const careers = tn(s.careers, { one: '{n} career', other: '{n} careers' });
      return { back: 'green', snow: true, kicker: t('Championship Manager 01/02'), head: t("{year}. You didn't just play. You managed.", { year: YEAR }),
        big: num(s.seasons || s.careers),
        sub: s.seasons ? tn(s.seasons, { one: 'season finished, across {careers}.', other: 'seasons finished, across {careers}.' }, { careers })
          : tn(s.careers, { one: 'career in your saved games, its first season still running.', other: 'careers in your saved games, their first seasons still running.' }) };
    }
    case 'clubs':
      return { back: 'teal', kicker: t('The clubs'), head: s.clubs.length === 1 ? t('One club. Your club.') : t('{n} clubs. One manager.', { n: num(s.clubs.length) }), chips: s.clubs.slice(0, 12),
        chipsRaw: true, more: s.clubs.length > 12 ? t('+ {n} more', { n: s.clubs.length - 12 }) : null };
    case 'work': {
      const r = s.record, pct = Math.round((100 * r.w) / r.p);
      return { back: 'blue', kicker: t('The work'), head: tn(r.p, { one: '{n} match. Every one of them yours.', other: '{n} matches. Every one of them yours.' }, { n: num(r.p) }),
        big: num(r.w), tone: 'green', sub: tn(r.w, { one: "win. That's {pct}% of everything you played.", other: "wins. That's {pct}% of everything you played." }, { pct }),
        bar: { p: r.p, w: r.w, d: r.d, l: r.l, labels: [t('{n} W', { n: num(r.w) }), t('{n} D', { n: num(r.d) }), t('{n} L', { n: num(r.l) })] },
        stats: [[num(r.gf), t('goals scored')], [num(r.ga), t('conceded')]] };
    }
    case 'night': {
      const g = s.biggestWin;
      return { back: 'red', kicker: t('The night to remember'), head: t('The night they still talk about.'), score: [g.us, g.them], teams: teams(g), sub: where(g), subRaw: true,
        foot: t('Your biggest win of the year.') };
    }
    case 'hero': {
      const sc = s.scorer, p = s.pots;
      const pots = p ? t('Player of the season: {name}, {club} {season}, an average of {rating}.', { name: p.name, club: p.clubName, season: seasonText(p.year),
        rating: p.rating.toLocaleString(language() === 'en' ? 'en-GB' : language(), { minimumFractionDigits: 1, maximumFractionDigits: 2 }) }) : null;
      if (sc) return { back: 'purple', kicker: t('Your hero'), head: sc.name, headRaw: true, big: num(sc.goals),
        sub: tn(sc.goals, { one: 'goal in one season. {club}, {season}.', other: 'goals in one season. {club}, {season}.' }, { club: sc.clubName, season: seasonText(sc.year) }),
        line: pots && !(p.name === sc.name && p.year === sc.year) ? pots : null };
      return { back: 'purple', kicker: t('Your hero'), head: p.name, headRaw: true, line: pots };
    }
    case 'money': {
      const { signing: g, sale: x } = s, top = g ?? x;
      const line = g && x ? t('Biggest sale: {name}, {fee}, to {club}.', { name: x.name, fee: fee(x.fee), club: x.to || '–' }) : null;
      return { back: 'money', kicker: t('The big money'), head: top.name, headRaw: true, big: fee(top.fee), tone: 'gold',
        sub: g ? (g.from ? t('Your biggest signing, from {from} to {club}.', { from: g.from, club: g.clubName }) : t('Your biggest signing, to {club}.', { club: g.clubName }))
          : (x.to ? t('Your biggest sale, from {club} to {to}.', { club: x.clubName, to: x.to }) : t('Your biggest sale, from {club}.', { club: x.clubName })),
        line };
    }
    case 'cabinet': {
      const counts = new Map();
      for (const x of s.trophies) counts.set(x.compName, (counts.get(x.compName) ?? 0) + 1);
      const names = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name));
      return { back: 'gold', snow: true, kicker: t('The cabinet'), big: num(s.trophies.length), tone: 'gold', bigFirst: true,
        head: tn(s.trophies.length, { one: 'trophy. The first of many.', other: 'trophies. The shelf needed help.' }),
        chips: names.slice(0, 8).map((n, i) => (i ? n : `🏆 ${n}`)), chipsRaw: true, more: names.length > 8 ? t('+ {n} more', { n: names.length - 8 }) : null };
    }
    case 'hurt': {
      const g = s.worstDefeat;
      return { back: 'cold', kicker: t('The one that hurt'), head: t("We don't talk about this one."), score: [g.us, g.them], teams: teams(g), sub: where(g), subRaw: true,
        foot: t('Even the best have a bad night.') };
    }
    case 'type': {
      const line = {
        winner: () => tn(s.seasons, { one: '{trophies} trophies in {n} season. Nobody saw you coming.', other: '{trophies} trophies in {n} seasons. Nobody saw you coming.' }, { trophies: num(s.trophies.length) }),
        spender: () => t('{fee} on one player. The chequebook never slept.', { fee: fee(s.signing.fee) }),
        attacker: () => t('{goals} goals in {matches} matches. Defending was optional.', { goals: num(s.record.gf), matches: num(s.record.p) }),
        builder: () => t('Season by season, brick by brick. That is how it is done.'),
      }[s.type]();
      // The numbers that earned the title (review C94's note: the slide was empty under its line).
      const r = s.record, rate = r.p ? [`${Math.round((100 * r.w) / r.p)}%`, t('win rate')] : null;
      const trophies = [num(s.trophies.length), tn(s.trophies.length, { one: 'trophy', other: 'trophies' })];
      const seasons = [num(s.seasons), tn(s.seasons, { one: 'season', other: 'seasons' })];
      // None repeats a number its line says already (the reviewer's remark on C94).
      const wins = r.p ? [num(r.w), tn(r.w, { one: 'win', other: 'wins' })] : null;
      const stats = {
        winner: [rate, wins, r.p ? [num(r.gf), t('goals scored')] : null],
        spender: [s.sale ? [fee(s.sale.fee), t('Biggest sale')] : null, rate, s.sale ? null : wins, seasons],
        attacker: [r.p ? [(r.gf / r.p).toLocaleString(language() === 'en' ? 'en-GB' : language(), { maximumFractionDigits: 1 }), t('goals a match')] : null, rate, wins],
        builder: [seasons, wins, trophies],
      }[s.type].filter(Boolean).slice(0, 3);
      return { back: 'purple', kicker: t('Your manager type'), type: typeName(s.type, t), line, stats };
    }
    default: return { back: 'green' };
  }
}

// The card, drawn on a canvas of CARD's size in the page's language.
export function drawCard(canvas, s) {
  return drawCardArt(canvas, cardFigures(s, language()), { t, tn, fee: feeText, font: PAGE_FONT });
}

// The story in the dialog #yearcard (index.html), full screen: tap the right of a slide for the next, the left for the
// one before, hold to pause; each slide goes on by itself after SLIDE_MS (not with prefers-reduced-motion: then a tap);
// the bars at the top show where it is; the X (and Escape, and a swipe down on a phone) closes it; "Skip to your card"
// goes to the last slide, the card with its share buttons. Each slide but the card has a small share button: the slide
// as a picture (9:16) with the card's short link. FS, readBlob(FS, path), dir: the saves (saves.js). Opened from Help
// (while the card is on) and from the note of 24 December in What's new. onCareers(careers): the careers read, for the
// year ledger's facts (yearbook.js fill).
// saves(): the saves to read, [{ name, blob() }] (loader.js: the game's user folder once it runs, the browser's storage
// before; vault.js savesInStorage). Without it: FS, readBlob and dir, the user folder as before.
export function mountYearCard({ FS, readBlob, dir, saves = null, log = () => {}, toast = () => {}, onCareers = () => {} }) {
  const dialog = $('yearcard'), body = $('yearcard-body'), bars = $('yearcard-bars'), skip = $('yearcard-skip'), slideShare = $('yearcard-slide-share');
  const frame = $('yearcard-frame');
  let introTimer = 0, summary = null, request = 0, slides = [], at = 0, elapsed = 0, last = 0, raf = 0, held = false, sharing = false;
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const autoplay = () => !reduced() && slides[at] && slides[at] !== 'final';
  const paused = () => held || sharing || document.hidden;
  const close = () => { if (dialog.open) dialog.close(); };
  $('yearcard-x').onclick = close;
  // On close, the focus goes back to what opened it, or where that is gone (Help closes as the story opens) to returnTo
  // (Help's button). A click outside the frame (a laptop's sides) no longer closes it (the owner, 11 December 2026: the
  // sides carry the slide's colours now; review C93's backdrop close is gone): the X, Escape and a swipe down do.
  let opener = null, returnTo = null;
  const shown = (el) => el?.isConnected && (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null);
  dialog.addEventListener('close', () => {
    request++; cancelAnimationFrame(raf); raf = 0; clearTimeout(introTimer);
    const to = [opener, returnTo].find(shown);
    opener = returnTo = null;
    if (to) setTimeout(() => to.focus({ preventScroll: true }));
  });
  // The sides around the frame on a laptop (the owner, 11 December 2026: "on PC it looks like on iphone"): the current
  // slide's own background, darkened to black towards the screen's edges (index.html .ys-backdrop). A new slide's
  // colours fade in over the last (an instant switch with reduced motion).
  const backdrop = $('yearcard-backdrop');
  let backNow = '';
  function setBack(back) {
    if (!backdrop || back === backNow) return;
    backNow = back;
    const layer = document.createElement('div');
    layer.className = `ys-back-layer ys-bg-${back}`;
    backdrop.append(layer);
    const old = [...backdrop.children].slice(0, -1);
    const done = () => { for (const o of old) o.remove(); };
    if (reduced()) { layer.classList.add('ys-in-now'); done(); return; }
    requestAnimationFrame(() => { layer.classList.add('ys-in-now'); setTimeout(done, 600); });
  }
  const num = (n) => Number(n).toLocaleString(language() === 'en' ? 'en-GB' : language());
  const view = (kind) => slideView(kind, summary, { t, tn, fee: feeText, num });

  // The bars: those before full, the current one filling, those after empty.
  function drawBars() {
    bars.innerHTML = slides.map((k, i) => `<i data-k="${k}"${i < at ? ' class="done"' : i === at ? ' class="now"' : ''}><b></b></i>`).join('');
    fill();
  }
  function fill() {
    const b = bars.children[at]?.firstChild;
    if (b) b.style.transform = `scaleX(${slides[at] === 'final' || !autoplay() ? 1 : Math.min(1, elapsed / SLIDE_MS)})`;
  }
  function tick(now) {
    raf = 0;
    if (!dialog.open || !autoplay()) return;
    if (!paused()) elapsed += Math.min(250, now - last);
    last = now;
    fill();
    if (elapsed >= SLIDE_MS) { go(at + 1); return; }
    raf = requestAnimationFrame(tick);
  }
  function run() {
    cancelAnimationFrame(raf); raf = 0;
    elapsed = 0; last = performance.now();
    if (autoplay()) raf = requestAnimationFrame(tick);
  }
  function go(i) {
    if (!slides.length) return;
    at = Math.max(0, Math.min(slides.length - 1, i));
    draw();
    run();
  }

  function slideHtml(kind) {
    const v = view(kind);
    const p = (cls, text, isRaw) => (text ? `<div class="${cls}">${isRaw ? raw(text) : esc(text)}</div>` : '');
    const head = p('ys-h', v.head, v.headRaw), big = v.big != null ? `<div class="ys-big${v.tone ? ` ys-${v.tone}` : ''}${String(v.big).length > 7 ? ' ys-longer' : String(v.big).length > 4 ? ' ys-long' : ''}">${esc(v.big)}</div>` : '';
    const score = v.score ? `<div class="ys-score"><b>${esc(v.score[0])}</b><span>–</span><b>${esc(v.score[1])}</b></div>` : '';
    const bar = v.bar ? `<div class="ys-bar" role="img" aria-label="${esc(v.bar.labels.join(', '))}">${[v.bar.w, v.bar.d, v.bar.l].map((n) => `<i style="width:${(100 * n) / v.bar.p}%"></i>`).join('')}</div>
      <div class="ys-row">${v.bar.labels.map((l) => `<span>${esc(l)}</span>`).join('')}</div>` : '';
    const stats = v.stats ? `<div class="ys-stats">${v.stats.map(([n, l]) => `<div><b>${esc(n)}</b>${esc(l)}</div>`).join('')}</div>` : '';
    const chips = v.chips ? `<div class="ys-chips">${v.chips.map((c) => `<span>${v.chipsRaw ? raw(c) : esc(c)}</span>`).join('')}${v.more ? `<span>${esc(v.more)}</span>` : ''}</div>` : '';
    const type = v.type ? `<div class="ys-k ys-you">${esc(t('You are'))}</div><div class="ys-type">${esc(v.type)}</div>` : '';
    return `<div class="ys-slide ys-s-${kind} ys-bg-${v.back}${v.snow ? ' ys-snow' : ''}" data-slide="${kind}"><div class="ys-in">
      ${p('ys-k', v.kicker)}${v.bigFirst ? big + head : head + big}${score}${p('ys-teams', v.teams)}${p('ys-p', v.sub, v.subRaw)}${bar}${v.type ? '' : stats}${chips}${type}${p('ys-p', v.line)}${v.type ? stats : ''}
      ${v.foot ? `<div class="ys-foot-line">${esc(v.foot)}</div>` : ''}</div></div>`;
  }

  // A slide is laid out for a tall frame; in a short one (a phone in landscape, a low window) its words and numbers are
  // shrunk together (CSS zoom) until the last of them ends above the slide's bottom and inside its side (review C94).
  function fitSlide() {
    const slide = body.querySelector('.ys-slide'), inner = slide?.querySelector('.ys-in');
    if (!inner) return;
    inner.style.zoom = '';
    // A word too long for its line (a type's name in Norwegian or Swedish, "Storforbrukeren", on a narrow phone with a
    // wider font: CI's run 48852953083) runs past its box, where the zoom below does not see it: that element's type is
    // made smaller until the word fits, to three fifths at the most, and only then may the word break (ys-break).
    for (const e of inner.querySelectorAll('.ys-type, .ys-h, .ys-big')) {
      e.style.fontSize = ''; e.classList.remove('ys-break');
      const full = parseFloat(getComputedStyle(e).fontSize);
      for (let i = 0; i < 6 && e.scrollWidth > e.clientWidth + 1; i++) {
        const now = parseFloat(getComputedStyle(e).fontSize);
        e.style.fontSize = `${Math.max(full * 0.6, (now * e.clientWidth) / e.scrollWidth - 0.5)}px`;
      }
      if (e.scrollWidth > e.clientWidth + 1) e.classList.add('ys-break');
    }
    const pad = (side) => parseFloat(getComputedStyle(slide)[`padding${side}`]) || 0;
    for (let i = 0, z = 1; i < 8; i++) {
      const b = slide.getBoundingClientRect(), top = inner.getBoundingClientRect().top, left = inner.getBoundingClientRect().left;
      const bottom = b.bottom - pad('Bottom'), right = b.right - pad('Right');
      const kids = [...inner.querySelectorAll('*')].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
      const low = Math.max(top, ...kids.map((r) => r.bottom)), wide = Math.max(left, ...kids.map((r) => r.right));
      if (low <= bottom + 0.5 && wide <= right + 0.5) break;
      z *= Math.max(0.4, Math.min((bottom - top) / Math.max(1, low - top), (right - left) / Math.max(1, wide - left))) * 0.98;
      inner.style.zoom = String(z);
    }
  }

  function draw() {
    if (!summary) return;
    const s = summary;
    setBack(slides[at] && slides[at] !== 'final' ? view(slides[at]).back : 'green');
    if (!slides.length) {
      bars.innerHTML = ''; skip.hidden = true; slideShare.hidden = true;
      body.innerHTML = `<div class="ys-slide ys-bg-green ys-empty"><div class="ys-k">${esc(t('Championship Manager 01/02'))}</div>
        <p class="ys-p">${esc(t('No career in your saved games yet: start a game, and your year shows here.'))}</p></div>`;
      return;
    }
    const kind = slides[at];
    body.dataset.slide = kind;
    body.dataset.index = String(at);
    body.setAttribute('aria-label', t('Slide {n} of {count}', { n: at + 1, count: slides.length }));
    drawBars();
    const final = kind === 'final';
    skip.hidden = final; slideShare.hidden = final;
    frame.classList.toggle('ys-on-final', final);
    if (!final) { body.innerHTML = slideHtml(kind); fitSlide(); return; }
    body.innerHTML = `<div class="ys-slide ys-bg-green ys-final" data-slide="final">
      <div class="ys-k">${esc(t('That was your year'))}</div><div class="ys-t">${esc(t('Show it off.'))}</div>
      <div class="ys-cardbox"><canvas id="yearcard-canvas" class="yc-canvas" role="img"></canvas></div>
      <p class="small yc-note">${esc(t('Made in your browser from your saved games, which the card only reads. To make the share links, the card\'s figures and names are kept on our server for 90 days.'))}</p>
      <div id="yearcard-actions" class="yc-actions"></div></div>`;
    const canvas = $('yearcard-canvas');
    drawCard(canvas, s);
    canvas.setAttribute('aria-label', t('My {year} in CM', { year: YEAR }));
    showActions(canvas);
  }

  // The card's buttons, in one row under it (docs/design/year-story/final.html): Share… (the main one, the only one
  // that carries the picture), Facebook, X and WhatsApp (their share pages, with a line and the site's address), and
  // Download as an icon (the owner, 10 December 2026: no Copy image button; Share… still copies the picture where
  // there is no share sheet). No Close at the bottom: the X at the top.
  function stackRow() {
    const a = $('yearcard-actions');
    if (!a?.children.length) return;
    a.classList.remove('yc-stack');
    const k = [...a.children];
    if (k.at(-1).offsetTop > k[0].offsetTop + 2) a.classList.add('yc-stack');
  }
  const canCopy = () => typeof ClipboardItem === 'function' && typeof navigator.clipboard?.write === 'function';
  function showActions(canvas) {
    const actions = $('yearcard-actions');
    actions.innerHTML = `<button type="button" class="primary yc-share" id="yearcard-share">${svg(SHARE_ICON, 20)}<span>${esc(t('Share…'))}</span></button>
      ${POSTS.map(([key, name, url, icon]) => `<a class="button yc-social yc-post-${key}" data-post="${key}" href="${esc(url(postText(), cardLink()))}" target="_blank" rel="noopener"
        aria-label="${esc(name)}" title="${esc(name)}">${svg(icon)}</a>`).join('')}
      <button type="button" class="yc-social yc-download" id="yearcard-download" aria-label="${esc(t('Download'))}" title="${esc(t('Download'))}">${svg(DOWNLOAD_ICON)}</button>`;
    // Share… on a line of its own when it does not fit beside the four icons (a narrow phone, a longer word), never
    // one icon alone on a second line.
    stackRow();
    const png = () => new Promise((res) => canvas.toBlob(res, 'image/png'));
    $('yearcard-share').onclick = () => share(png, NAME);
    $('yearcard-download').onclick = () => download(png, NAME);
    const posts = [...actions.querySelectorAll('[data-post]')];
    const hrefOf = (key) => POSTS.find((x) => x[0] === key)[2](postText(), cardLink());
    asking?.then(() => { for (const a of posts) if (a.isConnected) a.href = hrefOf(a.dataset.post); });
    for (const a of posts) a.addEventListener('click', (e) => {
      log(`page: year card: shared to ${a.dataset.post}`);
      if (signed || !asking) return;                         // the link is ready (or never coming): the href as it is
      // Not back yet: the window opens on the tap (a later one would be blocked), and goes on when the link comes.
      e.preventDefault();
      const w = window.open('about:blank', '_blank');
      if (w) w.opener = null;
      asking.then(() => { const href = hrefOf(a.dataset.post); if (w) w.location.href = href; else window.open(href, '_blank', 'noopener'); });
    });
  }
  onLanguage(() => { if (dialog.open) draw(); });
  // Fitted again at each change of the frame's width (a turned phone, a resized window) and once the fonts are in.
  let fitWidth = 0;
  if (typeof ResizeObserver === 'function') new ResizeObserver(([e]) => {
    if (!dialog.open) return;
    fitSlide();
    const w = Math.round(e.contentRect.width); if (w !== fitWidth) { fitWidth = w; stackRow(); }
  }).observe(frame);
  document.fonts?.ready?.then(() => { if (dialog.open) { stackRow(); fitSlide(); } }).catch(() => {});

  // A slide as a picture to share (9:16): the slide's own words, the story's title and the site; the card's link.
  slideShare.onclick = async () => {
    const kind = slides[at];
    if (!kind || kind === 'final') return;
    sharing = true;
    try {
      const c = document.createElement('canvas');
      drawSlideArt(c, view(kind), { t, font: PAGE_FONT });
      await share(() => new Promise((res) => c.toBlob(res, 'image/png')), `my-${YEAR}-in-cm-${kind}.png`, { slide: true });
    } finally { sharing = false; }
  };

  const NAME = `my-${YEAR}-in-cm.png`;
  // Share…: the system's share sheet with the PNG wherever it takes a file (phones, Safari and Chrome on a Mac); with
  // text and the link where it takes no file; with no share sheet at all, the picture (or the link) to the clipboard;
  // a slide's picture with no share sheet that takes it: saved, as Download does.
  async function share(png, name, { slide = false } = {}) {
    const blob = await png();
    if (!blob) return;
    const file = new File([blob], name, { type: 'image/png' }), title = t('My {year} in CM', { year: YEAR });
    if (typeof navigator.share === 'function') {
      const withFile = Boolean(navigator.canShare?.({ files: [file] }));
      if (withFile || !slide) {
        try {
          await navigator.share(withFile ? { files: [file], title, text: `${postText()} ${cardLink()}` } : { title, text: postText(), url: cardLink() });
          log(`page: year card${slide ? ': a slide' : ''} shared${withFile ? '' : ' (text and link)'}`);
          return;
        } catch (err) {
          if (err?.name === 'AbortError') return;
          log(`page: year card: share: ${err?.message}; ${slide ? 'saved' : 'copied'} instead`);
        }
      }
    }
    if (slide) { await download(async () => blob, name); return; }
    if (canCopy()) { await copy(async () => blob); return; }
    try { await navigator.clipboard.writeText(`${postText()} ${cardLink()}`); toast(t('Copied'), { ms: 2500 }); }
    catch { toast(t('The browser did not copy the picture: use Download.'), { kind: 'bad' }); }
  }
  // The PNG to the clipboard, to paste into a post or a chat; a quiet "Copied".
  async function copy(png) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]);
      toast(t('Copied'), { ms: 2500 });
      log('page: year card copied');
    } catch (err) {
      log(`page: year card: copy: ${err?.message}`);
      toast(t('The browser did not copy the picture: use Download.'), { kind: 'bad' });
    }
  }
  async function download(png, name) {
    const blob = await png();
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    log('page: year card saved as a picture');
  }

  // The controls. A press on the slide: held HOLD_MS, it pauses until let go; shorter, a tap: the left 30% goes back,
  // the rest on. A swipe sideways does the same; a swipe down on a touch screen closes. The buttons and links take
  // their own presses.
  let press = null, holdTimer = 0;
  const own = (el) => el instanceof Element && el.closest('button, a, input, select, textarea');
  frame.addEventListener('pointerdown', (e) => {
    if (!slides.length || own(e.target) || e.button > 0) return;
    press = { x: e.clientX, y: e.clientY, type: e.pointerType };
    clearTimeout(holdTimer);
    holdTimer = setTimeout(() => { if (press) { held = true; frame.classList.add('ys-held'); } }, HOLD_MS);
  });
  const release = (e, cancelled) => {
    clearTimeout(holdTimer);
    const p = press;
    press = null;
    if (held) { held = false; frame.classList.remove('ys-held'); last = performance.now(); return; }
    if (!p || cancelled) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (p.type === 'touch' && dy > 80 && dy > Math.abs(dx) * 1.5) { log('page: year story: closed by a swipe down'); close(); return; }
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { go(at + (dx < 0 ? 1 : -1)); return; }
    if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
    const r = frame.getBoundingClientRect();
    go(at + (e.clientX < r.left + r.width * 0.3 ? -1 : 1));
  };
  frame.addEventListener('pointerup', (e) => release(e, false));
  frame.addEventListener('pointercancel', (e) => release(e, true));
  frame.addEventListener('contextmenu', (e) => { if (!own(e.target)) e.preventDefault(); });
  skip.onclick = () => { log('page: year story: skipped to the card'); go(slides.length - 1); };
  // The arrows: on and back (Escape is the dialog's own: it closes). keyboard.js keeps keys from the page's elements
  // while the game runs, and hands them here.
  const onKey = (e) => {
    if (!dialog.open || !slides.length || own(e.target) && e.key === ' ') return;
    if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else if (e.key === 'Enter' && (e.target === dialog || e.target === document.body)) { e.preventDefault(); dialog.close(); }   // no button has the focus when it opens (modal.js), or the one clicked went (Skip): Enter closes it, as it did on the X
  };
  dialog.addEventListener('keydown', onKey);
  onPageKey((e) => { if (document.querySelector('dialog[open]') === dialog) onKey(e); });
  document.addEventListener('visibilitychange', () => { last = performance.now(); });

  // The year read from the saves: { made: the summary, list: its slides }; it sends nothing anywhere. One read at a time: a story closed and opened
  // again while it runs waits for the same read under its new request (review C100).
  let reading = null;
  async function readYear() {
    const careers = [];
    const files = saves ? await saves() : listSaves(FS).saves.map((f) => ({ name: f.name, blob: () => readBlob(FS, `${dir}/${f.name}`) }));
    for (const f of files) {
      try { careers.push(...careersOf(await openCareer(await f.blob()))); }
      catch (err) { log(`page: year card: ${f.name} not read: ${err?.message}`); }
    }
    const made = yearSummary(careers), list = storySlides(made);
    try { onCareers(careers); } catch { /* the story first */ }
    log(`page: year card: ${made.careers} career(s), ${made.seasons} season(s), ${list.length} slide(s)`);
    return { made, list };
  }

  async function open({ from = null } = {}) {
    if (!dialog.open) { opener = document.activeElement; returnTo = from; }
    const mine = ++request;
    summary = null; slides = []; at = 0;
    bars.innerHTML = ''; skip.hidden = true; slideShare.hidden = true;
    delete body.dataset.slide;
    clearTimeout(introTimer);
    body.dataset.loading = '';
    body.removeAttribute('aria-label');
    body.innerHTML = introHtml();
    setBack('green');
    const introStart = performance.now();
    openModal(dialog);
    reading ??= readYear().finally(() => { reading = null; });
    let year = null;
    try { year = await reading; }
    catch (err) { log(`page: year card: not made: ${err?.message}`); }    // after the loop, the message (no endless loop)
    if (mine !== request) return;
    // The card's figures go to the server (the short link) only for a story still open here (review C101).
    if (year?.made.careers) { figures = cardFigures(year.made, language()); askLink(figures, log); }
    // Never cut the intro short: the story begins at the end of its loop (the first that has played whole), or after
    // the still intro with reduced motion. The loop's ends are empty (the ball faded in the net): no jump.
    const spent = performance.now() - introStart;
    const wait = reduced() ? Math.max(0, INTRO_STILL_MS - spent) : Math.max(1, Math.ceil(spent / INTRO_MS)) * INTRO_MS - spent;
    introTimer = setTimeout(() => {
      if (mine !== request) return;
      delete body.dataset.loading;
      if (!year) {
        body.innerHTML = `<div class="ys-slide ys-bg-green ys-empty"><div class="ys-k">${esc(t('Championship Manager 01/02'))}</div>
          <p class="ys-p">${esc(t('Your saved games could not be read for your year. Try again in a moment.'))}</p></div>`;
        return;
      }
      summary = year.made; slides = year.list;
      if (slides.length) go(0); else draw();
    }, wait);
  }
  return { open, get on() { return cardOn(); } };
}

// The invite before the game (the owner, 11 December 2026: "let's wrap up this year", as the slides): shown when the
// story is on (christmas.js cardOn), this player has not had it yet in this browser, and has a save here (a player with
// none would get only the "no career" slide). off: the site says not to (the checks' stand-in site, files.json
// yearInvite: false, so that the other checks never meet it in the window).
export const INVITE_KEY = `cm0102-year-invite-${YEAR}`;
export const inviteDue = ({ on, seen, saves, off = false }) => Boolean(on && !seen && saves > 0 && !off);

// One save's careers: each human manager with a season, its finished seasons reviewed (career.js review).
export function careersOf(career) {
  const out = [];
  for (const m of career.managers()) {
    const seasons = career.seasons(m.id);
    if (!seasons.length) continue;
    const reviewed = seasons.map((s) => {
      if (s.running) return { running: true, year: s.year, clubName: s.clubName };
      try { return career.review(m.id, s.year); } catch { return { year: s.year, clubName: s.clubName, trophies: [] }; }
    });
    const first = seasons.at(-1);
    out.push({ manager: m.name, first: `${first.year}/${first.clubName}`, seasons: reviewed });
  }
  return out;
}

