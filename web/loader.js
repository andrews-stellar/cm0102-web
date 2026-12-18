// The page side of the browser build (web/README.md): it downloads the game files, puts them into the engine's file
// system at /game, keeps the user folder /user (saves, settings.txt) in the browser, and starts the recompiled game
// on the canvas. The game runs in this tab; the server only hands out files.
//
// Around the game: layout.js sizes the canvas, touch.js turns touches into the mouse, keyboard.js routes the keys and
// runs the on-screen keyboard, saves.js is the Saved games panel, account.js the account and the cloud saves, ui.js
// has the messages and the small helpers.
import { openModal } from './modal.js';
import { zipOfBlobs } from './zip.js';
import { SAVE_DIR, readBlob, zipParts, backupsOffOnce, backupsOn, listSaves, mountSavesPanel, useLost, savesSignature, setStorageKept, skipWorkFiles, spaceState, storageWarning, useVault } from './saves.js';
import { needsChoice, setAccountStats, setStatsAllowed, startStats, statsCounted } from './stats.js';
import { OUT_OF_MEMORY, createVault, isAway, makeEngine, savesInStorage, vaultNames } from './vault.js';
import { namesIn, withoutNames } from './redact.js';
import { choicePromising, engineUrl, forcedEngine, hasJspi, pickEngine, readsFromCache, savesInVault } from './engine.js';
import { mountEditor } from './editor.js';
import { askEditorAlone, editorAloneNeeded, takeEditorAlone } from './bigset.js';
import { mountReview } from './review.js';
import { mountSetsPanel } from './setspanel.js';
import { mountTacticsPanel } from './tactics.js';
import { createSetSync, listDataSets } from './datasets.js';
import { createCloudSync, downloadCloudSave, keepInCloud, legalLinks, mountAccount, plansHtml, tidyCopies } from './account.js';
import { inviteKind, keptAccess, scoutAccess } from './scout.js';
import { badgeHtml, earlyState, lockedHtml } from './early.js';
import { createOnline, fetchHostPass, onlineVersion } from './online.js';
import { mountOnlineUi } from './onlineui.js';
import { phoneKind } from './phonehost.js';
import { mountGameColours } from './gamecolours.js';
import { mountSettings } from './settings.js';
import { createOptionStore, optionsOfText, withOptions } from './gameoptions.js';
import { mountBackgrounds } from './backgrounds.js';
import { gameFileBlob, retryable } from './retry.js';
import { guardKeys, hasTouch, mountKeyboard, onPageKey } from './keyboard.js';
import { mountTour } from './tour.js';
import { mountCards } from './cards.js';
import { accountTag, mountWhatsNew } from './whatsnew.js';
import { mountLayout } from './layout.js';
import { mountMacRightButton, mountTouch } from './touch.js';
import { calmNumberWheel, fitBar, guardLeave, isFullAlready, isStandalone, keepAwake, mountBusy, quietSound, tickTimer, toast, workerTimer } from './ui.js';
import { mountVisitMark, newGameStops } from './lastvisit.js';
import { createCrumbTracker, crumbLines, downloadLines, memoryCrumb, memoryStopLines, memoryNowLine, closedInBackground, lifecycleLine, deviceMemoryLine, lowMemoryDevice } from './breadcrumb.js';
import { storageCopiesFiles, sweepDisk } from './disk.js';
import { mountAnswers } from './answers.js';
import { mountReport, watchSaveInPlay } from './report.js';
import { mountPlay } from './play.js';
import { reloadForNewer, serverPlay, updateAsk, watchRelease } from './release.js';
import { inviteForget, inviteTaken, joinWatcher, pendingInvite, takeInvite, wayBack, withBack, withInvite } from './invitenote.js';
import { watchProgress } from './progress.js';
import { createTacticSync } from './tacticsync.js';
import { mountDraw } from './drawui.js';
import { MEMORY_KEY, blockedNote } from './blockedtext.js';
import { introSize } from './startintro.js';
import { ENGINE_NEED_MB, PROBE_MB, growAfterCollection, largestMemoryNow, memoryCheck } from './memcheck.js';
import { gameFileUnread, refusedLoad } from './endtext.js';
import { MOVED_KEY, exportFiles, moveDates, movePhase, moveSummary, receiveMove, sendMove, inventory } from './move.js';
import { reserveSaveRoom } from './room.js';
import { reloadOnce, takeReloadNote } from './memreload.js';
import { previewGateHtml, previewOfferHtml } from './preview.js';
import { LANGUAGES, LANG_KEY, language, onLanguage, pickLanguage, priceText, setLanguage, t, tn } from './i18n.js';
import { PRETEND_DAYS, cardOn } from './christmas.js';
import { INVITE_KEY, YEAR as STORY_YEAR, inviteDue, mountYearCard } from './yearcard.js';
import { accountGate, createYearLedger } from './yearbook.js';
import { mountSnow } from './snow.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const mb = (n) => `${(n / 1048576).toFixed(n < 10485760 ? 1 : 0)} MB`;
// A text that the page both shows and logs or reports: { key: its English with {placeholders}, vars } (a var may be
// such a text too: an error's), or a plain string (an error's own message, the engine's words). english() gives it for
// the log, the statistics and Send to the developer; shown() in the page's language, for the player (a function: its
// text now). An error of the page's own carries key and vars as well (errorMsg).
const fillIn = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);
const isMsg = (m) => Boolean(m) && typeof m === 'object' && typeof m.key === 'string';
const varsOf = (vars, f) => (vars ? Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, isMsg(v) ? f(v) : v])) : vars);
const english = (m) => (isMsg(m) ? fillIn(m.key, varsOf(m.vars, english)) : String(m));
const shown = (m) => (typeof m === 'function' ? m() : isMsg(m) ? t(m.key, varsOf(m.vars, shown)) : String(m));
const errorMsg = (e) => (isMsg(e) ? { key: e.key, vars: e.vars } : String(e?.message ?? e));
const CONNECTIONS = 6;
// WebKit (Safari, every browser of an iPhone or iPad): two connections, for the tab's memory (download, webkitCuts).
const WEBKIT_CONNECTIONS = 2;
const TOUCH = hasTouch();
// The pinch to zoom option (Settings, Options): on unless the player turned it off in this browser.
const PINCH_KEY = 'cm0102-pinch-zoom';
let pinchOff = (() => { try { return localStorage.getItem(PINCH_KEY) === '0'; } catch { return false; } })();
const pinchOn = () => !pinchOff;

// The page's language (i18n.js): ?lang=<code> (checks and screenshots), else the one chosen in Settings, else the browser's
// when the game speaks it, else English. Only a choice made in Settings is kept; the start box shows in that language.
const langParam = new URLSearchParams(location.search).get('lang');
const keptLang = (() => { try { return localStorage.getItem(LANG_KEY); } catch { return null; } })();
await setLanguage(pickLanguage({ stored: langParam ?? keptLang, browser: navigator.languages ?? [navigator.language] }), { keep: false });
{
  const select = $('help-lang');
  for (const { code, name } of LANGUAGES) select.add(new Option(name, code));
  select.value = language();
  select.addEventListener('change', () => {
    setLanguage(select.value, { storage: (() => { try { return localStorage; } catch { return null; } })() }).then((code) => { select.value = code; });
  });
}

const lines = [];
// This visit is the editor on its own (bigset.js): a large data set asked for it on an iPhone or iPad, and the page
// loaded again. The note is taken off as it is read, so the next load of the page starts the game.
const tabStorage = (() => { try { return sessionStorage; } catch { return null; } })();
// The loads of the page in this tab (the tab's own storage): for the log of an out-of-memory box.
const tabLoads = (() => { try { const n = (Number(tabStorage?.getItem('cm0102-loads')) || 0) + 1; tabStorage?.setItem('cm0102-loads', String(n)); return n; } catch { return 0; } })();
// This load is the page's own reload after the engine's memory was refused (memreload.js): the note is taken off here.
const memoryReload = takeReloadNote(tabStorage);
const editorAlone = takeEditorAlone(tabStorage);
let progress = null;                                   // the game's long jobs in the bar (progress.js)
// The mark of a visit that loads or runs the game (lastvisit.js): the next visit finds it when the system closed the tab.
// The sudden stops in a row while a new game is made (lastvisit.js, newGameStops): the count starts again once a new
// game is made.
const newGameCount = newGameStops({ storage: (() => { try { return localStorage; } catch { return null; } })() });
const visit = mountVisitMark({ storage: (() => { try { return localStorage; } catch { return null; } })(),
  onNewGameMade: () => { newGameCount.made(); log('page: the new game is made: the count of new-game stops starts again'); },
  scrub: (tail) => withoutNames(tail, namesIn(window.Module?.FS)) });   // the next visit's automatic report (review C70)
// The game's steps of a new game (its first one starts the new game, the end of the last is made + 2 minutes). A load
// of a saved game shows Loading game data and Processing, Please Wait, none of these.
const NEW_GAME_STEP = /^(Initialising game data|Player Initialisation|Initialising Leagues|Creating Shortlists)( took [\d.]+ s)?$/;
// The page's life in the log (breadcrumb.js lifecycleLine): pagehide, the page going to the background or coming back, and
// the browser freezing it, with the time since the page started. A line of a hidden or frozen page is written into the
// mark at once (alive): iOS may close it next, with no pagehide, and the report of that stop has the line.
let visitBegan = 0;
const aliveNow = () => { if (visit.active) visit.alive(lines, { ran: Math.round((Date.now() - visitBegan) / 1000), memory: navigator.deviceMemory ?? undefined }); };
addEventListener('pagehide', (e) => { log(lifecycleLine('pagehide', performance.now(), e.persisted ? 'kept for the back button' : '')); visit.end({ hide: e.persisted }); });
addEventListener('pageshow', (e) => { if (e.persisted) visit.resume(); });
// In the background (another app or tab), a close by the system is iOS freeing memory, not a stop the player saw.
visit.away(document.hidden);
document.addEventListener('visibilitychange', () => { visit.away(document.hidden); log(lifecycleLine('visibilitychange', performance.now(), document.visibilityState)); aliveNow(); });
document.addEventListener('freeze', () => { log(lifecycleLine('freeze', performance.now())); aliveNow(); });
// Every 10 s while marked, the mark takes the log's last lines, how long the visit has run and the device's memory
// (Chrome tells it), so the report of a sudden stop says what the page did last (lastvisit.js, alive).
setInterval(aliveNow, 10000);
// The memory breadcrumb (breadcrumb.js): every 5 s while marked, and at once when the phase changes (download,
// initialising, in game, saving), the mark keeps the engine's memory, the guest heap's top, the JavaScript heap (where
// the browser tells it) and the sizes of the save loaded and of one being written, so the report of a sudden stop says
// how much memory the tab held. A few numbers read, no work per frame. The phase is saving for the whole save (the
// engine's flag, createCrumbTracker), and the save being written comes from the engine's opens of a .sav (the hook in
// the start, below). The mark is written on a change of phase and every 5 s, not at each of a save's opens.
const crumbs = createCrumbTracker({ visit, module: () => window.Module ?? null, log: (text) => log(text) });
for (const name of ['begin', 'step']) {
  const own = visit[name];
  visit[name] = (...a) => { own(...a); crumbs.phaseMayChange(); };
}
setInterval(() => crumbs.tick(), 5000);
// The download breadcrumb (breadcrumb.js downloadLines): from the click on Start to the game's first step, the visit mark
// keeps the phase of the start, the bytes, the files in flight, the connections and the trial compile. Written at once on
// a change of phase, a large file begun or done and the compile's end, else at most once a second.
let dlState = null, dlWritten = 0;
const dlOpen = new Map();                             // the files in flight: path -> { path, got, size }
function dlNote(patch = {}, now = false) {
  if (!dlState) return;
  Object.assign(dlState, patch);
  const at = Date.now();
  if (!now && at - dlWritten < 1000) return;
  dlWritten = at;
  if (now) aliveNow();                                 // the log's last lines too: a stop between heartbeats had none
  visit.download({ ...dlState, open: [...dlOpen.values()], at });
}
function dlEnd() { if (dlState) { dlState = null; dlOpen.clear(); visit.download(null); } }

// The game's Open folder button (Load Game and the options box's Save folder row, options_screen.c open_save_folder):
// a browser has no file manager to start, so the engine's host logs "failed". The page opens Saved games on its Saves
// tab in its place, where Upload a save… and Download are (a player with saves in a zip pressed Open folder, 10
// December 2026). The engine logs one line per press; nothing of the game changes.
const OPEN_FOLDER = /^recomp: open folder .+: (started|failed)$/;
function openFolderPressed() {
  const d = $('saves');
  if (d.open || $('saves-open').hidden) return;       // open already, or no Saved games here (not mounted, or moved away)
  log('page: the game\'s Open folder: Saved games opens');
  $('saves-open').click();
}

// After a save's load (the game's step "Loading game data" or "Processing, Please Wait" done): the engine's memory and the
// guest heap's high-water, numbers only, so a load on the JSPI and on the Asyncify engine compare (an iPhone loaded a
// 468 MB save on JSPI, and its tab was closed on Asyncify, 10 December 2026).
function logLoadMemory(step) {
  const c = memoryCrumb({ module: window.Module ?? null, phase: 'in game' });
  if (!c.wasm && !c.heapTop) return;
  const mbOf = (b) => `${Math.round(b / 1048576)} MB`;
  log(`page: after ${step.replace(/ took .*$/, '')}: ${[c.wasm ? `engine memory ${mbOf(c.wasm)}` : '', c.heapTop ? `guest heap high-water ${mbOf(c.heapTop)}` : '',
    c.jsUsed ? `JavaScript heap ${mbOf(c.jsUsed)}` : ''].filter(Boolean).join(', ')}`);
}

// The snow over the picture (snow.js) stops at the game's first long job; set once the snow is mounted.
let snowBusy = () => {};
function log(text) {
  progress?.line(String(text));
  if (OPEN_FOLDER.test(String(text))) setTimeout(openFolderPressed);   // after the engine's own turn
  const stage = /^recomp: progress: (.+)$/.exec(String(text));
  const making = stage && NEW_GAME_STEP.exec(stage[1]);
  if (making && !making[2]) visit.newGame();
  if (making?.[1] === 'Creating Shortlists' && making[2]) visit.newGameDone();
  if (stage) visit.step(/ took [\d.]+ s$/.test(stage[1]) ? 'in the game' : stage[1]);   // the game's long jobs: "Loading game data"…
  if (stage) dlEnd();                                 // the game runs: the download breadcrumb has done its work
  // A save's load or a new game (the steps above): no snow over the picture from then on (snow.js).
  if (stage && (/^(Loading game data|Processing, Please Wait)/.test(stage[1]) || making)) snowBusy();
  if (stage && /^(Loading game data|Processing, Please Wait) took [\d.]+ s$/.test(stage[1])) logLoadMemory(stage[1]);
  lines.push(String(text));
  if (lines.length > 3000) lines.splice(0, lines.length - 3000);
  $('log').textContent = lines.join('\n');
}

// The bar's status: a text, or text() for one in the page's language, written again when the language changes.
let statusText = null;
function status(text) {
  statusText = typeof text === 'function' ? text : null;
  $('status').textContent = statusText ? statusText() : text;
}

// The box over the game: html, or html() for one in the page's language, drawn again when the language changes.
// on: { id: handler } for the box's buttons and links, by their ids, so that they still work when it is drawn again.
let overlayNow = null, overlayOn = {};
const aboutText = $('about');   // index.html's About and questions (for search engines), kept under every box
function drawOverlay(html, kind) {
  $('overlay').innerHTML = html ? `<div class="box ${kind}">${html}</div>` : '';
  if (aboutText) $('overlay').append(aboutText);
  $('overlay').style.display = html ? '' : 'none';
  $('tactics-touch').hidden = !TOUCH || Boolean(html);
}
function overlay(html, kind = '', on = {}) {
  overlayNow = typeof html === 'function' ? { html, kind } : null;
  overlayOn = on;
  drawOverlay(overlayNow ? html() : html, kind);
}
$('overlay').addEventListener('click', (e) => {
  const el = e.target instanceof Element ? e.target.closest('button[id], a[id]') : null;
  if (el && Object.hasOwn(overlayOn, el.id)) overlayOn[el.id](e);
});
// The box while the engine starts.
const startingBox = () => `<h1>${t('Starting the engine')}</h1><div class="row"><i class="spin"></i>${t('The first start can take a minute.')}</div>`;
onLanguage(() => {
  if (statusText) $('status').textContent = statusText();
  if (overlayNow) drawOverlay(overlayNow.html(), overlayNow.kind);
});

// For the statistics (stats.js): how many saves, older copies and data sets the user folder holds, and their size.
function folderState() {
  const FS = window.Module?.FS;
  if (!FS?.readdir) return null;
  const { saves, backups } = listSaves(FS);
  const sets = listDataSets(FS, SAVE_DIR);
  const of = (list) => ({ n: list.length, bytes: list.reduce((a, f) => a + (f.size ?? 0), 0) });
  return { saves: of(saves), older: of(backups), sets: of(sets) };
}

// The statistics: the player's answer in Settings, the question (the consent card) while there is none, and the notice to
// a signed-in account made before accounts were counted (stats.js; the account's answer: cloud.mjs statsOf).
function mountStatsChoice(info) {
  const box = $('help-stats'), input = $('help-stats-on'), card = $('consent'), notice = $('stats-notice');
  if (!box || !info.stats) return;
  const mode = info.stats.mode;
  box.hidden = false;
  let answered = false;                                // the question was answered in this visit
  const show = () => {
    input.checked = statsCounted(mode);
    if (card) card.hidden = answered || !needsChoice(mode) || !notice.hidden;
  };
  // No account answers: the browser's answer.
  const answer = (on) => {
    answered = true;
    setStatsAllowed(on, { tell: true });
    log(`page: statistics ${on ? 'allowed' : 'not allowed'}`);
    show();
    if (on) { stats?.allowed(); answersPanel?.refresh(); }   // the browser has its id now: its answers, if any
  };
  // Signed in: the account's answer, kept on the server. Off is off in this browser too.
  const answerAccount = async (on) => {
    notice.hidden = true;
    if (!on) setStatsAllowed(false);
    const ok = await account.setStats(on);
    if (!ok) toast(t('Not changed: the server did not answer. Try again in Settings, Options.'), { kind: 'bad', ms: 8000 });
    log(`page: statistics of the account ${on ? 'on' : 'off'}${ok ? '' : ': the server did not take it'}`);
    follow(account.me);
    if (on && ok) stats?.allowed();
  };
  input.onchange = () => (account.me?.user ? answerAccount(input.checked) : answer(input.checked));
  if (card) {
    $('consent-yes').onclick = () => answer(true);
    $('consent-no').onclick = () => answer(false);
  }
  // An account not told yet: told once, with OK only (Settings, Options turns them off). An earlier No in this browser
  // does not carry over to the account: the player turns them off there once more.
  const drawNotice = () => {
    $('stats-notice-text').textContent = t('Play while signed in now counts for the usage statistics, with your account: how long you play, how many saves and data sets you have, and the browser\'s language. Never your files. It shows us what to fix and improve.');
    $('stats-notice-ok').onclick = () => answerAccount(true);
    notice.hidden = false;
  };
  const follow = (me) => {
    setAccountStats(me?.user ? me.user.stats ?? null : undefined);
    const untold = Boolean(me?.user) && me.user.stats === null;
    if (untold) drawNotice(); else notice.hidden = true;
    show();
  };
  onLanguage(() => { if (!notice.hidden) drawNotice(); });
  account.onAccountChange(follow);
  account.ready.then(follow);
  follow(account.me);
}

// Download all from the move card (move.js exportFiles): the game's Saved games are not there when the game no longer
// runs at the old address, or a move failed. Zips of at most 3.5 GB (saves.js zipParts), each written from the stored
// Blobs (zip.js zipOfBlobs), so no save is read into memory whole.
async function downloadAllHere() {
  const files = await exportFiles();
  if (!files.length) { toast(t('This browser keeps no saves at this address.')); return; }
  const parts = zipParts(files), day = new Date().toISOString().slice(0, 10);
  for (let i = 0; i < parts.length; i++) {
    const zip = await zipOfBlobs(parts[i].map((f) => ({ name: f.name, blob: f.blob })));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(zip);
    a.download = `CM 01-02 saves ${day}${parts.length > 1 ? ` (${i + 1} of ${parts.length})` : ''}.zip`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 120000);
  }
  log(`page: the move card: Download all, ${files.length} files in ${parts.length} zip${parts.length > 1 ? 's' : ''}`);
}

