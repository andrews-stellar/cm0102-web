# Research: online play in the browser

Status: research and plan, 14 December 2026. Nothing is built. Spec draft: `docs/specs/2026-12-14-browser-online-play-spec.md`.
Terms: `GLOSSARY.md`, "Network play" (network game, host, human manager, game list, lobby, relay, invite link).

Goal: two people, each in a browser on cm0102.app, play one network game. The host has a membership (Squad Player or
higher; Club Legends first); friends join free.

## 0. What is there today

- The PC Bosman Edition has online play since 0.7.0 (`docs/specs/2026-10-27-online-play-0.7.0-spec.md`,
  `docs/research/2026-10-27-network-code-reading.md`). The original's network game runs unchanged: the host runs the
  whole game and sends screen draws; a joiner only draws them and sends clicks (reading note, section 3; packet applier
  0x564080, client loop `run_network_client` 0x7fdc00). A joiner needs neither the host's database nor the save
  (reading note, section 6).
- The runtime under it: `src/recomp_rt/win/net_core.c` keeps the game's socket handles, the framing, the join check
  `BOSMAN HELLO` and the click rule; `lobby.c`, `lobby_http.c`, `lobby_rows.c`, `net_lobby.c` the lobby client;
  `relay.c` and `websocket.c` the relay; `secure.c` TLS (mbedTLS). The system's sockets are behind
  `src/recomp_rt/host_net.h` (`host/net_posix.c`, `host/net_win32.c`).
- The lobby and relay are Max's Cloudflare Worker (`server/`, `online.cm0102bosman.co.uk`, `net_lobby.c` line 79).
- In the browser it is all compiled but dead. `CMakeLists.txt` (EMSCRIPTEN branch, about line 1040) links
  `net_posix.c`, but the web build has no threads, so `hn_thread` (`net_posix.c` line 313, `pthread_create`) fails, and
  the lobby thread (`lobby.c` line 515) and relay threads (`relay.c` lines 432, 604) never start. A page cannot open a
  TCP or UDP socket anyway. The Online play row is left out of Settings (`web/settings.js`, header comment).
- Correction to the brief: the engine does not run in a worker. It runs on the page's main thread (`web/README.md`,
  "Not yet"); only its timer goes to a worker while the tab is hidden (`web/ui.js` `workerTimer`, line 131). Both the
  JSPI and the Asyncify engines hand time to the page through `emscripten_sleep` (`web/web.cmake` lines 49 to 60).

## 1. How the engine's network calls map to the browser

The game imports 18 WSOCK32 calls (reading note, section 0 and table of section 4). All 18 are still called in an
online-only game, because the original's screens use the LAN code path: the game list broadcasts `CM3 LIST SERVER REQ`
by UDP, the host announces itself with `CM3 LIST SERVER ACK`, and every start runs the loopback test 0x8af290
(binds 127.0.0.1:6667 and connects to itself; if it fails, network play is off for the session, 0x7ff59b..0x7ff5c9).
None of them can reach a real socket. So the browser gets a **virtual network**: a new `host/net_web.c` behind the same
`host_net.h`, with no system sockets and no threads.

| Call (game site) | In the browser |
|---|---|
| `WSAStartup`, `WSACleanup`, `WSAGetLastError`, `htons` | As today in `net_core.c`. |
| `gethostname` (0x77aa77) | The player's name on the site, or "Browser". It is the host name in the ACK. |
| `gethostbyaddr` (0x8aee0c) | Non-null for any address, no look-up (as on PC). |
| `socket`, `bind`, `listen`, `setsockopt`, `ioctlsocket`, `closesocket` | Virtual sockets in memory. Options are accepted and ignored. |
| `connect` (0x8ae74e join, 0x8af4e6 loopback test) | 127.x: an in-memory pair, so the loopback test passes. A lobby row (0.66.x, as on PC, `net_lobby.c`): ask the lobby for a ticket and open the relay WebSocket (JS). The wait yields with `emscripten_sleep` so the page stays alive. |
| `accept` (0x8ae869, polled) | The host: each relay channel `{"t":"open","ch":n}` becomes a pending virtual connection, after the join check, as `relay.c` does with `hn_pair` today. |
| `send`, `recv` (0x8ae9fd, polled) | Bytes into and out of a JS queue per channel; the JS side batches them into WebSocket frames (50 ms, as `relay.c`). |
| `sendto` (0x8aed1a, 0x8aed5a), `recvfrom` (0x8aedcd, polled) | Never leave the tab. A sent ACK/BYE tells the runtime that the game hosts (as `net_lobby.c` does); a REQ is answered with one row only: the game of the invite code the page was opened with (`GET /v1/games/<code>`, `lobby.c` line 11), in the 119-byte ACK layout. With no code, no rows. Never the list (`GET /v1/games`, which the relay answers with no games): browser games are private (C130). |

