# Online play in the browser (draft)
Status: Draft, for the owner's answers

Research: `docs/research/2026-12-14-browser-online-play.md`. Terms: `GLOSSARY.md`, "Network play".

## Problem

A player (Matt) wants to play a network game with a friend, both in the browser. Online play works in the PC Bosman
Edition, but in the browser it is off: a page cannot open sockets, and the engine has no threads.

## Solution

The engine gets a virtual network: the game's 18 WSOCK32 calls are answered in memory, and a lobby and a relay on our
own Fly app carry the game between browsers over a WebSocket. The original's network screens and the PC runtime's
network code run as they are. A member hosts and sends an invite link; a friend opens it, with or without an account,
and joins.

## User stories

1. As a member (Squad Player or higher; Club Legend while early), I want to host a network game and get an invite link and a code.
2. As a friend, I want to open the link in my browser, with no account, and join the game.
3. As a host, I want an optional game password.
4. As a friend on another release, I want a plain message that says who must reload.
5. As a host, I want my game saved as my other saves (browser, and the cloud with Cloud Saves).
6. As a friend, I want to be told when the host leaves, and take my club back with my manager password when the host restores the game.
7. As a free player, I want to see that hosting needs a membership (the locked line), and still join a friend's game.

## Decisions (proposed)

- Online only. No LAN, no public game list: browser games are joined by link or code.
- The lobby and relay: a separate Fly app `cm0102-online`, one machine, same `/v1` API as `server/`, games in memory.
- Host pass: a short-lived token from cm0102.app, signed with a secret both apps share; the lobby checks it at register.
- Feature `online-play` in `web/features.js`, 14 days for Club Legends, then Squad Player and higher (the gate stays a
  level gate after early access, unlike other features). Its row in `web/settings.js` GROUPS with that key.
- Hosting on a computer is the supported way; phones join.
- No cross-play with the PC game in this version.

## Testing

- `same-save-check`: single-player unchanged (Q152), with the virtual network compiled into both engines.
- Both engines built (JSPI and Asyncify); the net unit tests (`tests/net/`) on the virtual network.
- A two-tab Playwright run: host and join through a local relay, then the preview's relay: Enter Name to the first day,
  a match day, host quit, rejoin with the manager password, wrong password, another release.
- `web-checks`: page-check, early-check (the feature on screen, CLAUDE.md step 6), settings-check, i18n-check (ten
  languages), screens; server tests for the relay app.
- By hand: a phone joiner, a hidden host tab for 10 minutes.

## Slices

1. **Relay app** (M, about 4 days). `cm0102-online` on Fly: the `/v1` lobby and relay in Node, the host pass, limits,
   word filter, tests; `/api/online/host-pass` on the main server. Checks: server tests, web-checks for the server.
2. **Virtual network in the engine** (L, about 8 days). `host/net_web.c`, `web/online.js`, lobby and relay ticks
   without threads, the release id as the version. Checks: same-save-check, both engine builds, net tests, two-tab run
   against a local relay. Risky work: strongest model.
3. **Page** (M, about 4 days). Host and Join entry, invite link and code, password, the locked line, "keep this tab
   open", leave warning, texts in ten languages. Checks: web-checks (page, early, settings, i18n, screens).
4. **Release tests on the preview** (M, about 3 days). Admins only (`cloud-deploy.sh --preview`), a real evening with
   two browsers, traffic measured on a match with commentary. Then Club Legends for 14 days, then the owner says go.

## Open questions for the owner

1. Is a game joined only by link or code fine (no public list of browser games)?
2. Joining a friend's game on the PC Bosman Edition from the browser costs about a day, but needs Max to allow our site on his server and to share his free allowance. Ask Max later, or leave it?
3. About $2 to $3 a month for a small separate server for online games. OK?
4. Hosting from a phone: leave it out of the first version?
