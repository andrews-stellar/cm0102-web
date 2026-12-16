---
name: online-play
description: How online play in the browser works (the page, the site's host pass, the lobby and relay app, CM01/02.app Link, the game's Network tab) and how to change or deploy it safely. Use for "online", "Open games", "host a game", "invite link", "relay", "lobby", "host pass", "CM_ONLINE_SECRET", "CM_ONLINE_ORIGINS", "phone host", "online-check", or any change to online.js, onlineui.js, phonehost.js, online.mjs, onlinepass.mjs, net_lobby.c or the Network tab.
---

# Online play in the browser

The design and every rule are in `web/README.md`, "Online play"; the relay's deploy is `web/deploy/README.md`, "Online
play's relay". This skill is the map, the order of a deploy and the traps.

## The pieces

| Piece | Where | Does |
|---|---|---|
| The page | `web/online.js` (`Module.cmOnline`), `web/onlineui.js` (the bar's Online window: Open games, Host and join with the host's invite: code, link, Copy, Share; the Online button shows a dot while hosting), `web/phonehost.js` | the lobby's calls, heartbeat, relay WebSockets, resume; the engine only pulls from it |
| The site server | `web/server.mjs`, `web/onlinepass.mjs` (`POST /api/online/host-pass`, list pass `l1.…`), `CM_ONLINE_URL` shown as `online` in `files.json` | who may host or list; without `CM_ONLINE_URL` online play is off |
| Lobby and relay | `web/online.mjs`, Fly app `cm0102-online` (`web/deploy/online/`) | game codes, Open games list, the relay between host and managers; one machine, games live in memory |
| CM01/02.app Link | `desktop/` (`link-v<version>` releases, `web/linkdownload.mjs`) | a friend on the standard PC game 3.9.68 joins through the same API |
| The game | `src/recomp_rt/win/net_lobby.c`, `net_test.c`, `options_screen.c` (Network tab), `host/net_web.c` | PC build: Max's lobby (`LOBBY_ADDRESS`, net_lobby.c). Browser build: ours, only inside `#ifdef __EMSCRIPTEN__` |

## Use cases to keep working

- **Host, friends by link or code.** A friend's invite is `?join=<code>`; joining is free for everyone. Friends by
  link or code join up to 16.
- **Open games.** Listing is on by default (not for a career with other human managers). The limit (2 to 16) counts
  only joiners with `via=open`. A code that was ever listed is kept only for a hosting that is listed too (C170): an
  unlisted hosting gets a new code. Unticking stays "Removing…" until the lobby confirms (the 14 Dec lesson; retries
  `UNLIST_RETRY_MS`); never show a state the server has not confirmed.
- **Passwords:** the game's password and the managers' passwords are the game's own; a career's places stay its
  managers'.
- **Host away** (`HOST_AWAY_SECONDS` 600, online.mjs): the relay keeps the human managers; the host resumes with its
  byte counts. A reload or a relay restart: the host registers again with its code and token (kept in the browser,
  `cm0102-online-codes`); a restart ends the running games.
- **Phone host** (`online-phone-host`): wake lock, save on leaving the page, `phonehost-check`.

## Who may do what

Hosting: `online-play` (Club Legends first, then members: Squad Player and higher). Joining: free. Keys in
`web/features.js`: `online-play`, `online-plain-pc`, `online-phone-host`, `online-open-games` (the Open games tab only; the bar's Online
button shows to everyone where a lobby is named, so a free player can still join by code: never gate the button). The host pass and the list pass check the same on the server; the engine refuses Start Network
Game to a player who may not host (`net_web.c`). A new part of online play is a new feature: skill `early-access`.

## Deploy order

1. **The relay first** when the page sends new fields: an old relay ignores unknown fields, so a new page on an old
   relay still works; a new relay never has to wait for the page.
2. Relay: `node web/deploy/online/stage.mjs && (cd web/deploy/online/stage && fly deploy)`. Docker Hub can answer 429
   on the node base image: retry after a couple of minutes.
3. Then the site (skill `deploy-preview-and-live`).
4. `CM_ONLINE_ORIGINS` (on `cm0102-online`) must list every page address that calls it, the preview's included
   (`https://preview.cm0102.app`), or its WebSocket is refused.
5. `CM_ONLINE_SECRET` is the same on `cm0102-web`, `cm0102-web-preview` and `cm0102-online`. **Only the owner sets it,
   in his own terminal**: never through a session, never in chat. It cannot be read back, so a new preview means
   setting it again on all three.
6. `web/deploy/README.md`'s preview setup does not set `CM_ONLINE_SECRET` or `CM_ONLINE_URL` on `cm0102-web-preview`; without them the preview gives no host pass and names no lobby. The owner sets both in his own terminal, the secret again on all three apps.
7. `curl https://online.cm0102.app/v1/health` answers `{"ok":true,"api":1}`.

## Checks (skill `web-checks`)

`npm test` (online, onlinepage, opengames, opengamespage, phonehost tests); `online-check.mjs` (the window, the gates);
`invitecard-check.mjs` (the host's invite, laptop and iPhone 15); `phonehost-check.mjs`; `tour-check.mjs` (its "no storage" case);
`tests/online/browser_two_pages.mjs` (a real engine, by hand).

## Traps

- **A default parameter that reads `localStorage` throws where storage is denied** (C171: the page never started).
  Read storage inside try/catch in the body; `tour-check`'s "no storage" case and `opengamespage.test.js` catch it.
- **UI state follows the server.** Unlist, kick, close: show "pending" until the lobby confirms, then the result.
- **Exact English in the checks** (web-checks): reword a text and grep `web/test/` for it; texts follow `web-languages`.
- One area of the site is one button and one window (CLAUDE.md, "One area, one window").