What changes in the web build:

1. `host/net_web.c` (virtual sockets, the pair, `hn_wait` = a short `emscripten_sleep`) and a page module
   `web/online.js` (fetch for the lobby, one WebSocket per relay link). They talk through a few `EM_JS` calls and plain
   memory queues that the game polls, so there is no new suspending import: the Asyncify engine needs no new
   `ASYNCIFY_IMPORTS` entry, because every wait is `emscripten_sleep`, which both engines already handle.
2. `lobby.c` and `relay.c` keep their logic but not their threads: in the web build their tick runs from the hook of
   each network call of the game (`net_core.c` already hooks every call), and their HTTP and WebSocket transport is the
   page's `fetch` and `WebSocket`. `lobby_http.c`, `websocket.c` and `secure.c` are not used in the browser (the browser
   does TLS); they can leave the web link.
3. `net_core.c`, the join check, the click rule, the holiday and host-quit code: unchanged.
4. Single-player never touches this code (spec 0.7.0, Decisions), so the same-save rule Q152 holds; the check proves it.

## 2. Where the lobby and relay live

Recommendation: **our own Fly app, `cm0102-online` (for example `online.cm0102.app`)**, one small machine, Node with the
`ws` package, speaking the same `/v1` API as Max's `server/` (register, heartbeat, list, join ticket, relay WebSocket),
so the runtime's client code and its tests stay as they are. Games live in memory: a restart ends them, and the
runtime already reconnects the host and the joiners rejoin with their manager password (reading note, section 15).

Why not the main app `cm0102-web`: every deploy of main restarts its machine and would cut every running game; it can
also start a second machine past its soft limit (`web/deploy/fly.toml`), and a host and a joiner on two machines would
not meet. A separate app deploys rarely and stays at one machine.

