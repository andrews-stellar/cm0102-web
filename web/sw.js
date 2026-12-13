// The service worker (web/README.md, "As an app"): lets the page start without a connection once it has run.
//
// With a connection it changes nothing: every request goes to the server first, so a new version of the page or the
// engine is used at once. Only when the server cannot be reached (or the page itself does not come in time) the answer
// comes from the kept copy (loader.js, keepCopy). The game files are not its business: the page keeps those in its own
// cache and asks for them there first, and the account (/api, /auth) is always the server's.
//
// The copy is one release, whole (12 December 2026; before, one cache was written over file by file, and a page from
// the server could get one late script from an older copy):
// - cm0102-shell-r-<release>: the page files and files.json of one release (files.json release).
// - cm0102-shell-engines: the copy's engine, under its version (not in cm0102-shell: a page of the code before this
//   keeps its own engine there and removes every other one).
// - cm0102-shell: the pointer /__copy/current (the release that is the copy: the page
//   sets it when that release's cache is complete and its engine is kept), the notes of the tabs, and the page files of
//   a copy from before releases (used while there is no pointer yet).
// - A tab's note, /__copy/tab/<client id>: where its page came from. From the copy: every file of that tab comes from
//   the same release's cache. From the server: its files come from the server, however late; a file the network fails
//   for comes from the cache of the page's own release, if that is kept, never from another release. The notes are in
//   the cache, not in memory: the browser ends an idle worker (an iPhone often) and starts it again with nothing.
const SHELL = 'cm0102-shell';
const ENGINES = `${SHELL}-engines`;
const CURRENT = '/__copy/current';
const WAIT_MS = 6000;          // a server that does not give the page this long, with a kept copy at hand: the copy
const releaseCache = (release) => `${SHELL}-r-${release}`;
const tabKey = (id) => `/__copy/tab/${id}`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim().then(() => tidy()).catch(() => {})));

// The release that is the copy, or null (none yet: the copy from before releases, if any).
async function current() {
  try { return (await (await (await caches.open(SHELL)).match(CURRENT))?.text()) || null; } catch { return null; }
}
async function noteOf(id) {
  if (!id) return null;
  try { return (await (await (await caches.open(SHELL)).match(tabKey(id)))?.json()) ?? null; } catch { return null; }
}
async function setNote(id, note) {
  if (!id) return;
  try { await (await caches.open(SHELL)).put(tabKey(id), new Response(JSON.stringify(note), { headers: { 'Content-Type': 'application/json' } })); } catch { /* no room: the tab is as one from before */ }
}

// A file of the kept copy of a release (null: the copy from before releases).
async function kept(request, release) {
  const cache = await caches.open(release ? releaseCache(release) : SHELL);
  const url = new URL(request.url);
  return (await cache.match(request)) ?? (await cache.match(url.pathname + url.search)) ?? (url.pathname === '/' ? cache.match('/') : undefined);
}

// The page itself: the server first; the copy when the server fails, or takes WAIT_MS with a copy at hand. An iPhone
// opened the page while the stopped Fly machine woke (17 November 2026): the page came from the copy after 6 s, then
// loader.js from the server, by then up with a newer version, and that loader stopped on an element the old page did
// not have. So the tab's note says which it was, and its files follow it (below).
async function page(request, tab) {
  const release = await current();
  const copy = await kept(request, release);
  const fromCopy = async () => { await setNote(tab, { from: 'copy', release }); return copy; };
  try {
    const answer = fetch(request);
    const got = copy ? await Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve(null), WAIT_MS))]) : await answer;
    if (!got) return await fromCopy();
    await setNote(tab, { from: 'server' });
    return got;
  } catch (err) {
    if (copy) return fromCopy();
    throw err;
  }
}

