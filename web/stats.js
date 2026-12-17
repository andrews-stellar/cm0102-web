// Usage statistics of the page (web/README.md, "Statistics and the admin panel"; the server's side: stats.mjs).
//
// A heartbeat each minute while the game runs: the seconds played since the last one, the browser's language
// (navigator.language), and what the user folder holds (saves, older copies, data sets: their number and size). A second counts as played when the tab is visible and the
// player clicked, typed or touched in the last 5 minutes. The browser has a random id of its own (localStorage
// cm0102-anon): no name, no email and no IP address go with it; a signed-in account goes as the account. Error reports
// (a stop of the game) go with the last lines of the engine log, a few per visit.
//
// For the admin page's insights (insights.mjs), with the same beats and the same consent, nothing more stored here: how
// many times this visit opened each feature (a click on its button: usage.js), whether a game was in play, and where
// the visit came from (the site before as its host name only, and utm_source: usage.js sourceOf). The server keeps the
// source of a person's first visit only.
//
// Consent. With the server's opt-in mode (the default) nothing is sent and no id is stored until the player allows it:
// the page asks once (needsChoice, the consent card of loader.js), and the answer stays in localStorage cm0102-stats
// (on or off). No thanks sends only that answer, with no id, so the admin page can tell how many say no. Turning them
// off later (Settings, Options) deletes the browser's id. With the opt-out mode they are on until turned off.
// A signed-in account has an answer of its own (setAccountStats): a new account's play is counted from its sign-in
// (the sign-in dialog says so) unless the browser said No before; an older one is told once (loader.js, the notice).

const BEAT = 60000, TICK = 5000, IDLE = 5 * 60000, MAX_REPORTS = 3;
import { withoutNames } from './redact.js';
import { FEATURE_OF_ID, sourceOf } from './usage.js';

const ANON_KEY = 'cm0102-anon', CHOICE_KEY = 'cm0102-stats';

const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage off: the choice lasts this visit */ } };
const drop = (k) => { try { localStorage.removeItem(k); } catch { /* storage off */ } };
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'
  .replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));
const post = (path, body, keepalive = false) => fetch(path, {
  method: 'POST', credentials: 'same-origin', keepalive,
  headers: { 'content-type': 'application/json', 'x-cm': '1' }, body: JSON.stringify(body),
});

// Where this visit came from: read at the start, before the page changes its address.
const SOURCE = (() => { try { return sourceOf(document.referrer, location.search, location.host); } catch { return {}; } })();

let visitChoice = null;                              // the answer of this visit, when localStorage keeps none
let answerChanged = () => {};                        // startStats: drops the play time counted, once they are off

// The player's answer: 'on', 'off' or null (not asked yet).
export function statsChoice() {
  const c = get(CHOICE_KEY) ?? visitChoice;
  return c === 'on' || c === 'off' ? c : null;
}

// mode: 'optin' or 'optout' (the server's, files.json), or null: no statistics on this server.
export function statsAllowed(mode) {
  if (!mode) return false;
  const c = statsChoice();
  return mode === 'optin' ? c === 'on' : c !== 'off';
}

// A signed-in account's own answer (/api/me user.stats, cloud.mjs statsOf): 'on', 'off', null (an account made before
// accounts were counted, not told yet: the notice of loader.js asks), or undefined: not signed in. Set by loader.js.
let accountStats;
export function setAccountStats(v) { accountStats = v; answerChanged(); }
export const accountAnswered = () => accountStats === 'on' || accountStats === 'off';

// Whether this visit's play is counted: a signed-in account's answer first, else the browser's.
export function statsCounted(mode) {
  if (!mode) return false;
  return accountAnswered() ? accountStats === 'on' : statsAllowed(mode);
}

// Whether the page asks: the server wants consent, the player has not answered, and no account answers for them.
export const needsChoice = (mode) => mode === 'optin' && statsChoice() === null && !accountAnswered();

// The player's answer. Off deletes the browser's id. tell: send the answer to the server (no id with it), for the count
// of answers on the admin page.
export function setStatsAllowed(on, { tell = false } = {}) {
  visitChoice = on ? 'on' : 'off';
  set(CHOICE_KEY, visitChoice);
  if (!on) drop(ANON_KEY);
  answerChanged();
  if (tell) post('/api/stats/choice', { choice: visitChoice }, true).catch(() => {});
}

