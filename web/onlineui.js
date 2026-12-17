// Online play's page (docs/specs/2026-12-14-browser-online-play-spec.md, slice 3): the Online panel, the bar's Online
// button (the owner, 16 December 2026: players could not find others to play with). Two tabs:
// - Open games (features.js online-open-games, Club Legends first): the games hosts have listed, each a button that
//   joins it the way a code does (?join=<code>). A host lists its game on the other tab ("List my game in Open games",
//   on by default but for a career with other human managers; a limit of players, 2 by default; an optional nickname,
//   never an email). The lobby shows a listing while the host's heartbeat comes and
//   the game has a place free (online.mjs).
// - My games (features.js online-my-games, Club Legends first; docs/specs/2026-12-16-online-my-games.md): the careers
//   this browser hosted (code, link, Copy, Share, Host again) and the games it joined (Join again, whether the host is
//   online now), each with Remove. A career keeps its code, so friends open the same link next time.
// - Host and join: what was Settings, Online (below). Settings has no Online tab any more: the bar's Online button is the one place.
//
// Host a game (features.js online-play, Club Legends first): the host starts a network game in the game itself (Network
// Play, Start Network Game); this tab shows its invite link and code while the game is open online. Hosting is for
// members (Squad Player and higher) for good, and for a Club Legend while it is early: everyone else sees the locked
// line, and after the early days "Hosting is for members · joining is free" (review C131). The game's own Start Network
// Game is refused for them too (host/net_web.c), and the page says why.
// Friends on the PC game (features.js online-plain-pc, the same rules): the host lets friends who play the standard PC
// game join through CM01/02.app Link. Untested with real 3.9.68 until a real player has played it.
// With no download (features.js online-pc-address, Club Legends first; onlinepc.mjs): where the relay names its PC
// address (GET /v1/pc), a host that lets PC friends in offers this too, and its tab says what the friend does: open the
// link on that PC, click Join from the PC game (the invite card arms the PC's IPv4 address, with the game password),
// then type the address in Join Network Game. The invite card offers it first, Link after it. Untested with real 3.9.68.
// Join a friend's game: free for everyone, signed in or not. The page loads again with ?join=<code>, and the game walks
// its own screens to the game (win/invite.c).
// On ?join=<code>, a card says how a friend on the standard PC game joins instead (CM01/02.app Link, Windows), with what
// Windows shows for an app that is not signed yet (SmartScreen: More info, then Run anyway).
// A friend whose host switched apps (a phone) sees "The host has paused the game" until the host is back.
// Hosting from a phone (features.js online-phone-host, Club Legends first, marked Experimental; phonehost.js): a phone
// hosts only where that key is on for the player too; everyone else on a phone sees its locked line in place of Host a
// game. While a phone hosts, the tab says to keep the page open, and, with no screen wake lock, to set Auto-Lock to Never.
import { language, onLanguage, t } from './i18n.js';
import { badgeHtml, earlyDate, earlyState, lockedHtml } from './early.js';
import { KEY as PHONE_KEY, createPhoneHost } from './phonehost.js';
import { KEY as RELOAD_KEY, RESUME_MS, createReloadPause, restoreNetworkGame } from './reloadpause.js';
import { openModal } from './modal.js';
import { browserStorage } from './online.js';

export const KEY = 'online-play';
export const GAMES_KEY = 'online-open-games';
export const MINE_KEY = 'online-my-games';
const NICK_STORE = 'cm0102-online-nick', MAX_STORE = 'cm0102-online-max';
export const GAMES_REFRESH_MS = 20000;               // the finder asks the lobby again while it is in view
export const PLAIN_KEY = 'online-plain-pc';
export const PC_KEY = 'online-pc-address';
// The browser tip (features.js browser-tip, everyone from the first day: the owner's call of 16 December 2026): on a phone that is in a browser, not in the installed app.
const TIP_STORE = 'cm0102-browser-tip';
// CM01/02.app Link's installer, from the site's own address (linkdownload.mjs, the newest link-v release). The page asks
// it once (HEAD) and shows the download only when there is one.
export const LINK_DOWNLOAD = '/download/link-windows';
// The site cannot reach GitHub (502, or no answer): the download is GitHub's own newest release, never no link (C158).
export const LINK_GITHUB = 'https://github.com/mikepenzin/cm0102-web/releases/latest';
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;
const LEVELS = ['free', 'supporter', 'squad', 'legend'];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const PLAIN_STORE = 'cm0102-online-plain-pc';
const RJ_HOST_AWAY = 6, RJ_FULL = 5;                 // online.js RJ.HOST_AWAY, RJ.FULL (win/relay.h)

// What Share sends: the link with a short note for a friend who has the game on their Home Screen (a link opens in the
// browser and never in that app, and its saves are not there). The link is in the text, not beside it: a share sheet
// that shows both would show the link twice.
export const inviteMessage = (code, url) => t('Join my CM01/02 game: {url}. Have CM01/02 on your Home Screen? Open it there, tap Network Play and enter the code {code}.', { url, code });

// The copy icon beside a value (the link, the code): two overlapping squares, a check mark for 2 s once it is copied
// (copyText below sets data-copied). The label is its aria-label and title; the text of the value stays beside it.
export const copyIconButton = (id, label) => `<button type="button" class="copy-icon" id="${id}" aria-label="${esc(label)}" title="${esc(label)}">
  <svg class="ci-copy" viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6a1.5 1.5 0 0 0-1.5-1.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/></svg>
  <svg class="ci-done" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`;

// Whether the browser tip shows: a phone (phone: phonehost.js phoneKind's) that is not in the installed app, and the tip
// not closed. dismissed: what the player closed, '1' for the plain tip or the invite's code; a new invite shows it again.
export function browserTipWanted({ phone, standalone, dismissed = '', joinCode = '' }) {
  return Boolean(phone) && !standalone && dismissed !== (joinCode || '1');
}
const inApp = () => (globalThis.matchMedia?.('(display-mode: standalone)').matches || globalThis.matchMedia?.('(display-mode: fullscreen)').matches
  || globalThis.navigator?.standalone === true) === true;

// Whether this player may host, and why not: 'ok', 'locked' (early, not a Club Legend), or 'members' (after the early
// days, below Squad Player). The server's host pass makes the same check (onlinepass.mjs). phone: phonehost.js
// phoneKind's, for the page's own hosting: a phone also needs online-phone-host ('phone-locked' while it is early and
// the player is not a Club Legend). The server cannot tell a phone, so its pass does not check this one.
export function hostAccess(me, key = KEY, phone = null) {
  const state = earlyState(me, key);
  if (phone && key === KEY && state !== 'locked' && earlyState(me, PHONE_KEY) === 'locked') {
    const rest = hostAccess(me, key);
    return rest === 'ok' ? 'phone-locked' : rest;
  }
  if (state === 'locked') return 'locked';
  if (state === 'early') return 'ok';                     // a Club Legend (or an admin) while it is early
  return LEVELS.indexOf(me?.user?.level ?? 'free') >= LEVELS.indexOf('squad') ? 'ok' : 'members';
}

