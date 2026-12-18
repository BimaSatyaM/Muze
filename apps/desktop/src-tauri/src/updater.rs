use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const GITHUB_LATEST_MANIFEST_URL: &str =
    "https://github.com/BimaSatyaM/Muze/releases/latest/download/latest.json";
const GITHUB_LATEST_API_URL: &str =
    "https://api.github.com/repos/BimaSatyaM/Muze/releases/latest";
const TRUSTED_DOWNLOAD_PREFIX: &str =
    "https://github.com/BimaSatyaM/Muze/releases/download/";
const GITHUB_RELEASE_PAGE_FALLBACK: &str =
    "https://github.com/BimaSatyaM/Muze/releases/latest";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub title: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
    pub download_url: Option<String>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallUpdateRequest {
    pub download_url: String,
    pub asset_name: Option<String>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallStatus {
    pub phase: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub error: Option<String>,
}

impl Default for UpdateInstallStatus {
    fn default() -> Self {
        Self {
            phase: "idle".to_string(),
            downloaded_bytes: 0,
            total_bytes: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct UpdaterState {
    status: Arc<Mutex<UpdateInstallStatus>>,
}

impl UpdaterState {
    pub fn new() -> Self {
        Self {
            status: Arc::new(Mutex::new(UpdateInstallStatus::default())),
        }
    }

    pub fn snapshot(&self) -> UpdateInstallStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn set(&self, next: UpdateInstallStatus) {
        *self.status.lock().unwrap() = next;
    }

    pub fn is_busy(&self) -> bool {
        let phase = self.status.lock().unwrap().phase.clone();
        phase == "downloading" || phase == "verifying" || phase == "installing"
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StaticReleaseManifest {
    version: String,
    title: Option<String>,
    notes: Option<String>,
    published_at: Option<String>,
    release_url: Option<String>,
    asset_name: Option<String>,
    asset_size: Option<u64>,
    download_url: Option<String>,
    sha256: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    draft: Option<bool>,
    prerelease: Option<bool>,
    published_at: Option<String>,
    html_url: Option<String>,
    assets: Option<Vec<GitHubAsset>>,
}

#[derive(Debug, Deserialize)]
struct GitHubAsset {
    name: String,
    size: Option<u64>,
    browser_download_url: String,
}

pub fn current_app_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver(current), parse_semver(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

pub fn extract_sha256_from_notes(notes: &str) -> Option<String> {
    for line in notes.lines() {
        let lower = line.to_ascii_lowercase();
        if !lower.contains("sha-256") && !lower.contains("sha256") {
            continue;
        }
        for token in line.split(|c: char| !c.is_ascii_hexdigit()) {
            if token.len() == 64 && token.chars().all(|c| c.is_ascii_hexdigit()) {
                return Some(token.to_ascii_lowercase());
            }
        }
    }
    None
}

pub fn is_trusted_download_url(url: &str) -> bool {
    if !url.starts_with(TRUSTED_DOWNLOAD_PREFIX) {
        return false;
    }
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" || parsed.host_str() != Some("github.com") {
        return false;
    }
    let path = parsed.path().to_ascii_lowercase();
    path.starts_with("/bimasatyam/muze/releases/download/") && path.ends_with(".exe")
}

pub fn sanitize_installer_filename(raw: Option<&str>, download_url: &str) -> String {
    let from_raw = raw
        .and_then(|s| Path::new(s).file_name().and_then(|n| n.to_str()))
        .map(|s| s.to_string());
    let from_url = reqwest::Url::parse(download_url)
        .ok()
        .and_then(|u| u.path_segments().and_then(|s| s.last().map(|x| x.to_string())));

    let picked = from_raw
        .or(from_url)
        .unwrap_or_else(|| "Muze-update-setup.exe".to_string());

    let cleaned: String = picked
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();

    if cleaned.to_ascii_lowercase().ends_with(".exe") && cleaned.len() >= 5 {
        cleaned
    } else {
        "Muze-update-setup.exe".to_string()
    }
}

fn normalize_sha256(raw: Option<String>) -> Option<String> {
    let val = raw?.trim().to_ascii_lowercase();
    if val.len() == 64 && val.chars().all(|c| c.is_ascii_hexdigit()) {
        Some(val)
    } else {
        None
    }
}

pub async fn check_latest_release(client: &reqwest::Client) -> Result<UpdateCheckResult, String> {
    let current = current_app_version().to_string();

    // Try CDN-cached static release manifest first to avoid GitHub's 60 req/hr unauthenticated API limit
    if let Ok(resp) = client
        .get(GITHUB_LATEST_MANIFEST_URL)
        .header("User-Agent", format!("Muze/{current}"))
        .header("Accept", "application/json")
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(bytes) = resp.bytes().await {
                if let Ok(manifest) = serde_json::from_slice::<StaticReleaseManifest>(&bytes) {
                    let latest = manifest.version.trim().trim_start_matches(['v', 'V']).to_string();
                    let download_url = manifest
                        .download_url
                        .filter(|u| is_trusted_download_url(u));
                    let notes = manifest.notes.unwrap_or_default();
                    let sha256 = normalize_sha256(manifest.sha256)
                        .or_else(|| extract_sha256_from_notes(&notes));
                    return Ok(UpdateCheckResult {
                        update_available: is_newer_version(&current, &latest) && download_url.is_some(),
                        current_version: current,
                        title: manifest.title.unwrap_or_else(|| format!("Muze v{latest}")),
                        latest_version: latest,
                        notes,
                        published_at: manifest.published_at,
                        release_url: manifest
                            .release_url
                            .unwrap_or_else(|| GITHUB_RELEASE_PAGE_FALLBACK.to_string()),
                        asset_name: manifest.asset_name,
                        asset_size: manifest.asset_size,
                        download_url,
                        sha256,
                    });
                }
            }
        }
    }

    let resp = client
        .get(GITHUB_LATEST_API_URL)
        .header("User-Agent", format!("Muze/{current}"))
        .header("Accept", "application/vnd.github+json")
        .timeout(std::time::Duration::from_secs(10))
        .send()
        .await
        .map_err(|err| format!("Could not reach GitHub Releases: {err}"))?;

    if !resp.status().is_success() {
        return Err(format!("GitHub Releases returned HTTP {}", resp.status().as_u16()));
    }

    let body_bytes = resp
        .bytes()
        .await
        .map_err(|err| format!("Could not read GitHub release response: {err}"))?;
    let release: GitHubRelease = serde_json::from_slice(&body_bytes)
        .map_err(|err| format!("Invalid GitHub release metadata: {err}"))?;

    if release.draft.unwrap_or(false) || release.prerelease.unwrap_or(false) {
        return Ok(UpdateCheckResult {
            current_version: current.clone(),
            latest_version: current,
            update_available: false,
            title: String::new(),
            notes: String::new(),
            published_at: None,
            release_url: GITHUB_RELEASE_PAGE_FALLBACK.to_string(),
            asset_name: None,
            asset_size: None,
            download_url: None,
            sha256: None,
        });
    }

    let latest = release.tag_name.trim().trim_start_matches(['v', 'V']).to_string();
    let notes = release.body.unwrap_or_default();
    let installer = release
        .assets
        .unwrap_or_default()
        .into_iter()
        .find(|a| {
            let lower = a.name.to_ascii_lowercase();
            lower.ends_with("x64-setup.exe") && is_trusted_download_url(&a.browser_download_url)
        });

    let sha256 = extract_sha256_from_notes(&notes);
    let update_available = is_newer_version(&current, &latest) && installer.is_some();

    Ok(UpdateCheckResult {
        current_version: current,
        title: release.name.unwrap_or_else(|| format!("Muze v{latest}")),
        latest_version: latest,
        update_available,
        notes,
        published_at: release.published_at,
        release_url: release
            .html_url
            .unwrap_or_else(|| GITHUB_RELEASE_PAGE_FALLBACK.to_string()),
        asset_name: installer.as_ref().map(|a| a.name.clone()),
        asset_size: installer.as_ref().and_then(|a| a.size),
        download_url: installer.map(|a| a.browser_download_url),
        sha256,
    })
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub async fn download_and_launch_installer(
    client: reqwest::Client,
    state: UpdaterState,
    app_handle: Option<tauri::AppHandle>,
    req: InstallUpdateRequest,
) {
    if !is_trusted_download_url(&req.download_url) {
        state.set(UpdateInstallStatus {
            phase: "error".to_string(),
            downloaded_bytes: 0,
            total_bytes: 0,
            error: Some("Refused untrusted update download URL".to_string()),
        });
        return;
    }

    let expected_sha = normalize_sha256(req.sha256);
    let filename = sanitize_installer_filename(req.asset_name.as_deref(), &req.download_url);
    let target_path: PathBuf = std::env::temp_dir().join(&filename);

    state.set(UpdateInstallStatus {
        phase: "downloading".to_string(),
        downloaded_bytes: 0,
        total_bytes: 0,
        error: None,
    });

    let resp = match client
        .get(&req.download_url)
        .header("User-Agent", format!("Muze/{}", current_app_version()))
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            state.set(UpdateInstallStatus {
                phase: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                error: Some(format!("Download failed (HTTP {})", r.status().as_u16())),
            });
            return;
        }
        Err(err) => {
            state.set(UpdateInstallStatus {
                phase: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: 0,
                error: Some(format!("Download failed: {err}")),
            });
            return;
        }
    };

    let total_bytes = resp.content_length().unwrap_or(0);
    let mut file = match tokio::fs::File::create(&target_path).await {
        Ok(f) => f,
        Err(err) => {
            state.set(UpdateInstallStatus {
                phase: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes,
                error: Some(format!("Could not create temp installer file: {err}")),
            });
            return;
        }
    };

    use tokio::io::AsyncWriteExt;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(err) => {
                let _ = tokio::fs::remove_file(&target_path).await;
                state.set(UpdateInstallStatus {
                    phase: "error".to_string(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    error: Some(format!("Download interrupted: {err}")),
                });
                return;
            }
        };
        if let Err(err) = file.write_all(&chunk).await {
            let _ = tokio::fs::remove_file(&target_path).await;
            state.set(UpdateInstallStatus {
                phase: "error".to_string(),
                downloaded_bytes: downloaded,
                total_bytes,
                error: Some(format!("Failed writing installer: {err}")),
            });
            return;
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;
        state.set(UpdateInstallStatus {
            phase: "downloading".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            error: None,
        });
    }

    if let Err(err) = file.flush().await {
        let _ = tokio::fs::remove_file(&target_path).await;
        state.set(UpdateInstallStatus {
            phase: "error".to_string(),
            downloaded_bytes: downloaded,
            total_bytes,
            error: Some(format!("Failed finalizing installer: {err}")),
        });
        return;
    }
    drop(file);

    state.set(UpdateInstallStatus {
        phase: "verifying".to_string(),
        downloaded_bytes: downloaded,
        total_bytes: total_bytes.max(downloaded),
        error: None,
    });

    let actual_sha = hex_encode(&hasher.finalize());
    if let Some(expected) = expected_sha {
        if actual_sha != expected {
            let _ = tokio::fs::remove_file(&target_path).await;
            state.set(UpdateInstallStatus {
                phase: "error".to_string(),
                downloaded_bytes: downloaded,
                total_bytes: total_bytes.max(downloaded),
                error: Some(
                    "Downloaded installer checksum did not match release SHA-256".to_string(),
                ),
            });
            return;
        }
    }

    state.set(UpdateInstallStatus {
        phase: "installing".to_string(),
        downloaded_bytes: downloaded,
        total_bytes: total_bytes.max(downloaded),
        error: None,
    });

    if let Err(err) = launch_silent_upgrade_and_relaunch(&target_path) {
        state.set(UpdateInstallStatus {
            phase: "error".to_string(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            error: Some(err),
        });
        return;
    }

    // Give the UI one beat to paint "Installing & restarting..." before closing so NSIS can replace the exe
    tokio::time::sleep(std::time::Duration::from_millis(450)).await;
    if let Some(app) = app_handle {
        app.exit(0);
    } else {
        std::process::exit(0);
    }
}

#[cfg(windows)]
fn launch_silent_upgrade_and_relaunch(installer_path: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED_PROCESS: u32 = 0x0000_0008;

    let current_exe = std::env::current_exe()
        .map_err(|err| format!("Could not resolve current Muze executable: {err}"))?;

    let installer_str = installer_path
        .to_str()
        .ok_or_else(|| "Installer path is not valid UTF-8".to_string())?;
    let exe_str = current_exe
        .to_str()
        .ok_or_else(|| "Executable path is not valid UTF-8".to_string())?;

    // Wait 1s for Muze to release file locks, run NSIS silent per-user upgrade, then relaunch Muze
    let script = format!(
        "ping 127.0.0.1 -n 2 > nul & start \"\" /wait \"{installer_str}\" /S & start \"\" \"{exe_str}\""
    );

    std::process::Command::new("cmd.exe")
        .args(["/C", &script])
        .creation_flags(CREATE_NO_WINDOW | DETACHED_PROCESS)
        .spawn()
        .map_err(|err| format!("Could not launch installer: {err}"))?;
    Ok(())
}

#[cfg(not(windows))]
fn launch_silent_upgrade_and_relaunch(_installer_path: &Path) -> Result<(), String> {
    Err("In-app installer launch is only supported on Windows".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_v_prefix_and_ordering() {
        assert_eq!(parse_semver("v0.2.3"), Some((0, 2, 3)));
        assert_eq!(parse_semver("0.2.2"), Some((0, 2, 2)));
        assert!(is_newer_version("0.2.2", "v0.2.3"));
        assert!(is_newer_version("0.2.9", "0.3.0"));
        assert!(!is_newer_version("0.2.3", "v0.2.3"));
        assert!(!is_newer_version("0.2.3", "0.2.2"));
    }

    #[test]
    fn extracts_sha256_from_release_markdown() {
        let notes = "## Checksum\n- SHA-256: `a5dd419f57589f7fd0bb39dc8d0335b108a95b38234ff3bfb2b43a8d4286c7e5`\n";
        assert_eq!(
            extract_sha256_from_notes(notes).as_deref(),
            Some("a5dd419f57589f7fd0bb39dc8d0335b108a95b38234ff3bfb2b43a8d4286c7e5")
        );
    }

    #[test]
    fn validates_trusted_github_download_urls() {
        assert!(is_trusted_download_url(
            "https://github.com/BimaSatyaM/Muze/releases/download/v0.2.3/Muze_0.2.3_x64-setup.exe"
        ));
        assert!(!is_trusted_download_url("https://evil.example/Muze_0.2.3_x64-setup.exe"));
        assert!(!is_trusted_download_url(
            "https://github.com/OtherUser/Muze/releases/download/v0.2.3/Muze_0.2.3_x64-setup.exe"
        ));
        assert!(!is_trusted_download_url(
            "https://github.com/BimaSatyaM/Muze/releases/download/v0.2.3/script.bat"
        ));
    }
}
