// What's new (web/README.md, "What's new"): once for each release of the site (news.js), a returning player sees one
// panel with its news before the start box and before the game starts: the game update, the features opened to this
// player since the last release seen (features.js, the server's days), what was fixed, and what comes soon. "Got it"
// closes it, and it shows again only for a newer release. A brand-new player sees none: everything already out counts
// as seen. Help's "What's new" opens it at any time; a "New" mark and a dot on Help show until the latest one is seen.
// What was seen is kept per account on the server when signed in (cloud.mjs setShown), so a new device does not show
// it again, and per browser (localStorage cm0102-news-seen) otherwise. For every player, not early access (the owner's
// decision, 7 December 2026).
import { openModal } from './modal.js';
import { onLanguage, t } from './i18n.js';
import { badgeHtml, earlyDate } from './early.js';
import { FEATURES } from './features.js';
import { NEWS } from './news.js';
import { createSha256 } from './sha256.js';
import { cardOn, pageDay } from './christmas.js';

export const NEWS_KEY = 'cm0102-news-seen';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const today = () => pageDay();
// The releases out on day (news.js: from its date, until its until).
export const outOn = (news, day = today()) => news.filter((r) => r.date <= day && (!r.until || day < r.until));
const later = (a, b) => (!a ? b ?? null : !b ? a : a > b ? a : b);

// The releases a player who saw `seen` has not seen (newest first); a player who saw none: the latest only.
export function unseen(news, seen) {
  if (!news.length) return [];
  if (!seen) return [news[0]];
  return news.filter((r) => r.id > seen);
}

// The panel's content for a player (me: /api/me) who saw `seen`, or, with seen at the latest (Help), the latest
// release's. since: features that opened after it are new. Sections left empty are left out by the drawing.
// What's new lists a feature that opens to every player and has its words and place (title, line, where). A Club
// Legends' "for good" (legends: true, features.js) never opens to everyone, and is not on the list.
export const listed = (f) => !f.legends && Boolean(f.title && f.line && f.where);

export function panelContent(me, { news = NEWS, features = FEATURES, seen = null, day = today() } = {}) {
  features = features.filter(listed);
  const shown = seen && news.length && seen >= news[0].id ? [news[0]] : unseen(news, seen);
  if (!shown.length) return null;
  const oldest = shown.at(-1), before = news[news.indexOf(oldest) + 1];
  const seenRelease = seen && seen < news[0].id ? news.find((r) => r.id === seen) : null;
  const since = seenRelease?.date ?? (seen && seen < news[0].id ? seen.slice(0, 10) : before?.date ?? '');
  const early = me?.early?.features ?? {}, opened = me?.early?.opened ?? {}, legend = Boolean(me?.early?.legend);
  const fresh = features.filter((f) => {
    const open = opened[f.key];
    if (open && open <= day && open > since) return true;              // opened to everyone since
    return legend && early[f.key] && early[f.key] > day;               // a Club Legend's early access
  }).map((f) => ({ ...f, early: Boolean(early[f.key] && early[f.key] > day) }));
  const soon = legend ? [] : features.filter((f) => early[f.key] && early[f.key] > day).map((f) => ({ ...f, day: early[f.key] }))
    .sort((a, b) => a.day.localeCompare(b.day));
  return {
    id: news[0].id, date: news[0].date,
    game: shown.map((r) => r.game).filter(Boolean),
    fresh,
    fixed: shown.flatMap((r) => r.fixed ?? []),
    note: shown.map((r) => (me?.user?.paying && r.notePaying ? r.notePaying : r.note)).filter(Boolean),
    show: shown.find((r) => r.note && r.show)?.show ?? null,
    shows: [...new Set(shown.filter((r) => r.note && r.show).map((r) => r.show))],
    noteTitle: shown.find((r) => r.note)?.title ?? 'A word from us',
    soon,
    join: !legend && soon.length && me?.offer?.url ? me.offer.url : null,
  };
}

