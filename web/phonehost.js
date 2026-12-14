// Hosting an online game from a phone, as an experiment (docs/research/2026-12-14-browser-online-play.md, section 10;
// the owner's decision of 14 December 2026: its own key, features.js online-phone-host, Club Legends first).
//
// A phone here is an iPhone, an iPad or an Android device, told from the user agent as the rest of the page tells them
// (account.js deviceName, the same rule as loader.js appleMobile and its /Android/ test for the cloud's large saves):
// every one of them stops a page soon after it is left, which is what hosting has to live with. An iPad asks for the
// Mac's pages and says Macintosh, with a touch screen. Everything else (Windows, Mac, Linux, a Chromebook) is a PC here
// and hosts as before.
//
// While a phone hosts:
// - The screen stays on: a Screen Wake Lock (navigator.wakeLock.request('screen')), asked again each time the page is
//   in view (the browser lets it go when the page is hidden). With no lock (no API, or the browser refuses it, as Safari
//   in a page added to the Home Screen did for years: WebKit bug 254545), the Online tab says to set Auto-Lock to Never.
// - The page asks the game to save when the host leaves it (switches apps): the engine saves at its screen loop, as a
//   host's quit does (win/net_session.c, net_session_screen_idle: save_game_data 0x82e430 with the Auto Save's flags
//   0x16, at the poll 0x7fcc14 of ScreenManager::monitor 0x7fc7e0; read from cm0102.exe, net_session.c cites the
//   instructions), only inside the human turn 0x5cde40 (review C154: the same poll also runs in the day's work and on a
//   match day, where the original never saves). Anywhere else the engine answers that it could not save, and so it is
//   when the phone stops the page first; then the host is reminded to save often when back.
// - Back on the page: the relay connection comes back at once (online.js wake: resume=1, the token and the byte counts;
//   the relay holds the friends' bytes and the page sends again what the relay lacks, up to 256 KB for each manager).
import { deviceName } from './account.js';

export const KEY = 'online-phone-host';
export const SAVE_EVERY_MS = 2 * 60000;          // at most one save on leaving in this time: a big game takes seconds

// 'iPhone', 'iPad', 'Android', or null for a PC.
export function phoneKind(ua = '', touch = 0) {
  const kind = deviceName(ua, touch).split(' ')[0];
  return kind === 'iPhone' || kind === 'iPad' || kind === 'Android' ? kind : null;
}

// online: online.js's. kind: phoneKind's. wakeLock: navigator.wakeLock (or none). doc: the document (visibility).
// onChange(): the Online tab draws again. onSaved(saved): the engine's answer to a save on leaving. toast(text): a note.
export function createPhoneHost({ online, kind, wakeLock = globalThis.navigator?.wakeLock, doc = globalThis.document,
  onChange = () => {}, toast = () => {}, t = (s) => s, log = () => {}, now = () => Date.now() }) {
  // session: counts the starts and ends of hosting and each hide, so a lock that comes after one of them is let go.
  const state = { lock: null, noLock: false, asking: false, lastSave: 0, asked: false, saved: null, session: 0 };
  const hosting = () => Boolean(kind) && online.hostInfo().state === 2;

  async function keepAwake() {
    if (state.stopped || !hosting() || doc?.hidden || state.lock || state.asking) return;
    if (typeof wakeLock?.request !== 'function') { setNoLock(true); return; }
    state.asking = true;
    const session = state.session;
    try {
      const lock = await wakeLock.request('screen');
      // Granted late (review C156): the game ended, another hosting began, or the page went out of view meanwhile.
      if (session !== state.session || state.stopped || !hosting() || doc?.hidden) {
        try { lock.release?.(); } catch { /* released */ }
        return;
      }
      state.lock = lock;
      lock.addEventListener?.('release', () => { if (state.lock === lock) state.lock = null; });
      setNoLock(false);
      log('page: online: the screen stays on while this phone hosts');
    } catch (e) {
      log(`page: online: no screen wake lock (${e?.name ?? e})`);
      setNoLock(true);
    } finally {
      state.asking = false;
      // A return to the page while this request waited asked nothing (review C157): ask now, if still wanted.
      if (session !== state.session && !state.stopped && !state.lock && !doc?.hidden && hosting()) keepAwake();
    }
  }
  function letGo() {
    const lock = state.lock;
    state.lock = null;
    try { lock?.release?.(); } catch { /* released */ }
  }
  function setNoLock(v) { if (state.noLock !== v) { state.noLock = v; onChange(); } }

  function onVisibility() {
    if (!kind) return;
    if (doc.hidden) {
      state.session++;
      if (!hosting()) return;
      if (now() - state.lastSave >= SAVE_EVERY_MS) {
        state.lastSave = now(), state.asked = true, state.saved = null;
        online.askSave();
        log('page: online: the host left the page: the game saves at its next screen');
      }
      return;
    }
    online.wake?.();
    keepAwake();
    if (state.asked && state.saved === null) online.takeSaveAsk();   // not taken while away: no save in the middle of play
    if (state.asked && state.saved !== true && hosting()) {
      toast(t('Your game could not be saved when you left the page. Save it often while you host.'));
    }
    state.asked = false;
  }
  doc?.addEventListener?.('visibilitychange', onVisibility);

  let was = false;
  function tick() {
    const h = hosting();
    if (h !== was) state.session++;
    if (h && !was) keepAwake();
    if (!h && was) { letGo(); state.noLock = false; }
    was = h;
  }

  return {
    kind,
    tick,
    onVisibility,
    saved(ok) {
      state.saved = ok;
      log(`page: online: the host's save on leaving the page ${ok ? 'ended' : 'could not run: the game was not on a screen'}`);
    },
    // The lines of the Online tab while this phone hosts.
    lines() {
      if (!hosting()) return [];
      const out = [t('Keep this page open; switching apps pauses the game for your friends')];
      if (state.noLock) {
        out.push(kind === 'Android'
          ? t('Set Screen timeout to its longest while you host (Settings, Display, Screen timeout).')
          : t('Set Auto-Lock to Never while you host (iPhone: Settings, Display & Brightness, Auto-Lock).'));
      }
      out.push(t('If the phone closes this page, the game goes back to your last save: save often.'));
      return out;
    },
    state,
    stop() { state.stopped = true; state.session++; letGo(); doc?.removeEventListener?.('visibilitychange', onVisibility); },
  };
}
