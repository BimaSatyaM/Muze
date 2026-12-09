use std::collections::HashMap;
use std::net::TcpListener as StdTcpListener;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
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
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::webview::Color;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use tokio::sync::oneshot;

const HEAD_BYTES: usize = 262_144;
const STREAM_CHUNK_BYTES: u64 = 2 * 1024 * 1024;
const STREAM_TTL: Duration = Duration::from_secs(10 * 60);
const STREAM_CACHE_MAX: usize = 50;
const HEAD_CACHE_MAX: usize = 12;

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
}

impl GatewayState {
    fn new() -> Self {
        let proxy_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::limited(5))
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .expect("build proxy client");

        let stream_client = reqwest::Client::builder()
            .no_gzip()
            .redirect(reqwest::redirect::Policy::limited(5))
            .connect_timeout(Duration::from_secs(10))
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

    let range_header_to_send = if let Some((start, end_opt)) = parsed_range {
        let bounded_end = end_opt.unwrap_or(start + STREAM_CHUNK_BYTES - 1);
        Some(format!("bytes={start}-{bounded_end}"))
    } else {
        raw_range.map(|s| s.to_string())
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
                .header(reqwest::header::ACCEPT_ENCODING, "identity");
            if let Some(r) = range_hdr {
                req = req.header(reqwest::header::RANGE, r);
            }
            req.send().await
        }
    };

    let mut upstream = match send_upstream(entry.url.clone(), range_header_to_send.clone()).await {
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

        upstream = match send_upstream(entry.url.clone(), range_header_to_send).await {
            Ok(resp) => resp,
            Err(err) => {
                remove_entry(&mut state.streams.lock().unwrap(), &cache_key);
                return json_error(StatusCode::BAD_GATEWAY, &format!("Stream retry failed: {err}"));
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

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn dispatch_player_action(app: &AppHandle, action: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let js = format!("window.__MUZE_DESKTOP_ACTION__?.('{action}');");
        let _ = win.eval(&js);
    }
}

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

            let init_script = format!(
                "window.__MUZE_DESKTOP_PORT__ = {gateway_port}; window.__MUZE_API_BASE__ = 'http://127.0.0.1:{gateway_port}';"
            );
            let url = if cfg!(dev) {
                WebviewUrl::External("http://localhost:5173".parse().expect("valid dev url"))
            } else {
                WebviewUrl::App("index.html".into())
            };

            let mut win_builder = WebviewWindowBuilder::new(app, "main", url)
                .title("Muze")
                .inner_size(1440.0, 900.0)
                .min_inner_size(1080.0, 680.0)
                .decorations(false)
                .shadow(true)
                .center()
                .background_color(Color(6, 13, 21, 255))
                .initialization_script(&init_script);

            if let Some(icon) = app.default_window_icon().cloned() {
                win_builder = win_builder.icon(icon)?;
            }

            win_builder.build()?;

            let handle = app.handle();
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