// The move to the new address (move.js; docs/specs/2026-11-29-move-to-cm0102-app-spec.md). The old address shows the
// move card (and, four months on, only the card: the game no longer starts there); the new one, opened by Move my saves
// (?move=1), takes the saves before the game starts, so no tab of it holds the user folder meanwhile.
const MOVE_LATER_KEY = 'cm0102-move-later';
let moving = 0;                                        // the move here is writing the saves (refusedAtStart waits)
let moveShown = false;                                 // this load showed the move's result: no automatic reload (refusedAtStart)
const HOME_HINT_KEY = 'cm0102-home-hint-seen';
// An iPhone or iPad Home Screen app (navigator.standalone, which only iOS and iPadOS set): its storage is its own, apart
// from Safari's (WebKit, Safari 17.2), so Move my saves, which opens the new address in Safari, would not reach a new
// icon. Its saves go by hand: Download all to Files, Upload a save in the new icon. An installed app on Android or a
// computer shares the browser's storage, so the move reaches it.
const homeScreenApp = () => navigator.standalone === true;
// How a zip of Download all comes back: Upload a save takes its saves (and tactics), not its older copies (backups/,
// which would take the name of their save) nor its data sets (Databases/).
const zipBack = (host) => t('At {host}, upload the zip with Saved games, Upload a save…: it brings your saves. An older copy (the zip\'s folder backups) does not come with them: unzip it and upload it on its own, under a name of its own. A data set (the folder Databases) goes under Data sets.', { host });
// The line of a finished move: what moved, or that everything was there already.
const movedLine = (s) => (s.saves + s.older + s.sets + (s.tactics ?? 0) + s.other ? t('Moved: {list}.', { list: movedText(s) }) : t('Everything was there already.'));
function movedText(s) {
  const parts = [tn(s.saves, { one: '{n} save', other: '{n} saves' }), tn(s.older, { one: '{n} older copy', other: '{n} older copies' }),
    tn(s.sets, { one: '{n} data set', other: '{n} data sets' }), tn(s.tactics ?? 0, { one: '{n} tactic', other: '{n} tactics' }),
    tn(s.other, { one: '{n} other file', other: '{n} other files' })];
  return parts.filter((p, i) => i === 0 || [s.older, s.sets, s.tactics, s.other][i - 1]).join(', ');
}
async function moveStep(info) {
  const phase = movePhase(info.move, location.origin);
  if (!phase || phase === 'gone') return;
  const card = $('move-card'), to = info.move.to, host = new URL(to).host;
  const stops = new Date(`${moveDates(info.move).stops}T00:00:00Z`).toLocaleDateString(language(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  let draw = () => {};
  const show = (f) => { draw = f; card.innerHTML = f(); card.hidden = false; };
  onLanguage(() => { if (!card.hidden) card.innerHTML = draw(); });
  const on = (id, f) => { const b = card.querySelector(`#${id}`); if (b) b.onclick = f; };
  if (phase === 'new') {
    if (new URLSearchParams(location.search).get('move') !== '1') {
      // A new Home Screen icon with nothing in it yet: the saves are in the old icon, and come by hand. Said once.
      if (!homeScreenApp() || localStorage.getItem(HOME_HINT_KEY)) return;
      const what = await inventory().catch(() => null);
      if (!what || what.saves + what.older + what.sets > 0) return;
      const old = new URL(info.move.from[0]).host;
      card.dataset.now = '1';                          // at the start box, before the download into this icon (cards.js)
      show(() => `<p><b>${esc(t('Your saves from the old icon'))}</b> ${esc(t('This icon keeps its own saves, apart from the old one. In the old icon ({old}), press Download all and save the zip to Files; then here, open Saved games, Upload a save…, and choose it. Keep the old icon until your save opens here.', { old }))}</p>
        <div class="row"><button id="move-ok">${esc(t('OK'))}</button></div>`);
      on('move-ok', () => { try { localStorage.setItem(HOME_HINT_KEY, '1'); } catch { /* storage off */ } card.hidden = true; delete card.dataset.now; });
      return;
    }
    history.replaceState(null, '', '/');
    card.dataset.now = '1';                            // the move the player started: shown at once (cards.js)
    show(() => `<p><b>${esc(t('Moving your saves here'))}</b> <span id="move-progress">${esc(t('Waiting for the old address…'))}</span></p>`);
    try {
      const busy = async () => Boolean((await navigator.locks?.query?.())?.held?.some((l) => l.name === TURN));
      moving++;                                        // no automatic reload meanwhile (refusedAtStart)
      moveShown = true;                                // and none after it: the reload would lose the move's card for good
      const summary = await receiveMove({ from: info.move.from, busy,
        onProgress: ({ done, total }) => { const p = $('move-progress'); if (p) p.textContent = t('{done} of {total}', { done, total }); } })
        .finally(() => { moving--; });
      log(`page: the move: ${JSON.stringify(summary)}`);
      const kept = localStorage.getItem(LANG_KEY);
      if (kept && kept !== language()) setLanguage(kept);
      fetch('/api/stats/moved', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-cm': '1' },
        body: JSON.stringify({ saves: summary.saves, sets: summary.sets }) }).catch(() => {});
      show(() => `<p><b>${esc(t('Your saves are here now'))}</b> ${esc(movedLine(summary))}
        ${summary.failed.length ? esc(t('{n} files did not move: {names}. Try again from the old address.', { n: summary.failed.length, names: summary.failed.slice(0, 5).join(', ') })) : ''}</p>
        <div class="row"><button id="move-ok">${esc(t('OK'))}</button></div>`);
      on('move-ok', () => { card.hidden = true; });
    } catch (e) {
      log(`page: the move did not happen: ${e.message}`);
      show(() => `<p><b>${esc(t('The move did not happen'))}</b> ${esc(e.key ? t(e.key) : e.message)}</p><div class="row"><button id="move-ok">${esc(t('OK'))}</button></div>`);
      on('move-ok', () => { card.hidden = true; });
    }
    return;
  }
  // The old address.
  const goThere = () => { leaving = true; location.href = to; };
  const later = () => { try { localStorage.setItem(MOVE_LATER_KEY, String(Date.now())); } catch { /* storage off */ } card.hidden = true; };
  const movedOn = localStorage.getItem(MOVED_KEY);
  const what = await inventory().catch(() => null);
  const has = what && (what.saves + what.older + what.sets + what.tactics + what.other) > 0;
  const laterAt = Number(localStorage.getItem(MOVE_LATER_KEY) ?? 0);
  const until = phase === 'notice' ? esc(t('This address works until {date}.', { date: stops })) : esc(t('The game no longer runs at this address.'));
  const home = homeScreenApp();
  const ask = () => show(() => home ? `<p><b>${esc(t('We\'ve moved to {host}', { host }))}</b> ${esc(t('You play from a Home Screen icon. It keeps its saves apart from Safari, so they cannot move by themselves to a new icon: bring them over by hand.'))} ${until}</p>
    ${has ? `<ol class="small"><li>${esc(t('Press Download all and save the zip to Files.'))}</li>
      <li>${esc(t('In Safari, open {host} and add it to the Home Screen.', { host }))}</li>
      <li>${esc(t('Open the new icon, then Saved games, Upload a save…, and choose the zip from Files.'))}</li>
      <li>${esc(t('Load your save there once.'))}</li></ol>
      <p><b>${esc(t('Keep this icon until your save opens in the new one.'))}</b></p><p class="small">${esc(zipBack(host))}</p>`
      : `<p class="small">${esc(t('In Safari, open {host} and add it to the Home Screen.', { host }))}</p>`}
    <div class="row">${has ? `<button class="primary" id="move-download">${esc(t('Download all'))}</button>` : ''}
      ${phase === 'notice' ? `<button id="move-later">${esc(t('Later'))}</button>` : ''}</div>`
    : `<p><b>${esc(t('We\'ve moved to {host}', { host }))}</b> ${has
      ? esc(t('Your saves in this browser stay here until you move them. One click copies them to the new address, browser to browser: nothing goes through our server.'))
      : ''} ${until}</p>
    <div class="row">${has ? `<button class="primary" id="move-go">${esc(t('Move my saves'))}</button>` : `<button class="primary" id="move-there">${esc(t('Go to {host}', { host }))}</button>`}
      ${has && phase === 'moveOnly' ? `<button id="move-download">${esc(t('Download all'))}</button>` : ''}
      ${phase === 'notice' ? `<button id="move-later">${esc(t('Later'))}</button>` : ''}</div>`);
  const wire = () => {
    on('move-go', start); on('move-there', goThere); on('move-later', later);
    on('move-download', () => downloadAllHere().catch((e) => { log(`page: the move card: Download all failed: ${e.message}`); toast(t('Not downloaded: {why}', { why: e.message }), { kind: 'bad' }); }));
  };
  async function start() {
    if (running && !confirm(t('Save your game first: the move copies what is saved. Move now?'))) return;
    show(() => `<p><b>${esc(t('Moving your saves to {host}', { host }))}</b> <span id="move-progress">${esc(t('Opening the new address…'))}</span></p>`);
    try {
      const summary = await sendMove({ to,
        onProgress: ({ done, total }) => { const p = $('move-progress'); if (p) p.textContent = t('{done} of {total}', { done, total }); } });
      log(`page: the move: ${JSON.stringify(summary)}`);
      show(() => `<p><b>${esc(t('Your saves are at {host} now', { host }))}</b> ${esc(movedLine(summary))}
        ${summary.failed.length ? esc(t('{n} files did not move: {names}.', { n: summary.failed.length, names: summary.failed.slice(0, 5).join(', ') })) : esc(t('The copies here stay, until you clear this site\'s data.'))}</p>
        <div class="row"><button class="primary" id="move-there">${esc(t('Go to {host}', { host }))}</button>${summary.failed.length ? `<button id="move-go">${esc(t('Try again'))}</button>` : ''}</div>
        ${summary.failed.length ? `<div class="row"><button id="move-download">${esc(t('Download all'))}</button></div><p class="small">${esc(t('Or download them all here.'))} ${esc(zipBack(host))}</p>` : ''}`);
      wire();
    } catch (e) {
      log(`page: the move did not happen: ${e.message}`);
      show(() => `<p><b>${esc(t('The move did not happen'))}</b> ${esc(e.key ? t(e.key) : e.message)}</p>
        <div class="row"><button class="primary" id="move-go">${esc(t('Try again'))}</button><button id="move-download">${esc(t('Download all'))}</button></div>
        <p class="small">${esc(t('Or download them all here.'))} ${esc(zipBack(host))}</p>`);
      wire();
    }
  }
  // The address where the game no longer runs, and the new one that opens by itself: the card at once (cards.js); the
  // notice of a move waits for the game, as the other cards.
  if (phase === 'moveOnly') card.dataset.now = '1';
  if (movedOn && !home && phase === 'notice' && sessionStorage.getItem('cm0102-move-stay') !== '1') {
    // Moved before: the new address opens by itself, with a way to stay this once.
    card.dataset.now = '1';
    show(() => `<p><b>${esc(t('Your saves are at {host} now', { host }))}</b> ${esc(t('Opening it…'))}</p>
      <div class="row"><button id="move-stay">${esc(t('Stay here this time'))}</button><button id="move-again">${esc(t('Move again'))}</button></div>`);
    const timer = setTimeout(goThere, 4000);
    on('move-stay', () => { clearTimeout(timer); try { sessionStorage.setItem('cm0102-move-stay', '1'); } catch { /* off */ } card.hidden = true; });
    on('move-again', () => { clearTimeout(timer); delete card.dataset.now; ask(); wire(); });
  } else if (phase === 'moveOnly' || Date.now() - laterAt > 86400000) { ask(); wire(); }
  if (phase === 'moveOnly') {
    status(() => t('This address has moved to {host}', { host }));
    overlay(() => `<p>${esc(t('Move your saves with the card above, then play at {host}.', { host }))}</p>`);
    await new Promise(() => {});                      // the game does not start here any more: the card stays
  }
}

// What the user folder keeps in memory, for the log: the page holds all of it while the game runs.
function userFolderSizes(FS) {
  const sum = { saves: 0, older: 0, sets: 0, other: 0, stored: 0 };
  const walk = (dir, kind) => {
    let names = [];
    try { names = FS.readdir(dir).filter((n) => n !== '.' && n !== '..'); } catch { return; }
    for (const n of names) {
      const p = `${dir}/${n}`;
      let st;
      try { st = FS.stat(p); } catch { continue; }
      if (FS.isDir(st.mode)) walk(p, dir === SAVE_DIR && n === 'backups' ? 'older' : dir === SAVE_DIR && n === 'Databases' ? 'sets' : kind);
      else if ((() => { try { return isAway(FS.lookupPath(p).node); } catch { return false; } })()) sum.stored += st.size;  // a placeholder
      else sum[kind === 'other' && /\.sav$/i.test(n) ? 'saves' : kind] += st.size;
    }
  };
  walk(SAVE_DIR, 'other');
  const all = sum.saves + sum.older + sum.sets + sum.other;
  return `user folder in memory: ${mb(all)} (saves ${mb(sum.saves)}, older copies ${mb(sum.older)}, data sets ${mb(sum.sets)}, other ${mb(sum.other)}); in the browser's storage only: ${mb(sum.stored)}`;
}

// The browser had no memory for the page: it keeps the game files and everything of the user folder (saves, older
// copies, data sets) in memory while the game runs.
// The engine's own refusal of memory (host/web.c ensure), as the runtime logs it before it exits with 70.
const MEMORY_FATAL = /^recomp: (the browser gave no more memory: .+)$/;
let stats = null;                                    // stats.js, once files.json told the server's mode
let answersPanel = null;                               // the developer's answers (answers.js), when the server takes reports
let report = null, saveInPlay = () => null;          // Send to the developer (report.js), when the server takes reports
// title and detail: texts as english() and shown() take them; the statistics and the report get their English.
// quiet: a stop that is no error to look at (a save the game refused, endtext.js): no error report goes, and the box
// has no Send to the developer.
function fail(title, detail, { quiet = false } = {}) {
  visit.end();                                       // the page stopped and says why: not a sudden stop
  stopped = true;                                    // no game to wait for: the cards show with the error box (cards.js)
  try { cards.refresh(); } catch { /* before the cards are made: they read stopped then */ }
  const titleEn = english(title), detailEn = english(detail);
  status(() => shown(title));
  if (quiet) log(`page: ${titleEn}: ${detailEn}`);
  const last = lines.slice(-8).join('\n');
  let late = '';                                      // an out-of-memory box's one more line, which comes after the box
  const tell = () => { if (!quiet) stats?.report(`${titleEn}: ${detailEn}`, lines.slice(-60), 'fail'); };
  // The memory of a tab is only given back for sure when the tab is closed (a page that loaded again in the same tab
  // once kept the game before it: letEngineGo), so that is the first thing to try.
  // The engine's own refusal in mid-game names no browser error ("the browser gave no more memory", host/web.c ensure):
  // it is out of memory all the same (review C110).
  const outOfMemory = OUT_OF_MEMORY.test(detailEn) || /the browser gave no more memory/.test(detailEn);
  // The app on the home screen: a new window opens in the system's browser, whose storage is not the app's (an iPhone:
  // Safari, with none of the app's saves), so there is no Open in a new tab there, and the advice is to close the app
  // (review C109).
  const inApp = isStandalone();
  // A load that never starts the engine keeps the copy fresh too: once no save is being stored (review C118: a box
  // can come while the user folder is on its way to the browser's storage), and without the engine's 52 MB after an
  // out-of-memory box (the page loads again or hops next; the next good load fetches it).
  keepCopyWhenQuiet({ after: 0, withEngine: !outOfMemory });
  // For the report: how much the browser still gives, and how many times the page was loaded in this tab. Asked in a
  // Worker that is ended at once (review C113), and logged before the report is sent, so that it carries the line
  // (review C112): the report of an out-of-memory box waits for the Worker's answer, 2 s at most.
  if (outOfMemory) {
    largestMemoryNow().catch(() => ({ mb: null })).then((r) => {
      const line = (`page: out of memory: the largest memory the browser still gives is ${r.mb === null ? 'not known (no Worker answered)' : `${r.mb} MB`} (asked: ${PROBE_MB.join(', ')}); load ${tabLoads || '?'} of the page in this tab${inApp ? ', in the app on the home screen' : ''}`);
      log(line);
      // Into the box too, which was drawn before the answer came: a screenshot of the box then carries the line (the
      // owner's iPhone, 12 December 2026). Only the line's own element gets its text: the box is not made anew, so
      // the button the player has tabbed to keeps the keyboard. A later redraw (another language) has it from `late`.
      late = line;
      const el = overlayNow === shownBox ? document.getElementById('fail-late') : null;
      if (el) { el.textContent = line; el.hidden = false; }
      tell();
    });
  } else tell();
  const memory = () => (outOfMemory ? `<p>${t('The browser ran out of memory for the game.')} ${
    t('{close}: loading the page again in this same tab does not give its memory back.', { close: `<b>${inApp ? t('Close the app and open it again') : t('Close this tab and open the game in a new one')}</b>` })} ${
    t('If it happens again, close the other tabs of this site, or quit the browser and open it again.')} ${t('Your saves stay in this browser.')}</p>` : '');
  overlay(() => `<h1>${esc(shown(title))}</h1><p>${esc(shown(detail))}</p>${memory()}${last ? `<pre class="small" style="white-space:pre-wrap;margin:0 0 14px">${esc(last)}</pre>` : ''}${
    outOfMemory ? `<pre class="small" id="fail-late" style="white-space:pre-wrap;margin:-8px 0 14px"${late ? '' : ' hidden'}>${esc(late)}</pre>` : ''}
    <div class="row">${outOfMemory && !inApp ? `<button class="primary" id="fail-newtab">${t('Open in a new tab')}</button>` : ''}<button${outOfMemory && !inApp ? '' : ' class="primary"'} id="fail-again">${t('Start again')}</button>${report && !quiet ? `<button id="fail-report">${t('Send to the developer')}</button>` : ''}<span class="small">${t('Your saves stay in this browser.')}</span></div>`, 'error', {
    'fail-report': () => report?.open({ message: `${titleEn}: ${detailEn}`, shown: () => `${shown(title)}: ${shown(detail)}`, where: 'the error box' }),
    // Out of memory: the game in a new tab, from the click. A tab that window.open makes runs in this tab's process in
    // WebKit, noopener or not (measured; the owner's iPhone: the new tab was refused the same way), so the new tab
    // goes through the hop where the site has one. This tab then hands the game over as it does when another tab asks
    // for it (stopHere): the user folder goes to the browser's storage, the turn is let go, and its box says that
    // the game moved. The new tab waits a moment for the turn (myTurn); after a long store it offers Play here.
    'fail-newtab': () => {
      if (inApp) return;
      log('page: out of memory: the game opens in a new tab');
      window.open(hopAddress() ?? withBack(withInvite(location.href, pendingInvite(tabStorage)), wayBack(tabStorage)), '_blank', 'noopener');
      stopHere(true);
    },
    // The way on: the page loads again, after the user folder went to the browser's storage.
    'fail-again': () => {
      running = false; leaving = true;
      // Out of memory: through the hop, for a fresh process (a reload keeps the old one), where the site has one.
      const go = () => { if (!(outOfMemory && hopNow('Start again, out of memory'))) location.reload(); };
      storeEverything().then(() => letEngineGo()).then(go, go);
      setTimeout(go, 15000);                             // a storage that does not answer
    },
  });
  const shownBox = overlayNow;                          // this box, for the line that comes after it (above)
}

// The game's own fatal box, the last one before an exit: the runtime logs it (waits.c: "recomp: message box from
// <caller>: Error: v3.9.68 <source>..cpp <line>"), and the game then exits with -1. The player saw that box; the error
// box of the page and its report name it, so the check that failed can be found. A player's save that would not load
// gave only "The game ended with code -1" (14 November 2026).
function fatalBox() {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = /^recomp: message box from (0x[0-9a-f]+): Error: (.+)$/.exec(lines[i]);
    if (m) return { site: m[1], text: m[2] };
  }
  return null;
}

// The stack of an error, in the log: for a stop of the engine it names the game's functions (the build keeps their
// names, web/web.cmake --profiling-funcs: f_<address> is the original's function at that address), so the error
// report says where the game was. Chrome keeps 10 frames of a stack unless told more; the game's own frames are many.
const STACK_LINES = 30;
try { Error.stackTraceLimit = STACK_LINES; } catch { /* not Chrome: the browser keeps its own number */ }
function logStack(e) {
  const lines = String(e?.stack ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const l of lines.slice(0, STACK_LINES)) log(`page: at ${l.replace(/^at /, '')}`);
}

addEventListener('error', (e) => { log(`page: ${e.message}`); logStack(e.error); });
// Safari's and an iPhone's stacks hold no message ("start@…/loader.js:1100:17"), so the message goes first.
const errorText = (err) => { const m = err?.message ? `${err.name ?? 'Error'}: ${err.message}` : String(err); return err?.stack && !err.stack.includes(m) ? `${m}\n${err.stack}` : err?.stack ?? m; };
addEventListener('unhandledrejection', (e) => log(`page: ${errorText(e.reason)}`));

// ---- Before the engine: the listeners that must run ahead of SDL's, and the layout. ----

let running = false, leaving = false, stopped = false;
// One tab at a time (myTurn, below): another tab took the game. turnGone at once, handedOver after this tab's last store;
// from then on nothing of this tab writes the browser's storage.
let turnGone = false, handedOver = false;
let keyboard = null;
// The keys of a tab list (WAI-ARIA tabs): Left and Right go to the tab before or after, Home and End to the first and the
// last, among the tabs offered (one whose section is hidden is not). On the window before guardKeys, whose listener stops
// every key of an open dialog there, so that the game gets none of them.
function savesTabKeys(e) {
  const onDialog = e.target === $('saves');          // the dialog itself has the focus when it opens (modal.js): no tab is outlined
  const list = onDialog ? $('saves').querySelector('.tabs') : e.target instanceof Element ? e.target.closest('#saves .tabs') : null;
  if (!list) return;
  const tabs = [...list.querySelectorAll('[data-tab]')].filter((b) => getComputedStyle(b).display !== 'none');
  const at = onDialog ? tabs.findIndex((b) => b.getAttribute('aria-selected') === 'true') : tabs.indexOf(e.target.closest('[data-tab]'));
  const to = at < 0 ? undefined : { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  const b = tabs[(to + tabs.length) % tabs.length];
  showSavesTab(b.dataset.tab);
  if (!onDialog) b.focus();
}
addEventListener('keydown', savesTabKeys, true);
guardKeys();
guardLeave(() => (running || storing) && !leaving);
const canvas = $('canvas');
const layout = mountLayout({ app: $('app'), bar: $('bar'), stage: $('stage'), canvas, chip: $('type-chip'), isTouch: TOUCH });
// The Right click button (touch devices): the next tap on the game is a click of the right button. A long press does
// the same, but a finger that wanders turns it into a drag, and on the tactics board a drag moves the player.
const setRightButton = (on) => $('right-click').setAttribute('aria-pressed', String(on));
// A pinch zooms the picture (touch.js): a feature in early access (features.js 'pinch-zoom'); featureAccess is defined
// with the account below, before any touch can come.
const placementStatus = $('placement-status');
const placementMarker = $('placement-marker');
const placementMove = $('placement-move');
const placementRun = $('placement-run');
const placementCancel = $('placement-cancel');
function showPlacement(button, source) {
  placementMove.setAttribute('aria-pressed', String(button === 0));
  placementRun.setAttribute('aria-pressed', String(button === 2));
  placementCancel.hidden = button === null;
  placementMarker.hidden = !source;
  placementStatus.textContent = t(button === null ? 'Tactics: drag, or choose Move or Run.'
    : source ? 'Tap the destination.' : 'Tap the player or starting position.');
  if (source) {
    const stage = $('stage').getBoundingClientRect();
    placementMarker.style.left = `${source.x - stage.left}px`;
    placementMarker.style.top = `${source.y - stage.top}px`;
  }
}
const touch = mountTouch({ canvas, stage: $('stage'), fx: $('fx'), pictureWidth: () => layout.picture.w, onFirstTouch: resumeAudio, onTap: (x, y) => keyboard?.onTap(x, y),
  onRightUsed: () => setRightButton(false), onPlacement: showPlacement, zoom: () => featureAccess('pinch-zoom').state !== 'locked' && pinchOn() });
placementMove.onclick = () => touch.armPlacement(0);
placementRun.onclick = () => touch.armPlacement(2);
placementCancel.onclick = () => touch.cancelPlacement();
// Phone navigation dispatches to the existing actions. No new save, editor or engine code.
const phoneApp = $('app');
const phoneNav = $('phone-nav');
const phoneMenu = $('phone-menu');
const phoneGroups = $('phone-menu-groups');
const phoneTactics = $('phone-tactics');
const phoneGame = $('phone-game');
const phoneSquad = $('phone-squad');
const phoneSaves = $('phone-saves');
const tacticsDock = $('tactics-touch');
const narrowPhone = matchMedia('(orientation: portrait) and (max-width: 600px), (orientation: landscape) and (max-height: 520px) and (max-width: 950px)');
let inPhoneGame = false, tacticsOpen = false;
const availablePhoneAction = (id) => { const b = $(id); return b && !b.hidden && !b.disabled && !b.closest('[hidden]'); };
function reconcilePhone() {
  const phone = TOUCH && narrowPhone.matches && inPhoneGame;
  phoneApp.classList.toggle('phone-mode', phone);
  phoneNav.hidden = !phone;
  tacticsDock.hidden = !TOUCH || !inPhoneGame || (phone && !tacticsOpen);
  phoneTactics.setAttribute('aria-expanded', String(phone && tacticsOpen));
  phoneGame.setAttribute('aria-pressed', String(!tacticsOpen));
  phoneSquad.hidden = !availablePhoneAction('editor-open');
  phoneSaves.hidden = !availablePhoneAction('saves-open');
  if (!phone && phoneMenu.open) phoneMenu.close();
}
function setPhoneTactics(on) {
  if (!on) touch.cancelPlacement();
  tacticsOpen = on;
  reconcilePhone();
}
function phoneAction(id) {
  if (!availablePhoneAction(id)) return;
  setPhoneTactics(false);
  if (phoneMenu.open) phoneMenu.close();
  $(id).click();
}
phoneGame.onclick = () => setPhoneTactics(false);
phoneTactics.onclick = () => setPhoneTactics(!tacticsOpen);
phoneSquad.onclick = () => phoneAction('editor-open');
phoneSaves.onclick = () => phoneAction('saves-open');
$('phone-menu-close').onclick = () => phoneMenu.close();
$('phone-more').onclick = () => {
  setPhoneTactics(false);
  phoneGroups.replaceChildren();
  const groups = [
    ['Play', [['kbd-open', 'Keyboard'], ['right-click', 'Right click'], ['zoom', 'Zoom'], ['fullscreen', 'Full screen'], ['online-open', 'Online']]],
    ['Club', [['states-open', 'Save states'], ['cloud-status', 'Cloud saves'], ['coach-open', 'Assistant'], ['editor-open', 'Squad Hub']]],
    ['Settings & help', [['settings-open', 'Settings'], ['help-open', 'Help'], ['account-open', 'Account'], ['update', 'New version'], ['coffee-open', 'Support the developer']]],
  ];
  const included = new Set(['editor-open', 'saves-open', 'bar-fold']);
  function addGroup(heading, items) {
    const active = items.filter(([id]) => availablePhoneAction(id));
    if (!active.length) return;
    const section = document.createElement('section');
    section.className = 'phone-group';
    const title = document.createElement('h3'); title.textContent = heading;
    const list = document.createElement('div'); list.className = 'phone-group-actions';
    for (const [id, label] of active) {
      const b = document.createElement('button'); b.type = 'button';
      b.textContent = $(id).getAttribute('aria-label') || $(id).textContent.trim() || label;
      b.onclick = () => phoneAction(id);
      list.append(b);
    }
    section.append(title, list); phoneGroups.append(section);
  }
  for (const [heading, items] of groups) {
    for (const [id] of items) included.add(id);
    addGroup(heading, items);
  }
  addGroup('More', [...$('bar').querySelectorAll('button[id], a[id]')].filter(b => !included.has(b.id))
    .map(b => [b.id, b.getAttribute('aria-label') || b.textContent.trim() || 'Open']));
  phoneMenu.showModal();
};
narrowPhone.addEventListener('change', () => { setPhoneTactics(false); });
new MutationObserver(reconcilePhone).observe($('bar'), { subtree: true, attributes: true, attributeFilter: ['hidden', 'disabled'] });
const syncPhoneGame = () => {
  inPhoneGame = $('overlay').style.display === 'none' || $('overlay').hidden;
  if (!inPhoneGame) setPhoneTactics(false);
  else reconcilePhone();
};
new MutationObserver(syncPhoneGame).observe($('overlay'), { attributes: true, attributeFilter: ['style', 'hidden'] });
syncPhoneGame();

addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !placementCancel.hidden) {
    touch.cancelPlacement();
    event.preventDefault();
    event.stopImmediatePropagation();
  }
}, true);
// A new size of the page (the keyboard, turning the phone, full screen): the whole picture again.
// Only a real change of size: a browser may send a resize with the same size (a bar shown again).
let pageSize = `${innerWidth}x${innerHeight}x${window.visualViewport?.height ?? 0}`;
const sizeChanged = () => {
  const now = `${innerWidth}x${innerHeight}x${window.visualViewport?.height ?? 0}`;
  if (now !== pageSize) { pageSize = now; touch.resetZoom(); }
};
addEventListener('resize', sizeChanged);
window.visualViewport?.addEventListener('resize', sizeChanged);
$('right-click').onclick = () => {
  const on = !touch.rightArmed;
  touch.armRight(on);
  setRightButton(on);
  if (on) toast(t('Tap the game: that tap is a right click'), { ms: 2500 });
};
// ?busyrest=0 and ?soundrest=0 in the address: the busy sign never rests, the sound's node stays on its output, as
// before (to compare, docs/research/idle-memory-growth.md).
const busy = mountBusy($('busy'));
calmNumberWheel();
fitBar($('bar'), $('app'));                            // icons only when the buttons do not fit in one row

