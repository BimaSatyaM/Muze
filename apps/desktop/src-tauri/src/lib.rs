use std::collections::HashMap;
use std::fs;
#[cfg(not(mobile))]
use std::io::{Read, Write};
use std::net::TcpListener as StdTcpListener;
use std::path::PathBuf;
#[cfg(not(mobile))]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(not(mobile))]
use std::sync::Condvar;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, Path, Query, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
#[cfg(not(mobile))]
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
#[cfg(not(mobile))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::Color;
#[cfg(not(mobile))]
use tauri::WindowEvent;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
#[cfg(not(mobile))]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tokio::sync::oneshot;

mod taskbar;
mod updater;

const HEAD_BYTES: usize = 262_144;
const STREAM_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const ADAPTIVE_STREAM_CHUNK_BYTES: u64 = 512 * 1024;
const STREAM_TTL: Duration = Duration::from_secs(10 * 60);
const STREAM_CACHE_MAX: usize = 50;
const HEAD_CACHE_MAX: usize = 12;
// Bypass WebView2 DXVA/D3D11 hardware video decode so 360x360 MP4 streams cannot hang Intel WDDM drivers
#[cfg(not(mobile))]
const WEBVIEW_BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,D3D11VideoDecoder --disable-accelerated-video-decode --disable-accelerated-video-encode --autoplay-policy=no-user-gesture-required";
#[cfg(not(mobile))]
const DISCORD_CLIENT_ID: &str = "1580609963846410381";
#[cfg(not(mobile))]
const DISCORD_MUZE_LOGO_URL: &str =
    "https://cdn.discordapp.com/app-icons/1580609963846410381/19ba50be18c88e73173a686ca5d41762.png?size=256";

#[cfg(not(mobile))]
struct AppLifecycleState {
    quitting: AtomicBool,
}

#[derive(Clone)]
struct StreamEntry {
    url: String,
    mime_type: String,
    itag: Option<u32>,
    bitrate: Option<u64>,
    audio_only: bool,
    expires_at: Instant,
}

#[derive(Clone)]
struct HeadChunk {
    bytes: Bytes,
    total_length: u64,
    mime_type: String,
    itag: Option<u32>,
    bitrate: Option<u64>,
    audio_only: bool,
    expires_at: Instant,
}

struct GatewayState {
    proxy_client: reqwest::Client,
    stream_client: reqwest::Client,
    streams: Mutex<Vec<(String, StreamEntry)>>,
    heads: Mutex<Vec<(String, HeadChunk)>>,
    pending: Mutex<HashMap<String, oneshot::Sender<Result<StreamEntry, String>>>>,
    next_req_id: AtomicU64,
    app_handle: Mutex<Option<AppHandle>>,
    data_dir: Mutex<Option<PathBuf>>,
    ytm_cookie: Mutex<Option<String>>,
    #[cfg(not(mobile))]
    ytm_watcher_active: AtomicBool,
    discord: Arc<DiscordPresenceQueue>,
    updater: updater::UpdaterState,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
#[allow(dead_code)]
struct DiscordPresencePayload {
    active: bool,
    #[serde(default)]
    paused: bool,
    title: Option<String>,
    artist: Option<String>,
    album: Option<String>,
    thumbnail_url: Option<String>,
    source_id: Option<String>,
    position_sec: Option<u64>,
    duration_sec: Option<u64>,
    start_timestamp: Option<u64>,
    end_timestamp: Option<u64>,
}

#[cfg(mobile)]
struct DiscordPresenceQueue;

#[cfg(mobile)]
impl DiscordPresenceQueue {
    fn new() -> Arc<Self> {
        Arc::new(Self)
    }

    fn update(&self, _payload: DiscordPresencePayload) {}
}

#[cfg(not(mobile))]
struct DiscordPresenceQueue {
    inner: Mutex<(u64, Option<DiscordPresencePayload>)>,
    cvar: Condvar,
}

#[cfg(not(mobile))]
impl DiscordPresenceQueue {
    fn new() -> Arc<Self> {
        let queue = Arc::new(Self {
            inner: Mutex::new((0, None)),
            cvar: Condvar::new(),
        });
        spawn_discord_worker(queue.clone());
        queue
    }

    fn update(&self, payload: DiscordPresencePayload) {
        let mut guard = self.inner.lock().unwrap();
        if guard.1.as_ref() == Some(&payload) {
            return;
        }
        guard.0 = guard.0.wrapping_add(1);
        guard.1 = Some(payload);
        self.cvar.notify_one();
    }
}

#[cfg(not(mobile))]
fn clamp_discord_str(raw: &str, fallback: &str) -> String {
    let base = raw.trim();
    let s = if base.is_empty() { fallback } else { base };
    let count = s.chars().count();
    if count < 2 {
        format!("{s} ")
    } else if count > 120 {
        let prefix: String = s.chars().take(117).collect();
        format!("{prefix}...")
    } else {
        s.to_string()
    }
}

#[cfg(not(mobile))]
fn write_discord_frame<W: Write>(
    pipe: &mut W,
    opcode: u32,
    payload: &serde_json::Value,
) -> std::io::Result<()> {
    let body = serde_json::to_vec(payload)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    // Pack header + payload into one write so Windows message-mode pipes receive an atomic frame
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend_from_slice(&opcode.to_le_bytes());
    frame.extend_from_slice(&(body.len() as u32).to_le_bytes());
    frame.extend_from_slice(&body);
    pipe.write_all(&frame)?;
    pipe.flush()
}

#[cfg(not(mobile))]
fn read_discord_frame<R: Read>(pipe: &mut R) -> std::io::Result<(u32, Vec<u8>)> {
    let mut hdr = [0u8; 8];
    pipe.read_exact(&mut hdr)?;
    let op = u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]);
    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
    if len > 262_144 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "Discord IPC frame exceeded limit",
        ));
    }
    let mut body = vec![0u8; len];
    if len > 0 {
        pipe.read_exact(&mut body)?;
    }
    Ok((op, body))
}

#[cfg(windows)]
type DiscordPipe = fs::File;

#[cfg(windows)]
fn connect_discord_pipe() -> Option<DiscordPipe> {
    let handshake = serde_json::json!({
        "v": 1,
        "client_id": DISCORD_CLIENT_ID,
    });
    for i in 0..10 {
        let path = format!(r"\\.\pipe\discord-ipc-{i}");
        let Ok(mut pipe) = fs::OpenOptions::new().read(true).write(true).open(&path) else {
            continue;
        };
        if write_discord_frame(&mut pipe, 0, &handshake).is_err() {
            continue;
        }
        if let Ok((op, _)) = read_discord_frame(&mut pipe) {
            if op == 1 {
                return Some(pipe);
            }
        }
    }
    None
}

#[cfg(all(not(windows), not(mobile)))]
type DiscordPipe = std::os::unix::net::UnixStream;

