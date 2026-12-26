use std::fs;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use reqwest::{Client, Method, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use thiserror::Error;
use url::Url;

use crate::models::{
    AccountSummary, ApiResponse, DeviceCodeRequest, DeviceCodeResponse, DevicePollResult,
    DevicePrompt, DeviceTokenResponse, QueueTrack, ServerCapabilities, ServerConfig, ServerProbe,
    SessionInfo,
};
use crate::presence::PresenceUpdate;
use crate::store::Store;

pub const REQUIRED_SCOPES: [&str; 5] = [
    "catalog.read",
    "catalog.favorite.write",
    "playback.report",
    "listener.read",
    "listener.write",
];

const KEYRING_SERVICE: &str = "dev.melojam.player";
const CONFIG_KEY: &str = "server.config";
const SCOPES_KEY: &str = "server.scopes";
const USER_AGENT: &str = concat!("MeloJam/", env!("CARGO_PKG_VERSION"));
/// Fallback when `/api/v1/capabilities` is unavailable. Melodee 1.17's
/// default artwork source limit is 50 MiB; the server advertises its effective
/// value in `maxArtworkBytes`.
const DEFAULT_MAX_AVATAR_BYTES: usize = 50 * 1024 * 1024;
const ALLOWED_AVATAR_MEDIA_TYPES: [&str; 3] = ["image/jpeg", "image/png", "image/webp"];

#[derive(Debug, Error)]
pub enum ApiError {
    #[error("Your Melodee sign-in has expired. Sign in again.")]
    Unauthorized,
    #[error("Sign in to your Melodee server first.")]
    SignedOut,
    #[error("Your session could not be verified (HTTP {status}): {message}")]
    Rejected { status: u16, message: String },
    #[error(transparent)]
    Transport(#[from] reqwest::Error),
    #[error("{0}")]
    Other(String),
}

impl From<ApiError> for String {
    fn from(error: ApiError) -> Self {
        error.to_string()
    }
}

fn max_avatar_bytes_for(capabilities: Option<&ServerCapabilities>) -> usize {
    capabilities
        .and_then(|capabilities| capabilities.max_artwork_bytes)
        .filter(|limit| *limit > 0)
        .and_then(|limit| usize::try_from(limit).ok())
        .unwrap_or(DEFAULT_MAX_AVATAR_BYTES)
}

#[derive(Clone)]
pub struct ActiveSession {
    pub config: ServerConfig,
    pub base_url: String,
    pub token: String,
    pub scopes: Vec<String>,
    pub account: AccountSummary,
    pub capabilities: Option<ServerCapabilities>,
    pub http: Client,
}

impl ActiveSession {
    pub fn info(&self) -> SessionInfo {
        SessionInfo {
            server_url: self.base_url.clone(),
            client_id: self.config.client_id.clone(),
            scopes: self.scopes.clone(),
            account: self.account.clone(),
            capabilities: self.capabilities.clone(),
        }
    }

    pub fn max_avatar_bytes(&self) -> usize {
        max_avatar_bytes_for(self.capabilities.as_ref())
    }

    fn api_url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    pub async fn set_playback_presence(&self, update: &PresenceUpdate) -> Result<(), ApiError> {
        let response = self
            .http
            .put(self.api_url("/api/v1/playback/presence"))
            .bearer_auth(&self.token)
            .json(update)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(ApiError::Transport)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(ApiError::Rejected {
                status: response.status().as_u16(),
                message: "playback presence was refused".to_owned(),
            })
        }
    }

    pub async fn clear_playback_presence(
        &self,
        track_id: &str,
        playback_id: &str,
    ) -> Result<(), ApiError> {
        let mut endpoint = Url::parse(&self.api_url("/api/v1/playback/presence"))
            .map_err(|_| ApiError::Other("The playback presence URL is invalid.".to_owned()))?;
        endpoint
            .query_pairs_mut()
            .append_pair("trackId", track_id)
            .append_pair("playbackId", playback_id);
        let response = self
            .http
            .delete(endpoint)
            .bearer_auth(&self.token)
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(ApiError::Transport)?;
        if response.status().is_success() {
            Ok(())
        } else {
            Err(ApiError::Rejected {
                status: response.status().as_u16(),
                message: "playback presence was refused".to_owned(),
            })
        }
    }
}

#[derive(Clone)]
struct PendingDevice {
    config: ServerConfig,
    base_url: String,
    http: Client,
    device_code: String,
    client_id: String,
    scopes: Vec<String>,
    started_at: Instant,
    expires_in: i64,
}

pub struct SessionStore {
    store: Arc<Store>,
    active: std::sync::RwLock<Option<ActiveSession>>,
    pending: Mutex<Option<PendingDevice>>,
    outbox_flush_lock: tokio::sync::Mutex<()>,
}

impl SessionStore {
    pub fn new(store: Arc<Store>) -> Self {
        Self {
            store,
            active: std::sync::RwLock::new(None),
            pending: Mutex::new(None),
            outbox_flush_lock: tokio::sync::Mutex::new(()),
        }
    }

    pub fn active(&self) -> Option<ActiveSession> {
        self.active.read().expect("session lock poisoned").clone()
    }

    pub fn info(&self) -> Option<SessionInfo> {
        self.active().map(|session| session.info())
    }

    pub fn last_config(&self) -> Option<ServerConfig> {
        self.store
            .get_setting(CONFIG_KEY)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<ServerConfig>(&raw).ok())
    }

    pub async fn start_device(&self, config: ServerConfig) -> Result<DevicePrompt, String> {
        let config = normalize_config(config)?;
        let base_url = normalized_base(&config.server_url)?;
        let http = build_http_client(&config)?;
        let request = DeviceCodeRequest {
            client_id: config.client_id.clone(),
            scopes: REQUIRED_SCOPES
                .iter()
                .map(|scope| (*scope).to_owned())
                .collect(),
        };
        let response = http
            .post(format!("{base_url}/api/v1/auth/device/code"))
            .json(&request)
            .send()
            .await
            .map_err(|error| format!("could not reach the Melodee server: {error}"))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        if !status.is_success() {
            return Err(extract_error_message(&body, status));
        }
        let prompt = serde_json::from_value::<DeviceCodeResponse>(body)
            .map_err(|error| format!("unexpected device response: {error}"))?;
        let client_id = config.client_id.clone();

        let pending = PendingDevice {
            config,
            base_url,
            http,
            device_code: prompt.device_code.clone(),
            client_id,
            scopes: REQUIRED_SCOPES
                .iter()
                .map(|scope| (*scope).to_owned())
                .collect(),
            started_at: Instant::now(),
            expires_in: prompt.expires_in,
        };
        *self.pending.lock().expect("pending auth lock poisoned") = Some(pending);

        Ok(DevicePrompt {
            user_code: prompt.user_code,
            verification_uri: prompt.verification_uri,
            expires_in: prompt.expires_in,
            interval: prompt.interval.max(1),
        })
    }

    pub fn cancel_device(&self) {
        *self.pending.lock().expect("pending auth lock poisoned") = None;
    }

    pub async fn poll_device(&self) -> Result<DevicePollResult, String> {
        let pending = {
            let mut guard = self.pending.lock().expect("pending auth lock poisoned");
            let Some(pending) = guard.clone() else {
                return Ok(DevicePollResult {
                    status: "error".to_owned(),
                    session: None,
                    message: Some("No sign-in is currently waiting for approval.".to_owned()),
                    warning: None,
                });
            };
            if pending.started_at.elapsed().as_secs() as i64 > pending.expires_in + 5 {
                *guard = None;
                return Ok(DevicePollResult {
                    status: "expired".to_owned(),
                    session: None,
                    message: Some("The sign-in code expired. Start again.".to_owned()),
                    warning: None,
                });
            }
            pending
        };

        let body = json!({
            "clientId": pending.client_id,
            "deviceCode": pending.device_code,
        });
        let response = pending
            .http
            .post(format!("{}/api/v1/auth/device/token", pending.base_url))
            .json(&body)
            .send()
            .await
            .map_err(|error| format!("could not reach the Melodee server: {error}"))?;
        let status = response.status();
        let body: Value = response.json().await.unwrap_or(Value::Null);
        if status.is_success() {
            let token = serde_json::from_value::<DeviceTokenResponse>(body)
                .map_err(|error| format!("unexpected token response: {error}"))?;
            let scopes = if token.scopes.is_empty() {
                pending.scopes.clone()
            } else {
                token.scopes.clone()
            };
            let account =
                fetch_account(&pending.http, &pending.base_url, &token.access_token).await?;
            let capabilities =
                fetch_capabilities(&pending.http, &pending.base_url, &token.access_token)
                    .await
                    .ok();
            let session = ActiveSession {
                config: pending.config.clone(),
                base_url: pending.base_url.clone(),
                token: token.access_token,
                scopes,
                account: account.clone(),
                capabilities,
                http: pending.http.clone(),
            };

            let store = self.store.clone();
            let session_for_persist = session.clone();
            let persisted =
                tokio::task::spawn_blocking(move || persist_session(&store, &session_for_persist))
                    .await
                    .map_err(|error| format!("Background task failed: {error}"))?;
            let warning = persisted.err().map(|error| {
                format!(
                    "Signed in for this session, but it could not be saved and will not persist after restart: {error}"
                )
            });

            *self.active.write().expect("session lock poisoned") = Some(session);
            *self.pending.lock().expect("pending auth lock poisoned") = None;
            let summary = serde_json::to_string(&account).unwrap_or_default();
            let summary_store = self.store.clone();
            let _ = tokio::task::spawn_blocking(move || {
                summary_store.set_setting("account.summary", &summary)
            })
            .await;

            return Ok(DevicePollResult {
                status: "authorized".to_owned(),
                session: Some(self.info().expect("session was just stored")),
                message: Some(format!("Signed in as {}.", account.display_name)),
                warning,
            });
        }

        let code = body
            .get("error")
            .and_then(|error| error.get("code"))
            .and_then(Value::as_str)
            .unwrap_or("authorization_pending")
            .to_owned();
        let message = body
            .get("error")
            .and_then(|error| error.get("message"))
            .and_then(Value::as_str)
            .map(str::to_owned);

        match code.as_str() {
            "authorization_pending" => Ok(DevicePollResult {
                status: "pending".to_owned(),
                session: None,
                message,
                warning: None,
            }),
            "slow_down" => Ok(DevicePollResult {
                status: "slow_down".to_owned(),
                session: None,
                message,
                warning: None,
            }),
            "access_denied" => {
                *self.pending.lock().expect("pending auth lock poisoned") = None;
                Ok(DevicePollResult {
                    status: "denied".to_owned(),
                    session: None,
                    message: Some("The sign-in request was denied in the browser.".to_owned()),
                    warning: None,
                })
            }
            "expired_token" => {
                *self.pending.lock().expect("pending auth lock poisoned") = None;
                Ok(DevicePollResult {
                    status: "expired".to_owned(),
                    session: None,
                    message: Some("The sign-in code expired. Start again.".to_owned()),
                    warning: None,
                })
            }
            "invalid_client" => Ok(DevicePollResult {
                status: "error".to_owned(),
                session: None,
                message: Some(message.unwrap_or_else(|| {
                    "This app is not registered on the server for device sign-in.".to_owned()
                })),
                warning: None,
            }),
            _ => Ok(DevicePollResult {
                status: "error".to_owned(),
                session: None,
                message: message.or(Some(code)),
                warning: None,
            }),
        }
    }

    pub fn avatar_max_bytes(&self) -> usize {
        self.active()
            .map(|session| session.max_avatar_bytes())
            .unwrap_or(DEFAULT_MAX_AVATAR_BYTES)
    }

    pub fn supports_webp_avatars(&self) -> bool {
        self.active()
            .and_then(|session| session.capabilities)
            .is_some_and(|capabilities| capabilities_support_webp_avatars(Some(&capabilities)))
    }

    pub async fn restore(&self) -> Result<Option<SessionInfo>, String> {
        if let Some(session) = self.active() {
            // Re-read the identity so a custom avatar or display-name change made
            // in the browser appears after a frontend reload. A temporary network
            // failure keeps the existing session; a rejected credential clears it.
            match fetch_account(&session.http, &session.base_url, &session.token).await {
                Ok(account) => {
                    let mut updated = session.clone();
                    updated.account = account;
                    if let Ok(capabilities) =
                        fetch_capabilities(&session.http, &session.base_url, &session.token).await
                    {
                        updated.capabilities = Some(capabilities);
                    }
                    *self.active.write().expect("session lock poisoned") = Some(updated.clone());
                    let store = self.store.clone();
                    let summary = serde_json::to_string(&updated.account).unwrap_or_default();
                    let _ = tokio::task::spawn_blocking(move || {
                        store.set_setting("account.summary", &summary)
                    })
                    .await;
                    return Ok(Some(updated.info()));
                }
                Err(ApiError::Unauthorized) => {
                    let base = session.base_url.clone();
                    let _ = tokio::task::spawn_blocking(move || {
                        let _ = delete_token(&base);
                    })
                    .await;
                    *self.active.write().expect("session lock poisoned") = None;
                    return Ok(None);
                }
                Err(_) => return Ok(Some(session.info())),
            }
        }
        let Some(config) = self.last_config() else {
            return Ok(None);
        };
        let token = {
            let base = config.server_url.clone();
            tokio::task::spawn_blocking(move || load_token(&base))
                .await
                .map_err(|error| format!("Background task failed: {error}"))??
        };
        let Some(token) = token else {
            return Ok(None);
        };
        let config = normalize_config(config)?;
        let base_url = normalized_base(&config.server_url)?;
        let http = build_http_client(&config)?;
        let account = match fetch_account(&http, &base_url, &token).await {
            Ok(account) => account,
            Err(ApiError::Unauthorized) => {
                let base = base_url.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = delete_token(&base);
                })
                .await;
                return Ok(None);
            }
            Err(error) => return Err(error.into()),
        };
        let scopes = self
            .store
            .get_setting(SCOPES_KEY)
            .map_err(|error| format!("Could not read saved scopes: {error}"))?
            .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
            .unwrap_or_else(|| {
                REQUIRED_SCOPES
                    .iter()
                    .map(|scope| (*scope).to_owned())
                    .collect()
            });
        let capabilities = fetch_capabilities(&http, &base_url, &token).await.ok();
        let session = ActiveSession {
            config,
            base_url,
            token,
            scopes,
            account,
            capabilities,
            http,
        };
        *self.active.write().expect("session lock poisoned") = Some(session);
        Ok(self.info())
    }

    pub async fn logout(&self) -> Result<(), String> {
        let active = { self.active.write().expect("session lock poisoned").take() };
        if let Some(session) = active {
            let http = session.http.clone();
            let url = session.api_url("/api/v1/auth/automation-tokens/self");
            let token = session.token.clone();
            let _ = http
                .delete(url)
                .bearer_auth(token)
                .timeout(Duration::from_secs(8))
                .send()
                .await;
            let base = session.base_url.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let _ = delete_token(&base);
            })
            .await;
        }
        let store = self.store.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = store.remove_setting(SCOPES_KEY);
            let _ = store.remove_setting("account.summary");
        })
        .await;
        Ok(())
    }

    /// Authenticated JSON request used by commands that expose the native API to the UI.
    pub async fn api_request(
        &self,
        method: &str,
        path: &str,
        body: Option<Value>,
        idempotency_key: Option<&str>,
    ) -> Result<crate::models::ApiResponse, ApiError> {
        let session = self.active().ok_or(ApiError::SignedOut)?;
        validate_api_path(method, path).map_err(ApiError::Other)?;
        let method = Method::from_bytes(method.to_uppercase().as_bytes())
            .map_err(|_| ApiError::Other("Unsupported HTTP method.".to_owned()))?;
        let url = session.api_url(path);
        let mut request = session
            .http
            .request(method.clone(), url)
            .bearer_auth(&session.token);
        if let Some(body) = body {
            request = request.json(&body);
        }
        if let Some(key) = idempotency_key.filter(|key| !key.is_empty()) {
            request = request.header("Idempotency-Key", key);
        }
        let response = request
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(ApiError::Transport)?;
        let status = response.status();
        let text = response.text().await.map_err(ApiError::Transport)?;
        let data = if text.trim().is_empty() {
            Value::Null
        } else {
            serde_json::from_str::<Value>(&text).unwrap_or_else(|_| json!({ "raw": text }))
        };
        Ok(crate::models::ApiResponse {
            status: status.as_u16(),
            data,
        })
    }

    pub async fn fetch_artwork(
        &self,
        kind: &str,
        id: &str,
    ) -> Result<(Option<String>, Vec<u8>), String> {
        let session = self
            .active()
            .ok_or_else(|| "Sign in to your Melodee server first.".to_owned())?;
        let path = format!("/api/v1/artworks/{kind}/{id}");
        validate_api_path("GET", &path)?;
        let response = session
            .http
            .get(session.api_url(&path))
            .bearer_auth(&session.token)
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(|error| format!("Could not load artwork: {error}"))?;
        let status = response.status();
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        if !status.is_success() {
            return Err(format!(
                "Artwork request failed with HTTP {}.",
                status.as_u16()
            ));
        }
        let bytes = read_body_limited(response, 32 * 1024 * 1024, "Artwork").await?;
        Ok((content_type, bytes))
    }

    pub async fn fetch_avatar(&self) -> Result<(Option<String>, Vec<u8>), String> {
        let session = self
            .active()
            .ok_or_else(|| "Sign in to your Melodee server first.".to_owned())?;
        let response = session
            .http
            .get(session.api_url("/api/v1/profile/avatar"))
            .bearer_auth(&session.token)
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(|error| format!("Could not load avatar: {error}"))?;
        let status = response.status();
        let content_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        if !status.is_success() {
            return Err(if status == StatusCode::NOT_FOUND {
                "This account does not have a custom avatar.".to_owned()
            } else {
                format!("Avatar request failed with HTTP {}.", status.as_u16())
            });
        }
        let bytes = read_body_limited(response, session.max_avatar_bytes(), "Avatar").await?;
        Ok((content_type, bytes))
    }

    pub async fn upload_avatar(
        &self,
        bytes: Vec<u8>,
        media_type: &str,
    ) -> Result<ApiResponse, ApiError> {
        let media_type = normalize_avatar_media_type(media_type).map_err(ApiError::Other)?;
        let session = self.active().ok_or(ApiError::SignedOut)?;
        validate_avatar_bytes(&bytes, session.max_avatar_bytes()).map_err(ApiError::Other)?;
        let response = session
            .http
            .post(session.api_url("/api/v1/profile/avatar"))
            .bearer_auth(&session.token)
            .header(reqwest::header::CONTENT_TYPE, media_type)
            .body(bytes)
            .timeout(Duration::from_secs(60))
            .send()
            .await
            .map_err(ApiError::Transport)?;
        profile_avatar_response(response).await
    }

    pub async fn delete_avatar(&self) -> Result<ApiResponse, ApiError> {
        let session = self.active().ok_or(ApiError::SignedOut)?;
        let response = session
            .http
            .delete(session.api_url("/api/v1/profile/avatar"))
            .bearer_auth(&session.token)
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(ApiError::Transport)?;
        profile_avatar_response(response).await
    }

    pub async fn fetch_track_detail(
        &self,
        track_id: &str,
    ) -> Result<crate::models::TrackDetail, String> {
        let result = self
            .api_request("GET", &format!("/api/v1/tracks/{track_id}"), None, None)
            .await?;
        if result.status == StatusCode::UNAUTHORIZED.as_u16() {
            return Err(ApiError::Unauthorized.into());
        }
        if result.status != 200 {
            return Err(format!(
                "Track details request failed with HTTP {}.",
                result.status
            ));
        }
        crate::models::parse_json(result.data)
    }

    /// Ask the server for automatic continuation candidates for the end of a
    /// queue. The endpoint is deliberately only used for natural queue end.
    pub async fn fetch_autoplay(&self, seed: &str, limit: u32) -> Result<Vec<QueueTrack>, String> {
        let seed: String = url::form_urlencoded::byte_serialize(seed.as_bytes()).collect();
        let result = self
            .api_request(
                "GET",
                &format!("/api/v1/playback/autoplay?limit={limit}&seed={seed}"),
                None,
                None,
            )
            .await?;
        if result.status == StatusCode::UNAUTHORIZED.as_u16() {
            return Err(ApiError::Unauthorized.into());
        }
        if result.status != 200 {
            return Err(format!(
                "Autoplay request failed with HTTP {}.",
                result.status
            ));
        }
        let page: AutoplayPage = crate::models::parse_json(result.data)?;
        Ok(page.items)
    }

    pub async fn flush_outbox(&self) {
        let Some(session) = self.active() else {
            return;
        };
        // Only one flush may be in flight. A failed try_lock means another task
        // is already draining the outbox for this process.
        let Ok(_guard) = self.outbox_flush_lock.try_lock() else {
            return;
        };
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let _ = self.store.prune_outbox_expired(now);
        let Ok(items) = self.store.list_outbox_due(&session.account.id, now) else {
            return;
        };
        for (id, payload, _attempts) in items {
            let response = session
                .http
                .post(format!("{}/api/v1/plays", session.base_url))
                .bearer_auth(&session.token)
                .json(&payload)
                .timeout(Duration::from_secs(10))
                .send()
                .await;
            match response {
                Ok(response) if response.status().is_success() => {
                    let _ = self.store.remove_outbox(&id);
                }
                Ok(response)
                    if response.status().is_client_error()
                        && response.status() != StatusCode::TOO_MANY_REQUESTS
                        && response.status() != StatusCode::UNAUTHORIZED =>
                {
                    // A permanently invalid event should not poison the queue forever.
                    let _ = self.store.remove_outbox(&id);
                }
                _ => {
                    // Retry with backoff; retention is age-based.
                    let _ = self.store.bump_outbox_attempt(&id, now);
                }
            }
        }
    }
}
fn persist_session(store: &Store, session: &ActiveSession) -> Result<(), String> {
    let config = serde_json::to_string(&session.config)
        .map_err(|error| format!("could not save server profile: {error}"))?;
    store
        .set_setting(CONFIG_KEY, &config)
        .map_err(|error| format!("could not save server profile: {error}"))?;
    store
        .set_setting(
            SCOPES_KEY,
            &serde_json::to_string(&session.scopes).unwrap_or_else(|_| "[]".to_owned()),
        )
        .map_err(|error| format!("could not save session scopes: {error}"))?;
    save_token(&session.base_url, &session.token)
}