function resumeAudio() {
  const ctx = window.Module?.SDL2?.audioContext;
  if (ctx && ctx.state === 'suspended') ctx.resume();
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());      // the game uses the right button
mountMacRightButton({ canvas });                     // a Mac: Control and a click (or a drag) is the right button's
// A click of a real mouse gives the keys to the game. Not a click that touch.js made, and not while the on-screen
// keyboard's field has the focus: taking the focus from it would close the keyboard at every tap.
canvas.addEventListener('mousedown', (e) => {
  if (e.isTrusted && document.activeElement !== $('kbd')) canvas.focus({ preventScroll: true });
  resumeAudio();
});

// The page's own buttons: after one is used, the keys belong to the game again.
// Not while the tour's card is up: Help's "Show the tour" closes Help, whose close event comes after the card took the focus.
const backToGame = () => { if (!document.querySelector('dialog[open]') && document.activeElement !== $('kbd') && !$('tour')) canvas.focus({ preventScroll: true }); };
$('bar').addEventListener('click', (e) => { if (e.target.closest('button') && !e.target.closest('#kbd-open')) setTimeout(backToGame); });
for (const d of document.querySelectorAll('dialog')) d.addEventListener('close', backToGame);
$('help-open').onclick = () => openModal($('help'));
// Saved games in tabs (index.html): Saves, Tactics, Databases. The tab chosen stays for the visit.
function showSavesTab(tab) {
  const d = $('saves');
  d.dataset.tab = tab;
  for (const b of d.querySelectorAll('.tabs [data-tab]')) {
    b.setAttribute('aria-selected', String(b.dataset.tab === tab));
    b.tabIndex = b.dataset.tab === tab ? 0 : -1;       // one stop in the Tab order; the arrows go between the tabs
  }
}
showSavesTab('saves');
$('saves-open').addEventListener('click', () => showSavesTab('saves'));     // Saved games opens on the saves
$('saves').querySelector('.tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) showSavesTab(b.dataset.tab); });


// ---- The account and the cloud saves (account.js). ----

const account = mountAccount({ log, toast, isRunning: () => running, isStandalone, leave: () => { leaving = true; } });
// After Christmas (christmas.mjs): the prize's warm line, once in this browser for the account (every time while an admin
// pretends), at the page's start: never over a game in play. Account shows it with the saves to download.
account.ready?.then((me) => {
  const k = me?.user?.kept;
  if (!k?.christmas || !k.until || running || me.user.paying) return;      // never to a paying player
  const key = `cm0102-christmas-end:${accountTag(me.user.email)}`;
  try { if (!me.pretend && localStorage.getItem(key)) return; if (!me.pretend) localStorage.setItem(key, '1'); } catch { /* shown again next time */ }
  const date = new Date(k.until).toLocaleDateString(language() === 'en' ? undefined : language(), { dateStyle: 'medium', timeZone: 'UTC' });
  toast(t('Hope you enjoyed Christmas as a Club Legend. Your cloud saves stay until {date}: download them, or keep them with a membership.', { date }), { ms: 12000 });
}).catch(() => {});
// A feature of features.js: its early-access state, its badge and its locked line (early.js).
const featureAccess = (key) => {
  const state = earlyState(account.me, key);
  return { state, badge: state === 'early' ? ` ${badgeHtml()}` : '',
    locked: state === 'locked' ? lockedHtml(account.me.early.features[key], { signedIn: Boolean(account.me?.user), offer: account.me?.offer ?? null }) : '' };
};
// Settings (settings.js): the gear opens it on Options; the Account button (account.js) on Account. The game's options
// there are a feature in early access (features.js 'game-options').
// The game's options the player chose (gameoptions.js): in the account when signed in, else in this browser.
const optionStore = createOptionStore({ me: () => account.me, save: (o) => account.setOptions(o), log });
// Backgrounds (backgrounds.js): the game's, a set of the admin's, or a Club Legend's own pictures; written before the start.
const backgrounds = mountBackgrounds({ me: () => account.me, access: () => featureAccess('backgrounds'), log,
  signIn: () => account.open(), joining: () => account.waitForLegend(), onApplied: restartForPictures });
account.onAccountChange(() => backgrounds.sync());
// Apply in Settings, Backgrounds with the game running: the game reads its pictures once, at its start, so the page
// offers to restart it (Restart Game's path: the saves stored first). No: from the next start, as the tab says.
function restartForPictures() {
  const M = window.Module;
  if (!running || typeof M?.rtRestart !== 'function') return;
  // An engine without rt_web_in_game (before Play) cannot say: it asks as for a game in play.
  const inGame = typeof M._rt_web_in_game === 'function' ? M._rt_web_in_game() : true;
  if (!confirm(inGame ? t('Restart the game now to show the new pictures? The game in play closes: what you did since your last save is lost.')
    : t('Restart the game now to show the new pictures?'))) return;
  log('page: backgrounds: restart to show the new pictures');
  $('account').close();
  M.rtRestart();
}
const settings = mountSettings({ module: () => window.Module, running: () => running, log, onPageKey, onAccount: () => account.refresh(),
  access: (key = 'game-options') => featureAccess(key), joining: () => account.waitForLegend(),
  onOption: (name, value) => optionStore.keep({ [name]: value }), onBackgrounds: () => backgrounds.show() });
let onlineUi = null;                                  // the Online panel (onlineui.js), once the server names a lobby
account.onAccountChange(() => settings.refresh());
// Help's row of the pinch (index.html #help-pinch) and its option in Settings, Options (#pinch-option, a touch screen
// only): the gesture, its badge, or the locked line in its place.
function drawPinchHelp() {
  const a = featureAccess('pinch-zoom'), locked = a.state === 'locked';
  $('help-pinch-text').hidden = locked;
  $('help-pinch-badge').innerHTML = locked ? '' : a.badge;
  $('help-pinch-locked').hidden = !locked;
  $('help-pinch-locked').innerHTML = a.locked;
  $('pinch-option').hidden = !TOUCH;
  $('pinch-on').closest('p').hidden = locked;
  $('pinch-on').checked = pinchOn();
  $('pinch-option-badge').innerHTML = locked ? '' : a.badge;
  $('pinch-option-locked').hidden = !locked;
  $('pinch-option-locked').innerHTML = a.locked;
  if (locked || !pinchOn()) touch.resetZoom();
}
for (const [id, close] of [['help-pinch-locked', () => $('help').close()], ['pinch-option-locked', () => $('account').close()]]) {
  $(id).addEventListener('click', (e) => {
    if (e.target.closest('[data-early-signin]')) { close(); account.open(); }
    else if (e.target.closest('.early-join')) account.waitForLegend();
  });
}
$('pinch-on').addEventListener('change', () => {
  try { localStorage.setItem(PINCH_KEY, $('pinch-on').checked ? '1' : '0'); } catch { /* storage off: this visit only */ }
  pinchOff = !$('pinch-on').checked;
  drawPinchHelp();
});
drawPinchHelp();
account.ready.then(drawPinchHelp);                       // the first answer of /api/me (its early days)
account.onAccountChange(drawPinchHelp);
$('help').addEventListener('toggle', () => { if ($('help').open) drawPinchHelp(); });
onLanguage(drawPinchHelp);
$('settings-open').onclick = () => settings.open('options');
$('help-account').onclick = () => { $('help').close(); account.open(); };
$('help-settings').onclick = () => { $('help').close(); settings.open('options'); };
$('help-colours-go').onclick = () => { $('help').close(); settings.openColours(); };
mountDraw({ account, toast, log });                     // the monthly draw (drawui.js)
account.ready.then((me) => { $('help-cloud').hidden = !me?.auth; });
// The Scout (scout.js): whether this browser's account is a member, kept from each answer of /api/me, so a member
// offline keeps the whole Scout.
const MEMBER_KEY = 'cm0102-member';
const keptMember = () => { try { return localStorage.getItem(MEMBER_KEY); } catch { return null; } };
const keepMember = (me) => { const k = keptAccess(me); if (k) try { localStorage.setItem(MEMBER_KEY, k); } catch { /* not kept */ } };
account.ready.then(keepMember);
account.onAccountChange(keepMember);
let cloud = null, cloudBehind = false, watcher = null, setSync = null, tacticSync = null;
// The year ledger (yearbook.js, mounted once the game runs) and whether it syncs with the account's (Cloud Saves).
// ledgerAt: the account the ledger is for (its id, null signed out) and whether it syncs, kept until the ledger mounts.
let yearLedger = null, ledgerAt = { id: null, cloud: false };
// Through accountGate (yearbook.js): only the account signed in now (account.me), never one read before a wait (review C99).
const ledgerAccount = accountGate({ current: () => account.me?.user?.id ?? null,
  apply: (id, cloud) => { ledgerAt = { id, cloud }; yearLedger?.setAccount(id, { cloud }); } });
// Another account (or a sign-out): its own ledger at once, nothing of the one before sent anywhere (yearbook.js); the
// cloud's start (startCloud) turns its sync on when it has Cloud Saves.
account.onAccountChange((me) => { const id = me?.user?.id ?? null; if (id !== ledgerAt.id || !me?.user?.cloud) ledgerAccount(id, false); });
// The release of the engine this page loaded (files.json game, at the start): fixed for the tab's life. The cloud sync
// names it on each call, and a server of another release (a promote while this tab stayed open) pauses it (account.js).
let tabGameSet = () => {};
const tabGame = new Promise((resolve) => { tabGameSet = resolve; });

// The sync of the account's saves, when it has cloud saves. replace: the saves of the cloud may replace the ones here
// (before the game runs). Resolves to the jobs done, or null.
async function startCloud(FS, { replace, onStep }) {
  await account.ready;
  const me = account.me;                         // as now: a sign-in since the page opened counts
  cloud?.stop();
  cloud = null;
  setSync?.stop();
  setSync = null;
  tacticSync?.stop();
  tacticSync = null;
  account.setCloud(null);
  ledgerAccount(me?.user?.id, false);
  if (!me?.user?.cloud) return null;
  if (typeof CompressionStream !== 'function') { log('page: no CompressionStream in this browser: no cloud saves'); return null; }
  // holdBig: a large save waits its 10 minutes only where a page left keeps running (not an iPhone, iPad or Android).
  cloud = createCloudSync({ FS, sync, log, toast, account: me.user.email, onWrote: () => watcher?.rebase(),
    holdBig: !(appleMobile() || /Android/.test(navigator.userAgent)), game: await tabGame, unreadable: unreadableSaves });
  account.setCloud(cloud);
  cloud.onChange(drawBehind);
  cloud.onChange(drawElsewhere);
  cloud.onChange(drawPaused);
  setSync = createSetSync({ FS, root: SAVE_DIR, sync, log, toast, account: me.user.email });   // runs once the game is up
  tacticSync = createTacticSync({ FS, sync, log, account: me.user.email });
  tacticSync.run();                                     // the tactics of the other devices, before the game lists them
  const jobs = await cloud.run({ replace, onStep, signal: onStep?.signal });
  cloudBehind = jobs === null || jobs.failed.length > 0 || jobs.held?.length > 0;
  const came = jobs?.filter((j) => j.do === 'down' && !jobs.failed.includes(j.name)).length ?? 0;
  ledgerAccount(me.user.id, true);                       // the year ledger syncs with the account's (yearbook.js)
  if (jobs === null && !onStep?.signal?.aborted) toast(t('The cloud was not reached: the saves here are used, and go up later'), { kind: 'bad', ms: 7000 });
  else if (jobs?.failed.length) toast(notYet(jobs.failed), { kind: 'bad', ms: 7000 });
  else if (came) toast(tn(came, { one: '{n} saved game came from the cloud', other: '{n} saved games came from the cloud' }));
  return jobs;
}

// The saves that the cloud did not take this time (the server or its store failed them): they go at the next sync.
const notYet = (names) => (names.length === 1
  ? t('{name} is not in the cloud yet: the cloud did not take it this time. It goes up in a minute.', { name: names[0] })
  : tn(names.length, { one: '{n} save is not in the cloud yet: the cloud did not take it this time. It goes up in a minute.',
    other: '{n} saves are not in the cloud yet: the cloud did not take them this time. They go up in a minute.' }));

// After a save: up to the cloud. A sync that failed (no connection) or left a save behind is tried again each minute,
// and so is one that held a large save back (account.js, BIG_EVERY_MS: at most every 10 minutes). force: the tab is
// left, so a held save goes now.
let heldSaid = false;
function cloudAfterSave(quiet = false, force = false) {
  if (!cloud || cloud.stopped) return;
  drawBehind();
  cloud.run({ replace: false, force }).then((jobs) => {
    cloudBehind = jobs === null || jobs.failed.length > 0 || jobs.held?.length > 0;
    if (jobs === null) { if (!quiet) toast(t('Not in the cloud yet: no connection. It goes up later.'), { kind: 'bad', ms: 6000 }); }
    else if (jobs.failed.length) { if (!quiet) toast(notYet(jobs.failed), { kind: 'bad', ms: 6000 }); }
    else if (jobs.some((j) => j.do !== 'down')) toast(t('Saved to the cloud'));
    else if (jobs.held?.length && !quiet && !heldSaid) {
      heldSaid = true;
      toast(t('{name} goes to the cloud within 10 minutes: a large save goes up at most every 10 minutes, and when you leave this tab.', { name: jobs.held[0] }), { ms: 9000 });
    }
  });
}
setInterval(() => { if (cloudBehind && running) cloudAfterSave(true); }, 60000);   // the try again says nothing till it works
// Back on the page: what is behind goes at once, not at the next minute. Where leaving stopped the page and its upload
// (an iPhone, an iPad, an Android phone), the player is also told it is not in the cloud yet; a computer kept sending.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !running || !cloud || cloud.stopped) return;
  const names = cloud.behind();
  if (names.length && (appleMobile() || /Android/.test(navigator.userAgent))) toast(behindText(names), { kind: 'bad', ms: 9000 });
  if (cloudBehind || names.length) cloudAfterSave(true);
});

// The bar's "Not in the cloud yet" (docs/research/2026-12-06-cloud-save-copies.md): while the last version of a save
// is only in this browser, so the player does not go on with an older copy on another device. It shows after a few
// seconds (a small save is in the cloud by then) and goes as soon as all are up; its click opens Saved games.
const behindText = (names) => (names.length === 1
  ? t('{name} is not in the cloud yet. Keep this page open until it says Saved to the cloud before you play on another device.', { name: names[0] })
  : tn(names.length, { one: '{n} save is not in the cloud yet. Keep this page open until it says Saved to the cloud before you play on another device.',
    other: '{n} saves are not in the cloud yet. Keep this page open until it says Saved to the cloud before you play on another device.' }));
// The bar has one cloud note for the three states (the owner, 16 December 2026: one place): Reload to sync (the sync is
// paused), Not in the cloud yet, On another device. It opens Saved games, which tells each state in its own line.
const cloudBar = { paused: null, behind: [], behindShown: false, elsewhere: [] };
function drawCloudBar() {
  const el = $('cloud-status');
  const lines = [];
  if (cloudBar.paused) lines.push(['reload', t('Reload to sync'), pausedText(cloudBar.paused)]);
  if (cloudBar.behind.length && cloudBar.behindShown) lines.push(['behind', t('Not in the cloud yet'), behindText(cloudBar.behind)]);
  if (cloudBar.elsewhere.length) lines.push(['elsewhere', t('On another device'), cloudBar.elsewhere.map(elsewhereText).join('\n')]);
  el.hidden = !lines.length;
  if (!lines.length) return;
  el.dataset.state = lines[0][0];
  $('cloud-status-label').textContent = lines[0][1];
  el.title = lines.map((x) => x[2]).join('\n');
  el.setAttribute('aria-label', el.title);
}
let behindTimer = null;
function drawBehind() {
  const names = cloud && !cloud.stopped ? cloud.behind() : [];
  cloudBar.behind = names;
  const box = $('saves-behind');
  box.hidden = !names.length;
  box.innerHTML = names.length ? `<p>${esc(behindText(names))}</p>` : '';
  if (!names.length) { clearTimeout(behindTimer); behindTimer = null; cloudBar.behindShown = false; drawCloudBar(); return; }
  if (!cloudBar.behindShown && !behindTimer) behindTimer = setTimeout(() => { behindTimer = null; if (cloud?.behind().length) { cloudBar.behindShown = true; drawCloudBar(); } }, 4000);
  drawCloudBar();
}
// While the sync is paused the button reloads in one click (as the old Reload to sync did; the page asks first if the game runs);
// the other states open Saved games.
$('cloud-status').addEventListener('click', () => (cloudBar.paused ? reloadForSync() : $('saves-open').click()));
onLanguage(drawBehind);
// The preview site for a player it is not for (files.json 403, preview.js): its box in place of the game, with Sign in;
// once the account is one it is for (a Club Legend, or an admin while the preview is the owner's beta), the page starts
// again. Only then: a Club Legend on an admins-only preview stays at the box, with no reload.
function showPreviewGate(answer) {
  const admins = answer.for === 'admins';
  log(`page: the preview is for ${admins ? 'admins' : 'Club Legends'} (${answer.signedIn ? 'this account is not one' : 'signed out'})`);
  status(() => (admins ? t('This is a test version of the site, for admins only.') : t('This is the preview of the next update, for Club Legends.')));
  overlay(() => previewGateHtml(answer), '', { 'preview-signin': () => account.open() });
  account.onAccountChange((me) => { if (admins ? me?.user?.admin : me?.early?.legend) location.reload(); });
}
// Settings, Account: the preview of the next update while one runs (preview.js, features.js 'preview').
function drawPreviewOffer() {
  const box = $('account-preview');
  box.innerHTML = previewOfferHtml(account.me);
  box.hidden = !box.innerHTML;
}
$('account-preview').addEventListener('click', (e) => {
  if (e.target.closest('[data-early-signin]')) account.open();
  else if (e.target.closest('.early-join')) account.waitForLegend();
});
account.ready.then(drawPreviewOffer);
account.onAccountChange(drawPreviewOffer);
onLanguage(drawPreviewOffer);
// The cloud sync paused for a reload (account.js paused): the site runs another release than the one this page loaded.
// The bar's button and a line in Saved games, each with Reload; the saves here go on as they are (play, save, load,
// Download), and what is not in the cloud goes after the reload. A toast once.
const pausedText = (p) => t('The site now runs another version of the game ({release}) than this page. Cloud sync is paused until you reload the page. Your saves here are safe and still work, and they go to the cloud after the reload.', { release: p.game ?? '?' });
let pausedToast = false;
function drawPaused() {
  const p = cloud && !cloud.stopped ? cloud.paused : null;
  const box = $('saves-reload');
  cloudBar.paused = p;
  drawCloudBar();
  box.hidden = !p;
  if (!p) return;
  box.innerHTML = `<p>${esc(pausedText(p))}</p><div class="row"><button class="primary" data-reload>${esc(t('Reload'))}</button></div>`;
  if (!pausedToast) { pausedToast = true; toast(pausedText(p), { kind: 'bad', ms: 12000 }); }
}
function reloadForSync() {
  if (running && !confirm(t('Reload the page now? The game in play closes: what you did since your last save is lost.'))) return;
  log('page: reloaded for the cloud sync (the site runs another release)');
  leaving = true;
  location.reload();
}
$('saves-reload').addEventListener('click', (e) => { if (e.target.closest('[data-reload]')) reloadForSync(); });
onLanguage(drawPaused);
account.onAccountChange(drawPaused);
// A save another device of the account closed with, not in the cloud yet (its note, account.js leaveNotes and
// elsewhere): one quiet warning in the bar and in Saved games, which blocks nothing. It goes once that version is in the
// cloud. Not early access (the owner's choice): every player with Cloud Saves sees it.
const elsewhereText = (n) => t("{name} on {device} isn't in the cloud yet. Open the game there to finish uploading it.", { name: n.name, device: n.deviceName });
// A cloud save of a newer release, made on the preview (account.js newer): it stays in the cloud until this site gets
// that release, and the game here never opens it.
// A withdrawn preview's save (review C29) never comes here: its Download is the way to keep it.
const newerText = (n) => (n.withdrawn
  ? t('{name} was made on the preview ({release}), which has ended. The game here cannot open it: download it to keep it as a file.', { name: n.name, release: n.game })
  : t('{name} was made on the preview ({release}). It stays in the cloud and comes here when this site gets that update.', { name: n.name, release: n.game }));
let newerShown = [];                                 // the held saves drawn in Saved games, for their Download
function drawElsewhere() {
  const newer = cloud && !cloud.stopped ? cloud.newer() : [];
  const notes = cloud && !cloud.stopped ? cloud.elsewhere() : [];
  const box = $('saves-elsewhere');
  cloudBar.elsewhere = notes;
  drawCloudBar();
  box.hidden = !notes.length && !newer.length;
  box.innerHTML = [...notes.map((n) => `<p>${esc(elsewhereText(n))}</p>`), ...newer.map((n, i) => `<p data-newer>${esc(newerText(n))} <button class="small" data-newer-download="${i}">${esc(t('Download'))}</button></p>`)].join('');
  newerShown = newer;
}
$('saves-open').addEventListener('click', () => { drawElsewhere(); drawBehind(); });
$('saves-elsewhere').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-newer-download]');
  const n = b && newerShown[Number(b.dataset.newerDownload)];
  if (!n) return;
  b.disabled = true;
  try { log(`page: a save of the preview (${n.game}) downloaded: ${n.name} (${await downloadCloudSave(n.name)} bytes)`); }
  catch (err) { log(`page: ${n.name} not downloaded: ${err.message}`); toast(t('{name} did not download: {why}. Try again.', { name: n.name, why: err.message }), { kind: 'bad', ms: 8000 }); }
  finally { b.disabled = false; }
});
onLanguage(drawElsewhere);
account.onAccountChange(drawElsewhere);
setInterval(() => { if (running) tacticSync?.runIfChanged(); }, 60000);            // a tactic the game saved goes up
account.onAccountChange((me) => {
  const FS = window.Module?.FS;
  if (!running || !FS) return;                   // before the game, the start does it
  if (!me?.user?.cloud) { cloud?.stop(); cloud = null; setSync?.stop(); setSync = null; account.setCloud(null); return; }
  startCloud(FS, { replace: false }).then(() => setSync?.run());   // signed in while the game runs: new saves come in, none is replaced
});
// The start box tells the plans: free, or Cloud Saves. Signing in leaves the page, which is fine before the game.
function plansForStart(me) {
  if (!me?.auth) return '';
  const links = `<p class="small legal">${legalLinks()}</p>`;
  if (me.user?.cloud) return `<p class="small">${t('Signed in as {email} · Cloud Saves are on: your saves from other devices come in when the game starts.', { email: esc(me.user.email) })}</p>`;
  if (me.user) return `<p class="small">${t('Signed in as {email} · Free plan. Membership ({price}) keeps your saves on all your devices and finds players with the Scout: {link}.', {
    email: esc(me.user.email), price: esc(priceText(me.offer.price)), link: `<a href="#" id="go-plans">${t('see Membership')}</a>` })}</p>${links}`;
  // Signed out: the game is free, and Cloud Saves is a note under it, not a plan to pick.
  return `<div class="addon"><b>${t('Optional: Membership')}</b> · <span>${t('{price}. Your saves on every computer and iPad, backed up after each save, and the Scout to find players.', { price: esc(priceText(me.offer.price)) })} ${
    t('{signin} to get it, or to bring the cloud saves you have.', { signin: `<a href="#" id="go-signin">${t('Sign in with Google')}</a>` })} ${
    t('Playing needs no account.')}</span></div>${links}`;
}
// The page's footer: "Made with ♥ by <CM_SELLER>" (files.json maker), or without the name.
const heart = () => `<svg viewBox="0 0 24 24" aria-label="${t('love')}" role="img"><path d="M12 21.2 10.6 20C5.4 15.3 2 12.3 2 8.5 2 5.4 4.4 3 7.5 3c1.7 0 3.4.8 4.5 2.1C13.1 3.8 14.8 3 16.5 3 19.6 3 22 5.4 22 8.5c0 3.8-3.4 6.8-8.6 11.5L12 21.2Z"/></svg>`;
const madeWith = (maker) => (maker ? t('Made with {heart} by {maker}', { heart: heart(), maker: esc(maker) }) : t('Made with {heart}', { heart: heart() }));
// Once in this browser, after its first save: a player without Cloud Saves hears that they exist.
function cloudHintOnce() {
  const hint = account.promo();
  if (!hint) return;
  try { if (localStorage.getItem('cm-cloud-hint')) return; localStorage.setItem('cm-cloud-hint', '1'); } catch { return; }
  setTimeout(() => toast(account.me?.user ? t('{hint} See your name, top right.', { hint }) : t('{hint} See Sign in, top right.', { hint }), { ms: 9000 }), 2500);
}
$('help-close').onclick = () => $('help').close();
// Replay the start (the owner's beta): on the preview, an admin replays the first start once, as a returning player
// (What's new with the latest release, then the start box and the cards) or as a new player (no panel, then the tour).
// Help sets it for the next visit (sessionStorage, read once here) after clearing this site's markers of the start;
// whatsnew.js and the tour then read it instead of the account's shown, and nothing goes up to the server. Saves, game
// files and settings are left alone. Never on the main site (start() drops it), never for anyone but an admin.
const REPLAY_KEY = 'cm0102-replay';
let replay = (() => {
  try { const v = sessionStorage.getItem(REPLAY_KEY); sessionStorage.removeItem(REPLAY_KEY); return v === 'returning' || v === 'new' ? v : null; }
  catch { return null; }
})();
function mountReplay(info) {
  const box = $('help-replay');
  if (!box) return;
  const draw = () => { box.hidden = !(info?.channel === 'preview' && account.me?.user?.admin === true); };
  const go = (how) => {
    if (box.hidden) return;
    try {
      // A returning player who reloads: only What's new's markers go (the tour, the cards' own stay as they are). A new
      // player: every marker of the start.
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('cm0102-news-seen') || (how === 'new' && ['cm0102-tour-seen', 'cm0102-draw-seen', HOME_HINT_KEY].includes(k))) localStorage.removeItem(k);
      }
      sessionStorage.setItem(REPLAY_KEY, how);
    } catch { return; }
    log(`page: replay the start as a ${how === 'new' ? 'new' : 'returning'} player`);
    location.reload();
  };
  $('replay-returning').onclick = () => go('returning');
  $('replay-new').onclick = () => go('new');
  draw();
  account.ready?.then(draw).catch(() => {});
  account.onAccountChange?.(draw);
}
// Pretend the date is … (Christmas 2026, christmas.js): on the preview, an admin sees each stage of Christmas as a player
// without a level would that day (the server's /api/admin/pretend, a cookie; /api/me then answers as of that day). The
// page reloads, so What's new, the snow and the card follow the day. Never on the main site (the server refuses it).
function mountPretend(info) {
  const box = $('help-pretend'), row = $('pretend-days');
  if (!box || !row) return;
  const label = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString(language() === 'en' ? 'en-GB' : language(), { day: 'numeric', month: 'long', timeZone: 'UTC' });
  const draw = () => {
    box.hidden = !(info?.channel === 'preview' && account.me?.user?.admin === true);
    if (box.hidden) return;
    const on = account.me?.pretend ?? null;
    row.innerHTML = [...PRETEND_DAYS.map((d) => `<button data-pretend="${d}" aria-pressed="${on === d}">${label(d)}</button>`),
      `<button data-pretend="" aria-pressed="${!on}">${t('Today')}</button>`].join('');
    for (const b of row.querySelectorAll('[data-pretend]')) b.onclick = async () => {
      const day = b.dataset.pretend || null;
      const r = await fetch('/api/admin/pretend', { method: 'POST', headers: { 'x-cm': '1' }, body: JSON.stringify({ day }) }).catch(() => null);
      if (!r?.ok) { toast(t('Not changed: try again.'), { kind: 'bad' }); return; }
      log(`page: pretend the date is ${day ?? 'today'}`);
      location.reload();
    };
  };
  draw();
  onLanguage(draw);
  account.ready?.then(() => {
    draw();
    if (account.me?.pretend) toast(t('Pretending the date is {date} (admins, the preview).', { date: label(account.me.pretend) }), { ms: 6000 });
  }).catch(() => {});
  account.onAccountChange?.(draw);
}
// The first-visit tour (tour.js): once in this browser (or account) after the game has started, and from Help at any
// time. It waits for any card on the screen, and the cards wait for it (cards.js).
const tour = mountTour({ storage: (() => { try { return localStorage; } catch { return null; } })(), onPageKey,
  seenElsewhere: () => replay !== 'new' && account.me?.user?.shown?.tour === true,
  onSeen: () => { if (!replay && account.me?.user && !account.me.user.shown?.tour) account.setShown({ tour: true }); },
  onStart: () => cards.refresh(),
  onEnd: () => { cards.refresh(); if (!document.querySelector('dialog[open]')) canvas.focus({ preventScroll: true }); } });