#[cfg(all(not(windows), not(mobile)))]
fn connect_discord_pipe() -> Option<DiscordPipe> {
    let handshake = serde_json::json!({
        "v": 1,
        "client_id": DISCORD_CLIENT_ID,
    });
    let dirs = [
        std::env::var("XDG_RUNTIME_DIR").ok(),
        std::env::var("TMPDIR").ok(),
        Some("/tmp".to_string()),
    ];
    for dir in dirs.into_iter().flatten() {
        for i in 0..10 {
            let path = PathBuf::from(&dir).join(format!("discord-ipc-{i}"));
            let Ok(mut pipe) = std::os::unix::net::UnixStream::connect(&path) else {
                continue;
            };
            let _ = pipe.set_read_timeout(Some(Duration::from_secs(3)));
            let _ = pipe.set_write_timeout(Some(Duration::from_secs(3)));
            if write_discord_frame(&mut pipe, 0, &handshake).is_err() {
                continue;
            }
            if let Ok((op, _)) = read_discord_frame(&mut pipe) {
                if op == 1 {
                    return Some(pipe);
                }
            }
        }
    }
    None
}

#[cfg(not(mobile))]
fn format_discord_clock(sec: u64) -> String {
    if sec >= 3600 {
        format!("{}:{:02}:{:02}", sec / 3600, (sec % 3600) / 60, sec % 60)
    } else {
        format!("{}:{:02}", sec / 60, sec % 60)
    }
}

#[cfg(not(mobile))]
fn format_discord_artist(
    raw: &str,
    paused: bool,
    position_sec: Option<u64>,
    duration_sec: Option<u64>,
) -> String {
    let trimmed = raw.trim();
    let base = if trimmed.is_empty() { "Unknown artist" } else { trimmed };
    if !paused {
        return clamp_discord_str(base, "Unknown artist");
    }
    let suffix = match (position_sec, duration_sec.filter(|&d| d > 0)) {
        (Some(pos), Some(dur)) => format!(
            " \u{00B7} Paused ({} / {})",
            format_discord_clock(pos.min(dur)),
            format_discord_clock(dur)
        ),
        (Some(pos), None) => format!(" \u{00B7} Paused ({})", format_discord_clock(pos)),
        _ => " \u{00B7} Paused".to_string(),
    };
    let max_base = 120usize.saturating_sub(suffix.chars().count());
    if base.chars().count() > max_base {
        let prefix: String = base.chars().take(max_base.saturating_sub(3)).collect();
        format!("{prefix}...{suffix}")
    } else {
        format!("{base}{suffix}")
    }
}

#[cfg(not(mobile))]
fn build_discord_activity_cmd(payload: &DiscordPresencePayload, nonce: u64) -> serde_json::Value {
    let pid = std::process::id();
    if !payload.active {
        return serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": serde_json::Value::Null,
            },
            "nonce": format!("muze-{nonce}"),
        });
    }

    let clean_sid = payload
        .source_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 24 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));

    let has_track = payload
        .title
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
        || clean_sid.is_some();

    if !has_track {
        return serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": {
                    "name": "Muze \u{266B}",
                    "type": 2,
                    "status_display_type": 0,
                    "details": "Exploring music",
                    "state": "Idle",
                    "assets": {
                        "large_image": DISCORD_MUZE_LOGO_URL,
                        "large_text": "Muze",
                    },
                },
            },
            "nonce": format!("muze-{nonce}"),
        });
    }

    let details = clamp_discord_str(
        payload.title.as_deref().unwrap_or(""),
        "Listening on Muze",
    );
    let state = format_discord_artist(
        payload.artist.as_deref().unwrap_or(""),
        payload.paused,
        payload.position_sec,
        payload.duration_sec,
    );
    let large_text = clamp_discord_str(
        payload
            .album
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Muze"),
        "Muze",
    );

    let large_image = payload
        .thumbnail_url
        .as_deref()
        .map(str::trim)
        .filter(|u| u.starts_with("https://") && u.len() <= 256)
        .map(str::to_string)
        .or_else(|| clean_sid.map(|sid| format!("https://i.ytimg.com/vi/{sid}/hqdefault.jpg")));

    let mut activity = serde_json::Map::new();
    activity.insert("name".to_string(), serde_json::json!("Muze \u{266B}"));
    activity.insert("type".to_string(), serde_json::json!(2));
    activity.insert("status_display_type".to_string(), serde_json::json!(1));
    activity.insert("details".to_string(), serde_json::json!(details));
    activity.insert("state".to_string(), serde_json::json!(state));

    if !payload.paused {
        if let (Some(start), Some(end)) = (payload.start_timestamp, payload.end_timestamp) {
            if end > start {
                activity.insert(
                    "timestamps".to_string(),
                    serde_json::json!({ "start": start, "end": end }),
                );
            }
        }
    }

    let mut assets = serde_json::Map::new();
    assets.insert("large_text".to_string(), serde_json::json!(large_text));
    if let Some(img) = large_image {
        assets.insert("large_image".to_string(), serde_json::json!(img));
        assets.insert(
            "small_image".to_string(),
            serde_json::json!(DISCORD_MUZE_LOGO_URL),
        );
        assets.insert(
            "small_text".to_string(),
            serde_json::json!(if payload.paused { "Paused" } else { "Muze" }),
        );
    } else {
        assets.insert(
            "large_image".to_string(),
            serde_json::json!(DISCORD_MUZE_LOGO_URL),
        );
    }
    activity.insert("assets".to_string(), serde_json::Value::Object(assets));

    if let Some(sid) = clean_sid {
        activity.insert(
            "buttons".to_string(),
            serde_json::json!([
                {
                    "label": "Listen on YouTube Music",
                    "url": format!("https://music.youtube.com/watch?v={sid}"),
                }
            ]),
        );
    }

    serde_json::json!({
        "cmd": "SET_ACTIVITY",
        "args": {
            "pid": pid,
            "activity": serde_json::Value::Object(activity),
        },
        "nonce": format!("muze-{nonce}"),
    })
}

#[cfg(not(mobile))]
fn send_discord_cmd(pipe: &mut DiscordPipe, cmd: &serde_json::Value) -> bool {
    if write_discord_frame(pipe, 1, cmd).is_err() {
        return false;
    }
    matches!(read_discord_frame(pipe), Ok((1, _)))
}

#[cfg(not(mobile))]
fn spawn_discord_worker(queue: Arc<DiscordPresenceQueue>) {
    let _ = std::thread::Builder::new()
        .name("muze-discord-ipc".to_string())
        .spawn(move || {
            let mut pipe: Option<DiscordPipe> = None;
            let mut seen_seq: u64 = 0;
            let mut nonce: u64 = 0;
            let mut last_send = Instant::now()
                .checked_sub(Duration::from_secs(5))
                .unwrap_or_else(Instant::now);

            loop {
                let current_payload = {
                    let mut guard = queue.inner.lock().unwrap();
                    while guard.0 == seen_seq {
                        let wants_reconnect =
                            pipe.is_none() && guard.1.as_ref().is_some_and(|p| p.active);
                        if wants_reconnect {
                            let (next_guard, timeout) = queue
                                .cvar
                                .wait_timeout(guard, Duration::from_secs(15))
                                .unwrap();
                            guard = next_guard;
                            if timeout.timed_out() {
                                break;
                            }
                        } else {
                            guard = queue.cvar.wait(guard).unwrap();
                        }
                    }
                    seen_seq = guard.0;
                    guard.1.clone()
                };

                let Some(mut payload) = current_payload else {
                    continue;
                };

                if !payload.active && pipe.is_none() {
                    continue;
                }

                let elapsed = last_send.elapsed();
                if elapsed < Duration::from_millis(850) {
                    std::thread::sleep(Duration::from_millis(850) - elapsed);
                    let guard = queue.inner.lock().unwrap();
                    if guard.0 != seen_seq {
                        seen_seq = guard.0;
                        if let Some(latest) = guard.1.clone() {
                            payload = latest;
                        }
                    }
                }

                nonce = nonce.wrapping_add(1);
                let cmd = build_discord_activity_cmd(&payload, nonce);

                let mut sent = false;
                if let Some(ref mut active_pipe) = pipe {
                    if send_discord_cmd(active_pipe, &cmd) {
                        sent = true;
                    } else {
                        pipe = None;
                    }
                }

                if !sent && payload.active {
                    if let Some(mut fresh_pipe) = connect_discord_pipe() {
                        if send_discord_cmd(&mut fresh_pipe, &cmd) {
                            pipe = Some(fresh_pipe);
                        }
                    }
                }

                last_send = Instant::now();
            }
        });
}