fn normalize_config(mut config: ServerConfig) -> Result<ServerConfig, String> {
    let base = normalized_base(&config.server_url)?;
    config.server_url = base;
    if config.client_id.trim().is_empty() {
        config.client_id = "melojam".to_owned();
    }
    Ok(config)
}

pub fn normalized_base(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Enter your Melodee server address.".to_owned());
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let mut url =
        Url::parse(&candidate).map_err(|_| "That server address is not valid.".to_owned())?;
    if url.scheme() != "https" {
        let is_loopback = match url.host_str() {
            Some("localhost") | Some("127.0.0.1") | Some("::1") => true,
            Some(host) => host.ends_with(".localhost"),
            None => false,
        };
        if url.scheme() != "http" || !is_loopback {
            return Err(
                "Use an HTTPS server address (HTTP is allowed only for loopback development)."
                    .to_owned(),
            );
        }
    }
    if url.host_str().is_none() {
        return Err("The server address needs a host name.".to_owned());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("The server address should not include a query string or fragment.".to_owned());
    }
    if url.path() != "/" && !url.path().is_empty() {
        return Err("Enter the site origin, without an /api path.".to_owned());
    }
    url.set_path("/");
    url.set_query(None);
    url.set_fragment(None);
    Ok(url.as_str().trim_end_matches('/').to_owned())
}