// A file of a page.
async function file(request, tab) {
  const note = await noteOf(tab);
  if (note?.from === 'copy') return (await kept(request, note.release)) ?? fetch(request);
  try {
    return await fetch(request);                       // however late: never a file of another release beside this page
  } catch (err) {
    // No connection for this one file. A page from the server: only its own release's copy. A tab with no note (its
    // page is from before this worker, or the notes are gone): the copy, as before.
    const copy = note?.from === 'server' ? (note.release ? await kept(request, note.release) : undefined) : await kept(request, await current());
    if (copy) return copy;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || /^\/(game|api|auth|s)\//.test(url.pathname)) return;   // s: share links (shares.mjs)
  if (e.request.mode === 'navigate') { e.respondWith(page(e.request, e.resultingClientId)); return; }
  // The engine under its version never changes: the kept one first.
  if (url.pathname.startsWith('/engine/') && url.searchParams.has('v')) {
    e.respondWith(caches.open(ENGINES).then((c) => c.match(e.request)).then((r) => r ?? kept(e.request, null)).then((r) => r ?? fetch(e.request)));
    return;
  }
  e.respondWith(file(e.request, e.clientId));
});

// What is kept at most: the copy's release and those of the tabs that are open now (a tab's files must stay one
// release), and the engines those run. Everything else goes, when the copy moves and when the worker starts anew:
// the caches of releases that are neither the copy nor a living tab's, the notes of tabs
// that are gone, and, once there is a copy of a release, the page files from before releases.
async function tidy() {
  const shell = await caches.open(SHELL);
  const release = await current();
  const living = new Set((await self.clients.matchAll({ includeUncontrolled: true })).map((c) => c.id));
  const inUse = new Set(release ? [release] : []);
  const engineOfTabs = new Map();                      // release -> the engine addresses its living tabs told
  let oldCopyInUse = !release;
  for (const req of await shell.keys()) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/__copy/tab/')) continue;
    if (!living.has(path.slice('/__copy/tab/'.length))) { await shell.delete(req); continue; }
    const note = await (await shell.match(req))?.json().catch(() => null);
    if (note?.release) inUse.add(note.release);
    if (note?.release && Array.isArray(note.engine)) engineOfTabs.set(note.release, [...(engineOfTabs.get(note.release) ?? []), ...note.engine]);
    if (note?.from === 'copy' && !note.release) oldCopyInUse = true;
  }
  for (const name of await caches.keys()) {
    if (name.startsWith(`${SHELL}-r-`) && !inUse.has(name.slice(`${SHELL}-r-`.length))) await caches.delete(name);
  }
  // The engines: one is kept for as long as the copy's release or a living tab's release runs it (the owner, 13
  // December 2026: a tab still on the release before must be able to start its game with no connection after another
  // tab made a newer release the copy). A release says which engine it runs in its cache (/__copy/engine, loader.js),
  // a tab from the server in its note. When that is not known for one of them, no engine is removed.
  const needed = new Set();
  let known = true;
  for (const r of inUse) {
    const list = await (await (await caches.open(releaseCache(r))).match('/__copy/engine'))?.json().catch(() => null);
    if (Array.isArray(list)) for (const u of list) needed.add(u);
    else if (!engineOfTabs.has(r)) known = false;
  }
  for (const list of engineOfTabs.values()) for (const u of list) needed.add(u);
  if (known) {
    const engines = await caches.open(ENGINES);
    for (const req of await engines.keys()) {
      const u = new URL(req.url);
      if (!needed.has(u.pathname + u.search)) await engines.delete(req);
    }
  }
  if (oldCopyInUse) return;
  for (const req of await shell.keys()) {
    const path = new URL(req.url).pathname;
    if (!path.startsWith('/__copy/')) await shell.delete(req);   // its engine too: the copy's is in cm0102-shell-engines
  }
}

// From the page (loader.js): release: the release of a page that came from the server (files.json), for its note;
// whence: where this tab's page came from, and which release the copy is; copied: the copy moved to a new release.
self.addEventListener('message', (e) => {
  const data = e.data ?? {}, tab = e.source?.id;
  if (data.type === 'release' && typeof data.release === 'string') {
    const engine = Array.isArray(data.engine) ? data.engine.filter((u) => typeof u === 'string' && u.startsWith('/engine/')).slice(0, 8) : null;
    e.waitUntil(noteOf(tab).then((note) => (note?.from === 'copy' ? null : setNote(tab, { from: 'server', release: data.release, ...(engine ? { engine } : {}) }))));
  } else if (data.type === 'whence') {
    e.waitUntil(Promise.all([noteOf(tab), current()]).then(([note, release]) => e.ports[0]?.postMessage({ note, current: release })));
  } else if (data.type === 'copied') {
    e.waitUntil(tidy().catch(() => {}));
  }
});