Why not Cloudflare (Max's account): his free plan's run time is the first limit and his own players use it (reading
note, section 16); our membership gate also needs our accounts.

Traffic, measured on PC (reading note, section 16, the match day run, one joiner clicking about 12 times a minute for
26 minutes): host to joiner 1.93 MB (about **4.4 MB an hour**), joiner to host 20 KB. A setup screen is about 700
bytes, a game screen about 6 KB; the host sends only when someone clicks, a still screen costs nothing. Not yet
measured: a match with commentary; take three times as the worst case.

| Game hour | Relay out (billed) |
|---|---|
| Host + 1 friend | about 4.5 MB (worst case 15 MB) |
| Host + 3 friends | about 14 MB (worst case 40 MB) |

Fly cost (fly.io pricing pages, 14 December 2026; read again before the decision): outbound data $0.02 a GB in Europe
and North America, inbound free; shared-cpu-1x with 256 MB about $2.19 a month if it runs all month. So 1,000 game
hours with four managers cost under $1 of traffic; the machine is the cost. Limits: one shared CPU and 256 MB carry
thousands of idle WebSockets; a game is at most 16 connections. To check in slice 1: the concurrency type `connections`
for WebSockets, whether Fly's auto-stop leaves a machine with open WebSockets running, and Fly's idle timeout against
the runtime's 30 s ping.

## 3. Membership gate, free join, invite

- **Host**: when the runtime registers a game, the lobby asks for a host pass: the page gets it from cm0102.app
  (`POST /api/online/host-pass`, which checks the level with `web/levels.mjs` `atLeast(level, 'squad')`, or Club Legend
  while early), a short-lived signed token (HMAC with a secret both apps share). No pass, no game. The page also gates
  the Online play option (`web/features.js` key `online-play`, `early.js`, 14 days of Club Legends). The engine's own
  Online play option stays off until the page turns it on, so a free player cannot host through the game's options box.
- **Join**: free, with no account. The base game is free to everyone (`web/README.md`, the server "hands out the base
  game"), so a friend opens the link, the page downloads the game files (about 460 MB the first time, `web/README.md`
  line 89; read from the browser's cache later) and the engine joins. A joiner needs no database or save.
- **Invite**: browser games are private: they are not in a public list. The host gets a game code and an invite link
  (`https://cm0102.app/?join=<code>`), with a Copy button. The link starts the engine and walks the original's screens
  to the game (the PC's `invite.c` already does this walk). A game password is optional (the join check carries it,
  `net_password.c`); the host sets it in the game's options box, Network tab, as on PC.
- Each human manager keeps the original's manager password for their club.

## 4. Version matching

Both tabs must run the same engine. The join check sends the version (`BOSMAN HELLO 1`, reading note, section 12); in
the browser the version is the site's release id (`x-cm-game`, `web/deploy/README.md`), so a different engine gets the
"another version" box with a plain message ("Your friend's game is on an older release: ask them to reload" or the
reverse). Mid-game deploy: a tab that is open keeps the engine it loaded, so the game goes on; the relay is a separate
app, so the deploy cuts nothing. Only a friend who opens the link after the deploy gets the newer engine and is turned
away until the host saves, reloads and restores the network game. Later, if it bites: the page can load the host's
release for a joiner while the server still has it.

## 5. Saves

Only the host's save exists. It is an ordinary save in the host's browser (the vault), and in the cloud for a member
with Cloud Saves, as any save. Joiners have nothing to save. When the host closes the tab, the engine dies with no
save (a page cannot run the game's save at `pagehide`): the game goes back to the host's last save, and each joiner sees
"The host left the game" (slice 6 of 0.7.0). The host restores it with Restore Network Game; friends take their clubs
back with their manager passwords (0x8387e0). The page asks "Leave the network game?" on close while hosting, and
reminds the host to save.

## 6. Risks

- **Phones**: a joiner's engine only draws screens, so it uses less memory than single-player (no database), but the
  tab still reserves the engine's 896 MB (`memcheck.js`). Hosting from a phone is in, as an experiment (section 10).
- **Hidden host tab**: Chrome's timer throttling is already solved by `workerTimer` (`web/ui.js` line 131). WebSocket
  messages still arrive in a hidden tab. Safari and iOS may still suspend it: the page tells the host to keep the tab
  open, and the runtime's reconnect covers short gaps.
- **Reconnects**: from PC: the host reconnects at 2, 4, 8 up to 30 s; joiners rejoin with their manager password; the
  club is Away meanwhile (reading note, section 15; spec 0.7.0 Q15).
- **Abuse**: only members host, at most 2 open games per account; join tickets are single-use and short-lived; a join
  limit per address; game and player names through the word filter (`server/src/filter.ts`); the relay keeps no game
  data and no addresses in logs (spec 0.7.0, Q26); a channel that is not read for 4 MiB ends (`relay.c`). The relay
  only carries bytes between members' games, so it is no open proxy.

## 7. Cross-play with the PC Bosman Edition (not in v1: ask Max after v1)

Only "a browser joins a PC host" is cheap: the browser points at Max's lobby, and the relay protocol is the same. It
needs Max to (1) add CORS headers for `https://cm0102.app` to the lobby's HTTP answers (the server has none today: no
`Access-Control` in `server/src`) and accept our origin on the relay WebSocket, (2) agree that browser players use his
free Cloudflare allowance, and (3) a version rule: the browser engine's version must equal the PC release, which the
fork's own patches may break. A browser host in Max's lobby would skip our membership gate, so it stays out. About a
day of work on our side after slice 2, once Max says yes. Not in the first version.

## 9. A friend on the standard PC game (3.9.68, no Bosman Edition): CM01/02.app Link

The owner's decision (14 December 2026): such a friend uses a small desktop app of ours from the start, named "CM01/02.app Link". It replaces the
no-install route of the first version of this section (a raw TCP port on the relay, paired by the friend's IPv4
address), and with it the review findings C128 (strangers behind a shared IPv4, the game password skipped) and C129
(IPv6 browsers), because the relay no longer opens a raw port and nothing is paired by address.

Why it can work. Bosman Edition is the 3.9.68 program translated function by function (`README.md` line 30), and the
runtime changes no packet layout (spec 0.7.0, Decisions; reading note sections 12 and 15). The framing
(`Network::send_packet` 0x77ac30), the screen packets (serialiser 0x562370, applier 0x564080) and the click packet
(`Display::send_widget_click` 0x568560) are the same code in both. The standard game finds games by the UDP broadcast
`CM3 LIST SERVER REQ` on port 6667 and joins by TCP to the address of the row it picked, or to an IPv4 address typed
in the Join field (`host_or_join_game` 0x77ab15, `parse_ipv4_address` 0x8ae0d0, `connect_to_host` 0x8ae640). It
cannot open a WebSocket.

What the app does (join only in its first version):

1. It opens from an invite link (`cm0102link://join/<code>`; not `cm0102://`, which the PC Bosman Edition registers,
   `invite.c` line 14) or a pasted code. It reads the game (`GET /v1/games/<code>`), asks for the game password when
   the game has one, and gets a join ticket (`POST /v1/games/<code>/join` with `"client": "plain"`). The relay checks
   the password and limits wrong ones (as for any joiner); the ticket works once, within 60 s.
2. It answers the standard game's `CM3 LIST SERVER REQ` with one `CM3 LIST SERVER ACK` (119 bytes: tag, a host name,
   the game name; reading note section 2), so the game shows one row: the invited game. It sends nothing for any other
   game.
3. It listens for TCP on port 6667 on the computer's own non-loopback address (never 127.0.0.1: the game's loopback
   test binds 127.0.0.1:6667, 0x8af290 at 0x8af3e5). When the game connects, it opens the relay WebSocket as a human
   manager with the ticket and passes the bytes both ways. The game sees an ordinary LAN game. Traffic between a
   program and its own computer's address does not pass the firewall, so a firewall question, if Windows asks it, can
   be answered either way.
