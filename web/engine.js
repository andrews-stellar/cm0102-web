// Which build of the engine this browser runs (web/README.md, "Other browsers"). The server may offer two: the JSPI
// build (Chrome 137 and later: smaller and faster) and the Asyncify build (CM_WEB_BUILD_ASYNCIFY: every browser, so
// Safari and every iPad browser). files.json lists them under engines, each as { base, suspend, version, bytes }.

export const hasJspi = () => typeof WebAssembly === 'object'
  && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function';

// A test switch for the owner: the Asyncify build even in a browser that has JSPI (an iPhone on iOS 27, to try the
// cache reads of the Asyncify engine). ?engine=asyncify in the address, or localStorage cm0102-engine = asyncify; the
// address wins, so ?engine= (or any other word) is the normal choice again. And the way back for Firefox, which gets
// the Asyncify build (pickEngine): ?engine=jspi, or cm0102-engine = jspi, the JSPI build where the browser has JSPI
// (review C168). As ?vault=0 it keeps nothing: the address is read at each load. Returns 'asyncify', 'jspi' or null.
const KINDS = ['asyncify', 'jspi'];
export function forcedEngine(search = typeof location === 'object' ? location.search : '', stored) {
  const q = new URLSearchParams(search).get('engine');
  if (q !== null) return KINDS.includes(q.toLowerCase()) ? q.toLowerCase() : null;
  if (stored === undefined) { try { stored = localStorage.getItem('cm0102-engine'); } catch { stored = null; } }
  return KINDS.includes(stored) ? stored : null;
}

// Firefox, on a computer or Android (not Firefox on an iPhone: WebKit, FxiOS). Its JSPI ended six players' games with
// the run's promise rejected with undefined and no error, three just after the tab was hidden, one after "too much
// recursion" (docs/research/2026-12-16-claude-marked-errors.md, group 4), so it gets the Asyncify build (pickEngine).
export const isFirefox = (ua = typeof navigator === 'object' ? navigator.userAgent ?? '' : '') => /\bFirefox\//.test(ua);

// The JSPI build where the browser has JSPI, else the Asyncify build; with neither that fits, the first (the page's
// requirements then say why it cannot run). A build whose kind is unknown (no CMakeCache.txt) counts as JSPI.
// forced = 'asyncify' (forcedEngine) takes the Asyncify build when the server offers one, marked forced; with none
// offered it is the normal choice (the switch does nothing). forced = 'jspi' takes the JSPI build in a browser with JSPI,
// marked forced (Firefox's way back); without JSPI or a JSPI build it is the normal choice. Firefox (firefox) takes the
// Asyncify build when the server offers one, marked firefox; with none offered, its JSPI as before.
export function pickEngine(info, jspi = hasJspi(), forced = forcedEngine(), firefox = isFirefox()) {
  const list = info.engines ?? (info.engine
    ? [{ base: '/engine/', suspend: info.suspend ?? null, version: info.engineVersion, bytes: info.engineBytes ?? 0 }] : []);
  const asyncify = list.find((e) => e.suspend === 'asyncify');
  if (forced === 'asyncify' && asyncify) return { ...asyncify, forced: 'asyncify' };
  const jspiBuild = list.find((e) => e.suspend !== 'asyncify');
  if (forced === 'jspi' && jspi && jspiBuild) return { ...jspiBuild, forced: 'jspi' };
  if (firefox && asyncify) return { ...asyncify, firefox: true };
  return (jspi && jspiBuild) || asyncify || list[0] || null;
}

// The address of one of the engine's files (cm0102_recomp.js or .wasm) in the chosen build, under its version: the
// browser and the service worker keep it for good.
export const engineUrl = (engine, name) => `${engine.base}${name}?v=${engine.version}`;

// Whether this engine reads the large game files from the browser's cache (web/README.md, "The game files out of
// memory"), or every file comes into memory. JSPI: where the browser has WebAssembly.Suspending. Asyncify: as the server
// says (CM_ASYNCIFY_READS, files.json asyncifyReads): webkit (an iPhone, iPad or Safari: the webkit flag; and Firefox,
// chosen.firefox, which read from the cache on JSPI and keeps doing so), all, or memory
// (the switch back, every file in memory); a server from before says nothing, which is memory. Report 7ksrt3.
// An Asyncify engine chosen with ?engine=asyncify (chosen.forced) reads from the cache whatever the browser and the
// server say, on a computer too (the test is the point); an engine built before 8 December 2026 still falls back to memory.
export function readsFromCache(info, { suspending = typeof WebAssembly === 'object' && typeof WebAssembly.Suspending === 'function', webkit = false } = {}) {
  const chosen = info?.chosen;
  if (chosen?.suspend === 'jspi') return suspending;
  if (chosen?.suspend !== 'asyncify') return false;
  if (chosen.forced) return true;
  return info.asyncifyReads === 'all' || (info.asyncifyReads === 'webkit' && (webkit || Boolean(chosen.firefox)));
}

// Where the saves live (vault.js): in the vault, out of the page's memory, when the vault hooked the engine's open and
// read: a JSPI engine, or an Asyncify one that gives its Asyncify (since 8 December 2026). An iPhone on the Asyncify
// engine read every stored save into memory at the start, and iOS closed the tab in a loop (the owner's iPhone,
// 10 December 2026): the vault runs there too now (the owner's go). An unhooked engine reads them into memory (IDBFS,
// and the vault's restore), as before.
export function savesInVault(chosen, hooked) {
  return Boolean(hooked) && (chosen?.suspend === 'jspi' || chosen?.suspend === 'asyncify');
}

// The data set choice (datasets.js chooseForNextGame) goes through WebAssembly.promising only for a JSPI engine with the
// vault on (its open is then a Suspending import). The Asyncify engine's open waits through its own Asyncify, and its
// raw exports are never wrapped (Emscripten's ccall keeps its Asyncify bookkeeping): a browser with JSPI running the
// Asyncify engine (?engine=asyncify) uses the plain call. The choice opens no save (season_screen.c rt_web_choose_data_set).
export function choicePromising(chosen, { vaultActive, promising }) {
  return chosen?.suspend === 'jspi' && Boolean(vaultActive) && Boolean(promising);
}
