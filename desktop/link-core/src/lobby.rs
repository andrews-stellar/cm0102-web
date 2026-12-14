//! The relay app's `/v1` API (web/online.mjs; server/README.md, "API contract (version 1)").
//!
//! - `GET /v1/games/<code>`: the game, for the window (its name, host, whether it has a game password).
//! - `POST /v1/games/<code>/join` with `"client": "plain"`: the lobby checks the game password and that the host lets
//!   friends on the PC game in (plainPc), and gives a ticket that works once, within 60 s.
//! - The relay: `wss://…/v1/games/<code>/relay?role=manager&ticket=<ticket>`.

use serde::{Deserialize, Serialize};
use std::time::Duration;

/// The name the app gives at join. The relay checks it but keeps it nowhere; the game itself asks the friend's name.
pub const JOIN_NAME: &str = "CM01/02.app Link";

/// One game, as `GET /v1/games/<code>` gives it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub code: String,
    pub name: String,
    pub host_name: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub database: String,
    #[serde(default)]
    pub season: i64,
    #[serde(default)]
    pub day: String,
    #[serde(default)]
    pub human_clubs: Vec<String>,
    #[serde(default)]
    pub free_seats: i64,
    #[serde(default)]
    pub managers_online: i64,
    #[serde(default)]
    pub password: bool,
}

/// What went wrong. `code` is the relay's error (web/online.mjs MESSAGES: wrong_password, too_many_attempts,
/// plain_not_allowed, unknown_game, host_not_connected, bad_ticket, relay_full, unavailable, …) or `network` when the
/// relay was not reached, or `bad_answer`. The window words each code itself.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LobbyError {
    pub code: String,
    pub message: String,
}

impl LobbyError {
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        LobbyError {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl std::fmt::Display for LobbyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for LobbyError {}

/// The relay's error body, `{"error", "message"}`, or a general one for its status.
pub fn error_from_body(status: u16, body: &str) -> LobbyError {
    #[derive(Deserialize)]
    struct E {
        error: String,
        #[serde(default)]
        message: String,
    }
    match serde_json::from_str::<E>(body) {
        Ok(e) => LobbyError {
            code: e.error,
            message: e.message,
        },
        Err(_) => LobbyError::new(
            if status >= 500 {
                "unavailable"
            } else {
                "bad_answer"
            },
            format!("status {status}"),
        ),
    }
}

#[derive(Clone)]
pub struct Lobby {
    base: url::Url,
    http: reqwest::Client,
}

impl Lobby {
    /// base: the relay app, for example https://online.cm0102.app (http:// for a local test).
    pub fn new(base: &str) -> Result<Lobby, LobbyError> {
        let base = url::Url::parse(base)
            .map_err(|_| LobbyError::new("bad_request", "not a web address"))?;
        if !matches!(base.scheme(), "http" | "https") {
            return Err(LobbyError::new("bad_request", "not a web address"));
        }
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(20))
            .user_agent(concat!("CM01/02.app Link/", env!("CARGO_PKG_VERSION")))
            .build()
            .map_err(|e| LobbyError::new("network", e.to_string()))?;
        Ok(Lobby { base, http })
    }

    fn url(&self, path: &str) -> url::Url {
        let mut u = self.base.clone();
        u.set_path(path);
        u
    }

    async fn answer<T: for<'de> Deserialize<'de>>(
        r: Result<reqwest::Response, reqwest::Error>,
    ) -> Result<T, LobbyError> {
        let r = r.map_err(|e| LobbyError::new("network", e.to_string()))?;
        let status = r.status().as_u16();
        let body = r
            .text()
            .await
            .map_err(|e| LobbyError::new("network", e.to_string()))?;
        if !(200..300).contains(&status) {
            return Err(error_from_body(status, &body));
        }
        serde_json::from_str(&body)
            .map_err(|_| LobbyError::new("bad_answer", "the answer was not understood"))
    }

    /// The game with this code, or `unknown_game`.
    pub async fn game(&self, code: &str) -> Result<Game, LobbyError> {
        #[derive(Deserialize)]
        struct A {
            game: Game,
        }
        let a: A = Self::answer(
            self.http
                .get(self.url(&format!("/v1/games/{code}")))
                .send()
                .await,
        )
        .await?;
        Ok(a.game)
    }

    /// A plain ticket for one connection to the relay. The lobby checks the game password here.
    pub async fn join(&self, code: &str, password: Option<&str>) -> Result<String, LobbyError> {
        #[derive(Deserialize)]
        struct A {
            ticket: String,
        }
        let mut body = serde_json::json!({ "client": "plain", "name": JOIN_NAME });
        if let Some(p) = password.filter(|p| !p.is_empty()) {
            body["password"] = p.into();
        }
        let a: A = Self::answer(
            self.http
                .post(self.url(&format!("/v1/games/{code}/join")))
                .json(&body)
                .send()
                .await,
        )
        .await?;
        Ok(a.ticket)
    }

    /// The relay address of a human manager with this ticket.
    pub fn relay_url(&self, code: &str, ticket: &str) -> String {
        let mut u = self.url(&format!("/v1/games/{code}/relay"));
        let ws = if self.base.scheme() == "https" {
            "wss"
        } else {
            "ws"
        };
        let _ = u.set_scheme(ws);
        u.query_pairs_mut()
            .append_pair("role", "manager")
            .append_pair("ticket", ticket);
        u.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relay_address() {
        let l = Lobby::new("https://online.cm0102.app").unwrap();
        assert_eq!(
            l.relay_url("K7M2Q9RT", "1.a-b.p.x_y"),
            "wss://online.cm0102.app/v1/games/K7M2Q9RT/relay?role=manager&ticket=1.a-b.p.x_y"
        );
        let l = Lobby::new("http://127.0.0.1:8099").unwrap();
        assert!(l
            .relay_url("K7M2Q9RT", "t")
            .starts_with("ws://127.0.0.1:8099/v1/games/K7M2Q9RT/relay?"));
        assert!(Lobby::new("ftp://x").is_err());
    }

    #[test]
    fn errors() {
        let e = error_from_body(
            403,
            r#"{"error":"wrong_password","message":"Wrong password"}"#,
        );
        assert_eq!(e.code, "wrong_password");
        assert_eq!(error_from_body(502, "<html>").code, "unavailable");
        assert_eq!(error_from_body(404, "").code, "bad_answer");
    }

    #[test]
    fn game_fields() {
        let g: Game = serde_json::from_str(
            r#"{"code":"K7M2Q9RT","name":"Sunday","hostName":"Matt","version":"0.8.1","database":"Original",
                "season":2001,"day":"2001-07-01","humanClubs":["Leeds"],"awayClubs":[],"freeSeats":3,
                "managersOnline":1,"pingMs":0,"password":true}"#,
        )
        .unwrap();
        assert_eq!(g.host_name, "Matt");
        assert!(g.password);
    }
}