fn build_http_client(config: &ServerConfig) -> Result<Client, String> {
    let mut builder = Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60));
    if let Some(ca_path) = config
        .ca_path
        .as_deref()
        .filter(|path| !path.trim().is_empty())
    {
        let bytes = fs::read(ca_path.trim())
            .map_err(|error| format!("Could not read the CA certificate at {ca_path}: {error}"))?;
        for certificate in pem_certificates(&bytes)? {
            builder = builder.tls_certs_merge([certificate]);
        }
    }
    builder
        .build()
        .map_err(|error| format!("Could not create the secure connection: {error}"))
}

fn pem_certificates(bytes: &[u8]) -> Result<Vec<reqwest::Certificate>, String> {
    let text = String::from_utf8_lossy(bytes);
    let mut certificates = Vec::new();
    let marker = "-----BEGIN CERTIFICATE-----";
    let end_marker = "-----END CERTIFICATE-----";
    let mut rest = text.as_ref();
    while let Some(start) = rest.find(marker) {
        let after = &rest[start..];
        let Some(end) = after.find(end_marker) else {
            break;
        };
        let block = &after[..end + end_marker.len()];
        certificates.push(
            reqwest::Certificate::from_pem(block.as_bytes())
                .map_err(|error| format!("The CA certificate is not valid PEM: {error}"))?,
        );
        rest = &after[end + end_marker.len()..];
    }
    if certificates.is_empty() {
        return Err("The CA file does not contain a PEM certificate.".to_owned());
    }
    Ok(certificates)
}

