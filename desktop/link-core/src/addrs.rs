//! The computer's own IPv4 addresses. The standard game joins a game at an address (the list row's, or one typed in
//! Join Network Game), so the app takes the game's TCP connection on the computer's own addresses. Never on
//! 127.0.0.1: the game's loopback test binds 127.0.0.1:6667 (0x8af290, at 0x8af3e5).

use std::net::{Ipv4Addr, UdpSocket};

/// The computer's IPv4 addresses that are not loopback, the address the computer would use for the internet first.
pub fn local_ipv4() -> Vec<Ipv4Addr> {
    let mut all: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|i| match i.ip() {
            std::net::IpAddr::V4(a)
                if !a.is_loopback() && !a.is_unspecified() && !a.is_link_local() =>
            {
                Some(a)
            }
            _ => None,
        })
        .collect();
    all.dedup();
    if let Some(p) = primary_ipv4() {
        if let Some(i) = all.iter().position(|a| *a == p) {
            all.remove(i);
            all.insert(0, p);
        }
    }
    all
}

/// The address the system picks to reach the internet. A UDP "connect" sends nothing.
fn primary_ipv4() -> Option<Ipv4Addr> {
    let s = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    s.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?; // TEST-NET-1: never reached
    match s.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(a) if !a.is_unspecified() && !a.is_loopback() => Some(a),
        _ => None,
    }
}
