# Online play: a host's reload is a pause (design note, 16 December 2026)

The owner asked why an online game cannot survive the host reloading the page, and approved making a reload feel like a
pause, in four parts: the relay holds the game, the host's game saves itself during online play, the reloaded page
offers "Resume your online game", and the friends' pages join again by themselves. This note says what happens today,
what changes, the risks, the estimate and the owner's decisions it needs before the build.

Branch `claude/online-reload-pause`. Feature key `online-reload-pause` (Club Legends first, skill `early-access`).

**The owner's decisions (16 December 2026, through the orchestrator):** D1: the hold is **5 minutes**
(`RELOAD_HOLD_SECONDS` 300), for a reload and a closed tab alike. D2: **(b)**, a separate `<name> (online).sav` beside
the career's save; the career's own save is never overwritten. D3: the **full** version, the engine walk of Restore
Network Game now. D4: no stored passwords; friends type the game password and their manager password again. Where the
text below still offers a choice, these decisions settle it.

**The owner's decision after the build (16 December 2026, through the orchestrator):** (1) the friends' automatic
rejoin on 4006 and the relay's take-back of a held code by the same account stay ungated, for every player (they only
add); (2) the "<career> (online).sav" file counts toward the player's Cloud Saves quota, as any save.

## 1. What happens today, step by step

The career runs only in the host's tab: the friends' pages draw the host's packets, and the relay
(`web/online.mjs`, app `cm0102-online`) only forwards bytes. So the game state that has not been saved is in that tab's
memory and nowhere else.

1. The host reloads (or closes) the tab. `pagehide` fires.
2. `web/loader.js:2723` (`mountOnline`): `addEventListener('pagehide', () => online.stop())`. The comment says why:
   review C145, "a host who closes the tab or leaves the page ends the game at once (...) so the friends get 'the host
   left' and not ten minutes of the host away".
3. `online.stop()` (`web/online.js`, `self.stop`) calls `lobbyClose()`, which sends `DELETE /v1/games/<code>` with
   `keepalive` (the lobby entry goes), and `relayHostStop(false)`, which closes the host's relay WebSocket with code
   1000.
4. The relay, host socket `close` handler in `hostOpened` (`web/online.mjs`): `if (code === 1000) { remove(g); return; }`.
   `remove` → `closeSockets` closes every manager with `CLOSE_HOST_LEFT` 4000 `host_left`. (The DELETE has the same
   effect if it arrives first.)
5. The friends' pages: the join link ends (`online.js` `join`, `ws.onclose`); their game loses its host. To play on
   they must open the invite link again, after the host has hosted again.
6. The host's new page starts with nothing in memory. The host loads the career's last save by hand (start screen,
   Network Play, Restore Network Game, the game's name, Next, Next, the save, Ok:
   `tests/online/browser_restore_host.mjs`) and the game registers. The code is the same as before when the browser
   kept it (`online.js` `keepCode` / `storedCodes`, `localStorage` `cm0102-online-codes`, one per `name|database`,
   C170: not a code that was listed when this hosting is not), because the relay takes a code back with its token
   (`register`: the token is a keyed hash of the code).
7. Everything since the last save is lost. The only saves made during online play today are the player's own, the
   game's own Auto Save option, the host's quit (a window close in the PC build, `net_session_defer_quit`) and a phone
   host leaving the page (`online-phone-host`, `phonehost.js` → `askSave` → `net_session_screen_idle`).

What already exists and is reused:

- **Host away** (`online.mjs`, `HOST_AWAY_SECONDS` 600): a host socket that closes with any code but 1000, from a host
  that connected with `resume=1` (the page always does), while friends are connected, puts the game in "away": the
  friends' sockets stay, get the exact text `{"t":"away"}`, their bytes are held (up to `HELD_BYTES`), and the game
  does not expire. Friends' pages toast "The host has paused the game. It goes on when they are back."
  (`onlineui.js`, from `online.hostAway()`). If the host does not come back in 600 s, `awayOver` ends the friends'
  channels with 4000.
