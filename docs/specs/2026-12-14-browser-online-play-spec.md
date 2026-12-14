# Online play in the browser
Status: Ready

Owner's answers: 14 December 2026, through the orchestrator (Q1 to Q5, then two changes the same day: hosting from a
phone is in, as an experiment; a friend on the standard PC game uses a desktop app of ours). Review: C128 to C131
(`docs/codereview/2026-12-14-browser-online-play.md`).

Research: `docs/research/2026-12-14-browser-online-play.md`. Terms: `GLOSSARY.md`, "Network play".

## Problem

A player (Matt) wants to play a network game with a friend. Matt plays only on his phone, in the browser. His friend
plays the standard PC game, 3.9.68, not Bosman Edition. Online play works in the PC Bosman Edition, but in the browser
it is off: a page cannot open sockets, and the engine has no threads.

## Solution

- The engine gets a virtual network. The game's 18 WSOCK32 calls are answered in memory.
- A lobby and a relay on our own Fly app carry the game between browsers over a WebSocket.
- The original's network screens and the PC runtime's network code run as they are.
- A member hosts, from a computer or (as an experiment) a phone, and sends an invite link. A friend opens it in the
  browser, with or without an account, and joins.
- A friend on the standard PC game opens the link in CM01/02.app Link, a small desktop app of ours. The app makes the game see an
  ordinary LAN game.

## User stories

1. As a member (Squad Player or higher; Club Legend while early), I want to host a network game and get an invite link and a code.
2. As a friend, I want to open the link in my browser, with no account, and join the game.
3. As a host, I want an optional game password.
4. As a friend on another release, I want a plain message that says who must reload.
5. As a host, I want my game saved as my other saves (browser, and the cloud with Cloud Saves).
6. As a friend, I want to be told when the host leaves, and take my club back with my manager password when the host restores the game.
7. As a free player, I want to see that hosting is for members (a locked line that says so for good), and still join a friend's game.
8. As a member on a phone, I want to host. The screen stays on, and the page tells me that switching apps pauses the game for my friends.
9. As a friend, when the host's phone switches apps for a few minutes, I want to stay in the game, see "The host has paused the game", and go on when the host is back.
10. As a friend who plays the standard PC game (3.9.68), I want to install one small app with a double-click, open the invite link, type the game password if there is one, and see the game in my game's Join Network Game list.

## Decisions

General:

- Online only. No LAN.
- No public game list (owner, Q1; C130). A game is joined only by its invite link or code.
  - The relay answers `GET /v1/games` with no games.
  - A browser joiner's game list shows one row: the invited game.
- The lobby and relay: a separate Fly app `cm0102-online`, one machine, always on.
  - It speaks the `/v1` API of `server/` (the PC lobby), with the additions below.
  - Games are in memory.
  - Cost: about $2 to $3 a month (owner, Q3). No dedicated IPv4 is needed any more.
- Host pass: a short-lived token from cm0102.app, signed with a secret both apps share (`CM_ONLINE_SECRET`). The lobby
  checks it at register. At most 2 open games for each account.
- No cross-play with the PC Bosman Edition in v1. Ask Max after v1 (owner, Q2).

Gates (C131):

- `online-play` (hosting in the browser): 14 days for Club Legends, then Squad Player and higher, for good.
  - The page's Host entry checks both `earlyState(me, 'online-play')` and `atLeast(level, 'squad')`.
  - While early, a player who is not a Club Legend sees the early-access locked line.
  - After the period, a free player or a Supporter sees its own line: "Hosting is for members · joining is free" (ten
    languages).
  - The server's `/api/online/host-pass` makes the same check (built in slice 1).
  - Joining is free for everyone, with no gate.
