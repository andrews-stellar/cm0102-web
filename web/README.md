# CM 01/02 in the browser

The real recompiled game, built as WebAssembly, running in a browser tab. A small Node app hands the browser the
engine and the game files; the browser does all the work. There is no mock: it is the same translated code as the
desktop downloads, with a browser host under it. To put it on the internet, see `web/deploy/README.md`.

```
Chrome tab: web/loader.js ─ downloads ─▶ the game files into the engine's file system (/game)
            the engine (cm0102_recomp.wasm) runs main(--game /game) and draws on the canvas
            saves and settings.txt stay in the browser (/user, IndexedDB)
web/server.mjs: serves the page, the engine and the clean files, nothing else
```

Code map: run `node web/codemap.mjs` (0.1 s), then read `docs/CODEMAP-web.md` (this folder: file, comment, declarations
with line numbers; read it first) and `docs/CODEMAP-engine.md` (the C). They are generated per session and git-ignored,
not committed: any edit of a file moves its line numbers, so regenerate before reading. `test/codemap.test.js` covers
the scanner.

## Run it on a Mac, step by step

You need the CM 01/02 Bosman Edition app in Applications (its game folder holds the clean files), Homebrew, and
Chrome 137 or later.

**1. The tools (once).**

```bash
xcode-select --install
brew install cmake ninja node python
python3 -m venv ~/.venvs/cm0102 && ~/.venvs/cm0102/bin/pip install capstone
git clone https://github.com/emscripten-core/emsdk.git ~/emsdk
cd ~/emsdk && ./emsdk install latest && ./emsdk activate latest
```

The build finds the Python of `~/.venvs/cm0102` by itself, so `capstone` is there for it.

**2. The code (once; later `git pull` in the folder).**

```bash
git clone https://github.com/mikepenzin/cm0102-web.git ~/Projects/cm0102-web
cd ~/Projects/cm0102-web
git checkout claude/engine-worker
```

**3. The game files (once).** Copy the game folder out of the app:

```bash
rm -rf ~/cm0102-game
cp -R "/Applications/CM 01-02 Bosman Edition.app/Contents/Resources/game" ~/cm0102-game
ls ~/cm0102-game          # cm0102.exe, Data, Pictures, Sounds, History, ...
```

The `rm -rf` matters: if `~/cm0102-game` is already there, `cp -R` puts the folder inside it, one level too deep.