// A signed-in account's tag in this browser's keys: a hash of its email, not the email itself.
export function accountTag(email) {
  const h = createSha256();
  h.update(new TextEncoder().encode(String(email ?? '').toLowerCase()));
  return h.hex().slice(0, 16);
}
// The icons of where a feature lives, as the bar's own buttons draw them (index.html).
const ICON = {
  'squad-hub': '<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m14 8 2 2"/>',
  saves: '<path d="M12 4v10m0 0-3.5-3.5M12 14l3.5-3.5M5 17v1.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V17"/>',
  options: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/>',
  patches: '<path d="M5 7h14M5 12h14M5 17h9"/><circle cx="17.5" cy="17" r="2"/>',
  colours: '<circle cx="8" cy="9" r="3"/><circle cx="16" cy="9" r="3"/><circle cx="12" cy="16" r="3"/>',
  backgrounds: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="m3.5 16 5-5 4 4 3-3 5 5"/>',
  online: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/>',
  'online-mine': '<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="2"/>',
  'online-games': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z"/>',
  pinch: '<path d="M9 14V6.5a1.5 1.5 0 0 1 3 0V12m0-1.5a1.5 1.5 0 0 1 3 0V12m0-.5a1.5 1.5 0 0 1 3 0V15a5 5 0 0 1-5 5h-1.2a5 5 0 0 1-4-2L5 15.2a1.5 1.5 0 0 1 2.3-1.9L9 15"/>',
};
const icon = (where) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[where] ?? ICON.options}</svg>`;

// account: account.js's (ready, me, setShown, onAccountChange). showMe(where): takes the player to a feature (loader.js);
// canShow(): whether it can now (the game runs), else it waits for gameRuns(). onChange(): the panel opened or closed
// (the cards wait for it). storage: localStorage or null.
// replay(): 'returning' or 'new' while an admin replays the start on the preview (loader.js, Help): the account's server
// marker reads as the release before the latest ('returning') or none ('new'), and nothing goes up to the server.
export function mountWhatsNew({ account, showMe = () => {}, canShow = () => true, onChange = () => {}, storage = null, log = () => {},
  news: allNews = NEWS, features = FEATURES, doc = document, replay = () => null, onPageKey = null } = {}) {
  const dialog = doc.getElementById('whatsnew'), body = doc.getElementById('whatsnew-body');
  const helpOpen = doc.getElementById('help-open'), helpNew = doc.getElementById('help-news-new');
  // The panel opens with the focus on itself, not on its OK button (the owner, 12 December 2026): Enter, which pressed that
  // button, still closes it (keyboard.js keeps the page's keys from the game while a dialog is open).
  onPageKey?.((e) => { if (dialog?.open && e.key === 'Enter' && e.target === dialog) doc.getElementById('whatsnew-ok')?.click(); });
  // The releases out today, on the page's clock (an admin's pretend day reads at each use, so a reload is not needed).
  const out = () => outOn(allNews);
  let news = out(), latest = news[0]?.id ?? null;
  const update = () => { news = out(); latest = news[0]?.id ?? null; };
  let pending = null, closed = null, content = null;
  // Whose marker: a signed-in account has its own in this browser (NEWS_KEY:<a hash of its email>) beside its server's,
  // and a guest (signed out) the plain NEWS_KEY. One never becomes another's: a dismissal by Alice, or by a guest, does
  // not mark Bob's account when Bob signs in on the same browser (we cannot tell the guest was Bob).
  const get = (k) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const put = (k, v) => { try { storage?.setItem(k, v); } catch { /* not kept: the account's, or once more */ } };
  const user = () => account.me?.user ?? null;
  const key = () => (user() ? `${NEWS_KEY}:${accountTag(user().email)}` : NEWS_KEY);
  const local = () => get(key());
  const server = () => (replay() === 'returning' ? news[1]?.id ?? null : replay() === 'new' ? null : user()?.shown?.news ?? null);
  const seen = () => (user() ? later(local(), server()) : local());

  // Seen up to id, by whoever is signed in (or the guest): here, and on that account (only forward, as the server keeps it).
  function markSeen(id = latest) {
    if (!id) return;
    if (!local() || local() < id) put(key(), id);
    if (user() && !replay() && (!server() || server() < id)) account.setShown({ news: id }).then((ok) => { if (!ok) log('page: what\'s new: the account did not keep it'); });
    mark();
  }
  // The New mark in Help and the dot on Help's button, until the latest is seen.
  function mark() {
    const fresh = Boolean(latest) && (!seen() || seen() < latest);
    helpOpen?.classList.toggle('on', fresh);
    if (helpNew) helpNew.hidden = !fresh;
  }

  function draw() {
    if (!content) return;
    const c = content;
    const section = (cls, title, html) => (html ? `<section class="wn-part-${cls}"><h3>${esc(title)}</h3>${html}</section>` : '');
    const soonDays = [...new Set(c.soon.map((f) => f.day))];
    const BUTTON = { yearcard: () => (cardOn() ? t('Your 2026 in CM') : ''), online: () => t('Open Online') };
    const card = c.shows.map((w) => ({ w, label: BUTTON[w]?.() })).filter((b) => b.label)
      .map((b) => `<div class="row"><button type="button" class="wn-show primary" data-where="${esc(b.w)}">${esc(b.label)}</button></div>`).join('');
    body.innerHTML = `<p class="small wn-date">${esc(t('Updated {date}', { date: earlyDate(c.date) }))}</p>
      ${section('note', t(c.noteTitle), c.note.length ? c.note.map((n) => `<p class="wn-box">${esc(t(n))}</p>`).join('') + card : '')}
      ${section('game', t('Game update'), c.game.map((g) => `<p class="wn-box">${esc(t(g))}</p>`).join(''))}
      ${section('fresh', t('New for you'), c.fresh.length ? `<ul class="wn-list">${c.fresh.map((f) => `<li>
        <span class="wn-icon">${icon(f.where)}</span>
        <span class="wn-what"><b>${esc(t(f.title))}</b>${f.early ? badgeHtml() : ''}<span class="small">${esc(t(f.line))}</span></span>
        <button type="button" class="wn-show" data-where="${esc(f.where)}">${esc(t('Show me'))}</button></li>`).join('')}</ul>` : '')}
      ${section('fixed', t('Fixed'), c.fixed.length ? `<ul class="small wn-fixed">${c.fixed.map((l) => `<li>${esc(t(l))}</li>`).join('')}</ul>` : '')}
      ${section('soon', t('Coming soon'), soonDays.length ? `<ul class="small wn-soon">${soonDays.map((d) => `<li><span class="wn-day">${esc(earlyDate(d))}</span> ${
        esc(c.soon.filter((f) => f.day === d).map((f) => t(f.title)).join(' · '))}</li>`).join('')}</ul>${
        c.join ? `<p class="small">${esc(t('Club Legends have them now.'))} <a class="early-join" id="wn-join" href="${esc(c.join)}" target="_blank" rel="noopener">${esc(t('Become a Club Legend'))}</a></p>` : ''}` : '')}`;
    for (const b of body.querySelectorAll('.wn-show')) b.onclick = () => { pending = b.dataset.where; dialog.close(); };
    body.querySelector('#wn-join')?.addEventListener('click', () => account.waitForLegend?.());
  }
  onLanguage(() => { if (dialog?.open) draw(); });

  // Opens the panel with content c; resolves when it closes.
  function open(c) {
    content = c;
    draw();
    openModal(dialog);
    onChange();
    return new Promise((r) => { closed = r; });
  }
  dialog?.addEventListener('close', () => {
    markSeen(content?.id);
    onChange();
    const go = pending;
    pending = null;
    if (go) { if (canShow()) showMe(go); else pending = go; }
    closed?.();
    closed = null;
  });
  doc.getElementById('whatsnew-ok')?.addEventListener('click', () => dialog.close());

  // The account changed: the signed-in account's own marker here follows its server's, and its own marker of this
  // browser (kept while the server could not be reached) goes up. Nothing of the guest's or of another account's.
  account.onAccountChange?.(() => {
    update();                                      // an admin's pretend day came with the account (/api/me pretend)
    if (user()) {
      const s = server(), l = local();
      if (s && (!l || l < s)) put(key(), s);
      if (l && (!s || s < l)) markSeen(l);
    }
    mark();
  });
  mark();

  return {
    // The start of a visit, before the start box: the panel for a returning player who has not seen the latest release.
    // returning: this browser played here before (game files kept, the tour seen).
    async atStart({ returning = false } = {}) {
      update();
      if (!latest || !dialog) return false;
      // A browser that has not played here (no game files, no tour seen): no panel. Everything out counts as seen,
      // kept at once for the guest (a reload a moment later is not a return); the account signed in on it takes it only
      // when that account has seen no release anywhere (a new account): one that saw an older release on another device
      // keeps it, so that device still shows the news.
      if (!returning) {
        if (!get(NEWS_KEY)) { log('page: what\'s new: a new player, everything out counts as seen'); put(NEWS_KEY, latest); }
        mark();
        account.ready?.then(() => { if (user() && !server() && !local()) markSeen(latest); }).catch(() => {});
        return false;
      }
      // Who is playing comes from the server (/api/me). One slower than 3 s: no panel this visit, and no marker read or
      // written, since the guest's is not an account's (a later visit decides).
      const answered = await Promise.race([Promise.resolve(account.ready).then(() => true, () => true),
        new Promise((r) => setTimeout(() => r(false), 3000))]);
      if (!answered) { log('page: what\'s new: the account did not answer within 3 s; decided at a later visit'); return false; }
      update();                                    // the account (and an admin's pretend day) has answered now
      const s = seen();
      if (s && s >= latest) { markSeen(s); return false; }
      const c = panelContent(account.me, { news, features, seen: s });
      if (!c || (!c.game.length && !c.fresh.length && !c.fixed.length && !c.note.length)) { markSeen(latest); return false; }
      log(`page: what's new: ${latest} (seen ${s ?? 'none'})`);
      await open(c);
      return true;
    },
    // Help's "What's new": the latest release's panel.
    openFromHelp() {
      update();
      const c = panelContent(account.me, { news, features, seen: latest });
      if (c) open(c);
    },
    // The game runs: a Show me chosen before it goes now.
    gameRuns() { if (pending && !dialog.open) { const go = pending; pending = null; showMe(go); } },
    get open() { return Boolean(dialog?.open); },
    get seen() { return seen(); },
  };
}