$('help-tour').onclick = () => { $('help').close(); tour.start(); };
// What's new (whatsnew.js): before the start box once for each release, and from Help at any time. Show me takes the
// player to the feature, once the game runs.
const whatsNew = mountWhatsNew({ account, log, onPageKey, replay: () => replay, storage: (() => { try { return localStorage; } catch { return null; } })(),
  canShow: () => running && !handedOver,
  onChange: () => { cards.refresh(); tryTour(); },
  showMe: (where) => {
    log(`page: what's new: Show me ${where}`);
    const help = (id) => { openModal($('help')); $(id)?.scrollIntoView({ block: 'center' }); };
    ({ 'squad-hub': () => $('editor-open').click(), saves: () => $('saves-open').click(), options: () => settings.open('options'),
      patches: () => settings.open('patches'), colours: () => settings.openColours(), backgrounds: () => settings.open('backgrounds'),
      online: () => onlineUi?.open('play'), 'online-games': () => onlineUi?.open('games'), 'online-mine': () => onlineUi?.open('mine'), pinch: () => help('help-pinch'), yearcard: openYearCard })[where]?.();
  } });
// "Your 2026 in CM" (yearcard.js, Christmas 2026): from Help while it is on (christmas.js cardOn, the page's clock), from
// the note of 24 December in What's new, and from the invite before the game. It reads the saves: the game's user
// folder once the game runs, the browser's storage before (vault.js savesInStorage, read only). The careers it reads
// go to the year ledger (yearbook.js fill).
let gameFS = null;
const yearSaves = async () => (gameFS
  ? listSaves(gameFS).saves.map((f) => ({ name: f.name, blob: () => readBlob(gameFS, `${SAVE_DIR}/${f.name}`) }))
  : savesInStorage());
const yearCard = mountYearCard({ saves: yearSaves, log, toast, onCareers: (careers) => yearLedger?.fill(careers) });
// The card's opening is also a look of the year ledger (yearbook.js), which records what it has not seen yet.
const openYearCard = (opts) => { yearLedger?.refresh(); yearCard?.open(opts); };
// The page at Christmas (snow.js): snow on the start screen and around the game, and the hat, 20 December to 1 January;
// never over the game picture.
const snow = mountSnow({ stage: $('stage'), game: $('canvas'), brand: document.querySelector('.brand'), option: $('snow-option'), isRunning: () => running, log });
account.ready?.then(() => snow.redraw()).catch(() => {});
snowBusy = () => snow.gameBusy();
const yearCardRow = () => { $('help-yearcard-row').hidden = !(yearCard && cardOn()); };
$('help-yearcard').onclick = () => { $('help').close(); openYearCard({ from: $('help-open') }); };
account.ready?.then(yearCardRow).catch(() => {});
$('help-news').onclick = () => { $('help').close(); whatsNew.openFromHelp(); };
// The cards over the game, one at a time; none before the game runs (unless the start stopped: then with the error box,
// as before), nor over What's new or the tour (cards.js).
const cards = mountCards({ ids: ['move-card', 'consent', 'stats-notice', 'draw-card'],
  held: () => (!running && !stopped) || whatsNew.open || tour.open, onIdle: () => tryTour() });
// The tour of a first visit waits until no card shows and What's new is closed.
let tourWanted = false;
function tryTour() {
  if (!tourWanted || whatsNew.open || cards.busy) return;
  tourWanted = false;
  if (running && !handedOver && !document.querySelector('dialog[open]') && !$('overlay').querySelector('.box')) tour.maybeStart();
}
$('fullscreen').onclick = () => layout.toggleFullscreen();
// A phone's or tablet's file picker turns the accept list into file types it knows; .sav and .dat are none of them, and
// a downloaded zip often has a general type, so the picker could grey out the very file. The page checks each file
// itself (saves.js, setspanel.js), so on a touch device the picker shows every file.
if (TOUCH) for (const id of ['saves-file', 'sets-file', 'tactics-file']) $(id).removeAttribute('accept');
// Full screen with no room beside the picture: the page's buttons sit over its top right corner, where the game has
// buttons too (a player's Transfer tab, for one). The fold button folds them into a small tab on the right edge
// (index.html, #app.bar-folded), and the choice stays for later visits.
const FOLD_KEY = 'cm0102-bar-folded';
function setBarFolded(on, remember = true) {
  $('app').classList.toggle('bar-folded', on);
  const label = on ? t('Show the buttons') : t('Hide these buttons');
  $('bar-fold').setAttribute('aria-expanded', String(!on));
  $('bar-fold').setAttribute('aria-label', label);
  $('bar-fold').title = label;
  if (remember) try { if (on) localStorage.setItem(FOLD_KEY, '1'); else localStorage.removeItem(FOLD_KEY); } catch { /* storage off */ }
}
try { if (localStorage.getItem(FOLD_KEY)) setBarFolded(true, false); } catch { /* storage off: open */ }
// Folded or open, the buttons take another place: "Tap to type" is placed again clear of them (layout.js chipPlace).
$('bar-fold').onclick = () => { setBarFolded(!$('app').classList.contains('bar-folded')); layout.layout(); };
const fullscreenLabel = (on) => {
  $('fullscreen').setAttribute('aria-label', on ? t('Leave full screen') : t('Full screen'));
  $('fullscreen').querySelector('span').textContent = on ? t('Leave full screen') : t('Full screen');
};
layout.onFullscreen((on) => {
  $('fullscreen').setAttribute('aria-pressed', String(on));
  fullscreenLabel(on);
});
// The labels the page set, in a language chosen later.
onLanguage(() => {
  setBarFolded($('app').classList.contains('bar-folded'), false);
  fullscreenLabel(layout.isFullscreen());
});

// ---- The game files in the browser. ----

// The game files stay in the browser's cache storage under their versioned address, so a later visit reads them
// from this device. Only pages on https or on this computer (127.0.0.1) have cache storage; elsewhere every visit
// downloads them.
const CACHE = 'cm0102-game-files';
const SHELL = 'cm0102-shell';            // the page and the engine, for a start without a connection (sw.js)
const fileUrl = (f) => `/game/${f.path.split('/').map(encodeURIComponent).join('/')}?v=${encodeURIComponent(f.v ?? '')}`;

async function openCache(name = CACHE) {
  try { return self.caches ? await caches.open(name) : null; } catch { return null; }
}

// The bytes of the listed files that are in the cache already.
async function cachedBytes(cache, files) {
  if (!cache) return 0;
  let n = 0;
  for (const f of files) if (await cache.match(fileUrl(f))) n += f.size;
  return n;
}

// Removes the cached files that the list no longer names (an older version of a file).
async function pruneCache(cache, files) {
  if (!cache) return;
  const wanted = new Set(files.map((f) => new URL(fileUrl(f), location.href).href));
  for (const req of await cache.keys()) if (!wanted.has(req.url)) await cache.delete(req);
}

// Asks the browser to keep this site's storage (saves and game files) when the disk runs low.
async function keepStorage() {
  try {
    if (!navigator.storage?.persist) return 'unknown';
    if (await navigator.storage.persisted() || await navigator.storage.persist()) return 'kept';
    return 'may be cleared when the disk is nearly full';
  } catch {
    return 'unknown';
  }
}

// Every listed file, from the cache or the server, read as a stream so the bar moves inside the large ones
// (language.ldb is 195 MB). counts.cached and counts.fetched get the bytes of each kind.
// A game file that did not come (the connection dropped, the transfer was cut short, the server failed) is asked for
// again after these pauses before the start stops; a phone on mobile data loses its connection now and then.
const FILE_TRIES = [2000, 5000, 10000];
// Game files out of the page's memory (vault.js, gameFile): with a JSPI engine and the browser's cache storage, a file
// larger than this stays in the cache, and the game reads it from there in pieces when it opens it. Smaller ones (272
// files, 1.8 MB) come into memory: each lazy file costs a look in the cache at its first open.
const LAZY_MIN = 64 << 10;
// A lazy game file in the list download gives: where the cache keeps it, and its size.
const lazyFile = (f) => ({ lazy: true, url: fileUrl(f), size: f.size });
const isLazy = (v) => Boolean(v?.lazy);

// The programs of the game folder that the game in the browser never opens: the editor, the picture tools and the GDI
// build (the runtime looks only for cm0102.exe, src/recomp_rt/win/main.c). A network that blocks .exe downloads (Chrome
// on Windows, reports of 2 and 5 December 2026: "HTTP 403" on these three) cannot stop the start with them.
const unusedFile = (path) => /^(cm0102_GDI\.exe|piced\.exe|piccfg\.exe|Editor\/.+)$/i.test(path);

// conns: the connections at once. alone(f): a file fetched with no other at the same time (WebKit: language.ldb, 204 MB,
// whose copy for the cache the browser may hold in memory while the page reads the other). onFile(f, 'start' | 'done'):
// for the download breadcrumb. onBytes(n, fromCache, f): the bytes as they come, and the file they are of.
async function download(files, cache, onBytes, counts, signal, { lazy = false, conns = CONNECTIONS, alone = () => false, onFile = () => {} } = {}) {
  const out = new Map();
  // The body of r into an array of the file's size; got(n) counts the bytes as they come.
  async function readAll(r, f, fromCache, got = () => {}) {
    // An empty file: the browser's cache gives its copy with no body at all (the stand-in game's empty .dat files made a
    // second visit stop on "Cannot read properties of null (reading 'getReader')").
    if (!r.body) {
      if (f.size === 0) return new Uint8Array(0);
      throw Object.assign(new Error(`${f.path}: no body, where ${f.size} bytes were wanted`), { again: !fromCache,
        key: '{path}: no body, where {size} bytes were wanted', vars: { path: f.path, size: f.size } });
    }
    const buf = new Uint8Array(f.size), reader = r.body.getReader();
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > f.size) throw Object.assign(new Error(`${f.path}: more than ${f.size} bytes`), { key: '{path}: more than {size} bytes', vars: { path: f.path, size: f.size } });
      buf.set(value, at);
      at += value.length;
      onBytes(value.length, fromCache, f);
      got(value.length);
    }
    if (at !== f.size) throw Object.assign(new Error(`${f.path}: ${at} of ${f.size} bytes`), { again: true, key: '{path}: {got} of {size} bytes', vars: { path: f.path, got: at, size: f.size } });
    return buf;
  }
  async function oneFile(f) {
    {
      const url = fileUrl(f);
      const kept = cache ? await cache.match(url) : undefined;
      const leave = lazy && cache && f.size > LAZY_MIN;     // stays in the cache: not read now
      let buf, refused = false;
      if (kept && leave) { onBytes(f.size, true, f); buf = lazyFile(f); }
      else if (kept) buf = await readAll(kept, f, true);
      else if (leave) {
        // Into the cache as it comes (the response as the server sent it: a new Response with its headers and the
        // decoded body was refused, "Cache.put() encountered a network error"), counted on the way by reading the other
        // copy, whose pieces are dropped: nothing of the file stays in the page's memory.
        for (let i = 0; ; i++) {
          let got = 0;
          try {
            const r = await fetch(url, { signal });
            if (!r.ok) throw Object.assign(new Error(`${f.path}: HTTP ${r.status}`), { again: r.status >= 500 });
            // The cache's answer as a value, handled from the start: a refusal that comes while the body is read is not
            // an unhandled rejection, nor one left behind when the reading fails first.
            const storing = cache.put(url, r.clone()).then(() => null, (e) => Object.assign(e ?? new Error('Cache.put failed'), { fromCache: true }));
            const reader = r.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              got += value.length;
              onBytes(value.length, false, f);
            }
            const refusal = await storing;
            if (refusal) throw refusal;
            if (got !== f.size) {
              await cache.delete(url);
              throw Object.assign(new Error(`${f.path}: ${got} of ${f.size} bytes`), { again: true, key: '{path}: {got} of {size} bytes', vars: { path: f.path, got, size: f.size } });
            }
            buf = lazyFile(f);
            break;
          } catch (e) {
            if (got) onBytes(-got, false, f);
            // The cache refuses the file (a Chromebook, 4 December 2026: "Cache.put() encountered a network error" on
            // the 204 MB language.ldb, four tries): it is read into memory for this visit below, and the log says how
            // full the browser's storage is.
            if (e?.fromCache && !signal?.aborted) {
              refused = true;
              const est = await navigator.storage?.estimate?.().catch(() => null);
              log(`page: ${f.path}: the browser's cache did not keep it (${e.message}); read into memory for this visit${est ? ` (storage: ${Math.round((est.usage ?? 0) / 1e6)} MB used of ${Math.round((est.quota ?? 0) / 1e6)} MB)` : ''}`);
              break;
            }
            const again = retryable(e);
            if (!again || i >= FILE_TRIES.length || signal?.aborted) throw e;
            log(`page: ${f.path}: ${e.message}; asked for again in ${FILE_TRIES[i] / 1000} s`);
            await new Promise((ok) => setTimeout(ok, FILE_TRIES[i]));
          }
        }
      }
      if (!buf) {
        for (let i = 0; ; i++) {
          let got = 0;
          try {
            const r = await fetch(url, { signal });
            if (!r.ok) throw Object.assign(new Error(`${f.path}: HTTP ${r.status}`), { again: r.status >= 500 });
            const storing = cache && !refused ? cache.put(url, r.clone()).catch((e) => log(`page: ${f.path} was not kept in the browser: ${e}`)) : null;
            buf = await readAll(r, f, false, (n) => { got += n; });
            if (storing) await storing;
            break;
          } catch (e) {
            if (got) onBytes(-got, false, f);              // the bytes of the try that failed come again
            const again = retryable(e);
            if (!again || i >= FILE_TRIES.length || signal?.aborted) throw e;
            log(`page: ${f.path}: ${e.message}; asked for again in ${FILE_TRIES[i] / 1000} s`);
            await new Promise((ok) => setTimeout(ok, FILE_TRIES[i]));
          }
        }
      }
      counts[kept ? 'cached' : 'fetched'] += f.size;
      out.set(f.path, buf);
    }
  }
  // A program of the game folder that the browser's game never opens (unusedFile) may fail: the start goes on
  // without it.
  // The files fetched alone first, one at a time, then the others on conns connections.
  const solo = files.filter((f) => alone(f)), rest = files.filter((f) => !alone(f));
  async function one(list) {
    while (list.length) {
      const f = list.shift();
      onFile(f, 'start');
      try {
        await oneFile(f);
      } catch (e) {
        if (!unusedFile(f.path) || signal?.aborted) throw e;
        log(`page: ${f.path} did not come (${e.message}); the game does not use it, so the start goes on without it`);
        onBytes(f.size, true, f);
      }
      onFile(f, 'done');
    }
  }
  if (solo.length) await one(solo);
  await Promise.all(Array.from({ length: Math.max(1, conns) }, () => one(rest)));
  return out;
}

// The files into the engine's file system, without a copy (the file system keeps the arrays). A lazy file (download,
// LAZY_MIN) becomes a placeholder that reads from the cache (vault.gameFile); the files must all be in memory when the
// vault could not hook the engine's open and read.
function install(FS, files, gameFile) {
  let lazy = 0, lazyBytes = 0;
  for (const [path, data] of files) {
    const full = `/game/${path}`;
    FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
    if (isLazy(data)) {
      const { url, size } = data;
      gameFile(full, size, (opts) => gameFileBlob(lazyIo, url, path, size, opts));
      lazy++; lazyBytes += size;
    } else FS.writeFile(full, data, { canOwn: true });
  }
  return { lazy, lazyBytes };
}
let gameCache = null;                                 // the cache that the lazy game files are read from

const lazyIo = {
  cache: () => gameCache,
  reopen: async () => { gameCache = (await openCache()) ?? gameCache; return gameCache; },
  get: (url) => fetch(url),
  log: (text) => log(text),
};
// The lazy files of the list into memory, from the cache: the way back when the engine's open could not be hooked.
async function bringIn(files) {
  for (const [path, data] of files) {
    if (!isLazy(data)) continue;
    const r = await gameCache?.match(data.url);
    if (!r) throw Object.assign(new Error(`the browser's cache no longer has the game file ${path}`), { key: 'the browser\'s cache no longer has the game file {path}', vars: { path } });
    files.set(path, new Uint8Array(await r.arrayBuffer()));
  }
}

// The kept copy, for a start without a connection (sw.js): the page files and files.json of this release in a cache of
// their own (cm0102-shell-r-<release>), the engine under its version in cm0102-shell, and the pointer there
// (/__copy/current), which moves to this release only when all of it is kept. So the copy is always one whole release:
// a load that is cut leaves the copy before it. It is also made at the start box (withEngine false: the engine is
// only fetched for it once the page has made or failed to make the engine, see keepCopyWhenQuiet), so a load that never
// starts the engine (out of memory, a blocked browser, a tab closed at the start box) refreshes it too. A page that
// itself came from the copy keeps nothing: its files.json is the copy's.
const COPY_CURRENT = '/__copy/current', COPY_ENGINE = '/__copy/engine', COPY_ENGINES = `${SHELL}-engines`;
let copyInfo = null, pageFromCopy = false, copying = Promise.resolve(), atStartBox = false;
function keepCopy({ withEngine, onlyAtStartBox = false }) {
  const info = copyInfo;
  if (!info || pageFromCopy) return copying;
  copying = copying.then(() => keepCopyNow(info, withEngine, onlyAtStartBox)).catch((e) => log(`page: not kept for a start without a connection: ${e}`));
  return copying;
}
async function keepCopyNow(info, withEngine, onlyAtStartBox) {
  const release = info.release;
  if (typeof release !== 'string' || !/^[\w.-]{1,64}$/.test(release) || !info.chosen || !('serviceWorker' in navigator)) return;
  const shell = await openCache(SHELL), engines = await openCache(COPY_ENGINES);
  if (!shell || !engines) { log('page: the copy for a start without a connection is not made: this browser gives no cache'); return; }
  const not = (why) => { log(`page: the copy for a start without a connection is not made: ${why}`); return false; };
  const was = (await (await shell.match(COPY_CURRENT))?.text()) || null;
  // The release's files: each one asked of the cache as it is now, the missing ones fetched. Also when the pointer
  // names this release already (review C117: a copy that lost its files, by the worker's tidy or the browser's own
  // clearing, mends itself; a match per file is cheap). false: not whole.
  const filesWhole = async () => {
    const files = await openCache(`${SHELL}-r-${release}`);
    if (!files) return false;
    for (const url of [...(info.shell ?? []), '/files.json']) {
      if (await files.match(url)) continue;
      if (onlyAtStartBox && !atStartBox) return false;   // the player started: the rest waits for a quiet moment
      let r;
      try { r = await fetch(url, { cache: 'no-cache' }); } catch (e) { return not(`${url} did not come (${e?.message ?? e})`); }
      if (!r.ok) return not(`${url} gave ${r.status}`);
      // files.json last: the server may have gone to a newer release while the files came; then this is not a copy.
      if (url === '/files.json' && (await r.clone().json().catch(() => null))?.release !== release) {
        await caches.delete(`${SHELL}-r-${release}`);
        return not('the server went to another release meanwhile');
      }
      await files.put(url, r);
    }
    return true;
  };
  if (!(await filesWhole())) return;
  // The engine, in a cache of the copy's own: a page of the code before this keeps its engine in cm0102-shell and
  // removes every other one there (review R17), so the copy's engine is not kept there. One that is there is taken over.
  const engine = ['js', 'wasm'].map((ext) => engineUrl(info.chosen, `cm0102_recomp.${ext}`));
  for (const url of engine) {
    if (await engines.match(url)) continue;
    const before = await shell.match(url);
    if (before) { await engines.put(url, before); continue; }
    if (!withEngine) return;                           // the pointer waits for this release's engine
    let r;
    try { r = await fetch(url, { cache: 'no-cache' }); } catch (e) { not(`${url} did not come (${e?.message ?? e})`); return; }
    if (!r.ok) { not(`${url} gave ${r.status}`); return; }
    await engines.put(url, r);
  }
  // The engine may have taken a while: the files once more, of the cache as it is now, before the pointer names them.
  if (!(await filesWhole())) return;
  // Which engine this release runs, beside its files: the worker's tidy keeps an engine for as long as the copy or an
  // open tab's release needs it (review C119: this page once removed every engine but its own, also the one a tab of
  // the release before still had to start with). The page removes no engine.
  await (await openCache(`${SHELL}-r-${release}`))?.put(COPY_ENGINE, new Response(JSON.stringify(engine), { headers: { 'Content-Type': 'application/json' } }));
  if (was !== release) {
    await shell.put(COPY_CURRENT, new Response(release));
    log(`page: kept for a start without a connection: release ${release}`);
  }
  navigator.serviceWorker.controller?.postMessage({ type: 'copied' });
}
// Where this tab's page came from, as the service worker noted it: { note: { from: 'copy' | 'server', release }, current }.
function whence() {
  const worker = navigator.serviceWorker?.controller;
  if (!worker) return Promise.resolve(null);
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 1500);
    channel.port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data ?? null); };
    try { worker.postMessage({ type: 'whence' }, [channel.port2]); } catch { clearTimeout(timer); resolve(null); }
  });
}
// After files.json: the log says when the page is the kept copy; a page from the server tells the worker its release
// (its files then never come from another release, sw.js) and makes the copy.
async function copyStep(info) {
  const told = await whence().catch(() => null);
  pageFromCopy = told?.note?.from === 'copy';
  if (pageFromCopy) {
    log(`page: this page came from the kept copy (${told.note.release ? `release ${told.note.release}` : 'from before releases were kept apart'}): the server did not answer in time, or there is no connection`);
    return;
  }
  copyInfo = info;
  // The worker's note for this tab names its release, so that its tidy leaves this release's files alone. A first visit
  // has no worker yet when it comes here: it is told when one takes the tab (review C117).
  const engine = info.chosen ? ['js', 'wasm'].map((ext) => engineUrl(info.chosen, `cm0102_recomp.${ext}`)) : [];
  const tell = () => { if (typeof info.release === 'string') navigator.serviceWorker?.controller?.postMessage({ type: 'release', release: info.release, engine }); };
  tell();
  navigator.serviceWorker?.addEventListener('controllerchange', tell);
}
// When the copy is made (the owner, 12 December 2026: never while the engine starts or a game is saved, so that it
// takes no memory or connection from them on a weak phone): while the start box waits for the player (nothing else
// loads then; the engine is not fetched for it), COPY_AFTER_MS after the engine started, and only once no save is being
// written, and from an error box or a blocked start (nothing else runs there).
const COPY_AFTER_MS = 15000;
function keepCopyWhenQuiet({ after = COPY_AFTER_MS, withEngine = true } = {}) {
  const go = () => { if (storing || syncing) setTimeout(go, 1000); else keepCopy({ withEngine }); };
  setTimeout(go, after);
}