async fn read_body_limited(
    response: reqwest::Response,
    limit: usize,
    what: &str,
) -> Result<Vec<u8>, String> {
    if let Some(length) = response.content_length() {
        if length > limit as u64 {
            return Err(format!("{what} response was unexpectedly large."));
        }
    }
    let mut response = response;
    let mut body = Vec::new();
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|error| format!("Could not read {}: {error}", what.to_ascii_lowercase()))?;
        let Some(chunk) = chunk else {
            break;
        };
        if body.len().saturating_add(chunk.len()) > limit {
            return Err(format!("{what} response was unexpectedly large."));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn extract_error_message(body: &Value, status: StatusCode) -> String {
    body.get("error")
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
        .map(str::to_owned)
        .unwrap_or_else(|| format!("The Melodee server returned HTTP {}.", status.as_u16()))
}

pub async fn fetch_account(
    http: &Client,
    base_url: &str,
    token: &str,
) -> Result<AccountSummary, ApiError> {
    // Device-grant credentials are listener credentials, not interactive sessions.
    // The principal endpoint is the identity contract available to this credential;
    // /profile is deliberately reserved for an interactive browser session.
    let response = http
        .get(format!("{base_url}/api/v1/auth/principal"))
        .bearer_auth(token)
        .timeout(Duration::from_secs(25))
        .send()
        .await
        .map_err(ApiError::Transport)?;
    let status = response.status();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    if status == StatusCode::UNAUTHORIZED {
        return Err(ApiError::Unauthorized);
    }
    if !status.is_success() {
        return Err(ApiError::Rejected {
            status: status.as_u16(),
            message: extract_error_message(&body, status),
        });
    }
    Ok(AccountSummary {
        id: body
            .get("accountId")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        display_name: body
            .get("displayName")
            .and_then(Value::as_str)
            .unwrap_or("Melodee listener")
            .to_owned(),
        avatar_revision: body.get("avatarRevision").and_then(Value::as_i64),
    })
}

pub fn keyring_account(base_url: &str) -> String {
    format!("session:{}", base_url.trim_end_matches('/'))
}

fn save_token(base_url: &str, token: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &keyring_account(base_url))
        .map_err(|error| format!("OS credential store unavailable: {error}"))?;
    entry
        .set_password(token)
        .map_err(|error| format!("could not save the session in the OS credential store: {error}"))
}

