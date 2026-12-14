//! CM01/02.app Link: lets a friend who plays the standard CM 01/02 3.9.68 game join an online network game hosted on
//! cm0102.app (docs/specs/2026-12-14-browser-online-play-spec.md, slice 6; docs/research/2026-12-14-browser-online-play.md,
//! section 9).
//!
//! - [`code`]: the game code from an invite link (`cm0102link://join/<code>`) or a pasted code.
//! - [`lobby`]: the relay app's `/v1` API (web/online.mjs): the game, and a single-use plain ticket.
//! - [`list`]: the game list packets of the original (`CM3 LIST SERVER REQ` and `ACK`).
//! - [`bridge`]: the game's LAN side: the list answer, and its TCP connection carried over the relay's WebSocket.
//! - [`addrs`]: the computer's own IPv4 addresses.
//!
//! The library has no window, so its tests run anywhere. The Windows app (`desktop/src-tauri`) and the test program
//! `link-cli` (tests/online/link_e2e.mjs) use it.

pub mod addrs;
pub mod bridge;
pub mod code;
pub mod list;
pub mod lobby;

/// The relay app of online play in the browser (web/deploy/online/).
pub const DEFAULT_RELAY: &str = "https://online.cm0102.app";
/// The original's network port, for UDP and TCP (network code reading, section 2).
pub const GAME_PORT: u16 = 6667;