- **Resume line**: a host that comes back sends `{"t":"resume","got":{...}}`; channels it does not know (or `got: null`)
  are ended by the relay (`resumed`). A reloaded page knows no channel, so today a reload that did *not* go through
  `pagehide` (a crash) would end every friend's channel at the host's return.

## 2. What changes

### Part 1: the relay holds the game after the host's page drops

Page (`loader.js`, behind `online-reload-pause` for the host):

- At `pagehide` while hosting an open game: do **not** call `lobbyClose()` (no DELETE) and do not close the relay
  socket with 1000. Close it with a new code **4005 `host_reload`** (a browser may only send 1000 or 3000–4999), and let
  the rest of `stop()` run (timers, the joiner's own sockets). If the browser does not get the close frame out before
  the page dies, the relay sees 1006/1001: also not 1000, so the same path.
- Without the feature (other hosts), `pagehide` stays `online.stop()` exactly as today (C145).
- Exit Game, Stop hosting and every other normal end still close with 1000: the game ends at once as today.

Relay (`online.mjs`):

- Host socket `close` with a code other than 1000 from a `resume` host: the game goes "away" for `HOST_AWAY_SECONDS`
  **also when no friend is connected** (today only with friends; with none the game is pruned after `EXPIRE_SECONDS`
  90 s, too short for a reload, a load and a restore).
- `register` with the stored code and token, same account, while the old hosting is away (host not connected): today
  this is refused `code_in_use` when the `gameId` differs, and a reloaded engine makes a new `gameId`
  (`net_lobby.c:197`, `be-<key>-<ms>`), so the page falls back to a **new code** and the friends' links break. New:
  the same account with the right token may take its own away game back; the old hosting's channels end with the new
  close code below, its lobby entry is replaced. Another account still gets `not_host`; a code whose host is connected
  still gets `code_in_use`.
- A host back with a fresh engine sends `{"t":"resume","got":null}` (the page sends `null` when this page never had
  a relay connection for this code). The relay ends the friends' channels with a new close code **4006
  `host_restarted`** in place of 4000, so a friend's page can tell "the host reloaded and is back" from "the host left"
  or "the away time ran out" (both stay 4000).
- Friends still get the exact text `{"t":"away"}` (old pages compare the whole string, `online.js` `ws.onmessage`); a
  new extra line `{"t":"reload"}` is sent just after it when the close code was 4005, so new pages can say "the host's
  page reloaded". Old pages ignore it (any other text is ignored).

### Part 2: saves during online play

Engine (`src/recomp_rt/win/net_session.c`, game code: `same-save-check`):

- A new ask from the page, like the phone's save on leaving (`net_web_save_asked` / `askSave`), taken at the same poll
  and under the same rule: `net_session_screen_idle` at the screen loop's poll 0x7fcc14 of `ScreenManager::monitor`
  0x7fc7e0, only inside the human turn `game_run_human_turn` 0x5cde40 (`leave_save_may`, review C154: the same poll
  runs in the day loop 0x5cccd0 at 0x5cd2a3 and on a match day, where the original never saves).
- The page asks at most once every `ONLINE_SAVE_EVERY_MS` (proposed 5 minutes of real time) while the game is hosted
  online with the feature on. So a reload loses at most about five minutes of play (or the time since the last human
  turn). Each save holds the friends for the seconds it takes, as the phone's save does today.
- **Which file** (owner's decision D2, below). The existing host saves (`save_now`) write the career's own save file:
  `save_game_data` 0x82e430 with the flags 0x16 and the path `_makepath` 0x945b13 makes, as at 0x7617c9: the save folder
  `[0xae3138]+0xf`, the game's file name `[0xae3138]+0x113`, `.sav` (`net_session.c` `save_path`, read from the clean
  cm0102.exe 3.9.68 on 14 December 2026 and cited there; the caller is `menubar_handle_command` 0x7615d0, the call at
  0x7617d5..0x7617d8 is the one `docs/research/2026-10-17-season-save-part.md` lists as the Auto Save). That is the same
  file the player's own Save Game and the game's Auto Save option overwrite. This container has no cm0102.exe (and no
  engine toolchain), so I could not read 0x7615d0 again for this note; the addresses above are the ones the code
  already cites, and the build reads them again where the exe is.

### Part 3: "Resume your online game" after a reload

Page:

- At `pagehide` (feature on, an open hosted game) the page writes a small record in `localStorage`
  `cm0102-online-resume`: the career key (`name|database`, as `cm0102-online-codes`), the code, the save file's name,
  the time. It is cleared by any normal end of hosting (1000 close) and ignored after `HOST_AWAY_SECONDS`.
- The new page finds the record (read inside try/catch: the C171 trap) and, once the game files are there, shows a box:
  **"Resume your online game"** — the career's name, "Your friends are waiting" (when `relay-state` says `away`), and
  Resume / Not now. Not now clears the record; the relay's away time then ends the friends' channels as today.
- Resume: the engine walks the original's own Restore Network Game screens to that save (part 3b), the game registers
  with the stored code and token (already so: `lobbyHost` → `storedCodes`), and with the relay change of part 1 the code
  is the same and the relay still holds the game.

Engine (game code): **3b, a restore walk** like the invite walk (`win/invite.c`: commands on the original's inputs,
ended by any click of the player, ended after a time): start screen → Network Play → Restore Network Game → the game's
name → Next → Next → the save → Ok, the same screens `browser_restore_host.mjs` clicks. Each step's input and command
word is read from the original's code and cited in the code, as `invite.c` does. (Owner's decision D3: walk now, or a
first version that only guides the host.)

