//! CM01/02.app Link, the Windows app (desktop/README.md). The join and the game's LAN side are link-core's; this file
//! is the window around them:
//!
//! - The invite link (`cm0102link://join/<code>`) opens the app, or goes to the open app (one copy at a time).
//! - `open_code`: the game, from a link or a pasted code (`find_game` only shows it, while a game runs). `join`: the game password check and the start of the bridge.
//!   `stop`: the end of it. Each bridge event goes to the window as the event `link`.
//! - `check_update` and `install_update`: the signed updates on GitHub Releases (only when the build has the update
//!   key's public half, desktop/README.md, "Releases").

use link_core::bridge::{self, Config, Event};
use link_core::lobby::{Game, Lobby, LobbyError};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_updater::UpdaterExt;

#[derive(Default)]
struct Link {
    lobby: Mutex<Option<Lobby>>,
    game: Mutex<Option<Game>>,
    bridge: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// The link that opened the app, until the window asks for it.
    opened_with: Mutex<Option<String>>,
}

type Answer<T> = Result<T, LobbyError>;

fn relay() -> String {
    // A test build may use a local relay (tests/online/link_e2e.mjs uses link-cli instead).
    std::env::var("CM0102_LINK_RELAY").unwrap_or_else(|_| link_core::DEFAULT_RELAY.to_string())
}

fn stop_bridge(link: &Link) {
    if let Some(h) = link.bridge.lock().unwrap().take() {
        h.abort();
    }
}

async fn look_up(input: &str) -> Answer<(Lobby, Game)> {
    let code = link_core::code::parse_code(input)
        .ok_or_else(|| LobbyError::new("bad_code", "not a game code"))?;
    let lobby = Lobby::new(&relay())?;
    let game = lobby.game(&code).await?;
    Ok((lobby, game))
}

/// The game of a link, to show it beside the game being played (review C149). Changes nothing.
#[tauri::command]
async fn find_game(input: String) -> Answer<Game> {
    Ok(look_up(&input).await?.1)
}

/// The game of a link or a pasted code, as the one to join. A running game goes on until `join` or `stop`.
#[tauri::command]
async fn open_code(input: String, link: State<'_, Link>) -> Answer<Game> {
    let (lobby, game) = look_up(&input).await?;
    *link.lobby.lock().unwrap() = Some(lobby);
    *link.game.lock().unwrap() = Some(game.clone());
    Ok(game)
}

/// Checks the game password with the lobby, then waits for the friend's game.
#[tauri::command]
async fn join(password: Option<String>, app: AppHandle, link: State<'_, Link>) -> Answer<()> {
    let lobby = link
        .lobby
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| LobbyError::new("bad_code", "no game"))?;
    let game = link
        .game
        .lock()
        .unwrap()
        .clone()
        .ok_or_else(|| LobbyError::new("bad_code", "no game"))?;
    let password = password.filter(|p| !p.is_empty());
    let first = bridge::check(&lobby, &game.code, password.as_deref()).await?;
    stop_bridge(&link);
    let cfg = Config::for_this_computer(lobby, &game, password, Some(first));
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<Event>();
    let to_window = app.clone();
    let h = tauri::async_runtime::spawn(async move {
        let pass_on = tauri::async_runtime::spawn(async move {
            while let Some(e) = rx.recv().await {
                let _ = to_window.emit("link", e);
            }
        });
        if let Err(e) = bridge::run(cfg, tx).await {
            let _ = app.emit(
                "link",
                Event::Error {
                    code: e.code,
                    message: e.message,
                },
            );
        }
        let _ = pass_on.await;
    });
    *link.bridge.lock().unwrap() = Some(h);
    Ok(())
}

#[tauri::command]
fn stop(link: State<'_, Link>) {
    stop_bridge(&link);
}

/// The link that opened the app, once.
#[tauri::command]
fn opened_with(link: State<'_, Link>) -> Option<String> {
    link.opened_with.lock().unwrap().take()
}

#[tauri::command]
fn version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

fn has_update_key(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|u| u.get("pubkey"))
        .and_then(|k| k.as_str())
        .is_some_and(|k| !k.trim().is_empty())
}

/// The newer version on GitHub Releases, or None (none, no update key in this build, or no network).
#[tauri::command]
async fn check_update(app: AppHandle) -> Option<String> {
    if !has_update_key(&app) {
        return None;
    }
    let update = app.updater().ok()?.check().await.ok()??;
    Some(update.version)
}

/// Downloads the update, checks its signature, installs it and starts the new version.
#[tauri::command]
async fn install_update(app: AppHandle, link: State<'_, Link>) -> Answer<()> {
    let fail = |e: tauri_plugin_updater::Error| LobbyError::new("update_failed", e.to_string());
    let update = app.updater().map_err(fail)?.check().await.map_err(fail)?;
    let Some(update) = update else { return Ok(()) };
    stop_bridge(&link);
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(fail)?;
    app.restart();
}

/// Opens one of our pages in the friend's browser.
#[tauri::command]
fn open_page(url: String, app: AppHandle) {
    use tauri_plugin_opener::OpenerExt;
    let ours = [
        "https://cm0102.app/",
        "https://github.com/mikepenzin/cm0102-web/releases",
    ];
    if ours.iter().any(|p| url.starts_with(p)) {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

pub fn run() {
    tauri::Builder::default()
        // First, so that a second start (a link clicked while the app is open) goes to this copy and ends.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            show(app)
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Link::default())
        .setup(|app| {
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                *app.state::<Link>().opened_with.lock().unwrap() =
                    urls.first().map(|u| u.to_string());
            }
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                if let Some(u) = event.urls().first() {
                    let _ = handle.emit("link-url", u.to_string());
                    show(&handle);
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            find_game,
            open_code,
            join,
            stop,
            opened_with,
            version,
            check_update,
            install_update,
            open_page
        ])
        .run(tauri::generate_context!())
        .expect("CM01/02.app Link could not start");
}
