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
| `sendto` (0x8aed1a, 0x8aed5a), `recvfrom` (0x8aedcd, polled) | Never leave the tab. A sent ACK/BYE tells the runtime that the game hosts (as `net_lobby.c` does); a REQ is answered with the lobby's rows in the 119-byte ACK layout, as on PC. No LAN rows. |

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
  tab still reserves the engine's 896 MB (`memcheck.js`). Hosting on a phone is a risk: iOS freezes or closes a hidden
  tab (`web/README.md` line 1316), which drops the game. First version: host on a computer; phones join.
- **Hidden host tab**: Chrome's timer throttling is already solved by `workerTimer` (`web/ui.js` line 131). WebSocket
  messages still arrive in a hidden tab. Safari and iOS may still suspend it: the page tells the host to keep the tab
  open, and the runtime's reconnect covers short gaps.
- **Reconnects**: from PC: the host reconnects at 2, 4, 8 up to 30 s; joiners rejoin with their manager password; the
  club is Away meanwhile (reading note, section 15; spec 0.7.0 Q15).
- **Abuse**: only members host, at most 2 open games per account; join tickets are single-use and short-lived; a join
  limit per address; game and player names through the word filter (`server/src/filter.ts`); the relay keeps no game
  data and no addresses in logs (spec 0.7.0, Q26); a channel that is not read for 4 MiB ends (`relay.c`). The relay
  only carries bytes between members' games, so it is no open proxy.

## 7. Cross-play with the PC Bosman Edition

Only "a browser joins a PC host" is cheap: the browser points at Max's lobby, and the relay protocol is the same. It
needs Max to (1) add CORS headers for `https://cm0102.app` to the lobby's HTTP answers (the server has none today: no
`Access-Control` in `server/src`) and accept our origin on the relay WebSocket, (2) agree that browser players use his
free Cloudflare allowance, and (3) a version rule: the browser engine's version must equal the PC release, which the
fork's own patches may break. A browser host in Max's lobby would skip our membership gate, so it stays out. About a
day of work on our side after slice 2, once Max says yes. Not in the first version.

## 9. A friend on the standard PC game (3.9.68, no Bosman Edition)

Asked by the orchestrator for Matt (14 December 2026). Verdict: **the browser hosts and the standard game joins:
possible, with no install on the friend's PC, but untested and with rough edges. The standard game hosts and the
browser joins: possible only with a helper program on the friend's PC; not recommended.**

Same protocol: yes. Bosman Edition is the 3.9.68 program translated function by function (`README.md` line 30), and
the runtime changes no packet layout (spec 0.7.0, Decisions; reading note sections 12 and 15). The framing
(`Network::send_packet` 0x77ac30), the screen packets (serialiser 0x562370, applier 0x564080) and the click packet
(`Display::send_widget_click` 0x568560) are the same code in both.

What stands in the way today:

1. Our join check. A Bosman host waits 5 s for `BOSMAN HELLO 1` and closes a connection that sends none
   (`check_pending`, `net_core.c` lines 786 to 826, "not a join block"; `NC_HELLO_MS`, `net_core.h` line 81). A
   Bosman joiner refuses a host that does not answer the block (`hello`, `net_core.c` lines 864 to 888,
   `NC_REFUSED_NOT_BOSMAN`). A plain game neither sends nor answers it. Fix: a connection marked "plain" by the relay
   skips the check. With no check there is no version or password test, and no control packets (kick notice, ping),
   which already happens for a connection without a check (`c->control = hello`, line 856).
2. The standard game speaks only raw TCP to an IPv4 address on port 6667 (join by typed address: `host_or_join_game`
   0x77ab15, `parse_ipv4_address` 0x8ae0d0, `connect_to_host` 0x8ae640). It cannot open a WebSocket.

Browser hosts, standard game joins (no install): the relay app also listens for raw TCP on port 6667 on a dedicated
public IPv4 (Fly sells one for about $2 a month; check the price). The friend first opens the invite link in a
browser on the same PC; the relay notes that PC's IPv4 address for the game. The friend then types the relay's address
in Join Network Game, and the relay joins a plain connection from that address to that game. Limits: the browser and
the game must leave by the same IPv4 address (not when the browser uses IPv6, a VPN or a privacy relay); the address is
the only lock on the game, held in memory while the game is open. The friend still needs the standard game's network
start to work: the loopback test (0x8af290, needs nothing but Winsock) and the address scan (0x8aee20), which on
Windows 2000 and later runs `ipconfig` and, in full screen, switches to an 800x600 window or ends the program
(0x8aeeb7..0x8aef7f). A joiner does not use the adapter list to connect, so a bad `~net.out` may not matter, and no VPN,
router setting or firewall question is needed for an outgoing connection. All of this is untested.

Rough edges for that friend: the click fixes live in a Bosman joiner's runtime (one press acts on one host screen,
reading note section 11; the press that ends a text entry through the relay, section 15, `user32.c`). The standard game
lacks them, so through the relay's delay of about 130 ms a Next after typing a name may need a second click, and a
held click may act on two screens. Sounds are opened from the joiner's own install by name (0x5680f0): a sound or
picture that only Bosman Edition has is unknown on 3.9.68. The original's own "Contacting Server" faults stay on the
friend's side (reading note, section 7).

Standard game hosts, browser joins: the host listens only on its LAN adapter addresses from `~net.out`, never
127.0.0.1 (`open_listen_sockets` 0x8ae370, reading note section 3), behind the friend's router. A helper on the
friend's PC would hold the relay connection and open a TCP connection to the game for each joiner. The friend still
needs the forum's address-file steps for hosting (reading note, section 2a), a Windows program from us that SmartScreen
warns about, and the host would have no cm0102.app account, which goes against "the host needs a membership".

Size, if the owner wants the first route: about 3 to 4 days after slices 1 and 2 (raw TCP on the relay, pairing by
address, the plain-connection rule in the host, a test with the real 3.9.68 game under wine), plus the dedicated
address.

## 8. Slices

See the spec draft. In short: server (M), engine's virtual network (L), page (M), release tests on the preview (M).
About 3 to 4 weeks of agent work, then 14 days of Club Legends.