4. If the game's list stays empty (the standard game's address file `~net.out` is broken on modern Windows, reading
   note section 5, the forum's most common problem), the app shows the address to type in Join Network Game, which
   works without the list.
5. It shows what happens: waiting for the game, joined, the host is away (section 10), the host left.

The host lets such a connection in without the `BOSMAN HELLO` join check (`check_pending`, `net_core.c` lines 788 to
826): the relay marks its channel `"plain": true` in the `open` message, and only a ticket that the lobby gave for a
plain join, for a game whose host turned on plain joins, makes such a channel. The password was checked by the lobby
before the ticket. So nothing is let in by address.

Rough edges that stay (untested with real 3.9.68 until a real player tries it):

- The click fixes live in a Bosman joiner's runtime (reading note sections 11 and 15). The standard game lacks them, so
  through the relay's delay a Next after typing a name may need a second click.
- Sounds are opened from the joiner's own install by name (0x5680f0): one that only Bosman Edition has is unknown on
  3.9.68.
- The standard game's own network start must work: the loopback test (0x8af290) and the address scan (0x8aee20),
  which in full screen switches to an 800x600 window or ends the program (0x8aeeb7..0x8aef7f). The app's help says to
  play in a window. The forum's other steps (VPN, router, a typed address file) are not needed for a joiner.

Tech choice: **Tauri 2** (a Rust core and the system's own web view: WebView2 on Windows 10 and 11, WebKit on Mac and
Linux).

- Our style comes free: the window is HTML and CSS, so it uses the site's colours, fonts and words.
- Small: an installer of about 5 to 10 MB. Electron would be about 100 MB, because it carries a whole browser.
- What the app needs is built in or an official plugin: a per-user Windows installer (NSIS, `currentUser`: no admin
  rights) with a clean uninstaller that also removes the link scheme; the link scheme (deep-link plugin); one copy at a
  time, so a second link goes to the open app (single-instance plugin); signed updates (updater plugin).
- The bridge is a few hundred lines of Rust (tokio, a WebSocket client), one binary for each system.
- Go with a web view was the other candidate: smaller, but installers, links and updates would be ours to build.

Build and release: a GitHub Actions workflow builds Windows, Linux (AppImage) and Mac (a universal `.dmg`) with the
official `tauri-action`, and puts them on a GitHub Release of this repository (public), with the updater's
`latest.json`. The app checks it at start and asks before it updates. The update key (free) is a CI secret. The site's
invite page links to the latest release for the friend's system.

