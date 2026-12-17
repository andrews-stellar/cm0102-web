# Online play: My games (spec, 16 December 2026)

A player (Matt) asked: "after you finish the first session of playing, how do you arrange to play again?" The answer
today is in the code but nowhere on screen: a career keeps its code (`web/online.js`, `keepCode`, `localStorage`
`cm0102-online-codes`, one per `name|database`), so the host loads the save and hosts again, and friends open the same
link and type their manager passwords. The owner asked for "My games".

Branch `claude/online-my-games`. Feature key `online-my-games` (Club Legends first, skill `early-access`).

## What the player sees

A third tab in the Online window, **My games** (one area, one window: no new bar button, no Settings tab). Tabs: Open
games, My games, Host and join.

**Games you host** (one row per career this browser hosted):
- the game's name and database, the human managers' clubs, as the game sends them to the lobby (`lobby.c`
  `lobby_game_json`: `name`, `database`, `humanClubs`; not `hostName`, the host computer's label), the season and date,
  and when it was last played (the last heartbeat of that hosting, this browser's clock);
- its code and link, with Copy code, Copy link and Share (the same buttons and texts as Host and join);
- **Host again**, explained below;
- C170: a code that was in Open games is kept only for a hosting that is listed too. Such a row says so: "This code
  was in Open games. Host it unlisted and it gets a new code: send your friends the new link."
- **Remove**: the row leaves the list. The code stays the career's (`cm0102-online-codes` keeps it), so a friend's old
  link still works the next time it is hosted; hosting it again brings the row back.

**Games you joined** (one row per code this browser joined successfully):
- the game's name, the clubs, the season and date (from `GET /v1/games/<code>`, read once at
  the join), and when you last joined (not the join's name: the joiner computer's key, `net_lobby.c` `route`);
- whether the host is online now: `GET /v1/games/<code>/relay-state` (exists: `host`: `connected`, `away`,
  `not_connected`; `unknown_game` when not hosted). One GET per row when the tab opens and on Refresh only: no timer,
  no new relay route;
- **Join again**: the same as Join with that code (`joinCodeNow`: `/?join=<code>`, the page's confirm while a game
  runs);
- **Remove**.

Nothing personal beyond what the game itself shows to the lobby: no email, no account id, no password, no host token
shown. At most 20 rows of each.

## Host again

One click is the goal: load that career's save and host it with the same code. Loading a save is the original's own
screens (start screen, Network Play, Restore Network Game, the game's name, Next, Next, the save, Ok:
`tests/online/browser_restore_host.mjs`). Walking them for the player is engine work, the same walk the reload-pause
design names as part 3b (`claude/online-reload-pause`, `docs/specs/2026-12-16-online-reload-pause.md`, decision D3,
pending). It must be built once and shared, and this container has no engine toolchain or game files to run it.

So this branch builds Host again in two steps:
1. **Now (this branch):** Host again shows, in the row, the steps with this career's name filled in ("On the start
   screen: Network Play, Restore Network Game, choose **<name>**, Next, Next, your latest save, Ok"), and the code it
   will get: the same code (friends' old link works), or, by C170, a new one when the code was in Open games and
   "List my game in Open games" is off. While a game is running, it says to save and Restart Game first (the existing
   Host and join line). When the hosting opens, the row shows the live code (it is the same record).
2. **With the walk (built 17 December 2026, `claude/online-my-games-host-again`):** for a career whose save file name
   the online save gave (reload-pause's save every 5 minutes, `onlineSaved` files.career, kept in its record), Host
   again calls `restoreNetworkGame({ module, career, game })`; a game in play is closed first as Play does; refusals
   and ends in plain words (3, 8, 9; others: do it by hand). Without the file name or the walk: the steps (step 1).
   The original plan for this step: Host again calls the shared restore walk with the game's name (one call, the page's
   half only: `Module.cmOnline` gains nothing here; the walk's entry point is the reload-pause build's).

## Where it is stored

`localStorage`, read and written inside try/catch (C171):
- the host rows: the existing `cm0102-online-codes` records gain display fields (`name`, `database`,
  `clubs`, `season`, `day`, `at`, `hidden`), written at register and at each heartbeat. Nothing changes in which code a
  hosting takes.
- the joined rows: a new `cm0102-online-joined`, keyed by code, at most 20.

A cloud copy (members: the list on another device) is possible through the Cloud Saves account record, but it is a new
store of data per account: not built without the owner's yes (below).

## What a player can no longer see or do

Nothing: a new tab, the other two tabs as they were. The window still opens on Open games (or on Host and join while
hosting, or when Open games is locked).

## Gate

`online-my-games`: Club Legends (and admins) see the tab's content with the Early access badge; everyone else sees the
tab with the locked line in it (the tab stays, so players learn it exists). Joining is free: once open, every player
sees both halves; "Host again" follows `hostAccess` (a player who may not host sees the hosting rows of this browser,
if any, with the refused line instead of the steps).

## Tests and checks

Tests first: `web/test/onlinepage.test.js` (records written at register and heartbeat, hidden/unhidden, C170 flag,
joined record at a successful join only, storage denied → no throw), a new `web/test/mygames.test.js` for the tab's
rows. Checks: `npm test`, `online-check` (the tab: legend with badge, locked, signed out, open; "it is there"),
`invitecard-check`, `phonehost-check`, `tour-check`, `i18n-check`. Screenshots desktop and phone on
`claude/online-my-games-shots`.

## Needs the owner

1. **Host again in one click** needs the restore walk of the reload-pause work (its D3). Proposed: ship My games with
   the guided Host again now; the one-click walk lands with the reload-pause build and Host again calls it.
2. **A cloud copy** of My games for members (the list on another device). Proposed: not now; local only. Worth it once
   a player asks: the codes and host tokens would then also have to move, or a second device's hosting gets a new code.
