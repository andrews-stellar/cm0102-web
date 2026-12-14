//! The app's join without its window, for tests (tests/online/link_e2e.mjs) and for a try by hand:
//!
//!   link-cli --relay http://127.0.0.1:8099 --code K7M2Q9RT [--password pw]
//!            [--listen 127.0.0.1:6667] [--list-port 0.0.0.0:6667] [--answer-to 127.0.0.1:6667]
//!
//! Without --listen it takes this computer's own addresses, as the app does. Each event is one JSON line on stdout.
use link_core::bridge::{self, Config, Event};
use link_core::lobby::Lobby;
use std::net::{Ipv4Addr, SocketAddrV4};

fn say(e: &Event) {
    println!("{}", serde_json::to_string(e).unwrap());
}

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let (mut relay, mut code, mut password) =
        (link_core::DEFAULT_RELAY.to_string(), String::new(), None);
    let (mut listen, mut list_port, mut answer_to) = (vec![], None, vec![]);
    let addr = |v: Option<String>| -> SocketAddrV4 {
        v.and_then(|v| v.parse().ok())
            .expect("an address such as 127.0.0.1:6667")
    };
    while let Some(a) = args.next() {
        match a.as_str() {
            "--relay" => relay = args.next().expect("--relay"),
            "--code" => {
                code = link_core::code::parse_code(&args.next().unwrap_or_default())
                    .expect("a game code")
            }
            "--password" => password = args.next(),
            "--listen" => listen.push(addr(args.next())),
            "--list-port" => list_port = Some(addr(args.next())),
            "--answer-to" => answer_to.push(addr(args.next())),
            _ => panic!("unknown argument {a}"),
        }
    }
    let lobby = Lobby::new(&relay).expect("the relay address");
    let game = match lobby.game(&code).await {
        Ok(g) => g,
        Err(e) => {
            return say(&Event::Error {
                code: e.code,
                message: e.message,
            })
        }
    };
    println!("{}", serde_json::json!({ "event": "game", "game": game }));
    let first = match bridge::check(&lobby, &code, password.as_deref()).await {
        Ok(t) => Some(t),
        Err(e) => {
            return say(&Event::Error {
                code: e.code,
                message: e.message,
            })
        }
    };
    let mut cfg = Config::for_this_computer(lobby, &game, password, first);
    if !listen.is_empty() {
        cfg.allowed_peers = listen
            .iter()
            .map(|a| *a.ip())
            .chain([Ipv4Addr::LOCALHOST])
            .collect();
        cfg.listen = listen;
        cfg.answer_to = answer_to;
        cfg.list_port = list_port;
    }
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let run = tokio::spawn(bridge::run(cfg, tx));
    while let Some(e) = rx.recv().await {
        say(&e);
    }
    if let Ok(Err(e)) = run.await {
        say(&Event::Error {
            code: e.code,
            message: e.message,
        });
    }
}