### Part 4: friends join again by themselves

Page (`online.js` joiner, `onlineui.js`):

- A joiner whose link ends with **4006** (the host is back with a fresh game) or that saw `{"t":"reload"}` and then
  the host's return: the page says "The host is back: joining again…" and, as "Join from Settings" already does
  (`restartTo`: the saves stored, the engine let go, then the page loads), loads `/?join=<code>` with a one-time marker
  so the invite walk (`win/invite.c`) runs from the start screen, the path `browser_two_pages.mjs` tests. Reloading the
  friend's page is safer than asking a joiner's engine, which has just lost its host, to walk from wherever it stopped.
- While the host is away after a reload, the friend's page polls `GET /v1/games/<code>/relay-state` (every 5 s, at most
  `HOST_AWAY_SECONDS`) and rejoins as soon as it says `connected`. The join page's toast changes to "The host's page
  reloaded. The game goes on when they are back." (new text, ten languages).
- The game's password (the lobby's, the password box of slice 6) is asked again by the game as on any join: the page
  does not store it. A manager with a password: the restored game makes it computer controlled until its owner comes
  back (`setup_assign_restored_network_managers` 0x8387e0, 0x83888d..0x8388a5, cited in `net_session.c`), and the
  friend clicks their manager on Manager Status and types their password, the original's own rejoin
  (`setup_on_network_player_joined` 0x838a80; the password box 0x822ec0). (Owner's decision D4.)

## 3. Deploy compatibility

| Relay | Page | Result |
|---|---|---|
| old | old | today |
| new | old | today: the old page sends DELETE and 1000 at `pagehide`; the new relay ends the game at once. |
| old | new | The host's reload is an "away" when friends are connected (any code but 1000): friends see the existing "paused" toast. With no friend connected the entry expires after 90 s. At the return the old relay refuses the stored code (`code_in_use`, new `gameId`) and the page takes a new code, as today; `got: null` ends the friends' channels with 4000, so the new friend page does not rejoin (it does not know the host came back) and says the host left. Safe, no better than today. |
| new | new | the full flow. |

Deploy order (skill `online-play`): relay first, then the site.

## 4. What a player can no longer see or do

- **A host who closes the tab** (not a reload): browsers do not tell `pagehide` of a close from one of a reload. With
  the feature on for the host, the friends no longer get "the host left" at once (C145): they see "the host's page
  reloaded or closed", and the game waits up to 10 minutes before it ends for them. The host is still asked "Leave
  site?" first (`onlineui.js` `beforeunload`). This reverses part of C145 for Club Legends while early: owner's
  decision D1.
- Nothing else is taken away: without the feature every path is today's; Exit Game ends at once as today; the phone
  host's save on leaving stays as it is.

## 5. Risks

- **Overwriting a save** (D2). The career's own file is overwritten every five minutes of online play if D2 chooses it,
  also when the player turned the game's Auto Save off.
- **The restore walk** (part 3b) is game code on the original's screens: the same-save and match checks, and two real
  browser runs (`browser_restore_host.mjs`, `browser_two_pages.mjs` and a new `browser_reload_resume.mjs`). This
  container has no engine toolchain (`emcc`) and no game files, so those runs need a session that has them (D3).
- A save at the human turn takes seconds on a big game; every five minutes the friends wait that long.
- The relay keeps away games with no friend for 10 minutes: at most `MAX_GAMES_PER_ACCOUNT` (2) per account, so no new
  flood; they count toward `MAX_OPEN_GAMES`.
- A friend's page reloads by itself: its own unsaved state is nothing (a joiner has no career of its own), and
  `restartTo` stores the user folder first.

## 6. Tests first, then checks

- `web/test/online.test.js` (relay): 4005 close with no friend → away, not pruned at 90 s; register with code+token by
  the same account while away and a new `gameId` → same code, old channels end 4006; another account → `not_host`;
  connected host → `code_in_use`; `got: null` → 4006; `{"t":"away"}` exact text still sent, then `{"t":"reload"}`.
- `web/test/onlinepage.test.js` (page): `pagehide` with the feature → no DELETE, close 4005, resume record written; without
  → today's DELETE and 1000; the joiner's 4006 → rejoin asked; storage denied → no throw (C171).
- `web/test/phonehost.test.js` / a new `onlinesave.test.js`: the save ask every 5 minutes while hosted, none when not.
- `tests/leavesave/test_leave_save.c` for the engine's rule; `same-save-check` for the engine change.
- Checks: `npm test`, `online-check`, `phonehost-check`, `invitecard-check`, `tour-check`, `i18n-check`, `early-check`
  (the key's on-screen check), plus the real-engine runs above where the game files are.

## 7. Estimate

| Part | Work |
|---|---|
| 1, relay and `pagehide` | half a day, with tests |
| 2, save asks (page and engine), same-save | half a day, plus the same-save run |
| 3, the resume box | half a day; 3b, the restore walk, one to two days with real-engine runs |
| 4, friends rejoin | half a day |
| texts in ten languages, `features.js`, early check, README | half a day |

About three to four days in all; parts 1, 2 (page), 3 (box) and 4 can be built and tested here; part 2's engine side
and 3b need the engine build and game files for their checks.

## 8. Needs the owner

- **D1. A closed tab is a pause too.** Browsers cannot tell a close from a reload. With the feature, a host who closes
  the tab leaves the friends waiting (up to 10 minutes) instead of "the host left" at once (C145). Proposed: accept,
  with the friends' message saying "reloaded or closed" and the existing "Leave site?" question for the host. Or a
  shorter wait for this case (for example 5 minutes).
- **D2. Which file the automatic save writes.** (a) The career's own save file, the same file Save Game and the game's
  Auto Save option write (what the host's quit and the phone's save on leaving already write). Simple, Resume loads the
  file the player knows; but it overwrites that file every 5 minutes even when the player turned Auto Save off.
  (b) A separate file beside it, `<game name> (online).sav`: the player's own save is never touched; Resume loads the
  newer of the two; one more file in the save list and in Cloud Saves. (c) (a) only when the game's Auto Save option is
  on, else no automatic save. Proposed: (b).
- **D3. The resume walk.** Build the engine walk of Restore Network Game now (one to two more days; its real-engine runs
  need a session with the engine toolchain and the game files, which this one lacks), or first ship the box that names
  the save and keeps the code, with the host clicking Restore Network Game as today. Proposed: build it, and the
  orchestrator names the session that runs the engine checks.
- **D4. Friends' passwords.** Proposed: the page stores no password; the game asks the game password again on the
  rejoin, and each friend clicks their manager and types their manager password (the original's rejoin). The other way
  (keeping the game password in the friend's page memory to fill the box) needs an engine change and keeps a password
  in the page.

## 9. As built (16 December 2026)

- **Relay** (`web/online.mjs`): `CLOSE_HOST_RELOAD` 4005, `CLOSE_HOST_RESTARTED` 4006, `RELOAD_HOLD_SECONDS` 300. A
  4005 close holds the game also with no friend; a register of its own away code with a new `gameId` (same account,
  right token) takes the code back and ends the old channels with 4006; a resume line with `got: null` ends them with
  4006 (it was 4000). Friends get the exact `{"t":"away"}` first, then `{"t":"reload"}`. A host that drops otherwise
  (1006, no 4005) is as before (the phone's 600 s with friends; no hold without).
- **Page** (`web/online.js`, `web/reloadpause.js`, `web/onlineui.js`, `web/loader.js`, `web/play.js`): `stop({ reload })`;
  a page's first relay connection for a code sends `got: null`; the joiner's `hostReloading`, `takeRejoin` (polls
  `relay-state` every 3 s after a 4006, at most the hold and a minute); `askOnlineSave` / `takeOnlineSaveAsk` /
  `onlineSaved`. `reloadpause.js` asks the online save at once when the game is open and then every 5 minutes, keeps the
  note `cm0102-online-resume` at pagehide only when an online save of this hosting exists (else the game ends as
  before), and the next page's box "Resume your online game" (index.html `#online-resume`) calls
  `rt_web_play_network`. While the game is open, Host and join says what a reload does (or shows the key's locked line
  with the old "closing it ends the game for them").
- **Engine**: `win/net_session.c` `save_online` (browser only) takes the ask only where `leave_save_may` allows (the
  human turn 0x5cde40); it writes `<career> (online).sav` and keeps the game's file name (+0x113), the save flag
  0xdd7130 and the save date 0xdd70a0 as they were, so Save Game still offers the career's file and Exit Game still asks
  "Save Game Before Exit" (0x762b9e..0x762be4, read from cm0102.exe 3.9.68 on 16 December 2026). `win/leave_save.c`
  `online_save_names`. `win/play.c` `win_play_network`: the Restore Network Game walk (addresses in its header), the
  newer of the two saves by time, and the career's name back in +0x113 after a load of the online save. The second
  Next on Enter Network Game Name does not wait for the entry to let go of the keys (it keeps them).
- **Tests**: `web/test/online.test.js` (relay), `onlinepage.test.js` (page against the relay), `reloadpause.test.js`,
  `tests/leavesave/test_leave_save.c`, `web/test/online-check.mjs` (the line, the locked line, the box), and the real
  engine `tests/online/browser_reload_resume.mjs` (restore, online save, reload, the box, the same code, the friend back).

## 10. The shared entry point: host a saved career again

For "Resume your online game" here and My games' "Host again" (docs/specs/2026-12-16-online-my-games.md):

```js
import { restoreNetworkGame } from './reloadpause.js';
const code = restoreNetworkGame({ module: window.Module, career, game, onEnd });
```

- `career`: the career's file name (with or without `.sav` or ` (online)`); `game`: the network game's name to type
  (at most 49 bytes). The engine (`win/play.c` `rt_web_play_network`) restores the newer of `<career> (online).sav` and
  `<career>.sav` on Network Play, Restore Network Game, from the start screen (with a game in play it refuses: restart
  first, as Play does).
- Returns -1 when the walk is on its way; else why not at once: play.c's `PLAY_*` (1 letters, 2 too long, 3 a game in
  play, 8 another walk runs), or -2 when the engine has no such walk. `onEnd(code)`: 0 when the game loads the save,
  else `PLAY_*` (4 no start screen, 5/6 a screen or the entry did not take it, 9 neither save is there, 10 no Network Play).
- The code: nothing to pass. The restored game registers as any hosted game, and `online.js` `lobbyHost` takes the
  career's stored code and token (`cm0102-online-codes`, by game name and database) with C170's rule; the relay gives
  back a code whose game it still holds (4006 to its old friends, who join again).