fn load_token(base_url: &str) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &keyring_account(base_url))
        .map_err(|error| format!("OS credential store unavailable: {error}"))?;
    match entry.get_password() {
        Ok(token) => Ok(Some(token)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!("Could not read the OS credential store: {error}")),
    }
}

fn delete_token(base_url: &str) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, &keyring_account(base_url))
        .map_err(|error| format!("OS credential store unavailable: {error}"))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not remove the OS credential: {error}")),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AutoplayPage {
    #[serde(default)]
    items: Vec<QueueTrack>,
}

fn validate_api_path(method: &str, path: &str) -> Result<(), String> {
    let allowed_method = matches!(
        method.to_uppercase().as_str(),
        "GET" | "POST" | "PUT" | "PATCH" | "DELETE"
    );
    if !allowed_method {
        return Err("Unsupported HTTP method.".to_owned());
    }
    if !path.starts_with("/api/v1/")
        || path.chars().any(|character| {
            character.is_control() || character.is_whitespace() || character == '\\'
        })
    {
        return Err("That API path is not allowed.".to_owned());
    }
    let path_part = path.split(['?', '#']).next().unwrap_or(path);
    let lower_path = path_part.to_ascii_lowercase();
    if path_part.contains("..")
        || path_part.contains("://")
        || path_part.starts_with("//")
        || path_part.contains("//")
        || lower_path.contains("%2e")
        || lower_path.contains("%2f")
        || lower_path.contains("%5c")
    {
        return Err("That API path is not allowed.".to_owned());
    }

    let base = Url::parse("https://melodee.invalid")
        .map_err(|_| "The internal API origin is invalid.".to_owned())?;
    let joined = base
        .join(path)
        .map_err(|_| "That API path is not valid.".to_owned())?;
    if joined.scheme() != base.scheme()
        || joined.host_str() != base.host_str()
        || joined.port_or_known_default() != base.port_or_known_default()
    {
        return Err("That API path is not allowed.".to_owned());
    }
    if joined.path().contains("//") || !joined.path().starts_with("/api/v1/") {
        return Err("Only the Melodee native API can be called from the app.".to_owned());
    }
    if joined
        .path()
        .to_ascii_lowercase()
        .starts_with("/api/v1/admin")
    {
        return Err("Administrative operations are not available in the player.".to_owned());
    }
    Ok(())
}

