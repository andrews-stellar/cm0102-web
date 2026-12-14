// The game's options a player chose, kept with the player rather than in one browser's files (web/README.md,
// "Settings"): in the account when signed in (cloud.mjs, POST /api/account/options; /api/me says user.options), else in
// this browser (localStorage). Before the game starts the page writes them into settings.txt (withOptions), so the engine
// reads them as it reads the file; a change in Settings or in the game's own Options box is kept again (loader.js).
// The server imports the pure parts (KEPT_OPTIONS, cleanOptions): no i18n, no DOM here.

// The rows of Settings, Options (settings.js GROUPS) that follow the player. Display mode stays with the device (a phone
// may want Classic, a laptop Widescreen), as do Remember window and Save folder (not on the page).
export const KEPT_OPTIONS = ['sharp_picture', 'sound', 'attribute_colours', 'condition_colours', 'foreign_colours',
  'match_columns', 'attribute_groups', 'space_to_continue', 'shortcuts', 'clickable_names', 'squad_views',
  'full_player_search', 'faster_days', 'save_backups', 'changing_rules', 'squad_numbers_99', 'uncapped_attributes',
  'school_wonderkids', 'any_club_finances', 'manager_attributes', 'hidden_attributes',
  'all_jobs_together', 'chairman_attributes', 'board_allows_any_fee', 'squad_size_limit', 'history_appearances', 'pause_minor_injury'];
const VALUE = /^[a-z0-9_.]{1,20}$/;

// Only kept options, with values of the engine's words (on, off, …); anything else is dropped.
export function cleanOptions(o) {
  const out = {};
  if (!o || typeof o !== 'object') return out;
  for (const k of KEPT_OPTIONS) if (typeof o[k] === 'string' && VALUE.test(o[k])) out[k] = o[k];
  return out;
}

// settings.txt with these options' lines set (the player's other lines and comments kept; a missing line added).
export function withOptions(text, options) {
  let out = typeof text === 'string' ? text : '';
  for (const [k, v] of Object.entries(cleanOptions(options))) {
    const re = new RegExp(`^[ \\t]*${k}[ \\t]*=.*$`, 'm');
    out = re.test(out) ? out.replace(re, `${k} = ${v}`) : `${out}${out && !out.endsWith('\n') ? '\n' : ''}${k} = ${v}\n`;
  }
  return out;
}

// The settings file's own values of the kept options (the game's box writes them there).
export function optionsOfText(text) {
  const out = {};
  for (const line of String(text ?? '').split('\n')) {
    const m = /^[ \t]*([a-z0-9_]+)[ \t]*=[ \t]*([^#\s]*)/.exec(line);
    if (m && KEPT_OPTIONS.includes(m[1])) out[m[1]] = m[2];
  }
  return cleanOptions(out);
}

const LOCAL = 'cm0102-game-options';
const readJson = (key) => { try { return cleanOptions(JSON.parse(localStorage.getItem(key) ?? '{}')); } catch { return {}; } };
const writeJson = (key, o) => { try { localStorage.setItem(key, JSON.stringify(o)); return true; } catch { return false; } };
const readLocal = () => readJson(LOCAL);
// The changes an account has not taken yet (the server did not answer): this account's own queue in this browser, so
// another account signed in here does not get them. Read at the start (current) and sent again (flush).
const pendingKey = (who) => `${LOCAL}-pending:${who}`;

// me(): the account as /api/me told it (account.js); save(changes): the account's write of these changes only, merged
// on the server (account.js setOptions, cloud.mjs setOptions), true when the server took them.
export function createOptionStore({ me, save, log = () => {} }) {
  const who = () => { const e = me()?.user?.email; return e ? String(e).toLowerCase() : null; };
  const ownOf = () => cleanOptions(me()?.user?.options);
  let chain = Promise.resolve();
  const store = {
    // The player's choices: signed out this browser's; signed in the account's (the browser's while it has none), with
    // the changes it has not taken yet over them.
    current() {
      const w = who();
      if (!w) return readLocal();
      const own = ownOf();
      return { ...(Object.keys(own).length ? own : readLocal()), ...readJson(pendingKey(w)) };
    },
    // Keep these choices (only those that differ from the current ones): signed out here, signed in in the account,
    // through this account's queue.
    keep(changes) {
      const now = store.current();
      const add = Object.fromEntries(Object.entries(cleanOptions(changes)).filter(([k, v]) => now[k] !== v));
      if (!Object.keys(add).length) return chain;
      const w = who();
      if (!w) { writeJson(LOCAL, { ...readLocal(), ...add }); return chain; }
      writeJson(pendingKey(w), { ...readJson(pendingKey(w)), ...add });
      return store.flush();
    },
    // Send this account's queue, one write at a time; what the server took leaves the queue (a newer change of the same
    // option made meanwhile stays). An account with none yet gets the browser's choices with it.
    flush() {
      chain = chain.then(async () => {
        const w = who();
        if (!w) return;
        const queued = readJson(pendingKey(w));
        const send = { ...(Object.keys(ownOf()).length ? {} : readLocal()), ...queued };
        if (!Object.keys(send).length) return;
        if (!(await save(send).catch(() => false))) { log(`page: game options: the account did not take ${Object.keys(queued).join(', ')}; sent again at the next start`); return; }
        const left = readJson(pendingKey(w));
        for (const [k, v] of Object.entries(queued)) if (left[k] === v) delete left[k];
        writeJson(pendingKey(w), left);
        log(`page: game options kept in the account (${Object.keys(send).join(', ')})`);
      });
      return chain;
    },
  };
  return store;
}