#[derive(Serialize, Deserialize)]
struct StoredYtmAuth {
    cookie: String,
}

fn ytm_auth_file_path(data_dir: Option<&PathBuf>) -> Option<PathBuf> {
    #[cfg(mobile)]
    {
        if let Some(dir) = data_dir {
            return Some(dir.join("ytm-auth.json"));
        }
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        if !local_app_data.trim().is_empty() {
            return Some(PathBuf::from(local_app_data).join("Muze").join("ytm-auth.json"));
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        if !home.trim().is_empty() {
            return Some(PathBuf::from(home).join(".config").join("muze").join("ytm-auth.json"));
        }
    }
    data_dir.map(|dir| dir.join("ytm-auth.json"))
}

fn normalize_ytm_cookie_str(raw: &str) -> Option<String> {
    let stripped = raw.trim();
    let stripped = stripped
        .strip_prefix("Cookie:")
        .or_else(|| stripped.strip_prefix("cookie:"))
        .unwrap_or(stripped)
        .trim();
    if stripped.is_empty() {
        return None;
    }

    let mut pairs: Vec<(String, String)> = Vec::new();
    for part in stripped.split([';', '\r', '\n']) {
        let trimmed = part.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((name, val)) = trimmed.split_once('=') else {
            continue;
        };
        let n = name.trim();
        let v = val.trim();
        if n.is_empty() || v.is_empty() {
            continue;
        }
        if let Some(existing) = pairs.iter_mut().find(|(k, _)| k == n) {
            existing.1 = v.to_string();
        } else {
            pairs.push((n.to_string(), v.to_string()));
        }
    }

    let find_val = |target: &str, items: &[(String, String)]| -> Option<String> {
        items.iter().find(|(k, _)| k == target).map(|(_, v)| v.clone())
    };

    let sapisid = find_val("SAPISID", &pairs)
        .or_else(|| find_val("__Secure-3PAPISID", &pairs))
        .or_else(|| find_val("__Secure-1PAPISID", &pairs))?;
    let _sid = find_val("SID", &pairs)
        .or_else(|| find_val("__Secure-3PSID", &pairs))
        .or_else(|| find_val("__Secure-1PSID", &pairs))?;

    if find_val("SAPISID", &pairs).is_none() {
        pairs.push(("SAPISID".to_string(), sapisid));
    }

    Some(
        pairs
            .into_iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; "),
    )
}

fn load_saved_ytm_cookie(data_dir: Option<&PathBuf>) -> Option<String> {
    let path = ytm_auth_file_path(data_dir)?;
    let content = fs::read_to_string(path).ok()?;
    let parsed = serde_json::from_str::<StoredYtmAuth>(&content).ok()?;
    normalize_ytm_cookie_str(&parsed.cookie)
}

fn persist_ytm_cookie(data_dir: Option<&PathBuf>, cookie: Option<&str>) {
    let Some(path) = ytm_auth_file_path(data_dir) else {
        return;
    };
    match cookie {
        Some(c) if !c.is_empty() => {
            if let Some(parent) = path.parent() {
                let _ = fs::create_dir_all(parent);
            }
            if let Ok(json) = serde_json::to_string(&StoredYtmAuth {
                cookie: c.to_string(),
            }) {
                let _ = fs::write(path, json);
            }
        }
        _ => {
            let _ = fs::remove_file(path);
        }
    }
}

impl GatewayState {
    fn new() -> Self {
        let proxy_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::limited(5))
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(30))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("build proxy client");

        let stream_client = reqwest::Client::builder()
            .no_gzip()
            .redirect(reqwest::redirect::Policy::limited(5))
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .expect("build stream client");

        Self {
            proxy_client,
            stream_client,
            streams: Mutex::new(Vec::with_capacity(STREAM_CACHE_MAX)),
            heads: Mutex::new(Vec::with_capacity(HEAD_CACHE_MAX)),
            pending: Mutex::new(HashMap::new()),
            next_req_id: AtomicU64::new(1),
            app_handle: Mutex::new(None),
            data_dir: Mutex::new(None),
            ytm_cookie: Mutex::new(load_saved_ytm_cookie(None)),
            #[cfg(not(mobile))]
            ytm_watcher_active: AtomicBool::new(false),
            discord: DiscordPresenceQueue::new(),
            updater: updater::UpdaterState::new(),
        }
    }
}

fn insert_bounded<V>(entries: &mut Vec<(String, V)>, key: String, value: V, max_size: usize) {
    entries.retain(|(k, _)| k != &key);
    while entries.len() >= max_size {
        entries.remove(0);
    }
    entries.push((key, value));
}

fn remove_entry<V>(entries: &mut Vec<(String, V)>, key: &str) {
    entries.retain(|(k, _)| k != key);
}

async fn cors_middleware(req: Request<Body>, next: Next) -> Response {
    if req.method() == Method::OPTIONS {
        let mut resp = StatusCode::NO_CONTENT.into_response();
        attach_cors_headers(resp.headers_mut());
        return resp;
    }
    let mut resp = next.run(req).await;
    attach_cors_headers(resp.headers_mut());
    resp
}

