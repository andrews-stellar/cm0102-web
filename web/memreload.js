// The automatic reload after the engine's memory was refused at the start (docs/web-port/ios-reload-memory.md,
// section 10). The owner's iPhone, 14 December 2026: the collection's tries and the hop were refused, the box came,
// and a plain reload of the same tab then started the game. So, before the box, the page loads again by itself, once:
// a note in the tab's storage says it did, and the load that comes back takes the note off as it starts. Refused
// again there, the box comes as before. Pure but for its arguments, for the test (memreload.test.js).
export const RELOAD_KEY = 'cm0102-memory-reload';
export const SAVE_WAIT_MS = 30000;                     // a save being written: the reload waits this long at most
export const SAVE_POLL_MS = 250;

// At the start of every load: { reloaded, ago } (ago in ms, or null). The note is taken off here, so it holds for this
// one load only: a later refusal in this tab (a new load by the player) may reload once again, never twice in a row.
export function takeReloadNote(storage, now = Date.now()) {
  let at = null;
  try { at = storage?.getItem(RELOAD_KEY) ?? null; storage?.removeItem(RELOAD_KEY); } catch { /* no storage: no note */ }
  if (at === null) return { reloaded: false, ago: null };
  const ms = Number(at);
  return { reloaded: true, ago: Number.isFinite(ms) && ms > 0 ? Math.max(0, now - ms) : null };
}

// The engine's memory was refused (after the tries and the hop). true: the page reloads (reload() was called), false:
// the box comes. reloaded: this load is the automatic reload (takeReloadNote). saving(): a save is being written now;
// the reload waits for it to end (SAVE_WAIT_MS at most) and never cuts it: still writing then, no reload. keep(): what
// this load shows that a reload would lose for good (the move's result: the files that did not move), or null: then
// no reload, and the box comes over it.
export async function reloadOnce({ reloaded, storage, saving = () => false, keep = () => null, reload, log = () => {}, now = () => Date.now(),
  sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), waitMs = SAVE_WAIT_MS, pollMs = SAVE_POLL_MS } = {}) {
  if (reloaded) { log('page: the engine\'s memory is refused after the automatic reload too: no more reloads'); return false; }
  const shown = keep();
  if (shown) { log(`page: the page shows ${shown}: no automatic reload`); return false; }
  // The note first, and read back (as the hop's, review C114): a tab whose storage does not keep it would reload at
  // each refusal, for ever, with no box. No note, no reload.
  const at = String(now());
  let kept = false;
  try { storage?.setItem(RELOAD_KEY, at); kept = storage?.getItem(RELOAD_KEY) === at; } catch { /* not kept */ }
  if (!kept) { log('page: this browser keeps no note for the tab: no automatic reload'); return false; }
  const until = now() + waitMs;
  if (saving()) log('page: a save is being written: the automatic reload waits for it');
  while (saving() || keep()) {
    if (keep()) { try { storage.removeItem(RELOAD_KEY); } catch { /* the next load takes it off */ } log(`page: the page shows ${keep()}: no automatic reload`); return false; }
    if (now() >= until) {
      try { storage.removeItem(RELOAD_KEY); } catch { /* the next load takes it off */ }
      log(`page: a save is still being written after ${Math.round(waitMs / 1000)} s: no automatic reload`);
      return false;
    }
    await sleep(pollMs);
  }
  log('page: the engine\'s memory was refused: the page loads again by itself, once');
  reload();
  return true;
}