// online: online.js's (Module.cmOnline). account: account.js's. base(): the site's address for the invite link.
// restartTo(url): the page stores the saves, then loads url (loader.js).
// phone: phonehost.js phoneKind's (null on a PC). wakeLock: navigator.wakeLock (tests give their own).
export function mountOnlineUi({ online, account, joinCode = '', backTo = null, base = () => location.origin, restartTo = (url) => { location.href = url; },
  isRunning = () => false, confirmFn = (text) => globalThis.confirm(text),
  toast = () => {}, storage = browserStorage(), phone = null, wakeLock = globalThis.navigator?.wakeLock, log = () => {}, onSaved = () => {},
  fetchFn = (...a) => globalThis.fetch(...a), onPageKey = null }) {
  const $ = (id) => document.getElementById(id);
  const panel = $('settings-online-body');           // the Host and join tab of the Online panel
  const dialog = $('online'), gamesBody = $('online-games-body');
  const me = () => account.me;
  const access = () => hostAccess(me(), KEY, phone);
  const phoneHost = phone ? createPhoneHost({ online, kind: phone, wakeLock, toast, t, log, onChange: () => draw() }) : null;
  // A host's reload is a pause (reloadpause.js; features.js online-reload-pause, Club Legends first).
  const reloadState = () => earlyState(me(), RELOAD_KEY);
  const reloadPause = createReloadPause({ online, allowed: () => access() === 'ok' && reloadState() !== 'locked', storage, log });
  let plainPc = false;
  try { plainPc = storage?.getItem(PLAIN_STORE) === '1'; } catch { /* no storage */ }

  const plainAllowed = () => hostAccess(me(), PLAIN_KEY) === 'ok';
  // Whether the site has a Link installer to give (no release yet: the download is not shown).
  // linkHref: the site's route, GitHub's newest release when the site cannot tell (C158), or null when there is no release.
  let linkHref = null;
  fetchFn(LINK_DOWNLOAD, { method: 'HEAD' }).then((r) => (r.ok ? LINK_DOWNLOAD : r.status === 404 ? null : LINK_GITHUB), () => LINK_GITHUB).then((href) => {
    linkHref = href;
    if (!href) return;
    draw();
    const card = $('online-invite');
    if (card && !card.hidden) inviteCard({ again: true });
  });
  // The relay's PC address ({ address, arm }), or null where it names none: then nothing of it shows.
  let pcInfo = null;
  const pcState = () => earlyState(me(), PC_KEY);
  Promise.resolve(online.pcInfo?.()).then((i) => {
    pcInfo = i ?? null;
    if (!pcInfo) return;
    apply();
    draw();
    const card = $('online-invite');
    if (card && !card.hidden) inviteCard({ again: true });
  }, () => {});
  const apply = () => online.configure({ plainPc: plainPc && plainAllowed(), pcAddress: Boolean(pcInfo) && plainPc && plainAllowed() && pcState() !== 'locked' });
  // A friend's join that found the host away (the owner's test of 15 December 2026: host and friend on one phone, in
  // two apps: switching apps pauses the host's page). The game's box says it in English; the toast in the player's language.
  online.configure({ onJoinRefused: (state, { open = false } = {}) => { if (state === RJ_FULL && open) toast(t('This game\'s places in Open games are taken: its host chose how many. A friend with the host\'s link can still join.'), { kind: 'bad', ms: 9000 });
    if (state === RJ_HOST_AWAY) toast(t('The host\'s game is paused: the host left the page or switched apps. Try again when they are back. Hosting and joining on one phone does not work: the host\'s page pauses when you switch apps.'), { kind: 'bad', ms: 12000 }); } });
  online.configure({ host: () => access() === 'ok', onHostRefused: () => toast(refusedText()), onSaved: (ok) => { phoneHost?.saved(ok); if (ok) onSaved(); },
    onOnlineSaved: (ok, files) => { reloadPause.saved(ok, files); if (ok) onSaved(); } });
  apply();

  function refusedText() {
    const a = access();
    return a === 'members' ? t('Hosting is for members · joining is free')
      : a === 'phone-locked' ? t('Hosting from a phone is an experiment: Club Legends try it first.')
        : t('Club Legends host online games now; members later.');
  }
  const relayDownText = () => t('Your friends cannot reach your game now: this page cannot connect to the relay. It keeps trying; check your internet connection and keep this page open.');
  const offlineText = () => t('Your game is a network game, but Online play is off, so it is not online: turn Online play on in Bosman Edition Options, Network tab.');
  // Why a hosted game is not open online (online.js host states 3 to 5, and the host pass's refusals).
  function outcomeText(info) {
    if (info.state === 5) return t('Online games are not available right now. Your game tries again by itself every minute.');
    if (info.state === 4) return t('Online games are not available now, try again later.');
    if (info.refusal === 'sign_in') return t('Sign in to host a game online.');
    if (info.refusal === 'need_legend') return t('Club Legends host online games now; members later.');
    if (info.refusal === 'need_member') return t('Hosting is for members · joining is free');
    if (info.refusal === 'no_pass') return refusedText();
    return t('The online list did not take your game ({why}).', { why: info.refusal || '?' });
  }
  const lockedLine = (key) => (hostAccess(me(), key) === 'locked'
    ? lockedHtml(me()?.early?.features?.[key], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null })
    : `<p class="small early-locked">${esc(t('Hosting is for members · joining is free'))}</p>`);

  function inviteUrl(code) { return `${base().replace(/\/+$/, '')}/?join=${code}`; }

  // A phone where online-phone-host is not on for this player: its locked line, under the heading.
  const phoneLocked = () => `<h3>${esc(t('Host a game'))}</h3>
    <p class="small">${esc(t('Hosting from a phone is an experiment: Club Legends try it first.'))}</p>
    ${lockedHtml(me()?.early?.features?.[PHONE_KEY], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null })}`;

  // While the game is open online: what a reload or a close of this page does. With online-reload-pause the game waits
  // RESUME_MS and saves itself as "<career> (online)"; without it, closing the page ends the game (C145), and a player
  // below Club Legend sees the locked line of the feature.
  function reloadHtml(info) {
    const keep = `<p class="small"><b>${esc(t('Keep this page open while your friends play: closing it ends the game for them.'))}</b></p>`;
    const rs = reloadState();
    if (rs === 'locked') {
      return `${keep}<p class="small">${esc(t('A reload of this page pauses the game for your friends, and the game saves itself while you host.'))}</p>
        ${lockedHtml(me()?.early?.features?.[RELOAD_KEY], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null })}`;
    }
    const files = reloadPause.state.files;
    return `<p class="small" id="online-reload-line"><b>${esc(t('If this page reloads or closes, the game waits {minutes} minutes for you, and your friends join again when you are back.', { minutes: RESUME_MS / 60000 }))}</b>${rs === 'early' ? ` ${badgeHtml()}` : ''}</p>
      <p class="small">${esc(files ? t('The game saves itself every 5 minutes as {name}, beside your own save, which it never changes.', { name: `${files.online}.sav` })
        : t('The game saves itself every 5 minutes, beside your own save, which it never changes.'))}</p>`;
  }

  function hostHtml() {
    const a = access();
    if (a === 'phone-locked') return phoneLocked();
    if (a !== 'ok') return lockedLine(KEY);
    const early = earlyState(me(), KEY) === 'early' || (phone && earlyState(me(), PHONE_KEY) === 'early') ? ` ${badgeHtml()}` : '';
    const experimental = phone ? ` <span class="early-badge online-experimental">${esc(t('Experimental'))}</span>` : '';
    const phoneLines = (phoneHost?.lines() ?? []).map((l, i) => `<p class="small${i === 0 ? ' online-phone-note' : ''}">${i === 0 ? `<b>${esc(l)}</b>` : esc(l)}</p>`).join('');
    const info = online.hostInfo();
    let status;
    if (info.offline) status = `<p class="small bad">${esc(offlineText())}</p>`;
    else if (info.state === 2 && info.code) {
      status = `<p class="small"><b>${esc(t('Your game is online. Invite a friend'))}</b></p>
        <p class="row small"><span id="online-host-code">${esc(t('Code: {code}', { code: info.code }))}</span> ${copyIconButton('online-host-copy-code', t('Copy code'))}</p>
        <p class="row"><span id="online-host-link" class="link-text" data-raw>${esc(inviteUrl(info.code))}</span>
        ${copyIconButton('online-host-copy', t('Copy link'))}
        <button type="button" class="primary" id="online-host-share">${esc(t('Share'))}</button></p>
        <p class="small">${esc(t('Friends open the link and join free.'))}</p>${listHtml()}
        ${reloadHtml(info)}${phoneLines}
        <p class="small">${esc(t('To remove a player from your game: Bosman Edition Options, Network tab, Kick.'))}</p>
        ${info.relayDown ? `<p class="small bad" id="online-relay-down">${esc(relayDownText())}</p>` : ''}`;
    } else if (info.state === 1) status = `<p class="small">${esc(t('Opening your game online…'))}</p>`;
    else if (info.state === 3 || info.state === 4 || info.state === 5) status = `<p class="small bad">${esc(outcomeText(info))}</p>`;
    else {
      status = `<p class="small">${esc(t('To host: on the start screen, click Network Play, then Start Network Game for a new career or Restore Network Game for a saved one. Your invite link shows here.'))}</p>
        <p class="small">${esc(t('A career you opened with Restore Saved Game is not hosted. To host it: Game Options, Save Game; then Game Options, Restart Game; then, on the start screen, Network Play, Restore Network Game.'))}</p>`;
    }
    const plain = plainAllowed()
      ? `<p class="row"><label class="check"><input type="checkbox" id="online-plain"${plainPc ? ' checked' : ''}> <span>${esc(t('Friends on the PC game may join'))}</span></label>
          ${earlyState(me(), PLAIN_KEY) === 'early' ? badgeHtml() : ''}</p>
         <div id="online-pc-extra">${pcExtraHtml()}</div>
         ${linkHref ? `<p class="small"><a id="online-link-download" href="${linkHref}"${linkHref === LINK_DOWNLOAD ? ' download' : ' target="_blank" rel="noopener"'}>${esc(t('Download CM01/02.app Link for Windows'))}</a></p>` : ''}`
      : '';
    const phoneIntro = phone ? `<p class="small">${esc(t('Hosting from a phone is an experiment. Your friends play while this page stays open on your phone.'))}</p>` : '';
    return `<h3>${esc(t('Host a game'))}${early}${experimental}</h3>${phoneIntro}${status}
      <p class="small">${esc(t('A game password is set in the game: Bosman Edition Options, Network tab.'))}</p>${info.state === 2 && info.code ? '' : listHtml()}${plain}`;
  }

  // The lines under "Friends on the PC game may join": drawn again alone when the box changes (the rest of the panel,
  // the nickname and the Open games options included, stays as it is).
  function pcExtraHtml() {
    return `<p class="small">${esc(pcInfo && pcState() !== 'locked' && plainPc ? t('For friends who play the standard PC game (3.9.68). Untested with real 3.9.68.')
      : t('For friends who play the standard PC game (3.9.68). They need CM01/02.app Link for Windows. Untested with real 3.9.68.'))}</p>
         ${pcHostHtml()}`;
  }

  // What a PC friend does with no download (online-pc-address): the address, then the code. Its locked line where it is
  // not open to this host yet; nothing where the relay names no address.
  function pcHostHtml() {
    if (!pcInfo) return '';
    const st = pcState();
    if (st === 'locked') return lockedHtml(me()?.early?.features?.[PC_KEY], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null });
    if (!plainPc) return '';
    const code = online.hostInfo().code;
    return `<p class="small" id="online-pc-line">${esc(code
      ? t('No download for them: on that PC, they open your link (or type your code {code} in Online, Join a friend\'s game) and click Join from the PC game, then type {address} in Join Network Game.', { code, address: pcInfo.address })
      : t('No download for them: on that PC, they open your link (or type your code in Online, Join a friend\'s game) and click Join from the PC game, then type {address} in Join Network Game.', { address: pcInfo.address }))}${st === 'early' ? ` ${badgeHtml()}` : ''}</p>`;
  }

  // Open games, the host's half (the owner, 16 December 2026): "List my game in Open games", on by default (a career
  // with other human managers is not: their places stay theirs), its limit of players (2, one against one, by default)
  // and an optional nickname (never an email). While the game is online, it sits at the top of the hosting lines with
  // a plain line that says whether the game is listed. Not drawn while Open games is locked for this player.
  let nick = '', max = 2;
  try { nick = storage?.getItem(NICK_STORE) ?? ''; max = Number(storage?.getItem(MAX_STORE)) || 2; } catch { /* no storage */ }
  if (!(max >= 2 && max <= 16)) max = 2;
  const gamesState = () => earlyState(me(), GAMES_KEY);
  online.configure({ listDefault: (g) => gamesState() !== 'locked' && (g?.humanClubs?.length ?? 0) <= 1 });
  online.setListing?.({ nick, max });
  function listHtml() {
    if (gamesState() === 'locked') return '';
    const l = online.listingInfo?.() ?? { on: false };
    const options = Array.from({ length: 15 }, (_, i) => i + 2).map((n) => `<option value="${n}"${n === max ? ' selected' : ''}>${esc(n === 2 ? t('2 (one against one)') : String(n))}</option>`).join('');
    return `<p class="row"><label class="check"><input type="checkbox" id="online-list"${l.on ? ' checked' : ''}> <span>${esc(t('List my game in Open games'))}</span></label>
        ${gamesState() === 'early' ? badgeHtml() : ''}</p>
      <p class="small${l.on ? '' : ' bad'}" id="online-list-state"><b>${esc(listText())}</b></p>
      <p class="row" id="online-list-retry-row"${l.state === 'stuck' ? '' : ' hidden'}><button type="button" id="online-list-retry">${esc(t('Try again'))}</button></p>
      <p class="row"><label for="online-max" class="small">${esc(t('Players from Open games, you included'))}</label> <select id="online-max">${options}</select></p>
      <p class="row"><label for="online-nick" class="small">${esc(t('Your nickname there (optional)'))}</label>
        <input id="online-nick" maxlength="24" autocomplete="nickname" spellcheck="false" value="${esc(nick)}" placeholder="${esc(t('Not your email'))}" data-raw></p>`;
  }
  function listText() {
    const l = online.listingInfo?.() ?? { state: 'off' };
    if (l.state === 'off') return l.byDefault && l.reserved ? t('Not listed: this career keeps places for its human managers. Tick it to list the game anyway.')
      : l.wasListed ? t('Not listed now, but this game\'s code was in Open games: anyone who saw it can still join. For a private game, set a game password, or host again for a new code.')
        : t('Not listed: only friends with your link or code can join.');
    if (l.state === 'waiting') return t('Listed in Open games once your game is online.');
    if (l.state === 'sending') return t('Listing your game…');
    // Unticked: not "not listed" until the lobby says so (the owner's report of 16 December 2026).
    if (l.state === 'removing') return t('Removing your game from Open games…');
    if (l.state === 'stuck') return t('Still listed in Open games: removing it did not work. Try again.');
    if (l.state === 'on') return t('Listed in Open games: up to {max} players from there, you included. Friends with your link or code can always join. It leaves the list when its places are taken or you stop hosting.', { max: l.max });
    if (l.error === 'no_list_pass') return t('Listing in Open games is for Club Legends for now.');
    if (l.error === 'name_not_allowed') return t('That nickname is not allowed: no email address or rude words.');
    return t('Open games did not take your game ({why}).', { why: l.error || '?' });
  }
  function showListState() {
    const el = $('online-list-state');
    if (!el) return;
    const want = listText(), on = online.listingInfo?.().on;
    if (el.textContent !== want) el.innerHTML = `<b>${esc(want)}</b>`;
    const state = online.listingInfo?.().state;
    el.classList.toggle('bad', !on && state !== 'removing');
    if ($('online-list-retry-row')) $('online-list-retry-row').hidden = state !== 'stuck';
  }
  function setListed(on) {
    const n = String($('online-nick')?.value ?? nick).trim();
    if (n.includes('@')) {
      if ($('online-list-state')) $('online-list-state').textContent = t('A nickname cannot be an email address.');
      $('online-nick')?.focus();
      return;
    }
    nick = n;
    max = Number($('online-max')?.value) || max;
    try { storage?.setItem(NICK_STORE, n); storage?.setItem(MAX_STORE, String(max)); } catch { /* no storage */ }
    online.setListing({ ...(on === null ? {} : { on }), nick: n, max });
    showListState();
  }

  // Open games, the finder: everyone's while the key is open; a Club Legend's (with the badge) while it is early; the
  // locked line for everyone else. A row joins its game the way a code does.
  let games = null, gamesError = false, gamesTimer = null, gamesAsked = 0;
  function gameRow(g) {
    const seasonText = `${g.season}/${String((g.season + 1) % 100).padStart(2, '0')}`;
    const places = t('{players} of {max} players', { players: g.players, max: g.max });
    const pc = g.plainPc ? t('PC players can join') : t('Browser players only');
    return `<button type="button" class="online-game" data-code="${esc(g.code)}">
      <b data-raw>${esc(g.nick || (g.clubs ?? []).join(', '))}</b>${g.nick ? ` <span data-raw>${esc((g.clubs ?? []).join(', '))}</span>` : ''}
      <span>${esc(t('{database}, season {season}, {date}', { database: g.database, season: seasonText, date: earlyDate(g.day) }))}</span>
      <span>${esc(places)} · ${esc(pc)}${g.password ? ` · ${esc(t('Password needed'))}` : ''}</span></button>`;
  }
  function drawGames() {
    if (!gamesBody) return;
    const state = gamesState();
    const head = `<h3>${esc(t('Open games'))}${state === 'early' ? ` ${badgeHtml()}` : ''}</h3>`;
    if (state === 'locked') {
      gamesBody.innerHTML = `${head}<p class="small">${esc(t('Find a game other players have opened and join it.'))}</p>
        ${lockedHtml(me()?.early?.features?.[GAMES_KEY], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null })}`;
      return;
    }
    const list = games === null ? `<p class="small">${esc(t('Looking for open games…'))}</p>`
      : gamesError ? `<p class="small bad">${esc(t('Open games could not be loaded. Try again in a moment.'))}</p>`
        : games.length ? `<div id="online-games-list">${games.map(gameRow).join('')}</div>`
          : `<p class="small" id="online-games-empty">${esc(t('No open games right now. Host one and list it, or ask a friend for their code.'))}</p>`;
    gamesBody.innerHTML = `${head}<p class="small">${esc(t('Games other players have listed. Tap one to join it: joining is free.'))}</p>
      ${list}
      <p class="row"><button type="button" id="online-games-refresh">${esc(t('Refresh'))}</button></p>
      <p class="small">${esc(t('Your own game is listed here when you host it, unless you untick "List my game in Open games" on Host and join.'))}</p>`;
    $('online-games-refresh').onclick = () => loadGames();
    for (const b of gamesBody.querySelectorAll('.online-game')) b.onclick = () => joinCodeNow(b.dataset.code, { open: true });
  }
  async function loadGames() {
    if (gamesState() === 'locked') { drawGames(); return; }
    const n = ++gamesAsked;
    const r = await online.openGames();
    if (n !== gamesAsked) return;
    games = r.games, gamesError = !r.ok;
    drawGames();
  }
  const gamesShown = () => dialog?.open && !$('online-games-panel')?.hidden;
  function gamesTick() {
    clearTimeout(gamesTimer);
    if (!gamesShown()) return;
    loadGames();
    gamesTimer = setTimeout(gamesTick, GAMES_REFRESH_MS);
  }

  // My games: the careers this browser hosted and the games it joined (online.js myGames), newest first.
  const mineBody = $('online-mine-body');
  const mineState = () => earlyState(me(), MINE_KEY);
  let hostOnline = {}, againOpen = '';         // the joined games' hosts now (code: state); the career whose Host again is open
  const playedText = (at) => (at ? t('Last played {date}', { date: new Date(at).toLocaleDateString(language() || 'en', { day: 'numeric', month: 'short', year: 'numeric' }) }) : '');
  const seasonLine = (g) => (g.season ? t('{database}, season {season}, {date}', { database: g.database,
    season: `${g.season}/${String((g.season + 1) % 100).padStart(2, '0')}`, date: earlyDate(g.day) }) : '');
  // Host again in one click (reloadpause.js restoreNetworkGame, the engine's Restore Network Game walk; the owner's D3 of
  // 16 December 2026): for a career whose save file name the online save gave (online.js keepCareer). A game in play is
  // closed first, as Play does (play.js): the player says yes, Restart Game, and the walk once the start screen is back
  // (AGAIN_KEY in sessionStorage over the restart, a few minutes at most). The restored game registers with the career's
  // stored code under C170's rule (online.js lobbyHost). Without the file name, or with an engine that has no walk, the
  // steps to click as before. againWalk[key]: { text, steps } of the last try (steps: also the steps to do it by hand).
  const AGAIN_KEY = 'cm0102-host-again', AGAIN_MS = 5 * 60000;
  const againWalk = {};
  const engine = () => globalThis.Module;
  const canWalk = (g) => Boolean(g?.career) && typeof engine()?._rt_web_play_network === 'function' && typeof engine()?.ccall === 'function';
  function againText(code, g) {
    if (code === 3) return t('{name} did not open: a game is in play: press Host again to close it first.', { name: g.name });
    if (code === 8) return t('{name} did not open: another save is opening.', { name: g.name });
    if (code === 9) return t('{name} did not open: neither {online} nor {career} is in your saves.', { name: g.name, online: `${g.career} (online).sav`, career: `${g.career}.sav` });
    return t('Your online game could not open by itself. On the start screen: Network Play, Restore Network Game.');
  }
  function walkAgain(g) {
    const said = (text, steps = false) => { againWalk[g.key] = { text, steps }; againOpen = g.key; drawMine(); };
    const code = restoreNetworkGame({ module: engine(), career: g.career, game: g.name, onEnd: (end) => {
      log(`page: online: host again ${g.name}: ${end ? `the walk stopped (${end})` : 'the game loads it'}`);
      if (end) { said(againText(end, g), end !== 3 && end !== 8); toast(againText(end, g), { kind: 'bad', ms: 9000 }); }
    } });
    log(`page: online: host again ${g.name} (${g.career}): ${code === -1 ? 'the game restores it' : `refused (${code})`}`);
    // The window closes so the player sees the game's screens go by; the row keeps what happened for the next look.
    if (code === -1) { reloadPause.clear(); said(t('Opening {name}…', { name: g.name })); toast(t('Opening {name}…', { name: g.name })); dialog?.close(); return; }
    if (code === -2) { delete againWalk[g.key]; againOpen = g.key; drawMine(); return; }        // no walk: the steps
    said(againText(code, g), code !== 3 && code !== 8);
  }
  function hostAgain(g) {
    if (againOpen === g.key && !canWalk(g)) { againOpen = ''; drawMine(); return; }       // the steps' toggle, as before
    delete againWalk[g.key];
    if (access() !== 'ok' || !canWalk(g)) { againOpen = g.key; drawMine(); return; }
    if (engine()._rt_web_in_game?.()) {
      // C181: a game this tab hosts online ends for its friends: the host is told so, and it ends as a real leave
      // (no reload pause and no Resume note for it: the host chose another career).
      const hosting = online.hostInfo().state === 2;
      if (!confirmFn(hosting ? t('Open {name}? Your online game ends for your friends, and the game in play closes: what you did since your last save is lost.', { name: g.name })
        : t('Open {name}? The game in play closes: what you did since your last save is lost.', { name: g.name }))) return;
      // The note must be stored (read back) before the game in play closes: the walk after the restart relies on it.
      try { const note = JSON.stringify({ key: g.key, at: Date.now() }); sessionStorage.setItem(AGAIN_KEY, note); if (sessionStorage.getItem(AGAIN_KEY) !== note) throw new Error('not stored'); } catch { try { sessionStorage.removeItem(AGAIN_KEY); } catch { /* none */ } againOpen = g.key; drawMine(); return; }
      log(`page: online: host again ${g.name}: the game in play closes first${hosting ? '; the hosted game ends for its friends' : ''}`);
      if (hosting) { reloadPause.clear(); online.stop(); }
      againWalk[g.key] = { text: t('Closing the game in play first…'), steps: false };
      againOpen = g.key;
      drawMine();
      engine().rtRestart?.();
      return;
    }
    walkAgain(g);
  }
  // A Host again waits for the restart (C181: no Resume box for another game meanwhile).
  const againPending = () => { try { return Boolean(sessionStorage.getItem(AGAIN_KEY)); } catch { return false; } };
  // After Restart Game for a Host again: the walk once the game runs again with no game in play.
  function againAfterRestart() {
    let w = null;
    try { w = JSON.parse(sessionStorage.getItem(AGAIN_KEY) ?? 'null'); } catch { return; }
    if (!w) return;
    if (!(Date.now() - w.at < AGAIN_MS)) { try { sessionStorage.removeItem(AGAIN_KEY); } catch { /* none */ } return; }
    if (!isRunning() || engine()?._rt_web_in_game?.()) return;
    try { sessionStorage.removeItem(AGAIN_KEY); } catch { /* none */ }
    const g = (online.myGames?.().hosted ?? []).find((x) => x.key === w.key);
    if (g && canWalk(g) && access() === 'ok' && mineState() !== 'locked') walkAgain(g);
  }
  function againHtml(g, i) {
    if (againOpen !== g.key) return '';
    if (access() !== 'ok') return `<p class="small bad">${esc(refusedText())}</p>`;
    const listOn = Boolean(online.listingInfo?.().on);
    const same = online.hostAgainCode?.(g.key, listOn) === 'same';
    const tried = canWalk(g) ? againWalk[g.key] : null;
    const steps = !tried || tried.steps;
    return `${tried ? `<p class="small${tried.steps ? ' bad' : ''}" id="mine-again-said-${i}">${esc(tried.text)}</p>` : ''}
      ${steps && !tried && isRunning() ? `<p class="small mine-steps">${esc(t('Save your game first: Game Options, Save Game; then Game Options, Restart Game.'))}</p>` : ''}
      ${steps ? `<p class="small mine-steps" id="mine-steps-${i}">${esc(t('On the start screen: Network Play, Restore Network Game, choose {name}, Next, Next, your latest save, Ok.', { name: g.name }))}</p>` : ''}
      <p class="small${same ? '' : ' bad'}">${esc(same ? t('Your friends\' link and code stay the same: they open it and type their manager passwords.')
        : t('This code was in Open games and your game is not listed now, so it gets a new code: send your friends the new link.'))}</p>`;
  }
  function hostedRow(g, i) {
    return `<div class="mine-game" data-key="${esc(g.key)}">
      <b data-raw>${esc(g.name || g.code)}</b>${g.live ? ` <span class="small mine-live">${esc(t('Online now'))}</span>` : ''}
      ${g.clubs.length ? `<p class="small" data-raw>${esc(g.clubs.join(', '))}</p>` : ''}
      <p class="small">${esc(seasonLine(g))}${g.at ? ` · ${esc(playedText(g.at))}` : ''}</p>
      <p class="row small"><span id="mine-code-${i}">${esc(t('Code: {code}', { code: g.code }))}</span> ${copyIconButton(`mine-copy-code-${i}`, t('Copy code'))}</p>
      <p class="row"><span id="mine-link-${i}" class="link-text" data-raw>${esc(inviteUrl(g.code))}</span>
        ${copyIconButton(`mine-copy-${i}`, t('Copy link'))}
        <button type="button" id="mine-share-${i}">${esc(t('Share'))}</button></p>
      ${g.listed ? `<p class="small">${esc(t('This code was in Open games. Host it unlisted and it gets a new code.'))}</p>` : ''}
      <p class="row">${g.live ? '' : `<button type="button" class="primary" id="mine-again-${i}" aria-expanded="${againOpen === g.key}">${esc(t('Host again'))}</button>`}
        <button type="button" id="mine-remove-${i}">${esc(t('Remove'))}</button></p>
      ${g.live ? '' : againHtml(g, i)}</div>`;
  }
  function onlineText(code) {
    const s = hostOnline[code];
    return s === 'connected' ? t('The host is online now.') : s === 'away' ? t('The host has paused the game.')
      : s === 'not_connected' || s === 'gone' ? t('The host is not online now.') : s === 'asking' ? t('Asking whether the host is online…') : '';
  }
  function joinedRow(g, i) {
    return `<div class="mine-game" data-code="${esc(g.code)}">
      <b data-raw>${esc(g.name || g.code)}</b>
      ${g.clubs.length ? `<p class="small" data-raw>${esc(g.clubs.join(', '))}</p>` : ''}
      <p class="small">${esc(t('Code: {code}', { code: g.code }))}${g.season ? ` · ${esc(seasonLine(g))}` : ''}${g.at ? ` · ${esc(playedText(g.at))}` : ''}</p>
      <p class="small" id="mine-host-${i}">${esc(onlineText(g.code))}</p>
      <p class="row"><button type="button" class="primary" id="mine-join-${i}">${esc(t('Join again'))}</button>
        <button type="button" id="mine-forget-${i}">${esc(t('Remove'))}</button></p></div>`;
  }
  function drawMine() {
    if (!mineBody) return;
    const state = mineState();
    const head = `<h3>${esc(t('My games'))}${state === 'early' ? ` ${badgeHtml()}` : ''}</h3>`;
    if (state === 'locked') {
      mineBody.innerHTML = `${head}<p class="small">${esc(t('The online games you hosted and joined, to play them again with the same code.'))}</p>
        ${lockedHtml(me()?.early?.features?.[MINE_KEY], { signedIn: Boolean(me()?.user), offer: me()?.offer ?? null })}`;
      return;
    }
    const mine = online.myGames?.() ?? { hosted: [], joined: [] };
    mineBody.innerHTML = `${head}<p class="small">${esc(t('The online games you hosted and joined in this browser. A career keeps its code: host it again, and your friends open the same link and type their manager passwords.'))}</p>
      <h4>${esc(t('Games you host'))}</h4>
      ${mine.hosted.length ? `<div class="mine-list" id="mine-hosted">${mine.hosted.map(hostedRow).join('')}</div>`
        : `<p class="small" id="mine-hosted-empty">${esc(t('None yet. Host a game on Host and join, and it shows here.'))}</p>`}
      <h4>${esc(t('Games you joined'))}</h4>
      ${mine.joined.length ? `<div class="mine-list" id="mine-joined">${mine.joined.map(joinedRow).join('')}</div>
        <p class="row"><button type="button" id="mine-refresh">${esc(t('Refresh'))}</button></p>`
        : `<p class="small" id="mine-joined-empty">${esc(t('None yet. Join a friend\'s game, and it shows here.'))}</p>`}`;
    mine.hosted.forEach((g, i) => {
      $(`mine-copy-${i}`).onclick = () => copyLink(inviteUrl(g.code), $(`mine-link-${i}`), $(`mine-copy-${i}`));
      $(`mine-copy-code-${i}`).onclick = () => copyCode(g.code, $(`mine-code-${i}`), $(`mine-copy-code-${i}`));
      $(`mine-share-${i}`).onclick = () => shareLink(g.code, inviteUrl(g.code), $(`mine-link-${i}`));
      if ($(`mine-again-${i}`)) $(`mine-again-${i}`).onclick = () => { hostAgain(g); $(`mine-again-${i}`)?.focus(); };
      $(`mine-remove-${i}`).onclick = () => { online.forgetGame('hosted', g.key); drawMine(); };
    });
    mine.joined.forEach((g, i) => {
      $(`mine-join-${i}`).onclick = () => joinCodeNow(g.code);
      $(`mine-forget-${i}`).onclick = () => { online.forgetGame('joined', g.code); drawMine(); };
    });
    if ($('mine-refresh')) $('mine-refresh').onclick = () => askOnline();
  }
  // Whether each joined game's host is online: one ask per game when the tab opens and on Refresh, no timer.
  function askOnline() {
    if (mineState() === 'locked') return;
    for (const g of online.myGames?.().joined ?? []) {
      hostOnline[g.code] = 'asking';
      online.hostOnline?.(g.code).then((s) => { hostOnline[g.code] = s; if (!$('online-mine-panel')?.hidden) drawMine(); });
    }
    drawMine();
  }

  // The panel's tabs; it opens on Open games, or on Host and join for a player for whom Open games is locked.
  const tabs = dialog ? [...dialog.querySelectorAll('.tabs [data-tab]')] : [];
  function showTab(name) {
    for (const b of tabs) {
      const on = b.dataset.tab === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      $(b.getAttribute('aria-controls')).hidden = !on;
    }
    if (name === 'games') { drawGames(); gamesTick(); } else { clearTimeout(gamesTimer); if (name === 'mine') { drawMine(); askOnline(); } else draw(); }
  }
  for (const b of tabs) b.onclick = () => showTab(b.dataset.tab);
  // Left and Right between the tabs, from a tab or the dialog itself (keyboard.js hands an open dialog's keys to onPageKey).
  onPageKey?.((e) => {
    if (!dialog?.open || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    if (e.target !== dialog && !dialog.querySelector('.tabs').contains(e.target)) return;
    const i = tabs.findIndex((b) => b.getAttribute('aria-selected') === 'true');
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];   // C179: as settings.js
    e.preventDefault();
    showTab(next.dataset.tab);
    if (e.target !== dialog) next.focus();
  });
  function openPanel(tab = null) {
    if (!dialog) return;
    showTab(tab ?? (gamesState() === 'locked' ? 'play' : 'games'));
    if (!dialog.open) { dialog.showModal(); dialog.tabIndex = -1; dialog.focus({ preventScroll: true }); }
    if (!$('online-games-panel').hidden) gamesTick();
  }
  dialog?.addEventListener('close', () => clearTimeout(gamesTimer));
  if ($('online-close')) $('online-close').onclick = () => dialog.close();
  if ($('online-open')) { $('online-open').hidden = false; $('online-open').onclick = () => openPanel(hosted() ? 'play' : null); }

  function joinHtml() {
    return `<h3>${esc(t('Join a friend\'s game'))}</h3>
      <p class="small">${esc(t('Free, no account needed. Type the code from your friend\'s invite.'))}</p>
      <p class="row"><input id="online-code" maxlength="8" autocomplete="off" spellcheck="false" placeholder="K7M2Q9RT" data-raw>
      <button type="button" id="online-join">${esc(t('Join'))}</button></p>
      <p class="small bad" id="online-join-error" hidden></p>`;
  }

  function draw() {
    if (!panel) return;
    panel.innerHTML = `${hostHtml()}${joinHtml()}`;
    // C176: each button reads the live code when pressed; a window left open (focus inside, so not drawn again) may show an older one.
    $('online-host-copy')?.addEventListener('click', () => { const i = hosted(); if (i) copyLink(inviteUrl(i.code), $('online-host-link'), $('online-host-copy')); });
    $('online-host-copy-code')?.addEventListener('click', () => { const i = hosted(); if (i) copyCode(i.code, $('online-host-code'), $('online-host-copy-code')); });
    $('online-host-share')?.addEventListener('click', () => { const i = hosted(); if (i) shareLink(i.code, inviteUrl(i.code), $('online-host-link')); });
    $('online-plain')?.addEventListener('change', (e) => {
      plainPc = e.target.checked;
      try { storage?.setItem(PLAIN_STORE, plainPc ? '1' : '0'); } catch { /* no storage */ }
      apply();
      const extra = $('online-pc-extra');
      if (extra) extra.innerHTML = pcExtraHtml();
    });
    const go = () => {
      const code = String($('online-code').value).trim().toUpperCase();
      if (!CODE_RE.test(code)) {
        $('online-join-error').hidden = false;
        $('online-join-error').textContent = t('That is not a game code: 8 letters and digits, as in the invite.');
        return;
      }
      joinCodeNow(code);
    };
    $('online-list')?.addEventListener('change', (e) => setListed(e.target.checked));
    $('online-nick')?.addEventListener('change', () => setListed(null));
    $('online-max')?.addEventListener('change', () => setListed(null));
    $('online-list-retry')?.addEventListener('click', () => { online.setListing({ on: false }); showListState(); });
    $('online-join')?.addEventListener('click', go);
    $('online-code')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }

  // Join a game by its code (Join, or a game of Open games): the page loads again with the invite.
  // open: a game of Open games (?via=open): its join counts against the host's Open games limit (C169).
  function joinCodeNow(code, { open = false } = {}) {
    if (!CODE_RE.test(code)) return;
    // The page loads again: a running game loses what is not saved (review C152). The player says yes first.
    if (isRunning() && !confirmFn(t('Joining loads the page again: anything not saved since your last save is lost. Join now?'))) return;
    restartTo(`/?join=${code}${open ? '&via=open' : ''}`);
  }

  // The invite card of a friend's link: how a friend on the standard PC game joins.
  // again: drawn anew (a change of language, the download found): its timer goes on as it was.
  // The PC game by address (online-pc-address), first: the invited game's view says whether its host offers it; state:
  // 'ask' (the button), 'password' (the game has one), 'busy', 'armed' (what to type), with error: why the arming failed.
  const pcJoin = { game: undefined, state: 'ask', error: '', address: '' };
  const pcErrorText = (e) => ({
    wrong_password: t('Wrong password'), too_many_attempts: t('Too many wrong passwords, try again in a minute'),
    pc_ipv6: t('This connection reaches us by IPv6 only, and the PC game needs IPv4. Use CM01/02.app Link below.'),
    pc_busy: t('Someone at this internet address is joining from the PC game now. Try again in 2 minutes.'),
    pc_too_many: t('Too many tries from this internet address. Try again in 10 minutes.'),
    host_not_connected: t('The host is not connected now. Try again when they are back.'),
  })[e] ?? (e === 'network' ? t('Online games are not available now, try again later.') : t('This game does not take friends on the PC game now.'));
  function pcCardHtml() {
    if (!pcInfo || !pcJoin.game?.pcAddress) return '';
    if (pcJoin.state === 'armed') {
      return `<div id="online-invite-pc"><p class="small"><b>${esc(t('Now, within 2 minutes: start CM 01/02 on this PC in a window, click Network Game, then Join Network Game, type {address} and click Join.', { address: pcJoin.address }))}</b></p></div>`;
    }
    const pw = pcJoin.game.password && pcJoin.state !== 'ask';
    return `<div id="online-invite-pc"><p class="small">${esc(t('Playing the standard PC game (3.9.68) on this PC? No download needed:'))}</p>
      ${pw ? `<p class="row"><input type="password" id="online-invite-pc-password" maxlength="64" autocomplete="off" placeholder="${esc(t('Game password'))}"></p>` : ''}
      <p class="row"><button type="button" class="primary" id="online-invite-pc-go"${pcJoin.state === 'busy' ? ' disabled' : ''}>${esc(t('Join from the PC game'))}</button></p>
      ${pcJoin.error ? `<p class="small bad" id="online-invite-pc-error">${esc(pcErrorText(pcJoin.error))}</p>` : ''}</div>`;
  }
  async function pcGo() {
    if (pcJoin.state === 'busy') return;
    if (pcJoin.game.password && pcJoin.state === 'ask') { pcJoin.state = 'password'; inviteCard({ again: true }); $('online-invite-pc-password')?.focus(); return; }
    const password = $('online-invite-pc-password')?.value ?? '';
    pcJoin.state = 'busy', pcJoin.error = '';
    inviteCard({ again: true });
    const r = await online.armPc(pcInfo, joinCode, password);
    if (r.ok) {
      pcJoin.state = 'armed', pcJoin.address = r.address;
      online.dropInvite?.();                          // the friend plays on the PC game: this page does not join too
      log('page: online: armed for the PC game');
    } else {
      pcJoin.state = pcJoin.game.password ? 'password' : 'ask', pcJoin.error = r.error;
    }
    inviteCard({ again: true });
  }

  function inviteCard({ again = false } = {}) {
    const card = $('online-invite');
    if (card && !CODE_RE.test(joinCode) && CODE_RE.test(backTo?.code ?? '')) { backCard(card); return; }
    if (!card || !CODE_RE.test(joinCode)) return;
    if (pcInfo && pcJoin.game === undefined) {
      pcJoin.game = null;
      Promise.resolve(online.pcGame?.(joinCode)).then((g) => { pcJoin.game = g ?? null; if (g?.pcAddress && !card.hidden) inviteCard({ again: true }); }, () => {});
    }
    const pc = pcCardHtml();
    card.hidden = false;
    card.innerHTML = `<button type="button" class="x" id="online-invite-close" aria-label="${esc(t('Close'))}">×</button>
      <p><b>${esc(t('You are joining a friend\'s online game ({code}).', { code: joinCode }))}</b></p>
      ${pcJoin.state === 'armed' ? '' : `<p class="small">${esc(t('The game goes to it by itself once it has started here.'))}</p>`}
      ${pc}
      ${linkHref ? `<p class="small">${esc(pc ? t('Or get CM01/02.app Link for Windows:') : t('Playing the standard PC game (3.9.68) instead? Get CM01/02.app Link for Windows:'))}
        <a id="online-invite-download" href="${linkHref}"${linkHref === LINK_DOWNLOAD ? ' download' : ' target="_blank" rel="noopener"'}>${esc(t('Download CM01/02.app Link'))}</a></p>
      <p class="small">${esc(t('Windows may say "Windows protected your PC": click More info, then Run anyway.'))}</p>` : ''}
      ${pc || linkHref ? `<p class="small">${esc(t('Untested with real 3.9.68.'))}</p>` : ''}`;
    $('online-invite-close').onclick = () => { card.hidden = true; };
    $('online-invite-pc-go')?.addEventListener('click', () => { clearTimeout(inviteCard.timer); pcGo(); });
    $('online-invite-pc-password')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') pcGo(); });
    // A friend reading it or using it keeps it.
    card.onpointerenter = () => clearTimeout(inviteCard.timer);
    card.onfocusin = () => clearTimeout(inviteCard.timer);
    // It sits over the game: it goes by itself after a while (the game goes to the friend's game on its own).
    if (again) return;
    clearTimeout(inviteCard.timer);
    inviteCard.timer = setTimeout(() => { card.hidden = true; }, 30000);
  }

  // The host's invite (the owner, 15 December 2026: the link was only in Settings, Online; 16 December: Invite and Online
  // are one region, so one window). The code and the link, with Copy and Share, are on Online, Host and join. The bar's
  // Online button opens that tab while the game is online, and wears a dot; the window also opens there once for each
  // hosted game (online.js session), not again at a reconnect or a resume, and not over another open dialog.
  const onlineBtn = $('online-open');
  let cardSession = 0;
  const hosted = () => { const i = online.hostInfo(); return i.state === 2 && i.code && access() === 'ok' ? i : null; };
  // One copy for the link and the code: the toast, and the icon button turns into a check mark on itself for 2 s (review
  // C162: the toast may wait behind another one); its label says "Copied" meanwhile. field: its input, selected where the
  // browser cannot copy.
  // Where the browser cannot copy: the text is selected for the player to copy by hand.
  const selectText = (el) => { if (!el) return; const r = document.createRange(); r.selectNodeContents(el); const g = getSelection(); g.removeAllRanges(); g.addRange(r); };
  function copyText(text, { field = null, button = null, label, done }) {
    const ok = () => {
      toast(done);
      if (!button) return;
      clearTimeout(button.copiedTimer);
      button.dataset.copied = '1';
      button.setAttribute('aria-label', t('Copied')); button.title = t('Copied');
      button.copiedTimer = setTimeout(() => { delete button.dataset.copied; button.setAttribute('aria-label', label); button.title = label; }, 2000);
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(ok, () => selectText(field));
    else selectText(field);
  }
  const copyLink = (url, field, button = null) => copyText(url, { field, button, label: t('Copy link'), done: t('Link copied') });
  const copyCode = (code, field, button = null) => copyText(code, { field, button, label: t('Copy code'), done: t('Code copied') });
  async function shareLink(code, url, field) {
    if (typeof navigator.share === 'function') {
      try { await navigator.share({ title: t('Join my CM 01/02 game'), text: inviteMessage(code, url) }); return; }
      catch (e) { if (e?.name === 'AbortError') return; }      // the player closed the share sheet
    }
    copyLink(url, field);
  }
  function syncHostCard() {
    const info = hosted();
    onlineBtn?.classList.toggle('hosting', Boolean(info));
    if (!info) return;
    if (info.session !== cardSession) {
      cardSession = info.session;
      if (!document.querySelector('dialog[open]')) openPanel('play');
    } else if (dialog?.open && !$('online-play-panel')?.hidden && !panel.contains(document.activeElement) && !panel.querySelector('[data-copied]')
      && $('online-host-code')?.textContent !== t('Code: {code}', { code: info.code })) draw();   // a new code
  }


  // The browser tip (features.js browser-tip, for everyone): on a phone in a browser, a link never opens the Home Screen app, and that
  // app's saves are not in the browser. A short line, dismissible; from a ?join= link it also gives the code to enter in
  // Network Play there, with Copy code. Not on a computer, not inside the app.
  const tip = $('browser-tip');
  // The friend's and the host's cards sit under the tip (index.html), whatever its height in the player's language.
  const tipHeight = () => document.documentElement.style.setProperty('--tip-h', `${tip.hidden ? 0 : Math.ceil(tip.getBoundingClientRect().height)}px`);
  if (tip && typeof ResizeObserver === 'function') new ResizeObserver(tipHeight).observe(tip);
  const tipDismissed = () => { try { return storage?.getItem(TIP_STORE) ?? ''; } catch { return ''; } };
  function drawTip() {
    if (!tip) return;
    if (!browserTipWanted({ phone, standalone: inApp(), dismissed: tipDismissed(), joinCode: CODE_RE.test(joinCode) ? joinCode : '' })) { tip.hidden = true; return; }
    const code = CODE_RE.test(joinCode) ? joinCode : '';
    tip.innerHTML = `<button type="button" class="x" id="browser-tip-close" aria-label="${esc(t('Close'))}">×</button>
      <p class="small">${esc(t('You\'re in the browser. Have CM01/02 on your Home Screen? Open it there: full screen, with your saves.'))}</p>
      ${code ? `<p class="small">${esc(t('There, tap Network Play and enter the code {code}.', { code }))}
        ${copyIconButton('browser-tip-copy', t('Copy code'))}</p>` : ''}`;
    tip.hidden = false;
    $('browser-tip-close').onclick = () => { tip.hidden = true; try { storage?.setItem(TIP_STORE, code || '1'); } catch { /* no storage */ } };
    $('browser-tip-copy')?.addEventListener('click', () => copyCode(code, null, $('browser-tip-copy')));
  }

  // The page loaded again while this tab was in a friend's online game (invitenote.js; the owner, 17 December 2026: "give
  // ability to select not online"). It does not walk back by itself: the card asks, with no countdown, so a window that
  // reopens while nobody looks stays on the player's own games. Back joins as the code does (asked first while a game
  // runs); Not now, or the ×, closes it, and no later load offers it again (the note went as this page started).
  function backCard(card) {
    const code = backTo.code;
    card.hidden = false;
    card.innerHTML = `<button type="button" class="x" id="online-back-close" aria-label="${esc(t('Close'))}">×</button>
      <p><b>${esc(t('You were in a friend\'s online game ({code}) when the page loaded again.', { code }))}</b></p>
      <div class="row"><button type="button" class="primary" id="online-back-go">${esc(t('Back to the online game ({code})', { code }))}</button>
      <button type="button" id="online-back-not">${esc(t('Not now: my own games'))}</button></div>`;
    const notNow = () => { card.hidden = true; log(`page: online: not back to ${code}: the player's own games`); };
    $('online-back-close').onclick = notNow;
    $('online-back-not').onclick = notNow;
    $('online-back-go').onclick = () => { log(`page: online: back to ${code}`); joinCodeNow(code, { open: Boolean(backTo.open) }); };
  }

  // A friend: the host switched apps (a phone) and comes back. A host's page that reloaded (online-reload-pause): the
  // game waits for it, and once the host is back this page joins again by itself (the invite link, the saves stored).
  let away = false, reloading = false, rejoining = false;
  setInterval(() => {
    const now = online.hostAway(), rl = online.hostReloading?.() ?? false;
    if (rl && !reloading) toast(t('The host\'s page reloaded or closed. The game waits up to {minutes} minutes for them.', { minutes: RESUME_MS / 60000 }), { ms: 9000 });
    else if (now !== away && !(now && rl)) toast(now ? t('The host has paused the game. It goes on when they are back.') : online.rejoinWaiting?.() ? t('The host is back: joining the game again…') : t('The host is back.'));
    away = now, reloading = rl;
    const again = rejoining ? null : online.takeRejoin?.();
    if (again) {
      rejoining = true;
      log(`page: online: the host is back: joining ${again.code} again`);
      toast(t('The host is back: joining the game again…'), { ms: 9000 });
      restartTo(`${base().replace(/\/+$/, '')}/?join=${again.code}${again.open ? '&via=open' : ''}`);
    }
  }, 1000);

  // The host's next page (reloadpause.js pending): "Resume your online game", once the game runs, for the player who
  // has the feature. Resume: the engine restores the career as a network game (win/play.c rt_web_play_network).
  let resumeAsked = false;
  function offerResume() {
    if (resumeAsked || !isRunning() || access() !== 'ok' || reloadState() === 'locked' || againPending()) return;
    const r = reloadPause.pending();
    const dlg = $('online-resume');
    if (!r || !dlg) return;
    resumeAsked = true;
    $('online-resume-badge').innerHTML = reloadState() === 'early' ? badgeHtml() : '';
    $('online-resume-text').textContent = `${t('Your online game {game} waits for you: your friends join again when it is back.', { game: r.game })} ${
      t('The game opens the newest of {online} and {career}.', { online: `${r.career} (online).sav`, career: `${r.career}.sav` })}`;
    $('online-resume-no').onclick = () => { reloadPause.clear(); dlg.close(); log('page: online: the host did not resume its online game'); };
    $('online-resume-go').onclick = () => {
      dlg.close();
      reloadPause.clear();
      const failed = () => toast(t('Your online game could not open by itself. On the start screen: Network Play, Restore Network Game.'), { kind: 'bad', ms: 9000 });
      const code = restoreNetworkGame({ module: globalThis.Module, career: r.career, game: r.game,
        onEnd: (end) => { log(`page: online: resume ${r.game}: ${end ? `the walk stopped (${end})` : 'the game loads it'}`); if (end) failed(); } });
      log(`page: online: resume ${r.game} (${r.career}): ${code === -1 ? 'the game restores it' : `refused (${code})`}`);
      if (code === -1) toast(t('Opening {name}…', { name: r.game }));
      else failed();
    };
    openModal(dlg);
  }

  // A host with an open game: closing the page ends it for the friends; the browser asks first.
  addEventListener('beforeunload', (e) => {
    if (online.hostInfo().state === 2) { e.preventDefault(); e.returnValue = ''; }
  });

  // Each outcome of hosting is also a toast, so the host learns it without opening Settings (the owner's report of 15
  // December 2026: no link and no reason). Registering again between tries (state 1) is no new outcome.
  let lastState = -1, lastOutcome = '', relayToast = false;
  setInterval(() => {
    phoneHost?.tick();
    reloadPause.tick();
    offerResume();
    againAfterRestart();
    syncHostCard();
    const info = online.hostInfo();
    const key = `${info.state}:${info.refusal ?? ''}:${info.offline ? 1 : 0}:${info.relayDown ? 1 : 0}`;
    if (document.activeElement !== $('online-nick')) showListState();
    if ($('online-list') && $('online-list').checked !== Boolean(online.listingInfo?.().on)) $('online-list').checked = Boolean(online.listingInfo?.().on);
    if (info.relayDown && !relayToast) toast(relayDownText(), { kind: 'bad', ms: 9000 });
    relayToast = Boolean(info.relayDown);
    if (key !== lastState) { lastState = key; if (!panel?.closest('[hidden]')) draw(); if (dialog?.open && !$('online-mine-panel')?.hidden && !mineBody?.contains(document.activeElement)) drawMine(); }
    const outcome = info.offline ? 'offline' : info.state === 2 && info.code ? `open:${info.code}`
      : info.state >= 3 && info.state <= 5 ? `${info.state}:${info.refusal ?? ''}` : info.state === 6 || info.state === 0 ? '' : lastOutcome;
    if (outcome !== lastOutcome) {
      lastOutcome = outcome;
      if (outcome === 'offline') toast(offlineText(), { kind: 'bad', ms: 9000 });
      else if (outcome.startsWith('open:')) toast(t('Your game is open online: the Online button has the invite link.'), { ms: 6000 });
      else if (outcome) toast(outcomeText(info), { kind: 'bad', ms: 9000 });
    }
  }, 1000);
  account.onAccountChange?.(() => { apply(); online.hostRetry?.(); draw(); drawTip(); drawGames(); drawMine(); if (gamesState() === 'locked' && online.listingInfo?.().on) online.setListing({ on: false }); });
  // A change of language draws the cards again only when they are open: a closed one stays closed.
  onLanguage(() => { draw(); drawTip(); drawGames(); drawMine(); if ($('online-invite') && !$('online-invite').hidden) inviteCard({ again: true }); });
  draw();
  drawTip();
  inviteCard();
  return { draw, hostAccess: access, phoneHost, reloadPause, open: openPanel };
}