// ---- The engine. ----

// The browser can close a site's IndexedDB connection by itself (Android's Chrome does). Emscripten's IDBFS keeps the
// closed one in IDBFS.dbs, so every later write of the user folder fails with "The database connection is closing".
// The page drops it, and the next write opens a new one.
const closedStorage = (err) => /InvalidStateError|connection is closing|AbortError|UnknownError/i.test(`${err?.name ?? ''} ${err?.message ?? err}`);
function forgetUserStorage() {
  const M = window.Module, idbfs = M?.IDBFS || M?.FS?.filesystems?.IDBFS;
  if (!idbfs?.dbs) return false;
  for (const k of Object.keys(idbfs.dbs)) {
    try { idbfs.dbs[k].close(); } catch { /* closed already */ }
    delete idbfs.dbs[k];
  }
  return true;
}

// Everything of the user folder into the browser's storage now, the files written a moment ago too (the vault leaves
// those for its next round otherwise): for Restart Game and Exit, after which the page goes or the game is over. The
// promise ends when both writes did (or failed: the log says so). Leaving the page meanwhile asks first (storing).
let storing = 0;
// The user folder was read from IndexedDB (preRun). Until then the folder in memory is empty or half read, and a write
// of it would remove from IndexedDB every file it lacks (IDBFS's reconcile): a hand-over while a tab was still starting
// did that (a review, 14 November 2026). After a read that failed it stays false: nothing of this visit is written
// there, so the stored files stay.
let folderRead = false;
function storeEverything() {
  const FS = window.Module?.FS;
  if (!FS || handedOver) return Promise.resolve();
  storing++;
  return stillMine().then((mine) => {
    if (mine) return storeAll(FS);
    stopHere(false);
    return undefined;
  }).finally(() => { storing--; });
}
function storeAll(FS) {
  const vaultDone = vault?.active ? vaultRound({ force: true }) : null;
  const folderDone = !folderRead ? null : new Promise((done) => FS.syncfs(false, (err) => {
    if (err && closedStorage(err) && forgetUserStorage()) {
      FS.syncfs(false, (again) => { if (again) log(`page: the user folder was not saved: ${again}`); done(); });
      return;
    }
    if (err) log(`page: the user folder was not saved: ${err}`);
    done();
  }));
  return Promise.all([vaultDone, folderDone]);
}

// Little room left in the browser for saves (saves.js, lowOnSpace): the Saved games button gets a mark, and the player
// is told once a visit, before a save fails for it. Checked at the start and after each save.
let toldLowSpace = false, lowSpace = false;
const lowSpaceTitle = () => { $('saves-open').title = lowSpace ? t('Little room left in this browser for saves') : ''; };
onLanguage(() => { if (lowSpace) lowSpaceTitle(); });
function checkSpace() {
  const FS = window.Module?.FS;
  if (!FS) return;
  spaceState(FS).then((sp) => {
    $('saves-open').classList.toggle('low', sp.low);
    lowSpace = sp.low;
    lowSpaceTitle();
    if (sp.low && !toldLowSpace) {
      toldLowSpace = true;
      log(`page: little room left for saves: ${sp.estimate.quota - sp.estimate.usage} bytes allowed, the largest save has ${sp.biggest}`);
      toast(t('Little room is left in this browser for saves. Saved games shows what they take: download the ones to keep, then delete some.'), { kind: 'bad', ms: 12000 });
    }
  }).catch(() => {});
}

// One round of the vault (vault.persist). A save it could not store stays in this tab's memory and is tried again at
// the next round; the player is told once, until a round works again: the next visit would not have that save.
let vaultFailing = false;
async function vaultRound(options) {
  if (!(await stillMine())) { stopHere(false); return undefined; }
  return vault.persist(options).then(() => {
    if (!vaultFailing) return;
    vaultFailing = false;
    log('page: the vault stores again');
    toast(t('Your saves are in this browser\'s storage again'));
  }, (e) => {
    log(`page: the vault: ${e?.name ?? 'Error'}: ${e?.message ?? e}`);
    if (vaultFailing) return;
    vaultFailing = true;
    toast(/Quota/i.test(e?.name ?? '')
      ? t('A save did not reach this browser\'s storage: the disk, or the room the browser gives this site, is full. It stays in this tab: keep the tab open and Download the save.')
      : t('A save did not reach this browser\'s storage. It stays in this tab: keep the tab open and Download the save.'), { kind: 'bad', ms: 15000 });
  });
}

// Writes the user folder to IndexedDB. A call while a write runs makes one more write after it, so nothing is missed.
let syncing = false, syncAgain = false, reopened = false;
function sync() {
  const FS = window.Module?.FS;
  if (!FS || handedOver || !folderRead) return;
  if (vault?.active) vaultRound();
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  stillMine().then((mine) => {
    if (!mine || handedOver) { syncing = false; if (!mine) stopHere(false); return; }
    writeFolder(FS);
  });
}
function writeFolder(FS) {
  FS.syncfs(false, (err) => {
    syncing = false;
    if (err && !reopened && closedStorage(err) && forgetUserStorage()) {
      reopened = true;                                 // once per failing run: a second failure is reported
      log('page: the browser closed the storage of the user folder; the page opens it again');
      syncAgain = true;
    } else if (err) {
      log(`page: the user folder was not saved: ${err}`);
      toast(t('The save did not reach this browser\'s storage'), { kind: 'bad', ms: 6000 });
    } else reopened = false;
    if (syncAgain) { syncAgain = false; sync(); }
  });
}

// The vault (vault.js): with JSPI the engine's open can wait, so saves, older copies and data sets stay in the browser's
// storage until the game opens one, not in the page's memory. vaultMode: 'on', 'restore' (the vault cannot run here;
// files that an earlier visit put in it come back into the user folder) or 'off'.
let vault = null, vaultMode = 'off', vaultOpened = false;

async function prepareVault(hooked) {
  if (!vault) return;
  dlNote({ phase: 'vault open' }, true);
  try {
    await vault.open();
    vaultOpened = true;
    if (!hooked) { vaultMode = 'restore'; return; }
    if (turnGone) return;                                // handed over while it started: it moves nothing
    const moved = await vault.migrateFrom('/user');
    if (moved) log(`page: ${moved} files of the user folder moved to the browser's storage (the vault)`);
    vault.wrapFS();
    vaultMode = 'on';
  } catch (e) {
    log(`page: the vault is off: ${e?.message ?? e}`);
    vault.stop();
    vaultMode = vaultOpened ? 'restore' : 'off';
  }
}

// The download breadcrumb before the user folder is read from the browser's storage (IDBFS reads every file of it whole):
// how much the site's storage holds (the game files' cache included), where the browser tells it.
async function noteStored() {
  // At most 2 s: a browser whose estimate never answers must not hold the start (review C83).
  const est = await Promise.race([Promise.resolve(navigator.storage?.estimate?.()).catch(() => null),
    new Promise((ok) => setTimeout(() => ok(null), 2000))]);
  dlNote({ phase: 'user folder read', ...(est?.usage ? { stored: est.usage } : {}) }, true);
}
// The files and bytes under a folder of the engine's file system (the breadcrumb's user folder read).
function folderBytes(FS, dir) {
  let files = 0, bytes = 0;
  const walk = (d) => {
    let names = [];
    try { names = FS.readdir(d); } catch { return; }
    for (const n of names) {
      if (n === '.' || n === '..') continue;
      const p = `${d}/${n}`;
      try {
        const st = FS.stat(p);
        if (FS.isDir(st.mode)) walk(p); else { files++; bytes += st.size; }
      } catch { /* gone meanwhile */ }
    }
  };
  walk(dir);
  return { files, bytes };
}

async function finishVault(FS) {
  if (!vault || turnGone) return;                      // handed over while it started: it writes nothing
  if (vaultMode === 'on') {
    try {
      const m = await vault.mount();
      vault.active = true;
      useVault(vault);
      log(`page: the vault: ${m.files} files (${mb(m.bytes)}) stay in the browser's storage until the game opens them`);
      // Which ones: a player who finds a save gone (looin4, 7 December 2026) sent a report that told only the count.
      for (const line of vaultNames(m.list ?? [], mb)) log(`page: the vault: ${line}`);
      unreadableNotice();
      return;
    } catch (e) {
      log(`page: the vault is off: ${e?.message ?? e}`);
      vault.stop();
      vaultMode = 'restore';
    }
  }
  if (vaultMode === 'restore') {
    try {
      // The breadcrumb: what the restore reads into memory (the files left in the vault, whole).
      const left = await vault.records().catch(() => []);
      dlNote({ phase: 'vault restore', vaultFiles: left.length, vaultBytes: left.reduce((a, r) => a + (Number(r.size) || 0), 0) }, true);
      const n = await vault.materialize();
      if (n) {
        log(`page: ${n} files came back from the vault into the user folder (this engine cannot open them from there)`);
        // Only over a folder that was read (folderRead): the vault empties once they are stored, all but a record the
        // browser cannot read (that waits for the player: nothing is deleted by itself).
        if (folderRead) FS.syncfs(false, (err) => { if (!err) vault.clear(); });
      }
      useLost(vault);
      unreadableNotice();
    } catch (e) { log(`page: the vault's files did not come back: ${e?.message ?? e}`); }
  }
}

// Saves the browser can no longer read (vault.js, unreadable): the game does not see them; the player hears of them
// once at the start, and Saved games marks them with Remove.
// The saves (not the older copies or data sets) among them, by name: { size, mtime } each (the cloud sync's plan).
function unreadableSaves() {
  return new Map((vault?.unreadable() ?? []).filter((x) => /^\/user\/[^/]+\.sav$/i.test(x.key)).map((x) => [x.key.slice(6), { size: x.size, mtime: x.mtime }]));
}
function unreadableNotice() {
  const lost = [...unreadableSaves().keys()];
  if (!lost.length) return;
  toast(lost.length === 1 ? t('This browser can no longer read {name}. Upload a copy of it, or remove it.', { name: lost[0] })
    : tn(lost.length, { one: '{n} save can no longer be read in this browser: Saved games names it.', other: '{n} saves can no longer be read in this browser: Saved games names them.' }), { kind: 'bad', ms: 12000 });
}

// The vault is on, unless asked to be off: ?vault=0 in the address, or localStorage cm0102-vault = off (a way back if a
// browser does not take it; the files already in it then come back into the user folder).
// An engine whose open and read can wait for the browser's cache: JSPI where the browser has it, or Asyncify (an
// Asyncify engine built before 8 December 2026 cannot: runEngine finds that out and reads every file into memory).
// The Asyncify engine of an iPhone held all 467 MB of game files in memory, and iOS closed the tab while a new game was
// created (report 7ksrt3, 8 December 2026). The server says where the Asyncify engine reads them (CM_ASYNCIFY_READS,
// files.json asyncifyReads): webkit (an iPhone, iPad or Safari: WebKit, where the tab's memory ran out), all, or memory
// (every file in memory, as before: the switch back without a rebuild). A server from before says nothing: memory.
function lazyEngine(info) {
  return readsFromCache(info, { webkit: webkit() });
}
// Safari or any browser of an iPhone or iPad (all WebKit inside); not Chrome, Edge or Firefox on a computer.
function webkit() {
  const ua = navigator.userAgent;
  return Boolean(appleMobile()) || (/AppleWebKit/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg\/|Firefox|Android/.test(ua));
}
function vaultWanted() {
  if (/[?&]vault=0\b/.test(location.search)) return false;
  try { return localStorage.getItem('cm0102-vault') !== 'off'; } catch { return true; }
}

// Letting the engine go when the page goes. With JSPI the game never returns: between frames its stack is parked
// inside emscripten_sleep. The browser keeps a parked stack alive after the page is gone, and with it the engine, its
// memory and the 467 MB of game files (measured in Chromium, 2026-11-12: about 515 MB more in the tab's process at
// each load of the page, until "Array buffer allocation failed" or the tab died). So the page wraps the engine's
// sleep: when the page is about to go (Restart Game, Start again, a reload, a closed tab), the sleep in progress
// ends with an error, the game's stack unwinds through main, and nothing stays parked.
// The engine's own sleep still runs inside (web/web.cmake builds it; Emscripten wraps it in WebAssembly.Suspending,
// which is how the page finds it: suspendingMade).
class EngineLetGo extends Error {
  constructor() { super('the page let the engine go'); this.name = 'EngineLetGo'; }
}
const engine = { letGo: false, wake: null, ended: Promise.resolve(), stoppable: false };
const suspendingMade = new WeakMap();                // each WebAssembly.Suspending the engine makes -> its function
function watchSuspending() {
  const Real = WebAssembly.Suspending;
  if (typeof Real !== 'function') return () => {};
  function Suspending(fn) {
    const s = new Real(fn);
    suspendingMade.set(s, fn);
    return s;
  }
  Suspending.prototype = Real.prototype;
  try { WebAssembly.Suspending = Suspending; } catch { return () => {}; }
  return () => { try { WebAssembly.Suspending = Real; } catch { /* stays wrapped: harmless */ } };
}
// The engine's sleeps while the tab is hidden (ui.js, workerTimer): a hidden tab's timers are slowed to once a second, then
// once a minute, and the game's days stopped while the player was in another window.
const hiddenSleep = workerTimer();
// The engine's short sleeps in view (ui.js, tickTimer): on one repeating timer, so an idle game makes no timer objects
// (6 MB a minute in Chrome otherwise). A longer sleep is rare and keeps the engine's own. ?ticksleep=0 in the address
// takes the engine's own sleep for every length, to compare.
const SHORT_SLEEP_MS = 16;
const tickSleep = /[?&]ticksleep=0\b/.test(location.search) ? null : tickTimer();
const WORK_MS = 8;

// The imports of the engine (instantiateWasm): its sleep becomes one the page can end.
function stoppableSleep(imports, unwatch) {
  const Real = Object.getPrototypeOf(imports?.env?.emscripten_sleep ?? {})?.constructor;
  const sleep = suspendingMade.get(imports?.env?.emscripten_sleep);
  unwatch();
  if (typeof sleep !== 'function' || typeof Real !== 'function') return false;
  // The busy sign may rest while the game only waits for the player (ui.js, mountBusy). The game at work: more than
  // WORK_MS between the end of one sleep and the next. A game that waits sleeps again within a fraction of a
  // millisecond (user32.c idle_rest); one at work sleeps when YIELD_MS (12) or BREATHE_MS (100) have passed
  // (host/web.c). The length of the sleep does not tell: the wait for input also sleeps 0 ms every 12 ms.
  let wokeAt = 0;
  if (!/[?&]busyrest=0\b/.test(location.search)) busy.mayRest();
  imports.env.emscripten_sleep = new Real((ms) => new Promise((resolve, reject) => {
    if (engine.letGo) { reject(new EngineLetGo()); return; }
    const t = performance.now();
    if (t - wokeAt > WORK_MS) busy.note(t);
    const wake = () => reject(new EngineLetGo());
    engine.wake = wake;
    const slept = (document.hidden && hiddenSleep(ms)) || (tickSleep && ms <= SHORT_SLEEP_MS ? tickSleep(ms) : sleep(ms));
    slept.then((v) => { if (engine.wake === wake) engine.wake = null; wokeAt = performance.now(); resolve(v); }, reject);
  }));
  engine.stoppable = true;
  return true;
}
// Ends the game for good. The promise ends when the game's stack is gone (at once when it never ran or cannot be ended).
function letEngineGo() {
  if (!engine.letGo) {
    engine.letGo = true;
    running = false;
    const wake = engine.wake;
    engine.wake = null;
    wake?.();
  }
  return engine.stoppable ? engine.ended : Promise.resolve();
}
// The engine's memory grows with the game: a grow that WebKit refuses is tried once more after a collection
// (memcheck.js growAfterCollection), before the engine stops with "the browser gave no more memory".
growAfterCollection(globalThis.WebAssembly?.Memory, { told: (delta, nudge, given) =>
  log(`page: the browser refused the engine ${Math.round(delta / 16)} MB more memory; after a collection (${nudge}) it was ${given ? 'given' : 'refused again'}`) });

// Any other way out of the page (a reload, a closed tab, another address): the sleep ends inside this event, and the
// stack unwinds before the page is gone. A page that comes back from the browser's back/forward cache has no game.
// The page goes: what can keep a page, or its engine's memory, alive after it is let go too. On the owner's iPhone the
// engine's memories of the pages before were still there after WebKit's own full collection (12 December 2026,
// docs/web-port/ios-reload-memory.md, section 7): something there keeps the old pages or their engines. What it is is
// not known; Linux WebKit shows no such thing. So this is a precaution, not a measured fix: the sound (SDL's node calls
// into the engine for each buffer, and a running AudioContext is an active object of its document), SDL's timer, the
// channel (the turn's lock stays: a write on its way asks whether the turn is still this tab's), and every name the page has for the engine's memory, functions and table, so that a
// page that stays for any reason does not hold its engine. Only the engine's side: the file system in memory
// (Module.FS), the vault and the cloud's data stay (to read: a write into the file system fails after this, as its
// code compares with the engine's views; nothing writes there once the game has ended), and nothing is stored from here (the game may have been ended in
// the middle of writing a save). A page that comes back from the back/forward cache loads again (pageshow below).
const ENGINE_VIEWS = ['HEAP8', 'HEAPU8', 'HEAP16', 'HEAPU16', 'HEAP32', 'HEAPU32', 'HEAPF32', 'HEAPF64', 'HEAP64', 'HEAPU64'];
function letPageGo() {
  const quiet = (fn) => { try { fn(); } catch { /* gone already */ } };
  const M = window.Module, made = window.wasmExports;
  quiet(() => { clearInterval(M?.SDL2?.audio?.silenceTimer); });
  quiet(() => { const node = M?.SDL2?.audio?.scriptProcessorNode; if (node) { node.onaudioprocess = null; node.disconnect(); } });
  quiet(() => M?.SDL2?.audioContext?.close?.());
  quiet(() => turnChannel?.close());
  if (!M || !made || typeof made !== 'object') return;           // no engine was made (or the checks' stand-in)
  for (const name of Object.keys(made)) {
    quiet(() => { if (typeof M[`_${name}`] === 'function') M[`_${name}`] = null; });
    quiet(() => { if (typeof window[`_${name}`] === 'function') window[`_${name}`] = null; });
  }
  for (const key of Object.keys(M)) quiet(() => { if (/^(_|dynCall_)/.test(key) && typeof M[key] === 'function') M[key] = null; });
  for (const key of [...ENGINE_VIEWS, 'wasmMemory', 'wasmExports', 'wasmTable']) {
    quiet(() => { if (key in window) window[key] = null; });
    quiet(() => { if (key in M) M[key] = null; });
  }
  quiet(() => { if (Array.isArray(window.wasmTableMirror)) window.wasmTableMirror.length = 0; });
}
addEventListener('pagehide', () => { letEngineGo().then(letPageGo, letPageGo); });
addEventListener('pageshow', (e) => { if (e.persisted && engine.letGo) location.reload(); });