Signing and its costs (read on the vendors' pages before buying):

- Windows: an unsigned app gets SmartScreen's "Windows protected your PC" box; the friend clicks More info, then Run
  anyway. Microsoft's Artifact Signing (formerly Trusted Signing) costs $9.99 a month and gives a signature that
  SmartScreen trusts; it was opened to individual developers in 2024, but its regions and checks must be read again.
  A classic OV certificate costs about $200 to $400 a year, its key on a hardware token or a cloud key store, and
  SmartScreen still warns until the app has a reputation.
- Mac: without Apple's notarisation, macOS 15 blocks the app; the friend must allow it in System Settings, Privacy &
  Security, Open Anyway. Notarisation needs the Apple Developer Program, $99 a year. The standard game runs on a Mac
  only under Wine or CrossOver, so Mac comes last.
- Linux: an AppImage needs no signing.

Hosting from the standard game through the app (a later step, not the app's first version): the app would sign in to
cm0102.app (the host needs a membership), get a host pass, learn that the game hosts from its ACK broadcast, register
the game and hold the relay's host connection, opening one TCP connection to the game for each human manager. Its
human managers must then skip the join check too.

## 10. Hosting from a phone (experimental)

The owner's decision (14 December 2026): in, as an experiment, its own feature key. Matt plays only on his phone.

- **Screen awake**: the page holds a Screen Wake Lock while it hosts (`navigator.wakeLock.request('screen')`). Chrome
  on Android has it (since Chrome 84); Safari on iPhone has it since iOS 16.4 in a Safari tab, but for years it did not
  work in a page added to the Home Screen (WebKit bug 254545); test both. The browser drops the lock when the page is
  hidden; the page asks again when it is in view. Where there is no lock, the page says: "Set Auto-Lock to Never while
  you host" (iPhone: Settings, Display & Brightness).
- **The note**: while hosting, the page shows "Keep this page open; switching apps pauses the game for your friends".
- **What happens when the host switches apps**: iOS pauses the page and its game, and soon closes its WebSocket. Today
  the relay then closes every human manager (4000, `relay.ts`, `relay.c` reconnect, reading note section 15), and the
  host's game sees each one leave. So the relay (slice 1) gets a **host away** time: when a host that asked for it
  (`resume=1`) loses its connection, the relay keeps the human managers connected for up to 10 minutes, tells them
  `{"t":"away"}` (a text frame: PC joiners ignore text frames, `relay.c` line 493), holds their bytes, and keeps the
  game open past its 90 s heartbeat limit. When the host comes back with its token and the byte counts it has, the
  relay sends what the host missed and says how much of the host's bytes it has, the host's page sends the rest, and
  the managers get `{"t":"back"}`. Past 10 minutes, the managers get 4000 as before.
- **Do joiners survive minutes of silence?** Yes, by the code: the joiner's client loop (`run_network_client`
  0x7fdc00) waits for the host's answer to a click with no limit (reading note section 15), the runtime's PING only
  repeats when no PONG comes (`NC_PING_LOST_MS`, `net_core.h` line 127) and never closes, and the joiner's own
  keepalive (0x7fe212) is a send, which succeeds into the relay. A friend sees the last screen; a click waits. The
  browser joiner's page shows "The host has paused the game" on `away`; the desktop app shows it too.
- **Memory on the phone**: hosting adds the original's `Network` object, 0xc3e54 bytes (`push 0xc3e54` at 0x7ff562:
  16 receive buffers of 50,000 bytes, reading note section 1), the 50,000-byte send buffer (0x55eef0) and the 3,072-byte
  display buffer: about 0.9 MB in the engine. The page's resume buffer is at most 256 KB for each human manager (4 MB
  for 16; one friend: 256 KB). The rest is the same as single-player on that phone: the engine's 896 MB memory and the
  game files. So hosting costs about 1 to 5 MB more than playing alone, and a phone that plays single-player can host.
- **What can still go wrong**: iOS may close a hidden tab to free memory (`web/README.md` line 1316): the game is then
  back at the host's last save, and the friends see "The host left the game" after 10 minutes. The page saves the game
  when the host leaves the page while hosting, if the engine is at a point where the game can save (to be checked in
  slice 3), and otherwise reminds the host to save often.

## 8. Slices

See the spec. In short: relay with host away (M), engine's virtual network (L), page (M), phone hosting (S), preview
tests (M), then the desktop app for Windows (M), Linux (S), Mac (S), and hosting through the app later. About 5 to 6
weeks of agent work in all; the app can be built beside slices 2 to 4.
