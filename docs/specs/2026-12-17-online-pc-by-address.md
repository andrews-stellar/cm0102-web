# Joining from the standard PC game by address, with no download

Status: built on `claude/online-pc-by-address`, 17 December 2026, for the owner's "Build no-app joining". A player's
words: "he types ip in and bang he joins. No app no nothing." The host plays in the browser; the friend plays the
standard PC game, CM 01/02 3.9.68. **Not tried with a real 3.9.68 game.** Feature key: `online-pc-address`
(`web/features.js`, Club Legends first). CM01/02.app Link stays, as the fallback.

## What the original allows

From `docs/research/2026-10-27-network-code-reading.md` (the 3.9.68 binary was read there with capstone; this
container has no copy of `cm0102.exe`, so the addresses below are that reading's, not read again here):

- **A typed address joins by TCP only.** Join Network Game's text is compared with the list's names; with no match it is
  the address itself (`Network::host_or_join_game` 0x77a9f0, join branch 0x77ab15..0x77ab88), parsed with
  `sscanf("%d.%d.%d.%d")` (`parse_ipv4_address` 0x8ae0d0: no host names, the game has no `gethostbyname`), then a
  blocking connect to port 6667 (`TcpIp::connect_to_host` 0x8ae640). There is no hello packet: the connection is the
  whole join (section 3, "The join handshake"). So a connection carries no code, no game name and no password.
- **The game list never asks an internet address.** `CM3 LIST SERVER REQ` is sent at 0x81f906, 0x81fc2d and 0x81fddc
  through `TcpIp::send_datagram` 0x8aec90 with no target, which sends to each adapter's subnet broadcast
  (0x8af24c..0x8af267), never to a typed address. A list row also needs a reverse DNS name for its sender
  (`TcpIp::can_resolve_address` 0x8aee00 at 0x77b1be). So "type the address, see the games, pick one" cannot happen
  in the original's screens over the internet, and a UDP list answer from a server would never be asked for.
- **The game password field is the host's game's own**: the game checks it on the host's screens after the join; the
  joiner's Join Network Game has no password field that reaches the network (section 7).

So the one thing the server learns from the game is the address it connects from.

## The design

1. The host (Online, Host and join) ticks "Friends on the PC game may join" (`plainPc`, unchanged). Where the relay
   names its PC address (`GET /v1/pc`) and `online-pc-address` is not locked for the host, the page also sends
   `pcAddress: true` (register and heartbeat) with the site's PC pass (`onlinepass.mjs`: a Club Legend while early,
   then every host; the relay takes `pcAddress` only with one of the game's own account, review C193) and shows: "No download for them: on that PC, they open your link (or
   type your code … in Online, Join a friend's game) and click Join from the PC game, then type <address> in Join
   Network Game."
2. The friend opens the invite link on the PC (or types the code in Online). The invite card offers **Join from the
   PC game** first (Link after it). With a game password the card asks for it. The page calls
   `POST /v1/games/<code>/pc` on `CM_PC_ARM_URL`, a host name with only an A record, so the call comes over IPv4.
3. The relay checks: an IPv4 caller (else `pc_ipv6`), the address's arming limits, a game that offers it, a host
   connected, the game password through the same `join()` as every join (its wrong-password limits too). Then it arms
   the caller's IPv4 for that game for 120 s (`pc_busy` when that address is armed for another game).
4. The card says: "Now, within 2 minutes: start CM 01/02 on this PC in a window, click Network Game, then Join Network
   Game, type <address> and click Join." The page drops its own invite, so it does not also join as a browser manager.
5. The game connects to `<address>:6667`. Fly's proxy gives the bridge a PROXY v1 line with the game's address. An
   armed address: the arming is used up, the bridge mints a plain ticket in-process and opens the relay's manager
   WebSocket on loopback, exactly as Link does over the internet; the host sees `{"t":"open","ch":n,"plain":true}`.
   No arming: the connection is closed at once.

The bridge runs inside the relay app (`web/onlinepc.mjs`, started by `web/online.mjs`): the games live in that one
machine's memory, so the bridge needs no API of its own, and the relay's own checks (ticket, plain flag, channels, the
host away) apply unchanged.

## Review C128 and C129 (the first no-download design, 14 December 2026)

- C128 (a stranger behind a shared IPv4 joins past the password): the arming is single use, 2 minutes, one game per
  address at a time, and the password is checked before it. A connection with no arming is closed. What stays: a
  stranger behind the same IPv4 (a mobile network, an office) who types the address within those 2 minutes, before the
  friend, takes the place. The friend then finds the connection closed and arms again; the host sees an unknown human
  manager and can Kick (Network tab). Owner's call below.
- C129 (IPv6 browsers): the arming goes to a name with only an A record; a call that still arrives over IPv6 gets
  `pc_ipv6` and the card says to use Link.

## Limits (all in memory; no address is logged; maps are capped and pruned)

| What | Limit |
|---|---|
| Arming tries per address | 10 in 10 minutes |
| Arming failures per address (unknown code, game not offering it, wrong password): the code guess limit | 5 in 10 minutes |
| Armings | one per address, 120 s, single use |
| Connections per address | 3 at once, 10 a minute (armed ones: an address with no arming is closed before any count, C192) |
| Connections in all | 300 (and `fly.toml` concurrency) |
| PROXY line | within 5 s, TCP4 only |
| Idle | 5 minutes with no byte either way (the game sends a keepalive every 30 s with no new screen, 0x7fe212) |
| Framing | a length of 1 to 49,999 (`Network::send_packet` 0x77ac30: 0x77ac43, 0x77acb4); anything else ends the connection |
| Bytes before the relay opens | 64 KiB |
| Addresses tracked | 20,000; past it, a new address is refused |
| UDP | none opened |

## Tests

- `web/test/onlinepc.test.js`: the framing (vectors shared with Link: `tests/online/vectors/game-packets.json`, read by
  `desktop/link-core/src/list.rs` `shared_vectors` too), IPv4 only, the PROXY line, the arming limits and memory cap, the
  route (password, guess limit, IPv6, busy, the flag), a connection with and without arming, single use, malformed
  packets, the host leaving, connection limits, idle and PROXY timeouts.
- `tests/online/pc_e2e.mjs`: the relay with its PC port, a stand-in of Fly's proxy, a host on the relay, a fake 3.9.68
  game over real UDP and TCP (the fake game is shared with `link_e2e.mjs`: `tests/online/fake_game.mjs`).
- `web/test/onlinepage.test.js`: the page module's calls; `web/test/online-check.mjs`: the host's line in each early
  state and the friend's card.

## Needs the owner

- **The flow: approved by the owner, 17 December 2026** (relayed by the orchestrator, after the owner checked it with
  the player who asked for it). The friend arms on the invite page on the PC, then types the address. The brief's
  pick-a-game-in-the-list flow is not possible with the original's screens.
- **The C128 residue** (a stranger behind the friend's own IPv4 who types the address within the friend's 2 minutes
  takes the place; the host can Kick): accepted on 17 December 2026. The orchestrator judged it acceptable because the
  host can Kick, told the owner so, and the owner did not object. That is not an explicit yes from the owner, and the
  orchestrator will correct this line if he says otherwise.
- The dedicated IPv4 (about $2 a month) on `cm0102-online`: the owner's yes is needed before the orchestrator
  allocates it.

## How-to screenshots

`docs/screens/2026-12-17-pc-address/`, made by `web/test/pcaddress-shots.mjs` at deviceScaleFactor 2, with the
stand-in site and lobby, made-up names and the documentation address 203.0.113.7:
1. `1-host-online-window-pc-line.png`: the host's Online window, Host and join, with the PC line.
2. `2-friend-invite-card-join-from-pc-game.png`: the friend's invite card, Join from the PC game.
3. `3-friend-game-password.png`: the game password step.
4. `4-friend-address-to-type.png`: the address to type.

There is no shot of the game's own Join Network Game screen. The stand-in engine has no game screens, and this
container has no game files or engine build.