- `online-phone-host` (hosting from a phone or tablet): the same rules as `online-play`, with an "Experimental" label.
- `online-plain-pc` (the host's option "Friends on the PC game may join"): the same rules as `online-play`. The friend
  needs no account.
- Each key has its line in `web/features.js` when its page entry is built, not before, so its 14 days start when
  players can use it.

Hosting from a phone (owner's change; research section 10):

- The page holds a Screen Wake Lock while it hosts. Where there is none, it says how to set Auto-Lock to Never.
- The page shows "Keep this page open; switching apps pauses the game for your friends".
- The relay has a host away time of 10 minutes for a host that asks for it (`resume=1`).
  - The human managers stay connected and get `{"t":"away"}`, then `{"t":"back"}`.
  - Their bytes are held, and the game stays open.
  - The host's page and the relay exchange byte counts and send again what was lost.
- A friend's page and the app show "The host has paused the game" while the host is away.

A friend on the standard PC game (owner's change; research section 9; settles C128 and C129):

- CM01/02.app Link (the owner's name, 14 December 2026; `GLOSSARY.md`), a desktop app of ours, made with Tauri 2.
  - Windows first, then Linux, then Mac.
  - One download and a double-click. Per-user install, no admin rights, a clean uninstall.
  - In the site's style.
- The app opens from `cm0102link://join/<code>` or a pasted code. It checks the game, asks for the game password and
  gets a single-use ticket (`POST /join` with `"client": "plain"`).
- The app answers the game's list broadcast with the invited game only, and bridges TCP 6667 on the computer's own
  address to the relay's WebSocket.
- The relay marks such a channel `"plain": true`. Only a host that turned on `online-plain-pc` gets plain joiners, and
  it skips the `BOSMAN HELLO` check for those channels only.
- The relay opens no raw TCP port, and nothing is paired by internet address.
- The feature is marked "untested with real 3.9.68" on the page and in the app until a real player has played it.
- Hosting from the standard game through the app is a later step. It is only for a signed-in member.
- Releases: GitHub Releases of this repository, built by GitHub Actions (`tauri-action`), with signed updates (Tauri
  updater).
- Signing (owner, 14 December 2026):
  - Windows ships unsigned at first. The invite page and the app's download page say what SmartScreen shows and how
    to go on: More info, then Run anyway. A signature can come later without a change to the app.
  - Mac is signed and notarised with the owner's existing Apple Developer account (slice 8).

## Testing

- `same-save-check`: single-player unchanged (Q152), with the virtual network compiled into both engines.
- Both engines built (JSPI and Asyncify).
- The net unit tests (`tests/net/`) on the virtual network.
- Relay tests (`web/test/online.test.js`): the pass; no list; tickets; plain tickets only for a game that allows them;
  wrong passwords; host away and resume, with no byte lost or doubled; the 10-minute limit.
- A two-tab Playwright run, through a local relay and then the preview's relay:
  - Enter Name to the first day, a match day, host quit, rejoin with the manager password, wrong password, another
    release;
  - a host tab hidden for 3 minutes, with the joiner still in;
  - the joiner's list shows only the invited game.
- The app:
  - its Rust tests (the ACK bytes, the bridge);
  - a run with the real 3.9.68 program under Wine, joining a local host through a local relay;
  - by hand on Windows 10 and 11 (install without admin, link, uninstall).
- `web-checks`: page-check, early-check (every key on screen, and a free account after the day sees the members' line
  and no Host), settings-check, i18n-check (ten languages), screens.
- By hand: an iPhone and an Android phone hosting, the screen lock, a switch to another app for 3 minutes.

## Slices

Order: browser online play first, phone hosting with it, then the app. The app's Windows slice needs only slice 1's API,
so it can be built beside slices 2 to 4. Matt (phone host) and a friend on 3.9.68 can then play as soon as slice 4 and
the Windows app pass.

1. **Relay app** (M, about 5 days).
   - `cm0102-online`: the `/v1` lobby and relay in Node; the host pass and `/api/online/host-pass` on the site.
   - Limits, the word filter, and no list (C130).
   - Host away and resume. Plain tickets and the `plain` flag. Tests.
   - Checks: relay tests, web-checks for the server.
2. **Virtual network in the engine** (L, about 8 days). Risky work: strongest model.
   - `host/net_web.c` and `web/online.js`; lobby and relay ticks without threads; the release id as the version.
   - The invited game as the only list row. Resume after a host's connection breaks.
   - The plain-connection rule in the host.
   - Checks: same-save-check, both engine builds, net tests, a two-tab run against a local relay.
3. **Page** (M, about 4 days). Feature key `online-play`.
   - Host and Join entries, invite link and code, password.
   - The locked lines (early, and members-only for good). "Keep this tab open". The leave warning.
   - "The host has paused the game". Texts in ten languages.
   - Checks: web-checks (page, early, settings, i18n, screens).
4. **Phone hosting** (S, about 2 days, with or right after slice 3). Feature key `online-phone-host`, Experimental.
   - The wake lock and its fallback text, the note, Host offered on phones and tablets.
   - Checks: web-checks; an iPhone and an Android phone by hand.
5. **Release tests on the preview** (M, about 3 days).
   - Admins only (`cloud-deploy.sh --preview`).
   - A real evening with a computer host and a phone host. Traffic measured on a match with commentary.
   - Then Club Legends for 14 days, then the owner says go.
6. **Desktop app for Windows** (M, about 5 days, after slice 1; beside slices 2 to 5). Feature key `online-plain-pc`
   for the host's option.
   - `desktop/`: the Tauri app, the bridge, the link scheme, the per-user installer.
   - The CI release workflow and the update check.
   - The host's option on the page, and the "untested with real 3.9.68" mark.
   - Checks: Rust tests; a run under Wine with the real 3.9.68 program; web-checks for the option; same-save-check if
     the engine changes.
7. **Desktop app for Linux** (S, about 1 day): the AppImage, a run under Wine on Linux.
8. **Desktop app for Mac** (S, about 2 days): the universal `.dmg`, signed and notarised in CI.
   - The certificate is a *Developer ID Application* certificate. App Store certificates do not sign apps sold outside
     the store. The account holder makes it in the owner's Apple Developer account and exports it as a `.p12`.
   - Notarisation uses an App Store Connect API key (Users and Access, Integrations, a key with Developer access).
   - The owner adds these himself as GitHub Actions secrets of this repository (Settings, Secrets and variables,
     Actions). No agent asks for them in a chat, and none goes in a file of the repository:
     - `APPLE_CERTIFICATE`: the `.p12`, base64 (`openssl base64 -A -in cert.p12`);
     - `APPLE_CERTIFICATE_PASSWORD`;
     - `APPLE_SIGNING_IDENTITY`: for example "Developer ID Application: <name> (<team id>)";
     - `APPLE_API_ISSUER`;
     - `APPLE_API_KEY`: the key id;
     - `APPLE_API_KEY_P8`: the `.p8` file's text.
   - The Mac job of the release workflow writes the `.p8` to a temporary file and passes its path as
     `APPLE_API_KEY_PATH`. These are the names that Tauri's bundler and `tauri-action` read.
   - The job runs only on the repository's own branches and tags, never on a pull request from a fork, so the secrets
     never reach a fork.
   - Without the secrets, the job builds an unsigned `.dmg` and says so in the release notes.
   - Checks: `codesign --verify --deep --strict`, `spctl -a -vv` and `xcrun stapler validate` in the job, and the app
     opened on a Mac by hand.
9. **Later: hosting from the standard game through the app.** Sign-in in the app, the host pass, the host side of the
   bridge. Its own spec when the owner asks.

## Open questions for the owner

None.

Decided (owner, 14 December 2026):
- The app's name is "CM01/02.app Link".
- Windows ships unsigned at first.
- Mac is signed and notarised with the owner's Apple Developer account. The owner adds the secrets to GitHub himself
  (slice 8).
- The first deploy of `cm0102-online` after the review: yes. The orchestrator runs it.
