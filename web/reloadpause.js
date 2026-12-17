// A host's reload is a pause (features.js online-reload-pause, Club Legends first; docs/specs/2026-12-16-online-reload-pause.md).
//
// The career runs only in the host's tab, so a reload loses what was not saved, and its friends' game ended at once
// (C145). With this feature, while the page hosts an open online game:
// - Every ONLINE_SAVE_EVERY_MS the page asks the engine for the online save (online.js askOnlineSave): at the next human
//   turn the game writes "<career> (online).sav" beside the career's own save, which it never overwrites (the owner's
//   decision D2, win/net_session.c). The first ask comes as soon as the game is open online.
// - When the page goes (pagehide: a reload or a closed tab, the browser does not say which), it keeps a note in the
//   browser (RESUME_STORE: the career's file name, the game's name, the code, the time) and lets the relay hold the
//   game for RESUME_MS (online.js stop({ reload: true }): no DELETE, close 4005). The friends see "the host's page
//   reloaded" and their pages join again by themselves once the host is back (online.js takeRejoin).
// - The next page offers "Resume your online game" (onlineui.js) while the note is younger than RESUME_MS: the engine
//   restores the career as a network game on the original's screens (win/play.c, rt_web_play_network: the newer of the
//   online save and the career's save) and hosts it again; the same code comes back with its token (online.js
//   cm0102-online-codes) and the relay gives the friends' places back to them.
// Without the feature the page ends the game at pagehide as before (online.js stop()).
import { browserStorage, RELOAD_HOLD_MS } from './online.js';

export const KEY = 'online-reload-pause';
export const ONLINE_SAVE_EVERY_MS = 5 * 60000;
export const RESUME_STORE = 'cm0102-online-resume';
export const RESUME_MS = RELOAD_HOLD_MS;       // the relay's hold (the owner, 16 December 2026: 5 minutes)

// online: online.js's. allowed(): the feature is on for this player (early.js). storage: the browser's (null where
// denied: every read and write is in try/catch, the C171 trap).
export function createReloadPause({ online, allowed = () => false, storage = browserStorage(), now = () => Date.now(), log = () => {} }) {
  const state = { lastAsk: null, files: null };   // lastAsk: null until the first ask of a hosting
  const hostingOpen = () => online.hostInfo().state === 2 && Boolean(online.hostInfo().code);
  const read = () => { try { return JSON.parse(storage?.getItem(RESUME_STORE) ?? 'null'); } catch { return null; } };
  // true only when the note is really stored: written, then read back (a full or blocked storage throws, or drops it silently).
  const write = (v) => {
    try {
      const text = JSON.stringify(v);
      storage?.setItem(RESUME_STORE, text);
      return storage?.getItem(RESUME_STORE) === text;
    } catch { return false; }
  };
  const clear = () => { try { storage?.removeItem(RESUME_STORE); } catch { /* no storage */ } };
  let on = false;
  const isOn = () => { try { return Boolean(allowed()); } catch { return false; } };

  // Once a second (onlineui.js): the online save's ask while an open game hosts.
  function tick() {
    if (!hostingOpen()) { state.lastAsk = null; state.files = null; return; }
    on = isOn();
    if (!on || (state.lastAsk !== null && now() - state.lastAsk < ONLINE_SAVE_EVERY_MS)) return;
    state.lastAsk = now();
    online.askOnlineSave();
    log('page: online: the online save is asked (at the next human turn)');
  }
  // The engine's answer (online.js onOnlineSaved): files { online, career }.
  function saved(ok, files) {
    log(`page: online: the online save ${ok ? `ended (${files?.online}.sav)` : 'could not run'}`);
    if (!ok || !files?.career) return;
    state.files = files;
  }
  // pagehide: true when the game waits for this page (the relay holds it); else the game ends as before.
  function pageHide() {
    const info = online.hostInfo(), game = online.hostGame?.();
    if (isOn() && info.state === 2 && info.code && state.files?.career && game?.name) {
      // The hold only when the next page can offer Resume: else friends would wait RESUME_MS for nothing, so the game ends
      // as a normal leave (friends see the host left at once).
      if (write({ career: state.files.career, game: game.name, database: game.database ?? '', code: info.code, left: now() })) {
        online.stop({ reload: true });
        return true;
      }
      log('page: online: the resume note could not be kept: the game ends as a leave');
      clear();
    }
    online.stop();
    return false;
  }
  // The note of a page that hosted and went less than RESUME_MS ago, or null.
  function pending() {
    const r = read();
    if (!r || typeof r.career !== 'string' || !r.career || typeof r.game !== 'string' || !r.game || !Number.isFinite(r.left)) return null;
    if (!(now() - r.left < RESUME_MS) || r.left > now() + 60000) { clear(); return null; }
    return r;
  }
  return { tick, saved, pageHide, pending, clear, state, on: () => on };
}

// Host a saved career again (the shared entry point: Resume your online game here, My games' "Host again",
// docs/specs/2026-12-16-online-my-games.md). The engine restores it on the original's own screens: start screen,
// Network Play, Restore Network Game, the game's name, Next, the save, Ok (win/play.c win_play_network,
// rt_web_play_network), from the newer of "<career> (online).sav" and "<career>.sav". The restored game then registers
// as any hosted game: online.js lobbyHost takes the career's stored code and token (cm0102-online-codes, by game name and
// database), with C170's rule (a code that was in Open games only for a hosting that is listed too).
//   module: the engine's Module. career: the career's file name (with or without .sav or " (online)"). game: the network
//   game's name to type (at most 49 bytes). onEnd(code): the walk's end, 0 when the game loads the save, else play.c's
//   PLAY_* code (9 neither save is there, 10 no Network Play). Returns -1 when the walk is on its way, else why not at
//   once (PLAY_* code; -2: this engine has no such walk).
export function restoreNetworkGame({ module, career, game, onEnd = () => {} }) {
  const M = module;
  if (typeof M?._rt_web_play_network !== 'function' || typeof M?.ccall !== 'function') return -2;
  // play.js's Module.rtPlay hands a walk it did not ask for to Module.rtResume.
  M.rtResume = (end) => { M.rtResume = null; try { onEnd(end); } catch { /* the caller's own */ } };
  let code;
  try { code = M.ccall('rt_web_play_network', 'number', ['string', 'string'], [String(career ?? ''), String(game ?? '')]); } catch { code = -2; }
  if (code !== -1) M.rtResume = null;
  return code;
}

