// The monthly draw on the page (draw.mjs; docs/specs/2026-11-29-monthly-draw-spec.md): the card that tells of it (once a
// month in this browser, until the player joins), the Join dialog, the winner's card, and the draw's line in Account.
import { openModal } from './modal.js';
import { language, onLanguage, t, tn } from './i18n.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const SEEN_KEY = 'cm0102-draw-seen', PRIZE_KEY = 'cm0102-prize-seen', WINNER_KEY = 'cm0102-draw-winner-seen';
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };
const post = (path, body) => fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify(body ?? {}) });
const dayText = (iso) => new Date(iso).toLocaleDateString(language(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// A record's month (the entries it drew) names the draw held the month after (draw.mjs).
const heldIn = (m) => { const [y, mo] = m.split('-').map(Number); return new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7); };
const monthText = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString(language(), { month: 'long', year: 'numeric', timeZone: 'UTC' });

// account: account.js's (me, open(), onAccountChange); toast; log.
export function mountDraw({ account, toast, log = () => {} }) {
  const card = document.getElementById('draw-card'), dialog = document.getElementById('draw'), inAccount = document.getElementById('account-draw');
  let st = null;
  async function load() {
    try { st = await (await fetch('/api/draw', { cache: 'no-store', credentials: 'same-origin' })).json(); } catch { st = null; }
    draw();
  }
  const signedIn = () => Boolean(account.me?.user);
  // A player who pays for Club Legend has the prize already (/api/me user.paidLevel; the owner, 10 December 2026): no
  // invitation to join, the card's or Account's; one already in the draw still sees Leave the draw. Below Club Legend
  // the prize is an upgrade, so the invitation stays.
  const paysLegend = () => account.me?.user?.paidLevel === 'legend';

  function drawCard() {
    if (!st || !card) return;
    // The winner: once for each prize.
    if (st.prize && get(PRIZE_KEY) !== st.prize.month) {
      card.innerHTML = `<p><b>${esc(t('You won the draw!'))}</b> ${esc(t('Your account has Club Legend until {date}: early access to new seasons and features, Cloud Saves and the full Scout.', { date: dayText(st.prize.until) }))}</p>
        <div class="row"><button class="primary" id="draw-ok">${esc(t('OK'))}</button></div>`;
      card.hidden = false;
      card.querySelector('#draw-ok').onclick = () => { set(PRIZE_KEY, st.prize.month); card.hidden = true; };
      return;
    }
    // The news of a draw held this month, to everyone once in this browser (not the winner: the card above): who won, the
    // next draw, Join the draw (or that the player is in it), and Become a Club Legend for one who is not one.
    const last = st.last;
    // Not to a player who pays for Club Legend: it says others win it free (the owner, 10 December 2026).
    if (st.on && last && !last.you && !paysLegend() && heldIn(last.month) === st.month && get(WINNER_KEY) !== last.month) {
      const offer = account.me?.offer, legend = account.me?.user?.level === 'legend';
      const join = st.joined ? `<span class="small">${esc(t('You are in the next draw.'))}</span>`
        : `<button class="primary" id="draw-go">${esc(signedIn() ? t('Join the draw') : t('Sign in to join'))}</button>`;
      card.innerHTML = `<p><b>${esc(t('The {month} draw: {name} won', { month: monthText(st.month), name: last.shown }))}</b>
        ${esc(t('{name} won a month of Club Legend. The next draw is on {date}: one player wins a month of Club Legend, free to join.', { name: last.shown, date: dayText(`${st.drawOn}T00:00:00Z`) }))}</p>
        <div class="row">${join}${!legend && offer?.url ? `<a class="early-join" id="draw-legend" href="${esc(offer.url)}" target="_blank" rel="noopener">${esc(t('Become a Club Legend'))}</a>` : ''}
          <button id="draw-later">${esc(t('OK'))}</button></div>`;
      card.hidden = false;
      const seen = () => { set(WINNER_KEY, last.month); set(SEEN_KEY, st.month); card.hidden = true; };
      card.querySelector('#draw-go')?.addEventListener('click', () => { seen(); if (signedIn()) openJoin(); else account.open(); });
      card.querySelector('#draw-legend')?.addEventListener('click', () => { seen(); account.waitForLegend?.(); log('page: the draw: Become a Club Legend from the winner\'s news'); });
      card.querySelector('#draw-later').onclick = seen;
      return;
    }
    // The draw, once a month in this browser, until the player joins.
    if (!st.on || st.joined || paysLegend() || get(SEEN_KEY) === st.month) { card.hidden = true; return; }
    card.innerHTML = `<p><b>${esc(t('Win a month of Club Legend'))}</b> ${esc(t('One player each month, drawn on the 1st: early access to new seasons and features, Cloud Saves and the full Scout. Free to join.'))}
      ${st.last ? esc(t('Last winner ({month}): {name}', { month: monthText(heldIn(st.last.month)), name: st.last.shown })) : ''}</p>
      <div class="row"><button class="primary" id="draw-go">${esc(signedIn() ? t('Join the draw') : t('Sign in to join'))}</button>
        <button id="draw-later">${esc(t('Not now'))}</button><a href="/draw-rules" target="_blank" rel="noopener">${esc(t('The rules'))}</a> <span class="legal-en">${esc(t('(English)'))}</span></div>`;
    card.hidden = false;
    card.querySelector('#draw-go').onclick = () => { if (signedIn()) openJoin(); else account.open(); };
    card.querySelector('#draw-later').onclick = () => { set(SEEN_KEY, st.month); card.hidden = true; };
  }

  function drawAccount() {
    if (!inAccount) return;
    if (!st || !st.on || !signedIn()) { inAccount.innerHTML = ''; return; }
    inAccount.innerHTML = st.joined
      ? `<p class="small">${esc(tn(st.entries, { one: 'You\'re in the monthly draw: drawn on {date}, {n} player in it.', other: 'You\'re in the monthly draw: drawn on {date}, {n} players in it.' }, { date: dayText(`${st.drawOn}T00:00:00Z`) }))}
        <a href="#" id="draw-leave">${esc(t('Leave the draw'))}</a></p>`
      : paysLegend() ? ''
      : `<p class="small">${esc(t('Win a month of Club Legend in the monthly draw.'))} <a href="#" id="draw-join">${esc(t('Join the draw'))}</a></p>`;
    inAccount.querySelector('#draw-join')?.addEventListener('click', (e) => { e.preventDefault(); openJoin(); });
    inAccount.querySelector('#draw-leave')?.addEventListener('click', async (e) => {
      e.preventDefault();
      if (!confirm(t('Leave the monthly draw?'))) return;
      const r = await post('/api/draw/leave').catch(() => null);
      if (r?.ok) { toast(t('You left the draw.')); log('page: the draw: left'); }
      await load();
    });
  }
  const draw = () => { drawCard(); drawAccount(); };

  function openJoin() {
    dialog.querySelector('#draw-note').textContent = '';
    openModal(dialog);
  }
  if (dialog) {
    dialog.querySelector('#draw-cancel').onclick = () => dialog.close();
    dialog.querySelector('#draw-submit').onclick = async () => {
      const note = dialog.querySelector('#draw-note');
      const notItaly = dialog.querySelector('#draw-not-italy').checked;
      const adult = dialog.querySelector('#draw-adult').checked, showName = dialog.querySelector('#draw-name').checked;
      if (!notItaly || !adult || !showName) { note.textContent = t('Tick the three boxes to join.'); return; }
      const r = await post('/api/draw/join', { notItaly, adult, showName, news: dialog.querySelector('#draw-news').checked, lang: language() }).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      if (!r?.ok) { note.textContent = t('Not joined: {why}', { why: j.error ?? t('the server did not answer') }); return; }
      dialog.close();
      set(SEEN_KEY, st?.month ?? '');
      toast(t('You\'re in the draw. Good luck!'));
      log('page: the draw: joined');
      await load();
    };
  }
  // The Scout searched (editor.js): counted for a winner in the prize month only, at most once a minute.
  let scoutAt = 0;
  addEventListener('cm-scout', () => {
    if (!account.me?.user?.prize || Date.now() - scoutAt < 60000) return;
    scoutAt = Date.now();
    post('/api/draw/use', { kind: 'scout' }).catch(() => {});
  });
  // A news email's stop link (draw.mjs resultsMail): /?news-off=<token>. Asked first (a link a mail app opens by itself
  // changes nothing); the player stays in the draw.
  const stopToken = new URLSearchParams(location.search).get('news-off');
  if (stopToken) {
    const u = new URL(location.href);
    u.searchParams.delete('news-off');
    history.replaceState(history.state, '', u);
    setTimeout(async () => {
      if (!confirm(t('Stop the news emails of CM 01/02 Web? You stay in the monthly draw.'))) return;
      const r = await post('/api/draw/news-off', { t: stopToken }).catch(() => null);
      if (r?.ok) { toast(t('Done: no more news emails. You are still in the draw.')); log('page: the draw: news stopped'); await load(); }
      else if (!r || r.status >= 500) toast(t('Not done: the server could not do it now. Open the link again in a minute.'));
      else toast(t('That link did not work. Leave the draw in Account to stop all its emails.'));
    }, 0);
  }
  onLanguage(draw);
  account.onAccountChange(() => load());
  account.ready.then(() => load());
  return {
    refresh: load,
  };
}