**4. Build the engine (once, and again when the engine's code changes).**

```bash
cd ~/Projects/cm0102-web
source ~/emsdk/emsdk_env.sh
emcmake cmake -S . -B build-web -G Ninja -DCM0102_EXE=$HOME/cm0102-game/cm0102.exe
cmake --build build-web --target cm0102_recomp seasons_rules
ls build-web/cm0102_recomp.wasm
```

If the first command prints `cm0102_recomp: … not found, so the recompiled game is not built`, the path to
`cm0102.exe` is wrong: check step 3. The first build translates the 11,706 functions of `cm0102.exe` to C and
compiles them, so it takes a while.

A later build, after `git pull` changed the engine's code, is one command; the build folder remembers the compiler:

```bash
cd ~/Projects/cm0102-web
cmake --build build-web --target cm0102_recomp seasons_rules
```

If `source ~/emsdk/emsdk_env.sh` says the file is not found, emsdk is in another folder. The build folder knows
which: `grep CMAKE_TOOLCHAIN_FILE build-web/CMakeCache.txt` prints a path like
`<folder>/emsdk/upstream/emscripten/cmake/...`; the file is `<folder>/emsdk/emsdk_env.sh`. A path with `homebrew` in
it means Emscripten came from Homebrew, which needs no `source` line.

**5. Run it.** In a new terminal tab (so that your own Node runs it, not Emscripten's):

```bash
cd ~/Projects/cm0102-web
CM_GAME_DIR=$HOME/cm0102-game node web/server.mjs
```

It prints `game files: 764 (461 MB)`, `every SHA-256 matches the clean files`, the engine, and `open
http://127.0.0.1:8080 in Chrome`. Open that address in Chrome and press Start the game. The first start loads about
460 MB of game files into the browser (seconds from your own computer; later starts read them from the browser), the
browser compiles the engine, and the game starts as on the desktop: the settings screen of a first start, then Setup
Game.

## Other systems

The same five steps, with these differences:

- Linux, or Windows through WSL (Ubuntu): in step 1, `sudo apt install -y git cmake ninja-build python3 python3-venv
  curl`, then Node 22 (for example with nvm), then the venv and emsdk lines. On Windows, run `wsl --install` first and
  do everything in the Ubuntu app; Chrome on Windows opens `http://127.0.0.1:8080` of WSL.
- The game files: the folder `game` of an installed Bosman Edition on Windows (in WSL under `/mnt/c/...`), or from the
  Linux AppImage (`--appimage-extract`, then the folder that holds `cm0102.exe`). Or make them from the free release
  and the official patch: `python3 tools/clean_files/make_clean_files.py CM0102.iso cm0102_3968.exe ~/cm0102-game`
  (needs `bsdtar` and `unshield`).

## Settings of the server

| Variable | Default | |
|---|---|---|
| `CM_GAME_DIR` | none | the folder with `cm0102.exe` and `Data` (step 3) |
| `CM_WEB_BUILD` | `build-web` | the build folder (step 4) |
| `PORT`, `HOST` | 8080, 127.0.0.1 | `HOST=0.0.0.0` lets other devices of your network open it |
| `CM_WEB_SKIP_VERIFY` | unset | `1` skips the SHA-256 check at the start (the size check stays) |

The server checks every game file against `tools/clean_files/manifest.tsv`, size and SHA-256, when it starts, and
stops if one differs.

## If it does not start

| What you see | What to do |
|---|---|
| `CM_GAME_DIR: … does not exist` or `… has no cm0102.exe` | Step 3: the folder is missing, or the files are one level deeper (the message names that folder) |
| `cm0102_recomp: … not found` while configuring | Step 4: `-DCM0102_EXE` must name `cm0102.exe` in your game folder |
| `engine: not built` | Step 4 did not finish: run the build again and send its last 30 lines |
| `source: no such file or directory: …/emsdk_env.sh` | emsdk is in another folder: see the end of step 4 |
| A box "This browser cannot run the game" | It names the reason; use Chrome 137 or later, or Safari 27 (iPadOS 27 on an iPad, in any browser) |
| The game stops in the tab | Open "Engine log" under the game and send its last lines |

"Engine log" holds every line the runtime prints (`recomp: ...`) and the page's own lines (`page: ...`).
A stage of a long job that takes 2 seconds or more writes its time, for example `recomp: progress: Player histories
took 5.0 s` (`display.c`, progress_note): a new game on a computer with the October 2026 data and six leagues took
8, 5, 2.5, 10 and 14 seconds for Player Initialisation, Player histories, Initialising game data, Initialising
Leagues and Creating Shortlists. A player who says the game stopped at a stage can send these lines.

First run: 9 November 2026, on a MacBook Air in Chrome: the database load, a new game, and days to 12.8.01 with the
cup and Champions League rounds. What to expect:

- The runtime prints `recomp: web memory ... MB, host data at 0x21..., host heap at 0x2...` at the start.
- The tab freezes while the game works for a long time without asking for input (the database load of a big new
  game). The page draws and takes input whenever the game polls for input.
- Sound starts after the first click in the game.

## Saved games

The game saves into the user folder as on the desktop (Game Options, Save Game). The Saved games button above the
game lists those saves: Download writes one to your computer, as a normal `.sav` file; Upload a save puts a `.sav`
file into the folder, and the game's Restore Saved Game screen then lists it. An upload is judged by what it holds,
not its name (`upload.js`): a saved game is taken whatever its name ("Matt", "Matt.sav.txt"); a `.zip` (a save zipped by
another site, as a player's was, or a part of Download all) gives the `.sav` files in it, wherever in its folders,
except its older copies, each read from the zip as it is stored (`zip.js`, zipBlobEntries), so neither is in memory
whole, and its tactics go to Tactics; a `.gz` is unpacked first; a tactic goes to Tactics. Anything else gets its
reason and what to do: a RAR or 7-Zip archive (unpack it first), a web page (the site's link gave its page, not the
file), a data set or one of its files (Data sets below), a picture, a text, an empty file. An upload is checked first (it must be a
save container of CM 01/02), and a name that is taken gets a number. The saves use the format of the desktop game, so a
save should move between this page and the Bosman Edition both ways.

**Download for the PC game (without the Bosman Edition)** (a save's ⋯ menu; `pcsave.js`; features.js
`plain-pc-download`, Club Legends first). Since 0.6.2 a save keeps the temporary files of one type in one merged part
(`fixtures_#.tmp.parts`, `src/recomp_rt/win/save_parts.c`), which CM 01/02 3.9.68 without the Bosman Edition leaves
alone: its fixtures, results and Last Match are empty there ("No recent matches have been played"). This item
downloads a copy, `<save> PC.sav`, with each merged part split back into the parts the original writes (one a file,
as `RECOMP_SAVE_PARTS=keep`), in the merged part's place; every other part, the Bosman Edition's own among them
(`bosman_season.dat`, ...), stays byte for byte, since the original never reads them. Made in the page at download
time from the save's bytes (the parts that do not change go as slices of the stored file); the save here and Download
stay as they are. A damaged merged part, or a copy of more than 999 parts (the original's limit), is refused with
its reason. The reads behind it: docs/research/2026-12-14-plain-pc-download.md. Tests: `test/pcsave.test.js` (with
`CM_SAVE_MERGED` and `CM_SAVE_KEEP`, two real saves of the same game, the per-year fixtures files byte for byte),
review-check.mjs ("open: the copy has a fixtures part a year and no merged part").

The game's own **Open folder** button (Load Game, and the Save folder row of the options box) cannot open a folder in a
browser: the engine logs `recomp: open folder …: failed`, and the page opens Saved games on its Saves tab in its place
(`loader.js` OPEN_FOLDER; `test/openfolder.test.js` keeps the line and the pattern in step;
docs/research/2026-12-10-open-folder-button.md).

**Play (`play.js`, the runtime's `play.c`).** Each save has a Play button: the game loads that save as a player would
from its start screen. The page calls `rt_web_play` with the file name; the runtime waits for the start screen, clicks
Restore Saved Game, types the name into the dialog's File entry (deleting with Backspace what the entry opened with,
the save loaded last), reads the entry back, and clicks Ok; while the entry still takes keys the first Ok only ends the
typing (a run of 16 November 2026 needed the second), so it clicks Ok again once that click has ended and two input
polls ran, and never while the runtime waits on a held button. The play ends when the dialog is gone. It finds each
button by its action id in the game's own widget list, so it works at every picture size and in every language of the
game. It types the name's UTF-8 bytes as they are, as a click on the save's row of the game's list would put them, so a
name in any script opens (the game's list shows such a name as its bytes, for example "KÃ¶ln" for "Köln"). A name with
a character the entry does not take (`" * / < > | { } [ ] ~ : \ ?`) is refused at once with that reason, and one too
wide for the box after a few tries; the page names Restore Saved Game, or a new name by Download and Upload, as the
way. With a game in play the page asks first ("The game in play closes"), keeps the name in sessionStorage for five
minutes, restarts as Restart Game does, and asks the engine again once it has started. When a step does not come (no
start screen in five minutes, no step forward for 30 seconds) the engine says so through `Module.rtPlay`. An engine
built before Play has no `rt_web_play`, and the page shows no Play button. Tests: `tests/smoke/play_run.py` (native:
a Köln and a Greek name, a second start with the entry filled, a refused name, widescreen) and the page check (the
stand-in engine).

The saves stay in IndexedDB, not localStorage: localStorage holds a few MB of text per site, and a save holds the
whole game world. A new or changed save goes to IndexedDB about 2 seconds after the game finished writing it. Use
the same address every time: `127.0.0.1:8080` and `localhost:8080` are two sites to the browser, each with its own
saves.

**Big files and the browser's memory (`disk.js`).** A cloud save is unpacked, and a save is packed for the cloud or a
report, through a file of the origin's private file system (OPFS) as it streams, not as one Blob in the page's memory:
an iPhone kept a 446 MB cloud save in the tab's memory at the start, beside the game files, and iOS closed the tab at
every start ("A problem repeatedly occurred", 18 November 2026; iOS gives a tab about 2 GB). The vault must keep the
bytes, not a reference: Chromium's IndexedDB keeps only a reference to a Blob that comes from a file (an OPFS file, or
one the player picked for Upload), which broke when the file went (a save uploaded from Downloads and deleted there).
The page finds out once per browser version which its storage does (a 16-byte file), and gives the vault a copy that
the browser makes where it keeps references (`ownable`, `toStoredBlob`); the log says which. A cloud save whose download
closed the tab is left in the cloud on that device at the next start (the sudden-stop mark names it), and Account
brings it with "Get it here". A cloud save does not come as one Blob at all where the vault is on: it is unpacked as it comes and
stored in part records of 4 MB, each written on its own (`vault.adoptStream`; keys `~part:<id>:<n>`, and a main record
`{ size, mtime, partsId, parts }`), so no more than a part is in memory; even with the cloud route through the server,
an iPhone still closed the tab when the whole save was one Blob. Readers join the parts into one Blob of the storage
(`blobOf`), a rename or an older copy keeps or shares them, and each start removes the parts that no record names.

**The game files out of memory (`loader.js` LAZY_MIN, `vault.js` gameFile).** The page once read all 467 MB of game
files into the engine's in-memory file system at every start, though the game reads 18 MB of them on the way to its
first screen: the tab's JS heap was 497 MB at that screen, and an iPhone gives a tab about 2 GB. With a JSPI engine,
the vault wanted and the browser's cache storage, a file larger than 64 KB (491 files, 465 MB) now goes from the
download straight into the cache (counted on the way, never kept in memory), and the engine's file system gets a
placeholder of its size; when the game opens it, the vault takes its Blob from the cache (`response.blob()`) and the
game reads the pieces it needs, as it reads a save (below). The 272 smaller files (1.8 MB) come into memory as before.
The page's own reads of them (the editor copies the game's database for New data set) go through the vault
(`readBytes`). Measured with the live engine and the real files (21 November 2026): the first screen with a JS heap of
30 MB instead of 497 MB and the tab's process 504 MB instead of 936 MB; a new game and a holiday 792 MB at the most
instead of 1151 MB; a start from the cache 1.7 s, its files ready in 0.4 s instead of being read. With `-seed 7` the
game's own dump of its first news screen is the same, byte for byte, as before. The Asyncify engine (Safari and every
iPhone and iPad browser before iOS 27) does the same since 8 December 2026: its open and read are Asyncify imports
(`ASYNCIFY_IMPORTS` in `web.cmake`), so a wait for the cache unwinds the game's stack as its sleep does, and the page
hooks them through the engine's `Module.Asyncify` (`vault.js`, `asyncifyImport`). An iPhone's tab (Chrome, the Asyncify
engine) held all 467 MB of game files and iOS closed it while a new game was created (report 7ksrt3). Only the game
files: the saves stay in memory on that engine (no vault, below). An Asyncify engine built before has no
`Module.Asyncify` and is not hooked. Where it is on is the server's choice, `CM_ASYNCIFY_READS` (files.json
`asyncifyReads`): `webkit` by default (an iPhone, iPad or Safari, where the tab's memory ran out; Firefox and other
browsers without JSPI keep every file in memory), `all`, or `memory` (every file in memory, as before: the way back,
with no rebuild, a restart of the server). A player's own way back is `?vault=0` (below). On that engine a wait for
the browser's storage has a limit (`WAIT_LIMIT`, 30 s): a piece that does not come tries a fresh copy of the file once
(from the server), a cache that does not answer counts as one that lost the file (the server again), and else the game
gets a read error and the log says why, so a read the browser never ends cannot hold the game for good. A download
from the server has no limit: 195 MB of language.ldb on mobile data takes minutes (review C74).
A server from before (no `asyncifyReads`) means `memory`. Without a cache (an http address that is not this computer), or when the engine's
reads could not be hooked, every file comes into memory as before.

**Where the saves live (the vault, `vault.js`).** IDBFS keeps every file of the user folder in memory and reads all of
it at the start, so a player with many saves ran the tab out of memory. With the vault on, saves, older copies and the
files of the data sets live in an IndexedDB store of their own (`cm0102-vault`), as Blobs that the browser keeps on
disk. The user folder holds a placeholder for each: its name, size and time, no contents, so the game lists it as
before. When the game opens one to read it, nothing is loaded: each read takes the pieces of the Blob it needs (4 MB
each, the last 12 kept), so a save is never in memory whole. Under JSPI the page makes the engine's `__syscall_openat`
and `fd_read` Suspending imports, through `Module.instantiateWasm`, so they can wait for the browser's storage. Before,
an open read the whole Blob in and a close dropped it, and the game opens a save about 100 times during a load: with
four saves of 690 MB (a player's size; a real 46 MB save padded, 15 November 2026) the Load Game list took 4.1 s and a
load 99 s with 5.6 GB of memory in the tab. In pieces: 0.04 s, and 7 s with 0.9 GB. A file opened to be written (and
not emptied) still comes into memory whole. A save from outside, an upload or a cloud download, goes into the vault as
it is (`storeSave` in `saves.js`, `vault.adopt`): only its header is read for the check, and the browser copies the
file, not the page. The page once read the whole file and copied it into the user folder: uploading one 690 MB save
took the tab to 3.4 GB; now it stays under 1 GB and takes about a second. That is where the browser's storage copies a
file (`disk.js` storageCopiesFiles). Where it keeps only a reference (WebKit, and Chromium, as a player's Chrome did), the page
gave the vault a copy of the whole file (`ownable`, `new Response(…).blob()`), and WebKit makes that copy in the tab's
memory: two iPhones (Safari 27, the engine with 896 MB) closed the tab at the upload of a 646 MB save (15 December 2026).
There the save goes in parts of 4 MB as cloud saves do (`vault.adoptStream`), read a piece at a time as the vault asks
(`disk.js` pieceStream: WebKit's `blob.stream()` reads a file ahead into memory while the reader waits); a save in a
`.zip` or a `.gz` is unpacked as it is read in the same way (`zip.js` zipStreamEntry, its size and checksum checked at
its end), wherever the vault takes parts. `test/upload-memory-check.mjs` in WebKit, 646 MB: the tab's peak 3.1 GB higher
before (3.7 GB for a zip or a gz), 61 MB now, in 2 to 7 s. Chromium's uploads take the same way in parts where its probe
says references (`--chromium --private`, a .sav of 646 MB: 3.1 s and 174 MB more in the tab, against 1.8 s and 206 MB
with the browser's copy before). A damaged `.gz` whose first bytes are a save fails while it is stored, with the same
reason as before ("it is packed (gzip) and does not unpack: it is damaged", review C164). The log has a line for each step of an upload (`page: upload:
<name>: <size>, the way: …`, every 128 MB stored, then stored, refused or failed), so a report of a tab that closed
shows where it stopped. A file the game or the page writes goes into the vault once it is closed and has
not changed for 1.5 seconds, and becomes a placeholder; a renamed file keeps its record (an older copy of the save
renaming keeps the old save's bytes), a deleted one loses it. At the first start with the vault the files move from
IDBFS's store, one at a time. The page reads placeholders with `readBytes`, `readView` and `readBlob` (`saves.js`);
Download and the cloud upload hand the Blob on without memory. The data set choice goes through ccall's async form:
the browser takes a Suspending import only inside `WebAssembly.promising`. The Asyncify build (Other browsers) has no
vault; files that an earlier visit put in it come back into the user folder. `?vault=0` or localStorage `cm0102-vault` = `off` turns it
off (the files in it then come back into the user folder).

**A save the browser can no longer read (`vault.js` unreadable, forget).** Chromium kept some records as a reference
to a file on the disk (an upload before 18 November 2026, `disk.js`). Once that file changed or went, every read failed
(NotReadableError, NotFoundError), and the game met a save it could not read: "Disk Space Error", then Setup..cpp
1044 (a player's report, 7 December 2026). The vault reads the first byte of each record when it mounts it (and when the
game opens a placeholder): a record that fails gets no placeholder, so the game never lists or loads it, and the game's
open of one that fails later gets ENOENT and loses its placeholder. Nothing is deleted by itself: the rounds keep such
a record, and so does the restore without JSPI (its `clear` removes every record but those). The page says once at the
start "This browser can no longer read {name}. Upload a copy of it, or remove it."; Saved games marks it with the
same words and Remove. A failure can pass (a busy disk), so Remove reads the save again first (`vault.retry`): one
that reads is back in the list; else the player confirms, and `vault.forget` removes it (it refuses a record that
reads). An upload under the name replaces it and clears the mark. The cloud sync (`planSync`, unreadable) replaces it
with the cloud's copy only when the record is the version the cloud has (the sync state's size and time); else the
cloud's comes in beside it as "… (other device)" and the record stays, with any play that had not gone up (review
C45). Download reads the first byte before it makes the link, so an unreadable file says "{name} could not be read"
rather than giving an empty file.

**Room for a save while the game writes it (`room.js`).** The game writes a save as `temp_save_file.sav`, opening it
about once per member to read its header, add the member at the end and write the header again (138 opens for a save
of 46 MB, under strace), then renames it. Emscripten's memory file system grows a file by 1.125 times whenever a write
goes past its room, copying the whole file each time: a save of 690 MB was copied about fifty times, and the tab went
from 0.9 GB to 3.8 GB while it was written. The page gives the file room at once for the largest save of the folder
(5% more); past that, or with no save in the folder, it grows as before. Room that is never written takes no memory of
the computer. Measured with a save of 690 MB written over one of that size (`/user`, the real engine's file system):
the tab's peak while writing 2.2 GB instead of 3.8, the write 0.4 s instead of 6.3, the peak while the vault stores it
2.3 GB instead of 3.0. What is left is the file itself and the vault's copy of it until the browser has stored it; the
first save of a large game, with nothing to size the room from, is as before.

**After a save: one copy, not three (`vault.js` putParts, `saves.js` storedFirst).** An iPhone (Safari 27, the JSPI
engine) closed the tab right after the game saved, "in the game" by the sudden-stop mark (21 November 2026). The
page's check every 2 seconds then started two jobs at once: the vault stored the new save as one Blob of its whole size,
a copy of it beside the file the game had written, and the cloud upload read the save at once, while the vault still
stored it, and made one more Blob of it from memory. With a save of a few hundred MB that is three copies of it and the
game, past what iOS gives a tab. Now the vault stores a written file in parts of 4 MB, each a Blob of its own written
on its own, as a cloud download is stored; a file that changes meanwhile is stored at the next round. The parts of the
version a save replaces go in the same round, when no other record (an older copy) names them. The upload waits for
the vault to store a save it finds in memory, then reads the stored copy from the browser's storage. The vault check
counts the Blobs made from memory: none is larger than 4 MB, for the store or for the upload.

**A write counts when it is committed (`vault.js`, committed).** An IndexedDB request's success comes before its
transaction commits, and the commit can still fail: a full disk, or the room the browser gives the site
(QuotaExceededError). The vault once took the request's success as stored and dropped the save from memory; after a
failed commit the save was in neither place. The tab still listed it at its size, a Download of it was empty, and the
next visit did not list it. A player reported two saves of two days as 0 KB files and gone from the list (13 November
2026); this or two tabs (below) would each do that, and which one did is not known. Now a put or a delete waits for its
transaction's `complete`; on a failure the save stays in the tab's memory, the next round tries again, and the page
says once "A save did not reach this browser's storage … keep the tab open and Download the save" (`vaultRound`,
`loader.js`), then again when a round works.

**A connection the browser closes.** The browser can close a site's IndexedDB connection by itself (Android's Chrome
did, in an error report of November 2026); every transaction on it then fails with "The database connection is
closing". The vault opens it again at its next request and tries that request once more. For the user folder the page
drops IDBFS's kept connection (`IDBFS.dbs`) when a write fails that way and writes again, which opens a new one; a
second failure in a row is reported as before ("the user folder was not saved").

**One tab at a time (`loader.js`, myTurn).** Every tab of the game writes the same storage, and each write once removed
what another tab had stored meanwhile: IDBFS's sync removes the files it does not have, and the vault's round removed
every record it did not know. A save made in one tab was gone from the storage 2 seconds later, while that tab still
listed it, and its Download was an empty file, which an upload refuses as "too short to be a saved game". A player's
screenshot of that message (13 November 2026, with nothing else known about the file) led to the find; whether two
tabs made that file is not known. The tab that runs the game now holds a Web Lock (`cm0102-game`), taken before the game files
load. A second tab says "The game is open in another tab" and offers Play here: it asks the first tab over a
BroadcastChannel to stop, and that tab ends its game (letEngineGo), stores its saves (storeEverything, as Restart Game
does), writes nothing from then on, lets the lock go and says "The game moved to another tab". What was not saved in
the game is lost there, as when the tab closes. A tab that does not answer in 90 seconds (the browser may have paused
it) gets Try again, or Play here anyway, which steals the lock; that tab then stops when it wakes, without storing. As
a second guard, the vault's round removes only the records its own page mounted or stored, and reading a placeholder
whose record is gone fails ("the browser's storage no longer has …") where it once gave an empty file; Download all
leaves such a file out and names it. An upload that is too short says its size, and an empty one says so. A browser
without Web Locks starts as before.

Two more holes are closed. A page loaded before this code takes no turn, so after a deploy a tab left open from the day
before would go on removing a new tab's saves: the vault's database is now version 2 (`VAULT_VERSION`), and opening it
asks the older page's version 1 connection to close (that page's code does, on `versionchange`); it cannot open version
1 again, so each of its vault rounds fails ("The requested version (1) is less than the existing version (2)") and it
removes no saves from the vault. That fences the vault only: the older page's user folder sync (IDBFS, every 15 s)
still runs, so until it is closed or loaded again it can remove the new tab's settings, tactics and data set notes,
and with the Asyncify engine or the vault off, saves too. Its own game can no longer open its vault's saves (the open
fails and the player is told nothing). A page older still, which keeps its connection, holds the opening up: the new page says "An older page of the
game runs in another tab" and goes on by itself once that tab is closed or loaded again. (Checked on the real engine
with the page of commit ce216d4 in one tab and this one in another: the new tab's save stayed whole.) And a tab whose
turn was taken with Play here anyway learns it from its lock request only once it wakes, maybe after a timer of its
own: every write of the storage (the vault's round, the user folder's sync, storeEverything) first asks the browser
who holds the lock (`navigator.locks.query`, stillMine) and stops the tab when it is not this one.

The browser may delete the saves by itself, without asking: when the disk runs low (unless it agreed to keep the
site's storage, `navigator.storage.persist`), when browsing data is cleared, when a private window closes, and in
Safari after 7 days without a visit unless the page is on the home screen. Saved games and Help say so
(`storageWarning`, `saves.js`), with the advice to download the saves to keep or to use Cloud Saves.

Saved games says what the saves and older copies take and what the browser allows more (`spaceState` in `saves.js`,
`navigator.storage.estimate`; a nearly full disk can still refuse what the browser allows). When that is less than two
saves of the largest size, or than 300 MB, the line says so, the bar's Saved games button gets a mark and the player is
told once a visit, before a save fails for it. The list keeps room for about six rows. Older copies show their total
(the game keeps three of each save: 2 GB for one save of 690 MB), and Remove all older copies removes them at one
press. In the browser the game makes none by default: the page turns the engine's option
`save_backups` off once in `settings.txt` (`backupsOffOnce`, `saves.js`; a marker line says it did, so a player who
turns Save backups on again in the game's Options keeps it on). Three copies of each save took gigabytes, and players
keep their own copies (Download, Cloud Saves). With Save backups off, each start removes every older copy (those of
earlier visits, and the save editor's "before edit" copy of the visit before), except a copy the player named and
none while a save is in progress. Delete of a save takes its older copies with it (the question says how many), and with Save backups on, each start removes the older
copies of saves that are gone (deleted in the game, on another device, or before this rule: a player had 18 copies,
1.3 GB, of saves he had deleted; `removeOrphanCopies`, `saves.js`). A copy belongs to a save by its name (the engine's
`<save>.1.sav` to `.3.sav`, the editor's `<save> (before edit).sav`); a copy of a save the cloud keeps stays, a copy with
another name stays, and none goes while a save is in progress (`temp_save_file.sav`: the old save is then a copy and the
new one not named yet). A save the cloud had and lost (its files dropped, a store wipe or a new store, an error) keeps
its copies: its name stays in the sync file's `lost` (`account.js` `tidyCopies`). Only the player's Delete of a save in
the cloud (Saved games, `DELETE /api/saves/<name>?deleted=1`; not "Remove from the cloud", which keeps the save in that
browser) leaves a marker on the server (`deleted/<account>/<name>.json`,
its name and time; the saves list's `deleted`), and the account's other browsers then remove the copies of that save
made before it. A marker goes when a save of that name goes up again, after 40 days (the list and the hourly purge,
`cloud.mjs` `DELETED_DAYS`), and with Delete Account.

Delete removes a save or an older copy (with Cloud Saves, a save in the cloud goes there too). Download all gives one
zip of every save, older copy and data set, as the save folder holds them, or, when that is more than a zip holds (4 GB:
six saves of 690 MB pass it), a part of at most 3.5 GB at each press (`zipParts`), the button naming the next one (`zipOfBlobs`, `zip.js`: the files are stored
as they are and the zip is made of their Blobs, so the vault's files go from disk and a backup needs no memory). While the game runs,
without the vault (an Asyncify engine, or `?vault=0`) the page keeps the game files and the whole user folder in memory:
every save, older copy and data set (with the vault, the game files stay in the browser's cache too: The game files
out of memory). A browser that
runs out of memory stops the game with "Array buffer allocation failed"; the page then says so and suggests closing the
tab and opening the game in a new one.

**The engine is let go when the page goes (`loader.js`, letEngineGo).** A JSPI engine never returns from main: between
frames its stack is parked inside `emscripten_sleep`. The browser kept such a parked stack alive after the page was
gone, and with it the engine, its memory and the 467 MB of game files: in Chromium the tab's process grew by about
515 MB at each load of the page (Restart Game, Start again, a plain reload), 12.6 GB after 23 loads, and a player's
Chrome answered "Array buffer allocation failed" while reading the game files (12 November 2026). The page now wraps
the engine's sleep (it finds it as the `WebAssembly.Suspending` that Emscripten makes for the import
`env.emscripten_sleep`), and before the page goes (Restart Game, Start again, and `pagehide` for every other way out)
the sleep in progress ends with the error `EngineLetGo`: the game's stack unwinds through main and nothing stays
parked. With that the process stays near 800 MB over 45 loads. An engine whose sleep the page cannot find logs
"this engine's sleep cannot be ended". The game's working files
(`*.tmp`, the parts of the game in play, written at a load and at each save) do not go to IndexedDB (`skipWorkFiles`,
`saves.js`): a save packs them into its `.sav`, and copying them at every sync held tens of MB more in memory.

**The engine's memory refused after reloads (WebKit; `docs/web-port/ios-reload-memory.md`).** WebKit frees a
WebAssembly memory when its collector finds it unused, not when its page goes, and on an iPhone or iPad it maps a new
one with no collection first: after a few reloads in one tab the old engine memories fill the process's 16 GB of
address space, and the next engine is refused ("Out of memory"). When the engine's memory is refused, the page asks
for a shared memory with a large maximum, which makes WebKit collect at once (`memcheck.js` `nudgeCollection`), waits
and makes the engine again, up to three more times (0.5 s, 1 s, 2 s; `vault.js` `makeEngine`). When the
browser collected and still had no room (the nudge itself refused), the second refusal is the last. A refused grow in
mid-game is tried once more the same way (`growAfterCollection`). If the memory is still refused, the out-of-memory
box has **Open in a new tab** before Start again: `window.open` with `noopener`, so the new tab has a process of its
own, and this tab hands the game over to it as to any other tab (the saves go to the browser's storage first).
On the owner's iPhone the old memories survived that collection, and a tab from `window.open` was refused too: it
runs in the opener's process. So the page can take **the hop**: it goes to the site's other address (`files.json`
`hop`: the app's `fly.dev` address, or `CM_HOP_URL`), whose `/hop` redirects straight back to the site's own address
(`CM_PUBLIC_URL`), and WebKit gives the page that comes back a process of its own. The page hops once by itself when
the engine's memory is refused at the start ("Starting again with fresh memory…"; not again within ten minutes in a
tab), and Start again and Open in a new tab of the out-of-memory box go through it. Not in the app on the home screen.
Refused after the hop too (or with no hop), the page **reloads the tab once by itself** before the box (`memreload.js`;
the owner's iPhone, 14 December 2026: a plain reload then started the game). A note in the tab's storage says it did, and
the load that comes back takes it off as it starts: refused there too, the box comes, so there is no loop. It waits while
the move of the saves or a store of the user folder runs (30 s at most, then no reload). The engine's 896 MB is its
module's own minimum and the heap's base (768 MB) plus 128 MB, so a smaller memory is no way out
(`docs/web-port/ios-reload-memory.md`, section 10).

## Statistics and the admin panel

The page sends a heartbeat each minute while the game runs (`stats.js`): the seconds played since the last one (the
tab visible and an input in the last 5 minutes), how many saves, older copies and data sets the browser keeps,
with their size, and the browser's language (`navigator.language`, at most 16 characters: the admin page's
Languages list counts the people of the last 30 days by its first part, `pt-BR` as `pt`, to learn which languages the
page needs). A stop of the game sends an error report with the last lines of the engine log (at most 3 a visit).
An automatic report holds no name of a save or a data set (`redact.js`: the page and the server both take them out).
Reports stored before that are scrubbed once by `scrub-reports.mjs` on a machine of the site (`fly ssh console -C "node
/app/web/scrub-reports.mjs"`, a dry run that prints counts only; `--write` for the run): the message and log of each
automatic report and its entry in `stats/stats.json`, with the patterns and, for an account, its cloud save and data set
names; each object written with If-Match, nothing deleted, a second run changes nothing. A machine that still holds an
entry as it was takes the stored one at its next write (`mergeStats`), and each write of the object is made with
If-Match on the version it read (read again and merged again on a 412, 3 tries a flush), so the names do not come back.
The game's own fatal errors show a box "Error" with only "v3.9.68 <source>..cpp <line>" and then exit with -1 (419
sites in the original, each `gui_show_message_box` 0x5e8290 then `exit(-1)` 0x945934). The runtime logs every box of
the game with its caller, and a fatal one with the return addresses on its stack (`waits.c`), and the page's error box
quotes it ("The game stopped on an error of its own: …"), so a report names the check that failed. Before that, a
player's save that would not load reported only "The game ended with code -1" (14 November 2026).
The page asks first (`CM_STATS` opt-in, the default): a quiet strip at the bottom (one sentence, a Privacy link, Allow and No thanks, which look the same); before a
yes nothing is sent and no id is stored, and No thanks sends only the answer with no id (`/api/stats/choice`), which the
admin page counts as the share of players who said yes. Settings, Options changes the answer; off deletes the id.
An account has its own answer (`stats` in its record, `on` or `off`; `/api/me` gives it, `POST /api/account/stats`
changes it). A new account starts `on`, and the sign-in dialog says so. An account made before has no answer: its
play counts only with the browser's yes until the page's notice (`#stats-notice`, loader.js) tells it once: OK only
(`on`), and Settings, Options to turn them off. A No said in the browser before does not carry over to the account:
the player turns them off in Settings once more (the privacy page says so). While signed in the account's answer wins: `on` beats need no browser id,
`off` beats are dropped by the server (server.mjs, `cloud.statsOf`), and Settings, Options changes the account's answer.
A person is an account, or without one a browser with a random id (localStorage `cm0102-anon`); no name, email or IP
address of an anonymous player is kept. When a browser signs in, its record points at the account and its play counts
for it. The server (`stats.mjs`) keeps one object in the bucket (`stats/stats.json`, written every 2 minutes and when
the server stops) and the reports as files (`reports/<day>/…`, deleted after 90 days); people idle for 400 days go.
Each write reads the object again and adds what its machine counted since (`mergeStats`), so two machines both count.

**Insights** (the admin page's Insights tab; `usage.js`, `insights.mjs`): with the same beats and the same consent (no
new cookie, no new id), the page also sends how many times this visit clicked each feature's button (`usage.js`
FEATURES, by the button's id: Online, Invite, Link download, Saved games, Squad Hub, Scout, Settings, Help, What's new,
Your year in CM and others; a new window gets its line there), `game: true` once a game was in play (`_rt_web_in_game`),
and the source of the visit read at the page's start (`sourceOf`: the referrer's host name only, without `www.`, and
`utm_source`; nothing when the referrer is this site). The server takes only known feature keys (at most 50 opens a
beat each) and cleans the source again (`cleanSource`: a public host name with a dot, never an IP address, `localhost` or a `.local`/`.lan`/`.internal` name; a `utm_source` only when it is plain `[a-z0-9._-]`, else dropped whole: review C188). A person's record gains `src` (the
first visit's, set only when the record is made), `dev` (`deviceOf`: phone, tablet or desktop, the system and the
browser's name), `steps` (the steps reached as bits: visit 1, game 2, saved 4, signed in 8; member is the plan's, added by `insights()`),
`act` (the day numbers it came back on in the 28 days after its first visit) and `feat` (the last day number of each
feature it used); a day gains `uses` (opens per feature). A record from before has no `src` and no `act`: it is left out
of the sources and the cohorts, and its steps are worked out from what it holds. `mergeStats` adds the `uses` of both
machines, joins the `steps` (OR) and the later day of each feature, joins the `act`s and keeps the source of the
earlier first visit; pruning after 400 days removes them with the person and the day. The admin route works out the
tab (`insights()`: an account counts with the browsers that signed in to it; accounts with no play record are left out)
for 7, 30 and 90 days, and sends the people without `act` and `feat`. The tab has one panel a question: features (players
and opens), the funnel of the people first seen in the period (each step counts those who reached it and every step before it; each with the share that stopped before it), weekly
cohorts of the last 12 weeks (only people whose earliest record kept the days back; the share back on day 1 and in weeks 1 to 4, a cell only once the window has passed for
someone), sources (sites and utm_source of the people first seen in the period) and devices (of the people seen in it).
It is part of the server's admin page, so no early access (`features.js`): the collection runs for every player who
allowed the statistics, Club Legend or not. Tests: `test/insights.test.js`, `test/statsuse.test.js`.

`/admin` has its tabs (the address's `#overview`, `#insights`, `#people`, `#members`, `#errors`, `#library` opens one). Members:
every Buy Me a Coffee membership the webhook told the server of, signed in or not (`members/`), and the last
notification with what came of it (`coffee/last.json`, no email); each row names the account whose Google email is
the membership's (Account) and the one an admin linked it to (Linked to). **Link** gives a supporter who pays Buy Me a
Coffee with another email than their Google sign-in the membership's level: the admin pastes the account id (People,
`g:…`); the link is a file of its own, `links/<id>.json` `{ sub, member: the hash of the membership's key, by, at }`, no
email (`cloud.linkMember`, `POST /api/admin/member-link`). `planOf` counts a linked membership that runs as the
account's paid level, so its renewals and its end follow, as an own one's do (a gift did not). One account per
membership (a second is refused with 409, naming the first), one membership per account (a new link replaces it);
Unlink takes it away. The 6-hourly sweep keeps a linked record that is over; deleting the account removes its link and
keeps the membership record (and, as for its own, refuses while a linked membership renews). Overview: what to look
at (reports sent by players, reports in the last 24 hours, a message that comes again, databases with no picture), the
totals (people, accounts and anonymous, active today, in 7 and 30 days, hours played, saves, older copies, data sets,
errors) and four charts of the last 7, 30 or 90 days (people active a day, hours played, new people, error reports),
each against the days before. People: 50 at a time, searchable, sortable, with filters (accounts, anonymous, Cloud
Saves, with errors, seen in 7 days); a row opens its details. Every signed-in account is listed: one with no play record (not counted, or not played since)
comes from its account record (`cloud.accounts()`), marked "no play recorded", with its email, name, sign-up and last
sign-in. A search whose matches the chosen filter leaves out says so, with Show all matches. Error reports follow the
account's statistics answer, as beats do: `on` needs no browser id, `off` is dropped. Error reports: the messages that come most, then each
report; a report opens with its log, and Copy report, Copy log only and Download .txt (Copy in the list copies it
without opening). Each report has its state (Open, Fixed, No fix, No need to fix, Feature request, Ask Claude); several
are set at once by ticking them (the box in the table's head, or Select all shown, ticks all that show), choosing a
state and Set state: `PUT /api/admin/errors { keys, state }` (at most 100, `stats.mjs` `setStates`: one write of
`reports/states.json`), which answers `{ saved, failed }`; the page says how many were set, and those not saved stay
ticked. The selection is kept by report key, through the minute's refresh. A state set on the page is kept for 15 s
over what an answer of the statistics says: an answer asked before the change, or from the other machine inside its
10 s copy of the states, showed the report as it was before (the owner, 12 December 2026). A phone gets each row as a
card.

**How the admin page loads and refreshes (12 December 2026, `docs/research/admin-memory.md`).** The statistics and the
part of the tab that shows are asked for first, the other parts after (their counts in the tabs come a moment later).
Each part has one request at a time: a newer one (Refresh, or after a change) stops the older, and a late answer to an
older request is dropped; one whose answer has not come whole after 45 s (a body that stalls too) is given up, so
the next refresh asks again. Each minute, while the tab is in view, the page asks for the statistics and the members
again, unless the last answer is still on its way. `/api/admin/stats` names its version (`ETag`: a hash of everything
but the time of the answer) and answers 304 to a page that has it; the lists of the admin page go out packed (gzip) to
a browser that takes it. Only the tab that shows is drawn; another tab whose data changed is drawn when it opens. In
People, Error reports and Members a row is kept under its key (the person's id, the report's key, the membership's):
a row that says what it said keeps its elements, with what the admin typed, chose or selected in it. A tab opened by a
click starts at its top; Back and Forward return to a tab where it was left; an address of no tab opens Overview.
On the server the accounts, gifts, links, prizes and memberships come from the store's lists (`cloud.mjs` `snapshot`:
one request for each 1000 objects names each record's version, and only a new or changed record is read), and every
account's level is worked out from them by `planOf` itself (`plansOf`: the list's records are its reads for that
answer only, never the minute's memory that sign-in and the players' levels read), so the lists are as fresh as a read
of each record. Before: some seven reads an account at each request, 55 s for 2,000 accounts, each minute. Tests:
`test/adminlists.test.js`, early-check.mjs ("The admin page: its tabs, its refresh, and a slow server").
It is open to the Google accounts of `CM_ADMIN_EMAILS` (comma separated, signed in on the game's page) and to a request
with `Authorization: Bearer <CM_ADMIN_TOKEN>` (16 characters or more). **Support token**: `CM_SUPPORT_TOKEN` (16 characters or more, not the admin
token) reads the error reports and sets their state, nothing else, for a developer's session (Claude Code) to investigate
them: `GET /api/admin/errors` (the list, newest first: at, id, message, browser, engine, key, state; `?state=` only
those in a state, `?limit=` 1 to 200 of them), `GET /api/admin/report?key=` (one report: its log, note and a link to a sent
save for an hour; `&tail=` only the log's last lines, with `logLines` its whole count), `GET /api/admin/report-save?key=` (the
save of an error report, for one the player did not send a save with: the cloud save of the report's own account that the
report names (`play`: the name of the save in play, which the page adds to each automatic report of a signed-in player, stats.js; a plain save name
or nothing, stats.mjs), else the one that account saved last at or before the report; as gzip, its name in `X-Save-Name`
(URI-encoded), its time in `X-Saved` and which of the two in `X-Save-Chosen` (`named`, `before`); only the key counts, so
no other account's save and no list is reachable; 404 for a report of a browser without an account or with no such save;
each use is logged with the key, the file and the time, no email; the owner's ruling of 7 December 2026, for the cup crash
yf65ge, and the save's name in reports; web/test/reportsave.test.js, statspage.test.js; a report the player sent answers 404:
the player chose what goes with it, its `saveUrl`; only an account's report names its save, privacy.html says so). **A save
fetched this way** stays in the developer session's scratchpad, is never committed or copied anywhere else, and is deleted
when the investigation ends; the deletion is noted in the report's investigation doc (docs/research/) or, with none, in
the message that closes the investigation, before the report's state is set (privacy.html: "the developer's copy is
deleted afterwards") and `PUT /api/admin/errors`
`{ key, state }`. Any other admin route answers 403 to it. **A report's state**: open (until someone sets another), fixed,
nofix (no fix), notneeded (no need to fix) feature (a feature request, not an error) or claude (Ask Claude: for a developer's session to look into; the
others it leaves alone), in `reports/states.json` with who set it and when (a change is refused, 503, when that file cannot be read, rather than
write over it; a state goes with its report after 90 days); the Errors tab has a
State select on each row and shows the open ones first (its chips: Open, Fixed, No fix, No need to fix, Feature request, Ask Claude, Any state), and the
tab's count and the Overview count open reports only. Set it with
`fly secrets set CM_SUPPORT_TOKEN=...`; unset, there is none. Such an account has an Admin panel button in
its Account dialog (`/api/me` says `admin`), which opens `/admin` in a tab of its own, so the game goes on. The people
table's Cloud Saves column shows each account's plan (free, paid until a day, given by an admin, or given by the
server list) and gives Cloud Saves to an account, or takes a gift back (`POST /api/admin/cloud`, Cloud saves below). Settings, Options turns them off for a browser
(localStorage `cm0102-stats` = `off`). `CM_STATS=optout`: on until the player turns them off, with no question (not for
players in the EU, whose consent rules want the question); `CM_STATS=off`: none. Without a bucket they stay in memory only. The privacy page says what is collected.

**Send to the developer (`report.js`).** The error box, a message of Saved games that says something went wrong (a
refused upload, a download that failed), and Help (Something wrong?) have Send to the developer. After a refused upload
the dialog offers the refused files first, so the file that did not load goes as it is (an empty one too). It is a dialog
with the error, a note the player may write, and a choice of saved game, preset to the save in play (the last one the
game read from past its 262 KB header, which a load does and the Load Game list does not, or the last one it wrote);
with none in play it is No save, so a save goes only when the player picks one. Send posts the note, the error and the last 2,000 lines of the engine log (`/api/report/send`); the server
keeps it as a report file marked as sent, with no need of the statistics' consent, since the player sends it. The log
goes first, so it arrives even when the save does not. The save then goes packed with gzip in the browser, straight to
the bucket with a link the server signs for its packed size (`/api/report/save`, then `/api/report/save-done`, which
checks it is there), as `reports/<day>/<time>-<random>.sav.gz` beside the report. Only the page that sent the report can
add its save (a token in the report file, gone once the save is there). When the bucket does not let the page in (its
CORS rules missing or wrong: on the live site the first try failed so, "the connection to the store failed", where Cloud
Saves had gone through the server unnoticed), the page sends the packed save through the server instead
(`/api/report/save-body`), and the engine log says why. The server writes it to a file on its disk with its sha256
and streams it to the store (`s3.putFile`), so a large save (a player's was 446 MB, more than 150 MB packed, which
the server once held in memory and refused) needs no memory; at most two such files at once. A server without
a bucket takes the log only, and the dialog says to send the save another way. When the save did not go (the server
busy, the store failing), Send the save again sends it to the same report. The page cuts each log line to the 400
characters the server keeps, so a log of long lines still fits. A save may be 400 MB packed straight to the bucket; a
machine takes 200 reports, 40 saves and 4 GB a day, and the server checks a save it takes itself (its report, token
and announced size) before it reads a byte of it. The
admin page marks such a report "Sent by the player", shows the note and the save, and Download the save gets it from
the bucket (a link for an hour) and unpacks it under its own name. Reports and saves go after 90 days.

**Answers to reports (`answers.js`, `stats.mjs` `setAnswer`; 8 December 2026).** The admin page's Errors tab has an
Answer button on each report: the text (2000 characters at most, English as written, no personal data: the box says
so) goes to `reports/answers.json`, by the id the report itself carries (`g:<sub>` for an account, `a:<uuid>` for a
browser); a report with no id (`a:unknown`) can't be answered. `PUT /api/admin/report-answer { key, text }` (an empty
text takes it away) is the admin's only: the admin page (`x-cm`, same site) or the admin token, not the support token.
The page asks `GET /api/report/answers` at its start and at each change of account: the signed-in account's answers by
its session, and this browser's by its id (`?anon=`, sent only when the statistics are allowed, as the reports). An
answer not seen yet gives a toast once a visit and the dot on Help's button; Help lists the answers (as text, never
HTML), and opening Help marks them seen (`POST /api/report/answers/seen`, the page's own ids only). A new text is unseen
again. At most 20 answers an id, the newest; they go after 90 days with the reports, and an account's go when it is
deleted. The log names the report, never the text or the player. Support for every player, not an early-access feature.

**A notice of each report (`notify.mjs`).** With `CM_REPORT_WEBHOOK` set (web/deploy/README.md), each sent report gives
the developer one short message on a Discord, Slack or Telegram webhook: the game's error, the browser, whether there
is a note, the save's name and size, and a link to the admin page (`CM_SITE_URL`, or the app's address on Fly; never the
request's Host, which a sender could set). The note, the log and the save stay on the server. The message waits up to
90 seconds for the save, so a report is one message, and at the end of the wait it reads the report file, so a save that
reached the other machine counts. At most 30 a day, then one that says more came.

**Tactics (`tactics.js`).** The game keeps a player's tactics as it does on a PC: Tactics, Save As on the tactics screen
writes `<name>.tct` in the folder `tactics` of the user folder, and Tactics, Load lists that folder. A saved game
keeps the tactics folder of the computer where the game began (`E:\tactics` from the Bosman Edition on a PC,
`C:\Program Files (x86)\Championship Manager 01-02\tactics` from the original): the engine takes such a path as the
game folder's `tactics` (`src/recomp_rt/win/tactics_path.h`, in `win_host_path`), so an uploaded save saves its tactics
here too (before, Save As said "could not be saved", or wrote where Saved games does not look). Saved games has a
Tactics section to download them, upload others (from the PC game or a friend; several at once) and delete them, and
Download all takes them too (`tactics/` in the zip). An upload must be a tactic of the game: a version word of
0x98EC54 to 0x98EC5E at offset 0, in either byte order (big-endian when the file ends with 0xF1FFFFF1, as the loader
0x5b5d10 reads it). The presets that ship in `Data` (`*.pct`) store the version plus 0x075BCD15 and differ in nothing
else from the same tactic saved by the game; the tactics screen's Load refuses such a file ("Unable To Load"), so an
upload of one, as a `.pct` or a `.tct`, is stored with the plain version and as `.tct`, and then loads. They stay in the
browser's storage with the rest of the user folder, and with Cloud Saves they go to every device of the account
(Cloud saves, below).

## Cloud saves

Cloud Saves are one of the two parts of **Membership**, the paid plan (the other is the Scout, "The Scout"): a member
has both; the account record's flag stays `cloud`, and the settings below keep their names. Players can sign in with
Google. An account with cloud saves keeps its saved games in the cloud as well as in the
browser: a save made on one computer or iPad is there when the game starts on another. Without an account, or on an
account without cloud saves, nothing changes: the saves stay in the browser, and Saved games downloads and uploads
them as files.

**How it works.** The server (`cloud.mjs`) runs the Google sign-in (the authorization code flow, with PKCE) and keeps a
signed cookie; no script of Google's runs on the page. The saves go to an S3 store (Tigris on Fly.io, `s3.mjs`),
gzip-compressed, under the account's Google id. The page (`account.js`):

- Before the game starts, the saves made elsewhere come into the user folder, so Load Game lists them. A slow
  connection gets a "Start without them" button after 5 seconds.
- After each save, the new or changed save goes up ("Saved to the cloud"). With no connection it goes up later. A
  large save (100 MB and more) that went up less than 10 minutes ago waits ("Goes up soon" in Saved games) and goes at
  the next minute's try once that time is past, or at once when the tab is left (hidden): a player who saves a game of
  690 MB every few game days would otherwise send about 300 MB packed at each save, and the other saves would wait
  behind it (`BIG_SAVE`, `BIG_EVERY_MS` in `account.js`). Its first upload goes at once. On an iPhone, an iPad or an
  Android phone a large save does not wait (`holdBig: false`): they stop a page seconds after it is left, too soon for
  a large upload, so the save stayed here and the other device played the older copy.
- While the last version of a save is only in this browser (on its way, waiting its time, or not taken), the bar's one
  cloud note (`#cloud-status`, `loader.js` `drawCloudBar`; the owner, 16 December 2026, "one place": it replaced three
  buttons) says "Not in the cloud yet" (after 4 seconds; its title names the saves, its click opens Saved games, whose
  `#saves-behind` line says it too; with the cloud full,
  only new versions of saves it holds), so a player does not go on with an older copy on another device (`loader.js`
  `drawBehind`). A page that comes back into view sends what is behind at once, not at the next minute; on an iPhone,
  an iPad or an Android phone (leaving stopped its upload) a message also says it is not in the cloud yet.
- When a tab is left or closed (`pagehide`, or hidden) while a save is not in the cloud yet, the page leaves a note
  of it on the server with a keepalive request (`account.js` `leaveNotes`, `POST /api/saves/<name>?unsent`: the save's
  name, the time of its version, this device's id and name, no save bytes; once per version, and again at the next hide when the server did not take it). The store keeps one per
  save and device (`unsent/<account>/<name>.<device>.json`). The account's other devices get the notes in the saves
  list (`unsent`) and show one quiet warning, in the bar's cloud note ("On another device", its title the whole sentence, its click
  opens Saved games) and at the head of Saved games: "<save> on <device> isn't in the cloud yet. Open the game there to
  finish uploading it." It asks nothing and blocks nothing; "newer replaces older" is unchanged. A note goes when that
  version or a newer one reaches the cloud (an upload through the server or straight clears it; the list drops one the
  cloud has caught up with) and 14 days after it was left (`cloud.mjs` `NOTE_DAYS`). An account keeps `maxSaves * 4`
  notes at most: one more is refused (507), and a list reads no more than that. A device's name is its kind and
  browser from the user agent ("iPhone (Safari)", `deviceName`); its id is kept in the browser's storage
  (`cm-device`), so a device never sees its own notes. Notes are left, and the warning shown, for every account with
  Cloud Saves: not early access (the owner's choice, 6 December 2026). Tests: `test/cloudnote.test.js` (two devices against the server), `cloud.test.js`
  (the notes on the server), cloud-check.mjs (the bar, Saved games).
- The tactics of the folder tactics go too (`tacticsync.js`, `/api/tactics`): the cloud keeps one record per account
  (at most 200 tactics, 1.5 KB each), and a sync at the start, after an upload or a delete in Saved games, and each
  minute when the folder changed merges it with the folder, per name the newest wins (a file's time, or the time it was
  deleted in Saved games, so a deletion reaches the other devices). It goes up over the version it read; when another
  device wrote meanwhile, it reads and merges again. settings.txt stays on each device: it holds what suits that
  device (the picture size, the window).
- A save changed on two devices since they last synced: when the one in this browser is the newer (its time against
  the time the cloud's was saved), it goes up over the cloud's and nothing comes down; the store keeps the cloud's
  earlier versions (the bucket's snapshots). When the cloud's is the newer, both are kept, nothing is lost: the other
  device's version as "<name> (other device).sav", in both places. A player asked for it (21 November 2026): "if the
  browser's version is newer than the cloud's, use it and update the cloud".
- A cloud copy that this device sent itself is not a change made elsewhere. An upload can go through after its tab
  closed (a large save goes when the tab is left), and the page then never recorded the cloud's new etag: the next start
  took the copy for another device's and brought it down as "(other device)", at every reload (an iPhone, 21 November
  2026). The page now keeps the version it sends before it sends it (`sending` in the sync's state), and a copy whose
  length and save time, to the millisecond, are those of the file here or of that version is this device's own
  (`planSync`): nothing moves, or the newer save here goes up over it. The engine log says why each save moves
  (`page: cloud saves: <name>: up (changed here)`).
- Each save goes up with its fingerprint, the SHA-256 of its bytes (metadata `sha256` beside `raw-size` and `saved`;
  `X-Save-SHA256` through the server, `sha256` in a direct put), worked out in a worker while the save is packed
  (`sha256.js`: `crypto.subtle` wants the whole file in memory). Two versions with fingerprints are the same save
  exactly when the fingerprints agree, whatever their times: a save sent again, or the same bytes saved on two devices,
  is never kept twice, and other bytes with the same length and time are never taken for the same. A local version's
  fingerprint is worked out only when a decision needs it (the cloud's changed and has the same length) and kept in the
  sync's state (`prints`). Cloud saves sent before December 2026 have none: the length and time decide, as before.
- A download straight from the store is pinned to the version its link names: the GET carries `If-Match` with the
  link's ETag, so a version another device sent between the link and the GET is refused (412), and a new link is asked
  for (at most 3 times, `direct.js` `downDirect`); a store that ignores `If-Match` is caught by the ETag it answers
  with. The bytes kept are always those of the ETag and fingerprint recorded. Through the server, one GET gives the
  bytes, the ETag and the fingerprint together (`cloud.mjs` `getSave`). `If-Match` makes the browser ask the store
  first (a CORS preflight): the bucket's rule allows every header (`*`, set by the server or in the console); a rule
  that did not would send the downloads through the server for that visit.
- A sync cut while it keeps a save twice (the other device's version came down, an upload did not finish) makes no
  second copy at the next sync: the cloud's version, kept here already as "(other device)", is no longer a change to
  bring in, and the save here goes up over it; the kept copy goes up at the next sync if its own upload was cut. Each
  cut sync used to make one more "(other device) (2)" (`docs/research/2026-12-06-cloud-save-copies.md`).
- While the game runs, a save in the browser is never replaced from the cloud; only new ones come in.
- Saved games shows where each save is, and Remove takes one out of the cloud (it stays in the browser).
- Account has Sign out and Delete account (the account and all its cloud saves, its statistics, share links, own
  background pictures and draw entry). `/privacy` says what is kept. A session counts only while its account record is
  there (`cloud.mjs` `liveSession`; every sign-in writes the record, so a sign-in whose record is not written fails): a
  cookie kept on another device after the deletion is signed out at its next `/api/me`, and the routes that write for
  an account (Cloud Saves, options, share links, own pictures, the draw, reports) take it as no one. A share written
  while its account is deleted checks the account again after its writes and goes (`shares.mjs` `hasAccount`).
  The statistics, share links and draw entry are forgotten each on its own (`server.mjs` `forgetAccount`): one that
  fails is tried again after 5 s, 1 min and 10 min, and kept in `forget/<sub>.json` until done, so the next start of
  the server takes it up again (`forgetLeftovers`). Each deletion's cleanup has a generation of its own (in the
  record): a sign-in that would make the account again finishes what is left first (`finishPending`, through
  `cloud.mjs` `beforeAccountCreated`; while a step still fails the sign-in fails, "try again"), and an older retry or
  restart then stops, so it never removes the new account's data. The account's own record is checked too: once
  `accounts/<id>.json` is there, no retry round starts, no record of what is left is written back (a round of the other
  machine that ends after the sign-in), and a start drops such a record unrun.

**Gifts and another bucket.** Cloud Saves an admin gives are a file of their own (`grants/<id>.json`), which only Give
and Take back write; the admin page and `/api/me` read the store, not the server's minute-long copy, so both machines
agree at once (the admin page's People by the store's list of the gifts, which names each one's version: `plansOf`). The store has an id (`meta/store.json`, made at the first start on a bucket) that the lists name: when
the server is pointed at another bucket (`BUCKET_NAME` or its key changed), each page sends its saves and data sets to
it again instead of showing them as Only here. Gifts, accounts and statistics are files of the bucket too, so another
bucket starts without them.

**Straight to the store (`direct.js`, `cloud.mjs` "direct").** A save or a data set goes from the browser to Tigris and
back without passing the server's machine. The server checks the plan, the name, the size, the version (409) and the
count (507), then signs a link for 15 minutes (`s3.presign`, Signature Version 4 in the query: the length and the
headers are signed). The page sends the file to `incoming/<account>/…`; the server then reads its start (a save's
header; a data set's zip is read whole, 48 MB at most), checks it, and copies it to its place on the store (the bytes do
not come to the server); a file that fails the check is deleted and never replaces the save before it. A download is a
link too. At the start the server sets the bucket's CORS rules for the site's origins (`CM_PUBLIC_URL` and
`https://<FLY_APP_NAME>.fly.dev`, or `CM_CORS_ORIGINS`); the log then says `saves and data sets go straight between the
browser and the store`. `CM_DIRECT=on` skips the setting, for rules set in the store's console (`web/deploy/README.md`, "Straight to Tigris":
the key of `fly storage create` may not set them). When the store takes no rules, with `CM_DIRECT=off`, or when the
store does not answer a page
(the page's log says `did not answer this page directly`), the files go through the server as before. Uploads left in
`incoming/` go after a day.

**Who has cloud saves.** The accounts in `CM_CLOUD_USERS`, every account with `CM_CLOUD_FOR=everyone`, and the
Google emails with a running Buy Me a Coffee membership of a level that gives them (`members/<sha256 of the
email>.json`, Payments, below), the accounts whose record in the store (`accounts/<id>.json`) says `"plan": "cloud"`
until `planUntil`: you set that by hand in the Tigris console. And the accounts an admin gave Cloud
Saves on the admin page (Give, in the Cloud Saves column of People): the record then holds `"given": { by, at }`, a
field of its own, and Take back removes it. A gift is as good as a payment: the
player's Account dialog says "Given to this account", from the page's next load.

**What players see.** The start box of a first visit, the Account dialog and Saved games show the two plans: Free
(the whole game, saves in the browser, download and upload) and Cloud Saves (`CM_PRICE`, "$5 a month"), with the
links to `/pricing`, `/terms`, `/refunds` and `/privacy`. Signing in alone changes nothing; it is how cloud saves
know their account. A signed-in account without Cloud Saves gets the "Become a member · $5 a month" button and the
email to join with; the button opens the membership page of Buy Me a Coffee in another tab (the game keeps running).
The page then asks the server every 5 seconds for 20 minutes, and at once when the player comes back to its tab, and
turns Cloud Saves on by itself once Buy Me a Coffee's webhook has come; the running game's saves go up. A member has a
Your membership button (Buy Me a Coffee: change, pause, cancel); a member of a level without Cloud Saves is told so.
After the first save in a browser, a
player without Cloud Saves gets one message about them.

**Payments (Buy Me a Coffee).** Cloud Saves are sold as a membership on Buy Me a Coffee, paid by the month or by the year. Its webhook
(`/api/coffee/webhook`, signed: `x-signature-sha256` is the hex HMAC-SHA256 of the body with the webhook's signing
secret, `billing.mjs`) names the supporter's email; the server keeps the membership by that email
(`members/<sha256 of the email>.json`: the email, the membership's id, level, state and the end of its period; no
name, no amount), so a player may join before signing in. Delete account keeps that record while the membership still runs (a
cancel for the period's end), so signing in again gives the level back at once, with no second welcome; one that is
over goes with the account, removed only at the version read (as the sweep below), and a record that changed
meanwhile is read and checked again: a renewal that makes it renew again stops the deletion with "Cancel your Buy Me a
Coffee membership first", and nothing of the account goes (`test/deleteetag.test.js`). A record that cannot be read,
or a removal that fails, answers 503 "try again in a minute" and deletes nothing (review C57). A record that is over and whose
email no account has is removed by a sweep, each 6 hours
(`cloud.mjs` `sweepMembers`; privacy page, "Deleting your data"; tests `test/memberdelete.test.js`). The sweep removes
only the version it read, so a renewal that Buy Me a Coffee writes meanwhile stays: a DELETE with If-Match on its ETag
where the store honours that, else a conditional PUT that blanks the record (`{ on, swept }`, nothing of the member)
and keeps the key; a blank is removed a day later, by the sweep, only if a second read finds that very blank (review
C58). The server finds out which at its first sweep, on a scratch key, and says so in the log ("the store
honours If-Match on DELETE" or "does not"). Tigris documents If-Match on PutObject; for a DELETE its docs say only
that a failed condition answers 412 (`test/membersweep.test.js`). The account whose Google email is that email has Cloud
Saves while the membership runs: an active one to the end of its period plus three days (for the renewal's webhook),
one canceled for the period's end until then, a paused or canceled one none. Its level counts as a site level
(`CM_LEVELS`, "Levels and early access" below): Squad Player and up have Cloud Saves. An older event of the same membership than the last one (a retry) changes nothing; a test
event of the dashboard (`live_mode` false) is only logged. A player who joined with another email: give Cloud Saves on
the admin page. An account with a running membership cannot be deleted until it is canceled. In Buy Me a Coffee:

1. Memberships: turn them on and make the levels (for example Supporter, Squad Player, Club Legend); the monthly price
   of the Squad Player level goes in `CM_PRICE`.
2. Integrations, Webhooks: a webhook `https://<your-app>.fly.dev/api/coffee/webhook` with the events
   `membership.started`, `membership.updated`, `membership.cancelled` and `membership.paused`. Keep its signing secret.
   Send test event: `fly logs` shows `Buy Me a Coffee test event …: the signature holds`.
3. The settings below (`BMC_*`, `CM_COFFEE_URL`, `CM_SELLER`, `CM_CONTACT`).

**Paddle** was the first way to pay, and was removed on 7 December 2026: no one had a subscription through it. Its
route, webhook, checkout and settings are gone; Buy Me a Coffee is the one way to pay.

**Set it up** (once). It is off until all of these are set; the server says at the start which ones are missing.

1. Google: in [console.cloud.google.com](https://console.cloud.google.com), make a project. Google Auth Platform,
   Branding: the app name, a support email, and the privacy page `https://<your-app>.fly.dev/privacy`. Audience:
   External, then Publish app (while it is "Testing", only the test users you list can sign in). Clients, Create
   client: Web application, with the Authorized redirect URIs `https://<your-app>.fly.dev/auth/google/callback` and,
   to try it on your computer, `http://127.0.0.1:8080/auth/google/callback`. Keep the client id and the client secret.
   The app asks only for the basic scopes (openid, email, profile), which need no review by Google.
2. Tigris: a private bucket and an access key for it. On Fly, `fly storage create` in `web/deploy/stage` makes both and
   sets `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` and `BUCKET_NAME` on the app.
   With a key of your own Tigris account, set those five yourself (`fly secrets set`, below); `AWS_ENDPOINT_URL_S3` is
   `https://t3.storage.dev` (or `https://fly.storage.tigris.dev`), `AWS_REGION` is `auto`.
3. The rest, as Fly secrets (`web/deploy/README.md`, "Accounts and cloud saves"), or as variables for a local server:

| Variable | |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | the client of step 1 |
| `CM_SESSION_SECRET` | 32 characters or more, random (`openssl rand -base64 48`): seals the cookies. A new one signs everyone out |
| `CM_PUBLIC_URL` | the site's address, `https://<your-app>.fly.dev` (default: the address the browser used); `www.` of it goes on to it |
| `RESEND_API_KEY` | the key of Resend (resend.com): the draw's emails ("The monthly draw"); unset: none sent |
| `CM_MAIL_FROM` | the sender of the emails (default `CM 01/02 Web <draw@cm0102.app>`; its domain verified at Resend) |
| `CM_CLOUD_GRACE_FROM` | the day the two weeks after Cloud Saves end start, YYYY-MM-DD (default 2026-12-29; the terms name it); `CM_CLOUD_GRACE=off`: no deletion |
| `CM_DRAW_FIRST` | the first month the draw draws, YYYY-MM (default 2026-11, drawn on 1 December 2026); `CM_DRAW=off`: no draw |
| `CM_MOVE_DATE` | the first day of the move to a new address, YYYY-MM-DD ("The move to a new address"); unset: no move |
| `CM_MOVE_TO` | the new address of the move (default `CM_PUBLIC_URL`) |
| `CM_MOVE_OLD` | the old addresses, comma separated (default `https://<FLY_APP_NAME>.fly.dev`) |
| `CM_MOVE_STOPS_MONTHS` | months the old address runs the game (and Cloud Saves) from `CM_MOVE_DATE`, then only the move card (default 3) |
| `CM_MOVE_ENDS_MONTHS` | months after which the old address sends visitors on (301; default 5; `none`: never; never before the stop) |
| `CM_CLOUD_USERS` | emails with cloud saves, comma-separated |
| `CM_CLOUD_FOR` | `everyone`: every signed-in account has cloud saves |
| `CM_PRICE` | the monthly price of the Squad Player level on Buy Me a Coffee, which the page and the pricing page name (default `$5 a month`). No page names another level's price, and the terms name no amount: each level's price is its own there |
| `CM_SELLER`, `CM_CONTACT` | your name and contact email, on the terms, refund, privacy and pricing pages; the name also ends the footer "Made with ♥ by …" of those pages and of the game's page (a strip under the game; not in full screen or on a short screen) |
| `CM_YOUTUBE_URL` | the YouTube channel of the how-to videos (an `https` address of youtube.com or youtu.be): "Video guides" in the game page's footer and a line in Help |
| `CM_UPGRADE_URL` | without Buy Me a Coffee: where "Get Cloud Saves" leads |
| `BMC_WEBHOOK_SECRET` | the signing secret of the Buy Me a Coffee webhook; with it (and a membership page) Cloud Saves are sold as a membership |
| `BMC_MEMBERSHIP_URL` | the membership page (`https://`); default `CM_COFFEE_URL` + `/membership` |
| `CM_LEVELS` | the Buy Me a Coffee level names (or ids), lowest first, comma separated, any case: the first is Supporter, the second Squad Player, any later one Club Legend (default `Supporter,Squad Player,Club Legend`); a level not in it counts as Supporter |
| `BMC_CLOUD_LEVELS` | the older setting, read only without `CM_LEVELS`: its levels are Squad Player, any other Supporter (the log says `CM_LEVELS` replaces it) |
| `CM_CLOUD_MAX_SAVES` | the most saves an account keeps in the cloud (default 30) |
| `CM_CLOUD_MAX_SETS` | the most data sets an account keeps in the cloud (default 5) |
| `CM_DIRECT` | `off`: saves and data sets go through the server, not straight to the store; `on`: straight, with the bucket's CORS rules set in the store's console (the server does not set them) |
| `CM_CORS_ORIGINS` | the addresses the bucket's CORS rules let in, comma separated (default `CM_PUBLIC_URL` and the fly.dev address) |
| `CM_UPLOAD_BUDGET_MB` | the data set uploads the server holds in memory at once, through the server (default 160) |
| `CM_CLOUD_MAX_PACKED_MB`, `CM_CLOUD_MAX_RAW_MB` | what one cloud save may be, compressed and as it is (default 400 and 1024) |

A good start prints `accounts and cloud saves: on`. Each save is gzip-compressed by the browser; the server checks that
it is a saved game of CM 01/02 (400 MB compressed at most, 1 GB as it is; `CM_CLOUD_MAX_PACKED_MB` and
`CM_CLOUD_MAX_RAW_MB` set others) before it stores it. A save that comes through the server goes to a file on its
disk (`spool.mjs`), is checked from there and streamed to the store, so the machine's memory holds none of it (at
most two of the largest on disk at once; a third waits for the next sync). The limits were 64 MB and 256 MB while the
server held each upload in memory; long careers make larger saves (a player's was 446 MB). The saves list tells
the page both limits (`maxPacked`, `maxRaw`), so a larger save is not sent at all: it stays in the browser, Saved games
says "Too large for the cloud", a message says so once, and the sync goes on with the other saves. It goes again only
when it changes. Before (a player's log, 15 November 2026: "Hertha BSC 2011-12-11.sav up: HTTP 413"), the 413 stopped
the whole sync, so the saves after it never went up, and the failed sync packed and sent that save again each minute.

## Edit a saved game

Saved games has **Edit in Squad Hub** in the ⋯ menu of each save (the row: Play, Season review, Download, ⋯; the
menu holds Edit in Squad Hub and Delete, last and in red; the Databases tab's rows have the same menu). It opens the save editor (`editor.js`, `savedit.js`) in **Squad Hub**,
the page's name for the Editor since it also shows and scouts players (its bar button, its title and Help; once a save
is open, the title is the save's name and Players and Scout are its tabs):

- Search a player by name or club; the best players come first.
- Change current and potential ability, date of birth, the twelve position ratings, the 31 attributes the game shows
  (Technical, Mental, Physical, Goalkeeping, with Determination) and the hidden ones (Consistency, Important Matches,
  Injury Proneness, the feet, One On Ones and others). A change counts as soon as its field is left (Tab, Enter or a
  tap elsewhere), with no Apply to find at the end of the form; **Undo changes** beside the name puts the player back
  as he was shown, and **Save the game file**, shown once there is a change, writes them. A new player of a data set
  has **Add this player** and **Clear** beside his name instead.
- In a saved game, also what the GK Save Game Editor changes of a player (`savedit.js` `readMore`, `writeMore`;
  docs/research/2026-11-26-player-editor-fields.md): Player details (nationality, second nationality, caps,
  international goals, transfer value, club first-team and reserve squads; the national squads and the European
  registration shown, as the game sets them), Reputation and morale (home, current and world reputation, morale),
  Preferences (`preferences.dat`, the staff row's +0x65: three favourite and three disliked players or staff, and of
  clubs; a box offers the names that match), Personality (Adaptability, Ambition, Loyalty, Pressure, Professionalism,
  Sportsmanship, Temperament: staff +0x56..),
  and Contract (`contract.dat`: weekly wage, squad number, start and end, goal, assist and clean-sheet bonuses, the
  release fee and the five release clauses, transfer listed by club or by request, listed for loan, squad status).
  Also, as GK's other tabs (docs/research/2026-11-26-condition-retirement-fields.md): the playing condition (`injury.dat`:
  a percentage is full fitness and that match condition; Exhausted or Lacking match practice, words the game works
  out from fatigue, set its fatigue), the retirement state shown (general.dat's staff state; not changed: retire.dat
  would change length), Leaving on a Bosman, the release clauses' active state, played and missed in a row, the
  grievances (contract +0x45) and those about the club (+0x40) bit by bit, and an existing loan (the staff state's
  loan contract: wage share, dates, cup matches, against the parent club, status). These members are read when a
  form first opens (`SaveGame.loadMore`), not when the save does, so a large save opens as quickly as before.
  Only what changed is written; the wage and the contract end go to the contract and to the staff row's copies; a new
  nationality takes the player out of his national team. The game moves morale, reputations, value and squad
  numbers itself as the season goes on. A member's; a feature of `features.js` (`player-details`): Club Legends first.
- A saved game's player (for a member) and a member of staff are shown in tabs, as the GK Save Game Editor's: a
  player's Details, Attributes, Personality, Contract, Unhappiness and Loan; a member of staff's Attributes, Details,
  Personality, Contract and Unhappiness (a tab only when it has something). The tab chosen last stays chosen from
  one player (or member of staff) to the next. Every form of Squad Hub (players, staff, clubs) uses one field system
  (index.html, "The fields"): a field is its words and its control in a row, the control's width says its kind (a
  1–20 rating, money, a date, a choice), and ticks are a group of their own, the box before its words. Money shows
  with the language's separators and is plain digits, all selected, while it is typed in; a tick row is 44px high on
  a touch screen. The 1–20 colours are tokens (`--band-*`), which Red for the best sets anew. Another tab of Squad
  Hub (Players, Scout, Staff, Clubs) empties the right-hand panel. Under a player's + Shortlist and + Scout, a line
  says whose they are ("For Klaus Kastelmann"); with two or more human managers it is a choice of them, the same
  choice as the Scout's Manager list (kept for the save).
- The values are coloured on the game's 1–20 scale (low, middling, good, high; a position only where he plays): green
  for the best, or, by the viewer's choice above the attributes (kept in the browser; `features.js` `attribute-colours`,
  Club Legends first), red for the best with the low end grey. The same choice colours the game's own attribute numbers:
  Settings, Options has it as Colours (`gamecolours.js`, `features.js` `game-colours`, Club Legends first; a player who has it not
  yet sees the locked line there), and the page gives it to the game at each start and each change
  (`rt_web_attribute_scheme`, `src/recomp_rt/win/columns.c`: the running game only, settings.txt is not written). In
  the game red for the best turns the bands round, 16 to 20 red and 1 to 5 bright green, from the next screen it opens;
  the desktop builds have it as `attribute_scheme` in settings.txt and as Best attributes on the Squads tab of the
  options box. And
  the attribute groups stand side by side on a computer, as on the game's profile screen. On a phone the head is one
  line (the file's name, Save, Close) and a player's form has one way back, to the list.
- The numbers are those of the game's player profile. The game keeps 18 attributes relative to current ability (the
  technical ones, Anticipation, Decisions, Positioning): the editor turns them into the right bytes, and keeps them
  when the ability changes. A rating that the game cannot show with that ability (Heading 3 at ability 195, for
  example) gets the nearest one, and the editor says so.
- The save is written under its own name, so Load Game lists it; the file as it was goes to `backups/` as "<name>
  (before edit).sav" (Saved games, Older copies). With Cloud Saves on, the edited save goes up as any other save.
- With the vault (Where the saves live), a large save is not read whole: the editor reads the save's header and the
  nine tables it edits (a few MB) from the browser's storage, and writes the new file as a Blob of the parts it did not
  change (slices of the old file, which the browser copies on disk) and the tables it changed. The older copy is a copy
  of the save's record (`vault.copy`), so it is not read either, and the save keeps its name all the while (when it was
  renamed away first, a cloud sync in between could bring the cloud's version back over the edit). Before, a save of
  690 MB was read whole and written whole, three copies in the tab's memory. Without the vault (the Asyncify engine)
  the save is in memory anyway, and the editor copies it as before.
- If the save is loaded in the running game, save the changes in the editor and then load the save again: the game
  keeps its own copy until it loads.

Contracts, clubs, names and reputations are not edited, and a saved game gets no new players. The facts, with the
game's code addresses: `docs/research/2026-11-10-save-editor.md`.

## Levels and early access

Every account has a level (`levels.mjs`), each with everything below it: **Free** (what everyone gets), **Supporter**
(the same, as a thank-you), **Squad Player** (Membership: Cloud Saves and the full Scout) and **Club Legend** (Squad
Player, and early access). A player with no account is Free. The level is the highest of: the running Buy Me a Coffee
membership of the account's email (its level through `CM_LEVELS`), a gift of the
admin page (Squad Player or Club Legend; `grants/<id>.json`, one kept before levels is Squad Player), the server's
lists (`CM_CLOUD_FOR`, `CM_CLOUD_USERS`, a plan set by hand: Squad Player) and being an admin (Club Legend, so the
admin sees what Club Legends see). `/api/me` says `user.level` (`free`, `supporter`, `squad`, `legend`); `user.cloud`
is Squad Player and up. The account dialog names the level. The admin page's People shows it and where it comes from
(paid, gift, admin, server list), with Give Squad Player, Give Club Legend and Take back; Members shows the level each
membership counts as; Overview splits the members by level.

**Early access** (`early.mjs`, `early.js`): a new feature or a new Library database is for Club Legends only until its
day, then for everyone under its usual rules. A day is a calendar day and opens at its 00:00 UTC. Until then everyone
else sees the thing dimmed where it would be, with "Club Legends have it now · everyone from {date}", Sign in (signed
out) and Become a Club Legend (the membership page); a Club Legend sees an **Early access** badge. `/api/me` says
`early: { legend, features: { key: day } }` (only what is still early) to everyone, a server with no accounts too.

- **A Library database**: the admin page's library form has "Club Legends only until", 14 days ahead by default, empty
  for everyone at once. Until that day `/api/library` lists it with `early` and, for a player below Club Legend,
  `locked`; its zip and its download link answer 403 with the day. Its picture stays public.
- **A feature of the page**: building one adds its line to `web/features.js` (`{ key, name }`), and its entry point asks
  `earlyState(account.me, key)` (`early.js`): `open`, `early` (draw `badgeHtml()` beside it) or `locked` (draw
  `lockedHtml(day, { signedIn, offer })` in its place). A feature with a route of its own checks the level there too
  (`cloud.planOf(user).level === 'legend'` while `isEarly(day)`); one that lives only in the page is gated in the page
  only: early access is a perk, not a secret. The server gives a key it sees for the first time 14 days
  (`early/features.json`), so no feature waits for someone to remember it; a key whose day cannot be read counts as open.
- The admin page's **Early access** tab lists the features and the databases still early with their day: change it
  (Save) or **Open now**; those already open are listed below. The routes: `GET /api/admin/early`, `PUT
  /api/admin/early { key, day | null }`.

## The preview of an update

A Bosman Edition update goes to Club Legends first, on a second site (`https://preview.cm0102.app`, Fly app
`cm0102-web-preview`, `CM_CHANNEL=preview`), for at least a day; the deploy, the promote and the owner's setup are in
`web/deploy/README.md`, "Preview". The server's part is `preview.mjs` (the release of a site, `preview/state.json`), the
page's `preview.js` (features.js `preview`, the Club Legends' for good: `early.js` `legendState`).

A feature the owner gives every player at once (the year story, `year-story`) keeps its line in `features.js` with
`everyone: true`: no day is written for it (`early.mjs` leaves it out, and refuses to set one), it has no gate, and it
has its row in "Features and their checks" as every other key.

- It is also the owner's beta: a preview of the main site's own release is for admins only (preview.mjs `audience`;
  `cloud-deploy.sh --preview --legends / --admins` overrides), and a Club Legend there gets "This is a test version of
  the site, for admins only" (files.json 403 `for: 'admins'`). The main site offers a link only to a newer release
  not deployed `--admins`, decided from its own release (C42); `--legends` on the main site's release is refused. Tests: `test/previewbeta.test.js`, early-check.mjs ("the preview for admins only …").
- The preview's game is for a signed-in Club Legend or admin (`files.json`, `/engine/`, `/game/` answer the others 403
  `{ preview: true, signedIn, main }`, and the page shows its box with Sign in and Back to the main site).
- On the main site, while a preview of a newer release runs (`/api/me` `preview: { url, game, since }`), Settings,
  Account offers a Club Legend Open the preview with the Early access badge; everyone else sees the locked line.
- Each cloud save keeps the release that made it (metadata `game`; `files.json` `game`). The main site's list marks a
  save of a newer release `newer`; the page never brings it into the user folder (Saved games says it stays in the
  cloud), the server never takes a save over it (409 `newer`), and a save of the same name played here is renamed
  "<name> (main site).sav" before the game starts and sent under that name (`account.js` `planSync`, `setAside`). The
  sync's download of a held save is refused too (409 `newer`, review C30), and `down` writes nothing; Saved games has a
  Download beside each held save (`?file=1`, `downloadCloudSave`).
- A tab left open across a promote runs the old engine while the server runs the new release. Each save-sync call of
  the page names the release the page loaded (`x-cm-game`, files.json `game` at the start, fixed for the tab's life;
  `account.js` `createCloudSync({ game })`). For an account with Cloud Saves, `cloud.mjs` answers a call of another
  release, older or newer, with 409 `{ error: 'reload', game, tab }` before any work: the list, an upload, a download,
  a deletion and the direct links. The player's own download to a file (`?file=1`) and the note of a save not in the
  cloud yet (`?unsent`) are no sync and still go. An upload is stamped with the tab's release, which the check makes the
  server's. The page then pauses its sync for the tab's life (`paused`), asks nothing more, and shows **Reload to sync**
  as the bar's cloud note (the most urgent of its three states; while it shows, one click on it reloads, the page asking
  first if the game runs: the owner, 16 December 2026) and the sentence with **Reload** in Saved games (a toast once). Play, save, load, Upload a save and Download
  go on in the browser as before, and nothing here is deleted or replaced; the saves not in the cloud go up at the
  reload's sync. A page from before the header (no `x-cm-game`) counts as `PAGES_BEFORE_RELEASE_HEADER`, 0.8.1, the
  release live when the header came (7 December 2026): it syncs as before until a promote, then it is asked to reload.
  While paused, Delete of a save that is in the cloud and Remove from the cloud say to reload first ("Reload the page
  to delete {name}: …") and leave the save here as it is: nothing half done, nothing queued (review C41).
  Tests: `test/syncrelease.test.js`, cloud-check.mjs ("a tab of another release …", "C41: …").
- A preview withdrawn with no promote (`cloud-deploy.sh --stop-preview`, review C29): the main site offers it no more,
  and its saves stay held with "… which has ended", and their Download.
- The preview's reports carry `channel` and `game` (the admin page's Errors: Preview); it runs no draw, no
  end-of-Cloud-Saves emails and no move.
- Tests: `test/preview.test.js` (both sites on one bucket, the gate, the stamp, the plan and the sync), early-check.mjs
  (the Account line for a Club Legend, a Squad Player, signed out and with no preview; the preview site's box; Saved
  games' line, a withdrawn preview's line and its Download), `test/bosman-guard-test.sh` and
  `test/promote-guard-test.sh` (the deploy's guards).

## Features and their checks

Every key of `web/features.js` has a check that opens the screen where the feature shows, with it on, and finds it
there (skill `early-access`, step 6). A change that takes a feature off the player's screen (a Bosman Edition update, a
refactor) fails its check, **where that check runs**:

- **CI** (`.github/workflows/web.yml`, each push that changes `web/`): `npm test`, scout-check, settings-check,
  review-check, backgrounds-check and the others the web-checks skill lists. They run in parallel jobs: the unit tests, and
  the browser checks in groups (page check, christmas, cloud and draw, two more); a new check goes into a group in the
  workflow's matrix.
- **By hand**, not in CI and in no release list: `test/colours-check.mjs` (a browser build of the engine and the game
  files), `test/sdl-check.mjs` (the SDL probe, `test/build-probe.sh`) and every `tests/smoke/` run (a native build,
  the game files, and the saves of `tests/fixtures/fixtures.py`; `prematch.sav` is made by hand). A Bosman Edition
  update runs them all (skill `bosman-update`, step 5); any other change that touches their part of the game runs its
  own. So for `pinch-zoom`, and for the game's side of `game-colours` and of the eight Patches options, CI alone does
  not find a loss.

A new key adds its row here. `test/features.test.js` (in `npm test`) fails for a key with no row, for a row whose
check file is not in the repository, and for a check name (in quotes) or a case (`--cases x`) that is not in its
file. A check still on its own branch is written ``(branch `b`, until YYYY-MM-DD)``: it passes until that day, and not
once git sees the branch merged into origin/main; then the row names the file on main.

| Key | Where it shows | Runs | The check that finds it |
|---|---|---|---|
| `shortlist` | Squad Hub, Scout: the star of each row, + Shortlist on a player | CI | `test/scout-check.mjs` ("a star puts the player on Klaus", "the panel, for Mike: + Shortlist") |
| `scout-request` | Squad Hub, Scout: the Scout button after the star, + Scout on a player | CI | `test/scout-check.mjs` ("each row has a Scout button after the star", "the panel, for Mike: + Scout") |
| `nationality` | Squad Hub: the Players list's Nationality list, the Scout's Nationality filter | CI | `test/scout-check.mjs` ("Players: a Nationality list", "Scout: Nationality France finds only the French players") |
| `league-club` | Squad Hub: the Players list's League and Club lists | CI | `test/scout-check.mjs` ("Players: a League list", "Players: a Club list") |
| `manager-attributes` | Squad Hub, Managers: a manager's or coach's attributes | CI | `test/scout-check.mjs` ("Managers: the twelve attributes") |
| `club-finances` | Squad Hub, Clubs: a club's finances, record and stadium | CI | `test/scout-check.mjs` ("Clubs: the balance, the wage bill", "Clubs: the record") |
| `own-club` | Squad Hub, a data set: the Create club tab (pick a club, style, details, the squad, ↻, Make the whole squad again) and the Create player tab | CI | `test/ownclub-check.mjs` ("the squad: 16 made players", "↻ makes that player again", "Create player: the form") |
| `player-details` | Squad Hub, a player: Details, Personality, Contract tabs | CI | `test/scout-check.mjs` ("a player: his form in GK's tabs", "a player: his contract, personality and details") |
| `attribute-colours` | Squad Hub: Red for the best | CI | `test/scout-check.mjs` ("a player: Red for the best paints the high values red") |
| `game-colours` | Settings, Options: Colours, and the game's attribute numbers | CI; by hand | `test/scout-check.mjs` ("colours: Settings shows the choice"); the game's red: `test/colours-check.mjs` ("the first start: the game paints red") |
| `game-options` | Settings, Options: the game's options | CI | `test/settings-check.mjs` ("the game's options, in the game box's groups and words") |
| `season-review` | Saved games: Season review on a save's row, a season's review | CI | `test/review-check.mjs` ("a save's row is Play, Season review, Download and ⋯", "the review: club, trophy, table") |
| `plain-pc-download` | Saved games: a save's ⋯ menu, Download for the PC game (without the Bosman Edition) | CI | `test/review-check.mjs` ("open: a save's ⋯ has Download for the PC game, no badge", "open: the copy has a fixtures part a year and no merged part") |
| `uncapped-attributes` | Settings, Patches row; the game: a player's profile shows values above 20 | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/uncap_run.py` ("on: values above 20, each in blue"; prematch.sav) |
| `school-wonderkids` | Settings, Patches row; the game: Find, Player, "School" lists the wonderkids only | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases school` (start.sav) |
| `any-club-finances` | Settings, Patches row; the game: a club's View menu has Finances, Income and Expenditure | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases finances` (prematch.sav) |
| `manager-attributes-own` | Settings, Patches row; the game: your manager's profile has a Profile tab with his attributes | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases manager` (prematch.sav) |
| `hidden-attributes` | Settings, Patches row; the game: a player's profile has the 4th column of hidden attributes | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/hidden_column_run.py` ("the profile has the eleven hidden values more") |
| `all-jobs-together` | Settings, Patches row; the game: Job Information lists the clubs' jobs too | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases jobs` (start.sav) |
| `chairman-attributes` | Settings, Patches row; the game: a chairman's profile has his seven lines | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases chairman` (start.sav) |
| `history-appearances` | Settings, Patches row; the game: Player History's career list shows appearances as one number, or league only | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/patch_options_run.py --cases history` (start.sav after a holiday) |
| `board-allows-any-fee` | Settings, Patches row; the game: a deal above what the board allows goes through | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/board_veto_run.py` ("on: the same check lets the deal go through"; start.sav) |
| `squad-size-limit` | Settings, Patches row; the game: the Rules tab's row, and a squad of more than 50 at a human's club | CI; by hand | `test/settings-check.mjs` ("Patches: the options this site added to the game"); `tests/smoke/squad_size_run.py` ("the squad screen lists every player, those of the extra slots too"; a new game at 75, filled to 70 by its test switch) |
| `pause-injury-levels` | Settings, Patches row (Off and On open to everyone, the two new levels locked); the game: the options box's Pause on injury row (Off, Game, Bigger, Every), the match pauses for a knock | CI; by hand | `test/settings-check.mjs` ("four levels and the Early access badge", "Off and On stay, as On, with the locked line under them"); `tests/smoke/smoke_run.py` ("pause-injury-knocks20", "pause-injury-every") |
| `rules-this-game` | Settings, Options: the Rules row (where to change them, or the locked line); the game: the Rules tab's this-game column has a button for each of the six rules that can change, a confirm, and the next save carries the value in bosman_rules.dat | CI; by hand | `test/settings-check.mjs` ("rules of this game, a Club Legend", "no Club Legend", "signed out", "open"); `tests/smoke/rules_this_game_run.py` ("open: the tab offers the six rules of this game", "open: the save carries it in bosman_rules.dat", "locked: nothing is set, the save has no rules part") |
| `backgrounds` | Settings, Options: Backgrounds; the game's background pictures | CI | `test/backgrounds-check.mjs` ("the chosen set shows its pictures", "and the pool of pics.cfg names them") |
| `pinch-zoom` | A touch screen: a pinch zooms the game's picture | by hand | `test/sdl-check.mjs` ("a pinch out zooms the picture about the fingers") |
| `online-play` | Online, Host and join (the bar's Online button; it was Settings, Online): Host a game (how to start, the invite link and code once the game is open online), with the badge while early; after the early days a member hosts and a free player sees "Hosting is for members · joining is free"; the game's Start Network Game is refused to a player who may not host | CI; by hand | `test/online-check.mjs` ("a Club Legend: Host a game, with the Early access badge", "signed out: the locked line has Sign in", "after the early days, a member hosts, with no badge", "after the early days, a free player joins"); `tests/online/browser_two_pages.mjs`; each outcome of hosting in the tab and a toast: `test/online-check.mjs` ("hosting, the host pass did not come: a toast says it too", "hosting with Online play off: the tab and a toast say where to turn it on", "hosting, the game is open: the toast", "hosting, the relay connection keeps failing: the tab and a toast say friends cannot reach the game", "joining while the host is away: a toast says the host's game is paused, and why on one phone"), `tests/online/browser_restore_host.mjs`; the host's invite card: `test/invitecard-check.mjs` ("Copy link copies the link, and says so", "the bar's Invite opens it again", "Share on a phone: the share sheet gets the title and one text with the link, the Home Screen note and the code") |
| `browser-tip` | A phone in a browser (not the installed app): a dismissible line about the Home Screen app, with the code of a ?join= link and Copy code. Everyone from the first day (`everyone: true`): the owner exempted it from early access on 16 December 2026, because joining is free and the tip mostly helps invited friends. The host card's Copy code is part of `online-play`'s invite card | CI | `test/invitecard-check.mjs` ("an iPhone in the browser, no ?join=: the browser tip", "from a ?join= link the tip also gives the code and Copy code", "a phone browser, not a member: the tip, no badge, no locked line", "inside the installed app: no tip", "Host and join has Copy code") |
| `online-plain-pc` | Online, Host and join: "Friends on the PC game may join" (untested with real 3.9.68), the same rules | CI | `test/online-check.mjs` ("a Club Legend: the option for friends on the PC game, marked untested") |
| `online-pc-address` | Online, Host and join, under "Friends on the PC game may join" (ticked): what the PC friend does with no download (open the link or type the code, Join from the PC game, then the relay's address in Join Network Game), with the badge while early; the locked line for a host below Club Legend; nothing where the relay names no address. A friend's invite card: Join from the PC game first (the game password, then the address to type), CM01/02.app Link after it (untested with real 3.9.68) | CI | `test/online-check.mjs` ("PC by address, a Club Legend: what the friend types (the address, the code) with the Early access badge", "PC by address, a member while early: its locked line, no address", "PC by address, open: a member sees the line with no badge", "the friend's card: Join from the PC game, before Link", "the friend's card: armed, it says what to type in the game within 2 minutes"); `test/onlinepc.test.js`, `test/onlinepage.test.js`, `tests/online/pc_e2e.mjs` |
| `online-reload-pause` | Online, Host and join while the game is open: "If this page reloads or closes, the game waits 5 minutes for you…" with the badge while early (below Club Legend: the locked line, and "closing it ends the game for them"); the "Resume your online game" box on the page after a reload | CI | `test/online-check.mjs` ("reload pause, a Club Legend hosting", "reload pause, a member hosting before the day", "reload pause, open to everyone", "reload pause, the page after a reload", "reload pause, a member before the day: no Resume box") |
| `online-phone-host` | Online, Host and join on a phone (iPhone, iPad, Android): Host a game marked Experimental, with the badge while early; a phone without the key sees its locked line in place of Host a game; while it hosts, "Keep this page open; switching apps pauses the game for your friends", and with no screen wake lock "Set Auto-Lock to Never while you host" | CI; by hand | `test/phonehost-check.mjs` ("an iPhone, a Club Legend: Host a game, Experimental, with the badge", "an iPhone below Club Legend: the phone's locked line", "Host a game, marked Experimental", "the screen is kept on (a wake lock), so no Auto-Lock line", "the wake lock is asked for again when the page is back", "play goes on: the friend's click while away reaches the host"; the note and the Auto-Lock line while the phone hosts, and the host away and back of an iPhone and an Android phone) |
| `online-open-games` | Online, Open games: the games hosts listed (nickname or clubs, database, season and date, players of the host's limit, whether PC players can join, a password), each a button that joins as a code does, with the badge while early; the locked line (with Sign in when signed out) and no request to the lobby for everyone else; Host and join's "List my game in Open games" (on by default but for a career with other human managers, with its line; the limit; an optional nickname) | CI | `test/online-check.mjs` ("Open games, a Club Legend: the finder with the Early access badge, and the listed game", "the locked line, no list, no request to the lobby, no List my game", "Open games, signed out: the locked line has Sign in", "Open games, open to everyone: a free player sees the finder, no badge", "Open games: a tap on a game joins it as a code does (?join=<code>)", "Open games, a host: listed by default, 2 players, no nickname, and a plain line says so", "Open games, a host: a nickname and a limit of 4 go to the lobby; unticked, the game is unlisted and the line says so", "Open games, a career with other human managers: not listed by default, and the line says why", "Open games, unticked while the lobby does not take it: removing, then still listed with Try again, never not listed"); `test/opengames.test.js`, `test/opengamespage.test.js` |
| `online-my-games` | Online, My games: the careers this browser hosted (clubs, season, last played, code and link with Copy and Share, Host again's steps with the career's name and whether the code stays, C170's line, Remove that keeps the code) and the games it joined (whether the host is online, from the lobby's relay-state; Join again; Remove), with the badge while early; the locked line (with Sign in when signed out) and no request to the lobby for everyone else | CI | `test/online-check.mjs` ("My games: the Online window has its tab between Open games and Host and join (one window, no new button)", "My games, a Club Legend: the Early access badge, two careers hosted and two games joined, newest first", "My games: Host again gives the steps with the career's name, and that the link stays the same", "My games: Remove takes the row away, and the career keeps its code", "My games, open to everyone: the rows, no badge", "My games, signed out: the locked line has Sign in", "Host again with a game in play: asked first, Restart Game, then the walk once the start screen is back (as Play)", "Host again: the walk finds no save (9): plain words, and the steps to do it by hand", "Host again with no save file name known: the guided steps, no walk"); `test/mygames.test.js` |
| `year-story` | Help, Your 2026 in CM (20 December to 6 January): the year story, slide by slide, and its card (everyone's: `everyone: true`) | CI | `test/christmas-check.mjs` ("the story: every slide in order on an iPhone 13", "the story's last slide: the card with Share…, Facebook, X, WhatsApp and Download") |
| `year-invite` | Before the game, 20 December to 6 January: the year story's invite, once, for a player with a save; then the pill "▶ Your 2026 in CM" with its ✕, above the start box and in a laptop's bar (everyone's: `everyone: true`) | CI | `test/christmas-check.mjs` ("the invite before the game: on its day, a player with a save", "the pill after the invite, on the start screen, above the start box", "the pill in the bar, in the game") |
| `preview` | Settings, Account: Open the preview (a Club Legend), the locked line (the others), while a preview runs | CI | `test/early-check.mjs` ("the preview, a Club Legend: Open the preview with its address, the release and the Early access badge", "the preview, a Squad Player: the locked line with Become a Club Legend, no link to the preview") |


What's new ("What's new") has no key: it is every player's, not early access (the owner's decision, 7 December
2026). Its check is `test/whatsnew-check.mjs` (CI): "returning: the panel shows before the start box and the game",
"Help: What's new opens the panel again, Help closed, no card over it", and its cards "never two cards at once".
## Season review

A save's **Season review** (Saved games, and Squad Hub's head while a save is open; `review.js`, `career.js`) shows one
finished season of its human manager: the trophies won and the finals lost, the game's own final table (the top five,
the club and its neighbours, the bottom three), the top scorer, the player of the season (the best average league
rating, ten league games at least), the biggest signing and sale (by fee), the biggest win and the worst defeat, the
record in all competitions and the league finish. Every season the save holds is listed, newest first, with the
running one. **Make a picture to share** draws a PNG of 1200 x 675 in the page's language with the site's address
and the season's shout (Champions!, Runners-up!, the trophies), with a few lines of text under it (Save picture, Copy
text). Read only: the save never changes.

**Share** goes as a song does from Spotify: the text with a link, and the app it goes to (WhatsApp, X, Discord,
iMessage, Reddit) shows the picture as the link's preview (`shares.mjs`). The page sends the picture (JPEG) with its
title and text once for a season and a language (`POST /api/shares`); the link `/s/<id>` is a small page with the
picture, the text and a button to the game, and the tags (Open Graph, Twitter) the apps read; `/s/<id>.jpg` is the
picture. A phone gives the text with the link to its share sheet; a computer copies it, to paste into a post. Signed in
only (a Club Legend while `season-review` is early), at most 30 links a day and 100 kept for an account (a newer one
removes the oldest), deleted with the account; the links name `CM_PUBLIC_URL`. Without a link (signed out, or the
server did not take it) a phone shares the picture file with the text, and a computer saves the picture and copies
the text. Where each fact is in the save: docs/research/2026-12-03-season-review-in-save.md; the design:
docs/superpowers/specs/2026-12-03-season-review-design.md.

A save with no finished season shows the button dimmed (aria-disabled): a press says why. To know it, the page reads a
few MB of each save once (`hasSeasonReview`: the header, the tables and the staff history) and keeps the answer in this
browser (`cm0102-review-known`, by name, size and time). A feature in early access, `season-review`.

## The Scout

A saved game open in Squad Hub (the Editor) has two tabs over its list: Players (the search, as before) and Scout (`scout.js`,
`editor.js`). The Scout finds the save's players as of its last save by age (from–to), a position (a rating of 15 or
more there), the lowest potential (PA) and ability (CA), and up to three attributes with the lowest value each, on
the 1–20 scale the game shows (savedit.js's `read`: the game's own ratings, 0x543540). The matches come best first
(PA, then CA, then name), at most 100; one opens the player's form, and Back on a phone returns to them with the
filters kept. The players are read once when the tab opens (60,000 in about 200 ms in Node) and a search takes a few
milliseconds; it runs 250 ms after the last change of a filter. A change of a player reads only him again
(`scoutUpdate`). The two tabs are tabs to the keys too: the arrow keys, Home and End move between them (through
keyboard.js's `onPageKey`, since its guard keeps the page's keys from the elements' own listeners). A data set has no
Scout.

**Presets.** Wonderkids (`scout.js`, `WONDERKIDS`): 19 or younger with potential 180 or more, the other filters cleared
(John Locke's School search of CM 01/02).

**To the shortlist** (`shortlist.js`; docs/research/2026-11-25-shortlist-in-save.md). A star beside each Scout result,
and "+ Shortlist" in the player's panel, put the player on a human manager's Short List in the saved game, or take him
off. "Manager" chooses the manager when the save has two or more (for both buttons, the shortlist's and Scout's); the choice is kept for the save
(localStorage `cm0102-shortlist-manager:<save>`). The save's `scout_manager.dat` holds ten lists for each of 16 human
manager places, list 0 the Short List; the entry is built as the game's `add_player` 0x7af720 builds it, the list kept
in staff id order with its capacity at least its count, and a removal sets the removed bit as the game does. A change
counts as a change of the save and goes with Save the game file (the writer then records the member's new size).
Members only, as the full Scout; a free player's star opens the Account dialog. A feature of `features.js`
(`shortlist`): Club Legends first.

**Clubs** (`savedit.js` `clubInfo`, `clubFinances`, `writeClub`; docs/research/2026-11-26-club-finances.md,
docs/research/2026-11-26-club-editor-fields.md). A fourth tab of a saved game: search a club, pick it, and the
right-hand panel shows and changes what the GK Save Game Editor changes of a club, in its groups: General
(professional status, training facilities, reputation, Euro seeding, public limited company; a linked club shown, as
the game sets it), Preferences (three favourite and three disliked players or staff, three rival clubs: a box offers
the names that match what is typed), Kits (the six colours of colour.dat, with their colour), Finances (balance,
highest wage allowed, bankrupt), Stadium (capacity, seating, expansion, owns stadium, roof, undersoil heating, city
attraction, average, minimum and maximum attendance, home match day). Below, the club's finances as `finance.dat` keeps
them (359 bytes a club): the balance, the weekly wage bill and top wage, and this year's and last year's players sold,
prize money, TV money, players bought, wages, bonuses, signing-on fees, other costs and league fines. The game shows
them for the player's own club only. Each change is written at once (`writeClub`, cut to the game's ranges; an id that
names nothing changes nothing) and saved with the game file. The game keeps no transfer budget: it works it out from
the balance (`Finance::get_transfer_budget` 0x598800), so a larger balance is a larger budget; it works out the
highest wage allowed and bankruptcy again in its own finance runs, and the Euro seeding at each season. A stadium and
a city can be shared by clubs: a change applies to all of them. A member's (a free player sees the Membership
invitation). A feature of `features.js` (`club-finances`): Club Legends first.

**Staff** (the tab was Managers; `savedit.js` `managerAttributes`; docs/research/2026-11-26-manager-attributes.md). A third tab of a saved
game: each human manager (the named places of `scout_manager.dat`) with the twelve attributes the game keeps for a
non-player and hides for the human managers (the HumanManagerAttributes patch of CM 01/02 showed them): Coaching
Goalkeepers, Coaching Outfield Players, Physiotherapy, Working With Youngsters; Adaptability, Determination, Level of
Discipline, Man Management, Motivating; Judging Player Ability, Judging Player Potential, Tactical Knowledge. Rated
as the game rates them (0x543fd0: as stored, or relative to the manager's current ability). The list starts with
the human managers; its search finds any manager or coach of the save (`nonPlayers`: every staff row with a
non-player record). The details open in the right-hand panel and can be changed: current and potential ability
(1..200) and each attribute (1..20), stored back as the game reads them (`writeManagerAttributes`, the inverse of the
relative rating) and saved with the game file. A member's,
as the Scout's potential; a free player sees the Membership invitation. A feature of `features.js`
(`manager-attributes`): Club Legends first. The tab is called Staff: its search finds any member of staff of the save by name or club, and its Job list
(`STAFF_JOBS`, the names of `database_get_job_name` 0x53ad0f) shows one job's staff, best first by current ability:
the save's scouts, physios, chairmen and the rest; a row shows the club and the job.

A human manager's card starts with his **Name** (`writeManagerName`, 8 December 2026), under the same gate: first name
and surname, 25 letters each (the size of the game's Enter Name entry, 0x1a at 0x8210b7 and 0x8211b2), written in
place into his own first and second name rows (the last rows of the name tables, load_database 0x52a9d3) and into his
place in the save summary (build_save_game_summary 0x591f80, general.dat +4: 16 places of 0x78 bytes from +0x7e4,
the full name then the club), which the game writes again at each save. Nothing else of his row changes; his common
name stays blank, as Enter Name leaves it. Refused: a blank name, a letter the game cannot show (Latin-1 only), and
name rows that are not his own (an edited data set). News keeps ids, not text, so old news shows the new name.

Like GK's Edit Player/Staff screen for a non-player (docs/research/2026-11-26-manager-editor-fields.md): his home,
current and world reputation (nonplayer.dat +0x08, +0x0a, +0x0c) and preferred formation (+0x43); the bytes the game
keeps hidden, as a playing style (Attacking, Directness, Free Roles, Marking, Offsides, Pressing, Coaching Technique)
and as a chairman (Business, Interference, Patience, Resources); and the player form's Details, Personality and
Contract (a contract only where the save holds one: most database managers and chairmen have none). Only a value that
changed is written. The game lowers reputations day by day and gives a new chairman new board values.

**Nationality** (`savedit.js` and `dataset.js` `nationNames()` and `search(text, limit, nation)`, `scout.js` `nation`). A
Nationality list beside the Players search (of a save and of a data set) and a Nationality filter in the Scout: the
nations of the data's players, by the names the data has. A feature of `features.js` (`nationality`): Club Legends
first; while it is early for a player, neither list shows. It has a line of its own under the search.

**League and Club** (`savedit.js` and `dataset.js` `leagueNames()`, `clubsOf(league)`, `search(text, limit, nation,
{ league, club })`). Two lists under Nationality in the Players list (of a save and of a data set): the leagues of the
players' clubs, and the clubs of the league chosen (every club with players without one). A club's league is its
division, club record +0x57, an id into `club_comp.dat` (+4 its name; checked on the base data: Juventus 24, Italian
Serie A; Arsenal 7, English Premier Division); a save reads `club_comp.dat` with its other tables. A league or a club
chosen lists all its players, not the best 80 (the Premier League of the 2025/26 data: 849). A feature of `features.js`
(`league-club`): Club Legends first; while it is early for a player, the locked line shows in their place.

**Scout a player** (`shortlist.js`; docs/research/2026-11-25-scout-request-in-save.md). An eye beside the star, and
"+ Scout" in the player's panel, ask the chosen manager's club to scout the player, as the game's own "scout him" does;
a second tap takes the request back. The requests follow the searches in `scout_manager.dat`: 17-byte records (club,
player, the day asked, reports sent) as `add_scout_request` 0x7f9290 builds them, kept in the game's order (player, then
club), which its binary search needs. The game then waits 30 days and has the club's scouts send up to three reports
as news. No button for a player already at that club, or for a manager without a club: the game would drop the
request the next day. Members only; a feature of `features.js` (`scout-request`): Club Legends first.

The Scout is part of Membership. A member sees the best 100 matches; a free player the first 3, then blank shapes, the count
("The Scout is part of Membership: 44 more players match.") and the Account dialog's own button (Sign in, Become a
member, or Sign in with Google, free; none when the account is not known, offline at a first visit, where the
Account dialog would be empty). The held-back players are never put in the page, and the Players list is
emptied while the Scout shows. An open Scout follows the account: a player who joins sees every match at once. A
member is whoever `/api/me` names with `user.cloud`; the last answer is kept in
localStorage (`cm0102-member`), so a member offline keeps the whole Scout. Where no one could pay (no accounts, or
nothing to buy, as on a server that gives Cloud Saves to a list of emails) everyone has the whole Scout. The limit is
the browser's: the save lives there, and the server is not sent saves to scout them.

## Edit a data set

The **Editor** button in the bar opens the editors: a saved game (as above), or a data set for new games.

- **New data set** copies the game's own database (the 20 files, about 60 MB) into `Databases/<name>` in the user
  folder. Start a new game and choose it under Database: the game lists such folders as it lists Update Team data
  sets. The game's own data stays as it is.
- Search a player, then change his names, nationality, club, contract end, ability, positions, attributes and
  Determination. The numbers are those of the database: 0 to 20, where 0 means the game sets the attribute when a new
  game starts (most players of the data have 0s). The form says how the game uses them: at a new game it sets the
  level of a player's attributes from his current ability (CA), so the attributes give his shape (the spec of Create
  your own club, point 3).
- Dates as the game uses them: an Update Team database keeps them years early (a player born in 2007 is in the data
  as born in 1982), and the game moves them when a game starts. The editor measures that shift as the runtime does and
  shows the real dates (born 2007), with a note; it writes the data's own dates back
  (`docs/research/2026-11-10-data-set-editor.md`, "Dates of an Update Team database").
- **Add a player** to any club, or as a free player. A club takes 50 players at most.
- **Save the data set** writes the changed files; the data set's other files stay.
- On a phone the head's Save button reads "Save (23)" (the full label is its title), so Close stays in view (the owner,
  7 December 2026; `test/ownclub-check.mjs` and `test/editor-check.mjs` check it).
- The Editor's home lists the data sets with Edit and New data set. Delete and the rest of the managing are in Saved games, Databases (the owner, 16 December 2026: one home), which the home leads to with Open Databases; only the editor on its own (a big data set, `bigset.js`), where Saved games is not there, keeps a Delete in the home (`test/editor-check.mjs`, `test/uiarea.test.js`).
- **A large data set on an iPhone or iPad** (`bigset.js`; the triage of 10 December 2026, 3d: iOS closed the tab when
  a data set of 152,479 players opened beside the running engine, of 1,920 MB then). For a data set of 150,000 players or more
  (index.dat's player count; none stopped at 139,769) with the game running there, the page asks in its own box, with
  three ways (the owner's decision on review C92): **Open it on its own** (recommended: save your game first; the page
  waits for a save being written, stores the user folder and loads again with the editor alone, a note in
  `sessionStorage` taken off as it is read), **Open it here anyway** (beside the game, as before), or Cancel. That visit is a normal start (user folder, vault, cloud saves) without
  the game's `main`, so the engine's memory stays at its first size (896 MB; 768 MB then); its step is "in the editor on its own". Back
  to the game (the editor's head, or the box behind it), or any later load, starts the game. Smaller data sets, the
  game not running, and other devices: in place, as before. `test/editor-check.mjs` checks it with stand-in data sets
  of 152,479 and 139,769 players.

**Database library (`library.mjs`).** Databases that the admin offers every player, free and with no account, each
for a season: the Databases tab of Saved games lists them under "Available to download" (name, season, size, note), and **Get** brings one
into Databases with its season noted, straight from the store where the pages go direct (else through the server);
**Use** then opens with that season. A database from the library is marked in its folder's note (`.web.json`:
`library: { id, mtime }`): while its files are as they came, the Cloud column says "From the library" and the data sets'
cloud sync leaves it out (any device gets it from the library again, and it takes none of the player's 5 places); an
edit makes it the player's own. The admin page's **Database library** section adds one (a zip of the 20 files, as
Download gives it; its name, season and a note), changes those or removes it: the zip goes straight to the store with a
signed link (else through the server) to `library/incoming/`, and the server lists it only once it holds the 20
database files (`inspectSetZip`, at most 128 MB). The store keeps `library/index.json` and `library/<id>.zip`. Routes:
`GET /api/library`, `GET /api/library/<id>` (`?direct=get` for a link), `GET /api/library/<id>/card`; for the admin
(`CM_ADMIN_EMAILS` or the token) `GET|POST /api/admin/library`, `PUT …/<id>/body`, `POST …/<id>/done`,
`PATCH|DELETE …/<id>`, `POST /api/admin/library/cards`. It needs the bucket.

**Title cards (`rgn.mjs`).** An Update Team release brings its intro pictures (`logo.rgn`: the release's title card,
800x600, "CM0102 … October 2024 Data Update"). When a database comes into the library, the server reads its
`logo.rgn` (else `splash.rgn`; the game's RGN format: a header of 12 numbers, then 16-bit pixels, `src/si/rgn_loader.c`),
makes it 200x150 and keeps it as `library/<id>.png` (about 50 KB); the list says `card: true`, and the library's list
shows it beside the name (64x48, 80x60 on a phone), or the season in a box of that size. The admin page's **Make their
pictures** reads the zips of the databases added before the cards, once. Only on the page: the game never reads a data
set's pictures (Q205, `src/recomp_rt/win/files.c`), since its intro allocates by each picture's colours, and a card in
place of the 520x520 logo of 46 colours would change the game's later days (Q152, `tools/release/make_intro_logo.py`).

**Data sets in Saved games.** The Saved games dialog lists the data sets under the saves (`setspanel.js`,
`datasets.js`), as it lists the saves:

- **Use** chooses one for the next new game, in a season (2001/02 to 2025/26; a copy of the game's data is 2001/02). It
  does what the Choose Season screen does, through the runtime call `rt_web_choose_data_set` (`season_screen.c`): the
  call sets the options, and Start New Game moves the game date to the season (the page calls between two frames,
  where the runtime must not run the game's code). The button at the top left of the game's first screen shows the
  choice the next time that screen opens. An engine built before that call: the page writes `database` and `season`
  in settings.txt, and the choice counts from the next start of the page. A season database that the game knows keeps
  its own season.
- **Download** gives a zip of a folder with the 20 files, which the desktop Bosman Edition takes too (unpack it into
  Databases in its save folder).
- **Upload** takes a zip (each folder in it with the 20 files becomes a data set, named by the folder: an Update Team
  zip, a data set of another browser) or the 20 `.dat` files (asked for a name). A data set keeps the other Data files
  of its folder that the game reads from a data set (`.cfg`, `.pct`, `.lng`: an update's own player_setup.cfg,
  euro.cfg, weather.cfg and tactics); pictures (`.rgn`) always come from the game's own Data. An uploaded data set
  starts on the latest season under Use: the game measures a database's year from its dates of birth and moves it to
  the season chosen, its players keeping their ages (`season_dates.c`).
- **Delete**; with Cloud Saves, a Cloud column and Remove, as for the saves.
- With Cloud Saves, the data sets go to the cloud too (zips in Tigris, `CM_CLOUD_MAX_SETS`, 5 by default, 48 MB each
  at most) and come to the other devices once their game is up; a data set changed on two devices is kept twice.

Players are added to data sets in the game's own layout (format 1: the game's data and copies of it) and in the Update
Team's (format 2: every Update Team data set of the Library, and its 3.9.60 and 3.9.65 originals): there a new person
also gets a preferences row (table 22), and adding one is behind Create club's early access (`own-club`), whose writer
it shares. `DataSet.layoutProblem` reads the layout first; a layout the page does not know gets one line ("This data
set's layout is not supported yet …") in place of Create club, Create player and Add a player, and nothing is written;
its players can still be edited. The facts, with the game's code addresses and the checks:
`docs/research/2026-11-10-data-set-editor.md` and `docs/research/2026-12-09-update-team-create.md`; on real Library data
sets: `test/ownclub-format2-real.test.js` (`CM_UT_DIR`).

**Create club (`ownclub.js`; features.js `own-club`, Club Legends first).** A data set's tab in Squad Hub, beside
Players (`docs/features/ideas/create-your-own-club/README.md`; the owner approved the screens on 7 December 2026). Four
steps, each with its button in the same place (the panel's title row): **Club** (a nation, a league, the club whose
place the new club takes; key clubs greyed with "The game itself looks for this club"), **Style** (Professional,
Semi-professional, Amateur, Youth-driven, each with its numbers for the league; 16 to 30 players), **Details** (name,
short name, ground and capacity, six kit colours, reputation, cash with the game's limit, status; reputation, cash and
status start from the style) and **Squad**: Make the squad takes the club over and adds the made players; ↻ on a row
makes that player again, Make the whole squad again makes them all again, a row opens the player editor with a line on
CA and Make him again. A division of clubs of many nations (the data's "A Lower Division" and "A Premier Division",
no nation with half of its clubs) is listed under each of its nations with a warning that a club made there plays in no
league fixtures, and its squad is fitted to the clubs of the made club's own nation in it (`clubgen.js`
`mixedDivision`; the owner, 8 December 2026); when they have no players, to that nation's clubs anywhere, and when it
has no other club, to the whole division (C63). The warning says which. The step line's steps are links once they can be reached (Club; Style and Details once a club is picked; Squad
once it is made), on a computer in the panel and on a phone above the squad list (C66); going to a step changes
nothing until its button is pressed. Back to Details after the squad: the details are applied again and the squad stays. Save the
data set (the bar's button) writes it all; the tab then starts again. The key clubs come from the player's own
`cm0102.exe` (`/game/cm0102.exe`); a file the page cannot read stops the tab with a line. Check:
`test/ownclub-check.mjs` (desktop and phone, the button heights and places, early access; run again on data in format 2
and in a layout the page does not know); shots on the game's own
data: `test/ownclub-shots.mjs <game folder> <out>`.

**Create player (`ownclub.js` `mountOwnPlayer`; the same key `own-club`).** A data set's tab beside Create club (the
spec's point 10, the owner's own tab, 7 December 2026): the player editor's new-player form titled Create player, with
the Early access badge: names, birth, nation, positions, CA and PA up to 200, attributes, and the club (the made club,
any club, or none). Create the player writes him as Add a player does (`DataSet.add`); the tab's list shows the players
made there since the data set was opened, each opening in the player editor. Check: `test/ownclub-check.mjs`
("Create player: the form", "the player is made").

**Create your own club: the writer (`dataset.js`, `keyclubs.js`).** Built in parts
(`docs/features/ideas/create-your-own-club/README.md`). `takeOver` makes a club of
club.dat the player's new club in its place: names, reputation, cash, professional status, kit and its ground's name
and capacity (a ground that another club or national team names too is copied first, so theirs stays); its players
are released (no club, no job: free agents at a new game). It keeps the club's row, nation and division, so every
league keeps its count. `takeOverProblem` refuses a **key club** (below), a national team, a club with no league
and an Update Team data set. The cash counts only below 1.5 x reputation squared (`cashLimit`). `addMade` writes a
made player with name rows the tables already have (no name row added, no count moved); `dropMade` takes the last
made players out again (Make again). Key clubs: `keyClubNames` reads the 366 names of the game's key club chain from
the player's own `cm0102.exe` (the addresses of `g_key_club_chain`, `src/cm3/key_ids_table.c`; a test keeps them
equal), compared as the game does (ASCII case only). Tests: `test/ownclub-writer.test.js`; on the game's own data
`CM_GAME_DIR=… node --test test/ownclub-real.test.js` (Exeter City taken over with 22 made players: every other byte
unchanged). Format 2: `test/dataset-format2.test.js` (the new rows, Make again, layouts the page does not know: nothing
written); on Library data sets `CM_GAME_DIR=… CM_UT_DIR=<set>[:<set>…] node --test test/ownclub-format2-real.test.js`
(a club taken over with 22 made players and one Create player in each: every other byte unchanged, Make again undoes it).
**Create your own club: the squad generator (`clubgen.js`).** Built in parts
(`docs/features/ideas/create-your-own-club/README.md`). `makeSquad(ds, club, { style,
size, seed })` makes 16 to 30 made players (22 by default: a 4-4-2 team first, then the rest; three goalkeepers in
22) for the club's league, read from the data set itself (`leagueProfile`: the CA and PA of the league's players, its
foreign share and nations, its clubs' reputations). Styles, by percentile of the league's CA: Professional (best 11 at
about P75, the rest P40), Semi-professional (P50, P20), Amateur (P25, P10, ages 18 to 36), Youth-driven (5 or 6 older
players at P50 to P75, the rest 17 to 21 with the league's PA at P60 to P95 and CA by the game's youth rule, below the
league's median). PA from CA by age as in the data; attributes from a donor of similar CA and position, as the game
fills an attribute of 0; names from the rows of the player's nation, picked as the game picks them, never a pair a
real person has. The same seed gives the same squad; `makePlayer` makes one slot again. `clubDefaults` gives the made
club's reputation (from its league's clubs), cash (below what the game uses) and status by style. Tests:
`test/clubgen.test.js`; on the game's own data `CM_GAME_DIR=… node --test test/clubgen-real.test.js` (every style in its
band in six leagues, three seeds each).

## The page around the game

- The game fills the page: the canvas has the picture's shape (1280x800, or 800x600 in classic mode), as large as
  the window allows, drawn at the screen's own pixels (sharp on a high-DPI screen), with no bars.
- The bar above it has Saved games, Settings, Help and Full screen (and the Account button). In full screen the bar becomes three small buttons over the
  corner, and Escape goes to the game (in Chrome, hold Escape to leave).
- Keys go to the game unless a dialog of the page is open.
- "Saved in this browser" shows when a save has reached the browser's storage.
- "Working…" shows at the top left when the game keeps the tab busy for more than a second or so (a database load, a
  long day): the tab has not stopped.
- A long job of the game shows in the bar with its share and time once it has run 2 seconds, for example "Player
  histories 45% · 0:38" while a new game is made (`progress.js`; the engine logs `recomp: progress: <stage>` when a
  stage starts, and `rt_web_progress` gives its share, display.c). A player of a new game on a phone waited minutes on
  one stage and thought the game had stopped.
- A tab that the system closes while the game loads or runs (iOS for its memory, then "A problem repeatedly occurred
  on …", an iPhone, 17 November 2026) is found at the next visit (`lastvisit.js`): the page keeps a mark in
  localStorage with its step ("downloading the game files", "Loading game data", "in the game") and takes it off when
  it closes or stops on its own. A mark that the next visit finds (and no other tab plays) goes to the log and the
  statistics (a report "sudden stop"); the player is told nothing of it (Mike, 5 December 2026), except the one line of
  a cloud save that came when the tab closed: it stays in the cloud on that device ("… Account has it, with Get it
  here").
  - One more line, on an iPhone only (any browser): a second sudden stop in a row while a new game is made shows "An
    iPhone may not have the memory to make a new game. An iPad or a computer can." in the start box, no modal. One
    stop shows nothing, and other stops stay silent. The mark knows a new game from the log's steps (Initialising game
    data … Creating Shortlists, `NEW_GAME_STEP` in loader.js). The count (`newGameStops`, localStorage
    `cm0102-newgame-stops`) starts again once a new game is made: the page is still alive 2 minutes after "Creating
    Shortlists took". A stop outside a new game neither counts nor resets it. The report and the log are unchanged.
    Every iPhone player sees it: no early access, the owner's choice (6 December 2026: not a game feature, a hint
    that only helps).
  - The mark also says when the page is in the background
    (another app or tab: `visibilitychange`); iOS closes such a tab to free memory without a pagehide, and the player
    saw nothing stop, so a mark found with `away` is only a log line ("closed in the background: not a sudden stop"), no
    report. One with a cloud save coming still is reported, with its line (its report ends "(in the background)").
    Every 10 s the mark also takes the log's last 30 lines (a line repeated in a row once, with its count), how long
    the visit has run and the device's memory (Chrome tells it), so the report's log says what the page did last ("the
    last visit was last alive … its last log lines:").
  - Chrome's own crash report of the tab says why it died, where it knows (17 December 2026, research
    `docs/research/2026-12-16-claude-marked-errors.md` on `claude/error-triage-1216`, "1. Sudden stops"). The game's
    page (`/` only) has `Reporting-Endpoints: default="<site>/api/crash", crash-reporting="<site>/api/crash"` (an
    absolute https address: Chrome takes no relative one; crash reports go to `crash-reporting`, else `default`). The
    browser itself posts its reports there (`application/reports+json`, an array; Chromium browsers only, not Safari
    or Chrome on an iPhone, and not guaranteed). `POST /api/crash` (server.mjs `crashRoute`, stats.mjs `crash`): 32 KB
    at most, 1 to 20 reports, of the last hour (`age`); only the types crash, intervention and deprecation (other types
    or junk: 400). A batch is taken whole or refused whole (429), so the browser's retry counts once (review C183).
    Limits (review C182): 10 reports a minute and 30 crash reports a day from one address (kept in memory only, never
    stored), and 60 crash reports a minute and 3,000 a day a machine. Crash reports are kept in the statistics object (`crashes`, the last 1,000, 90
    days): the reason (`oom`, `unresponsive`, or none when Chrome gives none), the page's path (no query, except
    `?engine=asyncify|jspi` as `engine`), the browser and system (`browserOf`), when (now − `age`), this server's
    release, and whether the tab was on screen (`visibility`: the body's `visibility_state`, `visible` or `hidden`
    only; the owner, 17 December 2026). A deprecation or an intervention (one for each page load that uses such a feature) is only counted, by its
    id and day (`browserNotes`, at most 100 ids a day), so they cannot push the crashes out. No IP, account, cookie or
    the rest of the report (`is_top_level`, a message or file): a crash report comes from every visitor, whether or
    not they allowed the statistics (the owner's yes, 17 December 2026; privacy.html says so), so nothing in it can
    name a player. The join (`crashOfStops`) is a match,
    not a link: a sudden-stop report knows when its visit was last alive (its log's "last alive N min ago", kept as
    `aliveAt`), and a crash report of the same browser and system from 90 s before to 5 min after that, the nearest,
    each crash once, is taken for it; another player's tab on the same browser could match. The admin page's Errors
    tab words it so (review C184): "A Chrome crash on the same browser near that time: out of memory, the tab was on
    screen" (or "the page was unresponsive", "it crashed, no reason given"; "in the background"), and a panel
    "Chrome's crash reports" counts the last 30 days by
    type and reason. Admin only: no player-facing text, no early access.
  - A stop in the foreground on an iPhone or iPad whose last memory breadcrumb (`breadcrumb.js`) has the engine's
    memory at its start size or over it (896 MB, `memcheck.js`) adds "page: probably closed by iOS for memory: …" to
    the report (`memoryStopLines`; report 7ksrt3, 8 December 2026). The engine has that memory from its start, so on
    those devices nearly every foreground stop after the start gets the line: it names the likely cause, it does not
    measure it. (Up to 0.8.1 the mark was 1 GB, and the engine a reserve of 1,856 MB once the game ran.) Numbers only,
    no save name.
  - More diagnostics (8 December 2026, nothing a player sees): the breadcrumb's phase is also "loading save" (the size of
    the save the engine reads while the game says "Loading game data"; one log line at the load), "editor open" and
    "editor writing" (Squad Hub: the players of the set or save open and the bytes written; `editor.js` `onActivity`).
    The log gets a line at pagehide, visibilitychange (hidden or visible) and freeze, with the seconds since the page
    started (`lifecycleLine`; the last two also write the mark's tail at once), and at the start the device's memory
    (`navigator.deviceMemory`, "not given" where the browser lacks it: Safari). English log text, numbers only.
  - The download breadcrumb (9 December 2026, the owner's iPhone: restarts in the first download, then "stopped while
    starting the engine" with an empty log): from Start to the game's first step the mark also keeps where the start
    was (`dl`: the phase, download, engine load, files install, user folder or engine main; the bytes; the files done;
    the game files in flight with their bytes; the connections; the trial compile: running, done, skipped or failed),
    written at once on a change of phase, a large file begun or done and the compile's end (with the log's last lines,
    as the heartbeat does), else at most once a second. The next visit's report says it ("page: the start at the last download breadcrumb …", `downloadLines`).
    Numbers and the paths of game files only. Inside "user folder" (10 December 2026, an iPhone's Asyncify start that died there in a loop)
    the phase names the sub-step: vault open, user folder read (with the site's storage before it, and the files and
    bytes IDBFS read after it), vault restore (the files and bytes left in the vault, read whole) and cloud saves; the
    breadcrumb also says whether the engine's reads are hooked, and while they are not, the game files' bytes still
    coming into memory (`intoMemory`, phase "files into memory").
  - WebKit (Safari, every browser of an iPhone or iPad; `webkitCuts` in `loader.js`): the game files come on two
    connections instead of six, language.ldb (204 MB) on its own with no other file at the same time, and an iPhone or
    iPad skips the trial compile of the engine (a second copy of the 58 MB Asyncify engine in the tab's memory). The
    engine log says so ("page: WebKit: 2 connections, …"). The same files and the same engine: only how they come.
- A start that stops on an error before the game loads the page again once, then shows "The page did not start" with
  the message. A page that the service worker gave from its copy (a server slow to wake) gets the copy's scripts too.
- The browser asks before the page is left while a game runs, and the screen stays on.
- The second start needs no click: when the game files are in the browser, the game starts by itself.
- **A new version (`release.js`).** The server names its release at `/version.json` (and in `files.json`): a hash of
  the page files' names, sizes and times and of the engines' versions, so every machine of a deploy agrees, and a
  deploy that changes neither keeps it. The page asks every 10 minutes and when it comes back into view; when the
  release changed, a New version button shows in the bar, with one message. It loads the page the way Restart Game
  does (the saves stored first; with a game in play the page asks first). The page never loads itself: a player in the
  middle of a match decides when. A tab hosting an online game always asks first (`updateAsk`): the reload ends the
  game for the friends in it, and `/version.json` `play` (the version of online play) tells the host whether online
  play needs the new version (a page-only deploy: no, finish the game first; an engine: yes, host again after).

### Look and feel

One system for every part of the page (`index.html`, its `:root`), from the UI skills in `.claude/skills/`
(ui-ux-pro-max's priorities, the taste skill's "one system", Emil Kowalski's `mobile-native` and
`emil-design-eng`, impeccable's audit):

- **Tokens.** Colours, the hover shades (`--line-hi`, `--raised-hi`, `--accent-hi`), one radius scale (`--r-sm` 6,
  `--r` 8, `--r-lg` 12, `--r-xl` 14) and one ease (`--ease`, 140 ms ease-out). Text is 5.4:1 on its ground at the
  least (WCAG AA is 4.5).
- **Every control answers.** A lighter face on hover, only with a mouse (`(hover: hover) and (pointer: fine)`: a tap
  leaves no hover stuck); a press at 0.97 when the finger lands; a faded, not-allowed look when disabled; a green ring
  for the keyboard on every control (`:focus-visible`), and a green line on the field that has the focus. Delete is a
  link that turns red under the pointer, so the row's buttons stay the safe ones.
- **A finger's target is 44px** (Apple's 44pt) where a button is drawn smaller: an invisible margin round it on a
  touch screen; the tabs are 44px tall there.
- **The tabs of Saved games** are a WAI-ARIA tab list: Left and Right, Home and End move between them, one of them is
  in the Tab order, each section is its tab's panel. The handler runs on the window before `guardKeys`, which stops
  every key of an open dialog there so that the game gets none.
- **Less motion asked for** (`prefers-reduced-motion`): nothing slides, pulses or fades in; the long-press ring and
  the busy mark stay, as they tell the state.
- **On a phone held upright** (under 640px) each row of a list is a card: its name, then its size, date and place,
  then its buttons, all on the screen; the lists do not scroll on their own, the dialog does. The columns of a table,
  scrolled sideways, hid Play, Download and Get past the edge (the screens review, `test/screens.mjs`).
- **On a phone held sideways** (landscape, 520px high or less) the bar is a column of icons at the right edge, not a
  row above the game: the game has the screen's whole height. An iPhone showed the bar above taking an eighth of the
  height while the room beside the game stayed empty (21 November 2026); on a phone of 814 by 380 the game is now 608
  by 380 instead of 528 by 330. Full screen keeps its own place for the buttons (`layout.js`, barPlace).
- **Zoom stays off** (`user-scalable=no`), against the usual rule, on purpose: two fingers on the game are its mouse
  wheel and its right click, and a page zoomed by a pinch would leave the game half out of view. A pinch on the game
  zooms the game's picture only (Pinch to zoom, "On an iPad or another touch device"). Every field is 16px,
  so no browser zooms into one either.

## Settings

One screen for the account and the options (`settings.js`; design: docs/superpowers/specs/2026-12-01-settings-screen-design.md).
It is the Account dialog (`#account`) with four tabs: Account, Options, Patches and Backgrounds (on a phone the row
scrolls sideways, the chosen tab in view). The gear in the bar opens it on **Options**, the Account button
(and every sign-in link, the draw, Membership) on **Account**, which is account.js as before. Help keeps only help, with
a line that opens Settings, and **Colours**, a shortcut to the one Colours row of Options (shown once the game runs, as
the row is; supporter emails name the path Help, Colours): the choice comes into view with the focus, or, while the
colours are someone else's early access, the access line.

Options has two groups:

- **This page**: Language and Colours (early access `game-colours`), kept in this browser; Statistics is last, below the
  game's options, out of the way. Their blocks
  keep their old ids (`help-lang`, `help-colours`, `help-stats`), so loader.js and gamecolours.js run them unchanged.
- **The game**: the rows of the game's own options box (`src/recomp_rt/win/options_screen.c`), in its groups and order
  (Screen, Game, Squads), with its notes, less Remember window and Save folder (nothing to do in a browser), Online
  play (not supported in the browser yet) and Best attributes (Colours above). Before the game runs the group says to start it. While it runs the rows come from
  the engine each time the tab is drawn (`rt_web_options`: `name=value` lines) and a change goes to it
  (`rt_web_option(name, value)`, 1 taken, 0 refused; `src/recomp_rt/win/web_options.c`). The engine holds the change
  and makes it the next time the game waits for the player (`web_options_idle`, called from user32.c's idle rest),
  through `options_screen_apply`, the box's own apply: settings.txt is written by `options_set` exactly as a click in
  the box writes it. The row says "Applies when the game next waits for you" until Settings opens again.
  `RECOMP_TEST_WEB_OPTION=name=value` holds one change at the start, for a native run.

**Rules of the game in play** (features.js `rules-this-game`, Club Legends first; the owner's decision of 14 December
2026): Options ends with a Rules row that says where six rule options can change for the game in play (the game's own
Options box, Rules tab, rules.c `rule_game_changeable`). The page tells the engine at each `applyLocks`
(`rt_web_rules_this_game`, web_options.c): locked, the tab shows the game's values fixed as before; open, each of the six
has a button in its this-game column, with the original's confirm. Not offered in a network game, hosted or joined.

**Patches** has the options this site added to the game (Attributes above 20, School: wonderkids only, Any club's
finances, Your manager's attributes, Hidden attributes column, All jobs together (`all-jobs-together`), Chairmen's
attributes (`chairman-attributes`), History appearances (`history-appearances`: Split, Total or League, docs/research/2026-12-07-history-appearances.md), Board allows any fee (`board-allows-any-fee`, on its own group Transfers: the first
option that changes the game's decisions, docs/research/2026-12-05-board-veto.md), Squad size limit (`squad-size-limit`, in the
group Transfers: 50, 60 or 75 players in the squad of a club a human manages; a rule option of a new game, kept by the game, the
game's box has it on its Rules tab; docs/specs/2026-12-14-squad-size-limit.md), Pause on injury (`pause-injury-levels`: Off, Game's own warnings, Bigger knocks,
Every knock, with an info tag (the seventh field of its `GROUPS` row); stored as off, on, knocks_20 (strength 20 and up) and every_knock; injury_pause.c. It was a switch in the game's box for
everyone, so its lock is partial: Off and On stay open to every player on the page and in the box, and only the two new
levels wait, `options_lock_open`; the sixth field of its `GROUPS` row is that count): each with its own key in features.js, the fifth field of `GROUPS`), apart from the game's regular ones; they work as the rows of Options (the game's box has them too, on
Squads). A new such option goes on Patches by its key. While one is in early access and not open to the player, its
row has the locked line and the engine has it locked too (`rt_web_option_lock`, `web_options.c`): at its default, out
of the game's own box, settings.txt keeping the player's value; the page says so at the game's start and at each change
of account, and the engine makes the change when the game next waits for the player. **Backgrounds** is the Backgrounds section below.

**The choices follow the player** (`gameoptions.js`): a change in Settings, or in the game's own Options box (the page
sees settings.txt change, every 2 s), is kept in the account when signed in and in this browser's localStorage (`cm0102-game-options`) when not. Signed in,
the page sends only the options that changed (`POST /api/account/options { changes }`); the server merges them into the
account record's `options` (`/api/me` says `user.options`), one read-change-write at a time per account
(`cloud.mjs changeRecord`, which the statistics answer uses too), so two quick changes both stay. A change the server
did not take waits in that account's queue in this browser (`cm0102-game-options-pending:<email>`): the next start
counts it (over the account's) and sends it again. (Two server machines writing one account at the same instant are not
ordered: the store has no conditional write.)
Before the engine reads settings.txt at the start, the page writes those choices into it (`withOptions`; the player's
other lines stay), so a reload or another device of the account starts the game with them. Only the Settings rows go
(`KEPT_OPTIONS`); Display mode stays with the device. A signed-in account with none yet starts from the browser's.

`test/settings-check.mjs` checks the tabs, the moved blocks and the game's rows with the stand-in engine.

## Backgrounds

The game's background pictures, chosen in Settings, Backgrounds (a tab of its own) (`backgrounds.js`, `bgpics.js`; spec
docs/superpowers/specs/2026-12-03-own-backgrounds-design.md; features.js `backgrounds`, Club Legends first):

The choice (the list and **Use my own pictures**) is kept only with **Apply**, beside the list: on (and green) while
the tab shows a choice not kept yet; once pressed, "Applied: the game shows these pictures from its next start." The
game reads its pictures once, at its start, so with the game running Apply asks to restart it now (loader.js
`restartForPictures`, Restart Game's path: the saves stored first, then the page loads again; with a save in play the
question says that what was done since the last save is lost). No: the new pictures come with the next start. Leaving
the tab without Apply keeps the choice as it was.

A set's pictures and a player's own go into the game under a black layer of 40% (bgpics.js `DIM`, written into the
RGN files at the start), so the game's text reads on a bright picture; the tab's previews show them as dark. The
pictures kept (the set's on the server, own ones in IndexedDB and Cloud Saves) stay as they were.

- **The game's pictures** (default): nothing changes.
- **A set**: the admin page's Backgrounds tab makes sets of pictures for every player (`backgrounds.mjs`: the store's
  `backgrounds/index.json` and `backgrounds/sets/<set>/<pic>.jpg` with a thumbnail; `GET /api/backgrounds` lists the
  published ones). Only pictures the admin owns or may use.
- **My pictures** (Club Legends only, a lasting perk): added in the section (JPG, PNG, WebP; cropped to the screen's
  shape, kept as a 1600x1000 JPEG), up to 12, in this browser (IndexedDB) and in the Club Legend's Cloud Saves
  (`/api/backgrounds/mine`, the store's `backgrounds/users/<id>/`; deleted with the other cloud files when Cloud Saves
  end, cloud.mjs dropCloudFiles). Beside the game's pictures or a set, the box **Use my own pictures** adds them (ticked, and fixed, with "My
  pictures"; choosing a set or the game's after "My pictures" starts it unticked). A player who is no Club Legend sees
  that own pictures are a Club Legend's.
  - Each picture in IndexedDB names its account (the email); only that account's are shown, used and synced, so two
    accounts on one browser keep their own. A sync round is for one account: another signing in cancels it. Each
    request names that account (`X-CM-Account`, its email): the cookie is the browser's, so another tab may have
    signed in to another account before this tab hears of it; the server then answers 409 and the round stops, so no
    picture goes to the other account and none of its comes here.
  - A deletion leaves a marker in the cloud (`backgrounds/users/<id>/deleted.json`, listed as `deleted` by
    `GET /api/backgrounds/mine`; a PUT of a deleted id answers 410), so another device deletes its copy instead of
    sending it up again.

At each start, before the game reads `Pictures/pics.cfg` (setup_background_system 0x41b3d0, once), the page writes the
chosen pictures into the engine's memory file system as `/game/Pictures/bg01.rgn` .. (RGB565 RGN, 800x600 in classic,
1280x800 in widescreen, which the runtime draws as it is) and a `pics.cfg` whose `[NATIONS]` pool names them (LF ends:
the game keeps a CR on a line's last name and drops it). A set gives all its pictures at each start (40 at most), and the player's own
all theirs (12 at most). The pool goes in lines of 12 names at most (`Pool1:`, `Pool2:` ...), no longer than the game's
own 35-name line; the picker draws a line, then a name (0x41bfb0), and a native start showed a picture of the second
line. Each picture is a file of the screen's size in the engine's memory (2 MB in widescreen, RGN has no compression), so a
full set and 12 own pictures take about 100 MB on a computer. A phone or tablet (`pointer: coarse`) gets 16 at most a
start, at random (half each for "Use my own pictures" with a set, `startShares`), as 800x600 files (0.96 MB): the
runtime scales an 800x600 picture by 1.6 to cover the widescreen screen and cuts 50 rows off its top and bottom
(display.c, picture load 0x5e40d0), so the page draws the picture in the 800x500 between (`pictureFrame`; a native
start showed a frame drawn there on the screen's edges). About 15 MB. The start does not wait on the network for the game's pictures
(nothing is asked), nor for the cloud (its round goes on beside the game: own pictures are this browser's); a set's list
and pictures have 5 seconds, then what came, else the game's pictures. The game picks a background at random from
the pool at each new screen (0x41bfb0); in game it changes only with the game's own setting Background Changes on.

Another picture sends a game another way from the same save, as the game's own random pick of a picture does: the fades
allocate a block for each colour of the picture (0x5e30e0, 0x5e31e3; tools/release/make_intro_logo.py), so pictures of
other colours leave the game's memory otherwise, and later days differ (a pool of two test pictures, a new game, 14
days: another save; the same pool twice: the same save). The game's pictures, the default, change nothing.

`test/backgrounds-check.mjs` checks the choice, the files written at the start, no request for the game's pictures, a
set that does not come in time, a Club Legend's own picture to and from the cloud, two accounts on one browser, a
picture deleted on another device, all of a set and of one's own at the start, and the locked line; `test/bgpics.test.js` the RGN and the pics.cfg; `test/backgrounds.test.js` the server.

## The first-visit tour

Once in a browser, a moment after the game has started, a card beside each of the page's own buttons says what it is
for (`tour.js`): Saved games, Squad Hub, Keyboard and Right click (on a touch device), Full screen (where the browser
offers it: not on an iPhone) and Help, with Back, Next or Done, and Skip the tour. Membership has no step (the owner's
decision, 7 December 2026): the start box, the locked lines of early access and Help tell of it. The button it is about
wears a green ring. New players arrive from Facebook groups and the video guides and see a row of icons around the
game (on a phone, icons only; held sideways, a column), and one could not find the Editor.
The card sits below its button when the buttons are a row and beside them when they are a column, never over one of
them; it does not hold the game, and Escape ends it while it has the focus. Help's "Show the tour" runs it again. A
step whose button is not shown is left out (Right click on a computer; in full screen with the buttons folded away,
none: the tour then waits for a later visit). It waits for any card on the screen, and the cards wait for it ("Cards
and toasts"). The browser keeps `cm0102-tour-seen` in localStorage once the tour has ended, and a signed-in account
keeps it too (`/api/account/shown`, `tour: true`), so a new device does not show it again; a private window signed
out keeps nothing and shows it at each visit. `test/tour-check.mjs` runs it on a laptop, a phone held upright and one
held sideways.

## What's new

Once for each release of the site, a returning player sees one panel, What's new (`whatsnew.js`), at the very
beginning: before the start box and before the game starts. Got it closes it; it shows again only for a newer
release. For every player, not early access (the owner's decision, 7 December 2026). Its sections, in order, each left
out when empty:

- **A note** from the site to every player (`news.js` `note`, under its entry's `title`, with a button where `show` says:
  the note of 24 December 2026 and Your 2026 in CM, "Christmas 2026"; the note of 18 December 2026 and Open Online, "Online
  play"; each note is its own section with its own button). An entry of `news.js` shows from its `date` until its `until`.
- **Game update**: the Bosman Edition release in it, in one line (`news.js`).
- **New for you**: the features of `features.js` opened to this player since the release they saw last (the server's
  days: `/api/me` `early.opened`, the features opened in the last 90 days, `early.mjs` `opened`), and for a Club
  Legend the features still in early access for them, with the Early access badge. Each has an icon of where it
  lives, its name and one line (`title`, `line` and `where` beside its key in `features.js`, translated as every
  text), and Show me, which takes the player there (Squad Hub, Saved games, Settings on its tab, Help's pinch row),
  once the game runs.
- **Fixed**: short lines a player notices (`news.js`).
- **Coming soon**: for a player who is not a Club Legend, the features still early, by the day they open, and Become
  a Club Legend.

A release is an entry at the top of `news.js` (`id`, a day YYYY-MM-DD, and `date`, `game`, `fixed`); with several
releases not seen, the panel holds them all. A browser that has not played here (no game files, no tour seen) sees none: everything already out counts as seen,
and the latest release is marked seen at once (its account too, when that has seen no release anywhere).
What was seen is kept per person: signed out, in localStorage `cm0102-news-seen` (the guest's); signed in, with the
account (`POST /api/account/shown` `{ news }`, cloud.mjs `setShown`, only forward; `/api/me` `user.shown`) and in the
account's own key in this browser, `cm0102-news-seen:<a hash of its email>`, so a new device shows nothing seen
already. One never becomes another's: Alice's Got it does not mark Bob's account when Bob signs in on the same
browser, and a guest's does not mark the account that signs in after it (we cannot tell they are the same person).
Who is playing comes from `/api/me`: when it has not answered within 3 s, the panel waits for a later visit, and no
marker is read or written (the guest's is not an account's). A Club Legends' "for good" (`legends: true`) and a feature
without its `title`, `line` and `where` are not on the list (`listed` in `whatsnew.js`).
Help's first line, What's new, opens the panel at any time; a New mark there and a dot on Help's button show until the
latest release is seen. `test/whatsnew-check.mjs` runs the flow; `test/whatsnew.test.js` the content rules.

The same line names the release the site runs, "Game version: Bosman Edition 0.8.1": the `game` of files.json that
this tab loaded (no build id), so a player can tell support which version they are on; with no release known, nothing.
On the preview site (`CM_CHANNEL=preview`, files.json `channel`, or its box for a player it is not for) the bar shows
Beta beside the name; never on the main site. Information, not a feature: no key in `features.js`, so every player
sees it at once. `test/early-check.mjs` checks both.

**Replay the start** (the owner's beta): on the preview, Help shows an admin (and no one else) two buttons, As a
returning player and As a new player. Each sets `cm0102-replay` in sessionStorage and loads the page again, for one
visit. As a returning player is exactly a returning player who reloads: only What's new's markers go
(`cm0102-news-seen` and its accounts' keys), the account reads as having seen only the release before the latest, and
the tour stays seen, so the visit gives What's new, the start box and the cards, and no tour. As a new player clears
every marker of the start (also `cm0102-tour-seen`, `cm0102-draw-seen`, `cm0102-home-hint-seen`, and the account's
tour reads as not seen): no panel, and the tour once the game runs. `whatsnew.js` and the tour send nothing to the
server meanwhile, so it can be repeated; saves, game files and settings are left alone. The main site drops it.
Checked by `test/early-check.mjs`.

## Focus

(The owner, 12 December 2026: "we have initial focus on many screens, let's remove it".) A screen or dialog that opens leaves
`document.activeElement` on the page or on the dialog itself, never on one of its buttons or fields: nothing is outlined
before the player does anything, and no keyboard opens on a phone. `modal.js` (`openModal`) opens every dialog and puts the
focus on the dialog (`tabindex="-1"`, `dialog:focus` has no outline); Escape and Tab work as before. Check:
`test/focus-check.mjs` (CI, the "vault, editor…" group).

| Call | What | |
|---|---|---|
| `showModal()` of every dialog (browsers focus its first control) | became `openModal` | removed |
| editor.js, `search.focus()` after a save or data set opened (two) | the search field | removed (it opened the keyboard on a phone) |
| whatsnew.js, OK button | the panel | removed; Enter on the panel still closes it (an `onPageKey` handler) |
| yearcard.js, the X on open | the story | removed (Escape works on the dialog) |
| tour.js, Next at each step | the tour's card | the card itself has the focus (`tabindex=-1`, no outline), not a button; Escape ends the tour and Enter goes on (keyboard.js `pageOwns` includes `#tour`) |
| loader.js, `bigset-alone` of the large data set box | its first button | removed (no Enter default: the player chooses) |
| loader.js and touch.js, `canvas.focus()` (start of the game, a click, the end of the tour, a dialog closing, a page button used) | the game's picture gets the keys | kept: the game is not a screen with a control, and its keys need it |
| yearcard.js, back to the opener when the card closes; saves.js, `previousElementSibling.focus()`; settings.js, the select that had the focus before a redraw | return of the focus | kept |
| saves.js, the first item of a menu a click opened | follows the player's own action | kept |
| editor.js, loader.js (Saved games tabs), settings.js: arrow keys on a tab row | follows the player's own key | kept |
| settings.js, the option a link pointed at | follows the player's own click | kept |
| keyboard.js, the on-screen keyboard's field | the player pressed Keyboard | kept |

## Cards and toasts

The cards over the game come one at a time (`cards.js`): the statistics' question, the account's statistics notice,
the monthly draw's card and the move card. Each module shows its card as before; `cards.js` lets one of them show, in
the order they asked, and holds the others (class `card-wait`) until it closes. None shows before the game runs (a start
that stops shows them with its error box, as before), while
What's new is open or while the tour runs; a card marked `data-now` shows even then (a new Home Screen icon's "Your saves from the old icon", at
the start box; a move of the saves the player started, an address where the game no longer runs, the old address that opens the new one by itself). The tour waits
for any card. Toasts come one at a time too (`ui.js`): one that comes while another shows waits for it, each shows for
its own time (an error 8-12 s), and none is dropped unseen (`test/toast.test.js`).

## Languages

The page around the game speaks English and the nine languages of the game: Spanish, Portuguese, Italian, French,
German, Dutch, Danish, Norwegian and Swedish (`i18n.js`, the tables `i18n-<code>.js`). The game keeps its own
Language setting; the page does not change it. The language is the one chosen in Settings (Options, Language), else the browser's
first one the page speaks (`pt-BR` is Portuguese, `nb` and `nn` Norwegian), else English; `?lang=de` picks one for a
link. The choice is kept in localStorage (`cm0102-lang`). A change takes effect at once, with no reload: the open
dialog, the bar, the tour card and the start box are drawn again, and the game keeps running. Only the chosen table
is loaded.

The English is the key: `t('Saved {name}', { name })`, `tn(n, { one: '{n} save', other: '{n} saves' })` for a count
(each language's plural rules, `Intl.PluralRules`), and in `index.html` `data-t` (the text), `data-t-html` (a
sentence with a link or bold in it) and `data-t-attr="title,aria-label"`. A text missing from a table shows in
English, so a new feature never breaks a language. The modules the server imports too (`zip.js`, `savedit.js`,
`dataset.js`, `saves.js`, `upload.js`) never import `i18n.js` themselves (`tactics.js` does, and does nothing with it
on the server): their errors carry `key` and `vars` beside the English
message, and Saved games gets the page's `t` and `tn` when it is mounted. What stays English: the engine log and the
report to the developer, the server's own answers (its error texts, library names), save and file names, and the
legal pages, whose links say "(English)" in the other languages. The price from the server (`CM_PRICE`, "$5 a
month") shows its period in the page's language when it has that shape (`priceText`).

The tables were translated by machine; Help says so in the other languages and offers Send to the developer for a
better word. To change a word, edit its entry in `i18n-<code>.js`; to add a text, write it through `t` and add it to
the nine tables: `node web/test/i18n-delta.mjs [out.json]` lists the texts the tables lack and the entries whose English
left the page, `test/i18n-brief.md` is the brief for a translator (a person or a helper agent), and
`node web/test/i18n-table-check.mjs <code>` checks one table (missing, stale, placeholders, markup, plural forms). Push
the English and the tables together: the English alone leaves stale entries, and CI fails (the skill `web-languages`
has the steps). `node --test web/test/i18n.test.js` (and CI) fails on an entry whose English is no longer on the
page, a wrong `{placeholder}` and a plural without every form of its language, and lists the texts missing from a
table; with `I18N_STRICT=1` a missing text fails too. `test/i18n-check.mjs` chooses the language by `?lang=`, by the browser
and in Settings (with a dialog open), and sweeps the start box, the bar, the tour, Saved games, Account, Settings, Help, two toasts
and a refused upload with a stand-in table that marks every text: any English left outside the marks fails.
`test/screens.mjs <folder> de` takes every screen in one language on a laptop and a phone held upright and sideways,
and fails when a label, a tab, a dialog button or the tour card is cut or leaves the window. The statistics count
the people of the last 30 days by their browser's language (Statistics and the admin panel).

## On an iPad or another touch device

| Do | The game gets |
|---|---|
| Tap | A click |
| Drag | The button held and moved: scroll bars, the tactics board |
| Right click (the button in the bar), then a tap or a drag | The right button for that touch: a tap is a right click, a drag a right-button drag |
| Long press (a ring fills under the finger), then lift or drag | The right button, down when the ring fills and up when the finger lifts: a right click, or a right-button drag |
| Tap with two fingers | A click of the right button |
| Drag with two fingers | The mouse wheel: lists scroll with your fingers |
| Pinch with two fingers | Nothing: the page zooms the game's picture (Club Legends first, below) |

The game needs the right button for much of its tactics: a right click on a player, in the list or on the board,
opens his instructions (Passing, Tackling, Forward Runs, Marking and the rest). A long press is that click, but a
finger that wanders more than 12 pixels before 450 ms makes it a drag, and on the board a drag moves the player. On a
small picture (a phone) the limit is 10 of the picture's pixels, at least 6 on the screen: the rows of a list are a few
pixels high there, and a drag onto the next row must be a drag.

A substitution, or a swap of two players, is a drag of one player onto the other in the list (the drop at 0x8a1d22
calls `Tactics_Screen::swap_slots`, 0x8ab7e0). The game reads the mouse once a frame: its pump (0x68d520) handles
every message that waits, and the place it then uses is that of the last move (WM_MOUSEMOVE, 0x68d922; a button
message carries none). The page sent a drag's press and the finger's moves together, so the game read the press where
the finger had got to, two or three rows on. A drag that then starts and ends on the same player is a click on him, and
his page opens: a player on an iPhone could not make a substitution that way (21 November 2026). Now a press made by the page stands alone for
80 ms (`CLICK_MS`): the moves and a lift that come in that time wait and go after it.
The Right click button (`touch.js`, armRight) has no timing: tap it, then tap the player, and that one tap is the
right click; the button turns green while it waits and is off again after it. The long press shows a ring that fills
under the finger and, on Android, the phone buzzes when it becomes the right click. Both opened a player's
instructions on the real tactics screen with touch in Chromium (November 2026).

A player's run (the dashed arrow on the board) is a drag with the right button: the game drags a widget of flag 0x100
while the right button is held (`FUN_00561210`, `b67a38`; docs/research/2026-10-13-input-inventory.md 2.6). A player
on Reddit could not make one (14 November 2026): a long press and Right click then gave a right click only, the button
down and up at once. Now the long press puts the right button down when the ring has filled and lets it go when the
finger lifts, so a finger kept down drags with it; after Right click, the next touch is the right button's for its
whole length, a tap or a drag. On a Mac, Control and a click is the right button (a trackpad makes no other
right-button drag easily), but the browser reports the left button with Control, which the game took for a left
click: on the game, the page turns it into the right button from the press to the release (`mountMacRightButton`,
`touch.js`). The game reads no Control with a click, so nothing is lost. With a mouse the right-button drag worked
already (a run of the real engine in Chromium: the dashed target while held, the run after the release).

**Pinch to zoom** (`touch.js`; features.js `pinch-zoom`, Club Legends first): two fingers moving apart zoom into the
game's picture, up to 3x, about the point between them; moving together zoom out. While the two fingers stay down,
moving them moves the zoomed picture. A pinch that ends under 1.1x is the whole picture again, and so is a new size of
the page (the on-screen keyboard, turning the phone, full screen); a pinch under way then ends, and its fingers do
nothing until they lift. The two fingers' distance changing by 24 px before
their centre has moved 36 px (one step of the wheel) makes the gesture a pinch; the other way round it is the wheel,
zoomed or not, and a short two-finger tap is still the right click. One finger taps, drags and long-presses on the
zoomed picture as before. The zoom is a CSS transform of the canvas (index.html: `--zx`, `--zy`, `--zs`); SDL places
the mouse by the canvas's box, which the transform moves and scales too, so a tap lands on the picture under the
finger (sdl-check.mjs, with the real SDL backend). The page itself still never zooms (below). Until its day the
gesture is locked for players below Club Legend: a pinch does what it did before, and Help's touch table and the
option below show the locked line. Settings, Options has the option **Pinch to zoom** under Language, on a touch
screen only: on by default; off, a pinch does what it did before (the wheel). The choice is kept in this browser
(localStorage `cm0102-pinch-zoom`, `0` for off).

The game draws its text entries (a name, a search) on the canvas, so the device does not open its keyboard by
itself. When a text entry of the game takes keys, a "Tap to type" chip shows on the game's red title bar, at its
right end (`layout.js` `chipPlace`; at the entry's row it covered the column heads and the buttons under them, a
player's report); in full screen with the page's buttons over that corner it goes beside them on the same row, or
below them when there is no room, never under them: tap the chip, or the text entry, and the keyboard opens. The picture moves so the entry stays above the keyboard, and the keyboard closes when the
text is entered. The Keyboard button in the bar opens and closes the keyboard at any time. A mouse, a trackpad or a
keyboard connected to the device work as on a computer.

These need an engine built from this version of the code (`rt_web_type`, `rt_web_key`, `rt_web_picture` and
`rt_web_typing_row` in `src/recomp_rt/win/user32.c`): build it again after `git pull` (step 4). With an older engine
the page still runs; it has no Keyboard button then.

## As an app, and without a connection

Add the page to the home screen (on an iPad: Share, then Add to Home Screen) or install it from Chrome's address
bar. It then opens full screen, without the browser's bars. After one good start the page, the engine and the game
files are all in the browser, so it also starts with no connection (`web/sw.js`). With a connection the server is
always asked first, so a new version is used at once. This needs https, or 127.0.0.1 on your own computer.

Checked on the real engine (14 November 2026): one start with a connection, then the browser offline: the game started
in 4 seconds, its 467 MB of files all from the browser, and the save made before was there. The page check does the
same with the stand-in engine. Without a connection, Cloud Saves, sign-in, Send to the developer and the statistics
wait; the saves of the flight stay in the browser, and Cloud Saves send them once the connection is back. The browser
must have room for the game files (a browser that refuses them, as one with a full disk does, has nothing to start
from), and Safari deletes a site's files after 7 days without a visit unless the page is on the home screen.

**The kept copy is one release, whole** (`web/sw.js`, `loader.js` `keepCopy`; 12 December 2026). The page files and
files.json of a release go into a cache of their own (`cm0102-shell-r-<release>`, the release of files.json); the
engine is in `cm0102-shell-engines` under its version (a page of the code before this removes every engine but its
own from `cm0102-shell`); the pointer `/__copy/current` in `cm0102-shell` names the release that is the
copy, and moves only when that release's files are all kept and its engine too. A load that is cut leaves the copy
before it. The copy is made right after files.json came, on every load, and again from an error box or a blocked
start, so a load that never starts the engine (out of memory on an iPhone) refreshes it as well; before, only a
started engine did, and such a phone kept a copy that was weeks old. The worker notes for each tab where its page came
from (in the cache: a browser ends an idle worker). A page from the copy gets every file from that release's cache.
A page from the server gets its files from the server, however late: before, a script that took more than 6 s came
from the copy, an old script beside a new page. When the network fails for one file, it comes from the copy only if
the copy is the page's own release. The log says "this page came from the kept copy (release …)". A copy from before
this (one cache, no release) is used until the first whole copy is kept, then removed. The worker's tidy keeps, at most,
the copy's release, the releases of the tabs open now, and the engines those run: a tab still on the release before
can start its game with no connection after another tab made a newer release the copy.

A server that does not answer in 6 seconds (a machine waking up, often right after a deploy) gets the page from the kept
copy, with that copy's files.json, while the game files always come from the server. After a deploy their sizes then
differ from the list ("Seasons/names.tsv: 261848 of 261854 bytes", reports of 7 December 2026), which no retry mends.
On such a size, the page asks /version.json, and when the server has another release it loads again once, from the
server (release.js `reloadForNewer`, at most once in 10 minutes; web/test/stalepage.test.js).

## The monthly draw

Each month one signed-in player who joined wins a month of Club Legend (`draw.mjs`, `drawui.js`, `drawmail.js`,
`mail.mjs`; the spec `docs/specs/2026-11-29-monthly-draw-spec.md`; the rules `/draw-rules`, English and binding).

- **The page.** A card in the corner (once a month in a browser, until the player joins): Sign in to join, or Join the
  draw; Not now; the rules; last month's winner. Join: "I don't live in Italy" (with why: Italian law asks for an
  authorisation the site does not have; no country is asked or kept), "I am 18 or older" and "my name may be shown"
  (the three needed), "news by email" (not needed). Account has the draw's line (in it,
  drawn on, how many; Leave the draw). The winner gets a card once ("You won the draw!"), and Account says "Won in the
  monthly draw: Club Legend until …". The card and the line go while the draw is paused. It is for everyone, not Club
  Legends first: it is how players come to see Club Legend.
- **The news on the page.** In the month a draw is held, everyone sees once in a browser (signed in or out, in the
  draw or not; not the winner, who has the prize's card) a card with who won, the next draw's day, Join the draw (or
  "You are in the next draw"), and Become a Club Legend for one who is not one (`drawui.js`; `/api/draw` `last.you`
  tells the winner's own page).
- **The draw.** On the 1st of each month, from 00:05 UTC, the server holds that month's draw among everyone in it,
  named for that month (the December 2026 draw, 1 December), its record kept under the month before (an hourly check; a server
  down on the 1st draws when it starts). Who can win: an entry (its player said they do not live in Italy), no prize in the last 12 months, not paying
  for Club Legend. One winner with crypto's random index, from the entries sorted by id; the record
  (`draws/<YYYY-MM>.json`: entries, a SHA-256 of the list, the winner and the shown name) is written only if absent
  (If-None-Match, `s3.put(..., { ifAbsent })`), so Fly's two machines draw a month once. The prize, `prizes/<id>.json`
  (Club Legend for 30 days), counts in the account's level beside what it pays and an admin's gift (cloud.mjs `prize`),
  and ends by itself. Emails by Resend from `CM_MAIL_FROM` (`RESEND_API_KEY`; without it nothing is sent, the log says
  so): the prize at the draw (its dates and what it gives), and five days before its end (what happens after: the
  cloud saves are deleted two weeks after the prize ends unless the account has Cloud Saves by then; a winner who pays
  (Cloud Saves of their own) has no date and no word of deleting. The date, `deleteAfter` in the prize, is set with this
  reminder, from the plan then (the owner, 13 December 2026), never less than 13 whole days after it; no look at saves from
  before the prize or at any file's date; cloud.mjs `dropCloudFiles`); Become a Club Legend on Buy Me a Coffee's
  membership page with the account's email); HTML with a plain-text copy, in the language the player joined in.
  That rule is for draws held from 1 January 2027 (draw.mjs `NEW_RULE_FROM`, the record's month `2026-12`). An award
  drawn before it (the 1 December 2026 draw) keeps the rules published at its draw (505b650f): the draw wrote `deleteAfter`
  only for a winner with no cloud files then, and at the reminder (`originalTerms`) a winner who had files then, one with
  a file in the store dated before the prize began, or one where that cannot be told (a list that fails, no date from the
  draw) gets the original email ("until the prize end + 1 year; after that they may be deleted"), `terms: 'original'`,
  no `deleteAfter` (the draw never deletes them) and `keepUntil` (that day; none for a winner who pays). cloudend.mjs and
  christmas.mjs leave those files alone until `keepUntil`; after it, the rule for every account (told first). Such an
  award that ends with no reminder accepted gets the same `terms` and `keepUntil` from the draw's tick (C124), and until
  the draw has decided (no date, no terms, not reminded, not handed over) cloudend and christmas leave it alone too
  (christmas.mjs `drawHolds`, which also holds `NEW_RULE_FROM`).
- **The news after a draw.** Right after a draw with a winner, each player in it who ticked "news by email" when
  joining gets one email (`drawmail.js` `resultsMail`, in the language they joined in): who won, that they are in the
  next draw already (its day), what Club Legend gives and Become a Club Legend (Buy Me a Coffee, with the account's
  email). Not to the winner (the prize's email), a paying Club Legend, an admin, or one whose plan was not read. One
  email each 250 ms (Resend takes 10 a second), in the background; only the machine that wrote the draw's record sends.
  Each has a stop link, `/?news-off=<token>` (the account sealed with `CM_SESSION_SECRET`, 400 days: server.mjs
  `newsLinks`): the page asks first, then `/api/draw/news-off` turns news off and the player stays in the draw. The
  same address takes a mail app's one-click stop (`List-Unsubscribe`, `List-Unsubscribe-Post`); opened in a browser
  (a GET, a mail app without one-click) it goes to `/?news-off=<token>`, and changes nothing by itself. Each player's
  entry is read again just before their email (a stop during the batch counts; an entry not read gets no email), and a
  stop whose entry cannot be read answers 503 (the page: "open the link again in a minute"), changing nothing. Without
  `CM_SESSION_SECRET` no news is sent. A test: `node web/mailtest.mjs you@example.com en results`.
- **The use and the conversion.** While a prize runs the server counts the winner's days (`/api/me`), saves sent to the
  cloud, databases taken (`?direct=get`) and Scout searches (`/api/draw/use`, from the page, at most once a minute);
  the admin's Draw tab shows them with the winner's level now (paying or not).
- **A test email.** `fly ssh console -C "node web/mailtest.mjs you@example.com [lang] [reminder]"` sends the winner's
  email (or the reminder) as a draw would, "[Test]" in its subject, by Resend with the app's key.
- **The admin's Draw tab.** On / Paused, Skip a month, Draw now (a finished month from the first one on), past draws,
  the entries (email, news, joined), new accounts a month. Routes: `/api/draw` (the banner's state),
  `/api/draw/join`, `/api/draw/leave`, `/api/draw/use`, `/api/admin/draw`.


A player who pays for Club Legend (`/api/me` `user.paidLevel` `'legend'`) gets no invitation to the draw (the card and
Account's "Join the draw"): the prize is what they have. One already in the draw still sees "Leave the draw". A paying
Squad Player still gets it (the owner, 10 December 2026).
## The site's emails

By Resend (`mail.mjs`; `RESEND_API_KEY`, `CM_MAIL_FROM`; a reply goes to `CM_CONTACT`), HTML cards with a plain-text
copy (`drawmail.js`), in the player's language (the browser's at the first sign-in; the page's when they joined the
draw; else English):

| Email | When | Sent by |
|---|---|---|
| Welcome (`signupMail`) | the first sign-in: free play, the draw, what Membership adds and where to join | cloud.mjs `onAccountCreated` → server.mjs |
| Thank you (`welcomeMail`) | a Buy Me a Coffee membership starts, starts again, or moves up a level (by level) | cloud.mjs `onMemberStarts` → server.mjs |
| Goodbye (`cloudEndMail`) | a membership has ended: sorry, tell us why, the cloud saves kept until a day, Join again | cloudend.mjs |
| You won (`winnerMail`) | the monthly draw: the prize, its dates, what it gives | draw.mjs |
| The end is near (`reminderMail`) | five days before a prize ends: the day the cloud saves go, Become a Club Legend; to a winner with Cloud Saves of its own: a Squad Player (who pays, or a gift) goes back to that level with the cloud saves kept, a Club Legend keeps it all and is not asked to join; no word of deleting. A membership that could not be read: no reminder and no deletion that hour, tried again the next | draw.mjs |

`node web/mailtest.mjs you@example.com [lang] [signup|welcome-squad|welcome-legend|welcome-supporter|goodbye|reminder|reminder-squad|reminder-legend]`
on the app (`fly ssh console -C "…"`) sends one as a test, "[Test]" in its subject; with no kind, the winner's.

## When Cloud Saves end

From `CM_CLOUD_GRACE_FROM` (29 December 2026; the terms say so) an account's cloud files are kept two weeks after its
Cloud Saves end, then deleted (`cloudend.mjs`, each hour, from that day; no email before it). An account with cloud
files and no Cloud Saves is noted (`cloudend/<id>.json`), and an hour later, if still so (a failed read of a membership
must not frighten a member), gets a goodbye: sorry to see you go, tell us why (a reply goes to `CM_CONTACT`), its
cloud saves kept until the day, Join again; the two weeks start only when Resend accepts that email (a failed send, or
no `RESEND_API_KEY`, is tried again each hour and nothing is deleted until it goes); and two weeks on, checked once more, its files go (cloud.mjs `dropCloudFiles`: saves, data sets,
tactics, unfinished uploads). Cloud Saves again before that (joining again, a gift) removes the note. A draw winner's
prize has its own two weeks (`prizes/<id>.json` `deleteAfter`), which need its reminder accepted (a prize that ends with
no reminder sent goes to this rule instead). So do the cloud saves of the Christmas week ("Christmas 2026" below). Until the files go, the account can list and download its own saves left
in the cloud, read only (`GET /api/saves`, a save, `?direct=get`; no upload, deletion or sync): Account shows how many
and until when, and lists each save with its own Download, and Download all, which downloads every save one after the other (the
.sav file of each, unpacked as it comes: no zip, so no 4 GB limit; the browser may ask once to allow several downloads;
Upload in Saved games takes them back). The email: `drawmail.js` `cloudEndMail`
(`node web/mailtest.mjs you@example.com en goodbye` sends it as a test). `CM_CLOUD_GRACE=off`: none of it.

**The 30-day backup** (the owner, 13 December 2026). Every deletion of an account's cloud files (this rule, the draw prize,
the Christmas week: cloud.mjs `dropCloudFiles`) first copies them on the store to `backup/<id>/<deleted at>/<their own keys>`
(saves, data sets, pictures, tactics, the year ledger; unfinished uploads are only deleted), where no page, sync or API of
the account looks. `purgeBackups` (each hour, the main site, server.mjs) removes a backup 30 days on, with a log line of the id
and a count. The admin page (People, an account's details, **Cloud backups**) lists them by date and restores one
(`GET`/`POST /api/admin/backups`): each file returns under its own key, one that exists again is not overwritten, and an account
with no Cloud Saves meets the normal rules again (told first, two weeks). The account's own deletion (`DELETE /api/account`)
is a real, immediate erasure: no backup, and every backup of an earlier deletion (`backup/<id>/`) goes with it before it
reports success (`eraseBackups`; a failed removal means the account is not deleted, and the request can be repeated).
The deletion's forget steps include the backups (`deletionSteps`, so a cleanup left by a restart erases them), the hourly sweep
erases the backups of an account that is gone (deleted before this), and a restore is refused for an account that is gone. privacy.html says "Deleted cloud saves may stay in our backups for up to 30 days".
The browser's own saves are never touched by any of it (`test/cloudsync.test.js`).

## Christmas 2026

The design: `docs/superpowers/specs/2026-12-07-christmas-design.md` (agreed with the owner on 7 December 2026). A gift to
every player, not a feature of the game: no early access (the year story has its `features.js` line, `year-story`,
`everyone: true`, only to record it and its check). Every date is in `christmas.js`
(`CHRISTMAS`), for the page and the server alike; each window is from its first moment to the next day's 00:00 UTC.

- **Christmas week as a Club Legend** (24 December 2026 00:00 to 1 January 2027 24:00 UTC): every signed-in account is
  a Club Legend. The server decides (cloud.mjs `planOf`, a date window: `createCloud({ christmas })`, which server.mjs
  passes unless `CM_CHRISTMAS=off`; the tests' sites have none). A higher level stays and none goes down: the level is
  the highest of the account's own, a prize's and Christmas's. `from` is `'christmas'` while Cloud Saves come only
  from it, and `/api/me` `user.christmas` `{ until }` while Christmas raises the level, so Account names it "Christmas
  Club Legend until 1 January". `cloudOwn` and `ownLevel` leave Christmas out (the draw's rules read them).
- **The end** (`christmas.mjs`, each hour, the main site only, like the draw): the cloud saves of an account that had
  Cloud Saves only through Christmas follow the draw prize's rules, never `cloudend.mjs`'s goodbye. A day before the
  start, `christmas/2026/had.json` lists the accounts with cloud files from before (by the files' dates, so a list made
  late is right): theirs keep the rule for every account. From the end, for two days, each other account with cloud
  files and no Cloud Saves of its own (no prize with its own two weeks) gets `christmas/2026/<id>.json` and the
  reminder email (`drawmail.js` `christmasMail`, the prize's warm words: "Hope you enjoyed Christmas as a Club Legend.
  Your cloud saves stay until {date}: download them, or keep them with a membership."). `deleteAfter` is set only
  when the email is accepted: two weeks after the end (16 January 2027 00:00, "until 15 January"), never less than 13
  whole days after the email; a failed send is tried each hour and nothing is deleted without it. At `deleteAfter` an
  account with Cloud Saves then keeps them; else its cloud files go. `cloudend.mjs` asks `covers(sub)` and leaves those
  accounts alone. The page: Account's line with the saves to download (read only, as today), and the same line once
  as a toast at the page's start (never over a game). The records hold the account's id only; an account deleted
  loses its record (server.mjs `forgetSteps`).
- **Pretend the date is …** (Help, an admin on the preview only: `createCloud({ pretendOn })`, `channel === 'preview'`):
  20 December, 24 December, 2 January, 15 January or Today. `POST /api/admin/pretend { day }` sets a cookie; `/api/me`
  then answers as of that day's noon, as for a player without a level of its own (`planOf(user, fresh, { at,
  asPlayer })`), with `pretend: day`, and the page's clock for Christmas (`christmas.js` `pageNow`) follows it. The
  server's own gates are untouched: the admin keeps every right. The page reloads at each change.
- **"Your 2026 in CM"** (`yearcard.js`, 20 December to 6 January, for everyone, signed in or not): the year story, a
  Spotify-Wrapped-style story made in the browser from the saves in the user folder (local ones and the cloud saves the
  page has brought here), read as the Season review reads them (`career.js` `review`), and at its end the card to share
  (the owner's mockups, `docs/design/year-story/`, 10 December 2026; `features.js` `year-story`, `everyone: true`: no
  early access, a Christmas gift). `yearSummary` sums the year over every career (one in two saves counts once): the
  finished seasons, the record (matches, wins, draws, losses, goals), the biggest win and worst defeat (by the margin,
  then the goals), the best scorer and the player of a season, the biggest signing and sale, the trophies won, the
  clubs, and the manager type (`managerType`; its rules in `docs/design/year-story/README.md`). Play time is not in a
  save, so it is left out.
  - **The slides**, in order, each only when the saves have something for it (`storySlides`): the intro (seasons
    finished, careers), the clubs, the work (matches, wins in green, the W/D/L bar, goals for and against), the night to
    remember (the biggest win), your hero (the best scorer, the player of the season), the big money (the biggest
    signing and sale), the cabinet (the trophies, as badges), the one that hurt (the worst defeat), your manager type,
    and the card. No career at all: one slide that says so.
  - **The controls**: full screen on a phone, a phone-shaped frame on a laptop; a tap on the right goes on, on the left
    (30%) back, a hold pauses, a swipe sideways goes on or back; each slide goes on by itself after 6 seconds
    (`SLIDE_MS`), its bar at the top filling; the arrows go on and back. The X at the top right (44 px, named Close),
    Escape and a swipe down on a touch screen close it; a click outside the frame does not (the owner, 11 December 2026:
    the backdrop close of review C93 is gone); the focus is on the X when it opens and goes back to Help's button when
    it closes. On a laptop the sides around the frame carry the current slide's own background, darker towards the
    screen's edges (about half its colour at the frame, black at the edge), and change with the slide (a fade; at once
    with reduced motion).
    "Skip to your card" goes to the card. With
    prefers-reduced-motion nothing moves and no slide goes on by itself (a tap does).
  - **A slide shared**: each slide but the card has a small share button: the slide as a picture, 1080 x 1920
    (`yearcardart.js` `drawSlideArt`), to the system's share sheet with the card's short link, else saved.
  - **The invite before the game** (`loader.js` `yearInvite`; the owner, 11 December 2026; `features.js` `year-invite`,
    `everyone: true`; mockups `docs/design/year-story/invite-*.png`): once in this browser while the story is on
    (localStorage `cm0102-year-invite-2026`), for a player with at least one save here, signed in or not (`vault.js`
    `savesInStorage` reads the browser's storage, read only, before the game runs), the page shows the story's card
    alone: "Let's wrap up your 2026.", "Watch your year" (the story, read from the browser's storage) and "Start the
    game" (the game, or the start box first when files are to be fetched). The game only starts after the choice, so it
    is never over a game. Afterwards the pill "▶ Your 2026 in CM", with a ✕ inside (32 px, named Close), is the way in
    (the owner, 12 December 2026: "I liked this kind of wrap 2026 year style button, just add an X to close"; mockups
    `docs/design/year-story/invite-chip-*.png`; `loader.js` `yearChip`, `yearPill`): above the start box while it shows,
    and in the bar, after the status, on every other screen of a laptop or a tablet (it takes no row of the game's). A
    phone's bar has no room for it: there the start box's pill and Help's line are the way in. Full screen and a phone's
    side bar leave it out. The pill opens the story; its ✕ closes both for good in this browser (localStorage
    `cm0102-year-chip-2026` = `closed`, this year's: next year's story comes back) and never opens the story; in a game
    the keys go back to the game. It took the place of the strip under the bar (11 December), by the owner's choice.
    Help keeps its line. No save: no invite, no pill. Still (nothing moves). The checks' stand-in site turns it off
    (`createApp({ yearInvite: false })`, files.json `yearInvite: false`; demo-site.mjs unless a check asks), so the
    other checks never meet it in its window.
  - **The card** (the last slide, `docs/design/year-story/final.html`): "That was your year / Show it off", the card (a
    PNG of 1080 x 1350, `yearcardart.js` `drawCardArt`: the trophies in gold, seasons, wins, the best scorer, the biggest
    win, the manager type, Merry Christmas and cm0102.app), the note, then the buttons: Share… (the main one: the
    system's share sheet with the PNG wherever it takes a file, a computer included; with the line and the link where
    it takes none; with no share sheet, the picture to the clipboard, "Copied"), Facebook (#1877F2), X (black, a light
    border) and WhatsApp (#25D366) with white marks (their share pages with a line and the short link, drawn inline: no
    script of theirs; they cannot carry the picture), and Download, an icon, each at least 44 px. One row where it fits;
    else (a narrow phone, a longer Share…) Share… takes the first row and the four icons the second, spread evenly. No list of facts above the card and no Close at the bottom (the owner, 10 December 2026).
    The saves stay on the device; the card's figures and names go to the server for the share link (below). Help has it
    while it is on, and the note of 24 December has its button (whatsnew.js `show: 'yearcard'`, which waits for the game
    to run). A first small piece of the Career diary (`docs/features/ideas/career-diary`).
- **The card's link** (`yearlink.mjs`, `yearcardart.js`; the owner's choices of 10 December 2026): Share…, Facebook, X
  and WhatsApp share a short link, `https://cm0102.app/y/<id>`, whose preview in those apps is the player's own card.
  - `POST /api/yearcard/link` (the page, as soon as the story opens): the card's figures only (seasons, trophies,
    clubs, up to three trophy and club names, the biggest signing, the best scorer, and since the story the wins, the
    biggest win with its opponent and the manager type; the language, the year), checked
    field by field (at most 4 KB; whole numbers in range; names of letters, digits and a few marks, at most 40 each, at
    most three in a list), 20 a minute an address, never logged ("a link made"). They are kept in the store as
    `yearcards/<id>.json` `{ f, at }`: the figures and the day, no account and no address. `<id>` is 11 url-safe
    characters (66 bits), a keyed hash of the figures (HMAC-SHA256, a key derived from `CM_YEARCARD_SECRET`, the same on
    the main site and the preview, else `CM_SESSION_SECRET`): the same card gets the same link, kept 90 days from the
    last time it was made. Without the store or a secret: 503. The page shares the address of the site that made the
    link (its own origin with the id, review C90): a link made on the preview names the preview, which serves `/y/`
    to bots and people without a sign-in (its gate covers only the game's files); after the promote the main site
    names itself. The main site must not get a page that makes short links before its server serves `/y/<id>`. Until the link is back, or if it fails, a share carries the bare
    `https://cm0102.app`; an icon tapped meanwhile opens its window at once and sends it on when the link comes.
  - Kept 90 days: older is gone on read already, and deleted by a sweep once a day on the main site (`sweep`, by the
    store's time of the record; the preview shares the bucket and runs none). It deletes only the version it listed
    (If-Match on the listed ETag): a card opened again between the list and the delete rewrites the record, the
    store answers 412 and the refreshed link stays. Tigris's docs say a DELETE with a failed condition answers 412
    but list If-Match only for PutObject; a store that ignores it deletes as before (`cloud.mjs` logs which, "the store
    honours If-Match on DELETE").
  - `GET /y/<id>`: for the apps' preview bots (`CRAWLER`) a page with the Open Graph and Twitter tags (`og:image`:
    `/y/<id>.png`, 1200 x 630, `summary_large_image`), in the card's language, every field escaped; a person is sent
    on to the game (302 `/`). An unknown or expired id, or no id at all: everyone to the site (302 `/`, so a bot sees
    the site's own preview); its picture is a 404.
  - The signed links of the first days on the preview (`/y/2026?d=…&k=…`, the figures in the link, `k` a keyed hash)
    still show their card; nothing makes them any more.
  - A record kept before the story (no wins, biggest win or type) still decodes and draws with what it has (clubs in
    place of wins, the biggest signing in place of the biggest win). A link's `d` is at most 1600 characters (the
    story's figures with every name 40 accented letters: 1202).
  - `GET /y/<id>.png` (and `/y/2026.png?d=…`): the card drawn by the server with the page's own drawing (`drawCardArt`, the wide shape)
    on `@napi-rs/canvas` and the bundled font DejaVu Sans (`fonts/`, its licence beside it). Pictures
    cached by their bytes (24 MB at most), one drawing at a time (at most 4 waiting), at most 120 drawings a minute in
    all and 30 from one address (an IPv6 /64 counts as one; the counts kept for 5000 addresses at most, the oldest
    dropped first); over any of these, the plain card from `yearcard-default.png`.
  - The server's one dependency: `@napi-rs/canvas`, pinned in `package-lock.json` with its integrity hashes. The stage
    installs it on the host (`deploy/stage.mjs` `stageDeps`: `npm ci --omit=dev --os=linux --cpu=x64` into
    `stage/deps/node_modules`, again only when the lock changes, the musl build dropped), and the Dockerfile only
    copies it to `/app/node_modules` (its own layer, about 36 MB): the image build needs no network. It failed in a
    cloud session, whose proxy and CA do not reach into `docker build` (the preview deploy of 10 December 2026).
    `--no-deps` stages without it. Without it (not installed, or it fails to load) the server starts as before and the
    picture is `yearcard-default.png`. Locally: `cd web && npm ci`.
  - The card's line says "Made in your browser from your saved games, which the card only reads. To make the share
    links, the card's figures and names are kept on our server for 90 days." privacy.html, "Your year card", says the
    same at length.
  - Untested before a deploy: the apps' own preview tools (Facebook's Sharing Debugger, X's card validator); the tags,
    the PNG and a bot's request are tested here (`test/yearlink.test.js`).
- **The page at Christmas** (`snow.js`, 20 December to 1 January): snow on the start screen (a canvas in `#stage`,
  under the start box, `pointer-events: none`) and a Santa hat on the badge. While the game runs the snow keeps
  falling around the game picture (the margins and letterbox): the game canvas's box, measured each frame (resize, full
  screen, pinch zoom), is cleared from every frame, so not a flake covers anything played. When the picture fills the
  whole stage there is no margin, and so no snow once the game runs. Once a visit, when the game first
  shows (its menus), a lighter snow falls over the picture too for 20 seconds and fades out over 2 (the owner, 10
  December 2026); a save's load or a new game (the engine's progress line, loader.js `log`) stops it at once. About 30 frames a second, at most 120 flakes; the
  browser stops it in a hidden tab. None with `prefers-reduced-motion` (the hat stays). Settings, Options has
  "Christmas snow and hat" while it is on (this browser: localStorage `cm0102-christmas-off`). Not early access, no
  `features.js` key (the spec: a gift, not a feature).
- **Paying players** (`/api/me` `user.paying`: Squad Player or Club Legend by payment, from planOf's `paid`; not
  Christmas, not a gift, not an admin): the note's `notePaying` (a thank-you, no word of free Cloud Saves), Account's
  "Club Legend until {date}: … A Christmas thank-you for your support." in place of the gift's line, and never the
  after-Christmas line, toast or email (they have Cloud Saves at the end: no record, no `kept`). An admin's pretend day
  keeps the admin's real payment and drops the rest (the admin level, a gift), so it shows what the admin's own
  payment would see.
- **The note of 24 December** in What's new (`news.js`: an entry with `note`, `show` and `until`). An entry of
  `news.js` now shows from its `date` (the page's clock, an admin's pretend day included) until its `until`
  (`whatsnew.js` `outOn`), so the note waits for 24 December and goes on 2 January. In ten languages; its English is the
  owner's approved text.
- Checks: `test/christmas.test.js` (the windows' edges, a higher level stays, the pretend, the end's rule with cloudend),
  `test/yearcard.test.js` (the card's facts), `test/christmas-check.mjs` (CI: Account on each day, the warm line, the
  pretend switch only for an admin on the preview, the card from Help with its PNG, the snow and hat on their days,
  stopped by the game, off with reduced motion and with the switch, the note on 24 December and not on 23 December or
  2 January). A CI run from 20 December to 6 January sees the snow, the hat and the note in the other checks too: they
  are out of the way of every control (the snow is under the start box and lets clicks through).

## The move to a new address

The page moves from its fly.dev address to `cm0102.app` (`docs/specs/2026-11-29-move-to-cm0102-app-spec.md`,
`move.js`). A browser keeps a site's data per address, so a player's saves, older copies, data sets, tactics and the
page's choices stay at the old address until they are moved. One server serves both addresses; `CM_MOVE_DATE`
(YYYY-MM-DD) starts the move, `CM_MOVE_TO` (else `CM_PUBLIC_URL`) is the new address, `CM_MOVE_OLD` (else the app's
fly.dev address) the old ones; `files.json` gives the page the move and its dates.

The months below are the defaults; `CM_MOVE_STOPS_MONTHS` and `CM_MOVE_ENDS_MONTHS` (`none`: never sent on) change
them, so the card's dates stay true (move.js `moveFromEnv`). The owner's period (8 December 2026): 12 months of the
game and Cloud Saves at the old address, then the card only, never sent on (`CM_MOVE_STOPS_MONTHS=12`,
`CM_MOVE_ENDS_MONTHS=none`).

- From the day, for three months: both addresses run the game. The old one shows the move card above the start box:
  Move my saves (or Go to the new address when this browser keeps nothing), and Later (back after a day). The card
  names the last day.
- Months three to five: the old address runs only the card (and a line in the start box); the game no longer starts there.
- After five months the server sends every request to the old address on to the new one (301), Fly's check aside.
  Saves still left at the old address in a browser stay in that browser, out of the page's reach.
- `www.` of the public address goes on to the address itself (the sign-in knows only that one).
- Until then (8 December 2026) the old address is a site of its own for the cloud (cloud.mjs `origin`): a change from its
  page (the Origin of the address the request came to, and `x-cm`) is taken, its sign-in comes back to it and its
  sign-out works, so a player there keeps Cloud Saves. For that, its Google callback
  (`https://<old address>/auth/google/callback`) stays registered in Google's console, and the bucket's CORS rules keep
  its origin (`corsOrigins`: the fly.dev address is in them by default), for as long as the old address runs (with
  `CM_MOVE_ENDS_MONTHS=none`: for good). Only the addresses the move lists, from its day until it sends visitors on;
  any other Origin is refused as before. A refusal names the site
  (`site`, CM_PUBLIC_URL), and the page then says "Cloud Saves work at {site}: open the game there." in place of "sign
  in again" (account.js).

Move my saves opens the new address (`/?move=1`), and the two pages talk with postMessage, each checking the other's
address (the new page takes records only from the old addresses and only from the page that opened it). The records go
as the browser keeps them: IDBFS's store of the user folder (`/user`, `FILE_DATA`), the vault's store and its parts.
A Blob passes without being read, one record at a time, each answered, so a large save is never in memory twice; the
new page checks each Blob's size. Nothing is overwritten (`planMove`): a file there already the same (size and time)
is left, another one is written as "Name (moved).sav" ("(moved 2)" …), a data set with a file that differs moves whole
as "Set (moved)", and the game's own files at the top of the user folder (settings.txt, game.cfg) stay as the new
address has them. The page's choices go when the new address has none (language, the statistics answer and its id,
the tour seen, the colours, the shortlists); its state (the tab's turn, the vault's marks, the cloud's notes) does not.
Only a whole move is remembered: after a partial one the card asks again. Cloud Saves members move the same way
(each save checked one by one: a member can keep saves only in this browser). From month three, and after a failed
move, the card has Download all: a zip of the player's files written from the stored Blobs (`exportFiles`), since
Saved games no longer opens at the old address. The new page takes nothing while another tab there plays the game (its next save of the user folder would remove what
came), and starts its own game only after the move. The old address keeps its copies and remembers the move
(`cm0102-moved`): at its next visit it opens the new address by itself, with Stay here this time and Move again. A
Cloud Saves member's saves come from the cloud at the sign-in on the new address anyway (one sign-in per address).
The admin Overview counts the browsers that moved and their saves (`/api/stats/moved`, no id).

On an iPhone or iPad Home Screen icon (`navigator.standalone`) the card has no Move my saves: such an icon keeps its
storage apart from Safari's, and the move would land in Safari. It offers Download all (to Files) and the steps to
upload the zip in a new icon, and says to keep the old icon until the save opens in the new one. The new icon with
nothing in it says once where the saves are (docs/specs/2026-11-29-move-to-cm0102-app-spec.md).

## Browser requirements

The page checks the browser before it downloads anything, and stops with the reasons when the game cannot run:
no WebAssembly; no JSPI, when the server has no Asyncify build (Other browsers); or no room for the engine's memory (`memcheck.js`: the page asks for what the engine takes at its start, a memory of
896 MB with a 4 GB maximum, in a Worker that is ended as soon as it has answered, so that memory is gone before the
engine's own is made; without a Worker, in the page. On an iPhone or iPad only a memory of one page with that
maximum, in the page, as a second large memory before the download costs the tab there. An engine refused its memory
later, at its start or when a large game grows, gets the same words, "This browser cannot run the game", with the
size the game needed then). See "The engine's memory" below. After Start it compiles the engine once, before the game files
download, so a browser that lacks a WebAssembly feature of the engine stops there (not on an iPhone or iPad, for its
memory: there such a browser stops at the engine's start). The engine's file is asked for again once after 2 s when it does not come (the network,
or the service worker's own fetch: an iPhone back on the tab, 10 December 2026); a second failure says "The engine did
not load: The server did not give …", not that the browser cannot compile it (`engineBytes`, vault.js). After a save's
load the log has one line with the engine's memory and the guest heap's high-water ("page: after Loading game data: …"),
to compare the two engines. A device with no mouse, or a
browser that keeps no data (a private window), gets a warning but may start.

## Other browsers

The engine of step 4 needs JSPI, which Chrome 137 and later have, and Safari 27 and later (WebKit, WWDC26): so an
iPad or iPhone on iPadOS or iOS 27 runs it in every browser, Chrome included (all of them are WebKit inside). Older
Safari, and every browser of an iPad on iPadOS 26 or before, need a second build of the engine, with Asyncify in place
of JSPI. The server serves both, and each
browser gets the one it can run (`web/engine.js`): JSPI where the browser has it, else Asyncify.

Firefox (on a computer or Android; not Firefox on an iPhone, which is WebKit) gets the Asyncify build although it has
JSPI, when the server offers one: six Firefox players (155 to 162) on the JSPI engine had the run's promise rejected
with `undefined` and no error, three just after the tab was hidden and once after the vault's `too much recursion`
(`docs/research/2026-12-16-claude-marked-errors.md`, group 4). It reads the game files from the browser's cache as it
did on JSPI (`asyncifyReads` `webkit` or `all`; `memory` puts them in memory), and the engine log says `Firefox gets
the Asyncify build`.

For the preview (the owner decides on everyone): Asyncify is slower in Firefox. Firefox 155, the engines of 16 December
2026, `memory-check.mjs --firefox`: a new game 70.7 s on JSPI, 81.7 s on Asyncify (+16%); 14 days of holiday 24.0 s
and 32.0 s (+33%); the settings screen about the same (9.8 s, 9.4 s); the two saves byte-identical. The way back to JSPI
for a Firefox player: the page's address with `?engine=jspi` (a bookmark of it; the address keeps nothing between
visits), or localStorage `cm0102-engine` = `jspi` (the browser's console) for good; the engine log then says `chosen
with ?engine=jspi`. `memory-check.mjs --firefox` ("Tests") prints the times of the start, the new game and the holiday
for either build.

A test switch: `?engine=asyncify` in the address (or localStorage `cm0102-engine` = `asyncify`) makes a browser that
has JSPI run the Asyncify build too, when the server offers one; `?engine=` is the normal choice again, and the address
beats the stored value. The other way: `?engine=jspi` (or localStorage `cm0102-engine` = `jspi`) gives the JSPI build
in a browser that has JSPI, Firefox included (its way back, above); without JSPI it is the normal choice. Like
`?vault=0` the address keeps nothing: it is read at each load. A
forced Asyncify engine reads the game files from the browser's cache (as an iPhone does by default), also on a
computer and whatever `asyncifyReads` says, and keeps the saves in the vault, as JSPI does. The engine log
says `chosen with ?engine=asyncify`. Without the option nothing changes.

Test plan on an iPhone (iOS 27, Safari has JSPI): open the page with `?engine=asyncify` after the address; the Engine
log (Help, Send report) starts with `page: engine /engine/asyncify/ (asyncify build, version …); chosen with
?engine=asyncify`, and the report's engine field says `asyncify …`. Start, then create a new game (the step where iOS
closed the tab); the log must say the game files are read from the cache, not held in memory, and "the vault: N files
(…) stay in the browser's storage until the game opens them". The saves of the vault stay there; saves an earlier
Asyncify visit kept in the user folder move into the vault ("N files of the user folder moved to the browser's storage
(the vault)").

```bash
cd ~/Projects/cm0102-web
source ~/emsdk/emsdk_env.sh
emcmake cmake -S . -B build-web-asyncify -G Ninja -DCM0102_EXE=$HOME/cm0102-game/cm0102.exe -DCM0102_WEB_SUSPEND=asyncify
cmake --build build-web-asyncify --target cm0102_recomp
ls build-web-asyncify/cm0102_recomp.wasm
```

The server finds it in `build-web-asyncify` beside `build-web` (or at `CM_WEB_BUILD_ASYNCIFY`) and prints
`second engine, for browsers without JSPI: …` when it starts. The season tables come from `build-web`. The stage for
Fly takes it too (`web/deploy/README.md`). Engine log, first lines, names the build a browser runs:
`page: engine /engine/asyncify/ (asyncify build, …)`.

What to know about the Asyncify engine:

- It is larger and slower: Asyncify adds code to every function that may be on the stack when the game hands time
  to the page, and in the recompiled game that is nearly every function. The build takes longer too.
- Its saves are in the vault, as with JSPI (10 December 2026, the owner's go): an iPhone on the Asyncify engine read
  every stored save into memory at the start (IDBFS, or the vault's restore), and iOS closed the tab in a loop. The
  engine's open and read wait for the browser's storage through its Asyncify, as for the game files (The game files out
  of memory): a save is read in pieces of 4 MB, one wait for its Blob and one per piece, not one per open; a save
  opened to be written comes in whole, as with JSPI. A call of the page into the engine while the game sleeps (keys,
  options, Play, the data set choice) cannot wait: none of them opens a save, and one that did would get EIO, not a
  hang. The data set choice is a plain call there (`choicePromising`). An Asyncify engine built before 8 December 2026
  (no Asyncify for the page) or `asyncifyReads` = memory keeps every save, older copy and data set file in memory, as
  before: a player with many saves can run the tab out of memory; Saved games, Download all and Delete keep the folder
  small.
- The engine needs 896 MB of memory at its start, and more as a large game grows (Browser requirements, "The
  engine's memory"). An iPad with little memory refuses it, and the page says so before it downloads anything. Try it
  on a real iPad before you tell players it works there.

## The engine's memory

Design, measurements and the checks: `docs/web-port/memory-reserve.md` (section 10 for what was built). In short:

- Up to 0.8.1 the engine had the desktop's layout of guest memory: the game's heap at 0x70000000, so the
  WebAssembly memory was grown to 1,920 MB before the game's first instruction, although a new game writes about
  270 MB of it. Chrome on Windows counts every page of a WebAssembly memory against the tab once it is made, written
  or not; a 32-bit device seldom has 1,856 MB of address space in one piece.
- Now the browser build has the **compact layout** (`src/recomp_rt/rt_layout.h`): its own data from 0x01000000
  (between the game's image and its stack), then the stack as before, the static block at 0x11000000, the player
  search's zone at 0x13000000 (256 MB, one constant: `RT_ZONE_SIZE`), the host function names, and the heap from
  **0x30000000**. The memory starts at **896 MB** (`-sINITIAL_MEMORY`, `host/web.c` `WEB_START`) and grows with the
  heap, 64 MB at a time. The desktop builds keep their layout.
- Why the heap is not lower: the game's later days depend on the heap's addresses modulo 512 MB (found in a game of
  every league: with the heap 32 MB higher or lower it was another game by day 60, with it 512 MB or 1 GB away the
  same game). 0x30000000 is the desktop's 0x70000000 less 1 GB, so the browser plays what the desktop plays and what
  the engine of 0.8.1 played, and a save made before goes on as it would have, while the heap stays
  below 256 MB. Past that (a long game of every league) the desktop and 0.8.1 cross 0x80000000 and this layout does
  not, as the original never did: such a game goes another way from then. The lowest place, 0x24000000, would
  start at 704 MB and send large games another way.
- The page asks the browser for those 896 MB before it downloads anything (`memcheck.js`), in a Worker that is ended
  as soon as it has answered, so the check's memory never lives beside the engine's.
- The engine's own data and malloc heap have 240 MB (0x01000000 to 0x10000000). A game with changing rules holds
  176 MB of it from its new game on (the same after a season and in a game of every league; 134 MB with the Winter
  2025 database; 61 MB without changing rules). `host/web.c` `__wrap_sbrk` checks every growth of that heap and stops
  the game with "the browser build's own heap is full" before a block could lie in the game's stack
  (`test/memory-check.mjs --host-full`). The memory breadcrumb carries that heap and its room, so a report shows the
  margin.
- The same game, checked: the saves of the two layouts differ only in the addresses they store, each moved by its
  region's shift (`tests/smoke/smoke_run.py --ref-moved`), natively for England and for every league (120 days) and
  in the browser itself, the engine of this layout against the same code built with the old one. A save made by
  either layout loads in the other.
- `-DCM0102_COMPACT_LAYOUT=OFF` builds the engine of 0.8.1 again; `memcheck.js` `ENGINE_NEED_PAGES` must then be
  0x78000000 / 65536 (`test/memcheck.test.js` holds the three numbers together).

## Online play (network games between browsers)

Spec: `docs/specs/2026-12-14-browser-online-play-spec.md`; research: `docs/research/2026-12-14-browser-online-play.md`.
The original's network game runs as on the PC: the host runs the game and sends its screens, a human manager draws
them and sends clicks. In the browser the network under it is new:

- **The engine** (`src/recomp_rt/host/net_web.c`): a network inside the tab. TCP between sockets of the engine itself
  (the original's loopback test passes), relay links that the page holds, and no UDP that leaves the tab. The lobby
  (`win/lobby.c`, its browser half) and the relay (`win/relay_web.c`) have no threads: they hand their work to the page.
  The PC's code above them (`net_core.c`: the join check, the framing, the click rule; `net_lobby.c`; `invite.c`) is the
  same. The version of the join check is the version of online play (`files.json` `play`, server.mjs `playVersionOf`):
  the game's release and the engines' builds, not the page files, so a page-only deploy keeps running games joinable
  and both tabs of a game run one engine (JSPI and Asyncify of one build play together: the same C code, only the wait
  for the browser differs). A tab of another engine is refused before it joins, in the page's words (`online.js`
  `versionLine`): the host and you run different versions of the site's game, reload the page. An engine deploy still
  ends the joins to games hosted before it (the host reloads and hosts again); a page of before this change sends the
  site's release, which never matches, so it gets the same refusal (its own older words), never a desync.
- **The page** (`online.js`, `Module.cmOnline`): the lobby's calls with the host pass (`/api/online/host-pass`), the
  heartbeat, the relay's WebSockets and their batches, and a host's resume after its connection broke (a phone that
  switched apps: the relay keeps the human managers up to 10 minutes). The engine only pulls from it; it never calls the
  engine, which may be asleep.
- **The lobby and relay**: `online.mjs`, its own Fly app (`deploy/README.md`, "Online play's relay"). The site names it
  with `CM_ONLINE_URL` (`files.json` `online`); without it online play is off.
- **The Online panel** (the owner, 16 December 2026: players could not find others to play with): the bar's Online
  button (only where the server names a lobby) opens a panel with three tabs, Open games, My games and Host and join. Host and join
  is what was Settings, Online, as it was; Settings has no Online tab any more (the owner, 16 December 2026: the Online
  button is the one place). What's new's Show me for `online-play` opens Host and join.
- **My games** (features.js `online-my-games`, Club Legends first; `onlineui.js` drawMine, `online.js` myGames;
  docs/specs/2026-12-16-online-my-games.md; a player asked how to play again after the first session): the careers this
  browser hosted and the games it joined, from the browser's storage (`cm0102-online-codes`, whose records also keep
  the game's name, database, human clubs, season, date and the time of the last heartbeat; `cm0102-online-joined`, the
  codes joined and the game as the lobby showed it at the join). Nothing beyond what the game sends the lobby: not the
  host computer's name, not the join's name (a computer key), never the host token. A hosted career: code and link
  with Copy and Share, C170's line when its code was in Open games, Host again (the original's Restore Network Game
  steps with the career's name, whether the code stays: `hostAgainCode`, the same rule as `lobbyHost`), Remove (the
  row is hidden; the code stays the career's, and hosting it again shows it again). A joined game: whether the host is
  online (the lobby's `relay-state`, asked once per game when the tab opens and on Refresh), Join again (as Join),
  Remove. Host again is one click (`reloadpause.js` `restoreNetworkGame`, the engine's Restore Network Game walk) for a
  career whose save file name the online save gave (`online.js` `keepCareer`, from `onlineSaved`): a game in play is
  closed first as Play does (asked, Restart Game, then the walk once the start screen is back: `cm0102-host-again` in
  sessionStorage), the window closes so the game's screens show, and the walk's refusals and ends are said in plain
  words (3 a game in play, 8 another save opening, 9 no save, the rest: do it by hand) with the steps where they help.
  Without the file name, or on an engine without the walk, Host again shows the steps as before.
- **Open games** (features.js `online-open-games`, Club Legends first; `onlineui.js`, `online.mjs`; the owner, 16
  December 2026, with a tester's feedback: most want one against one, and a career's places should stay its managers'):
  - **The host** (Host and join): "List my game in Open games" is on by default, and while the game is online a bold
    line at the top of its lines says so ("Listed in Open games: up to {max} players from there, you included …") with the tick
    beside it. The host's choice lasts until that game closes; the next hosted game decides anew. Not listed by default:
    a career with other human managers (more than one human club in the lobby entry), whose places stay its managers'
    (the original takes them back when they rejoin: `setup_assign_restored_network_managers` 0x8387e0 makes a manager
    with a password computer controlled until its owner returns, 0x83888d..0x8388a5, and a rejoin opens Manager
    Status, `setup_on_network_player_joined` 0x838a80; from docs/research/2026-10-27-network-code-reading.md, section
    7); its line says why, and the host may tick it. "Players from Open games, you included": 2 (one against one) to
    16, 2 by default; the original has no limit of its own but its 16 places (section 1). The limit is Open games'
    only (C169, the owner, 16 December 2026): friends with the link or code always join, up to 16. An optional nickname (kept in the browser,
    never an email: the lobby refuses one with `@` and filters it as names are); with none, the finder shows the clubs.
  - **The lobby**: `POST /v1/games/<code>/listing { nick?, max, listPass }` with the host token, `DELETE` to unlist. The
    list pass (`onlinepass.mjs`, `l1.…`, its own key) comes with the host pass when the account may list: a Club Legend
    while Open games is early (or has no day yet), then every host; the lobby lists a game only with a list pass of the
    game's own account. Players: the host and the human managers who joined from Open games (a finder row loads
    `?join=<code>&via=open`; the join says `via: "open"`, its ticket and relay channel are marked). Friends with the
    link or code, and the places a career keeps for its managers, do not count. Once Open games' places are taken,
    the game leaves the list at once, and the lobby and the relay refuse an Open games join (`game_full`: the game's
    "game full" box and a toast that a friend with the host's link can still join); a join by link or code is taken
    up to 16 as before. A stranger who reads a code in the list and joins with it as a code counts as a friend: the
    lobby cannot tell them apart. A listing shows for `LIST_SECONDS` (70) after the
    listing or the host's last heartbeat that says `listed: true`, while the host is connected to the relay; it goes
    with the game. A heartbeat with `listed: false` ends it, and one without `listed` keeps nothing. Listing and
    unlisting are the lobby's writes (20 a minute from one address).
  - **Unticking** (the owner's report of 16 December 2026: the page said off before the lobby did, and the heartbeats
    kept the game listed): the line says "Removing your game from Open games…" until the lobby confirms (the DELETE,
    or a heartbeat with `listed: false`, sent from the moment of the untick). A temporary failure (no answer, 503) is
    tried again after 1, 3 and 9 s (`online.js` `UNLIST_RETRY_MS`); a lasting one says "Still listed in Open games:
    removing it did not work. Try again." with Try again, never "Not listed". The listing ends at the next heartbeat
    the lobby takes, or 70 s after the last one that kept it.
  - **The finder** (`GET /v1/open-games`, every 20 s while in view): the listed games of the page's own version, newest
    first, at most 100, "1 of 2 players". A row joins as a code does (`?join=<code>`, asked first when a game runs).
  - **One code for a career** (`online.js`): the code and host token of each game name and database are kept in the
    browser (`cm0102-online-codes`, at most 20); hosting the same game name again registers with them, so a friend's
    old link or code works next time. A code another hosting holds now is refused (`code_in_use`) and the game gets
    a new one, as when the lobby does not know the token. A code that has been in Open games (C170) is kept only for
    a hosting that is listed too: an unlisted hosting of that career gets a new code, which becomes its code. Unticked
    during a hosting, the code stays that game's, and the line says that anyone who saw it can still join (a game
    password, or a new hosting, makes it private).
  - **Kick**: removing a joined player is the game's own Kick (Bosman Edition Options, Network tab), which Host and join
    names while a game is online.
- **Who** (Online, Host and join: `onlineui.js`): joining a friend's game is free for everyone, signed in or not. Hosting is
  features.js `online-play`, Club Legends first, and after its early days for members (Squad Player and higher) for good:
  the tab shows the locked line, then "Hosting is for members · joining is free", and the engine refuses the game's Start
  Network Game to anyone else (`host/net_web.c`, the bind on the tab's adapter); the server's host pass makes the same
  check. "Friends on the PC game may join" (`online-plain-pc`, the same rules) lets friends on the standard PC game join
  through CM01/02.app Link (untested with real 3.9.68), and, where the relay names its PC address, with no download
  (`online-pc-address`, Club Legends first; below, "Joining from the PC game by address"). A friend's invite is `?join=<code>`: a card says how to join
  from the standard PC game instead (the app's download, and what Windows SmartScreen shows), and the game walks its own
  screens to the game (Network Play, Join Network Game, the game's row); the game list holds only that game. An invite
  is used once (`invitenote.js`; the owner, 17 December 2026: an old invite came back on every load of an app window,
  "Unable To Join"): the page takes `join` and `via` out of its address as it starts, a restart before the engine takes
  the invite (the memory reload, the reload for a newer release) finds it in a note in the tab's storage (10 minutes at
  most), and the hop and a new tab pass it on in their address. Once the engine took it, the note follows the joined
  game while it is live (renewed each second, 2 minutes without a sign of it and it goes). A reload in that time does
  not walk back: a card offers "Back to the online game (code)" or "Not now: my own games", once, with no countdown (the
  owner, 17 December 2026: "give ability to select not online"); Back joins as the code does. The game ending, the
  player leaving it, or the game no longer in the list takes the note off. A friend
  whose host switched apps sees "The host has paused the game". A host with an open game is asked before the page
  closes.
- **Joining from the PC game by address** (features.js `online-pc-address`; `onlinepc.mjs`;
  `docs/specs/2026-12-17-online-pc-by-address.md`): the relay app takes the standard 3.9.68 game's own TCP connection on
  port 6667 of its dedicated IPv4 and carries it to the host as a plain channel, as Link does on the friend's PC. The
  original sends nothing on a typed-address join but the connection (no code, no name), and its list question never
  leaves the friend's own network, so the friend first presses Join from the PC game on the invite card (on that PC):
  the page calls `POST /v1/games/<code>/pc` on `CM_PC_ARM_URL`, a host name with only an IPv4 record, which checks the
  game password as any join does and arms the friend's IPv4 for 2 minutes. The first connection from that address
  uses it up; any other connection is closed at once, before anything is counted for its address (C192). The host's
  page sends `pcAddress` (register and heartbeat) only while "Friends on the PC game may join" is ticked and the
  feature is not locked for it, with the site's PC pass (`onlinepass.mjs`, `c1.…`, beside the host pass for a Club
  Legend while early, then every host); the relay turns it on only with a PC pass of the game's own account (C193); the friend's page then drops
  its own invite, so it does not join as a browser manager too. Limits and deploy: `web/deploy/README.md`, "Joining
  from the PC game by address". Untested with a real 3.9.68 game.
- **CM01/02.app Link's download** (`linkdownload.mjs`, `GET /download/link-windows`; the owner, 15 December 2026):
  the Windows installer of the newest `link-v<version>` release of this repository's GitHub releases
  (`.github/workflows/link-app.yml`), sent from the site's own address as an attachment with its own file name. The
  release `link-updates` (the app's `latest.json`), drafts, prereleases and other tags are never it. The release list is
  read at most every 10 minutes and the file once for each asset, kept in memory (a few MB). No release yet: 404 with
  a plain line, and the page (which asks with HEAD) shows no download. No sign-in; at most 10 downloads a minute from
  one address (429 past it); GitHub down: 502. Online, Host and join has "Download CM01/02.app Link for Windows" under
  "Friends on the PC game may join", and a friend's invite card links there too. Checks: `test/linkdownload.test.js`
  (a mocked GitHub), `test/online-check.mjs`. Run once against the real GitHub on 15 December 2026 (release
  `link-v0.1.0`): HEAD and GET 200, `CM0102.app.Link_0.1.0_x64-setup.exe` (GitHub writes the name's spaces as dots;
  the name is kept as GitHub gives it), 2,292,286 bytes, starting `MZ`; its `.sig` and `latest.json` were not taken.
- **The host's invite** (part of `online-play`, its gate; the owner, 15 December 2026; one window since 16 December 2026:
  "invite and online are separate buttons, it's the same region"): Online, Host and join says "Your game is online.
  Invite a friend" with the code and its copy icon, the link, Copy link and Share. Share hands the link to the browser's
  share sheet (`navigator.share`) and copies it where there is none; a sheet the player closes does nothing. The bar has
  no Invite button and the page no floating card. While the game is online the bar's Online button wears a dot and opens
  Host and join (one click); the window also opens there once for each hosted game (`online.js` `hostInfo().session`),
  not at a reconnect or a resume, and not over another open dialog. Where Open games is locked for the player, Online
  already opens on Host and join, so nobody loses the invite. (`test/onewindow.test.js`, invitecard-check.mjs.)
- **Starting to host**: only from the start screen, as in the original: Network Play, then Start Network Game (a new
  career) or Restore Network Game (a saved one). A career opened with Restore Saved Game is a single-player game: the
  tab says how to host it (Game Options, Save Game; Game Options, Restart Game; Network Play, Restore Network Game).
  Every outcome of hosting is in the tab and a toast (the owner's report of 15 December 2026: no link and no reason):
  the game open (where its link is), the host pass that did not come (a deploy, no answer: "not available right now",
  and the page asks again every minute, `online.js` `fetchHostPass`), a refusal (sign in, Club Legends or members
  only), and a game that hosts while the game's Online play option is off (`win/net_lobby.c` tells the page,
  `lobby_host_offline`).
- **A refused relay socket** (the owner's report of 15 December 2026, iPhone: "the relay does not answer" while
  joining): a browser cannot read why the relay refused a WebSocket, so after a socket that closes before it opens the
  joiner asks `GET /v1/games/<code>/relay-state` (`{ host: connected | away | not_connected, seats }`) and the game's box
  gives the real reason: the host not connected, the game full or gone, and "the relay does not answer" only when the
  relay is fine but this browser's socket still fails, or the relay does not answer at all. A host whose relay socket
  fails three times in a row sees "Your friends cannot reach your game now" in the tab and a toast. The page log names
  each step (`online: join …`, `online: host relay: …`), so a report shows where it stopped. A friend who joins while
  the host is away (the owner's test: host and friend on one iPhone, in two apps; switching apps pauses the host's page)
  gets the game's "The host of this network game is away" box and a toast in their language that says hosting and
  joining on one phone does not work. The join does not wait for the host: the game's screen waits at most 16 s in a
  join (`relay_web.c`), and on one phone the host cannot come back while the friend's app is in front.
- **A host's reload is a pause** (features.js `online-reload-pause`, Club Legends first; `reloadpause.js`;
  docs/specs/2026-12-16-online-reload-pause.md, the owner's decisions of 16 December 2026). Without it, a host's
  pagehide ends the game at once (C145). With it, while the game is open online: every 5 minutes (the first ask at
  once) the page asks the game for the online save, which the engine writes at the next human turn as
  `<career> (online).sav` beside the career's own save and never over it (`win/net_session.c` `save_online`; Save Game's
  name and Exit Game's "Save Game Before Exit" are kept as they were). At pagehide (a reload or a closed tab: the
  browser does not say which) the page keeps a note (`cm0102-online-resume`) and closes the relay socket with 4005
  and no DELETE; the relay holds the game 5 minutes (`RELOAD_HOLD_SECONDS`), also with no friend, and friends get
  `{"t":"away"}` then `{"t":"reload"}` ("The host's page reloaded or closed"). The next page offers "Resume your
  online game": the engine restores the newer of the two saves on Network Play, Restore Network Game
  (`win/play.c` `rt_web_play_network`), the game registers with its stored code and token, and the relay ends the old
  friends' channels with 4006; their pages wait until `relay-state` says the host is connected and load the invite
  link again (`online.js` `takeRejoin`). Friends type the game password and their manager password again (no
  password is stored). An old relay with a new page: a reload is the host away as before, and the game gets a new
  code; an old page with a new relay: as before.
- **Hosting from a phone** (an experiment, features.js `online-phone-host`, Club Legends first; `phonehost.js`): a phone
  is an iPhone, an iPad or an Android device, from the user agent as `account.js` `deviceName` tells them (the same rule
  as the cloud's large saves in `loader.js`). A phone hosts only where that key is on for the player as well as
  `online-play`; the server cannot tell a phone, so the host pass does not check it. While a phone hosts, the page holds
  a Screen Wake Lock and asks for it again each time it is in view; with none (no API, or refused), the tab says to set
  Auto-Lock to Never (iPhone: Settings, Display & Brightness). The tab says "Keep this page open; switching apps pauses
  the game for your friends". When the host leaves the page (switches apps), the page asks the game to save, at most
  once in two minutes: the engine saves at its screen loop, as a host's quit does (`win/net_session.c`), and the page
  stores it at once. It saves only at the human turn (between days, review C154): during the day's work or a match
  day it answers that it could not, and the host is reminded to save often when back. Back on the page, the relay connection comes back at once (`online.js` `wake`,
  `resume=1` with the byte counts; a connection that died while the page was frozen and gives no pong in 5 s is let
  go). Untested on real phones; `test/phonehost-check.mjs` plays it with an emulated iPhone and Android phone.
- **Checks**: `test/online.test.js`, `test/onlinepage.test.js`, `test/opengames.test.js` (the lobby's Open games and the list pass), `test/opengamespage.test.js` (the page's listing and finder) and `test/phonehost.test.js` (in `npm test`); `test/online-check.mjs` (the tab and its gates); `test/phonehost-check.mjs` (a phone hosts, leaves the page for a minute and comes back); `tests/online/browser_two_pages.mjs`
  plays two pages of a real engine build through a local relay (it needs the game files and an engine build);
  `tests/online/browser_restore_host.mjs` hosts a saved career (Restore Network Game) and checks the link and the toast.

## How it works

- Memory (`src/recomp_rt/host/web.c`, `src/recomp_rt/rt_layout.h`): WebAssembly has one memory of at most 4 GB, so a
  guest address is a memory address. The browser build has the compact layout: its own data starts at 0x01000000,
  between the game's image and its stack, and the static block, the player search's zone and the heap follow the
  stack (0x11000000, 0x13000000, 0x30000000). The memory starts at 896 MB and grows as the game's heap grows. Every
  block of the game sits where it sits on the desktop inside its region, so an address differs from the desktop's by
  one constant per region, and the game is the same ("The engine's memory").
- Time: the game's screen loop never returns. With JSPI the runtime's sleeps hand the time to the page: the idle
  sleep, and a short one at least every 12 ms while the game polls for input (`rt_web_yield`). Inside the game's long
  work, where it polls for nothing, the page gets a moment every 100 ms (`rt_web_breathe`) from two hooks: the
  random function (0x90cfc0, which a day's processing calls without end) and the steps of the game's sorts: the swap
  of the C library's qsort (0x9454d5) and the two comparators of `PlayerStats::PlayerStats` (0x7bfd50), which a new
  game runs for seconds while it sorts every player's history. It froze the page for 1.4 s and 0.7 s in Chromium;
  now 0.19 s at most (21 November 2026, `docs/superpowers/specs/2026-11-21-sort-breathe-design.md`). A third hook is
  the C library's fread and fwrite (0x945bfe, 0x945ce6, every 4th call): "Save Compressed" packs a save with the
  game's run-length packer zwrite (0x932e10) and unpacks it with zread (0x932c30), which call nothing else the page
  waits on. A 60 MB career froze the page 2.3 s while it was saved and 1.3 s while it was loaded, and a player saw
  Chrome's "Page Unresponsive" (22 November 2026); now 0.27 s and 0.16 s at most, the load as long as before.
  The AI's transfer work of a day (CONTRACT_MANAGER::daily_update 0x4c7ac0, the Shortlist_Manager filling every
  club's shortlist) also called the random function too seldom: a holiday of the same career had 10 to 21 tasks over
  0.3 s a minute, up to 1.3 s. Three more hooks count as sort steps: qsort itself (0x945333, any comparator),
  CONTRACT_MANAGER::get_contract (0x4cf5a0) and human_manager_is_human_club (0x600a50). The same holiday: none over
  0.3 s, the days as fast; a new game: none over 0.3 s.
- A hidden tab (another window in front, a minimised one): the game goes on. Emscripten's sleep waits with
  setTimeout, and Chrome runs a hidden tab's timers once a second, then after five minutes once a minute, so the
  game's days all but stopped until the player came back (22 November 2026). While the tab is hidden, the page's
  wrapper of the engine's sleep (`loader.js`, stoppableSleep) waits through a small dedicated worker's timer instead
  (`ui.js`, workerTimer), which the browser does not slow so; in view, the engine's own sleep runs. A run of the real
  engine with the tab hidden throughout (a new game and a holiday) took its usual time, and the game was the same
  (`-seed 7`). JSPI engine only; Safari on an iPhone or iPad stops a hidden tab whatever its timers do.
- A tab in view with a game that waits for the player: the engine sleeps 1 ms at each input poll, about 240 times a
  second, and Emscripten's sleep makes a new timer each time. Chrome frees a timer's objects only in a full collection,
  which an idle game does not cause: the tab grew 6 MB a minute, to about 230 MB more after 40 minutes
  (`docs/research/idle-memory-growth.md`). So in view the wrapper waits for a sleep of up to 16 ms on one repeating
  4 ms timer (`ui.js`, tickTimer; `test/ticktimer.test.js`); a longer sleep keeps the engine's own. Two more things rest
  while the game only waits (JSPI engine only): the busy sign's animation after 10 seconds in which nothing happened
  (`ui.js`, mountBusy; it goes again at the player's input and when the engine works more than 8 ms between two
  sleeps; `?busyrest=0`), and the sound's node, which is taken off its output after 3 seconds of silence while the
  page asks SDL for the blocks itself, and goes back on at the first block that sounds, which is kept and played
  (`ui.js`, restingSound; `?soundrest=0`). Never in a hidden tab: there the mixer is silent while its voices play, the
  game waits for a sound to end, and the page's timers are too slow to ask in its place. `test/idlerest.test.js`, and page-check.cjs's JSPI case with the browser's
  real sound nodes. `?ticksleep=0` in
  the address takes the engine's own sleep for every length, to compare. JSPI engine only.
- Files: the page puts the game files into Emscripten's file system before `main` starts; the runtime's POSIX host
  (`host/posix.c`) reads them as on Linux. The page keeps the game files in the browser's cache storage, each under
  its version (its SHA-256 in the manifest), so a later start downloads nothing. With a JSPI engine, the files larger
  than 64 KB are placeholders that the game reads from the cache in pieces (The game files out of memory). The user folder `/user` is kept in
  IndexedDB (a save at once, everything else every 15 seconds and when the tab is hidden or closed), and the page
  asks the browser to keep its storage.
- SDL2 is Emscripten's port: it draws on the canvas, takes the mouse and keys, and plays the sound.
- The canvas (`web/layout.js`): SDL takes the size of a canvas that CSS sizes, at each resize event of the window. The
  page gives the canvas whole multiples of the picture's shape (8 by 5, or 4 by 3), so SDL's window and the canvas's
  own pixels keep that shape exactly and the runtime's scaling fills them; the page sends a resize event when its
  layout changed the size.
- Touch (`web/touch.js`): SDL's own touch handling knows only the left button. The page takes the touches of the
  canvas before SDL and sends it mouse and wheel events, which SDL reads as from a real mouse.
- Typing (`web/keyboard.js`): a hidden text field of the page gets the device's keyboard; what is typed goes to the
  runtime, which hands it to the game one key at a time. The runtime tells the page which row of the picture a text
  entry is on.

## The year ledger

`yearledger.js` (its records, page and server), `yearbook.js` (the page's looks, its storage and sync); the owner's
design of 10 December 2026. A save holds only the game's dates, so the year card (`yearcard.js` `yearSummary`) counts
every season of the saves: a season finished in 2026 and one in 2024 look the same. So from December 2026 the page keeps
a small ledger, so that next December's story counts only what a player achieved that year. No feature of its own: it
shows nothing and takes nothing (no `features.js` key; the story that reads it will be one).

- **What it holds:** per career (manager and its first season's year and club: `yearSummary`'s key, so a copy of a
  career in another save counts once), each finished season (`<year>/<club>`) with the UTC day the page first saw it
  finished and its facts (club, league and place, trophies, record, biggest win and worst defeat, top scorer, player of
  the season, biggest signing and sale: `factsOf`, a few hundred bytes), and each running season with the day first
  seen. The facts are kept, not read again from the saves later: a finished season never changes, but its save can go
  (deleted, written over with an older copy, a career started again under the same name, a cloud save replaced), and
  December's story should still tell the season finished in March. Limits (`cleanLedger`): 200 careers, 1,500
  seasons, names of 60 characters; 1 MB in the cloud.
- **Light first, facts when the player opens** (review C96): the page's own looks never open a whole save beside the
  running game, on any device. A look records a new season with its day and what the light read has (year, club,
  league, place), marked `p: 1`. Its whole facts are filled (`fill`) when the player opens the year card (its careers,
  `mountYearCard` `onCareers`) or a Season review (its career, `mountReview` `onCareer`: only its seasons without facts
  are reviewed), which read the save anyway; the day stays the first seen. A season whose save goes before that keeps
  only the light facts: `careersOfYear` gives it `partial: true` and `record: null`, `yearSummary` counts it as a season
  at its club (no trophies, signing or scorer of it). In a merge the earliest day wins, with whole facts from either
  side.
- **Cost:** the light read is the Saved games row's (`hasSeasonReview`, now `career.js` `openSeasons`): the save's
  header, the tables SaveGame reads, `general.dat`, `nonplayer.dat`, `staff records.dat` and `staff history.tmp` (3.0
  MB compressed in an England game by 2011, docs/research/2026-12-07-save-size.md). Not measured on a 448 MB save (none
  in this session); the whole open (`openCareer`: also the player stats history, 10.8 MB compressed by 2011, and the
  fixtures) happens only when the player asks.
- **When it looks** (`createYearLedger`): 20 seconds after the game starts (the saves are readable then), 30 seconds
  after the last save (`soon()`, from the saves' watcher in loader.js: a debounce, each save moves it, review C97), and
  when the year card opens. Every look first waits while the game writes a save (breadcrumb.js `crumbs.saving()`, the
  engine's `rt_web_saving`; checked every 2 s, for 5 minutes at most, then it waits for the next look). A look skips
  each save whose size and time it has seen (this browser's own list, never sent); a changed save is read light only.
  One look at a time.
- **Where:** in this browser, localStorage `cm0102-year-ledger` (with the page's other small records; it survives
  reloads; clearing the browser's data for the site, or a private window, starts it again from that day: the seasons
  then in the saves are seen that day). For an account with Cloud Saves also in the cloud: `GET`/`PUT /api/yearledger`
  (cloud.mjs, `yearledger/<sub>.json`, `{ ledger }`, checked with `cleanLedger`), written by the store only over the
  version last read (`x-base-etag` passed on as If-Match, or If-None-Match: * for the first; a 412 is a 409 to the page,
  which reads and merges again, 3 rounds), so two devices writing at once cannot drop each other's seasons.
- **One ledger per account** (the owner's asks of 10 December 2026): in the browser under `cm0102-year-ledger:<id>`
  (`/api/me` `user.id`, the first 16 hex of SHA-256 of `cm0102-account:<sub>`: never the email), a guest's under
  `cm0102-year-ledger`. They are never merged: on a shared browser the first account to sign in may be someone else's,
  and an account's ledger records the saves it sees from its first look anyway (a guest's seasons then get the day of
  that look, at worst a later year). A change of account (`setAccount`, from `account.onAccountChange` and the cloud's
  start) begins a new epoch: a look, read or write on its way under the account before is dropped when it comes back.
  Every request names the account the page means (`x-cm-account`); the server answers GET with its `account` and
  refuses a PUT for another (403), so a switch in another tab, whose cookie this tab's requests carry at once, never
  sends one account's ledger to the next. Each sync merges both
  ways (`mergeLedgers`): per season the earliest day wins, with its facts. It syncs when the cloud starts (and at a
  sign-in), and after a look that recorded something or after a sync that failed. Without Cloud Saves (signed out, or
  a plan without them: 403) only the browser's. It goes with the cloud saves (`dropCloudFiles`: the account's
  deletion, the end of Cloud Saves); an account whose only cloud file is its ledger loses it at cloudend's second look,
  an hour after the first, with no email (review C95). The browser's stays.
- **Years:** a day belongs to its UTC year: a season seen on 31 December 23:59 UTC is that year's, at 1 January 00:00
  the next. The ledger began in 2026, so 2026 takes everything seen before 2027 ("before"); by 1 January 2027 every
  season a player has is recorded as before 2027.
- **For the story** (`claude/year-story`): `yearLedger.summaryFor(year)` (loader.js; `summaryOf(ledger, year)` in
  yearbook.js) gives `yearSummary`'s shape over the seasons first seen finished in that year (careers, seasons, running,
  clubs, trophies, signing, scorer); `careersOfYear(ledger, year)` (yearledger.js) gives those seasons' facts. This
  year's card is unchanged: it still reads the saves.
- **Privacy:** only what the card already reads, on the player's device or in their own cloud saves (privacy.html,
  "Your year card").
- Checks: `test/yearledger.test.js` (first-seen days, a copy and a second look add nothing, no whole open at a look,
  the facts filled from the card and a Season review, a season left light, the debounce, the wait while saving,
  kept across reloads, 31 December and 1 January, 2027 without 2026, the two devices' merge, the checks of a ledger,
  the sync with a 409 and a failure, one look after saves), `test/cloud.test.js` (the route: 409, checks, 401, 403,
  the page's own sync against the server, two PUTs on one version at once, two devices at once, another account's
  PUT, the account's deletion), the accounts kept apart and a sync of A coming back after the switch to B
  (`test/yearledger.test.js`), `test/cloudend.test.js` (a ledger alone, after
  Cloud Saves end).

## Tests

- `cd web && npm test`: the server lists and serves only the clean files, the season tables and the page, and refuses
  the rest; brotli and versioned caching; the stage script and the staged server; the save logic; the layout's
  arithmetic; the sign-in (state, PKCE, a token for another app or with no verified email is refused), the cookies, the
  cloud saves API (conflicts, limits, checks, account deletion) and the sync plan; Buy Me a Coffee's signatures and
  membership events (join, by email in any case, before the sign-in, cancel for the period's end, pause, a retry, a
  level without Cloud Saves, a test event, the account deletion); the pricing, terms, refunds and privacy pages; the save editor's model (the run code, Date.cpp dates, the ratings of
  0x544380 and 0x5442f0 and the bytes for them, a saved game read and written with only its staff and player tables
  changed); the data set editor's model (names, clubs, a move that keeps the squad lists packed, a new player with the
  tables after him moved, refusals that leave nothing behind). The editors were also checked on the real 3.9.68 files:
  an unchanged save writes back the same bytes; a data set with an edit and a new player loads through the loader's
  port (`src/cm3/database.c`) and passes `check_squad_lists`. The request signatures of `s3.mjs`
  were also checked against the examples of AWS's Signature Version 4 documentation and the AWS SDK's signer.
  `test/online.test.js`: online play's lobby and relay (`online.mjs`, its own app, `web/deploy/README.md`, "Online
  play's relay") and the host pass (`onlinepass.mjs`, `POST /api/online/host-pass`: Club Legends while the feature
  online-play is early or has no day yet, then Squad Player and higher): a game registers only with a pass, two for an
  account, heartbeat, expiry, a register again after a restart, join (version, password, the limit of wrong ones), the
  relay's channels, tickets that work once, Kick, a host that stops hosting, CORS and the WebSocket Origin for the site
  only, no address kept, no list even with open games, plain tickets for the desktop app (only for a game that allows
  them, never past the password), host away and resume (a phone host that switched apps: the friends stay, nothing is
  lost or doubled, and they go after 10 minutes), and the word lists the same as the PC lobby's
  (`server/src/filter.ts`).
- `NODE_PATH=$(npm root -g) node web/test/page-check.cjs`: the page at full size (placeholder files with the sizes of
  the manifest, 460 MB) and an Emscripten stand-in in place of the engine (`test/fake-emscripten.js`): the browser
  check, the engine a browser with and without JSPI gets, the load, a large game file the browser's cache refuses (at
  once, or after the first try's body broke: read into memory, no unhandled rejection), the Saved games panel, a second
  start from the browser's cache. Needs Playwright.
- `NODE_PATH=$(npm root -g) node web/test/vault-check.cjs`: the vault alone in Chromium, with a real IndexedDB and a
  small file system (seconds): a save read in pieces, never more than 4 MB from the storage at once.
- `NODE_PATH=$(npm root -g) node web/test/cloud-check.mjs`: the accounts and cloud saves in Chromium, with stand-ins of
  Google, the S3 store (`test/fakes.mjs`, which checks every request's signature as S3 does) and the
  engine: the plans in the start box, the sign-in from the start box and from a small window while the game runs, the
  saves of the cloud before the game starts, a save going up, Remove, a save changed on two devices, a second device,
  sign-out, a free account's plans on a server that sells nothing (no payment script loads), and one
  that joins as a Buy Me a Coffee member in another tab (webhook, Cloud Saves on by themselves, Your membership).
  Needs Playwright.
- `CM_VIDEO_SAVE=<a .sav> NODE_PATH=$(npm root -g) node web/test/make-videos.mjs <folder> [editor|app]`: the two
  how-to videos for players, `editor.mp4` (Saved games, Edit, a search, a change, Save; Play, and the player in
  the game's Find with his new Pace; the Editor button, a new data set, Databases, Use) and `app.mp4` (the start; the
  game's main menu; Saved games: Upload, Download, Download all, Play, and the game where it was left; Game Options,
  Save Game; the Tactics tab; the Databases tab: Get a database from the library, Use; Full screen, Cloud Saves, Help,
  Add to Home Screen), 1920x1080 H.264. The page is recorded in Chromium (1280x800) on a real site, `CM_VIDEO_SITE`
  (default `https://cm0102-web.fly.dev`; or a local server with the game's files), with the real engine, so the game's
  own screens are in them; each film starts in a new browser profile. The page's scripts (`web/*.js`) come from this
  checkout (the service worker off), so a change to the page is in the films before it is deployed. `CM_VIDEO_SAVE` is a save of the real game,
  Juventus in 2001/02 (a new game with Italy, Juventus taken, saved on its first day): the films upload it. The waits
  (the game files' download, the game starting and its Game Settings, a save loading) are recorded but cut out of the
  capture. The game's own buttons are pressed at places in its 1280x800 picture (`AT` in the script), held 150 ms as a
  hand would. Each step's words and the box it points at go into a log, and `test/videos-compose.mjs` makes a
  HyperFrames project of it (`<folder>/<name>-project/`, the skill in `.claude/skills/hyperframes`): a title card, the
  capture in a frame with a caption under it for each step and a zoom on a small target, an end card; then renders it
  with the HyperFrames CLI (npm, pinned, its telemetry off). The music is a take of "Matchday Manager", a Suno track made for the films, in
  `test/video-music/` (one take for each film; its README says what the files are): it plays under the film from its
  start, at 0.6 (about -18 LUFS for a track mastered at -13.5), faded out over the end card's last 4 s.
  `CM_VIDEO_MUSIC` (or `CM_VIDEO_MUSIC_APP`, `CM_VIDEO_MUSIC_EDITOR`) names another file, or `none`. `node
  web/test/videos-music.mjs <folder> [editor|app]` makes the films again from their projects with the music, without a
  new recording. Make them again after the page changes.
  The online films (online play, 15 December 2026: a player asked "What do I click? Or my mate? Does he have to use
  Bosman?"): `NODE_USE_ENV_PROXY=1 CM_VIDEO_SHOTS=<folder> NODE_PATH=$(npm root -g) node web/test/make-videos.mjs
  <folder> online` makes `online-host.mp4` (Network Play, Start Network Game, a new game; the Online window's Host and join
  with Copy link and Share; "Friends on the PC game may join"; keep the tab open),
  `online-join.mp4` (a friend in the browser: the invite link, Start the game, the game joins by itself) and
  `online-pc.mp4` (a friend on the standard PC game, 3.9.68: the download on the join page, "Windows protected your PC",
  CM01/02.app Link, the game's Network Play, Join Network Game; it says on screen that the route is new and not yet tried
  with a real 3.9.68 game), each 1 to 2 minutes, no CM_VIDEO_SAVE needed. They are recorded on `test/video-site.mjs`, a
  local mirror of the live site (`CM_VIDEO_UPSTREAM`, default `https://cm0102.app`): the page, the engine and the game
  files are the live site's (kept in `$TMPDIR/cm0102-video-mirror`, 490 MB, so a second run does not download them
  again), the lobby and relay are a local `online.mjs` and the host a Club Legend of its own: hosting needs a member's
  host pass, and the film maker has no account. So the game code is the film's own, and the game ends with the host's
  film (the friends' films are recorded while the host's game is open, and cut from it; the renders wait until the game
  has ended). The installer's pictures (`CM_VIDEO_SHOTS`: the artifact `link-installer-shots` of the workflow
  "CM01/02.app Link installer pictures", unzipped; `desktop/ci/installer-shots.ps1`) are real; CM01/02.app Link's window is the real
  `desktop/ui` in Chromium with its commands faked (as `tests/online/link_ui_check.mjs`); the 3.9.68 menus are drawn
  and marked "Drawn for this film: not a screenshot of 3.9.68". `online-host`, `online-join` or `online-pc` as the last
  argument make one film (`online-pc` alone plays no game and shows the glossary's example code). Each run takes about
  15 minutes (the renders most of it).
- `NODE_PATH=$(npm root -g) node web/test/screens.mjs <folder> [code]`: every screen of the page on a laptop
  (1280x800), a phone (an iPhone 13) and a phone held sideways, for a review of the look: the start, the tour, the bar
  over the game, Saved games and its three tabs, Squad Hub (a save, its Scout, a player, its start), the account, Help,
  Send to the developer, the legal pages and the admin page. With a language code, the page in it. It fails when a
  label, a tab, a dialog button or the tour card is cut or leaves the window, and when a button's text is off its
  middle or the items of a row (a flex or grid line: a label and its box) are not level.
- `NODE_PATH=$(npm root -g) node web/test/tour-check.mjs`: the first-visit tour on a laptop, a phone upright and
  sideways: its steps (no Membership step), the cards beside their buttons and over none, Escape.
- `NODE_PATH=$(npm root -g) node web/test/whatsnew-check.mjs [folder]`: What's new and the order at the start: a new
  player (no panel, the cards one at a time, then the tour), a returning player (the panel before the start box, then
  the cards), a release seen, signed in (the account's seen state), a Club Legend's New for you and Show me, Help's
  What's new, and a phone: never two cards at once, none before the game or over the panel or the tour.
- `NODE_PATH=$(npm root -g) node web/test/settings-check.mjs`: Settings: the gear and Account open their tabs, Language,
  Colours and Statistics in Options and not in Help, the game's rows from the engine and a change sent to it, and on a
  narrow phone Help, Colours landing on the choice, or on the access line for a player without early access.
- `NODE_PATH=$(npm root -g) node web/test/backgrounds-check.mjs`: Backgrounds: a set chosen and written at the start, a
  start that does not wait, a Club Legend's own picture to and from the cloud (two accounts, deletions on another
  device), the line for everyone else, the locked line while early.
- `NODE_PATH=$(npm root -g) node web/test/i18n-check.mjs`: the languages: `?lang=`, the browser's, Settings' choice with a
  dialog open, and the sweep (a stand-in table marks every text; any English left outside the marks in the start box,
  the bar, the tour, Saved games, Account, Settings, Help, the toasts, a refused upload and the Scout fails); a server with no
  library. The skill `web-checks` says which check to run for which change.
- `NODE_PATH=$(npm root -g) node web/test/editor-check.mjs`: the editors in Chromium, with a small saved game and a small
  data set in the game's formats (`test/fakes.mjs`). The save editor on a computer and a phone: Edit, search, change,
  a change that counts when its field is left, a rating out of reach, the colours, Save shown after a change, Save,
  the backup, a file that is not a full save. The data set editor: a name refused,
  New data set, an edit with a move to another club, Add a player, an unknown club refused, Save, Delete; the Data sets
  of Saved games: Use (through settings.txt and through the runtime call), Download, Upload of a zip and of the 20
  files, Delete. The cloud check adds a data set uploaded on one device that comes to the other.
- `NODE_PATH=$(npm root -g) node web/test/review-check.mjs [screenshot folder]`: Season review on a laptop and a phone:
  a save's row (Play, Season review, Download, ⋯, one height on one line), the dimmed button of a save with no finished
  season and its line, the ⋯ menu and Escape, the seasons, a season's review, its picture (1200 x 675), Squad Hub's
  button; the locked line for a player who has it not yet, and a Club Legend's badge.
- `NODE_PATH=$(npm root -g) node web/test/early-check.mjs [screenshot folder]`: levels and early access in Chromium on
  the demo site: People's levels (paid, a gift and both), Give Club Legend and Take back, the level chips, Members'
  levels and an unknown one, the Early access tab and Open now, the library form's day, the Overview split; then a free
  player's locked database (its day, no Get), unlocked without a reload when the player becomes a Club Legend (the
  badge, Get), and the account dialog's level.
- `NODE_PATH=$(npm root -g) node web/test/end-check.mjs`: the end of the game after a save it refused (the runtime's
  box, then the original's "Setup..cpp 1044" of Restore Saved Game): the page says the save cannot be loaded and what
  to do (`endtext.js`), with Start again and no error report or Send to the developer (it is no error to look at:
`fail(…, { quiet })`); another error box before the end keeps "an error of its own", its report and that button. The stand-in engine ends with
  given log lines (`window.__fakeEnd`).
- `NODE_PATH=$(npm root -g) node web/test/draw-check.mjs [screenshot folder]`: the monthly draw: the card signed out and
  in, Join (no Italy, both boxes needed), Account's line, the admin's Draw tab and Draw now, the winner's email, card
  (once) and level, Paused, the rules page.
- `NODE_PATH=$(npm root -g) node web/test/move-check.mjs [screenshot folder]`: the move to a new address, with one
  server at two addresses (127.0.0.1 the old, localhost the new): the card, Move my saves (saves, older copies, a save
  in three parts, a data set and its notes, tactics, the page's choices), the old copies kept and the move remembered,
  a second move that leaves what is the same and names a changed save "(moved)", ?move=1 with no old page, and four
  months on the old address with the card only.
- `NODE_PATH=$(npm root -g) node web/test/scout-check.mjs [screenshot folder]`: the Scout in Chromium on a saved game
  of ten players, with `/api/me` played by Playwright: a free player (3 matches, the rest held back and nowhere in the
  page, the invitation that opens the Account dialog), a filter, a match opened (and Back on a phone), a member (every
  match, and offline the kept answer), signed out (Sign in), and no Scout on a data set. `test/scout.test.js` has the
  filters, the access and the free cut, and a save of 60,000 players.
- `NODE_PATH=$(npm root -g) node web/test/sdl-check.mjs <probe folder>`: the page against the real SDL browser
  backend. The probe (`test/sdlprobe.c`) opens its window and renderer as the runtime does and prints what SDL tells
  it. The check covers the layout (no bars, the screen's own pixels, a resized window, classic mode, full screen), the
  mouse, the wheel and the keys, every touch gesture, the on-screen keyboard with a text entry, the Working sign, the
  question before leaving, and a start without a connection. Build the probe first:
  `web/test/build-probe.sh <SDL2 source folder> <probe folder>` (an unpacked SDL2 release of libsdl.org, and `emcc`
  on the PATH). Needs Playwright.

- `NODE_PATH=$(npm root -g) node web/test/memory-check.mjs <build-web folder> <game folder> [--days n] [--changing-rules]
  [--all-leagues] [--asyncify] [--out <folder>]`: the engine's memory with the real engine ("The engine's memory"):
  the page's check in a Worker, 896 MB when the engine is made and in a new game, its own data below the game stack,
  then n game days on holiday (the game saves itself and ends), with the memory and what each region holds at each
  moment. `--host-full`: only that a block too large for the engine's own region stops the game with its message.
  `--desktop-layout`: the same run for an engine with the layout of 0.8.1 (its 1,920 MB), for the numbers before and
  for a save to compare (`tests/smoke/smoke_run.py` `moved_compare`). It needs the game files, so it runs in no CI.
  `--firefox`: in Playwright's Firefox (`PLAYWRIGHT_BROWSERS_PATH=<folder with firefox>`), with the times of the start,
  the new game and the holiday printed: the two builds' speed in Firefox.
- `PLAYWRIGHT_BROWSERS_PATH=<folder with webkit> NODE_PATH=$(npm root -g) node web/test/upload-memory-check.mjs [--mb n]
  [--chromium [--private]]`: in WebKit, the upload step of Saved games (sortUpload, storeUploadedSave, a vault) on a picked save of
  646 MB, as `.sav`, `.zip` and `.sav.gz`, each in a browser of its own; it passes when each is stored whole, the log
  says each step, and the tab's process (its peak in /proc) grows by less than 200 MB. Linux, about a minute and 2 GB of
  disk; WebKit needs its system libraries (`playwright install-deps webkit`). In no CI.
- `PLAYWRIGHT_BROWSERS_PATH=<folder with webkit> NODE_PATH=$(npm root -g) node web/test/webkit-collect-check.mjs`: in
  WebKit with an iPhone's address space, a test page makes a memory of the engine's size and is loaded again 60 times:
  once with one try, as before (it is refused in most runs), once with the page's `makeEngine` (never). And
  `web/test/reload-memory-check.mjs <build-web folder> <game folder>`: the real page and engine over reloads, with
  WebKit's own count of memory (what the pages before left, and that a collection frees all of it). Both need
  Playwright's WebKit (`docs/web-port/ios-reload-memory.md`, Checks) and run in no CI.
- `web/test/webkit-process-check.mjs` (the same WebKit): which process a page lands in after `window.open`, a reload
  and the hop.
  Needs Playwright.

GitHub runs the unit tests and the page, editor and cloud checks on each push that changes `web/`
(`.github/workflows/web.yml`).

`RECOMP_GUARD=1` is a test switch of the native game (macOS, Linux): the guest memory that the browser build keeps for
itself (`rt_layout.h` `RT_HOST_FROM` to `RT_HOST_TO`: 0x21000000 to 0x60000000 in a desktop build, the browser's
range up to 0.8.1; 0x01000000 to 0x10000000 in a build with `-DCM0102_COMPACT_LAYOUT=ON`, the browser's range now)
and the memory past the heap's top, which the browser does not have, fault there
too. A stray pointer that only breaks the browser game ("memory access out of bounds") then stops the native game at
the access, with `recomp: guard: an access to guest …` in the log and the stack under gdb. Run a season jump with it
(`docs/TESTING.md`, "Memory and big saves").

## Not yet

- The server hands out the base game, plus the databases the admin puts in the library (Saved games, Databases).
  The season databases of the desktop downloads (`Seasons/*.zip`) are not on it unless the admin adds them.
- The engine runs on the page's main thread. The concept design moves it to a Web Worker, with the new screens
  beside it.
- The touch and keyboard parts are checked in a desktop browser that plays a touch device, with the real SDL
  backend, not on an iPad itself: the device's own keyboard and Safari can still differ.
- The Asyncify engine (Other browsers) is checked with the stand-in engine only: a real build of it, its size and speed,
  and its memory on a real iPad are still to try.

## One area each (the owner, 16 December 2026, "all"; `test/uiarea.test.js`)

- **Settings and Account** are one dialog (`#account`) with two views: the bar's Account button opens the Account view
  (title Account, no tabs); the gear opens Settings (Options, Patches, Backgrounds; no Account tab). `data-view` on the
  dialog (settings.js `show`, account.js `selectTab`) decides; `account.open()` from anywhere opens the Account view.
- **Help's Membership** is one line with a link to Account and a Privacy link; Account holds the plans and the buying.
- Bar and Online: see "The host's invite"; Cloud and Databases: above.
