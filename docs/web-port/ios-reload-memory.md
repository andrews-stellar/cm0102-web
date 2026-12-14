# The engine's memory after reloads on an iPhone (12 December 2026)

The owner's report (iPhone, Chrome, many tabs open): after the game's tab was loaded again a few times, the page
stops with "blocked late: This browser does not give a page the 1856 MB of memory that the engine needs (Out of
memory)". The box says to close the tab and open a new one. The question: can the page clean up, before a reload or
at its start, so that this does not happen?

Every browser of an iPhone or iPad is WebKit. The WebKit source read here is its `main` at
`8c3613cc7dfb39bda821bbfb030f150a63bed41e`. The WebKit measured is Playwright's (`webkit-2359`, "Version/26.6", on
Linux), which has JSPI. `main` of this repository was `fb298f09`.

## Summary

- **Cause (read in WebKit's source, and reproduced).** WebKit frees a WebAssembly memory when its collector finds it
  unused, not when its page goes. After a reload the engine's memory of the page before is still in the tab's process,
  and so may be those of the pages before that. A new memory that is not shared is mapped with **no collection
  first**: when the address space for it is used up, it is refused at once ("Out of memory"). An iPhone or iPad has
  16 GB of that address space per process; a Mac has 64 GB.
- **It is not a leak in Linux WebKit; on the owner's iPhone something more is kept (section 7).** After any number of reloads, a forced collection frees every old engine memory (measured with
  the real engine). Nothing of the page keeps them. So dropping references before the page goes changes nothing, and
  the page cannot free a WebAssembly memory itself: the language has no way.
- **What the page now does.** When the engine's memory is refused, the page asks for a *shared* memory of one page
  with a large maximum. For that kind WebKit does collect, at once, when there is no room, and the old engine memories
  are freed. Then it waits and makes the engine again: up to three more tries (after 0.5 s, 1 s and 2 s). The same is
  done once when the engine is refused more memory in mid-game. If all four tries fail, the box has a new first button,
  **Open in a new tab**. (That such a tab has a process of its own was wrong: section 8, with the hop that replaces it.)
- **Measured** (WebKit with 16 GB of address space and no fast memory, a test page that makes a memory of the engine's
  size and is loaded again 60 times, 4 runs each):

  | Engine | One try, as before | The page's code |
  |---|---|---|
  | 1,920 MB (0.8.1) | refused in 2 of 4 runs, at load 10 and 18 | 0 of 4 runs refused; 3 loads needed a second try |
  | 896 MB (the compact layout) | refused in 4 of 4 runs, at load 22, 31, 53 and 55 | 0 of 4 runs refused; 1 load needed a second try |

  At each refusal 15 to 20 GB of old memories were in the process. WebKit's collector runs when it likes, so the load
  at which it happens differs from run to run.
- **The owner's iPhone says it is not the whole cause there** (section 7): the old memories survived WebKit's own
  collection. Open in a new tab is the way on there until the cause is known.

## 1. What WebKit does (source)

- `Source/JavaScriptCore/wasm/WasmMemory.cpp`, `Memory::tryCreate` (line 157). First the count of bytes
  (`BufferMemoryManager::tryAllocatePhysicalBytes`, `runtime/BufferMemoryHandle.cpp` line 197): past the limit, the
  helper `tryAllocate` (line 72) runs `vm.heap.collectSync(CollectionScope::Full)` and tries once more. The limit is
  three times the device's memory (`BufferMemoryHandle.h` line 117, `ramSize() * 3`), so on a phone with much memory
  it is far above what the address space holds, and this collection never comes.
- Then the memory itself. With "fast memory" (a Mac, Linux) a refused reservation also collects (line 190). Without it,
  a memory that is not shared is mapped by `Gigacage::tryAllocateZeroedVirtualPages(Gigacage::Primitive, initialBytes)`
  (line 238), and a failure returns at once: **no collection**. A *shared* memory goes through `tryAllocate` again
  (line 247, `tryAllocateGrowableBoundsCheckingMemory` of its maximum, `BufferMemoryHandle.cpp` line 124): a refused
  reservation collects everything and tries once more.