pub fn resolve_media_url(base_url: &str, stream_url: &str) -> Result<String, String> {
    let base = Url::parse(base_url).map_err(|_| "The server address is invalid.".to_owned())?;
    let resolved = if stream_url.starts_with("http://") || stream_url.starts_with("https://") {
        Url::parse(stream_url).map_err(|_| "The track stream URL is invalid.".to_owned())?
    } else {
        base.join(stream_url)
            .map_err(|_| "The track stream URL is invalid.".to_owned())?
    };
    if resolved.scheme() != base.scheme()
        || resolved.host_str() != base.host_str()
        || resolved.port_or_known_default() != base.port_or_known_default()
    {
        return Err("The server returned a media URL for a different origin.".to_owned());
    }
    Ok(resolved.to_string())
}

pub async fn probe_server(config: ServerConfig) -> Result<ServerProbe, String> {
    let base_url = normalized_base(&config.server_url)?;
    let http = build_http_client(&config)?;
    let response = http
        .get(format!("{base_url}/api/v1/openapi.json"))
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(|error| format!("Could not reach the Melodee server: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "The server answered with HTTP {}, but the Melodee API could not be read.",
            status.as_u16()
        ));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| "The server did not return a Melodee API document.".to_owned())?;
    let info = body.get("info").cloned().unwrap_or(Value::Null);
    let version = info
        .get("version")
        .and_then(Value::as_str)
        .unwrap_or("0.0.0")
        .to_owned();
    let title = info
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Melodee Native API")
        .to_owned();
    let supported = api_version_supported(&version);
    let message = if supported {
        None
    } else {
        Some(format!(
            "This server exposes API {version}. MeloJam requires Melodee API 1.17 or newer in the 1.x line."
        ))
    };
    Ok(ServerProbe {
        server_url: base_url,
        api_version: version,
        api_title: title,
        supported,
        message,
    })
}

fn api_version_parts(version: &str) -> (u32, u32) {
    let mut parts = version
        .split(|character: char| !character.is_ascii_digit())
        .filter(|part| !part.is_empty())
        .filter_map(|part| part.parse::<u32>().ok());
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

fn api_version_supported(version: &str) -> bool {
    let (major, minor) = api_version_parts(version);
    major == 1 && minor >= 17
}

pub fn native_playback_presence(capabilities: Option<&ServerCapabilities>) -> bool {
    capabilities
        .and_then(|capabilities| capabilities.native_playback_presence)
        .unwrap_or(false)
}

fn capabilities_support_webp_avatars(capabilities: Option<&ServerCapabilities>) -> bool {
    capabilities
        .and_then(|capabilities| capabilities.api_version.as_deref())
        .is_some_and(|version| {
            let (major, minor) = api_version_parts(version);
            major == 1 && minor >= 20
        })
}

fn format_byte_limit(bytes: usize) -> String {
    const MIB: usize = 1024 * 1024;
    if bytes >= MIB && bytes.is_multiple_of(MIB) {
        format!("{} MiB", bytes / MIB)
    } else if bytes >= MIB {
        format!("{:.1} MiB", bytes as f64 / MIB as f64)
    } else if bytes >= 1024 && bytes.is_multiple_of(1024) {
        format!("{} KiB", bytes / 1024)
    } else {
        format!("{bytes} bytes")
    }
}

pub fn decode_avatar_upload(
    bytes_base64: &str,
    media_type: &str,
    max_bytes: usize,
) -> Result<(Vec<u8>, String), String> {
    let media_type = normalize_avatar_media_type(media_type)?;
    let encoded = bytes_base64.trim();
    if encoded.len() > max_bytes.div_ceil(3).saturating_mul(4).saturating_add(8) {
        return Err(format!(
            "Avatars must be {} or smaller.",
            format_byte_limit(max_bytes)
        ));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| "The avatar image could not be decoded.".to_owned())?;
    validate_avatar_bytes(&bytes, max_bytes)?;
    Ok((bytes, media_type))
}

fn normalize_avatar_media_type(media_type: &str) -> Result<String, String> {
    let normalized = media_type.trim().to_ascii_lowercase();
    if !ALLOWED_AVATAR_MEDIA_TYPES.contains(&normalized.as_str()) {
        return Err("Avatars must be JPEG, PNG or WebP images.".to_owned());
    }
    Ok(normalized)
}

fn validate_avatar_bytes(bytes: &[u8], max_bytes: usize) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("Choose an avatar image to upload.".to_owned());
    }
    if bytes.len() > max_bytes {
        return Err(format!(
            "Avatars must be {} or smaller.",
            format_byte_limit(max_bytes)
        ));
    }
    Ok(())
}

pub async fn fetch_capabilities(
    http: &Client,
    base_url: &str,
    token: &str,
) -> Result<ServerCapabilities, ApiError> {
    let response = http
        .get(format!("{base_url}/api/v1/capabilities"))
        .bearer_auth(token)
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .map_err(ApiError::Transport)?;
    let status = response.status();
    let body: Value = response.json().await.unwrap_or(Value::Null);
    if status == StatusCode::UNAUTHORIZED {
        return Err(ApiError::Unauthorized);
    }
    if !status.is_success() {
        return Err(ApiError::Rejected {
            status: status.as_u16(),
            message: extract_error_message(&body, status),
        });
    }
    serde_json::from_value::<ServerCapabilities>(body)
        .map_err(|error| ApiError::Other(format!("unexpected capabilities response: {error}")))
}