fn attach_cors_headers(headers: &mut HeaderMap) {
    headers.insert(
        HeaderName::from_static("access-control-allow-origin"),
        HeaderValue::from_static("*"),
    );
    headers.insert(
        HeaderName::from_static("access-control-allow-methods"),
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    headers.insert(
        HeaderName::from_static("access-control-allow-headers"),
        HeaderValue::from_static("*"),
    );
    headers.insert(
        HeaderName::from_static("access-control-allow-private-network"),
        HeaderValue::from_static("true"),
    );
    headers.insert(
        HeaderName::from_static("access-control-expose-headers"),
        HeaderValue::from_static(
            "X-Muze-Upstream-Status, X-Muze-Content-Type, X-Muze-Stream-Mode, X-Muze-Stream-Bitrate, X-Muze-Stream-Itag, Content-Range, Content-Length, Accept-Ranges",
        ),
    );
}

async fn options_ok() -> StatusCode {
    StatusCode::NO_CONTENT
}

async fn health_handler() -> Json<serde_json::Value> {
    Json(serde_json::json!({ "ok": true }))
}

fn json_error(status: StatusCode, msg: &str) -> Response {
    (status, Json(serde_json::json!({ "error": msg }))).into_response()
}

fn is_forbidden_proxy_target(url: &reqwest::Url) -> bool {
    let scheme = url.scheme();
    if scheme != "https" && scheme != "http" {
        return true;
    }
    let Some(host) = url.host_str() else {
        return true;
    };
    let lower = host.to_ascii_lowercase();
    lower == "localhost"
        || lower == "127.0.0.1"
        || lower == "0.0.0.0"
        || lower == "::1"
        || lower == "[::1]"
}

async fn proxy_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(raw_url) = headers
        .get("x-muze-target-url")
        .and_then(|v| v.to_str().ok())
    else {
        return json_error(StatusCode::BAD_REQUEST, "Missing X-Muze-Target-Url");
    };

    let Ok(parsed_url) = reqwest::Url::parse(raw_url) else {
        return json_error(StatusCode::BAD_REQUEST, "Invalid target URL");
    };

    if is_forbidden_proxy_target(&parsed_url) {
        return json_error(StatusCode::FORBIDDEN, "Target host not allowed");
    }

    let method_str = headers
        .get("x-muze-target-method")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("GET");
    let method = reqwest::Method::from_bytes(method_str.as_bytes()).unwrap_or(reqwest::Method::GET);

    let mut req_builder = state.proxy_client.request(method.clone(), parsed_url);

    if let Some(raw_headers) = headers.get("x-muze-headers").and_then(|v| v.to_str().ok()) {
        if let Ok(map) = serde_json::from_str::<HashMap<String, String>>(raw_headers) {
            for (k, v) in map {
                let lower = k.to_ascii_lowercase();
                if lower == "host" || lower == "content-length" || lower == "accept-encoding" {
                    continue;
                }
                if let (Ok(name), Ok(val)) = (
                    reqwest::header::HeaderName::from_bytes(k.as_bytes()),
                    reqwest::header::HeaderValue::from_str(&v),
                ) {
                    req_builder = req_builder.header(name, val);
                }
            }
        }
    }

    if !body.is_empty() && method != reqwest::Method::GET && method != reqwest::Method::HEAD {
        req_builder = req_builder.body(body);
    }

    let upstream = match req_builder.send().await {
        Ok(resp) => resp,
        Err(err) => {
            return json_error(StatusCode::BAD_GATEWAY, &format!("Proxy error: {err}"));
        }
    };

    let upstream_status = upstream.status().as_u16();
    let upstream_ct = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let mut builder = Response::builder().status(StatusCode::OK);
    if let Ok(ct_val) = HeaderValue::from_str(&upstream_ct) {
        builder = builder
            .header(axum::http::header::CONTENT_TYPE, ct_val.clone())
            .header("X-Muze-Content-Type", ct_val);
    }
    if let Ok(status_val) = HeaderValue::from_str(&upstream_status.to_string()) {
        builder = builder.header("X-Muze-Upstream-Status", status_val);
    }

    builder
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap_or_else(|_| json_error(StatusCode::INTERNAL_SERVER_ERROR, "Response build error"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RegisterStreamPayload {
    request_id: Option<String>,
    key: String,
    url: Option<String>,
    mime_type: Option<String>,
    itag: Option<u32>,
    bitrate: Option<u64>,
    audio_only: Option<bool>,
    warm: Option<bool>,
    error: Option<String>,
}

async fn warm_head_chunk(state: Arc<GatewayState>, key: String, entry: StreamEntry) {
    {
        let guard = state.heads.lock().unwrap();
        if guard
            .iter()
            .any(|(k, v)| k == &key && v.expires_at > Instant::now())
        {
            return;
        }
    }

    let range_val = format!("bytes=0-{}", HEAD_BYTES - 1);
    let Ok(resp) = state
        .stream_client
        .get(&entry.url)
        .header(reqwest::header::RANGE, range_val)
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .header(reqwest::header::ORIGIN, "https://music.youtube.com")
        .header(reqwest::header::REFERER, "https://music.youtube.com/")
        .send()
        .await
    else {
        return;
    };

    if !resp.status().is_success() && resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        return;
    }

    let mime_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or(&entry.mime_type)
        .to_string();

    let total_from_range = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|cr| cr.rsplit('/').next())
        .and_then(|tot| tot.parse::<u64>().ok());

    let content_len = resp
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|cl| cl.parse::<u64>().ok());

    let Ok(bytes) = resp.bytes().await else {
        return;
    };
    if bytes.is_empty() {
        return;
    }

    let total_length = total_from_range
        .or(content_len)
        .unwrap_or(bytes.len() as u64);

    let chunk = HeadChunk {
        bytes,
        total_length,
        mime_type,
        itag: entry.itag,
        bitrate: entry.bitrate,
        audio_only: entry.audio_only,
        expires_at: Instant::now() + STREAM_TTL,
    };

    let mut guard = state.heads.lock().unwrap();
    insert_bounded(&mut guard, key, chunk, HEAD_CACHE_MAX);
}

async fn register_stream_handler(
    State(state): State<Arc<GatewayState>>,
    Json(payload): Json<RegisterStreamPayload>,
) -> Response {
    if let Some(url) = payload.url.filter(|u| !u.is_empty()) {
        let entry = StreamEntry {
            url,
            mime_type: payload
                .mime_type
                .unwrap_or_else(|| "audio/mp4".to_string()),
            itag: payload.itag,
            bitrate: payload.bitrate,
            audio_only: payload.audio_only.unwrap_or(false),
            expires_at: Instant::now() + STREAM_TTL,
        };

        {
            let mut guard = state.streams.lock().unwrap();
            insert_bounded(&mut guard, payload.key.clone(), entry.clone(), STREAM_CACHE_MAX);
        }

        if let Some(req_id) = payload.request_id {
            if let Some(tx) = state.pending.lock().unwrap().remove(&req_id) {
                let _ = tx.send(Ok(entry.clone()));
            }
        }

        if payload.warm.unwrap_or(false) {
            let state_clone = state.clone();
            let key_clone = payload.key;
            tokio::spawn(async move {
                warm_head_chunk(state_clone, key_clone, entry).await;
            });
        }
    } else {
        {
            let mut guard = state.streams.lock().unwrap();
            remove_entry(&mut guard, &payload.key);
        }
        let err_msg = payload
            .error
            .unwrap_or_else(|| "Stream resolution failed".to_string());
        if let Some(req_id) = payload.request_id {
            if let Some(tx) = state.pending.lock().unwrap().remove(&req_id) {
                let _ = tx.send(Err(err_msg));
            }
        }
    }

    Json(serde_json::json!({ "ok": true })).into_response()
}

#[derive(Deserialize)]
struct StreamQuery {
    video: Option<String>,
    quality: Option<String>,
    refresh: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JsResolvePayload<'a> {
    request_id: &'a str,
    video_id: &'a str,
    kind: &'a str,
    quality: &'a str,
    force_refresh: bool,
    reset_session: bool,
}

fn is_valid_track_id(id: &str) -> bool {
    let len = id.len();
    (6..=20).contains(&len)
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn normalize_quality(raw: Option<&str>) -> &'static str {
    match raw {
        Some("low") => "low",
        Some("high") => "high",
        Some("hifi") => "hifi",
        _ => "normal",
    }
}

