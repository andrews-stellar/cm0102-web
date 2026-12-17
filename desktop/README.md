# CM01/02.app Link

The small desktop app for a friend who plays the standard PC game, CM 01/02 3.9.68 (not Bosman Edition), and wants to
join a network game hosted in the browser on cm0102.app (`GLOSSARY.md`, "CM01/02.app Link";
`docs/specs/2026-12-14-browser-online-play-spec.md`, slice 6; `docs/research/2026-12-14-browser-online-play.md`,
section 9). Windows first; Linux and Mac are slices 7 and 8.

**Not yet tried with a real 3.9.68 game.** The window says so until a real player has played through it.

Where the relay names its PC address, a friend can also join with no download at all (`online-pc-address`,
`docs/specs/2026-12-17-online-pc-by-address.md`): the relay app does on the server what this app does on the PC. Link
stays the fallback (a friend whose connection reaches us by IPv6 only, or a host without it).

## What the friend does

1. Downloads `CM0102.app Link_<version>_x64-setup.exe` from the newest `link-v<version>` release of this repository
   and opens it. It installs for the friend only, with no administrator rights.
2. The app is not signed yet, so Windows shows **"Windows protected your PC"**. Click **More info**, then **Run
   anyway**. (A signature can come later without a change to the app.)
3. Opens the host's invite link (`cm0102link://join/<code>`), or pastes the link or the game code into the app.
4. Types the game password if the game has one, and clicks Join.
5. Starts CM 01/02 in a window (not full screen: the game's own address scan switches a full screen game to a window
   or ends it, 0x8aeeb7..0x8aef7f), clicks Network Game, Join Network Game, and picks the game in the list. If the
   list stays empty (the standard game's `~net.out` problem on modern Windows), the app shows the address to type in
   Join Network Game.

Uninstall: Settings, Apps, Installed apps, CM0102.app Link, Uninstall. The uninstaller removes the app, its
shortcuts and the `cm0102link://` link.

The files are named `CM0102.app Link` (the product name): a `/` cannot be in a Windows file or shortcut name. The
window's title and its texts say CM01/02.app Link.

## How it works

```
 3.9.68 game ──UDP 6667 (list)──▶ app ──HTTPS──▶ online.cm0102.app (web/online.mjs)
             ◀──TCP 6667 (game)──▶     ◀──WebSocket (role=manager, plain ticket)──▶ host in the browser
```

- `link-core/` (a library, no window; its tests run on Linux):
  - `code.rs`: the game code from a link or a pasted text.
  - `lobby.rs`: `GET /v1/games/<code>` and `POST /v1/games/<code>/join` with `"client": "plain"`. The lobby checks
    the game password and that the host lets friends on the PC game in (`plainPc`), and gives a ticket that works
    once, within 60 s.
  - `list.rs`: the original's list packets: `CM3 LIST SERVER REQ` (20 bytes) and the 119-byte `ACK` (tag, host name,
    game name at byte 69). Network code reading (`docs/research/2026-10-27-network-code-reading.md`), section 2.
  - `bridge.rs`: answers the list with the invited game only (asked, on 0.0.0.0:6667 on Windows, and unasked, to the
    game's own list socket every 2 s); takes the game's TCP connection on the computer's own addresses, port 6667
    (never 127.0.0.1, where the game's loopback test listens), and only from this computer; for each connection a
    plain ticket and the relay's WebSocket, the bytes passed both ways as they are (the relay keeps the game's 4-byte
    length framing in the stream). It tells the window when the host is away and back, left, or removed the friend.
  - `src/bin/link-cli.rs`: the same without a window, for the tests and for a try by hand.
- `src-tauri/`: the Windows app (Tauri 2): the link scheme (deep-link plugin), one copy at a time (single-instance:
  a second link goes to the open app), the signed updates (updater plugin), the per-user NSIS installer
  (`installMode: currentUser`).
- `ui/`: the window, in the site's colours and fonts (`web/index.html` `:root`). English only for now.

The relay marks the friend's channel `{"t":"open","ch":n,"plain":true}`. The host must let such a channel in without
its `BOSMAN HELLO` check (`src/recomp_rt/win/net_core.c` `check_pending`), for plain channels only: that is the
browser host's part (slices 2 and 3), with the host's option "Friends on the PC game may join" (`online-plain-pc`).

## Tests

- `cargo test -p link-core` (in `desktop/`): the list packets (also against `tests/online/vectors/game-packets.json`, the
  vectors the server's no-download bridge `web/onlinepc.mjs` reads too, so the two cannot drift apart), the codes, the lobby's answers, and the bridge with a
  WebSocket server and an in-memory game connection (bytes both ways, the five sends of one packet in one frame, away
  and back, the host leaving, the game leaving, the ticket used only while fresh, a connection from another computer
  dropped).
- `node tests/online/link_e2e.mjs desktop/target/debug/link-cli` (after `cargo build -p link-core --bin link-cli` and
  `npm ci` in `web/`): the real relay app on a local port, a host on the relay's host side, the bridge, and a fake
  3.9.68 game speaking the original's list packets and its TCP packets (a 4-byte length sent one byte at a time, then
  the body). It checks the list answer, the plain channel, packets both ways, the host away and back with the held
  click, a second connection with a new ticket, the host leaving, and the refusals (wrong password, a host that does
  not take friends on the PC game, a game that is not open).
- CI (`.github/workflows/link-app.yml`): both of the above on Linux, the Rust tests on Windows, and the Windows build
  with its installer, kept as the run's artifact `cm0102-link-windows-unsigned`.

Not tested yet:

- The real 3.9.68 program, on Windows 10 and 11: the list row, the join, a match day, install without admin, the link,
  uninstall. The Windows-only list socket (0.0.0.0:6667 beside the game's own bind to its address) is the part to
  watch: if the game's list stays empty, joining by the typed address still works.
- A browser host: slice 2 builds it.
- The research's rough edges: through the relay's delay a Next after typing a name may need a second click (the click
  fixes live in Bosman Edition's runtime), and a sound only Bosman Edition has is unknown to 3.9.68.

## Releases

A release happens only when the orchestrator says so: Actions, "CM01/02.app Link", Run workflow, on `main`, with
"publish" ticked. The job builds the app again with the update key, makes the release `link-v<version>` (the version is
`src-tauri/tauri.conf.json` `version`; raise it first, with `package.json` and `Cargo.toml`'s workspace version) and
puts `latest.json` on the release `link-updates`, where the app looks for updates. The app asks before it updates,
checks the update's signature and installs it per user.

### The update key (the owner, once)

The update key signs each update, so that an installed app takes updates only from us. The owner makes it and adds it
to GitHub himself; no one asks for it in a chat, and it goes in no file of the repository.

1. On your own computer, with Node.js installed, run:

   ```
   npx @tauri-apps/cli@2 signer generate -w ~/.tauri/cm0102link.key
   ```

   It asks for a password: choose one (and keep it in your password manager). It writes two files: the private key
   `~/.tauri/cm0102link.key` and the public key `~/.tauri/cm0102link.key.pub`.
2. On GitHub, open the repository's Settings, then Secrets and variables, then Actions.
3. On the **Secrets** tab, New repository secret:
   - Name `TAURI_SIGNING_PRIVATE_KEY`, value: the whole text of `~/.tauri/cm0102link.key`.
   - Name `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, value: the password from step 1.
4. On the **Variables** tab, New repository variable: name `LINK_UPDATER_PUBKEY`, value: the whole text of
   `~/.tauri/cm0102link.key.pub`. (The public half is not a secret; the release job puts it into the app.)
5. Keep a copy of `cm0102link.key` and its password somewhere safe besides your computer. Without them, installed apps
   cannot take updates, and every friend must download the app again by hand.

Without the key the release job stops with a message; the branch builds (the `windows` job) need no key.
