// Season review (docs/superpowers/specs/2026-12-03-season-review-design.md): one finished season of a saved game's
// human manager on one page, and a picture of it to share. Read only: the save never changes. The facts come from
// career.js; this module draws them in the page's language. A feature in early access (features.js 'season-review'):
// a player who has it not yet sees the locked line (early.js) in place of the review.
//
// The dialog #review (index.html) has three views: the seasons (with the manager to choose when the save has more than
// one), a season's review, and its picture (a canvas of 1200 x 675, the size Reddit, Discord and X show whole).
import { openModal } from './modal.js';
import { hasSeasonReview, openCareer, seasonText } from './career.js';
import { language, onLanguage, t, tn } from './i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const raw = (s) => `<span data-raw>${esc(s)}</span>`;          // a save's own text: names of players, clubs, competitions
export const SITE = 'cm0102.app';
export const PICTURE = { width: 1200, height: 675 };

const loc = () => (language() === 'en' ? 'en-GB' : language());
// A position as the language writes a place in a table: 1st, 1er, 1º, 1., 1e, 1:a.
export function ordinal(n, code = language()) {
  if (code === 'en') {
    const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] ?? 'th';
    return `${n}${s}`;
  }
  if (code === 'fr') return n === 1 ? '1er' : `${n}e`;
  if (code === 'es' || code === 'it' || code === 'pt') return `${n}º`;
  if (code === 'nl') return `${n}e`;
  if (code === 'sv') return `${n}:${n % 10 === 1 || n % 10 === 2 ? 'a' : 'e'}`;
  return `${n}.`;
}
// A fee as the game's English shows it (£9.0m), the number in the page's language.
export const feeText = (fee) => new Intl.NumberFormat(loc(), { style: 'currency', currency: 'GBP', notation: 'compact',
  currencyDisplay: 'narrowSymbol', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(fee);
const ratingText = (r) => r.toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// A match's day (year, day of the year from 0).
const dayText = (year, day) => new Date(Date.UTC(year, 0, 1 + day)).toLocaleDateString(loc(), { dateStyle: 'long', timeZone: 'UTC' });
// A record, each count with its own plural: 24 won, 1 drawn, 4 lost.
const recordText = ({ w, d, l }) => [tn(w, { one: '{n} won', other: '{n} won' }), tn(d, { one: '{n} drawn', other: '{n} drawn' }),
  tn(l, { one: '{n} lost', other: '{n} lost' })].join(', ');
const score = (g) => `${g.us}–${g.them}`;
const matchText = (g) => (!g.opponent ? score(g) : g.home ? t('{score} v {club}', { score: score(g), club: g.opponent })
  : t('{score} at {club}', { score: score(g), club: g.opponent }));

// The rows of a table to show: the top five, the club and its neighbours, the bottom three; null between rows apart.
export function tableRows(table, club) {
  const n = table.length, me = table.findIndex((r) => r.club === club), keep = new Set();
  for (let i = 0; i < Math.min(5, n); i++) keep.add(i);
  for (let i = Math.max(0, n - 3); i < n; i++) keep.add(i);
  if (me >= 0) for (let i = me - 1; i <= me + 1; i++) if (i >= 0 && i < n) keep.add(i);
  const out = [];
  [...keep].sort((a, b) => a - b).forEach((i, k, all) => { if (k && i !== all[k - 1] + 1) out.push(null); out.push(table[i]); });
  return out;
}

// The line of a season: its finish and its trophies.
const finishText = (s) => t('{pos} in the {league}', { pos: ordinal(s.pos), league: s.compName });

export const SITE_URL = `https://${SITE}`;

// The season's shout, on the picture and first in the text: Champions!, the trophies, Runners-up!, or none.
export function headline(r) {
  const won = r.trophies.filter((x) => x.won);
  if (won.some((x) => x.comp === r.comp)) return t('Champions!');
  if (won.length === 1) return t('Trophy winners!');
  if (won.length) return t('{n} trophies!', { n: won.length });
  if (r.pos === 2) return t('Runners-up!');
  return '';
}

// The text that goes with the picture (a post on Discord, Reddit or X), in the page's language: the season's story in
// a few lines, the top scorer, the best night, and a challenge with a link: the season's share link (shares.mjs), whose
// preview in the app is the picture, or the site's address.
export function shareText(r, url = SITE_URL) {
  const won = r.trophies.filter((x) => x.won), others = won.filter((x) => x.comp !== r.comp).map((x) => x.compName);
  const season = seasonText(r.year), pts = r.row?.pts ?? 0;
  const leagueWon = won.some((x) => x.comp === r.comp);
  const story = leagueWon
    ? t('🏆 Champions! {club} won the {league} {season} with {pts} points.', { club: r.clubName, league: r.compName, season, pts })
    : others.length
      ? t('🏆 {club} won the {list} in {season}!', { club: r.clubName, list: others.join(', '), season })
      : t('{club} finished {pos} in the {league} {season} with {pts} points.', { club: r.clubName, pos: ordinal(r.pos), league: r.compName, season, pts });
  return [story,
    leagueWon && others.length ? t('And the {list} too!', { list: others.join(', ') }) : '',
    r.topScorer ? tn(r.topScorer.goals, { one: '⚽ {name} scored {n} goal.', other: '⚽ {name} scored {n} goals.' }, { name: r.topScorer.name }) : '',
    r.biggestWin?.opponent ? t('Best night: {match}.', { match: matchText(r.biggestWin) }) : '',
    t('Can you do better? Play Championship Manager 01/02 in your browser: {url}', { url })].filter(Boolean).join('\n');
}

// The title of a season's link (its preview in the app): the shout, the club and the season.
export const shareTitle = (r) => [headline(r), `${r.clubName} ${seasonText(r.year)}`].filter(Boolean).join(' ');

// The picture of a season, drawn on canvas (1200 x 675).
export function drawPicture(canvas, r) {
  const W = PICTURE.width, H = PICTURE.height;
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  const font = (size, weight = 400) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const g = c.createRadialGradient(0, 0, 0, 0, 0, W * 1.2);
  g.addColorStop(0, '#1f3d2e'); g.addColorStop(0.45, '#0d1a14'); g.addColorStop(1, '#070b09');
  c.fillStyle = g; c.fillRect(0, 0, W, H);
  const X = 60, fit = (text, size, weight, max) => {          // the largest size up to size at which text fits in max
    let s = size;
    for (; s > 12; s -= 2) { c.font = font(s, weight); if (c.measureText(text).width <= max) break; }
    return s;
  };
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#b9c6bf'; c.font = font(28, 500);
  c.fillText(t('Season {season}', { season: seasonText(r.year) }).toUpperCase(), X, 80);
  c.textAlign = 'right'; c.fillText(r.manager.toUpperCase(), W - X, 80); c.textAlign = 'left';
  // The club, the finish and the record.
  // The shout of the season, in gold, over the club.
  const shout = headline(r).toUpperCase();
  if (shout) { c.fillStyle = '#e3b341'; c.font = font(fit(shout, 40, 800, W - 2 * X), 800); c.fillText(shout, X, 146); }
  const clubSize = fit(r.clubName, 88, 800, W - 2 * X);
  c.fillStyle = '#ffffff'; c.font = font(clubSize, 800); c.fillText(r.clubName, X, 230);
  const line = [finishText(r), r.row ? tn(r.row.pts, { one: '{n} point', other: '{n} points' }) : '',
    r.row ? recordText(r.row) : ''].filter(Boolean).join(' · ');
  c.fillStyle = '#d5e6dc'; c.font = font(fit(line, 40, 400, W - 2 * X), 400); c.fillText(line, X, 290);
  // The trophies won, in a gold pill.
  let y = 330;
  const won = r.trophies.filter((x) => x.won).map((x) => x.compName);
  if (won.length) {
    const text = won.join(' · '), size = fit(text, 30, 700, W - 2 * X - 48);
    c.font = font(size, 700);
    const w = c.measureText(text).width + 44, h = size + 22;
    c.fillStyle = '#e3b341'; c.beginPath(); c.roundRect(X, y, w, h, h / 2); c.fill();
    c.fillStyle = '#1a1300'; c.fillText(text, X + 22, y + h - 13 - size * 0.12);
    y += h;
  }
  // Three numbers: the top scorer's goals, the player of the season's rating, the biggest win.
  const stats = [
    r.topScorer && [String(r.topScorer.goals), t('Goals: {name}', { name: r.topScorer.name })],
    r.playerOfSeason && [ratingText(r.playerOfSeason.rating), t('Rating: {name}', { name: r.playerOfSeason.name })],
    r.biggestWin && [score(r.biggestWin), !r.biggestWin.opponent ? t('Biggest win') : r.biggestWin.home ? t('v {club}', { club: r.biggestWin.opponent }) : t('at {club}', { club: r.biggestWin.opponent })],
  ].filter(Boolean);
  let sx = X;
  const top = Math.max(y + 100, 470);
  for (const [big, label] of stats) {
    c.fillStyle = '#ffffff'; c.font = font(62, 800); c.fillText(big, sx, top);
    const col = (W - 2 * X - 2 * 50) / 3;              // three columns at most, each label shrunk to fit its own
    c.fillStyle = '#a9bdb2'; c.font = font(fit(label.toUpperCase(), 24, 500, col), 500); c.fillText(label.toUpperCase(), sx, top + 40);
    sx += Math.min(col, Math.max(c.measureText(label.toUpperCase()).width, 160)) + 50;
  }
  // The site.
  c.fillStyle = '#a9bdb2'; c.font = font(26, 400); c.fillText(t('Championship Manager 01/02, played in the browser'), X, H - 50);
  c.fillStyle = '#35b673'; c.font = font(34, 700); c.textAlign = 'right'; c.fillText(SITE, W - X, H - 50); c.textAlign = 'left';
  return canvas;
}

// FS, readBlob(FS, path), dir: the saves (saves.js). access(): { state, badge, locked } (loader.js featureAccess).
// signIn(), joining(): early.js's links. onCareer(career): a career opened (the year ledger's facts, yearbook.js). Returns open(name) and known(file)/check(files, onLearn) for the Saved games
// button (dimmed when the save has no finished season).
export function mountReview({ FS, readBlob, dir, log, toast = () => {}, access, signIn = () => {}, joining = () => {}, onCareer = () => {} }) {
  const dialog = $('review'), body = $('review-body'), title = $('review-title');
  let career = null, file = null, version = '', manager = null, view = 'seasons', review = null, busy = false;

  const close = () => dialog.close();
  $('review-close').onclick = close;
  dialog.addEventListener('close', () => { request++; career = null; review = null; });   // a read still under way is dropped

  function draw() {
    const a = access();
    title.innerHTML = `${esc(t('Season review'))}${a.badge ?? ''}`;
    if (a.state === 'locked') {
      body.innerHTML = `${a.locked}<p class="small">${esc(t('A review of each finished season of your career, with a picture to share.'))}</p>`;
      return;
    }
    if (!career) return;
    if (view === 'seasons') drawSeasons();
    else if (view === 'review') drawReview();
    else drawPictureView();
  }

  function drawSeasons() {
    const managers = career.managers().filter((m) => career.seasons(m.id).length);
    if (!managers.length) { body.innerHTML = `<p class="small">${esc(t('No finished season yet: the first review comes at the end of the season'))}</p>`; return; }
    // At first, the manager with the most finished seasons (a network game's other places may have none yet).
    const finished = (m) => career.seasons(m.id).filter((x) => !x.running).length;
    if (!managers.some((m) => m.id === manager)) manager = managers.reduce((a, m) => (finished(m) > finished(a) ? m : a)).id;
    const pick = managers.length > 1 ? `<label class="rv-manager">${esc(t('Manager'))} <select id="review-manager">${managers.map((m) =>
      `<option value="${m.id}"${m.id === manager ? ' selected' : ''} data-raw>${esc(m.clubName ? `${m.name}, ${m.clubName}` : m.name)}</option>`).join('')}</select></label>` : '';
    const seasons = career.seasons(manager);
    body.innerHTML = `<p class="small">${raw(file)}</p>${pick}<ul class="rv-seasons">${seasons.map((s) => {
      if (s.running) return `<li><span class="rv-year">${seasonText(s.year)}</span><span class="rv-what">${raw(s.clubName)} · ${esc(t('Running season'))}</span><span></span></li>`;
      const won = career.trophies(s.club, s).filter((x) => x.won);
      return `<li><span class="rv-year">${seasonText(s.year)}</span><span class="rv-what${won.length ? ' gold' : ''}">${raw(s.clubName)} · ${esc(finishText(s))}${won.length ? ` · ${raw(won.map((x) => x.compName).join(', '))}` : ''}</span>
        <button type="button" data-review-year="${s.year}">${esc(t('Review'))}</button></li>`;
    }).join('')}</ul>`;
    const sel = $('review-manager');
    if (sel) sel.onchange = () => { manager = Number(sel.value); draw(); };
  }

  function fact(k, v, s = '') {
    return `<div class="rv-fact"><div class="k">${esc(k)}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</div>`;
  }

  function drawReview() {
    const r = review, rows = tableRows(r.table, r.club);
    const heads = [t('#'), t('Club'), t('P'), t('W'), t('D'), t('L'), t('GF'), t('GA'), t('Pts')];
    const table = r.table.length ? `<div class="rv-table"><table><thead><tr>${heads.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => (x
      ? `<tr${x.club === r.club ? ' class="me"' : ''}><td>${x.pos}</td><td data-raw>${esc(x.clubName)}</td><td>${x.p}</td><td>${x.w}</td><td>${x.d}</td><td>${x.l}</td><td>${x.gf}</td><td>${x.ga}</td><td>${x.pts}</td></tr>`
      : '<tr class="gap"><td colspan="9">…</td></tr>')).join('')}</tbody></table></div>` : '';
    const chips = r.trophies.map((x) => (x.won ? `<span class="rv-trophy">${raw(x.compName)}</span>`
      : `<span class="rv-trophy lost">${esc(t('Final lost: {comp}', { comp: x.compName }))}</span>`)).join('');
    const facts = [];
    if (r.topScorer) {
      facts.push(fact(t('Top scorer'), esc(tn(r.topScorer.goals, { one: '{name}, {n} goal', other: '{name}, {n} goals' }, { name: r.topScorer.name })),
        esc([tn(r.topScorer.apps, { one: '{n} league game', other: '{n} league games' }), r.topScorer.mom ? t('Man of the match: {n}', { n: r.topScorer.mom }) : ''].filter(Boolean).join(' · '))));
    }
    if (r.playerOfSeason) {
      facts.push(fact(t('Player of the season'), esc(`${r.playerOfSeason.name}, ${ratingText(r.playerOfSeason.rating)}`),
        r.runnerUp ? esc(t('Next: {name}, {rating}', { name: r.runnerUp.name, rating: ratingText(r.runnerUp.rating) })) : ''));
    }
    if (r.signing) facts.push(fact(t('Biggest signing'), esc(`${r.signing.name}, ${feeText(r.signing.fee)}`), r.signing.from ? esc(t('from {club}', { club: r.signing.from })) : ''));
    if (r.sale) facts.push(fact(t('Biggest sale'), esc(`${r.sale.name}, ${feeText(r.sale.fee)}`), r.sale.to ? esc(t('to {club}', { club: r.sale.to })) : ''));
    if (r.biggestWin) facts.push(fact(t('Biggest win'), esc(matchText(r.biggestWin)), esc(`${r.biggestWin.compName}, ${dayText(r.biggestWin.year, r.biggestWin.day)}`)));
    if (r.worstDefeat) facts.push(fact(t('Worst defeat'), esc(matchText(r.worstDefeat)), esc(`${r.worstDefeat.compName}, ${dayText(r.worstDefeat.year, r.worstDefeat.day)}`)));
    if (r.record.p) {
      facts.push(fact(t('All competitions'), esc(t('{games}: {record}', { games: tn(r.record.p, { one: '{n} game', other: '{n} games' }), record: recordText(r.record) })),
        esc(t('{gf} goals for, {ga} against', r.record))));
    }
    if (r.row) {
      const other = r.table.find((x) => x.pos === (r.pos === 1 ? 2 : 1));
      const gap = other ? Math.abs(r.row.pts - other.pts) : 0;
      facts.push(fact(t('League'), esc(`${ordinal(r.pos)}, ${tn(r.row.pts, { one: '{n} point', other: '{n} points' })}`),
        other ? esc(r.pos === 1 ? tn(gap, { one: '{n} point clear of {club}', other: '{n} points clear of {club}' }, { club: other.clubName })
          : tn(gap, { one: '{n} point behind {club}', other: '{n} points behind {club}' }, { club: other.clubName })) : ''));
    }
    body.innerHTML = `<div class="rv-head"><div><div class="small">${esc(r.manager)}</div><div class="rv-big" data-raw>${esc(`${r.clubName} ${seasonText(r.year)}`)}</div></div>
      <button type="button" class="link" data-review-back="seasons">${esc(t('← Seasons'))}</button></div>
      ${chips ? `<div class="rv-trophies">${chips}</div>` : ''}${table}<div class="rv-facts">${facts.join('')}</div>
      <div class="row"><button type="button" class="primary" data-review-picture>${esc(t('Make a picture to share'))}</button></div>`;
  }

  let picture = null;
  function drawPictureView() {
    const r = review;
    picture = drawPicture(document.createElement('canvas'), r);
    body.innerHTML = `<div class="rv-head"><div class="rv-big" data-raw>${esc(`${r.clubName} ${seasonText(r.year)}`)}</div>
      <button type="button" class="link" data-review-back="review">${esc(t('← Review'))}</button></div>
      <div class="rv-picture"></div>
      <div class="row"><button type="button" class="primary" data-review-share>${esc(t('Share'))}</button><button type="button" data-review-save>${esc(t('Save picture'))}</button><button type="button" data-review-copy>${esc(t('Copy text'))}</button></div>
      <p class="small rv-text" id="review-text" data-raw>${esc(shareText(r))}</p>
      <p class="small">${esc(t('Signed in, Share makes a link to this picture that anyone with the link can open.'))}</p>`;
    picture.setAttribute('role', 'img');
    picture.setAttribute('aria-label', shareText(r));
    body.querySelector('.rv-picture').append(picture);
    links.get(linkKey())?.then((url) => showText(r, url), () => {});   // a link made before: its text
  }

  async function savePicture() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await pictureBlob()); a.download = pictureName();
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }
  // Share, as a song from Spotify: the season's text with a link (shares.mjs) whose preview in the app is the picture.
  // On a phone the share sheet takes them; on a computer they go to the clipboard, to paste into a post. The link is
  // made once for a season of a save's version and a language; one that comes after the player left that review is not
  // used (the next press of Share there takes it). Without one (signed out, or the server did not take it), a phone shares the
  // picture file with the text, and a computer saves the picture and copies the text.
  const links = new Map();
  const linkKey = () => `${file}|${version}|${manager}|${review.year}|${language()}`;
  function shareLink() {
    const key = linkKey();
    if (!links.has(key)) {
      const r = review;
      const made = (async () => {
        const jpeg = await new Promise((res, rej) => picture.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), 'image/jpeg', 0.9));
        const q = new URLSearchParams({ title: shareTitle(r), text: shareText(r), lang: language() });
        const answer = await fetch(`/api/shares?${q}`, { method: 'POST', body: jpeg, headers: { 'Content-Type': 'image/jpeg', 'x-cm': '1' } });
        const got = await answer.json().catch(() => ({}));
        if (!answer.ok || !got.url) throw new Error(got.error ?? `HTTP ${answer.status}`);
        log(`page: season review link ${got.url} (${r.year})`);
        return got.url;
      })();
      made.catch((err) => { links.delete(key); log(`page: share link: ${err.message}`); });
      links.set(key, made);
    }
    return links.get(key);
  }
  // Whether r is still the review in the picture view (the dialog open, the same season).
  const current = (r) => dialog.open && review === r && view === 'picture';
  const showText = (r, url) => { const p = $('review-text'); if (p && current(r)) p.textContent = shareText(r, url); };
  const phone = () => typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;

  async function sharePicture() {
    const r = review, link = shareLink();
    if (phone()) {
      let url = null;
      try { url = await link; } catch { /* no link: the picture itself */ }
      if (!current(r)) { log(`page: share of ${r.year} left before its link came`); return; }
      if (url) {
        showText(r, url);
        try { await navigator.share({ title: shareTitle(r), text: shareText(r, url) }); log(`page: season review link shared (${r.year})`); }
        catch (err) {
          // The upload took the press's moment: the browser wants a press of its own for the share sheet.
          if (err?.name === 'NotAllowedError') toast(t('Your link is ready: press Share again.'));
          else if (err?.name !== 'AbortError') log(`page: share: ${err.message}`);
        }
        return;
      }
      const data = { files: [new File([await pictureBlob()], pictureName(), { type: 'image/png' })], text: shareText(r), title: t('My season in Championship Manager 01/02') };
      if (navigator.canShare?.(data)) {
        try { await navigator.share(data); log(`page: season review shared (${r.year})`); }
        catch (err) { if (err?.name !== 'AbortError') log(`page: share: ${err.message}`); }
        return;
      }
    }
    // A computer: the text with its link to the clipboard at the press (Safari wants that), the link as it comes. A link
    // that comes after the player left this review fails the write: the clipboard keeps what it had.
    const text = link.then((url) => shareText(r, url), () => null)
      .then((v) => { if (!current(r)) throw new Error('left before its link came'); return v; });
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((v) => new Blob([v ?? shareText(r)], { type: 'text/plain' })) })]);
      const url = await link.catch(() => null);
      if (!current(r)) { log(`page: share of ${r.year} left before its link came`); return; }
      if (url) {
        showText(r, url);
        toast(t('Text and link copied: paste them into your post on Discord, Reddit or X, and the picture shows with the link.'), { ms: 7000 });
        log(`page: season review link copied (${r.year})`);
        return;
      }
    } catch (err) { log(`page: share: the clipboard took nothing: ${err?.message}`); }
    if (!current(r)) return;
    await savePicture();
    try { await navigator.clipboard.writeText(shareText(r)); } catch { /* the text is on the page */ }
    toast(t('Picture saved and text copied: add both to your post.'), { ms: 6000 });
  }

  const pictureName = () => `${review.clubName} ${seasonText(review.year).replace('/', '-')}.png`;
  const pictureBlob = () => new Promise((res, rej) => picture.toBlob((b) => (b ? res(b) : rej(new Error('no picture'))), 'image/png'));

  body.addEventListener('click', async (e) => {
    const early = e.target.closest('[data-early-signin]');
    if (early) { close(); signIn(); return; }
    if (e.target.closest('.early-join')) { joining(); return; }
    const y = e.target.closest('[data-review-year]');
    if (y && !busy) {
      busy = true;
      try { review = { ...career.review(manager, Number(y.dataset.reviewYear)), manager: career.managers().find((m) => m.id === manager)?.name ?? '' }; view = 'review'; draw(); body.scrollTop = 0; }
      catch (err) { log(`page: season review of ${file}: ${err.message}`); toast(t('This season cannot be reviewed: {why}', { why: t(err.key ?? err.message, err.vars) })); }
      busy = false;
      return;
    }
    const back = e.target.closest('[data-review-back]');
    if (back) { view = back.dataset.reviewBack; draw(); return; }
    if (e.target.closest('[data-review-picture]')) { view = 'picture'; draw(); log(`page: season review picture of ${file} ${review.year}`); return; }
    if (e.target.closest('[data-review-save]')) { await savePicture(); return; }
    if (e.target.closest('[data-review-share]')) { await sharePicture(); return; }
    if (e.target.closest('[data-review-copy]')) {
      try { await navigator.clipboard.writeText($('review-text').textContent); toast(t('Copied')); }
      catch { const r = document.createRange(); r.selectNodeContents($('review-text')); getSelection().removeAllRanges(); getSelection().addRange(r); }
    }
  });

  // Each open is a request of its own: a slow read of an earlier save (or one whose dialog was closed) is dropped
  // when it ends, never drawn over the save open now.
  let request = 0;
  async function open(name) {
    const mine = ++request;
    file = name; career = null; review = null; view = 'seasons'; manager = null;
    // The save's version (its size and time): a save replaced under the same name gets links of its own.
    try { const st = FS.stat(`${dir}/${name}`); version = `${st.size}|${+new Date(st.mtime)}`; } catch { version = ''; }
    openModal(dialog);
    draw();
    if (access().state === 'locked') return;
    body.innerHTML = `<p class="small">${esc(t('Reading the saved game…'))}</p>`;
    const t0 = Date.now();
    try {
      const read = await openCareer(await readBlob(FS, `${dir}/${name}`));
      if (mine !== request) { log(`page: season review of ${name} read after it was left (${Date.now() - t0} ms)`); return; }
      career = read;
      log(`page: season review of ${name} opened in ${Date.now() - t0} ms`);
      draw();
      try { onCareer(read); } catch { /* the review first */ }
    } catch (err) {
      log(`page: season review of ${name}: ${err.message}`);
      if (mine !== request) return;
      body.innerHTML = `<p class="small bad">${esc(t('This saved game cannot be reviewed: {why}', { why: t(err.key ?? err.message, err.vars) }))}</p>`;
    }
  }
  onLanguage(() => { if (dialog.open) draw(); });

  // Which saves have a finished season, by name, size and time (a save written again is read again). Kept in this
  // browser, so Saved games dims a button at once the next time.
  const KEY = 'cm0102-review-known';
  let known = {};
  try { known = JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {}; } catch { known = {}; }
  const sig = (f) => `${f.name}|${f.size}|${Math.floor(Number(f.mtime))}`;
  let checking = false;
  return {
    open,
    redraw() { if (dialog.open) draw(); },
    // true, false, or undefined while not known.
    known: (f) => known[sig(f)],
    // Reads, one at a time, the saves not known yet; onLearn(file) after each one learnt.
    async check(files, onLearn) {
      if (checking) return;
      checking = true;
      try {
        for (const f of files) {
          if (sig(f) in known) continue;
          known[sig(f)] = await hasSeasonReview(await readBlob(FS, f.path));
          const keep = Object.entries(known).slice(-100);
          known = Object.fromEntries(keep);
          try { localStorage.setItem(KEY, JSON.stringify(known)); } catch { /* not kept */ }
          onLearn(f);
        }
      } catch (err) { log(`page: season review check: ${err.message}`); }
      checking = false;
    },
  };
}