fn parse_byte_range(raw: &str) -> Option<(u64, Option<u64>)> {
    let rest = raw.strip_prefix("bytes=")?;
    let (start_str, end_str) = rest.split_once('-')?;
    if start_str.is_empty() {
        return None;
    }
    let start = start_str.parse::<u64>().ok()?;
    let end = if end_str.is_empty() {
        None
    } else {
        Some(end_str.parse::<u64>().ok()?)
    };
    Some((start, end))
}

fn attach_stream_meta_headers(
    headers: &mut HeaderMap,
    itag: Option<u32>,
    bitrate: Option<u64>,
    audio_only: bool,
) {
    headers.insert(
        HeaderName::from_static("x-muze-stream-mode"),
        HeaderValue::from_static(if audio_only { "audio-only" } else { "progressive" }),
    );
    if let Some(br) = bitrate.filter(|&b| b > 0) {
        if let Ok(val) = HeaderValue::from_str(&br.to_string()) {
            headers.insert(HeaderName::from_static("x-muze-stream-bitrate"), val);
        }
    }
    if let Some(tag) = itag.filter(|&t| t > 0) {
        if let Ok(val) = HeaderValue::from_str(&tag.to_string()) {
            headers.insert(HeaderName::from_static("x-muze-stream-itag"), val);
        }
    }
}

async fn resolve_stream_entry(
    state: &Arc<GatewayState>,
    video_id: &str,
    kind: &str,
    quality: &str,
    cache_key: &str,
    force_refresh: bool,
    reset_session: bool,
) -> Result<StreamEntry, String> {
    if !force_refresh {
        let guard = state.streams.lock().unwrap();
        if let Some((_, entry)) = guard
            .iter()
            .find(|(k, v)| k == cache_key && v.expires_at > Instant::now())
        {
            return Ok(entry.clone());
        }
    }

    let req_id = format!("r{}", state.next_req_id.fetch_add(1, Ordering::Relaxed));
    let (tx, rx) = oneshot::channel();
    state.pending.lock().unwrap().insert(req_id.clone(), tx);

    let payload_json = serde_json::to_string(&JsResolvePayload {
        request_id: &req_id,
        video_id,
        kind,
        quality,
        force_refresh,
        reset_session,
    })
    .map_err(|e| e.to_string())?;

    let eval_result = {
        let handle_guard = state.app_handle.lock().unwrap();
        let Some(app) = handle_guard.as_ref() else {
            state.pending.lock().unwrap().remove(&req_id);
            return Err("App window not initialized".to_string());
        };
        let Some(win) = app.get_webview_window("main") else {
            state.pending.lock().unwrap().remove(&req_id);
            return Err("Main window unavailable".to_string());
        };
        let script = format!(
            "(function(p){{if(window.__MUZE_RESOLVE_STREAM__){{window.__MUZE_RESOLVE_STREAM__(p);}}else{{var n=0,t=setInterval(function(){{if(window.__MUZE_RESOLVE_STREAM__){{clearInterval(t);window.__MUZE_RESOLVE_STREAM__(p);}}else if(++n>100){{clearInterval(t);}}}},50);}}}})({payload_json});"
        );
        win.eval(&script)
    };

    if let Err(err) = eval_result {
        state.pending.lock().unwrap().remove(&req_id);
        return Err(format!("WebView eval failed: {err}"));
    }

    match tokio::time::timeout(Duration::from_secs(15), rx).await {
        Ok(Ok(result)) => result,
        Ok(Err(_)) => Err("Stream resolution cancelled".to_string()),
        Err(_) => {
            state.pending.lock().unwrap().remove(&req_id);
            Err("Stream resolution timed out".to_string())
        }
    }
}

async fn stream_track_handler(
    State(state): State<Arc<GatewayState>>,
    Path(video_id): Path<String>,
    Query(query): Query<StreamQuery>,
    headers: HeaderMap,
) -> Response {
    if !is_valid_track_id(&video_id) {
        return json_error(StatusCode::BAD_REQUEST, "Invalid track id");
    }

    let require_video = query.video.as_deref() == Some("1");
    let force_refresh = query.refresh.as_deref() == Some("1");
    let kind = if require_video { "video" } else { "audio" };
    let quality = if require_video {
        "hifi"
    } else {
        normalize_quality(query.quality.as_deref())
    };
    let cache_key = if require_video {
        format!("{video_id}:video")
    } else {
        format!("{video_id}:audio:{quality}")
    };

    if force_refresh {
        remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
        remove_entry(&mut state.heads.lock().unwrap(), &cache_key);
    }

    let raw_range = headers
        .get(axum::http::header::RANGE)
        .and_then(|v| v.to_str().ok());
    let parsed_range = raw_range.and_then(parse_byte_range);

    if !force_refresh {
        let fresh_head = {
            let guard = state.heads.lock().unwrap();
            guard
                .iter()
                .find(|(k, v)| k == &cache_key && v.expires_at > Instant::now())
                .map(|(_, v)| v.clone())
        };

        if let (Some(head), Some((0, end_opt))) = (fresh_head, parsed_range) {
            if !head.bytes.is_empty() {
                if require_video && !head.mime_type.starts_with("video/") {
                    return json_error(StatusCode::NOT_FOUND, "No video stream available");
                }
                let max_head_end = (head.bytes.len() as u64) - 1;
                if end_opt.is_none()
                    || end_opt.unwrap() <= max_head_end
                    || (head.bytes.len() as u64) >= head.total_length
                {
                    let slice_end = end_opt.map(|e| e.min(max_head_end)).unwrap_or(max_head_end);
                    let slice = head.bytes.slice(0..((slice_end as usize) + 1));
                    let content_range = format!("bytes 0-{slice_end}/{}", head.total_length);

                    let mut resp = Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(axum::http::header::ACCEPT_RANGES, "bytes")
                        .header(axum::http::header::CONTENT_LENGTH, slice.len().to_string())
                        .header(axum::http::header::CONTENT_RANGE, content_range)
                        .header(axum::http::header::CONTENT_TYPE, &head.mime_type)
                        .body(Body::from(slice))
                        .unwrap_or_else(|_| {
                            json_error(StatusCode::INTERNAL_SERVER_ERROR, "Head slice build error")
                        });
                    attach_stream_meta_headers(
                        resp.headers_mut(),
                        head.itag,
                        head.bitrate,
                        head.audio_only,
                    );
                    return resp;
                }
            }
        }
    }

    let build_range_header = |audio_only: bool| -> Option<String> {
        if let Some((start, end_opt)) = parsed_range {
            let chunk = if audio_only {
                ADAPTIVE_STREAM_CHUNK_BYTES
            } else {
                STREAM_CHUNK_BYTES
            };
            let bounded_end = end_opt.unwrap_or(start + chunk - 1);
            Some(format!("bytes={start}-{bounded_end}"))
        } else {
            raw_range.map(|s| s.to_string())
        }
    };

    let mut entry = match resolve_stream_entry(
        &state,
        &video_id,
        kind,
        quality,
        &cache_key,
        force_refresh,
        false,
    )
    .await
    {
        Ok(e) => e,
        Err(err) => return json_error(StatusCode::BAD_GATEWAY, &err),
    };

    let send_upstream = |url: String, range_hdr: Option<String>| {
        let client = state.stream_client.clone();
        async move {
            let mut req = client
                .get(url)
                .header(reqwest::header::ACCEPT_ENCODING, "identity")
                .header(reqwest::header::ORIGIN, "https://music.youtube.com")
                .header(reqwest::header::REFERER, "https://music.youtube.com/");
            if let Some(r) = range_hdr {
                req = req.header(reqwest::header::RANGE, r);
            }
            req.send().await
        }
    };

    let mut upstream =
        match send_upstream(entry.url.clone(), build_range_header(entry.audio_only)).await {
            Ok(resp) => resp,
            Err(err) => {
                remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
                return json_error(StatusCode::BAD_GATEWAY, &format!("Stream fetch failed: {err}"));
            }
        };

    if upstream.status() == reqwest::StatusCode::FORBIDDEN
        || upstream.status() == reqwest::StatusCode::GONE
    {
        remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
        remove_entry(&mut state.heads.lock().unwrap(), &cache_key);

        entry = match resolve_stream_entry(
            &state,
            &video_id,
            kind,
            quality,
            &cache_key,
            true,
            force_refresh,
        )
        .await
        {
            Ok(e) => e,
            Err(err) => return json_error(StatusCode::BAD_GATEWAY, &err),
        };

        upstream =
            match send_upstream(entry.url.clone(), build_range_header(entry.audio_only)).await {
                Ok(resp) => resp,
                Err(err) => {
                    remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
                    return json_error(
                        StatusCode::BAD_GATEWAY,
                        &format!("Stream retry failed: {err}"),
                    );
                }
            };
    }

    if !upstream.status().is_success() && upstream.status() != reqwest::StatusCode::PARTIAL_CONTENT
    {
        remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
        return json_error(
            StatusCode::BAD_GATEWAY,
            &format!("Upstream returned {}", upstream.status().as_u16()),
        );
    }

    let resolved_mime = upstream
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or(&entry.mime_type)
        .to_string();

    if require_video && !resolved_mime.starts_with("video/") {
        return json_error(StatusCode::NOT_FOUND, "No video stream available");
    }

    let status_code =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::PARTIAL_CONTENT);
    let mut builder = Response::builder()
        .status(status_code)
        .header(axum::http::header::ACCEPT_RANGES, "bytes")
        .header(axum::http::header::CONTENT_TYPE, resolved_mime);

    if let Some(cl) = upstream
        .headers()
        .get(reqwest::header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
    {
        builder = builder.header(axum::http::header::CONTENT_LENGTH, cl);
    }
    if let Some(cr) = upstream
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
    {
        builder = builder.header(axum::http::header::CONTENT_RANGE, cr);
    }

    let mut resp = builder
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap_or_else(|_| json_error(StatusCode::INTERNAL_SERVER_ERROR, "Stream response error"));
    attach_stream_meta_headers(
        resp.headers_mut(),
        entry.itag,
        entry.bitrate,
        entry.audio_only,
    );
    resp
}