// ---- A large data set on an iPhone or iPad (bigset.js; docs/research/2026-12-10-report-triage.md, 3d) ----
// The editor's open of a data set (editor.js opensAlone): a large one while the game runs on an iPhone or iPad (iOS
// closed the tab) is asked about first, in the page's own box (#bigset-ask), with three ways (the owner, review C92):
// on its own (recommended: the page stores the user folder and loads again with the editor alone), here anyway
// (beside the game, as it always opened), or Cancel (Escape too). Resolves true when the page took the open over.
async function opensAlone({ name, players }) {
  const device = appleMobile();
  if (!editorAloneNeeded({ device, running, players })) return false;
  const M = window.Module;
  const inGame = typeof M?._rt_web_in_game === 'function' ? Boolean(M._rt_web_in_game()) : true;
  log(`page: data set ${name}: ${players} players on an ${device} while the game runs: the player is asked`);
  const way = await askBigSet({ name, players, inGame });
  log(`page: data set ${name}: ${{ alone: 'opened on its own', here: 'opened here anyway, beside the game', cancel: 'not opened (Cancel)' }[way]}`);
  if (way === 'here') return false;
  if (way === 'alone') reloadForEditor(name);
  return true;
}
// The box: 'alone', 'here' or 'cancel'. Its words follow a change of language while it is open.
function askBigSet({ name, players, inGame }) {
  const box = $('bigset-ask');
  const draw = () => {
    const n = new Intl.NumberFormat(language()).format(players);
    $('bigset-ask-text').textContent = [t('{name} is a large data set ({n} players). On an iPhone or iPad, the game and the editor together need more memory than the browser gives this tab, so the editor opens it on its own: the page loads again without the game, and Back to the game starts the game again afterwards.', { name, n }),
      ...(inGame ? [t('Save your game first: what you did since your last save is lost. To save now, press Cancel and save in the game.')] : []),
      t('Open it here anyway opens it beside the game, as before; the browser may then close the tab.')].join(' ');
  };
  return new Promise((done) => {
    let answered = false;
    const off = onLanguage(draw);
    // The box opens with the focus on itself, no button of it (modal.js): Enter still means the recommended way, as when "on
    // its own" had the focus.
    const offKey = onPageKey((e) => { if (box.open && e.target === box && e.key === 'Enter') { e.preventDefault(); answer('alone'); } });
    const answer = (way) => { if (answered) return; answered = true; off(); offKey(); if (box.open) box.close(); done(way); };
    draw();
    $('bigset-alone').onclick = () => answer('alone');
    $('bigset-here').onclick = () => answer('here');
    $('bigset-cancel').onclick = () => answer('cancel');
    box.onclose = () => answer('cancel');               // Escape
    openModal(box);
  });
}
// A save being written finishes first (the engine's flag, or the save file's open and close: breadcrumb.js), then the
// user folder goes to the browser's storage (as Restart Game), then the page loads again. A save that does not finish in
// a minute: nothing reloads, the note is not left, and the player is told.
async function reloadForEditor(name) {
  try { $('editor').close(); } catch { /* not open */ }
  overlay(() => `<h1>${t('Opening the editor on its own…')}</h1><p>${t('Your saves go to this browser\'s storage first.')}</p>`);
  const until = Date.now() + 60000;
  while (crumbs.saving() && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
  if (crumbs.saving()) {
    overlay('');
    log(`page: data set ${name}: the game was still saving after a minute, so the page did not load again`);
    toast(t('The game is still saving. Try again in a moment.'), { kind: 'bad', ms: 8000 });
    return;
  }
  if (!askEditorAlone(tabStorage, name)) {
    overlay('');
    log(`page: data set ${name}: this browser keeps no note for the tab, so the editor cannot open on its own`);
    toast(t('This browser does not let the page keep a note for the reload, so the editor cannot open on its own here.'), { kind: 'bad', ms: 8000 });
    return;
  }
  log(`page: data set ${name}: the saves go to the browser's storage, then the page loads again with the editor on its own`);
  let gone = false;
  const go = () => { if (gone) return; gone = true; leaving = true; location.reload(); };
  const letGo = () => letEngineGo().then(go, go);
  storeEverything().then(letGo, letGo);
  setTimeout(() => { if (!gone) log('page: the storage did not answer in a minute; the page loads again'); go(); }, 60000);
}
// The editor on its own: back to the game, as Restart Game (the user folder stored first; no game ran, so nothing to
// end). The note was taken off at the start: the page starts the game.
function gameAgain() {
  log('page: the editor on its own: back to the game');
  try { $('editor').close(); } catch { /* not open */ }
  overlay(() => `<h1>${t('Starting the game…')}</h1><p>${t('Your saves go to this browser\'s storage first.')}</p>`);
  let gone = false;
  const go = () => { if (gone) return; gone = true; leaving = true; location.reload(); };
  storeEverything().then(go, go);
  setTimeout(go, 60000);
}
// The visit of the editor on its own has started: the data set opens (Squad Hub's start when it is gone), and behind the
// editor a box says the game is not running, with the way back to it.
function aloneStarted(editor) {
  status(() => t('The editor, on its own'));
  overlay(() => `<h1>${t('The editor, on its own')}</h1><p>${t('The game is not running in this tab, so a large data set has the memory it needs.')}</p>
    <div class="row"><button class="primary" id="alone-back">${t('Back to the game')}</button><button id="alone-editor">${t('Squad Hub')}</button></div>`, '',
  { 'alone-back': gameAgain, 'alone-editor': () => editor.open() });
  const have = (() => { try { return window.Module.FS.readdir(`${SAVE_DIR}/Databases`).includes(editorAlone.set); } catch { return false; } })();
  if (have) editor.openSet(editorAlone.set);
  else { log(`page: the editor on its own: the data set ${editorAlone.set} is not here`); editor.open(); }
}

// ---- The hop: a fresh process for the page (docs/web-port/ios-reload-memory.md, section 8) ----
// WebKit keeps a tab's process over a reload, and over window.open too (a tab opened from the page runs in the page's
// process, noopener or not: measured). On the owner's iPhone that process had no room left for the engine's memory, even
// after WebKit's own collection. A page that goes to another site and is sent straight back by a redirect lands in a
// process of its own (measured in WebKit). The site's other address answers /hop that way (server.mjs; files.json
// hop). So when the engine's memory is refused at the start, the page hops once by itself; and in the out-of-memory
// box, Start again and Open in a new tab go through the hop. Not in the app on the home screen (another address may
// leave the app), and not again within ten minutes in a tab (a hop that did not help ends in the box).
const HOP_KEY = 'cm0102-hop', HOP_AGAIN_MS = 10 * 60e3;
let hopBase = null;                                    // files.json hop: the site's other address, or none
const hopTime = () => { try { return Number(tabStorage?.getItem(HOP_KEY)) || 0; } catch { return 0; } };
function hopAddress() {
  if (!hopBase || isStandalone()) return null;
  // The other address may have a query of its own (CM_HOP_URL): the page's goes with it, and the hop's mark (review R9).
  try {
    const to = new URL(hopBase);
    for (const [k, v] of new URLSearchParams(location.search)) to.searchParams.set(k, v);
    to.searchParams.set('fresh', '1');
    // An invite the engine has not taken yet goes with it (invitenote.js: no longer in this page's address).
    // Mid-game, the way back to the joined game goes with it, to offer (C191).
    return withBack(withInvite(to.href, pendingInvite(tabStorage)), wayBack(tabStorage));
  } catch { return null; }
}
// The load that came back: its address loses the hop's mark.
(() => {
  const q = new URLSearchParams(location.search);
  if (!q.has('fresh')) return;
  q.delete('fresh');
  try { history.replaceState(history.state, '', `${location.pathname}${q.toString() ? `?${q}` : ''}${location.hash}`); } catch { /* the address keeps it */ }
  log(`page: this load came back from the hop${hopTime() ? `, asked for ${Math.round((Date.now() - hopTime()) / 1000)} s ago` : ''}`);
})();
if (memoryReload.reloaded) log(`page: this load is the automatic reload after the engine's memory was refused${memoryReload.ago === null ? '' : `, ${Math.round(memoryReload.ago / 1000)} s ago`}`);
// The engine's memory refused at the start, after the tries and the hop: the page loads again by itself, once, before
// the box (memreload.js; the owner's iPhone, 14 December 2026: a plain reload then started the game). Never while a
// save is being written: at this point the engine is not there, so only the move of the saves (moveStep) or a store
// of the user folder can be; the reload waits for them. Refused after that reload too, the box comes.
function refusedAtStart(error) {
  reloadOnce({ reloaded: memoryReload.reloaded, storage: tabStorage, log, saving: () => storing > 0 || moving > 0 || running,
    keep: () => (moveShown ? 'the move\'s result' : null),
    reload: () => {
      status(() => t('Starting again with fresh memory…'));
      overlay(() => `<div class="row"><i class="spin"></i>${t('Starting again with fresh memory…')}</div>`);
      leaving = true;
      visit.end();                                     // the page goes on its own: not a sudden stop
      location.reload();
    } }).then((reloading) => { if (!reloading) memoryRefused(error); }, () => memoryRefused(error));
}
function hopNow(why) {
  const to = hopAddress();
  if (!to) return false;
  try { tabStorage?.setItem(HOP_KEY, String(Date.now())); } catch { /* no note: the box's buttons still hop */ }
  log(`page: ${why}: the page goes to the site's other address and comes back, for a fresh process`);
  leaving = true;
  visit.end();                                         // the page goes on its own: not a sudden stop
  location.replace(to);
  return true;
}
// The engine's memory refused at the start: once by itself. false: no hop (none here, or one was just made).
function hopOnce() {
  if (!hopAddress()) return false;
  if (Date.now() - hopTime() < HOP_AGAIN_MS) { log('page: the engine\'s memory is refused after the hop too: no more hops'); return false; }
  // The note first, and read back (review C114): a tab whose storage does not keep it (none, full, refused) would hop
  // again at each refusal, for ever, with no box. No note, no hop by itself; the box's buttons still hop, from a click.
  const now = Date.now();
  let kept = false;
  try { tabStorage?.setItem(HOP_KEY, String(now)); kept = tabStorage?.getItem(HOP_KEY) === String(now); } catch { /* not kept */ }
  if (!kept) { log('page: this browser keeps no note for the tab: no hop by itself'); return false; }
  status(() => t('Starting again with fresh memory…'));
  overlay(() => `<div class="row"><i class="spin"></i>${t('Starting again with fresh memory…')}</div>`);
  return hopNow('the engine\'s memory was refused');
}

function runEngine(files, info) {
  const wasmUrl = engineUrl(info.chosen, 'cm0102_recomp.wasm');
  // The vault opens files lazily on a JSPI engine in a browser with WebAssembly.Suspending, and on an Asyncify engine that
  // gives the page its Asyncify: saves and game files (engine.js savesInVault). Otherwise (or turned off) it is there only
  // to give back what an earlier visit put in it (prepareVault: restore).
  const lazy = vaultWanted() && lazyEngine(info);
  const asyncify = info.chosen.suspend === 'asyncify';
  vault = typeof indexedDB !== 'undefined' ? createVault({ FS: () => window.Module?.FS, log, onBlocked: olderPageBlocks }) : null;
  let hooked = false;                                  // the engine's open and read go through the vault
  // The engine that does not compile or instantiate here, streamed nor from its bytes: the page says so, as the trial
  // compile does (which an iPhone or iPad skips, webkitCuts), instead of "Starting the engine" for good (review C77).
  const engineFailed = (e) => {
    const error = e?.message ?? String(e);
    if (OUT_OF_MEMORY.test(error)) { if (!hopOnce()) refusedAtStart(error); return; }
    // Its file did not come, twice (engineBytes): not a compile failure (report 1796917945312-eke1st).
    if (e?.notLoaded) {
      log(`page: the engine's file did not come: ${error}`);
      fail({ key: 'The engine did not load' }, { key: 'The server did not give {file}.', vars: { file: `${info.chosen.base}cm0102_recomp.wasm` } });
      return;
    }
    log(`page: the engine does not compile here: ${error}`);
    fail({ key: 'The engine did not load' }, { key: 'This browser cannot compile the engine: {error}', vars: { error } });
  };
  // The browser refused the engine's memory: the page waits and makes the engine again (vault.js makeEngine) before it
  // says so. How this page came (a reload keeps the tab's process, and with it what the page before left) is in the log.
  const waiting = (n) => {
    if (n === 1) log(`page: this page came by ${performance.getEntriesByType?.('navigation')?.[0]?.type ?? 'an unknown way'}`);
    status(() => t('Waiting for the browser to free memory…'));
  };
  const plainInstantiate = (imports, receive) => makeEngine(wasmUrl, imports, { log, waiting }).then((r) => receive(r.instance)).catch(engineFailed);
  const jspi = info.chosen.suspend === 'jspi' && typeof WebAssembly.Suspending === 'function';
  const unwatch = jspi ? watchSuspending() : () => {};
  if (jspi && !/[?&]soundrest=0\b/.test(location.search)) quietSound();      // ui.js: no sound events while nothing sounds
  window.Module = {
    canvas,
    cmOnline: online ?? undefined,
    ...(jspi ? { instantiateWasm: (imports, receive) => {
      if (!stoppableSleep(imports, unwatch)) log('page: this engine\'s sleep cannot be ended: a reload of the page keeps its memory');
      hooked = vault && lazy ? vault.instantiate(imports, receive, wasmUrl, { failed: engineFailed, waiting }) : false;
      if (!hooked) plainInstantiate(imports, receive);
      return {};
    } } : {}),
    // The Asyncify engine: its open and read wait for the cache through its Asyncify (an engine built before gives none:
    // vault.instantiate says no, and every game file comes into memory).
    ...(asyncify && lazy && vault ? { instantiateWasm: (imports, receive) => {
      hooked = vault.instantiate(imports, receive, wasmUrl, { asyncify: () => window.Module?.Asyncify, failed: engineFailed, waiting });
      if (!hooked) plainInstantiate(imports, receive);
      return {};
    } } : {}),
    arguments: ['--game', '/game'],
    // Restart Game (the game's restart_game 0x68dbc0, WinExec in kernel32.c, host_restart in host/web.c): the user
    // folder goes to the browser's storage, then the page loads again, which starts the game as a visit does.
    rtRestart: () => {
      running = false;
      log('page: Restart Game: the saves go to the browser\'s storage, then the page loads again');
      overlay(() => `<h1>${t('Restarting…')}</h1><p>${t('Your saves go to this browser\'s storage first.')}</p>`);
      // Not before the saves are stored: a large save on a phone can take longer than the 8 s this once allowed, and
      // the reload then lost it. A minute is the most the page waits for a storage that does not answer.
      let gone = false;
      const go = () => { if (gone) return; gone = true; leaving = true; location.reload(); };
      const letGo = () => letEngineGo().then(go, go);    // the game's stack ends first, so the old page's memory is freed
      storeEverything().then(letGo, letGo);
      setTimeout(() => { if (!gone) log('page: Restart Game: the storage did not answer in a minute; the page loads again'); go(); }, 60000);
    },
    print: log,
    printErr: log,
    locateFile: (name) => engineUrl(info.chosen, name),
    preRun: [() => {
      const M = window.Module, FS = M.FS;
      dlNote({ phase: 'files install' }, true);
      // The background pictures (backgrounds.js): written once the game files are in (pics.cfg among them) and the user
      // folder is read (the display mode of settings.txt), before the game reads pics.cfg.
      let filesIn, folderIn;
      const gameFilesIn = new Promise((r) => { filesIn = r; }), userFolderIn = new Promise((r) => { folderIn = r; });
      M.addRunDependency('backgrounds');
      Promise.all([gameFilesIn, userFolderIn]).then(async () => {
        let mode = 'widescreen';
        try { if (/^\s*display\s*=\s*classic\b/m.test(FS.readFile('/user/settings.txt', { encoding: 'utf8' }))) mode = 'classic'; } catch { /* widescreen */ }
        try { await backgrounds.prepare(FS, mode); } catch (e) { log(`page: backgrounds: ${e?.message ?? e}`); }
      }).finally(() => M.removeRunDependency('backgrounds'));
      saveInPlay = watchSaveInPlay(FS);                // which save a report sends by default
      reserveSaveRoom(FS, { when: () => Boolean(vault?.active) });   // a save being written gets its room at once (room.js)
      const lazyOnes = [...files.values()].filter(isLazy).length;
      if (lazyOnes && !hooked) {
        // The vault did not hook this engine: the game cannot read the cache in pieces, so every file comes in whole.
        log(`page: the engine's reads could not be hooked: the ${lazyOnes} large game files come into memory`);
        M.addRunDependency('game-files');
        // The breadcrumb: the bytes coming in while the user folder is read (preRun goes on at once).
        dlNote({ phase: 'files into memory', hooked: false, intoMemory: [...files.values()].filter(isLazy).reduce((a, f) => a + f.size, 0) }, true);
        bringIn(files).then(() => { dlNote({ intoMemory: 0 }, true); install(FS, files); files.clear(); filesIn(); M.removeRunDependency('game-files'); },
          (e) => fail({ key: 'A game file did not load' }, { key: '{error}.', vars: { error: errorMsg(e) } }));
      } else {
        dlNote({ hooked }, true);
        const { lazy, lazyBytes } = install(FS, files, (...a) => vault.gameFile(...a));
        files.clear();
        filesIn();
        if (lazy) {
          useVault(vault);                               // the page's reads of /game (the editor) go through the vault
          log(`page: ${lazy} game files (${mb(lazyBytes)}) stay in the browser's cache until the game opens them`);
        }
      }
      FS.mkdirTree('/user');
      const idbfs = M.IDBFS || FS.filesystems.IDBFS;           // newer Emscripten has no FS.filesystems
      if (!skipWorkFiles(idbfs, (p) => Boolean(vault?.owns(p)))) log('page: this engine\'s IDBFS has no sets: the working files go to IndexedDB too');
      FS.mount(idbfs, {}, '/user');
      // The breadcrumb's save being written (crumbSaves, above): the engine's opens of a .sav for writing, until its
      // close. The save loaded the engine tells itself (rt_web_save_loaded).
      const openFile = FS.open, closeFile = FS.close;
      FS.open = function (path, flags, ...rest) {
        const stream = openFile.call(this, path, flags, ...rest);
        try { crumbs.opened(stream?.path ?? path, flags); } catch { /* the hook never stops an open */ }
        return stream;
      };
      FS.close = function (stream, ...rest) {
        const r = closeFile.call(this, stream, ...rest);
        try { crumbs.closed(stream?.path); } catch { /* never stops a close */ }
        return r;
      };
      M.ENV.RECOMP_USER_DIR = '/user';                  // main.c: every write of the game goes there
      M.ENV.HOME = '/user';
      M.addRunDependency('user-folder');
      dlNote({ phase: 'user folder' }, true);
      prepareVault(savesInVault(info.chosen, hooked)).then(noteStored).then(() => FS.syncfs(true, async (err) => {   // the saves of earlier visits, back from the browser
        if (err) log(`page: the user folder was not read (${err}): nothing of this visit is written to it, so the stored files stay`);
        else folderRead = true;
        const read = folderBytes(FS, '/user');
        dlNote({ readFiles: read.files, readBytes: read.bytes }, true);
        if (turnGone) return;                            // handed over while it started: the start ends here
        await finishVault(FS);                           // the placeholders, before the cloud sync and the game list them
        // The display mode of the settings file, for an engine that does not tell the size of its picture.
        try { if (/^\s*display\s*=\s*classic\b/m.test(FS.readFile('/user/settings.txt', { encoding: 'utf8' }))) layout.setPicture(800, 600); }
        catch { /* no settings file yet: widescreen */ }
        // The saves made on other devices, before the game lists them.
        if ((await account.ready)?.user?.cloud) {
          dlNote({ phase: 'cloud saves' }, true);
          const abort = new AbortController();
          let step = null, skipShown = false;            // the cloud's last step (its own words), and the skip button shown
          overlay(() => `<h1>${t('Getting your cloud saves')}</h1><div class="row"><i class="spin"></i><span id="cloud-step">${step === null ? t('Asking the cloud…') : esc(step)}</span></div>
            <p style="margin:14px 0 0"><button id="cloud-skip"${skipShown ? '' : ' hidden'}>${t('Start without them')}</button></p>`, '', { 'cloud-skip': () => abort.abort() });
          status(() => t('Getting your cloud saves…'));
          const skip = setTimeout(() => { skipShown = true; if ($('cloud-skip')) $('cloud-skip').hidden = false; }, 5000);
          const onStep = (text, job) => {
            step = text;
            if ($('cloud-step')) $('cloud-step').textContent = text;
            // The cloud save that comes now: a tab closed meanwhile leaves it in the cloud at the next start.
            if (job && job.do !== 'up') visit.step(`getting ${job.name} from the cloud`, { cloudFile: job.name });
            else visit.step('sending saves to the cloud');
          };
          onStep.signal = abort.signal;
          try { await startCloud(FS, { replace: true, onStep }); }
          catch (e) { log(`page: cloud saves: ${e?.stack ?? e}`); }       // the game starts all the same
          clearTimeout(skip);
          overlay(startingBox);
          status(() => t('Starting the engine…'));
        }
        // Older copies (saves.js): Save backups off in the browser, once (backupsOffOnce), before the engine reads its
        // settings; then, with it off, every older copy goes (the ones of earlier visits only took room), and with it on
        // (the player chose it in Options) those of saves that are gone. Not when the folder was not read.
        if (folderRead) {
          let settings = null;
          try { settings = FS.readFile('/user/settings.txt', { encoding: 'utf8' }); } catch { /* none yet */ }
          const off = backupsOffOnce(settings);
          // The game's options the player chose (gameoptions.js), from the account or this browser, before the engine
          // reads the file: the same game on every device of the account.
          await account.ready;
          const mine = optionStore.current(), text = withOptions(off.text, mine);
          optionStore.flush();                               // the changes the account did not take last time, again
          if (off.changed || text !== off.text) {
            try {
              FS.writeFile('/user/settings.txt', text); sync();
              if (off.changed) log('page: older copies (save_backups) turned off in settings.txt, once');
              if (text !== off.text) log(`page: the game options kept for the player into settings.txt (${Object.keys(mine).join(', ')})`);
            } catch (e) { log(`page: settings.txt not written (${e?.message ?? e})`); }
          }
          off.text = text;
          const all = !backupsOn(off.text);
          // A save the cloud had (kept in the sync file, or lost from the cloud since: its files were dropped) keeps its older
          // copies here, also on a visit of an account with no Cloud Saves, which runs no sync: a cloud deletion never removes
          // the browser's files, except the copies made before the player removed that save on purpose on another device (the
          // list's markers). Names with no copy left are forgotten. tidyCopies never throws (account.js).
          const gone = tidyCopies(FS, { cloud, log, all });
          if (gone.n) { log(`page: removed ${gone.n} older copies${all ? ' (Save backups is off)' : ' of saves that are gone'} (${gone.bytes} bytes)`); sync(); }
        }
        log(`page: ${userFolderSizes(FS)}`);
        folderIn();
        M.removeRunDependency('user-folder');
      }));
    }],
    onRuntimeInitialized: () => {
      const M = window.Module, FS = M.FS;
      if (turnGone) return;                            // another tab took the game while this one started
      overlay('');
      status('');
      // The editor on its own (bigset.js): the user folder, the vault and the cloud saves are as on any start, but the
      // game's main is not called, so the engine's memory stays at its first 768 MB.
      running = !editorAlone;
      if (!editorAlone) snow.gameShows();              // a light snow over the picture, 20 s, once a visit (snow.js)
      dlNote({ phase: 'engine main' }, true);
      setTimeout(dlEnd, editorAlone ? 0 : 120000);     // no step of the game's own by then (a load without one): done
      visit.step(editorAlone ? 'in the editor on its own' : 'in the game');
      if (!editorAlone) {
        canvas.dataset.engine = '1';
        $('fullscreen').hidden = !layout.canFullscreen || isFullAlready();
        $('right-click').hidden = !TOUCH;
        canvas.focus({ preventScroll: true });
      }
      setInterval(sync, 15000);
      if (!editorAlone && typeof vault?.exports?.rt_web_choose_data_set === 'function' && choicePromising(info.chosen, { vaultActive: vault?.active, promising: typeof WebAssembly.promising === 'function' })) {
        M._rt_web_choose_data_set = WebAssembly.promising(vault.exports.rt_web_choose_data_set);
        M.chooseAsync = true;                            // datasets.js: ccall's async form
      }
      // A save file that was added or changed, and has stayed the same for 2 seconds (the game finished writing it),
      // goes to IndexedDB at once, not at the next 15-second write.
      // A save that the cloud sync wrote is not a save of the game: the watcher takes it as seen.
      // settings.txt changed (the game's Options box, or a change from Settings made): to the browser's storage at once,
      // and its options kept for the player (gameoptions.js).
      const settingsTime = () => { try { return FS.stat('/user/settings.txt').mtime.getTime(); } catch { return 0; } };
      let lastSettings = settingsTime();
      setInterval(() => {
        const now = settingsTime();
        if (now === lastSettings || handedOver) return;
        lastSettings = now;
        sync();
        try { optionStore.keep(optionsOfText(FS.readFile('/user/settings.txt', { encoding: 'utf8' }))); } catch { /* none */ }
      }, 2000);
      let lastSaves = savesSignature(FS), seen = lastSaves;
      watcher = { rebase() { lastSaves = seen = savesSignature(FS); } };
      setInterval(() => {
        if (handedOver) return;
        if (vault?.active) vaultRound();
        const now = savesSignature(FS);
        if (now !== lastSaves && now === seen) {
          if (now.length >= lastSaves.length) { toast(t('Saved in this browser')); if (!cloud) cloudHintOnce(); }
          checkSpace();
          lastSaves = now;
          sync();
          cloudAfterSave();
          yearLedger?.soon();                          // the year ledger looks a while later (yearbook.js)
        }
        seen = now;
      }, 2000);
      gameFS = FS;                                     // the year story reads the game's user folder from now on
      // The year ledger (yearbook.js): the finished seasons with the day first seen, for next year's story. Its first
      // look a while after the start (never in the game's way), with the account's cloud ledger when it has Cloud Saves.
      yearLedger = createYearLedger({ FS, readBlob, dir: SAVE_DIR, log, saving: () => crumbs.saving(), account: account.me?.user?.id ?? null, storage: (() => { try { return localStorage; } catch { return null; } })() });
      setTimeout(() => (ledgerAt.cloud ? yearLedger.setAccount(ledgerAt.id, { cloud: true }) : yearLedger.setAccount(ledgerAt.id).then(() => yearLedger.refresh())), 20000);
      yearCardRow();
      // Season review (review.js): from a save's row in Saved games and from Squad Hub's head; early access 'season-review'.
      const review = mountReview({ FS, readBlob, dir: SAVE_DIR, log, toast, access: () => featureAccess('season-review'),
        onCareer: (career) => yearLedger?.fillFrom(career),     // the year ledger's facts of its seasons (yearbook.js)
        signIn: () => account.open(), joining: () => account.waitForLegend() });
      account.onAccountChange(() => review.redraw());
      const editor = mountEditor({ openDatabases: editorAlone ? null : () => { $('editor').close(); $('saves-open').click(); showSavesTab('sets'); }, opensAlone, backToGame: editorAlone ? gameAgain : null, FS, sync, log, toast, dir: SAVE_DIR, onActivity: (state) => crumbs.editor(state), isRunning: () => running, review: (name) => review.open(name),
        access: () => scoutAccess(account.me, keptMember()), inviteKind: () => inviteKind(account.me), invite: () => account.open(), onPageKey,
        // Scout to shortlist: a feature in early access (features.js 'shortlist', early.js).
        // Scout a player: the same, 'scout-request'.
        shortlistAccess: () => featureAccess('shortlist'),
        requestAccess: () => featureAccess('scout-request'),
        nationAccess: () => featureAccess('nationality'),
        leagueAccess: () => featureAccess('league-club'),   // League and Club filters of the players (features.js)
        managerAccess: () => featureAccess('manager-attributes'),
        clubAccess: () => featureAccess('club-finances'),
        playerAccess: () => featureAccess('player-details'),
        ownClubAccess: () => featureAccess('own-club'),     // Create club and Create player of a data set (ownclub.js)
        coloursAccess: () => featureAccess('attribute-colours'),
        onColoursChange: () => gameColours.refresh(),
        joining: () => account.waitForLegend(),
        onSetChange: (name, what) => (what === 'deleted' ? setSync?.deleted(name) : setSync?.run()) });
      // The colours of the game's attribute numbers, from Help (gamecolours.js), with Squad Hub's: early access 'game-colours'.
      const gameColours = mountGameColours({ module: () => (editorAlone ? null : window.Module), access: () => featureAccess('game-colours'), log,
        signIn: () => account.open(), joining: () => account.waitForLegend() });
      account.onAccountChange(() => gameColours.refresh());
      $('help-colours-go-wrap').hidden = false;              // Help, Colours: a shortcut to that row of Settings
      account.onAccountChange(() => editor.redraw());      // joined or signed out: the open Scout follows
      $('editor-open').hidden = false;
      $('editor-open').onclick = () => editor.open();
      // With no game (the editor on its own), Use writes the choice into settings.txt for the next start.
      const sets = mountSetsPanel({ FS, root: SAVE_DIR, sync, log, toast, module: () => (editorAlone ? null : window.Module), cloud: () => setSync,
        edit: (name) => editor.openSet(name), create: () => editor.open(), changed: () => setSync?.run(), library: Boolean(info.library),
        early: () => ({ signedIn: Boolean(account.me?.user), offer: account.me?.offer ?? null }), signIn: () => account.open(),
        joining: () => account.waitForLegend() });
      account.onAccountChange(() => sets.refresh());       // a new Club Legend: an early database unlocks
      $('sets').hidden = false;
      $('saves-open').addEventListener('click', () => sets.render());
      setSync?.run();                                   // the cloud's data sets come in while the game starts
      settings.refresh();                               // the engine's early-access locks of new options (settings.js)
      $('help-tour-row').hidden = false;
      // The cards that waited for the game, one at a time; a Show me of What's new chosen before the game started.
      // The tour waits a moment for the bar's last buttons and the layout; not over a dialog or a box the page shows,
      // and after the cards (tryTour). Neither with the editor on its own: they wait for the game.
      if (!editorAlone) {
        cards.refresh();
        whatsNew.gameRuns();
        setTimeout(() => { tourWanted = true; tryTour(); }, 1500);
      }
      // Play (play.js): a save's Play button; with a game in play, through Restart Game's path.
      const player = mountPlay({ module: () => window.Module, log, toast, restart: () => window.Module.rtRestart(), isRunning: () => running });
      const savesPanel = mountSavesPanel({ FS, sync, log, report: () => report, cloud: () => cloud, promo: () => (cloud ? null : account.promo()),
        openPromo: () => { $('saves').close(); account.open(); }, edit: (name) => editor.openSave(name), play: player,
        review, t, tn, onLanguage,
        // Download for the PC game (pcsave.js): early access 'plain-pc-download'.
        pc: { access: () => featureAccess('plain-pc-download'), signIn: () => account.open() } });
      account.onAccountChange(() => savesPanel.redraw());
      mountTacticsPanel({ FS, sync, log, cloud: () => tacticSync });
      // A new version on the server (release.js): a button in the bar loads it the way Restart Game does, the saves
      // stored first; with a game in play the page asks first. The page never loads it by itself.
      let newPlay = '';                                 // the new version's version of online play (version.json play)
      watchRelease({ current: info?.release, onNew: (release, play) => {
        newPlay = play;
        log(`page: a new version is out (${release}, online play ${play || '?'}; this page runs ${info.release}, online play ${onlineVersion(info) || '?'})`);
        $('update').hidden = false;
        toast(t('A new version of the game is out. Press New version at the top when it suits you: your saves are stored first.'), { ms: 10000 });
      } });
      // A tab hosting an online game always asks (release.js updateAsk): the reload ends the game for the friends in it.
      const updateQuestion = {
        'host-same': () => t('Reloading ends your online game for your friends. Online play does not need this new version: you can finish the game first and load it after. What you did since your last save is lost. Load the new version now?'),
        'host-new': () => t('Reloading ends your online game for your friends. Online play needs this new version: after the reload, host the game again, and your friends reload the page to join. What you did since your last save is lost. Load the new version now?'),
        host: () => t('Reloading ends your online game for your friends. What you did since your last save is lost. Load the new version now?'),
        game: () => t('Load the new version now? The game in play closes: what you did since your last save is lost.'),
      };
      $('update').onclick = async () => {
        if (!running) { leaving = true; location.reload(); return; }
        // An engine without rt_web_in_game (before Play) cannot say: it asks, as for a game in play.
        const inGame = typeof M._rt_web_in_game === 'function' ? M._rt_web_in_game() : true;
        const hosting = Boolean(online?.hosting());
        // A host: the server's play now, not the first new release's (review C178: a second deploy may have changed it).
        if (hosting) newPlay = await serverPlay();
        const ask = updateAsk({ hosting, inGame, play: info?.play ?? '', newPlay });
        if (ask && !confirm(updateQuestion[ask]())) return;
        if (ask?.startsWith('host')) log(`page: New version while hosting (${ask}): the host chose to load it`);
        M.rtRestart();
      };
      checkSpace();
      const onHide = () => {
        if (handedOver) return;
        if (vault?.active) vaultRound({ force: true });
        sync();
        if (cloudBehind && running) cloudAfterSave(true, true);         // a large save held back goes now
        cloud?.leaveNotes();                // a save not in the cloud yet: a note for the other devices (keepalive)
      };
      addEventListener('pagehide', onHide);
      document.addEventListener('visibilitychange', () => { if (document.hidden) onHide(); });
      keepCopyWhenQuiet();
      if (editorAlone) { aloneStarted(editor); return; }
      keyboard = mountKeyboard({ log, layout, toast });
      // What the engine says about itself, a few times a second: the size of its picture, and the text entry that takes
      // keys (user32.c). An engine built before these calls has neither; the page then works without them.
      const picture = M._rt_web_picture, typingRow = M._rt_web_typing_row;
      if (typeof picture === 'function' || typeof typingRow === 'function') {
        const poll = setInterval(() => {
          try {
            const v = typeof picture === 'function' ? picture() : 0;
            if (v) layout.setPicture(v >>> 16, v & 0xffff);
            if (keyboard && typeof typingRow === 'function') keyboard.setTypingRow(typingRow());
          } catch (e) {
            clearInterval(poll);
            log(`page: the engine's state calls stopped: ${e}`);
          }
        }, 200);
      }
      // The game's long jobs (a new game's stages) in the bar's status, with their share and time (progress.js).
      if (typeof M._rt_web_progress === 'function') {
        progress = watchProgress({ read: () => M._rt_web_progress(), set: status });
        const ticks = setInterval(() => {
          if (!running) { clearInterval(ticks); return; }  // stopped, failed or handed over: its message stays in the bar
          try { progress.tick(); } catch (e) { clearInterval(ticks); log(`page: the engine's progress stopped: ${e}`); }
        }, 250);
      }
      keepAwake();
      log(`page: main(${M.arguments.join(' ')})`);
      try {
        const quiet = (e) => e?.name === 'ExitStatus' || e?.name === 'EngineLetGo';   // an exit, or the page's own stop
        const r = M.callMain(M.arguments);
        if (r && typeof r.then === 'function') {
          engine.ended = r.then(() => {}, () => {});
          r.catch((e) => {
            if (quiet(e)) return;
            running = false;
            if (e === undefined || e === null) {
              log(`page: the engine's run ended with ${e} and no error (no stack: the browser gave none)`);
              log(memoryNowLine({ module: window.Module ?? null }));     // Firefox: was memory high? (the log keeps only the last lines)
            }
            logStack(e);
            fail({ key: 'The game stopped' }, e === undefined || e === null
              ? { key: 'the engine ended without an error message. Send to the developer: the log says what it did last.' } : String(e));
          });
        }
        player.resume();                                 // a Play that restarted the game: the save it asked for
      } catch (e) {
        if (e?.name !== 'ExitStatus' && e?.name !== 'EngineLetGo') { running = false; logStack(e); fail({ key: 'The game stopped' }, String(e)); }
      }
    },
    onExit: (code) => {
      running = false;
      visit.end();
      // Exit right after a save: the save is stored before the box says the game ended (closing the tab meanwhile
      // asks first), where an ordinary write would leave a file of the last moment for later.
      const stored = storeEverything();
      if (code === 0) {
        status(() => t('Saving…'));
        overlay(() => `<h1>${t('The game ended')}</h1><p>${t('Your saves go to this browser\'s storage…')}</p>`);
        stored.finally(() => {
          status(() => t('The game ended'));
          overlay(() => `<h1>${t('The game ended')}</h1><p>${t('Reload the page to play again. Your saves stay in this browser.')}</p>`);
        });
      } else if (lines.slice(-20).some((l) => MEMORY_FATAL.test(l))) {
        memoryRefused(lines.slice(-20).map((l) => MEMORY_FATAL.exec(l)).filter(Boolean).pop()[1]);
      } else if (refusedLoad(lines)) {
        // The game refused a save (incomplete, a damaged season part, or a database too different from this game's) and, as the original does after a failed
        // load from Restore Saved Game, ended (endtext.js): said plainly, with what to do.
        const r = refusedLoad(lines);
        // The box's reason in the page's language (a message: the log and the report keep the English).
        const why = { 'This save is incomplete. Load an earlier save.': { key: 'This save is incomplete: the game stopped while it was being written.' },
          'This saved game cannot be loaded. Its season data is damaged, or it comes from a newer version of the Bosman Edition.':
            { key: 'Its season data is damaged, or it comes from a newer version of the Bosman Edition.' },
          // A save of CM 01/02 from a database whose names this game cannot match (season.c key_comps_check 2).
          "This save's database is too different from this game's to load it.":
            { key: "Its database is too different from this game's: load it in the program it was made with." } }[r.box] ?? r.box;
        fail({ key: 'The save did not load' }, r.save
          ? { key: '{name} cannot be loaded. {why} After a save it cannot load, the game closes, as the original does. Press Start again and load another save: Saved games keeps the older copies of each save.', vars: { name: r.save, why } }
          : { key: 'That save cannot be loaded. {why} After a save it cannot load, the game closes, as the original does. Press Start again and load another save: Saved games keeps the older copies of each save.', vars: { why } },
        { quiet: true });
      } else if (gameFileUnread(lines)) {
        const g = gameFileUnread(lines);
        fail({ key: 'A game file could not be read' }, g.full
          ? { key: 'The game file {path} could not be read, and the disk or the browser\'s room for this site is full. Free some space, then load the page again. Your saves stay in this browser.', vars: { path: g.path } }
          : { key: 'The game file {path} could not be read from the browser\'s cache or the server. Load the page again. Your saves stay in this browser.', vars: { path: g.path } });
      } else {
        const box = fatalBox();
        fail({ key: 'The game ended with code {code}', vars: { code } }, box
          ? { key: 'The game stopped on an error of its own: "{text}" (at {site}). Send to the developer, with the save you loaded, so it can be looked at. Your saves stay in this browser.',
            vars: { text: box.text, site: box.site } }
          : { key: 'Help, Engine log says why. Your saves stay in this browser.' });
      }
    },
    // The engine stopped itself (Emscripten's abort: a C abort(), an assert, a runtime check). A bare abort() comes
    // with no message and no stack (a player's Firefox reported only "The game stopped: undefined"): the stack of this
    // moment is logged instead, which names the game's and the runtime's functions that called it.
    onAbort: (what) => {
      if (engine.letGo) return;
      running = false;
      const told = what !== undefined && what !== null && String(what) !== '';
      log(`page: the engine stopped itself (abort)${told ? `: ${String(what)}` : ' without a message'}`);
      logStack(what?.stack ? what : new Error('abort'));
      fail({ key: 'The game stopped' }, told ? String(what) : { key: 'the engine stopped itself (abort) without a message. Send to the developer: the log says where.' });
    },
  };
  // The engine's script is asked for twice before the page gives up: a player's Firefox, its game files all in the
  // browser, lost this one request alone (a report of 4 December 2026), as a dropped connection or a server that
  // restarts for a deploy does. A script's error says nothing of why, so the second try comes 2 s later.
  const load = (tries) => {
    const s = document.createElement('script');
    s.src = engineUrl(info.chosen, 'cm0102_recomp.js');
    s.onerror = () => {
      s.remove();
      if (tries > 1) {
        log('page: the engine\'s script did not load: asking the server again in 2 s');
        setTimeout(() => load(tries - 1), 2000);
        return;
      }
      fail({ key: 'The engine did not load' }, { key: 'The server did not give {file}.', vars: { file: `${info.chosen.base}cm0102_recomp.js` } });
    };
    document.body.appendChild(s);
  };
  load(2);
}

// What the engine needs of the browser. Each hard requirement that fails is a reason the game cannot run, and the page
// stops before it downloads anything. The warnings are things that make it worse, not impossible.

// An iPhone or an iPad, by name, or null: every browser there is WebKit inside (Chrome too), so the answer is the
// system's version, not another browser. An iPad asks for the desktop site and says Mac, with a touch screen.
function appleMobile() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iPad';
  return null;
}

