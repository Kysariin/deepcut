#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{ErrorKind, Read, Write},
    net::TcpListener,
    path::PathBuf,
    sync::LazyLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

// settings live in %APPDATA%\com.kysariin.deepcut\config.json
#[derive(Serialize, Deserialize, Default)]
struct Config {
    #[serde(default)]
    lastfm_key: String,
}

fn err<E: std::fmt::Display>(e: E) -> String {
    e.to_string()
}

fn config_file(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("config.json")
}

fn load_config(app: &AppHandle) -> Config {
    fs::read_to_string(config_file(app))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn store_config(app: &AppHandle, c: &Config) -> Result<(), String> {
    let p = config_file(app);
    if let Some(d) = p.parent() {
        fs::create_dir_all(d).map_err(err)?;
    }
    fs::write(p, serde_json::to_string_pretty(c).map_err(err)?).map_err(err)
}

// a last.fm key built into the exe (set DEEPCUT_LASTFM_KEY when building),
// used unless one was saved in settings
const BUILT_IN_KEY: Option<&str> = option_env!("DEEPCUT_LASTFM_KEY");

fn lastfm_key(app: &AppHandle) -> String {
    let saved = load_config(app).lastfm_key.trim().to_string();
    if !saved.is_empty() {
        return saved;
    }
    BUILT_IN_KEY.unwrap_or("").trim().to_string()
}

#[derive(Serialize)]
struct Status {
    has_key: bool,
}

#[tauri::command]
fn status(app: AppHandle) -> Status {
    Status { has_key: !lastfm_key(&app).is_empty() }
}

#[tauri::command]
fn set_key(app: AppHandle, key: String) -> Result<Status, String> {
    let key = key.trim().to_string();
    if !key.is_empty() && (key.len() != 32 || !key.chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("that doesn't look like a last.fm api key (32 hex characters)".into());
    }
    let mut c = load_config(&app);
    c.lastfm_key = key;
    store_config(&app, &c)?;
    Ok(status(app))
}

// one client for the whole run so connections get reused
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) deepcut/0.1")
        .build()
        .expect("http client")
});

const HOSTS: [&str; 7] = ["ws.audioscrobbler.com", "api.deezer.com", "open.spotify.com", "lrclib.net", "api.reccobeats.com", "api.lyrics.ovh", "music.apple.com"];

/// GET a url on one of the few hosts deepcut talks to. last.fm calls get the
/// api key added here, so it never lives in the page.
#[tauri::command]
async fn http_get(app: AppHandle, url: String) -> Result<String, String> {
    let mut u = reqwest::Url::parse(&url).map_err(err)?;
    let host = u.host_str().unwrap_or("").to_string();
    if u.scheme() != "https" || !HOSTS.contains(&host.as_str()) {
        return Err(format!("not allowed: {host}"));
    }
    if host == "ws.audioscrobbler.com" {
        let key = lastfm_key(&app);
        if key.is_empty() {
            return Err("no last.fm api key yet".into());
        }
        u.query_pairs_mut().append_pair("api_key", key.trim()).append_pair("format", "json");
    }
    let res = CLIENT.get(u).send().await.map_err(err)?;
    let code = res.status();
    let body = res.text().await.map_err(err)?;
    if !code.is_success() {
        return Err(format!("{host} said {code}"));
    }
    Ok(body)
}

/// spotify login: open the login page in the browser and wait for spotify to
/// send it back to 127.0.0.1:8793/callback. returns the callback's query string
#[tauri::command]
async fn spotify_login(app: AppHandle, url: String) -> Result<String, String> {
    if !url.starts_with("https://accounts.spotify.com/authorize?") {
        return Err("not a spotify login link".into());
    }
    let listener = TcpListener::bind("127.0.0.1:8793").map_err(|e| format!("couldn't listen for the login: {e}"))?;
    listener.set_nonblocking(true).map_err(err)?;
    app.opener().open_url(&url, None::<&str>).map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || wait_for_callback(listener)).await.map_err(err)?
}

fn wait_for_callback(listener: TcpListener) -> Result<String, String> {
    let until = Instant::now() + Duration::from_secs(300);
    loop {
        match listener.accept() {
            Ok((mut s, _)) => {
                let _ = s.set_nonblocking(false);
                let _ = s.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buf = [0u8; 8192];
                let n = s.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("");
                if let Some(q) = path.strip_prefix("/callback?") {
                    let body = "<!doctype html><meta charset=utf-8><title>deepcut</title><body style=\"background:#100f16;color:#c9c6d6;font:16px sans-serif;padding:40px\">Logged in. You can close this tab and go back to deepcut.";
                    let _ = write!(s, "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body);
                    return Ok(q.to_string());
                }
                let _ = s.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                if Instant::now() > until {
                    return Err("Spotify login timed out.".into());
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            Err(e) => return Err(err(e)),
        }
    }
}

#[tauri::command]
fn open_external(app: AppHandle, url: String) -> Result<(), String> {
    let t = url.trim();
    if !t.to_ascii_lowercase().starts_with("https://") {
        return Err("only https links open".into());
    }
    app.opener().open_url(t, None::<&str>).map_err(err)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![status, set_key, http_get, spotify_login, open_external])
        .run(tauri::generate_context!())
        .expect("error while running deepcut");
}