fn is_trusted_muze_origin(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(axum::http::header::ORIGIN).and_then(|v| v.to_str().ok()) else {
        return false;
    };
    matches!(
        origin,
        "http://tauri.localhost"
            | "https://tauri.localhost"
            | "tauri://localhost"
            | "http://localhost:5173"
            | "http://127.0.0.1:5173"
    )
}

fn notify_main_ytm_auth_changed(state: &GatewayState) {
    if let Some(app) = state.app_handle.lock().unwrap().as_ref() {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.eval("window.__MUZE_YTM_AUTH_CHANGED__?.();");
        }
    }
}

fn apply_new_ytm_cookie(state: &GatewayState, cookie: Option<String>) {
    *state.ytm_cookie.lock().unwrap() = cookie.clone();
    let dir = state.data_dir.lock().unwrap().clone();
    persist_ytm_cookie(dir.as_ref(), cookie.as_deref());
    state.streams.lock().unwrap().clear();
    state.heads.lock().unwrap().clear();
    notify_main_ytm_auth_changed(state);
}

async fn ytm_status_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted origin");
    }
    let cookie = state.ytm_cookie.lock().unwrap().clone();
    #[cfg(not(mobile))]
    let login_open = state
        .app_handle
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|app| app.get_webview_window("ytm-login"))
        .is_some();
    #[cfg(mobile)]
    let login_open = false;

    Json(serde_json::json!({
        "signedIn": cookie.is_some(),
        "cookie": cookie,
        "loginWindowOpen": login_open,
    }))
    .into_response()
}

#[derive(Deserialize)]
struct SetCookiePayload {
    cookie: Option<String>,
}

async fn ytm_set_cookie_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
    Json(payload): Json<SetCookiePayload>,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted origin");
    }
    let Some(raw) = payload.cookie else {
        return json_error(StatusCode::BAD_REQUEST, "Missing cookie");
    };
    let Some(normalized) = normalize_ytm_cookie_str(&raw) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "Invalid YouTube Music cookie (missing SAPISID or SID)",
        );
    };
    apply_new_ytm_cookie(&state, Some(normalized.clone()));
    Json(serde_json::json!({ "ok": true, "signedIn": true, "cookie": normalized })).into_response()
}

#[cfg(mobile)]
async fn ytm_login_handler(
    State(_state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted origin");
    }
    Json(serde_json::json!({ "ok": false, "loginWindowOpen": false })).into_response()
}

#[cfg(not(mobile))]
async fn ytm_login_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted origin");
    }

    let Some(app) = state.app_handle.lock().unwrap().clone() else {
        return json_error(StatusCode::SERVICE_UNAVAILABLE, "Desktop shell not ready");
    };

    if let Some(existing) = app.get_webview_window("ytm-login") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return Json(serde_json::json!({ "ok": true, "loginWindowOpen": true })).into_response();
    }

    let state_clone = state.clone();
    let _ = std::thread::Builder::new()
        .name("muze-ytm-login".to_string())
        .spawn(move || {
            let login_url: tauri::Url = "https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fmusic.youtube.com%2F"
                .parse()
                .expect("valid google login url");

            let builder = WebviewWindowBuilder::new(
                &app,
                "ytm-login",
                WebviewUrl::External(login_url),
            )
            .title("Sign in to YouTube Music")
            .inner_size(520.0, 700.0)
            .min_inner_size(420.0, 560.0)
            .decorations(true)
            .center()
            .focused(true)
            .additional_browser_args(WEBVIEW_BROWSER_ARGS);

            let Ok(login_win) = builder.build() else {
                return;
            };
            if let Some(icon) = app.default_window_icon().cloned() {
                let _ = login_win.set_icon(icon);
            }

            if state_clone
                .ytm_watcher_active
                .swap(true, Ordering::SeqCst)
            {
                return;
            }

            let ytm_url: tauri::Url = "https://music.youtube.com".parse().expect("ytm url");
            let yt_url: tauri::Url = "https://www.youtube.com".parse().expect("yt url");

            loop {
                std::thread::sleep(Duration::from_millis(650));

                let Some(win) = app.get_webview_window("ytm-login") else {
                    break;
                };
                let Ok(cur_url) = win.url() else {
                    break;
                };
                if cur_url.host_str() != Some("music.youtube.com") {
                    continue;
                }

                let mut raw_pairs: Vec<String> = Vec::new();
                if let Ok(cookies) = win.cookies_for_url(ytm_url.clone()) {
                    for c in cookies {
                        raw_pairs.push(format!("{}={}", c.name(), c.value()));
                    }
                }
                if let Ok(cookies) = win.cookies_for_url(yt_url.clone()) {
                    for c in cookies {
                        raw_pairs.push(format!("{}={}", c.name(), c.value()));
                    }
                }

                if let Some(normalized) = normalize_ytm_cookie_str(&raw_pairs.join("; ")) {
                    apply_new_ytm_cookie(&state_clone, Some(normalized));
                    let _ = login_win.close();
                    show_main_window(&app);
                    break;
                }
            }

            state_clone
                .ytm_watcher_active
                .store(false, Ordering::SeqCst);
            notify_main_ytm_auth_changed(&state_clone);
        });

    Json(serde_json::json!({ "ok": true, "loginWindowOpen": true })).into_response()
}