// The words for a browser that does not give the engine its memory: the check before the download, and the engine's own
// refusal after it (an iPhone or iPad, whose check is light; any device whose game grew past what its browser gives:
// the engine's memory grows with the game since the compact layout, memcheck.js). The size is the engine's at its
// start, or what the game needed when the engine was refused more ("the game needs 900 MB", host/web.c ensure).
const memoryProblem = (error) => ({ key: MEMORY_KEY,
  vars: { size: Number(/the game needs (\d+) MB/.exec(error)?.[1]) || ENGINE_NEED_MB, error } });
// The engine was refused its memory when it was made or grown (host/web.c ensure: "the browser gave no more memory"):
// the error box with the title and words of a blocked browser (its report, and Send to the developer, as any stop).
function memoryRefused(error) {
  const p = memoryProblem(error);
  log(`page: blocked late: ${english(p)}`);
  fail({ key: 'This browser cannot run the game' }, p);
}

// Each problem and warning is a text as english() and shown() take them: the log and the statistics get the English.
async function requirements(info) {
  const problems = [], warnings = [];
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.instantiate !== 'function') {
    problems.push({ key: 'This browser has no WebAssembly, which the engine is made of.' });
    return { problems, warnings };
  }
  if (info.chosen.suspend !== 'asyncify' && !hasJspi())
    problems.push(appleMobile()
      ? { key: 'The engine needs JSPI, a WebAssembly feature that this {device} does not have yet. {system} 27 has it, in every browser (Safari and Chrome alike): update in Settings, General, Software Update, then open the game again.',
        vars: { device: appleMobile(), system: appleMobile() === 'iPad' ? 'iPadOS' : 'iOS' } }
      : { key: 'The engine needs JSPI, a WebAssembly feature that this browser lacks, and this server has no engine for other browsers. Chrome 137 or later has it, and Safari 27 (iOS and iPadOS 27, in every browser of an iPhone or iPad).' });
  // The engine's memory at its start, on a memory that is then dropped: in a Worker that is ended at once, so the check's
  // memory is gone before the engine's own is made (memcheck.js). An iPhone or iPad gets a light check in the page: a
  // memory of one page with the engine's maximum, as a second large memory before the download costs a tab there what
  // iOS counts (the owner's go, 10 December 2026); the engine's own refusal later gets the same words (memoryRefused).
  const memory = await memoryCheck({ light: Boolean(appleMobile()) });
  if (memory.error !== null) problems.push(memoryProblem(memory.error));
  log(`page: the memory check (${ENGINE_NEED_MB} MB at the engine's start, ${memory.how === 'light' ? 'the light check of an iPhone or iPad'
    : memory.how === 'worker' ? 'in a worker, ended at once' : 'in the page'}): ${memory.error === null ? 'given' : memory.error}`);
  if (typeof indexedDB === 'undefined') warnings.push({ key: 'This browser keeps no data for the page (a private window?): saves are lost when the tab closes.' });
  return { problems, warnings };
}

// The invite before the game (the owner, 11 December 2026: "let's wrap up this year", as the slides; the mockups
// docs/design/year-story/invite-*.png): once in this browser while the story is on (christmas.js cardOn, the page's
// clock), for a player with a save here (vault.js savesInStorage), signed in or not; the game, or the start box, comes
// only after the choice, so it is never over a game. Afterwards the start box has a small chip to the story, and Help its
// line. files.json yearInvite: false (the checks' stand-in site) turns both off.
let yearSavesHere = 0, yearInviteOff = false;
const YEAR_SAVES_MS = 1500;                          // the most the start waits to know whether there are saves
const inviteHtml = () => `<div class="yi-snow" aria-hidden="true"></div><div class="yi-k">${esc(t('Your 2026 in CM'))}</div>
  <h1 class="yi-h">${esc(t("Let's wrap up your {year}.", { year: STORY_YEAR }))}</h1>
  <p class="yi-p">${esc(t('Your seasons, your trophies, your hero: your year, slide by slide.'))}</p>
  <div class="yi-pitch" aria-hidden="true"><div class="yi-goal"></div><div class="yi-ball"></div></div>
  <div class="yi-row"><button class="yi-go" id="yi-watch"><span aria-hidden="true">▶</span> ${esc(t('Watch your year'))}</button>
    <button class="yi-later" id="yi-start">${esc(t('Start the game'))}</button></div>`;
// The way into the year story after the invite (the owner, 12 December 2026: "I liked this kind of wrap 2026 year style
// button, just add an X to close"; docs/design/year-story/invite-chip-*.png): the pill "▶ Your 2026 in CM" with a ✕
// inside, while the story is on, for a player with a save here. Above the start box while it shows; in the bar on every
// other screen of a laptop or a tablet (index.html #year-pill; a narrow screen has no room in its bar: Help's line is
// the way in there). Its ✕ closes both for good in this browser (STRIP_KEY, this year's; next year's story has its own).
// It took the place of the strip under the bar (11 December), by the owner's choice; Help keeps its line.
const STRIP_KEY = `cm0102-year-chip-${STORY_YEAR}`;
let startBoxUp = false;
function yearWayIn() {
  let had = false, closed = false;
  try { had = localStorage.getItem(INVITE_KEY) === '1'; closed = localStorage.getItem(STRIP_KEY) === 'closed'; } catch { /* not kept: not shown */ }
  return cardOn() && !yearInviteOff && yearSavesHere > 0 && had && !closed;
}
function yearPill() { $('year-pill').hidden = startBoxUp || !yearWayIn(); }
const yearChip = () => (yearWayIn()
  ? `<span class="yi-chip" id="yi-chip-wrap"><button type="button" class="yi-chip-open" id="yi-chip"><span class="yi-play" aria-hidden="true">▶</span>${esc(t('Your 2026 in CM'))}</button><button type="button" class="yi-chip-x" id="yi-chip-x" aria-label="${esc(t('Close'))}" title="${esc(t('Close'))}"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" fill="none"/></svg></button></span>`
  : '');
const closeYearWayIn = () => {
  try { localStorage.setItem(STRIP_KEY, 'closed'); } catch { /* shown again next time */ }
  log('page: year story pill: closed for good');
  $('year-pill').hidden = true;
  $('yi-chip-wrap')?.remove();
};
$('year-pill-open').onclick = () => { log('page: year story pill: opened the story'); openYearCard({ from: $('year-pill-open') }); };
$('year-pill-x').onclick = () => {
  closeYearWayIn();
  if (running) setTimeout(backToGame);               // the keys back to the game, as after the bar's buttons (review C103)
};
async function yearInvite(info) {
  try { await yearInviteStep(info); } finally { yearPill(); }
}
async function yearInviteStep(info) {
  yearInviteOff = info?.yearInvite === false;
  if (!cardOn() || yearInviteOff) return;
  // The lookup has YEAR_SAVES_MS (the owner, 11 December 2026: a stuck browser storage must never keep a player from
  // the game): past it, no invite and no chip this time, not marked as had (it may show next visit); its late answer
  // is dropped.
  const counted = await Promise.race([
    savesInStorage().then((l) => l.length, (err) => { log(`page: year story invite: the saves not counted: ${err?.message}`); return 0; }),
    new Promise((r) => setTimeout(() => r(null), YEAR_SAVES_MS)),
  ]);
  if (counted === null) { log(`page: year story invite: skipped: the browser's storage did not say within ${YEAR_SAVES_MS / 1000} s whether there are saves`); return; }
  yearSavesHere = counted;
  let seen = false;
  try { seen = localStorage.getItem(INVITE_KEY) === '1'; } catch { /* not kept: shown this time */ }
  if (!inviteDue({ on: true, seen, saves: yearSavesHere })) return;
  const had = () => { try { localStorage.setItem(INVITE_KEY, '1'); } catch { /* shown again next time */ } };
  log(`page: year story invite shown (${yearSavesHere} save${yearSavesHere === 1 ? '' : 's'} here)`);
  status(() => t('Ready'));
  await new Promise((done) => overlay(inviteHtml, 'year-invite', {
    'yi-watch': () => { had(); log('page: year story invite: Watch your year'); openYearCard({ from: $('yi-watch') }); },
    'yi-start': () => { had(); log('page: year story invite: Start the game'); done(); },
  }));
  overlay('');
}

function blocked(problems, note = { key: 'Nothing was downloaded.' }) {
  keepCopyWhenQuiet({ after: 0 });                   // a load that never starts the engine keeps the copy fresh too
  stopped = true;                                    // no game to wait for: the cards show with the box (cards.js)
  try { cards.refresh(); } catch { /* before the cards are made: they read stopped then */ }
  status(() => t('This browser cannot run the game'));
  const device = appleMobile();
  overlay(() => `<h1>${t('This browser cannot run the game')}</h1><ul>${problems.map((p) => `<li>${esc(shown(p))}</li>`).join('')}</ul>
    <p>${esc(shown(blockedNote(problems, device)))} ${esc(shown(note))}</p>`, 'error');
}

// The download's cuts for WebKit (Safari, every browser of an iPhone or iPad), where the tab's memory runs out first
// (the owner's iPhone, 9 December 2026: restarts in the first download, then a stop while the engine started): two
// connections instead of six, language.ldb fetched on its own, and on an iPhone or iPad no trial compile of the engine.
// The game files and the engine are the same; only how they come changes.
const ALONE = /(^|\/)language\.ldb$/i;
function webkitCuts() {
  const wk = webkit();
  return { webkit: wk, conns: wk ? WEBKIT_CONNECTIONS : CONNECTIONS, trialCompile: !appleMobile() };
}

// The engine file itself, compiled once while the game files download: a browser that lacks a WebAssembly feature the
// engine uses fails here, and the download of the game files stops.
async function engineCompiles(info) {
  try {
    await WebAssembly.compileStreaming(fetch(engineUrl(info.chosen, 'cm0102_recomp.wasm')));
    return null;
  } catch (e) {
    return e.message ?? String(e);
  }
}

// The speed of the download over the last few seconds, and the time left at that speed.
function meter(total) {
  const marks = [];
  return (got) => {
    const now = performance.now();
    marks.push([now, got]);
    while (marks.length > 2 && now - marks[0][0] > 4000) marks.shift();
    const [t0, g0] = marks[0];
    const rate = now - t0 > 400 ? (got - g0) / ((now - t0) / 1000) : 0;
    if (!(rate > 0)) return '';                       // none yet, or a try that failed was taken back
    const left = (total - got) / rate;
    return ` · ${mb(rate)}/s · ${left < 90 ? t('about {n} s left', { n: Math.max(1, Math.round(left)) }) : t('about {n} min left', { n: Math.round(left / 60) })}`;
  };
}

// ---- One tab at a time ----
// Every tab of the game writes the same storage: the user folder (IDBFS) and the vault. A write of one tab removed what
// another had stored meanwhile: a new save went that way, and its Download was an empty file, which an upload refuses as
// "too short to be a saved game". So one tab plays at a time. The tab that runs the game holds a Web Lock; a tab that wants to start
// asks it to stop (BroadcastChannel), and it ends its game, puts its saves in the storage and lets the lock go. A
// browser without Web Locks starts as before.
const TURN = 'cm0102-game';
const TURN_WAIT = 90000;                               // for the other tab to stop: its storing can take a while
let turnRelease = null, startAbort = null, turnClient = null;
const turnChannel = (() => { try { return new BroadcastChannel(TURN); } catch { return null; } })();
const timeoutSignal = (ms) => { const c = new AbortController(); setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms); return c.signal; };
const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => {}), new Promise((r) => setTimeout(r, ms))]);

// true when this tab has the turn (options: those of navigator.locks.request), false when another tab kept it.
function takeTurn(options = {}) {
  if (typeof navigator.locks?.request !== 'function') return Promise.resolve(true);
  return new Promise((ok, bad) => {
    let granted = false;
    navigator.locks.request(TURN, options, (lock) => {
      if (!lock) { ok(false); return undefined; }
      granted = true;
      ok(true);
      navigator.locks.query?.().then(({ held }) => { turnClient = held.find((l) => l.name === TURN)?.clientId ?? null; }).catch(() => {});
      return new Promise((release) => { turnRelease = release; });
    }).catch((e) => {
      if (granted) { turnRelease = null; stopHere(false); return; }   // taken without asking: Play here anyway
      if (e?.name === 'AbortError' || e?.name === 'TimeoutError') ok(false); else bad(e);
    });
  });
}

// This tab stops for another one: the game ends, the saves go to the storage (store), then nothing of this tab writes
// there again and the lock goes.
async function stopHere(store) {
  if (turnGone) return;
  visit.end();
  turnGone = true;
  log(`page: the game moves to another tab${store ? ': it stops here, and the saves go to the browser\'s storage first' : ''}`);
  running = false;
  if (!store) handedOver = true;                       // the other tab plays already: not one more write from here
  startAbort?.abort();
  status(() => t('The game moved to another tab'));
  overlay(() => `<h1>${t('The game moves to another tab')}</h1><div class="row"><i class="spin"></i>${store ? t('Your saves go to this browser\'s storage first.') : t('The game here stops.')}</div>`);
  await within(letEngineGo(), 10000);
  // An engine whose sleep cannot be ended (Asyncify) plays on behind the box: at least its sound stops.
  try { window.Module?.SDL2?.audioContext?.suspend?.(); } catch { /* no sound */ }
  // The lock stays until the store is done, however long it takes: the asking tab must not read the storage while this
  // one still writes it (a review found the 60 s cap that was here). A store that never ends: the asking tab offers
  // Play here anyway after its own wait.
  if (store) await storeEverything().catch((e) => log(`page: the store before the hand-over: ${e?.message ?? e}`));
  handedOver = true;
  turnRelease?.();
  turnRelease = null;
  for (const id of ['saves-open', 'editor-open', 'kbd-open', 'right-click']) if ($(id)) $(id).hidden = true;   // they would change nothing stored
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  overlay(() => `<h1>${t('The game moved to another tab')}</h1><p>${store ? t('It runs in the other tab now, with your saves.')
    : t('Another tab took it without waiting for this one: what this tab had not put in the browser\'s storage yet is not there.')}
    ${t('You can close this one.')}</p>
    <div class="row"><button class="primary" id="turn-back">${t('Play here')}</button></div>`, '', { 'turn-back': () => { leaving = true; location.reload(); } });
}
turnChannel?.addEventListener('message', (e) => { if (e.data?.type === 'take' && turnRelease) stopHere(true); });

// Whether this tab still has the turn, as the browser says now. A tab whose turn another took without asking (Play here
// anyway, while this one was paused) learns it from its lock request only later: each write of the storage asks first.
async function stillMine() {
  if (handedOver) return false;                        // not before: a hand-over stores the saves first, with the turn
  if (!turnClient || typeof navigator.locks?.query !== 'function') return true;
  try {
    const { held } = await navigator.locks.query();
    return held.some((l) => l.name === TURN && l.clientId === turnClient);
  } catch { return true; }
}

// A page of the game from before one tab at a time runs in another tab and keeps the saves' storage open (vault.js,
// VAULT_VERSION): this one waits until that tab is closed or loaded again, and says so.
function olderPageBlocks(on) {
  if (turnGone) return;                                // this tab handed over meanwhile: its box says so
  if (on) {
    log('page: an older page of the game, in another tab, keeps the saves\' storage open: waiting until it is closed or loaded again');
    status(() => t('The game is open in another tab'));
    overlay(() => `<h1>${t('The game is open in another tab')}</h1><p>${t('An older page of the game runs in another tab or window of this browser.')} ${
      t('Close that tab or load it again: the game then goes on here by itself.')} ${t('Two at once would delete each other\'s saves.')}</p><div class="row"><i class="spin"></i>${t('Waiting for the other tab…')}</div>`);
  } else {
    log('page: the other tab let the saves\' storage go');
    status(running ? '' : () => t('Starting the engine…'));
    overlay(running ? '' : startingBox);
  }
}