- A grow of a memory that is not shared and not fast maps a whole new memory and copies (`Memory::grow`, line 397),
  again with no collection when the mapping fails.
- The address space: `Source/bmalloc/bmalloc/Gigacage.h` line 57 to 67: `hasCapacityToUseLargeGigacage` is false on
  `IOS_FAMILY`, and the budget for these allocations is then 16 GB (64 GB elsewhere). `Options.cpp` line 1574 says
  that fast memory goes with the large cage; where that is applied was not found in the files read, so "an iPhone has
  no fast memory" is an inference. With fast memory the refusal would collect, and the owner's refusals would have
  another cause.
- `WebAssembly.Memory({ shared: true })` needs no cross-origin isolation in WebKit
  (`wasm/js/WebAssemblyMemoryConstructor.cpp` line 131: such a memory can be made, only not sent to a worker).
- The back/forward cache (`Source/WebCore/history/BackForwardCache.cpp`): a page that was itself loaded by a reload is
  never kept (line 294, `FrameLoadType::Reload`), nor is the page a reload replaces. An `unload` listener does not
  keep a page out of it in WebKit (no such test in `canCachePage`); `Cache-Control: no-store` on an https page does
  (line 156). The page already loads again when it comes back from that cache (`pageshow` with `persisted`,
  `loader.js`). This cache is not the cause of the report.

## 2. What was measured

`web/test/reload-memory-check.mjs` (the real page, the production engine and game files, WebKit) reads WebKit's own
count of memory (`JSC_logWasmMemory=1`):

- **A reload leaves the old engine memory uncollected.** At each start after the first, the engine's memory of the
  page before (1,920 MB with the 0.8.1 engine) was still in the process when the new one was made; in some starts two
  of them (3,841 MB). Over 24 reloads it never grew past two there: this WebKit's collector kept up with the real
  page, which allocates a lot while it loads.
- **Nothing is left for good.** After 4 reloads the page was made to fill the process's limit: WebKit collected, and
  the count was the probe's own and the running engine's, 0 MB more.
- **A page that is still there keeps its engine's memory in WebKit, whatever it lets go of.** After a `pagehide` (the
  game's stack ended, as today), the engine's memory stayed through a forced collection. It stayed too with every
  global of the engine set to null, its timers and listeners removed, `Module` gone and the canvas removed. It went
  when the page went. (In Chromium the same dropping frees it.) So a cleanup at `pagehide` was built, measured, and
  taken out again: it changes nothing where the report is from.
- **With the address space of an iPhone, the refusal comes, and the page's code gets past it**: the table above
  (`web/test/webkit-collect-check.mjs`). With the real page and engine in the same 16 GB (and in 4 GB), 24 and 12
  reloads were never refused, before or after the change: the collector kept up. The real page cannot show the
  refusal on Linux; the test page does.

## 3. What was built

- `web/memcheck.js` `nudgeCollection`: asks for `new WebAssembly.Memory({ initial: 1, maximum, shared: true })` and
  drops it. `refused`: nothing is left of it. `reserved`: it was given (after the collection, or because there was
  room), and its reservation goes at a later collection, so the three tries ask for 4, 2 and 1 GB. It is only called
  after a refusal, never before the first try: with room, it would only add a reservation.
- `web/vault.js` `makeEngine`: the engine is made streamed, and from its bytes when that fails, as before. A refusal of
  memory is no longer answered with the bytes (52 MB more in a tab with none to spare): the nudge, a wait, and the
  streamed try again. Both ways the page makes the engine use it (`loader.js` `plainInstantiate`, `vault.instantiate`).
  The bar says "Waiting for the browser to free memory…" meanwhile. It is done on every refusal, not only after a
  reload: a page reached by Back or by a link in the same tab has the same process. The log says how the page came.
- `web/memcheck.js` `growAfterCollection`: `WebAssembly.Memory.prototype.grow` is wrapped: a refused grow is tried
  once more after the nudge (of 1 GB; Emscripten's resize asks for up to three sizes, so one refused resize can be
  three nudges), before the engine stops with "the browser gave no more memory". A grow that is given is
  untouched.