async fn ytm_logout_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted origin");
    }

    apply_new_ytm_cookie(&state, None);

    #[cfg(not(mobile))]
    if let Some(app) = state.app_handle.lock().unwrap().clone() {
        if let Some(login_win) = app.get_webview_window("ytm-login") {
            let _ = login_win.close();
        }
        let _ = std::thread::Builder::new()
            .name("muze-ytm-cookie-clear".to_string())
            .spawn(move || {
                let Some(main_win) = app.get_webview_window("main") else {
                    return;
                };
                let targets = [
                    "https://music.youtube.com",
                    "https://www.youtube.com",
                    "https://youtube.com",
                    "https://accounts.google.com",
                ];
                for raw in targets {
                    if let Ok(url) = raw.parse::<tauri::Url>() {
                        if let Ok(cookies) = main_win.cookies_for_url(url) {
                            for cookie in cookies {
                                let _ = main_win.delete_cookie(cookie);
                            }
                        }
                    }
                }
            });
    }

    Json(serde_json::json!({ "ok": true, "signedIn": false })).into_response()
}

#[derive(Deserialize)]
struct TaskbarStatePayload {
    playing: bool,
}

async fn discord_presence_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
    Json(payload): Json<DiscordPresencePayload>,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted request origin");
    }
    state.discord.update(payload);
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn taskbar_state_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
    Json(payload): Json<TaskbarStatePayload>,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted request origin");
    }
    let handle = state.app_handle.lock().unwrap().clone();
    if let Some(app) = handle {
        taskbar::update_playing_state(&app, payload.playing);
    }
    Json(serde_json::json!({ "ok": true })).into_response()
}

async fn updater_check_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted request origin");
    }
    match updater::check_latest_release(&state.proxy_client).await {
        Ok(result) => Json(result).into_response(),
        Err(msg) => json_error(StatusCode::BAD_GATEWAY, &msg),
    }
}

async fn updater_install_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
    Json(payload): Json<updater::InstallUpdateRequest>,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted request origin");
    }
    if state.updater.is_busy() {
        return Json(state.updater.snapshot()).into_response();
    }
    let client = state.stream_client.clone();
    let updater_state = state.updater.clone();
    let app_handle = state.app_handle.lock().unwrap().clone();
    tokio::spawn(async move {
        updater::download_and_launch_installer(client, updater_state, app_handle, payload).await;
    });
    Json(serde_json::json!({ "ok": true, "phase": "downloading" })).into_response()
}

async fn updater_status_handler(
    State(state): State<Arc<GatewayState>>,
    headers: HeaderMap,
) -> Response {
    if !is_trusted_muze_origin(&headers) {
        return json_error(StatusCode::FORBIDDEN, "Untrusted request origin");
    }
    Json(state.updater.snapshot()).into_response()
}

