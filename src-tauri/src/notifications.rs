use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::art::ArtService;
use crate::models::QueueTrack;
use crate::store::Store;

const NOTIFICATION_SETTINGS_KEY: &str = "notifications.settings";
const APP_ICON_FILE_NAME: &str = "melojam-notification.png";
const ARTWORK_WAIT: Duration = Duration::from_millis(1500);

/// The MeloJam app mark embedded for the Linux freedesktop `app_icon` hint.
const APP_ICON_PNG: &[u8] = include_bytes!("../../public/logo.png");

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NotificationMode {
    #[default]
    BackgroundOnly,
    Always,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSettings {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub mode: NotificationMode,
}

impl Default for NotificationSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            mode: NotificationMode::BackgroundOnly,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NotificationPayload {
    pub title: String,
    pub body: String,
    pub artwork_path: Option<PathBuf>,
    pub app_icon_path: Option<PathBuf>,
}

pub trait NotificationSender: Send + Sync {
    fn send(&self, payload: &NotificationPayload) -> Result<(), String>;
}

pub fn should_notify(settings: &NotificationSettings, focused: bool) -> bool {
    settings.enabled && (settings.mode == NotificationMode::Always || !focused)
}

pub fn build_notification_payload(
    track: &QueueTrack,
    artwork_path: Option<PathBuf>,
    app_icon_path: Option<PathBuf>,
) -> NotificationPayload {
    let title = track.title.trim();
    let title = if title.is_empty() {
        "Now playing"
    } else {
        title
    }
    .to_owned();
    let artist = track
        .artist_name
        .as_deref()
        .or(track.release_artist_name.as_deref())
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let release = track
        .release_title
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let body = match (artist, release) {
        (Some(artist), Some(release)) => format!("{artist} · {release}"),
        (Some(artist), None) => artist.to_owned(),
        (None, Some(release)) => release.to_owned(),
        (None, None) => "Melodee".to_owned(),
    };
    NotificationPayload {
        title,
        body,
        artwork_path,
        app_icon_path,
    }
}

/// Copy the embedded app mark into a stable local path so freedesktop
/// notification servers can display it as the application icon.
pub fn prepare_app_icon(data_dir: &Path) -> Option<PathBuf> {
    let directory = data_dir.join("notifications");
    if let Err(error) = fs::create_dir_all(&directory) {
        eprintln!("warning: could not prepare the notification icon directory: {error}");
    }
    let path = directory.join(APP_ICON_FILE_NAME);
    if !path.is_file() && fs::write(&path, APP_ICON_PNG).is_err() {
        eprintln!("warning: could not write the notification app icon");
        return None;
    }
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

pub struct NotificationService {
    store: Arc<Store>,
    art: Option<Arc<ArtService>>,
    app: Option<AppHandle>,
    sender: Arc<dyn NotificationSender>,
    app_icon_path: Option<PathBuf>,
    last_notified: Mutex<Option<String>>,
}

impl NotificationService {
    pub fn new(
        store: Arc<Store>,
        art: Option<Arc<ArtService>>,
        app: Option<AppHandle>,
        app_icon_path: Option<PathBuf>,
        app_identifier: String,
    ) -> Self {
        let sender: Arc<dyn NotificationSender> =
            Arc::new(PlatformNotificationSender::new(app_identifier));
        Self::with_sender(store, art, app, app_icon_path, sender)
    }

    pub(crate) fn with_sender(
        store: Arc<Store>,
        art: Option<Arc<ArtService>>,
        app: Option<AppHandle>,
        app_icon_path: Option<PathBuf>,
        sender: Arc<dyn NotificationSender>,
    ) -> Self {
        Self {
            store,
            art,
            app,
            sender,
            app_icon_path,
            last_notified: Mutex::new(None),
        }
    }

    pub fn settings(&self) -> NotificationSettings {
        self.store
            .get_setting(NOTIFICATION_SETTINGS_KEY)
            .ok()
            .flatten()
            .and_then(|raw| serde_json::from_str::<NotificationSettings>(&raw).ok())
            .unwrap_or_default()
    }

    pub fn update_settings(
        &self,
        settings: NotificationSettings,
    ) -> Result<NotificationSettings, String> {
        let encoded = serde_json::to_string(&settings)
            .map_err(|error| format!("Could not encode notification settings: {error}"))?;
        self.store
            .set_setting(NOTIFICATION_SETTINGS_KEY, &encoded)
            .map_err(|error| format!("Could not save notification settings: {error}"))?;
        Ok(settings)
    }

    fn window_focused(&self) -> bool {
        self.app
            .as_ref()
            .and_then(|app| app.get_webview_window("main"))
            .and_then(|window| window.is_focused().ok())
            .unwrap_or(false)
    }

    async fn resolve_artwork(&self, track: &QueueTrack) -> Option<PathBuf> {
        let art = self.art.as_ref()?;
        match tokio::time::timeout(ARTWORK_WAIT, art.notification_artwork_path(track)).await {
            Ok(Ok(path)) => Some(path),
            Ok(Err(error)) => {
                eprintln!("warning: notification artwork unavailable: {error}");
                None
            }
            Err(_) => {
                eprintln!("warning: notification artwork timed out");
                None
            }
        }
    }

    async fn deliver(&self, payload: NotificationPayload) -> Result<(), String> {
        let sender = self.sender.clone();
        tokio::task::spawn_blocking(move || sender.send(&payload))
            .await
            .map_err(|error| format!("Notification task failed: {error}"))?
    }

    /// Show a native notification for a track that has actually started
    /// playing. Duplicate starts for the same queue occurrence are suppressed.
    pub async fn notify_track_started(
        &self,
        occurrence_id: &str,
        track: &QueueTrack,
    ) -> Result<(), String> {
        let settings = self.settings();
        if !should_notify(&settings, self.window_focused()) {
            return Ok(());
        }
        {
            let mut last = self
                .last_notified
                .lock()
                .expect("notification lock poisoned");
            if last.as_deref() == Some(occurrence_id) {
                return Ok(());
            }
            *last = Some(occurrence_id.to_owned());
        }
        let artwork_path = self.resolve_artwork(track).await;
        let payload = build_notification_payload(track, artwork_path, self.app_icon_path.clone());
        self.deliver(payload).await
    }

    /// Warm the notification artwork cache for a prefetched next track without
    /// blocking playback.
    pub async fn prefetch_artwork(&self, track: &QueueTrack) {
        if !self.settings().enabled {
            return;
        }
        let Some(art) = self.art.as_ref() else {
            return;
        };
        let _ = tokio::time::timeout(ARTWORK_WAIT, art.notification_artwork_path(track)).await;
    }

    /// Send a test notification. When a track is supplied, its cached cover is
    /// included so users can verify desktop artwork rendering from Settings.
    pub async fn send_test(&self, track: Option<&QueueTrack>) -> Result<(), String> {
        let payload = if let Some(track) = track {
            let artwork = self.resolve_artwork(track).await;
            build_notification_payload(track, artwork, self.app_icon_path.clone())
        } else {
            NotificationPayload {
                title: "MeloJam notifications are ready".to_owned(),
                body: "You will be notified when a new track starts playing.".to_owned(),
                artwork_path: None,
                app_icon_path: self.app_icon_path.clone(),
            }
        };
        self.deliver(payload).await
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use std::collections::HashMap;
    use zbus::Connection;
    use zbus::Variant;

    const DESTINATION: &str = "org.freedesktop.Notifications";
    const OBJECT_PATH: &str = "/org/freedesktop/Notifications";
    const INTERFACE: &str = "org.freedesktop.Notifications";

    pub struct PlatformNotificationSender {
        connection: Mutex<Option<Connection>>,
    }

    impl PlatformNotificationSender {
        pub fn new(_app_identifier: String) -> Self {
            Self {
                connection: Mutex::new(None),
            }
        }

        fn connection_for(&self) -> Result<Connection, String> {
            if let Some(connection) = self
                .connection
                .lock()
                .map_err(|_| "Notification connection lock was poisoned.".to_owned())?
                .clone()
            {
                return Ok(connection);
            }
            let connection = connect()?;
            *self
                .connection
                .lock()
                .map_err(|_| "Notification connection lock was poisoned.".to_owned())? =
                Some(connection.clone());
            Ok(connection)
        }
    }

    fn file_uri(path: &Path) -> Option<String> {
        url::Url::from_file_path(path)
            .ok()
            .map(|url| url.to_string())
    }

    pub(super) fn hint_pairs(
        payload: &NotificationPayload,
        include_artwork: bool,
    ) -> Vec<(&'static str, String)> {
        let mut hints = Vec::new();
        if include_artwork {
            if let Some(path) = payload.artwork_path.as_deref() {
                if let Some(uri) = file_uri(path) {
                    hints.push(("image-path", uri));
                }
            }
        }
        hints
    }

    async fn send_once(
        connection: &Connection,
        payload: &NotificationPayload,
        include_artwork: bool,
    ) -> Result<(), String> {
        let app_icon = payload
            .app_icon_path
            .as_deref()
            .and_then(file_uri)
            .unwrap_or_else(|| "audio-x-generic".to_owned());
        let hint_pairs = hint_pairs(payload, include_artwork);
        let hints: HashMap<&str, Variant<'_>> = hint_pairs
            .iter()
            .map(|(key, value)| (*key, Variant::from(value.as_str())))
            .collect();
        let actions: Vec<&str> = Vec::new();
        let body = (
            "MeloJam",
            0u32,
            app_icon.as_str(),
            payload.title.as_str(),
            payload.body.as_str(),
            actions,
            hints,
            -1i32,
        );
        connection
            .call_method(
                Some(DESTINATION),
                OBJECT_PATH,
                Some(INTERFACE),
                "Notify",
                &body,
            )
            .await
            .map_err(|error| format!("Could not send the desktop notification: {error}"))?;
        Ok(())
    }

    async fn deliver_on_connection(
        connection: &Connection,
        payload: &NotificationPayload,
    ) -> Result<(), String> {
        match send_once(connection, payload, true).await {
            Ok(()) => Ok(()),
            Err(error) if payload.artwork_path.is_some() => {
                // A daemon that rejects the image hint still gets the metadata
                // notification with the app icon.
                if send_once(connection, payload, false).await.is_ok() {
                    Ok(())
                } else {
                    Err(error)
                }
            }
            Err(error) => Err(error),
        }
    }

    fn connect() -> Result<Connection, String> {
        zbus::block_on(Connection::session()).map_err(|error| {
            format!("Could not connect to the desktop notification service: {error}")
        })
    }

    impl NotificationSender for PlatformNotificationSender {
        fn send(&self, payload: &NotificationPayload) -> Result<(), String> {
            let connection = self.connection_for()?;
            let first = zbus::block_on(deliver_on_connection(&connection, payload));
            if first.is_ok() {
                return Ok(());
            }
            // The long-lived session connection may have gone away (for example
            // after a desktop session restart). Reconnect once before giving up.
            *self
                .connection
                .lock()
                .map_err(|_| "Notification connection lock was poisoned.".to_owned())? = None;
            let connection = connect()?;
            let result = zbus::block_on(deliver_on_connection(&connection, payload));
            *self
                .connection
                .lock()
                .map_err(|_| "Notification connection lock was poisoned.".to_owned())? =
                Some(connection);
            result
        }
    }
}

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod platform {
    use super::*;

    pub struct PlatformNotificationSender {
        app_identifier: String,
    }

    impl PlatformNotificationSender {
        pub fn new(app_identifier: String) -> Self {
            Self { app_identifier }
        }
    }

    impl NotificationSender for PlatformNotificationSender {
        fn send(&self, payload: &NotificationPayload) -> Result<(), String> {
            let mut notification = notify_rust::Notification::new();
            notification
                .appname("MeloJam")
                .summary(&payload.title)
                .body(&payload.body);
            if let Some(icon) = payload.app_icon_path.as_deref() {
                let icon = icon.to_string_lossy().into_owned();
                notification.icon(&icon);
            } else {
                notification.auto_icon();
            }
            if let Some(artwork) = payload.artwork_path.as_deref() {
                let artwork = artwork.to_string_lossy().into_owned();
                notification.image_path(&artwork);
            }
            #[cfg(target_os = "macos")]
            {
                let _ = notify_rust::set_application(if tauri::is_dev() {
                    "com.apple.Terminal"
                } else {
                    &self.app_identifier
                });
            }
            #[cfg(target_os = "windows")]
            {
                if !tauri::is_dev() {
                    notification.app_id(&self.app_identifier);
                }
            }
            notification
                .show()
                .map(|_| ())
                .map_err(|error| format!("Could not send the desktop notification: {error}"))
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
mod platform {
    use super::*;

    pub struct PlatformNotificationSender;

    impl PlatformNotificationSender {
        pub fn new(_app_identifier: String) -> Self {
            Self
        }
    }

    impl NotificationSender for PlatformNotificationSender {
        fn send(&self, _payload: &NotificationPayload) -> Result<(), String> {
            Err("Desktop notifications are not supported on this platform.".to_owned())
        }
    }
}

use platform::PlatformNotificationSender;

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    struct FakeSender {
        payloads: Mutex<Vec<NotificationPayload>>,
    }

    impl FakeSender {
        fn new() -> Self {
            Self {
                payloads: Mutex::new(Vec::new()),
            }
        }

        fn payloads(&self) -> Vec<NotificationPayload> {
            self.payloads.lock().unwrap().clone()
        }
    }

    impl NotificationSender for FakeSender {
        fn send(&self, payload: &NotificationPayload) -> Result<(), String> {
            self.payloads.lock().unwrap().push(payload.clone());
            Ok(())
        }
    }

    fn track() -> QueueTrack {
        QueueTrack {
            id: "track-1".to_owned(),
            title: "A Song".to_owned(),
            artist_id: None,
            artist_name: Some("An Artist".to_owned()),
            release_artist_id: None,
            release_artist_name: None,
            release_id: Some("release-1".to_owned()),
            release_title: Some("An Album".to_owned()),
            release_year: Some(1999),
            duration_ms: Some(120_000),
            available: Some(true),
        }
    }

    #[test]
    fn formats_notification_payload_with_fallbacks() {
        let payload = build_notification_payload(&track(), None, None);
        assert_eq!(payload.title, "A Song");
        assert_eq!(payload.body, "An Artist · An Album");
        let bare = QueueTrack {
            id: "track-2".to_owned(),
            title: " ".to_owned(),
            artist_id: None,
            artist_name: None,
            release_artist_id: None,
            release_artist_name: None,
            release_id: None,
            release_title: None,
            release_year: None,
            duration_ms: None,
            available: None,
        };
        let payload = build_notification_payload(&bare, None, None);
        assert_eq!(payload.title, "Now playing");
        assert_eq!(payload.body, "Melodee");
    }

    #[test]
    fn applies_enabled_and_background_only_policy() {
        assert!(!should_notify(&NotificationSettings::default(), false));
        let background_only = NotificationSettings {
            enabled: true,
            mode: NotificationMode::BackgroundOnly,
        };
        assert!(should_notify(&background_only, false));
        assert!(!should_notify(&background_only, true));
        let always = NotificationSettings {
            enabled: true,
            mode: NotificationMode::Always,
        };
        assert!(should_notify(&always, true));
    }

    #[test]
    fn persists_and_normalizes_notification_settings() {
        let store = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        let sender = Arc::new(FakeSender::new());
        let service = NotificationService::with_sender(store, None, None, None, sender);
        assert_eq!(service.settings(), NotificationSettings::default());
        let updated = service
            .update_settings(NotificationSettings {
                enabled: true,
                mode: NotificationMode::Always,
            })
            .unwrap();
        assert_eq!(service.settings(), updated);
    }

    #[tokio::test]
    async fn notifies_once_per_track_occurrence_and_respects_disabled() {
        let store = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        let fake = Arc::new(FakeSender::new());
        let service =
            NotificationService::with_sender(store.clone(), None, None, None, fake.clone());
        service
            .notify_track_started("occ-1", &track())
            .await
            .unwrap();
        assert!(fake.payloads().is_empty());

        service
            .update_settings(NotificationSettings {
                enabled: true,
                mode: NotificationMode::BackgroundOnly,
            })
            .unwrap();
        service
            .notify_track_started("occ-1", &track())
            .await
            .unwrap();
        service
            .notify_track_started("occ-1", &track())
            .await
            .unwrap();
        assert_eq!(fake.payloads().len(), 1);
        service
            .notify_track_started("occ-2", &track())
            .await
            .unwrap();
        assert_eq!(fake.payloads().len(), 2);
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires a live desktop notification service"]
    fn sends_notification_against_live_session_bus() {
        use super::platform::PlatformNotificationSender;
        use uuid::Uuid;
        let dir = std::env::temp_dir().join(format!("melojam-notify-test-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let app_icon = prepare_app_icon(&dir).expect("app icon");
        let artwork = dir.join("artwork.png");
        std::fs::copy(
            env!("CARGO_MANIFEST_DIR").to_owned() + "/../public/logo.png",
            &artwork,
        )
        .unwrap();
        let sender = PlatformNotificationSender::new("dev.melojam.player".to_owned());
        sender
            .send(&NotificationPayload {
                title: "MeloJam notification test".to_owned(),
                body: "Native desktop notifications are working.".to_owned(),
                artwork_path: Some(artwork),
                app_icon_path: Some(app_icon),
            })
            .expect("notification send");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_hints_include_artwork_file_uri() {
        use super::platform::hint_pairs;
        let payload = NotificationPayload {
            title: "Song".to_owned(),
            body: "Artist".to_owned(),
            artwork_path: Some(PathBuf::from("/tmp/cover image.jpg")),
            app_icon_path: Some(PathBuf::from("/tmp/app icon.png")),
        };
        let hints = hint_pairs(&payload, true);
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].0, "image-path");
        assert!(hints[0].1.starts_with("file:///tmp/cover"));
        assert!(hints[0].1.contains("cover%20image.jpg"));
        assert!(hint_pairs(&payload, false).is_empty());
    }
}