- The out-of-memory box (`loader.js` `fail`): **Open in a new tab** is its first button, and Start again stays. It
  calls `window.open(…, '_blank', 'noopener')` from the click. (Written here first: "`noopener` gives the new tab a
  process of its own". Measured later: it does not, section 8; the tab now goes through the hop.) The player's place is the address and the saves: this tab
  then hands the game over as it does when another tab asks for it (`stopHere`): the user folder goes to the
  browser's storage, the turn is let go, and its box says that the game moved and that the tab can be closed. The new
  tab waits 1.5 s for the turn (`myTurn`); after a store that takes longer it offers Play here, as for any second tab.

  In the app on the home screen (`isStandalone`) the button is not offered: a new window opens there in the system's
  browser, whose storage is not the app's, so it would have none of the saves. The box keeps Start again first and
  says to close the app and open it again (review C109). The engine's own refusal in mid-game ("the browser gave no
  more memory") gets the same box as a refusal at the start (review C110).

Not built, and why:

- **A cleanup at `pagehide`** (the engine's references, the sound, the workers): measured above, no effect in WebKit.
  The game's stack is already ended there (`letEngineGo`).
- **A store of the saves at `pagehide`**: `letEngineGo` may end the game in the middle of writing a save, and a store
  right after it could put that half file in the browser's storage. The storage keeps what the page's last sync wrote (it runs
  every 15 s); the page asks before a running game is left (`guardLeave`). Unchanged.
- **The nudge before the first try**, or at every start: with room it leaves a reservation of its own behind.
- **`Cache-Control: no-store` on the page** (to keep it out of the back/forward cache): not the cause, and it changes
  how the page is cached.

## 4. The saves

No path of this change writes or removes a save. The retries happen before the engine exists, so before the user
folder is read. The grow retry is inside one call of the engine. Open in a new tab hands over with the existing
hand-over between tabs, which stores first. `web/test/page-check.cjs` holds the box, the tries and the button.

## 5. Checks

- `web/test/enginemake.test.js` (unit, in `npm test`): the tries and waits, the bytes only for another failure, the
  nudge's three answers, the grow tried once more.
- `web/test/page-check.cjs`: an engine refused at every try (four tries, three nudges of 4, 2 and 1 GB, then the box
  with Open in a new tab, which calls `window.open` with `noopener`), and one refused once (the game starts).
- `web/test/webkit-collect-check.mjs` and `web/test/reload-memory-check.mjs`: the measurements above; WebKit, in no CI.
  WebKit for Playwright 1.63 installs beside the Chromium of this environment without touching it:
  `PLAYWRIGHT_BROWSERS_PATH=<a folder> node <playwright>/cli.js install webkit`, and its libraries by `apt-get`
  (libgtk-4-1, libgraphene-1.0-0, libevent-2.1-7t64, libgstreamer-gl1.0-0, libgstreamer-plugins-bad1.0-0, libavif16,
  libwayland-server0, libmanette-0.2-0, libenchant-2-2, libsecret-1-0, libgles2).

## 6. What only an iPhone can tell

- Whether the refusal there is this one. The source says an iPhone maps the engine's memory with no collection; the
  measurement is of the same WebKit code on Linux with the iPhone's two settings forced. iOS's own collector timing,
  and its JSPI (new in iOS 27), were not run.
- Whether a kept old memory there is ever one that a collection cannot free (a real leak in iOS). Then the tries end
  in the box, and Open in a new tab is the way on.
- Whether Chrome on the iPhone gives the new tab a process of its own (WebKit does for a `noopener` window; Chrome
  there is WebKit inside Chrome's app).

The test on the iPhone, on the preview: play, then load the page again in the same tab, ten times or until something
shows. Then Help, Engine log. A line "the browser refused the engine's memory (…), try 1 of 4: a collection asked for
(refused or reserved), again in 0.5 s" followed by "the engine's memory was given at try 2" is the fix at work. If
the box comes all the same, its first button opens a new tab: the game should start there with the saves.

## 7. The owner's iPhone, first test (12 December 2026): not fixed, and what it tells

The preview (455b022d), iPhone Chrome, 81 tabs open, after reloads. The box came. Its log:

- "the browser refused the engine's memory (Out of memory), try 1 of 4: a collection asked for (refused)", "this page
  came by reload", and the same for try 2 and try 3 (refused each time), then "blocked late … 896 MB … (Out of memory)".

What it tells. The nudge's answer "refused" is a `RangeError` from a shared memory. In `Memory::tryCreate` a shared
reservation that fails makes `tryAllocate` run `collectSync(Full)` and try once more before it gives up
(`WasmMemory.cpp` lines 72 to 91 and 247). So WebKit **did** collect, three times, and there was still no room for
4 GB, 2 GB or 1 GB, nor for the engine's 896 MB. On that iPhone the address space stays used after a full
collection. Section 2's "it is not a leak" holds for Linux WebKit only. What keeps it there is not known. Tested here
and ruled out for Linux WebKit 26.6: a game stack parked in a `WebAssembly.Suspending` import and never ended does not
keep a reloaded page's memory (5 reloads, forced collection: only the live page's memory left). The service worker
(`web/sw.js`) handles the page's shell and the engine's files only, as responses, with no buffers of its own.

So no nudge of any size, no wait and no garbage pressure can help in that state: the collection already ran. What
this round changes:

- **No futile tries.** After a nudge that was refused, the next refusal of the engine is the last: the box comes after
  two tries (about 0.5 s), not four (3.5 s). A nudge that was given ("reserved") or is not there keeps the four tries.
- **The log says more** (for the next report): "out of memory: the largest memory the browser still gives is N MB
  (asked: 512, 256, 128, 64); load n of the page in this tab". 0 or 64 MB means the address space is all but gone;
  256 or 512 MB means the engine's one large piece is what lacks.
- **A precaution at `pagehide`** (`loader.js` `letPageGo`), not a measured fix: the sound is closed (SDL's node and
  its `AudioContext`, which is an active object of its document), SDL's timer and the turn's channel are ended, and
  every name the page has for the engine's memory, functions and table is set to null. If iOS keeps an old page alive,
  this is what could keep its engine with it. In Linux WebKit it changes nothing measurable (section 2). It stores
  nothing and leaves the file system in memory, the vault and the turn's lock alone.
- **The box fits a narrow phone.** On the iPhone the box was wider than the screen: the text cut off on the right and
  the three buttons past the edge. The buttons now wrap, and a long word of the log lines breaks
  (`web/index.html`: `#overlay`, `.box`, `.box .row`). `page-check.cjs` holds it at 375 px; before the fix its click
  on Open in a new tab timed out there.

Open questions for the next test on the iPhone: whether Open in a new tab starts the game (a process of its own), and
the new "out of memory:" line of the Engine log.

## 8. The second test: the new tab was refused too; the hop (12 December 2026)

The owner: Open in a new tab opened a tab, and the new tab showed the same box. Four reports from the preview
(Chrome 158, iPhone, the JSPI engine): the light check (one page, 4 GB at most) is given; the engine's 896 MB is
refused; the nudges are refused; the new tab's log is the same, with "this page came by navigate".

**Section 3 was wrong about `noopener`.** Measured (`web/test/webkit-process-check.mjs`): a tab that `window.open`
makes runs in the opener's process in WebKit, with `noopener` or without (its process counted the first tab's 100 MB).
A tab opened by hand has a process of its own. So the owner's new tab was the same used-up process. (The source:
`WebPageProxy::createNewPage`, `WebPageProxy.cpp` line 13850 on: with no opener the new page loads the address from
the browser's side, in the page it was made as, and a navigation to the same site keeps the process.)

**Address space, not the system's limit.** "Out of memory" is thrown where `Memory::tryCreate` gives nothing
(`WebAssemblyMemoryConstructor.cpp` line 153). Two checks end there: the count of bytes (limit `ramSize() * 3`) and
the mapping in the 16 GB cage. The nudge tells them apart: a shared memory of one 64 KB page with 1 to 4 GB reserved
was refused, and only the mapping can refuse that. iOS's own limit (jetsam) does not throw; it ends the process.
WebKit maps lazily: the 896 MB are not committed until they are written.

**Starting smaller is no quick way.** A WebAssembly memory is one piece from address 0, and the heap must sit at
0x30000000 to keep the desktop's game (`memory-reserve.md`, section 11): 768 MB and the first heap, so 896 MB is
about the floor. Lower means moving the game stack and the heap in the engine, with the whole same-save set. And on
an iPhone a memory that grows is mapped anew and copied at each grow.

**The hop: a fresh process from inside the page.** Measured in WebKit (the same check):

| The way | Lands in |
|---|---|
| a reload; a tab from `window.open` (noopener or not) | the old process |
| the same tab, to a page of another site that goes back by script | the old process |
| the same tab, to another site that answers with a redirect straight back | **a process of its own** |
| a tab from `window.open` to another site that redirects straight back | **a process of its own** |

Built:

- `web/server.mjs`: `GET /hop` answers 302 to the site's own address (`CM_PUBLIC_URL`) with the query, from whatever
  address it was asked at, and to nowhere else. `files.json` `hop` names the site's other address: `CM_HOP_URL`, else
  the app's `fly.dev` address (`FLY_APP_NAME`) when that is not the site's own; `CM_HOP_URL=off` for none.
  `fly.dev` is a site of its own for a browser (the public suffix list), so `cm0102-web.fly.dev` is another site than
  `cm0102.app`, and `cm0102-web-preview.fly.dev` than `preview.cm0102.app`. No setting is needed on either.
- `web/loader.js`: when the engine's memory is refused at the start (after the tries of section 3), the page hops
  **once by itself**: "Starting again with fresh memory…", then the load that comes back starts the game. A note in
  the tab's storage keeps it from a second hop within ten minutes: refused after the hop too, the box comes. In the
  out-of-memory box, **Start again** goes through the hop (a reload would keep the process), and **Open in a new
  tab** opens the hop's address. Not in the app on the home screen (another address may leave the app), and not on a
  site without another address (the box is as before).
- The saves: at the start nothing of the game ran. From the box, Start again stores first, as before; the hop only
  changes where the page loads again.

Not known until the iPhone test: whether Chrome on iOS gives the page that comes back a process of its own, as WebKit
does here, and whether that process then has room. The Engine log of the load that came back begins with "this load
came back from the hop"; a box after it has "refused after the hop too: no more hops" and the "out of memory:" line.

Also worth one try by hand on the iPhone, to learn where the limit sits: close the game's tab, open a new tab and
type the address (WebKit here gives that a process of its own); and quit Chrome and open it again.

## 9. The third test: refused after the hop too (12 December 2026)

The preview with the hop (b61ec231), the same iPhone, 81 tabs: the box again. Its log is a reload after the hop
("refused after the hop too: no more hops" is only said when the tab hopped in the last ten minutes): the load that
came back from the hop was refused as well. Whether it had a process of its own is not known.

The line "out of memory: the largest memory the browser still gives …" was not in the screenshot: it is logged when
the probe's Worker answers, after the box is drawn. The box now has an element of its own for that line, under its log lines,
which gets its text when the answer comes (`loader.js` `fail`, `#fail-late`): a screenshot carries it, and the box is
not made anew, so a button the player has tabbed to keeps the keyboard. A report without the player's yes to statistics is still not sent.

What the owner's next checks tell: a tab opened by hand that starts means the limit is the page's process and Chrome
on iOS did not give the hop a new one; refused there but fine after quitting Chrome means the limit is across
Chrome's tabs; refused even then means the device, or this iPhone in Chrome at all. The line's size says whether a
smaller engine could help (512 or 256 MB given) or not (64 or 0).

## 10. The fourth test: 768 MB given, and a plain reload worked (14 December 2026)

The preview, the owner's iPhone, Chrome. The box's log: "the largest memory the browser still gives is 768 MB (asked:
768, 640, …); load 14 of the page in this tab"; the collection's tries and the hop had both failed. Then a plain
reload of the same tab started the game. The owner approved two changes; what came of each:

