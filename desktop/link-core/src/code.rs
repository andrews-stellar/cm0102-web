//! The game code (GLOSSARY.md, "Game code"): 8 characters from the relay's alphabet (web/online.mjs CODE_RE).

pub const CODE_ALPHABET: &str = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
/// The app's link scheme. Not `cm0102://`, which the PC Bosman Edition registers (research, section 9).
pub const SCHEME: &str = "cm0102link";

fn normal(s: &str) -> Option<String> {
    let t: String = s
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    (t.len() == 8 && t.chars().all(|c| CODE_ALPHABET.contains(c))).then_some(t)
}

/// The game code in what the friend pasted or the link that opened the app, or None.
///
/// Takes `cm0102link://join/<code>`, any web link that holds the code as a path part or a query value (the invite
/// link of cm0102.app), and a bare code in any case, with spaces or dashes.
pub fn parse_code(input: &str) -> Option<String> {
    let t = input.trim();
    if let Some(rest) = t.strip_prefix(&format!("{SCHEME}://")) {
        let rest = rest.split(['?', '#']).next().unwrap_or("");
        let mut parts = rest.split('/').filter(|p| !p.is_empty());
        return match (parts.next(), parts.next(), parts.next()) {
            (Some(j), Some(c), None) if j.eq_ignore_ascii_case("join") => normal(c),
            _ => None,
        };
    }
    if t.contains("://") {
        let u = url::Url::parse(t).ok()?;
        let from_query = u.query_pairs().filter_map(|(_, v)| normal(&v)).last();
        let from_path = u.path_segments().and_then(|s| s.rev().find_map(normal));
        return from_query.or(from_path);
    }
    normal(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_and_codes() {
        assert_eq!(
            parse_code("cm0102link://join/K7M2Q9RT").as_deref(),
            Some("K7M2Q9RT")
        );
        assert_eq!(
            parse_code("cm0102link://join/k7m2q9rt/").as_deref(),
            Some("K7M2Q9RT")
        );
        assert_eq!(parse_code("  K7M2-Q9RT ").as_deref(), Some("K7M2Q9RT"));
        assert_eq!(parse_code("k7m2 q9rt").as_deref(), Some("K7M2Q9RT"));
        assert_eq!(
            parse_code("https://cm0102.app/?join=K7M2Q9RT").as_deref(),
            Some("K7M2Q9RT")
        );
        assert_eq!(
            parse_code("https://cm0102.app/join/K7M2Q9RT").as_deref(),
            Some("K7M2Q9RT")
        );
    }

    #[test]
    fn not_a_code() {
        // 0, 1, I, L and O are not in the alphabet; 7 or 9 characters; another scheme's path.
        assert_eq!(parse_code("K7M2Q9R0"), None);
        assert_eq!(parse_code("K7M2Q9RI"), None);
        assert_eq!(parse_code("K7M2Q9R"), None);
        assert_eq!(parse_code("K7M2Q9RTT"), None);
        assert_eq!(parse_code("cm0102link://host/K7M2Q9RT"), None);
        assert_eq!(parse_code("cm0102link://join/K7M2Q9RT/extra"), None);
        assert_eq!(parse_code(""), None);
    }
}