// info: files.json; state(): { saves, older, sets } as { n, bytes }; extra(): { engine, vault, cloud }; isRunning().
// inPlay(): the path of the save the game has in play (report.js, watchSaveInPlay), or null: its name goes with a report,
// only when signedIn() (an account: the support route can use it only then, and the privacy page says so; review C40).
export function startStats({ info, state, extra = () => ({}), isRunning = () => true, inGame = () => false, inPlay = () => null, signedIn = () => false, names = () => [], log = () => {} }) {
  const mode = info?.stats?.mode ?? null;
  const session = uuid();
  let played = 0, lastInput = Date.now(), reports = 0, game = false, uses = {};
  // The browser's id: made only once the statistics are allowed.
  const anonId = () => {
    let anon = get(ANON_KEY);
    if (!anon || !/^[0-9a-f-]{36}$/.test(anon)) { anon = uuid(); set(ANON_KEY, anon); }
    return anon;
  };
  const seen = () => { lastInput = Date.now(); };
  for (const t of ['pointerdown', 'keydown', 'touchstart', 'wheel']) addEventListener(t, seen, { capture: true, passive: true });
  // A click on a feature's button (or in it): one open of the feature, counted only while the statistics are on.
  addEventListener('click', (e) => {
    if (!statsCounted(mode)) return;
    for (let el = e.target, i = 0; el && i < 6; el = el.parentElement, i++) {
      const f = FEATURE_OF_ID[el.id];
      if (f) { uses[f] = (uses[f] ?? 0) + 1; return; }
    }
  }, { capture: true, passive: true });

  async function beat(keepalive = false) {
    if (!statsCounted(mode)) { played = 0; return; }
    const seconds = played, sentUses = uses;
    uses = {};
    let s = null;
    try { s = state(); } catch { /* the folder is not there yet */ }
    try {
      // The browser's id only with the browser's yes: an account counted on its own answer goes without one.
      const r = await post('/api/stats/beat', { ...(statsAllowed(mode) ? { anon: anonId() } : {}), session, seconds, state: s, lang: navigator.language, src: SOURCE,
        ...(game ? { game } : {}), ...(Object.keys(sentUses).length ? { uses: sentUses } : {}), ...extra() }, keepalive);
      if (r.ok) played = Math.max(0, played - seconds);
      else back(sentUses);
    } catch { back(sentUses); /* offline: the seconds and the opens go with the next one */ }
  }
  function back(sentUses) {
    if (!statsCounted(mode)) return;
    for (const [f, n] of Object.entries(sentUses)) uses[f] = (uses[f] ?? 0) + n;
  }

  // Play time counts only while the statistics are on; turning them off drops what was counted and not sent yet.
  answerChanged = () => { if (!statsCounted(mode)) { played = 0; uses = {}; game = false; } };
  setInterval(() => {
    if (!statsCounted(mode)) { played = 0; return; }
    try { if (inGame()) game = true; } catch { /* no engine yet */ }
    if (isRunning() && document.visibilityState === 'visible' && Date.now() - lastInput < IDLE) played += TICK / 1000;
  }, TICK);
  setInterval(() => beat(), BEAT);
  setTimeout(() => beat(), 3000);                    // the visit counts at once
  addEventListener('pagehide', () => { if (played) beat(true); });

  return {
    // A stop of the game: what it said and the last lines of the log.
    report(message, lines = [], where = '') {
      if (!statsCounted(mode) || reports >= MAX_REPORTS) return;
      reports++;
      let play = null;
      try { play = signedIn() ? String(inPlay() ?? '').split('/').pop() || null : null; } catch { /* no engine yet */ }
      // No name of a save or a data set in an automatic report (redact.js); the save in play goes as play, an account's only.
      let known = [];
      try { known = names() ?? []; } catch { /* no engine yet */ }
      const [said, ...told] = withoutNames([String(message), ...lines.slice(-60)], known);
      post('/api/report', { ...(statsAllowed(mode) ? { anon: anonId() } : {}), session, message: said.slice(0, 500), log: told, where,
        ...(play ? { play } : {}), ...extra() }, true)
        .catch((e) => log(`page: the error report was not sent: ${e.message}`));
    },
    // What a report the player sends may say of this browser (report.js): its id only when the statistics are allowed.
    who() { return { ...(statsAllowed(mode) ? { anon: anonId() } : {}), session, ...extra() }; },
    // The player allowed them just now: the visit counts at once.
    allowed() { beat(); },
    get mode() { return mode; },
  };
}
