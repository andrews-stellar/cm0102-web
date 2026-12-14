# Online play in the browser
Status: Ready

Owner's answers: 14 December 2026 (through the orchestrator).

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
8. As a friend who plays the standard PC game (3.9.68, no Bosman Edition), I want to join my friend's browser game with nothing to install: I open the invite link once in a browser on my PC, then type the address it shows in Join Network Game.

## Decisions

- Online only. No LAN. No public game list: a game is joined only by its invite link or code (owner, Q1).
- The lobby and relay: a separate Fly app `cm0102-online`, one machine, same `/v1` API as `server/`, games in memory.
- Host pass: a short-lived token from cm0102.app, signed with a secret both apps share; the lobby checks it at register.
- Feature `online-play` in `web/features.js`, 14 days for Club Legends, then Squad Player and higher (the gate stays a
  level gate after early access, unlike other features). Its row in `web/settings.js` GROUPS with that key.
- No hosting from a phone in v1: a phone or tablet can join, and the page does not offer Host there (owner, Q4).
- No cross-play with the PC Bosman Edition in v1. Ask Max after v1 (owner, Q2).
- The relay app costs about $2 to $3 a month, plus about $2 for a dedicated public IPv4 (owner, Q3).
- A friend on the standard PC game joins a browser host with no install (owner, Q5; research note, section 9): the
  relay takes raw TCP on port 6667 at the dedicated IPv4, pairs a plain connection with a game by the IPv4 address
  that the friend's browser showed on the invite page, and the host lets that connection in without the join check
  (no version or password check for it). Its own feature key `online-plain-pc` and slice 5. It is marked "untested
  with real 3.9.68" on the page and in the docs until a real player has played it.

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
5. **A friend on the standard PC game** (M, about 3 to 4 days, after slices 1 and 2; feature `online-plain-pc`). Raw TCP
   on port 6667 at the relay's dedicated IPv4, pairing by the address noted on the invite page, the plain-connection
   rule in the host (`net_core.c` `check_pending`), the address and steps on the invite page, a test with the real
   3.9.68 program under wine. Marked "untested with real 3.9.68" until a real player tries it. Checks: same-save-check
   (the host's network code changes), relay tests, web-checks, early-check for its key.

## Open questions

None. The owner answered Q1 to Q5 on 14 December 2026.