fn spawn_gateway_server(std_listener: StdTcpListener, state: Arc<GatewayState>) {
    std::thread::Builder::new()
        .name("muze-gateway".to_string())
        .spawn(move || {
            let rt = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .enable_all()
                .build()
                .expect("build gateway tokio runtime");

            rt.block_on(async move {
                let listener = tokio::net::TcpListener::from_std(std_listener)
                    .expect("convert std tcp listener");

                let app = Router::new()
                    .route("/api/health", get(health_handler).options(options_ok))
                    .route("/__muze_proxy", post(proxy_handler).options(options_ok))
                    .route(
                        "/__muze_stream/register",
                        post(register_stream_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_ytm/status",
                        get(ytm_status_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_ytm/login",
                        post(ytm_login_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_ytm/cookie",
                        post(ytm_set_cookie_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_ytm/logout",
                        post(ytm_logout_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_discord/presence",
                        post(discord_presence_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_taskbar/state",
                        post(taskbar_state_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_updater/check",
                        get(updater_check_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_updater/install",
                        post(updater_install_handler).options(options_ok),
                    )
                    .route(
                        "/__muze_updater/status",
                        get(updater_status_handler).options(options_ok),
                    )
                    .route(
                        "/api/tracks/{id}/stream",
                        get(stream_track_handler).options(options_ok),
                    )
                    .layer(DefaultBodyLimit::max(8 * 1024 * 1024))
                    .layer(middleware::from_fn(cors_middleware))
                    .with_state(state);

                let _ = axum::serve(listener, app).await;
            });
        })
        .expect("spawn muze-gateway thread");
}

#[cfg(not(mobile))]
fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(not(mobile))]
fn dispatch_player_action(app: &AppHandle, action: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let js = format!("window.__MUZE_DESKTOP_ACTION__?.('{action}');");
        let _ = win.eval(&js);
    }
}

#[cfg(not(mobile))]
fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let open_item = MenuItem::with_id(app, "open", "Open Muze", true, None::<&str>)?;
    let sep_a = PredefinedMenuItem::separator(app)?;
    let toggle_item = MenuItem::with_id(app, "toggle", "Play / Pause", true, None::<&str>)?;
    let next_item = MenuItem::with_id(app, "next", "Next Track", true, None::<&str>)?;
    let prev_item = MenuItem::with_id(app, "prev", "Previous Track", true, None::<&str>)?;
    let sep_b = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Muze", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &sep_a,
            &toggle_item,
            &next_item,
            &prev_item,
            &sep_b,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("Muze")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            "toggle" => dispatch_player_action(app, "toggle"),
            "next" => dispatch_player_action(app, "next"),
            "prev" => dispatch_player_action(app, "prev"),
            "quit" => {
                if let Some(state) = app.try_state::<AppLifecycleState>() {
                    state.quitting.store(true, Ordering::SeqCst);
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

#[cfg(not(mobile))]
fn setup_media_shortcuts(app: &AppHandle) {
    let play_pause = Shortcut::new(None, Code::MediaPlayPause);
    let next_track = Shortcut::new(None, Code::MediaTrackNext);
    let prev_track = Shortcut::new(None, Code::MediaTrackPrevious);

    let _ = app.global_shortcut().on_shortcuts(
        [play_pause, next_track, prev_track],
        move |app, shortcut, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            if shortcut == &play_pause {
                dispatch_player_action(app, "toggle");
            } else if shortcut == &next_track {
                dispatch_player_action(app, "next");
            } else if shortcut == &prev_track {
                dispatch_player_action(app, "prev");
            }
        },
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let std_listener = StdTcpListener::bind(("127.0.0.1", 0)).expect("bind local gateway port");
    std_listener
        .set_nonblocking(true)
        .expect("configure nonblocking gateway listener");
    let gateway_port = std_listener
        .local_addr()
        .expect("read local gateway address")
        .port();

    let gateway_state = Arc::new(GatewayState::new());
    spawn_gateway_server(std_listener, gateway_state.clone());

    #[cfg(not(mobile))]
    {
        let setup_gateway = gateway_state.clone();
        let app = tauri::Builder::default()
            .manage(AppLifecycleState {
                quitting: AtomicBool::new(false),
            })
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                show_main_window(app);
            }))
            .plugin(tauri_plugin_global_shortcut::Builder::new().build())
            .setup(move |app| {
                *setup_gateway.app_handle.lock().unwrap() = Some(app.handle().clone());
                if let Ok(dir) = app.path().app_data_dir() {
                    *setup_gateway.data_dir.lock().unwrap() = Some(dir);
                }

                let init_script = format!(
                    "window.__MUZE_PLATFORM__ = 'desktop'; window.__MUZE_DESKTOP_PORT__ = {gateway_port}; window.__MUZE_API_BASE__ = 'http://127.0.0.1:{gateway_port}';"
                );
                let url = if cfg!(dev) {
                    WebviewUrl::External("http://localhost:5173".parse().expect("valid dev url"))
                } else {
                    WebviewUrl::App("index.html".into())
                };

                let mut win_builder = WebviewWindowBuilder::new(app, "main", url)
                    .title("Muze")
                    .inner_size(1180.0, 720.0)
                    .min_inner_size(1080.0, 680.0)
                    .decorations(false)
                    .shadow(true)
                    .center()
                    .background_color(Color(6, 13, 21, 255))
                    .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                    .initialization_script(&init_script);

                if let Some(icon) = app.default_window_icon().cloned() {
                    win_builder = win_builder.icon(icon)?;
                }

                let main_win = win_builder.build()?;

                let handle = app.handle();
                taskbar::setup_taskbar_controls(&main_win, handle);
                let _ = setup_tray(handle);
                setup_media_shortcuts(handle);
                Ok(())
            })
            .on_window_event(|window, event| {
                if window.label() != "main" {
                    return;
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let quitting = window
                        .app_handle()
                        .try_state::<AppLifecycleState>()
                        .map(|s| s.quitting.load(Ordering::SeqCst))
                        .unwrap_or(false);
                    if !quitting {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            })
            .build(tauri::generate_context!())
            .expect("error while building Muze desktop application");

        app.run(|_app_handle, _event| {});
    }

    #[cfg(mobile)]
    {
        let setup_gateway = gateway_state.clone();
        tauri::Builder::default()
            .setup(move |app| {
                *setup_gateway.app_handle.lock().unwrap() = Some(app.handle().clone());
                if let Ok(dir) = app.path().app_data_dir() {
                    let saved = load_saved_ytm_cookie(Some(&dir));
                    *setup_gateway.data_dir.lock().unwrap() = Some(dir);
                    if let Some(cookie) = saved {
                        *setup_gateway.ytm_cookie.lock().unwrap() = Some(cookie);
                    }
                }

                let init_script = format!(
                    "window.__MUZE_PLATFORM__ = 'android'; window.__MUZE_DESKTOP_PORT__ = {gateway_port}; window.__MUZE_API_BASE__ = 'http://127.0.0.1:{gateway_port}';"
                );
                let url = WebviewUrl::App("index.html".into());

                WebviewWindowBuilder::new(app, "main", url)
                    .background_color(Color(6, 13, 21, 255))
                    .initialization_script(&init_script)
                    .build()?;
                Ok(())
            })
            .run(tauri::generate_context!())
            .expect("error while running Muze mobile application");
    }
}

#[cfg(all(test, not(mobile)))]
mod tests {
    use super::*;

    #[test]
    fn webview_args_isolate_dxva_without_dropping_wry_defaults() {
        assert_eq!(WEBVIEW_BROWSER_ARGS.matches("--disable-features=").count(), 1);
        for required in [
            "msWebOOUI",
            "msPdfOOUI",
            "msSmartScreenProtection",
            "D3D11VideoDecoder",
            "--disable-accelerated-video-decode",
            "--disable-accelerated-video-encode",
            "--autoplay-policy=no-user-gesture-required",
        ] {
            assert!(WEBVIEW_BROWSER_ARGS.contains(required), "missing {required}");
        }
        assert!(ADAPTIVE_STREAM_CHUNK_BYTES <= 512 * 1024);
    }

    #[test]
    fn discord_activity_keeps_presence_when_paused_and_idle() {
        let playing = build_discord_activity_cmd(
            &DiscordPresencePayload {
                active: true,
                paused: false,
                title: Some("Backburner".to_string()),
                artist: Some("NIKI".to_string()),
                album: Some("Nicole".to_string()),
                thumbnail_url: Some("https://i.ytimg.com/vi/abc123/hqdefault.jpg".to_string()),
                source_id: Some("abc123".to_string()),
                position_sec: None,
                duration_sec: None,
                start_timestamp: Some(100),
                end_timestamp: Some(337),
            },
            1,
        );
        assert_eq!(playing["args"]["activity"]["state"], "NIKI");
        assert_eq!(playing["args"]["activity"]["timestamps"]["start"], 100);
        assert_eq!(playing["args"]["activity"]["assets"]["small_text"], "Muze");

        let paused = build_discord_activity_cmd(
            &DiscordPresencePayload {
                active: true,
                paused: true,
                title: Some("Backburner".to_string()),
                artist: Some("NIKI".to_string()),
                album: Some("Nicole".to_string()),
                thumbnail_url: Some("https://i.ytimg.com/vi/abc123/hqdefault.jpg".to_string()),
                source_id: Some("abc123".to_string()),
                position_sec: Some(86),
                duration_sec: Some(237),
                start_timestamp: Some(100),
                end_timestamp: Some(337),
            },
            2,
        );
        assert_eq!(paused["args"]["activity"]["details"], "Backburner");
        assert_eq!(
            paused["args"]["activity"]["state"],
            "NIKI \u{00B7} Paused (1:26 / 3:57)"
        );
        assert!(paused["args"]["activity"].get("timestamps").is_none());
        assert_eq!(paused["args"]["activity"]["assets"]["small_text"], "Paused");

        let idle = build_discord_activity_cmd(
            &DiscordPresencePayload {
                active: true,
                paused: true,
                title: None,
                artist: None,
                album: None,
                thumbnail_url: None,
                source_id: None,
                position_sec: None,
                duration_sec: None,
                start_timestamp: None,
                end_timestamp: None,
            },
            3,
        );
        assert_eq!(idle["args"]["activity"]["details"], "Exploring music");
        assert_eq!(idle["args"]["activity"]["state"], "Idle");
        assert_eq!(idle["args"]["activity"]["status_display_type"], 0);

        let disabled = build_discord_activity_cmd(
            &DiscordPresencePayload {
                active: false,
                paused: false,
                title: None,
                artist: None,
                album: None,
                thumbnail_url: None,
                source_id: None,
                position_sec: None,
                duration_sec: None,
                start_timestamp: None,
                end_timestamp: None,
            },
            4,
        );
        assert!(disabled["args"]["activity"].is_null());
    }
}