async fn profile_avatar_response(response: reqwest::Response) -> Result<ApiResponse, ApiError> {
    let status = response.status();
    let text = response.text().await.map_err(ApiError::Transport)?;
    let data = if text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str::<Value>(&text).unwrap_or_else(|_| json!({ "raw": text }))
    };
    Ok(ApiResponse {
        status: status.as_u16(),
        data,
    })
}

#[cfg(test)]
mod tests {
    use super::{
        api_version_supported, capabilities_support_webp_avatars, decode_avatar_upload,
        fetch_account, max_avatar_bytes_for, native_playback_presence, normalized_base,
        read_body_limited, resolve_media_url, validate_api_path, ApiError, SessionStore,
    };
    use crate::models::ServerCapabilities;
    use crate::store::Store;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::path::Path;
    use std::sync::Arc;
    use std::thread::JoinHandle;

    fn spawn_once(response: String) -> (String, JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 1024];
            while !request.windows(4).any(|window| window == b"\r\n\r\n") {
                let read = stream.read(&mut chunk).unwrap();
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&chunk[..read]);
            }
            let _ = stream.write_all(response.as_bytes());
        });
        (base, handle)
    }

    fn json_response(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[tokio::test]
    async fn account_401_is_typed_as_unauthorized() {
        let (base, handle) = spawn_once(json_response(
            "401 Unauthorized",
            r#"{"error":{"code":"unauthorized","message":"expired"}}"#,
        ));
        let client = reqwest::Client::builder().build().unwrap();
        let error = fetch_account(&client, &base, "token").await.unwrap_err();
        assert!(matches!(error, ApiError::Unauthorized));
        handle.join().unwrap();
    }

    #[tokio::test]
    async fn account_403_preserves_status_and_server_message() {
        let (base, handle) = spawn_once(json_response(
            "403 Forbidden",
            r#"{"error":{"code":"credential_forbidden","message":"this credential type is not permitted for the requested route"}}"#,
        ));
        let client = reqwest::Client::builder().build().unwrap();
        match fetch_account(&client, &base, "token").await.unwrap_err() {
            ApiError::Rejected { status, message } => {
                assert_eq!(status, 403);
                assert!(message.contains("credential type"));
            }
            other => panic!("unexpected error: {other}"),
        }
        handle.join().unwrap();
    }

    #[tokio::test]
    async fn account_500_with_401_text_is_rejected_not_unauthorized() {
        let (base, handle) = spawn_once(json_response(
            "500 Internal Server Error",
            r#"{"error":{"message":"upstream returned 401"}}"#,
        ));
        let client = reqwest::Client::builder().build().unwrap();
        match fetch_account(&client, &base, "token").await.unwrap_err() {
            ApiError::Rejected { status, message } => {
                assert_eq!(status, 500);
                assert_eq!(message, "upstream returned 401");
            }
            other => panic!("unexpected error: {other}"),
        }
        handle.join().unwrap();
    }

    #[tokio::test]
    async fn api_request_without_session_requires_sign_in() {
        let store = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        let session = SessionStore::new(store);
        let error = session
            .api_request("GET", "/api/v1/tracks", None, None)
            .await
            .unwrap_err();
        assert_eq!(error.to_string(), "Sign in to your Melodee server first.");
    }

    #[test]
    fn normalizes_server_origins() {
        assert_eq!(
            normalized_base("https://music.example.com/").unwrap(),
            "https://music.example.com"
        );
        assert_eq!(
            normalized_base("music.example.com").unwrap(),
            "https://music.example.com"
        );
        assert_eq!(
            normalized_base("https://music.example.com:8443").unwrap(),
            "https://music.example.com:8443"
        );
        assert_eq!(
            normalized_base("http://localhost:8080").unwrap(),
            "http://localhost:8080"
        );
        assert_eq!(
            normalized_base("http://music.localhost:8443").unwrap(),
            "http://music.localhost:8443"
        );
    }

    #[test]
    fn rejects_unsafe_or_malformed_origins() {
        assert!(normalized_base("").is_err());
        assert!(normalized_base("http://music.example.com").is_err());
        assert!(normalized_base("ftp://music.example.com").is_err());
        assert!(normalized_base("https://music.example.com/api/v1").is_err());
        assert!(normalized_base("not a url").is_err());
    }

    #[test]
    fn validates_native_api_paths() {
        for path in [
            "/api/v1/tracks/abc",
            "/api/v1/search?q=love&limit=20",
            "/api/v1/search?q=AC%2FDC&type=all&limit=50",
            "/api/v1/search?q=...Baby+One+More+Time&limit=20",
            "/api/v1/stats/listening?fromMillis=1&toMillis=2&timezone=America%2FChicago&limit=10",
            "/api/v1/plays",
            "/api/v1/playback/presence",
            "/api/v1/playlists/abc/entries",
            "/api/v1/playlists/definitions?view=mine&state=inactive",
            "/api/v1/playlists/abc/metadata",
            "/api/v1/playlists/abc/evaluations",
            "/api/v1/playlist-evaluations/abc?pageSize=100",
            "/api/v1/mql/fields",
            "/api/v1/mql/validate",
        ] {
            assert!(
                validate_api_path("GET", path).is_ok(),
                "expected valid: {path}"
            );
        }
        assert!(validate_api_path("POST", "/api/v1/plays").is_ok());
        assert!(validate_api_path("PUT", "/api/v1/playback/presence").is_ok());
        assert!(validate_api_path("DELETE", "/api/v1/playback/presence").is_ok());
        assert!(validate_api_path("PATCH", "/api/v1/playlists/abc").is_ok());
        assert!(validate_api_path("DELETE", "/api/v1/playlists/abc").is_ok());
    }

    #[test]
    fn rejects_unsafe_api_paths() {
        for path in [
            "",
            "/api/v2/tracks",
            "api/v1/tracks",
            "/api/v1/tracks/../admin",
            "/api/v1/%2e%2e/admin",
            "/api/v1/%2E%2E/admin",
            "/api/v1/tracks/%2fadmin",
            "/api/v1/tracks/%2Fadmin",
            "/api/v1/tracks/%5cadmin",
            "/api/v1/tracks/%5Cadmin",
            "/api/v1/tracks/\\admin",
            "/api/v1/tracks/a b",
            "/api/v1/tracks/a\n",
            "//evil.com/api/v1/tracks",
            "https://evil.com/api/v1/tracks",
            "/api/v1//admin",
            "/api/v1/Admin/users",
            "/api/v1/admin",
            "/api/v1/admin/users",
        ] {
            assert!(
                validate_api_path("GET", path).is_err(),
                "expected reject: {path}"
            );
        }
        for method in ["TRACE", "CONNECT", "OPTIONS", ""] {
            assert!(
                validate_api_path(method, "/api/v1/tracks").is_err(),
                "expected invalid method: {method}"
            );
        }
        assert!(validate_api_path("GET", "/api/v1/tracks").is_ok());
    }

    #[test]
    fn requires_the_native_api_major_version() {
        assert!(api_version_supported("1.17.0"));
        assert!(api_version_supported("1.17.2"));
        assert!(api_version_supported("1.18.0"));
        assert!(api_version_supported("1.20.2"));
        assert!(!api_version_supported("1.16.9"));
        assert!(!api_version_supported("2.0.0"));
        assert!(!api_version_supported("0.9.0"));
    }

    #[test]
    fn uses_the_advertised_artwork_limit_with_a_fallback() {
        assert_eq!(max_avatar_bytes_for(None), 50 * 1024 * 1024);
        let capabilities = ServerCapabilities {
            max_artwork_bytes: Some(20 * 1024 * 1024),
            ..ServerCapabilities::default()
        };
        assert_eq!(max_avatar_bytes_for(Some(&capabilities)), 20 * 1024 * 1024);
        let zero = ServerCapabilities {
            max_artwork_bytes: Some(0),
            ..ServerCapabilities::default()
        };
        assert_eq!(max_avatar_bytes_for(Some(&zero)), 50 * 1024 * 1024);
        let parsed: ServerCapabilities = serde_json::from_value(serde_json::json!({
            "apiVersion": "1.17.0",
            "serverVersion": "1.17.0",
            "maxArtworkBytes": 1048576,
            "accountAvatar": true
        }))
        .unwrap();
        assert_eq!(parsed.max_artwork_bytes, Some(1048576));
        assert_eq!(parsed.api_version.as_deref(), Some("1.17.0"));
        assert_eq!(parsed.native_playback_presence, None);
        assert_eq!(parsed.playlist_list_counts, None);
        assert!(!capabilities_support_webp_avatars(Some(&parsed)));

        let latest: ServerCapabilities = serde_json::from_value(serde_json::json!({
            "apiVersion": "1.20.2",
            "serverVersion": "1.20.2",
            "nativePlaybackPresence": true,
            "playlistListCounts": true
        }))
        .unwrap();
        assert_eq!(latest.native_playback_presence, Some(true));
        assert_eq!(latest.playlist_list_counts, Some(true));
        assert!(native_playback_presence(Some(&latest)));
        assert!(!native_playback_presence(Some(&parsed)));
        assert!(!native_playback_presence(None));
        assert!(capabilities_support_webp_avatars(Some(&latest)));
    }

    #[test]
    fn validates_avatar_uploads_before_sending() {
        let ten_mib = 10 * 1024 * 1024;
        assert!(decode_avatar_upload("not-base64", "image/png", ten_mib).is_err());
        assert!(decode_avatar_upload("", "image/png", ten_mib).is_err());
        assert!(decode_avatar_upload("aGVsbG8=", "image/gif", ten_mib).is_err());
        let (bytes, media_type) = decode_avatar_upload("aGVsbG8=", "IMAGE/PNG", ten_mib).unwrap();
        assert_eq!(bytes, b"hello");
        assert_eq!(media_type, "image/png");
        let (_, media_type) = decode_avatar_upload("aGVsbG8=", "image/webp", ten_mib)
            .expect("WebP is a known image type");
        assert_eq!(media_type, "image/webp");
        let oversized = "a".repeat(14 * 1024 * 1024);
        assert!(decode_avatar_upload(&oversized, "image/jpeg", ten_mib).is_err());
        assert!(decode_avatar_upload(&oversized, "image/jpeg", 50 * 1024 * 1024).is_ok());
    }

    #[test]
    fn media_urls_must_stay_on_the_server_origin() {
        let base = "https://music.example.com";
        assert_eq!(
            resolve_media_url(base, "/api/v1/tracks/abc/stream").unwrap(),
            "https://music.example.com/api/v1/tracks/abc/stream"
        );
        assert_eq!(
            resolve_media_url(base, "https://music.example.com/api/v1/tracks/abc/stream").unwrap(),
            "https://music.example.com/api/v1/tracks/abc/stream"
        );
        assert!(resolve_media_url(base, "https://elsewhere.example/stream").is_err());
        assert!(resolve_media_url(base, "http://music.example.com/stream").is_err());
    }

    async fn limited_body_for(response: String, limit: usize) -> Result<Vec<u8>, String> {
        let (base, handle) = spawn_once(response);
        let client = reqwest::Client::builder().build().unwrap();
        let response = client.get(&base).send().await.unwrap();
        let result = read_body_limited(response, limit, "Artwork").await;
        handle.join().unwrap();
        result
    }

    #[tokio::test]
    async fn read_body_limited_enforces_declared_content_length() {
        let body = "x".repeat(100);
        let declared = format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        assert!(limited_body_for(declared.clone(), 10).await.is_err());
        assert_eq!(limited_body_for(declared, 100).await.unwrap().len(), 100);
    }

    #[tokio::test]
    async fn read_body_limited_enforces_the_limit_without_content_length() {
        let body = "x".repeat(100);
        let streamed = format!("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{body}");
        assert!(limited_body_for(streamed.clone(), 10).await.is_err());
        assert_eq!(limited_body_for(streamed, 100).await.unwrap().len(), 100);
    }
}
