//! The original's game list packets (docs/research/2026-10-27-network-code-reading.md, section 2).
//!
//! - `CM3 LIST SERVER REQ`: the joiner's game list asks, 20 bytes: the 19 characters and a zero. The host compares it
//!   with `strcmp` (`Network::receive_packet` 0x77af20, at 0x77afb4..0x77afec), so the zero must be there.
//! - `CM3 LIST SERVER ACK`: the answer, 119 bytes: the tag (bytes 0..18, no zero), the host's computer name (bytes
//!   19..68) and the game name (bytes 69..118). The joiner takes any datagram whose first 19 bytes are the tag
//!   (0x77b0d4), uses the sender's address as the game's address (0x77b10d) and the game name from byte 69
//!   (0x77b12b..0x77b143). It does not read the host name.

pub const TAG_LEN: usize = 19;
pub const REQ: &[u8; TAG_LEN] = b"CM3 LIST SERVER REQ";
pub const ACK: &[u8; TAG_LEN] = b"CM3 LIST SERVER ACK";
pub const ACK_LEN: usize = 119;
const FIELD: usize = 50;

/// True for the game list's question (the tag and its zero; what follows the zero does not count, as in `strcmp`).
pub fn is_list_request(d: &[u8]) -> bool {
    d.len() > TAG_LEN && &d[..TAG_LEN] == REQ && d[TAG_LEN] == 0
}

/// Text as the game reads it: Latin-1 (the relay allows only Latin-1 names, web/online.mjs LATIN1_TEXT).
pub fn latin1(s: &str) -> Vec<u8> {
    s.chars()
        .map(|c| if (c as u32) < 0x100 { c as u8 } else { b'?' })
        .collect()
}

fn field(out: &mut [u8], s: &str) {
    let b = latin1(s);
    let n = b.len().min(FIELD - 1); // always a zero at the end, as the game's 50-byte fields
    out[..n].copy_from_slice(&b[..n]);
}

/// The answer that shows one row in the game list: the invited game.
pub fn list_answer(host_name: &str, game_name: &str) -> [u8; ACK_LEN] {
    let mut p = [0u8; ACK_LEN];
    p[..TAG_LEN].copy_from_slice(ACK);
    field(&mut p[TAG_LEN..TAG_LEN + FIELD], host_name);
    field(&mut p[TAG_LEN + FIELD..], game_name);
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answer_bytes() {
        let a = list_answer("Matt", "Sunday League");
        assert_eq!(a.len(), 119);
        assert_eq!(&a[..19], b"CM3 LIST SERVER ACK");
        assert_eq!(&a[19..23], b"Matt");
        assert!(a[23..69].iter().all(|&b| b == 0));
        assert_eq!(&a[69..82], b"Sunday League");
        assert!(a[82..].iter().all(|&b| b == 0));
    }

    #[test]
    fn long_and_accented_names() {
        let long = "x".repeat(80);
        let a = list_answer(&long, "Atlético München ☃");
        assert_eq!(a[19 + 48], b'x');
        assert_eq!(a[19 + 49], 0, "the host name field ends with a zero");
        assert_eq!(&a[69..69 + 18], b"Atl\xe9tico M\xfcnchen ?");
    }

    /// The packets the server bridge's tests use too (tests/online/vectors/game-packets.json, web/test/onlinepc.test.js),
    /// so Link and the bridge read the game alike.
    #[test]
    fn shared_vectors() {
        let v: serde_json::Value = serde_json::from_str(include_str!(
            "../../../tests/online/vectors/game-packets.json"
        ))
        .unwrap();
        let hex = |s: &serde_json::Value| -> Vec<u8> {
            let s = s.as_str().unwrap();
            (0..s.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
                .collect()
        };
        assert!(is_list_request(&hex(&v["list"]["request"])));
        for n in v["list"]["not_requests"].as_array().unwrap() {
            assert!(!is_list_request(&hex(n)));
        }
        for a in v["list"]["answers"].as_array().unwrap() {
            let want = hex(&a["packet"]);
            assert_eq!(
                list_answer(a["host"].as_str().unwrap(), a["game"].as_str().unwrap()).to_vec(),
                want
            );
        }
        // The framing the bridge checks: every packet the game sends is a 4-byte little-endian length of 1 to 49,999,
        // then the body (Network::send_packet 0x77ac30). Link passes the stream as it is; its batches never split a
        // vector's packet in a way the relay would change (bytes in = bytes out).
        for f in v["framing"].as_array().unwrap() {
            if f["error"].as_bool() == Some(true) {
                continue;
            }
            let stream: Vec<u8> = f["chunks"]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(&hex)
                .collect();
            let packets: Vec<u8> = f["packets"]
                .as_array()
                .unwrap()
                .iter()
                .flat_map(&hex)
                .collect();
            assert!(stream.starts_with(&packets), "{}", f["name"]);
        }
    }

    #[test]
    fn request() {
        assert!(is_list_request(b"CM3 LIST SERVER REQ\0"));
        assert!(is_list_request(b"CM3 LIST SERVER REQ\0junk"));
        assert!(
            !is_list_request(b"CM3 LIST SERVER REQ"),
            "no zero: strcmp fails"
        );
        assert!(!is_list_request(b"CM3 LIST SERVER REQX"));
        assert!(!is_list_request(&list_answer("a", "b")));
    }
}