**1. The automatic reload (built).** When the engine's memory is refused at the start, after the tries (section 3)
and the hop (section 8), the page loads again by itself, once, before the box (`web/memreload.js`, `loader.js`
`refusedAtStart`): "Starting again with fresh memory…", as the hop says. A note in the tab's storage
(`cm0102-memory-reload`) says it did; the load that comes back takes it off as it starts, so it holds for that load
only. Refused there too, the box comes as before (its buttons unchanged). No loop: the page reloads by itself only
on a load that is not its own reload, and only when the tab's storage kept the note (set, then read back, as the
hop's note, review C114). A later refusal in the same tab after the player's own action (Start again, a reload) may
reload once again: a new failure. The log says it: "the engine's memory was refused: the page loads again by itself,
once"; the load after it "this load is the automatic reload after the engine's memory was refused, n s ago"; and a
box after it "the engine's memory is refused after the automatic reload too: no more reloads".

Never while a save is written. At this point the engine was never made, so the game wrote nothing and the user
folder is not mounted: no game save, no sync of the folder, no Saved games panel (it needs the engine's file
system), no cloud sync (it starts with the file system). What can write then: the move of the saves to the new
address (`moveStep`, `receiveMove`, which writes them into the browser's storage before the game starts) and a store
of the user folder (`storeEverything`, `storing`). The reload waits while either runs (or a game is `running`), 30 s
at most, and does not reload if one still runs then: the box comes. Only the start's refusal reloads: the engine's
refusal in mid-game (`onExit`, "the browser gave no more memory") gets the box as before, as the game ran there.

The order in a tab with the hop: refused, the hop, refused on the load that came back (no more hops), the reload,
then the game or the box. In the app on the home screen (no hop) and on a site without another address: refused, the
reload, then the game or the box.

**2. A smaller engine memory when 896 MB is refused: not possible, and not enough. Not changed.**

- The build flags (`web/web.cmake`, both engines: the JSPI one and the Asyncify one share them):
  `-sINITIAL_MEMORY=939524096` (896 MB), `-sALLOW_MEMORY_GROWTH=1`, `-sMAXIMUM_MEMORY=4GB`. Read from the engines the
  site serves now (`cm0102-web.fly.dev`, `/engine/` JSPI `mxnir0qg` and `/engine/asyncify/` `mxniv774`): each module
  defines its own memory with a minimum of **896 MB** and a maximum of 4,096 MB (its memory section; not an import).
  The browser makes that memory when it instantiates the module, at the module's minimum: the page has no say in its
  size. A smaller start means another engine build.
- The 896 MB is a need, not a reserve. The compact layout (`src/recomp_rt/rt_layout.h`) puts the game's heap at
  `RT_HEAP_BASE` 0x30000000, which is **768 MB**: every byte below it is the PE image, the browser build's own data
  and heap, the game stack, the static block, the player search's zone and the host's names. 768 MB ends exactly
  where the game's heap begins, with no byte of heap. `host/web.c` `rt_web_memory` grows the memory to `WEB_START`
  (the heap's base and 2 × 64 MB = 896 MB) before the game's first instruction, and from then on to the heap's top
  and 64 MB.
- What games use (measured before, `memory-reserve.md` sections 2 and 11; not run again here: no game files or
  emscripten in this environment): the base game's heap 107 MB in a new game and 106 MB after a season (896 MB of
  memory throughout, England with changing rules for 365 days); every league 160 MB new, 194 MB after 60 days (1,056
  MB of memory), 408 MB after a season natively. The Winter 2025 database: 896 MB, the engine's own heap 134 MB of
  its 240 MB. So a real game needs 768 MB plus 107 to 408 MB of heap.
- And a start at 768 MB that grows at once would be worse on an iPhone: there a memory that is not shared is mapped
  anew and copied at each grow (`Memory::grow`, section 1), so 768 then 896 needs both at the same moment, 1,664 MB.
- The heap cannot move lower: the game depends on the heap's addresses modulo 512 MB (`memory-reserve.md` section
  11), and the places that keep the desktop's game are 0x10000000 (the game stack), 0x30000000 and 0x50000000.

The owner's line says what the reload needs: the largest memory given was 768 MB, 128 MB short of the engine's 896
MB; a reload of the same tab found the room.