// Before the game files load: true when this tab may run the game. A Restart's reload can come before the page it
// replaces is gone, so the first try waits a moment.
async function myTurn() {
  try {
    if (await takeTurn({ signal: timeoutSignal(1500) })) return true;
  } catch (e) { log(`page: one tab at a time did not work here (${e?.message ?? e}): the game starts`); return true; }
  log('page: the game runs in another tab of this browser');
  await new Promise((r) => {
    status(() => t('The game is open in another tab'));
    overlay(() => `<h1>${t('The game is open in another tab')}</h1>
    <p>${t('CM 01/02 runs in another tab or window of this browser.')} ${t('One may play at a time: two would delete each other\'s saves from the browser\'s storage.')}</p>
    <p class="small">${t('Play here stops the game in the other tab, after it puts its saves in the browser\'s storage.')} ${
      t('What was not saved in the game is lost there, as when that tab closes.')}</p>
    <div class="row"><button class="primary" id="turn-take">${t('Play here')}</button></div>`, '', { 'turn-take': () => r() });
  });
  for (;;) {
    status(() => t('Stopping the game in the other tab…'));
    overlay(() => `<h1>${t('Stopping the game in the other tab')}</h1><div class="row"><i class="spin"></i>${t('Its saves go to the browser\'s storage first.')}</div>`);
    turnChannel?.postMessage({ type: 'take' });
    let got = false;
    try { got = await takeTurn({ signal: timeoutSignal(TURN_WAIT) }); } catch (e) { log(`page: ${e?.message ?? e}`); }
    if (got) { log('page: the other tab stopped; the game runs here'); return true; }
    log(`page: the other tab did not stop in ${TURN_WAIT / 1000} s`);
    const choice = await new Promise((r) => {
      status(() => t('The other tab did not stop'));
      overlay(() => `<h1>${t('The other tab did not stop')}</h1><p>${t('It does not answer: the browser may have paused it.')} ${
        t('Close the other tab or window of this site, then press Try again.')} ${
        t('Play here anyway starts the game here at once; the other tab then stops when it wakes, without storing what it had not stored yet.')}</p>
      <div class="row"><button class="primary" id="turn-again">${t('Try again')}</button><button id="turn-steal">${t('Play here anyway')}</button></div>`, 'error',
      { 'turn-again': () => r('again'), 'turn-steal': () => r('steal') });
    });
    if (choice === 'steal') {
      log('page: the game runs here; the other tab stops when it wakes');
      if (await takeTurn({ steal: true })) return true;
    }
  }
}

// Which release the site runs, for a player telling support: Help's first line names the Bosman Edition release this tab
// loaded (files.json game; no build id), and nothing when none is known. The preview site says Beta in the bar.
function showRelease(game, preview) {
  const beta = $('beta'), el = $('help-version');
  if (beta) beta.hidden = !preview;
  if (!el) return;
  const draw = () => { el.textContent = ` · ${t('Game version: Bosman Edition {release}', { release: game })}`; };
  el.hidden = !/^\d+\.\d+\.\d+$/.test(game ?? '');
  if (!el.hidden) { draw(); onLanguage(draw); }
}

// Online play: made once files.json is read, so Settings has its Online tab before the game starts.
let online = null;
function mountOnline(info) {
  // Online play in the browser (online.js; docs/specs/2026-12-14-browser-online-play-spec.md): the engine's network goes
  // through this. It is on where the server names a lobby (CM_ONLINE_URL). Joining a friend's game is free for every
  // player; hosting is for members, and for Club Legends while it is early (onlineui.js hostAccess; the server's host
  // pass says the same). ?join=<code> opens a friend's invite: the game walks its own screens to the game (win/invite.c).
  online = createOnline({ base: info.online ?? '', version: onlineVersion(info), log,
    hostPass: () => fetchHostPass() });
  online.configure({ enabled: Boolean(info.online) });
  // The Network tab's Test (Options box): its success line in the page's language (the engine's box draws it).
  online.configure({ testLine: (ms) => t('Lobby reachable ({ms} ms)', { ms }) });
  // A join refused for another version (a tab of another engine): the game's box says it in the page's language.
  online.configure({ versionLine: () => t("The host and you run different versions of the site's game. Reload the page, then join again. If it still does not work, the host should reload the page and host the game again.") });
  // A host who closes the tab or leaves the page ends the game at once (review C145): the lobby entry goes (a DELETE with
  // keepalive) and the relay connection closes normally, so the friends get "the host left" and not ten minutes of the
  // host away. A phone that switches apps fires no pagehide: its game waits for it (the relay's host away).
  // With online-reload-pause (reloadpause.js, Club Legends first) a reload or a close is a pause: the relay holds the
  // game 5 minutes and the next page offers to resume it.
  addEventListener('pagehide', () => { if (onlineUi?.reloadPause) onlineUi.reloadPause.pageHide(); else online.stop(); });
  // ?via=open: the invite came from Open games; its join counts against the host's Open games limit (C169).
  // An invite is used once (invitenote.js; the owner, 17 December 2026): the address loses join and via now, and a
  // restart before the engine takes the invite finds it in the tab's note.
  // A reload during a live joined game does not walk back to it: the page offers the way back, once (back; onlineui.js).
  const { code: joinCode, open: fromOpen, back, search: rest, changed } = takeInvite({ search: location.search, storage: tabStorage });
  if (changed) { try { history.replaceState(history.state, '', `${location.pathname}${rest}${location.hash}`); } catch { /* the address keeps it */ } }
  online.configure({ onInviteTaken: () => inviteTaken(tabStorage), onInviteGone: () => inviteForget(tabStorage) });
  if (back) log(`page: online: this tab was in the online game ${back.code}: the way back is offered, not taken`);
  let pageGone = false;
  addEventListener('pagehide', () => { pageGone = true; });
  const watchJoin = joinWatcher({ storage: tabStorage, live: () => online.joinedCode(), leaving: () => pageGone || leaving });
  setInterval(() => watchJoin(), 1000);
  if (joinCode && online.invite(joinCode, { open: fromOpen })) log(`page: online: the invite ${joinCode}${fromOpen ? ' (Open games)' : ''}${changed ? '' : ', carried over the restart'}`);
  // A phone hosts only with online-phone-host (phonehost.js, an experiment): the screen kept on, and the game saved when
  // the host leaves the page, then stored at once (a phone stops the page soon after).
  if (info.online) onlineUi = mountOnlineUi({ online, account, joinCode, backTo: back, toast, log, onPageKey, isRunning: () => running,
    phone: phoneKind(navigator.userAgent, navigator.maxTouchPoints ?? 0),
    onSaved: () => { sync(); if (vault?.active) vaultRound({ force: true }); },
    // Join from Settings: the saves go to the browser's storage, then the page loads the invite.
    restartTo: (url) => { running = false; leaving = true; const go = () => { location.href = url; }; storeEverything().then(() => letEngineGo()).then(go, go); setTimeout(go, 15000); } });
}

async function start() {
  overlay(() => `<div class="row"><i class="spin"></i>${t('Checking the files…')}</div>`);
  status(() => t('Checking the files…'));
  let info;
  try {
    const r = await fetch('/files.json');
    info = await r.json();
    tabGameSet(r.ok ? info?.game ?? null : null);
    showRelease(r.ok ? info?.game : null, info?.channel === 'preview' || info?.preview === true);
    if (info?.channel !== 'preview') replay = null;                // the replay of the start is the preview's only
    mountReplay(info);
    mountPretend(info);
    if (replay) log(`page: replaying the start as a ${replay} player`);
    // The Club Legends preview (preview.js): the game is for a Club Legend or an admin; the others get its box.
    if (r.status === 403 && info?.preview) { showPreviewGate(info); return; }
  }
  catch (e) { tabGameSet(null); fail({ key: 'The server does not answer' }, String(e)); return; }
  hopBase = typeof info.hop === 'string' && /^https?:\/\//.test(info.hop) ? info.hop : null;
  mountOnline(info);
  info.chosen = pickEngine(info);
  await copyStep(info);
  if (!info.chosen) { fail({ key: 'The engine is not built' }, { key: 'Build it first: web/README.md, step 4.' }); return; }
  log(deviceMemoryLine());
  if (editorAlone) log(`page: the editor on its own, for the data set ${editorAlone.set}: the game does not start in this visit`);
  log(`page: engine ${info.chosen.base} (${info.chosen.suspend ?? 'unknown'} build, version ${info.chosen.version})${info.chosen.forced ? `; chosen with ?engine=${info.chosen.forced}` : info.chosen.firefox ? '; Firefox gets the Asyncify build (its JSPI ended games with no error)' : hasJspi() ? '' : '; this browser has no JSPI'}`);
  if (forcedEngine() && !info.chosen.forced) log(`page: ?engine=${forcedEngine()} asked for, but this server or browser cannot run that build: the normal engine runs`);
  if (info.missing.length) {
    fail({ key: '{n} game files are missing or of another size', vars: { n: info.missing.length } },
      { key: 'First: {files}. CM_GAME_DIR must hold the clean files (web/README.md, step 3).', vars: { files: info.missing.slice(0, 6).map((m) => m.path).join(', ') } });
    return;
  }
  stats = startStats({ info, log, isRunning: () => running, inGame: () => Boolean(window.Module?._rt_web_in_game?.()), state: folderState, inPlay: () => saveInPlay(), signedIn: () => Boolean(account.me?.user),
    names: () => namesIn(window.Module?.FS),
    extra: () => ({ engine: `${info.chosen.suspend ?? 'unknown'} ${info.chosen.version}`, vault: Boolean(vault?.active), cloud: Boolean(account.me?.user?.cloud) }) });
  mountStatsChoice(info);
  // The page's footer, with the video guides (CM_YOUTUBE_URL), again in a language chosen later.
  const footer = () => {
    $('made').innerHTML = madeWith(info.maker);
    if (info.youtube) $('made').insertAdjacentHTML('beforeend', ` · <a href="${esc(info.youtube)}" target="_blank" rel="noopener">${t('Video guides')}</a>`);
  };
  footer();
  onLanguage(footer);
  // The video guides: in the footer and in Help.
  if (info.youtube) {
    for (const a of document.querySelectorAll('a.youtube')) a.href = info.youtube;
    $('help-videos').hidden = false;
  }
  // Buy me a coffee (CM_COFFEE_URL on the server): in the bar and in Help.
  if (info.coffee) {
    for (const a of document.querySelectorAll('a.coffee')) a.href = info.coffee;
    $('coffee-open').hidden = false;
    $('help-coffee').hidden = false;
  }
  if (info.stats) {
    report = mountReport({ release: () => info?.release ?? '', FS: () => window.Module?.FS ?? null, lines: () => lines, who: () => stats?.who?.() ?? {}, inPlay: () => saveInPlay(), log });
    $('help-report').hidden = false;
    $('help-report-open').onclick = () => { $('help').close(); report.open({ where: 'Help' }); };
    $('help-machine-report').hidden = false;
    $('help-machine-report').onclick = () => { $('account').close(); report.open({ where: 'Settings, a better word' }); };
    // The developer's answers to this player's reports (answers.js): asked now and at each change of account.
    const answers = answersPanel = mountAnswers({ box: $('help-answers'), list: $('help-answers-list'), helpOpen: $('help-open'), help: $('help'),
      who: () => stats?.who?.() ?? {}, signedIn: () => Boolean(account.me?.user), toast, log });
    // Another account (signed in, out, or another one): what was shown goes at once; the same account (its level,
    // Membership or statistics changed): asked again.
    let answersFor = account.me?.user?.email ?? null;
    answers.refresh();
    account.onAccountChange((me) => {
      const now = (me ?? account.me)?.user?.email ?? null;
      if (now !== answersFor) { answersFor = now; answers.accountChanged(); } else answers.refresh();
    });
  }
  const { problems, warnings } = await requirements(info);
  // A device of 2 GB or less: told once, in the start box, before the engine starts (nothing is blocked: the button goes on).
  const LOW_KEY = 'cm0102-low-memory-told';
  const lowTold = (() => { try { return localStorage.getItem(LOW_KEY) === '1'; } catch { return false; } })();
  const lowWarn = lowMemoryDevice() && !lowTold;
  if (lowWarn) {
    warnings.push({ key: 'This device has little memory (2 GB or less), so the game may not fit in it and may stop. You can try anyway: save often.' });
    log(`${deviceMemoryLine()}: the start box warns once that the game may not fit`);
  }
  sweepDisk().then((n) => { if (n) log(`page: ${n} unfinished file${n > 1 ? 's' : ''} of an earlier visit removed from the browser's disk`); });
  // How this browser's storage keeps a file's Blob (disk.js): the way cloud saves and uploads are stored follows it.
  storageCopiesFiles().then((c) => log(c ? 'page: the browser\'s storage copies files: cloud saves are unpacked on disk, not in memory'
    : 'page: the browser\'s storage keeps references to files: a save is copied by the browser before it is stored'));
  // The last visit stopped without the page closing: the system closed the tab, most likely for its memory (iOS: "A
  // problem repeatedly occurred"). The player hears it before the next start, the log and the statistics have it.
  // A mark of a tab that plays now is no sudden stop: it is read only when no tab holds the game (a closed tab's lock goes
  // with it).
  const otherPlays = await Promise.resolve(navigator.locks?.query?.()).then((q) => Boolean(q?.held?.some((l) => l.name === TURN)), () => false);
  const lastStop = otherPlays ? null : visit.takeLastStop();
  let iphoneHint = false;                              // the start box's line after new-game stops (newGameStops)
  // Closed while in the background (another app, another tab), with no cloud save coming: the system freed the memory
  // of a tab nobody looked at (iOS does), so no report and no word to the player; the log keeps it.
  // The phone says nothing to the page: an Android phone's visit that was in the background is told in plain words (the
  // report still goes, as before).
  if (closedInBackground(lastStop)) {
    log('page: the last visit was in the background when it stopped: the phone probably closed the game to free memory (Android)');
    warnings.unshift(() => t('Your phone closed the game while it was in the background, to free memory. Save often, and keep this tab in front while you play.'));
  }
  if (lastStop?.away && !lastStop.cloudFile) {
    log(`page: the last visit was closed in the background, while ${lastStop.step} (${lastStop.device ?? 'a computer'}, ${lastStop.engine ?? '?'} engine): not a sudden stop`);
  } else if (lastStop) {
    log(`page: the last visit stopped without the page closing, while ${lastStop.step}${lastStop.away ? ' (in the background)' : ''} (${lastStop.device ?? 'a computer'}, ${lastStop.engine ?? '?'} engine)`);
    // What the last visit did last (lastvisit.js, alive): when it was last alive, how long it had run, the device's
    // memory, and its log's last lines.
    const seen = lastStop.seenAt ? [`page: the last visit was last alive ${Math.round((Date.now() - lastStop.seenAt) / 60000)} min ago, ${Math.round((lastStop.ran ?? 0) / 60)} min after it began loading${lastStop.memory ? `, on a device of ${lastStop.memory} GB` : ''}; its last log lines:`, ...(lastStop.tail ?? [])] : [];
    // The memory at the last breadcrumb (breadcrumb.js): numbers and the phase only.
    for (const line of [...downloadLines(lastStop), ...crumbLines(lastStop), ...memoryStopLines(lastStop)]) { log(line); seen.push(line); }
    stats.report(`sudden stop: the last visit stopped while ${lastStop.step}${lastStop.away ? ' (in the background)' : ''}`, seen, 'sudden stop');
    // The player is told nothing of the stop itself (Mike, 5 December 2026): the report and the log have it. A cloud save
    // that came when the tab closed stays in the cloud on this device, or each start would close the tab again on it (an
    // iPhone, 18 November 2026: a 446 MB save, "A problem repeatedly occurred"); that one line the player needs, or the
    // save looks lost.
    const name = lastStop.cloudFile;
    if (name) {
      keepInCloud(name);
      log(`page: cloud saves: ${name} stays in the cloud on this device; Account has it ("Get it here")`);
      warnings.unshift(() => t('{name} stays in the cloud on this device for now, so the game can start; Account has it, with "Get it here".', { name }));
    }
    // The one exception (Mike, 6 December 2026): the second stop in a row while a new game was made on an iPhone gets
    // one line in the start box, for every player (no early access: the owner's choice, 6 December 2026).
    if (newGameCount.after(lastStop, appleMobile())) {
      iphoneHint = true;
      log('page: a second sudden stop in a row while a new game was made, on an iPhone');
    }
  }
  if (problems.length) {
    const said = problems.map(english).join(' ');
    log(`page: blocked: ${said}`); stats.report(`blocked: ${said}`, [], 'requirements'); blocked(problems); return;
  }
  await moveStep(info);
  if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch((e) => log(`page: no service worker: ${e}`));
  const cache = await openCache();
  const [have, kept] = await Promise.all([cachedBytes(cache, info.files), keepStorage()]);
  log(`page: browser storage ${kept}; ${mb(have)} of the game files already in this browser`);
  setStorageKept(kept);
  // What's new, once for each release, before the start box: a returning player (game files here, or the tour seen).
  await whatsNew.atStart({ returning: replay ? replay === 'returning' : have > 0 || tour.seenHere });
  await yearInvite(info);
  // In a language other than English, Help says the words are a machine's, and asks for better ones.
  $('help-machine').hidden = language() === 'en';
  onLanguage(() => { $('help-machine').hidden = language() === 'en'; });
  $('help-storage').textContent = ` ${storageWarning(false, t)}`;
  onLanguage(() => { $('help-storage').textContent = ` ${storageWarning(false, t)}`; });
  const toGet = info.totalBytes - have;
  const hintItem = () => (iphoneHint
    ? `<li id="iphone-newgame-hint">${esc(t('An iPhone may not have the memory to make a new game. An iPad or a computer can.'))}</li>` : '');
  if (toGet > 0 || warnings.length || iphoneHint) {
    // The first visit, or part of the files: one click before a large download.
    status(() => t('Ready'));
    const me = await Promise.race([account.ready, new Promise((r) => setTimeout(r, 1500))]);
    startBoxUp = true; yearPill();
    atStartBox = true;
    keepCopy({ withEngine: false, onlyAtStartBox: true });   // while the box waits for the player; it stops when they start
    await new Promise((r) => {
      overlay(() => `${yearChip()}<h1>${t('CM 01/02, in your browser')}</h1>
      <p>${introSize({ toGet, have, t, mb })} ${t('The game then runs in this tab, on your device.')} ${t('Nothing is installed.')}</p>
      <p class="small">${t('Your saved games stay in this browser too.')} ${
        t('Saved games downloads them, one by one or all at once, so you keep copies: a browser may delete a site\'s data by itself.')}</p>
      ${warnings.length || iphoneHint ? `<ul>${hintItem()}${warnings.map((w) => `<li>${esc(shown(w))}</li>`).join('')}</ul>` : ''}
      ${TOUCH ? `<p class="small">${t('On a touch screen: tap to click, long press for the right button (keep the finger down to drag with it), two fingers to scroll.')} ${t('Help has the list.')}</p>` : ''}
      <div class="row"><button class="primary" id="go">${t('Start the game')}</button><span class="free-note">${t('Free · no account, no payment')}</span></div>
      ${plansForStart(me)}`, '', { go: () => { if (lowWarn) { try { localStorage.setItem(LOW_KEY, '1'); } catch { /* told again next time */ } } r(); }, 'go-plans': (e) => { e.preventDefault(); account.open(); }, 'go-signin': (e) => { e.preventDefault(); account.open(); },
        'yi-chip': () => openYearCard({ from: $('yi-chip') }), 'yi-chip-x': (e) => { e.stopPropagation(); closeYearWayIn(); } });
    });
    startBoxUp = false; yearPill();
    atStartBox = false;
  }
  if (!await myTurn()) return;
  visitBegan = Date.now();
  visit.begin({ step: toGet > 0 ? 'downloading the game files' : 'reading the game files', device: appleMobile() ?? undefined, android: /Android/.test(navigator.userAgent) || undefined, engine: info.chosen.suspend ?? undefined });
  overlay(() => `<h1>${toGet > 0 ? t('Loading the game files') : t('Starting')}</h1><div class="bar"><i id="bar-fill"></i></div><div class="small" id="bytes"></div>`);
  status(() => t('Loading the game files…'));
  const t0 = performance.now();
  const counts = { cached: 0, fetched: 0 };
  const abort = new AbortController();
  startAbort = abort;                                  // another tab takes the game meanwhile: the download stops
  const speed = meter(info.totalBytes);
  let got = 0, compileError = null, files;
  const cuts = webkitCuts();
  dlState = { phase: 'download', got: 0, total: info.totalBytes, done: 0, files: info.files.length, conns: cuts.conns,
    compile: cuts.trialCompile ? 'running' : 'skipped' };
  dlOpen.clear();
  dlNote({}, true);
  if (cuts.webkit) log(`page: WebKit: ${cuts.conns} connections, language.ldb on its own${cuts.trialCompile ? '' : ', no trial compile of the engine (an iPhone or iPad: its memory)'}`);
  // The engine is checked while the files load; if this browser cannot compile it, the download stops. Not on an iPhone
  // or iPad (webkitCuts): there the compile of the 58 MB Asyncify engine is a second copy of it in the tab's memory, and
  // a browser that cannot compile it stops at the engine's start instead.
  const compiled = cuts.trialCompile
    ? engineCompiles(info).then((err) => { dlNote({ compile: err ? 'failed' : 'done' }, true); if (err) { compileError = err; abort.abort(); } })
    : Promise.resolve();
  // Large game files stay in the cache (LAZY_MIN) when the game can read them from there: a JSPI engine or the Asyncify
  // one (lazyEngine), the vault wanted, and a cache. runEngine falls back to memory if its hook does not take.
  const lazyGame = Boolean(cache) && vaultWanted() && lazyEngine(info);
  gameCache = cache;
  try {
    files = await download(info.files, cache, (n, _fromCache, f) => {
      got += n;
      const o = f && dlOpen.get(f.path);
      if (o) o.got += n;
      dlNote({ got });
      if (!$('bar-fill')) return;                       // the box shows something else now (a file failed)
      $('bar-fill').style.width = `${(100 * got / info.totalBytes).toFixed(1)}%`;
      $('bytes').textContent = `${t('{got} of {total}', { got: mb(got), total: mb(info.totalBytes) })}${toGet > 0 ? speed(got) : ''}`;
    }, counts, abort.signal, { lazy: lazyGame, conns: cuts.conns, alone: (f) => cuts.webkit && ALONE.test(f.path),
      onFile: (f, what) => {
        if (what === 'start') dlOpen.set(f.path, { path: f.path, got: 0, size: f.size });
        else { dlOpen.delete(f.path); dlState && dlState.done++; }
        dlNote({}, f.size > LAZY_MIN);
      } });
    await compiled;
  } catch (e) {
    await compiled;
    if (turnGone) return;
    if (!compileError) {
      // A file of another size than this page's list says: a page from the service worker's kept copy, older than the
      // server's files (release.js, reloadForNewer). It loads again, once, from the server.
      if (/^\{path\}: (\{got\} of|more than) \{size\} bytes$/.test(e?.key ?? '')
        && await reloadForNewer({ current: info.release })) {
        log(`page: ${e.message}: this page (${info.release}) is older than the server's files, so it loads again`);
        return;
      }
      // Not a dropped connection when the browser had no memory for the file: fail() says what to do then.
      fail({ key: 'A game file did not load' }, OUT_OF_MEMORY.test(String(e?.message ?? e)) ? { key: '{error}.', vars: { error: errorMsg(e) } }
        : { key: '{error}. The connection may have dropped. The game files that arrived stay in this browser: Start again goes on with the rest.', vars: { error: errorMsg(e) } });
      return;
    }
  }
  if (compileError) {
    log(`page: the engine does not compile here: ${compileError}`);
    blocked([{ key: 'This browser cannot compile the engine: {error}', vars: { error: compileError } }], { key: 'The download of the game files was stopped.' });
    return;
  }
  log(`page: ${info.files.length} files in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${mb(counts.cached)} from this browser, ${mb(counts.fetched)} downloaded`);
  pruneCache(cache, info.files).catch((e) => log(`page: old game files not removed: ${e}`));
  if (turnGone) return;
  overlay(startingBox);
  status(() => t('Starting the engine…'));
  visit.step('starting the engine');
  dlOpen.clear();
  dlNote({ phase: 'engine load' }, true);
  runEngine(files, info);
}

// A start that stops on an error before the game: the page and its scripts may be of two versions (a page from the
// service worker's copy, a script from a newer server), so it loads again once, fresh; a second time it says so,
// instead of "Checking the files…" for good.
const START_RELOAD = 'cm0102-start-reload';
start().catch((err) => {
  log(`page: the start stopped: ${errorText(err)}`);
  if (running) return;
  let last = 0;
  try { last = Number(sessionStorage.getItem(START_RELOAD)) || 0; } catch { /* no storage: no reload */ last = Date.now(); }
  if (Date.now() - last > 5 * 60e3) {
    try { sessionStorage.setItem(START_RELOAD, String(Date.now())); } catch { /* ignore */ }
    log('page: loading the page again, once');
    location.reload();
    return;
  }
  fail({ key: 'The page did not start' }, { key: '{error}. Load the page again; if it stays, send the Engine log from Help.', vars: { error: errorMsg(err) } });
});
