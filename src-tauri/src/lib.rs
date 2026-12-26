mod api;
mod art;
mod legacy_sqlite;
mod media_session;
mod models;
mod notifications;
mod player;
mod presence;
mod store;

use std::sync::{Arc, Mutex};

use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::api::{decode_avatar_upload, probe_server as probe_server_impl, SessionStore};
use crate::art::ArtService;
use crate::media_session::{MediaCommand, MediaSession};
use crate::models::{
    ApiResponse, DevicePollResult, DevicePrompt, EnqueueRequest, PlayTracksRequest, PlayerQueue,
    PlayerSnapshot, QueueTrack, RepeatMode, ServerConfig, ServerProbe, SessionInfo,
};
use crate::notifications::{prepare_app_icon, NotificationService, NotificationSettings};
use crate::player::PlayerService;
use crate::store::Store;

struct Runtime {
    session: Arc<SessionStore>,
    art: Arc<ArtService>,
    notifications: Arc<NotificationService>,
    player: PlayerService,
}

const TRAY_ICON_PNG: &[u8] = include_bytes!("../icons/tray-icon.png");

fn show_main_window(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct TrayLabels {
    title: String,
    play_pause: &'static str,
    play_enabled: bool,
    previous_enabled: bool,
    next_enabled: bool,
}

fn tray_labels(snapshot: &PlayerSnapshot) -> TrayLabels {
    let title = match &snapshot.current_track {
        Some(track) => {
            let artist = track
                .artist_name
                .as_deref()
                .or(track.release_artist_name.as_deref());
            let text = match artist {
                Some(artist) => format!("{} — {artist}", track.title),
                None => track.title.clone(),
            };
            let mut characters = text.chars();
            let truncated: String = characters.by_ref().take(56).collect();
            if characters.next().is_some() {
                format!("{truncated}…")
            } else {
                truncated
            }
        }
        None => "Nothing playing".to_owned(),
    };
    let has_track = snapshot.current_track.is_some();
    TrayLabels {
        title,
        play_pause: if snapshot.is_playing { "Pause" } else { "Play" },
        play_enabled: has_track,
        previous_enabled: has_track && snapshot.can_go_previous,
        next_enabled: has_track && snapshot.can_go_next,
    }
}

struct TrayController {
    app: AppHandle,
    _tray: TrayIcon<tauri::Wry>,
    title: MenuItem<tauri::Wry>,
    play_pause: MenuItem<tauri::Wry>,
    previous: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
    last: Mutex<Option<TrayLabels>>,
}

impl TrayController {
    fn update(&self, snapshot: &PlayerSnapshot) {
        let labels = tray_labels(snapshot);
        {
            let Ok(mut last) = self.last.lock() else {
                return;
            };
            if last.as_ref() == Some(&labels) {
                return;
            }
            *last = Some(labels.clone());
        }
        let title = self.title.clone();
        let play_pause = self.play_pause.clone();
        let previous = self.previous.clone();
        let next = self.next.clone();
        let _ = self.app.run_on_main_thread(move || {
            let _ = title.set_text(&labels.title);
            let _ = play_pause.set_text(labels.play_pause);
            let _ = play_pause.set_enabled(labels.play_enabled);
            let _ = previous.set_enabled(labels.previous_enabled);
            let _ = next.set_enabled(labels.next_enabled);
        });
    }
}

fn show_mini_player_window(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("mini-player") {
        window.show().map_err(|error| error.to_string())?;
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    let window = WebviewWindowBuilder::new(app, "mini-player", WebviewUrl::App("mini.html".into()))
        .title("MeloJam Mini Player")
        .inner_size(380.0, 156.0)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .build()
        .map_err(|error| format!("the mini player window could not be created: {error}"))?;
    let app_handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            if let Some(window) = app_handle.get_webview_window("mini-player") {
                let _ = window.hide();
            }
        }
    });
    let _ = window.show();
    let _ = window.set_focus();
    Ok(())
}

fn setup_system_tray(app: &AppHandle) -> Result<Arc<TrayController>, String> {
    let decoded = image::load_from_memory(TRAY_ICON_PNG)
        .map_err(|error| format!("the embedded tray icon could not be decoded: {error}"))?;
    let rgba = decoded.into_rgba8();
    let (width, height) = rgba.dimensions();
    let tray_icon = tauri::image::Image::new_owned(rgba.into_raw(), width, height);

    let title = MenuItem::with_id(app, "tray-title", "Nothing playing", false, None::<&str>)
        .map_err(|error| format!("the tray title could not be created: {error}"))?;
    let play_pause = MenuItem::with_id(app, "tray-play-pause", "Play", false, None::<&str>)
        .map_err(|error| format!("the tray play control could not be created: {error}"))?;
    let previous = MenuItem::with_id(app, "tray-previous", "Previous", false, None::<&str>)
        .map_err(|error| format!("the tray previous control could not be created: {error}"))?;
    let next = MenuItem::with_id(app, "tray-next", "Next", false, None::<&str>)
        .map_err(|error| format!("the tray next control could not be created: {error}"))?;

    let menu = MenuBuilder::new(app)
        .item(&title)
        .item(&play_pause)
        .item(&previous)
        .item(&next)
        .separator()
        .text("tray-show", "Show MeloJam")
        .text("tray-mini", "Mini Player")
        .separator()
        .text("tray-quit", "Quit MeloJam")
        .build()
        .map_err(|error| format!("the tray menu could not be created: {error}"))?;
    let tray = TrayIconBuilder::with_id("melojam-tray")
        .icon(tray_icon)
        .menu(&menu)
        .tooltip("MeloJam")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-mini" => {
                if let Err(error) = show_mini_player_window(app) {
                    eprintln!("warning: {error}");
                }
            }
            "tray-play-pause" | "tray-previous" | "tray-next" => {
                let player = app.state::<Arc<Runtime>>().player.clone();
                let command = event.id().as_ref().to_owned();
                tauri::async_runtime::spawn(async move {
                    let result: Result<PlayerSnapshot, String> = match command.as_str() {
                        "tray-play-pause" => player.toggle().await,
                        "tray-previous" => player.previous().await,
                        "tray-next" => player.next().await,
                        _ => return,
                    };
                    if let Err(error) = result {
                        eprintln!("warning: tray playback command failed: {error}");
                    }
                });
            }
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .build(app)
        .map_err(|error| format!("the tray icon could not be created: {error}"))?;

    Ok(Arc::new(TrayController {
        app: app.clone(),
        _tray: tray,
        title,
        play_pause,
        previous,
        next,
        last: Mutex::new(None),
    }))
}

fn start_system_tray(app: &AppHandle) -> Option<Arc<TrayController>> {
    #[cfg(target_os = "linux")]
    {
        // libappindicator is loaded dynamically. If the desktop lacks it, keep the
        // app usable and surface the missing-tray condition in the log.
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| setup_system_tray(app))) {
            Ok(Ok(tray)) => Some(tray),
            Ok(Err(error)) => {
                eprintln!("warning: could not create the system tray icon: {error}");
                None
            }
            Err(_) => {
                eprintln!(
                    "warning: the system tray is unavailable on this desktop; continuing without it."
                );
                None
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        match setup_system_tray(app) {
            Ok(tray) => Some(tray),
            Err(error) => {
                eprintln!("warning: could not create the system tray icon: {error}");
                None
            }
        }
    }
}

#[tauri::command]
async fn probe_server(config: ServerConfig) -> Result<ServerProbe, String> {
    probe_server_impl(config).await
}

#[tauri::command]
async fn auth_begin(
    state: State<'_, Arc<Runtime>>,
    config: ServerConfig,
) -> Result<DevicePrompt, String> {
    state.session.start_device(config).await
}

#[tauri::command]
async fn auth_poll(state: State<'_, Arc<Runtime>>) -> Result<DevicePollResult, String> {
    let result = state.session.poll_device().await?;
    if result.status == "authorized" {
        if let Some(session) = &result.session {
            state.player.attach_account(&session.account.id).await;
        }
        let session = state.session.clone();
        tokio::spawn(async move {
            session.flush_outbox().await;
        });
    }
    Ok(result)
}

#[tauri::command]
fn auth_cancel(state: State<'_, Arc<Runtime>>) {
    state.session.cancel_device();
}

#[tauri::command]
async fn auth_restore(state: State<'_, Arc<Runtime>>) -> Result<Option<SessionInfo>, String> {
    let restored = state.session.restore().await?;
    if let Some(session) = &restored {
        state.player.attach_account(&session.account.id).await;
    } else {
        state.player.detach_account().await;
    }
    if restored.is_some() {
        let session = state.session.clone();
        tokio::spawn(async move {
            session.flush_outbox().await;
        });
    }
    Ok(restored)
}

#[tauri::command]
async fn auth_logout(state: State<'_, Arc<Runtime>>) -> Result<(), String> {
    state.player.detach_account().await;
    state.session.logout().await
}

#[tauri::command]
fn session_info(state: State<'_, Arc<Runtime>>) -> Option<SessionInfo> {
    state.session.info()
}

#[tauri::command]
fn last_server_config(state: State<'_, Arc<Runtime>>) -> Option<ServerConfig> {
    state.session.last_config()
}

#[tauri::command]
async fn api_request(
    state: State<'_, Arc<Runtime>>,
    method: String,
    path: String,
    body: Option<serde_json::Value>,
    idempotency_key: Option<String>,
) -> Result<ApiResponse, String> {
    state
        .session
        .api_request(&method, &path, body, idempotency_key.as_deref())
        .await
        .map_err(String::from)
}

#[tauri::command]
async fn profile_upload_avatar(
    state: State<'_, Arc<Runtime>>,
    bytes_base64: String,
    media_type: String,
) -> Result<ApiResponse, String> {
    let max_bytes = state.session.avatar_max_bytes();
    let (bytes, media_type) = decode_avatar_upload(&bytes_base64, &media_type, max_bytes)?;
    if media_type == "image/webp" && !state.session.supports_webp_avatars() {
        return Err("WebP avatars require Melodee API 1.20 or newer.".to_owned());
    }
    let response = state.session.upload_avatar(bytes, &media_type).await?;
    if response.status < 400 {
        state.art.clear_avatar_cache().await?;
    }
    Ok(response)
}

#[tauri::command]
async fn profile_delete_avatar(state: State<'_, Arc<Runtime>>) -> Result<ApiResponse, String> {
    let response = state.session.delete_avatar().await?;
    if response.status < 400 {
        state.art.clear_avatar_cache().await?;
    }
    Ok(response)
}

#[tauri::command]
async fn artwork_data_url(
    state: State<'_, Arc<Runtime>>,
    kind: String,
    id: String,
    size: Option<u32>,
) -> Result<String, String> {
    state
        .art
        .artwork_data_url(&kind, &id, size.unwrap_or(256))
        .await
}

#[tauri::command]
async fn avatar_data_url(
    state: State<'_, Arc<Runtime>>,
    revision: Option<i64>,
    size: Option<u32>,
) -> Result<String, String> {
    state
        .art
        .avatar_data_url(revision, size.unwrap_or(128))
        .await
}

#[tauri::command]
async fn clear_image_cache(state: State<'_, Arc<Runtime>>) -> Result<(), String> {
    state.art.clear_cache().await
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    let parsed = url::Url::parse(&url).map_err(|_| "That link is not valid.".to_owned())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only web links can be opened in the browser.".to_owned());
    }
    open::that(url).map_err(|error| format!("Could not open the browser: {error}"))
}

#[tauri::command]
fn notification_settings_get(state: State<'_, Arc<Runtime>>) -> NotificationSettings {
    state.notifications.settings()
}

#[tauri::command]
fn notification_settings_set(
    state: State<'_, Arc<Runtime>>,
    settings: NotificationSettings,
) -> Result<NotificationSettings, String> {
    state.notifications.update_settings(settings)
}

#[tauri::command]
async fn notification_send_test(
    state: State<'_, Arc<Runtime>>,
    track: Option<QueueTrack>,
) -> Result<(), String> {
    state.notifications.send_test(track.as_ref()).await
}

#[tauri::command]
async fn player_state(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    Ok(state.player.snapshot().await)
}

#[tauri::command]
async fn player_queue(state: State<'_, Arc<Runtime>>) -> Result<PlayerQueue, String> {
    Ok(state.player.queue().await)
}

#[tauri::command]
async fn player_play_tracks(
    state: State<'_, Arc<Runtime>>,
    request: PlayTracksRequest,
) -> Result<PlayerSnapshot, String> {
    state.player.play_tracks(request).await
}

#[tauri::command]
async fn player_enqueue(
    state: State<'_, Arc<Runtime>>,
    request: EnqueueRequest,
) -> Result<PlayerSnapshot, String> {
    state.player.enqueue(request).await
}

#[tauri::command]
async fn player_remove_entry(
    state: State<'_, Arc<Runtime>>,
    occurrence_id: String,
) -> Result<PlayerSnapshot, String> {
    state.player.remove_entry(&occurrence_id).await
}

#[tauri::command]
async fn player_move_entry(
    state: State<'_, Arc<Runtime>>,
    occurrence_id: String,
    offset: i64,
) -> Result<PlayerSnapshot, String> {
    state.player.move_entry(&occurrence_id, offset).await
}

#[tauri::command]
async fn player_clear_queue(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.clear_queue().await
}

#[tauri::command]
async fn player_play_index(
    state: State<'_, Arc<Runtime>>,
    index: usize,
) -> Result<PlayerSnapshot, String> {
    state.player.play_index(index).await
}

#[tauri::command]
async fn player_next(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.next().await
}

#[tauri::command]
async fn player_previous(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.previous().await
}

#[tauri::command]
async fn player_toggle(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.toggle().await
}

#[tauri::command]
async fn player_pause(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.pause().await
}

#[tauri::command]
async fn player_resume(state: State<'_, Arc<Runtime>>) -> Result<PlayerSnapshot, String> {
    state.player.resume().await
}

#[tauri::command]
async fn player_seek(
    state: State<'_, Arc<Runtime>>,
    position_ms: i64,
) -> Result<PlayerSnapshot, String> {
    state.player.seek(position_ms).await
}

#[tauri::command]
async fn player_set_volume(
    state: State<'_, Arc<Runtime>>,
    volume: f32,
) -> Result<PlayerSnapshot, String> {
    state.player.set_volume(volume).await
}

#[tauri::command]
async fn player_set_shuffle(
    state: State<'_, Arc<Runtime>>,
    shuffle: bool,
) -> Result<PlayerSnapshot, String> {
    state.player.set_shuffle(shuffle).await
}

#[tauri::command]
async fn player_set_repeat(
    state: State<'_, Arc<Runtime>>,
    repeat_mode: RepeatMode,
) -> Result<PlayerSnapshot, String> {
    state.player.set_repeat(repeat_mode).await
}

#[tauri::command]
async fn player_set_autoplay(
    state: State<'_, Arc<Runtime>>,
    enabled: bool,
) -> Result<PlayerSnapshot, String> {
    state.player.set_autoplay(enabled).await
}

#[tauri::command]
fn show_mini_player(app: AppHandle) -> Result<(), String> {
    show_mini_player_window(&app)
}

#[tauri::command]
fn decentdb_version() -> &'static str {
    decentdb::version()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let store = Arc::new(Store::open_with_legacy(
                &data_dir.join("melojam.ddb"),
                &data_dir.join("melojam.sqlite3"),
            )?);
            let session = Arc::new(SessionStore::new(store.clone()));
            let art = Arc::new(ArtService::new(
                session.clone(),
                data_dir.join("artwork-cache"),
            ));
            let app_icon_path = prepare_app_icon(&data_dir);
            let notifications = Arc::new(NotificationService::new(
                store.clone(),
                Some(art.clone()),
                Some(app.handle().clone()),
                app_icon_path,
                app.config().identifier.clone(),
            ));
            let player = PlayerService::with_app(
                store,
                session.clone(),
                data_dir.join("playback-cache"),
                Some(app.handle().clone()),
                Some(notifications.clone()),
            );
            let tray_player = player.clone();
            let media_app = app.handle().clone();
            let media_player = player.clone();
            let media_command_handler = Arc::new(move |command: MediaCommand| {
                let player = media_player.clone();
                let app = media_app.clone();
                tauri::async_runtime::spawn(async move {
                    let result: Result<(), String> = match command {
                        MediaCommand::Play => player.resume().await.map(|_| ()),
                        MediaCommand::Pause => player.pause().await.map(|_| ()),
                        MediaCommand::Toggle => player.toggle().await.map(|_| ()),
                        MediaCommand::Next => player.next().await.map(|_| ()),
                        MediaCommand::Previous => player.previous().await.map(|_| ()),
                        MediaCommand::Stop => player.pause().await.map(|_| ()),
                        MediaCommand::SeekByMs(delta) => {
                            let snapshot = player.snapshot().await;
                            player
                                .seek(snapshot.position_ms.saturating_add(delta))
                                .await
                                .map(|_| ())
                        }
                        MediaCommand::SetPositionMs(position) => {
                            player.seek(position).await.map(|_| ())
                        }
                        MediaCommand::SetVolume(volume) => {
                            player.set_volume(volume).await.map(|_| ())
                        }
                        MediaCommand::SetShuffle(shuffle) => {
                            player.set_shuffle(shuffle).await.map(|_| ())
                        }
                        MediaCommand::Raise => {
                            show_main_window(&app);
                            Ok(())
                        }
                    };
                    if let Err(error) = result {
                        eprintln!("warning: media control command failed: {error}");
                    }
                });
            });
            match MediaSession::start(
                media_command_handler,
                Some(app.handle().clone()),
                Some(art.clone()),
            ) {
                Ok(media_session) => player.attach_media_session(media_session),
                Err(error) => {
                    eprintln!("warning: could not initialise OS media controls: {error}");
                }
            }
            app.manage(Arc::new(Runtime {
                session,
                art,
                notifications,
                player,
            }));
            if let Some(tray) = start_system_tray(app.handle()) {
                let tray_for_listener = tray.clone();
                tray_player.attach_state_listener(Arc::new(move |snapshot| {
                    tray_for_listener.update(snapshot);
                }));
                tauri::async_runtime::spawn(async move {
                    let snapshot = tray_player.snapshot().await;
                    tray.update(&snapshot);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            probe_server,
            auth_begin,
            auth_poll,
            auth_cancel,
            auth_restore,
            auth_logout,
            session_info,
            last_server_config,
            api_request,
            profile_upload_avatar,
            profile_delete_avatar,
            artwork_data_url,
            avatar_data_url,
            clear_image_cache,
            open_external,
            notification_settings_get,
            notification_settings_set,
            notification_send_test,
            player_state,
            player_queue,
            player_play_tracks,
            player_enqueue,
            player_remove_entry,
            player_move_entry,
            player_clear_queue,
            player_play_index,
            player_next,
            player_previous,
            player_toggle,
            player_pause,
            player_resume,
            player_seek,
            player_set_volume,
            player_set_shuffle,
            player_set_repeat,
            player_set_autoplay,
            show_mini_player,
            decentdb_version,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeloJam");
}

#[cfg(test)]
mod tests {
    use super::{tray_labels, TRAY_ICON_PNG};
    use crate::models::{PlayerSnapshot, QueueTrack, RepeatMode};

    fn snapshot(
        track: Option<&str>,
        is_playing: bool,
        can_next: bool,
        can_previous: bool,
    ) -> PlayerSnapshot {
        PlayerSnapshot {
            status: if is_playing { "playing" } else { "paused" }.to_owned(),
            is_playing,
            current_occurrence_id: track.map(|_| "occurrence".to_owned()),
            current_track: track.map(|title| QueueTrack {
                id: "track".to_owned(),
                title: title.to_owned(),
                artist_id: None,
                artist_name: Some("An artist".to_owned()),
                release_artist_id: None,
                release_artist_name: None,
                release_id: None,
                release_title: None,
                release_year: None,
                duration_ms: Some(100_000),
                available: Some(true),
            }),
            queue_revision: 1,
            queue_length: usize::from(track.is_some()),
            queue_position: track.map(|_| 0),
            shuffle: false,
            repeat_mode: RepeatMode::Off,
            volume: 0.8,
            position_ms: 0,
            duration_ms: track.map(|_| 100_000),
            error: None,
            can_go_next: can_next,
            can_go_previous: can_previous,
            autoplay: false,
            autoplay_pending: false,
            autoplay_error: None,
        }
    }

    #[test]
    fn tray_labels_follow_playback_state() {
        let idle = tray_labels(&snapshot(None, false, false, false));
        assert_eq!(idle.title, "Nothing playing");
        assert_eq!(idle.play_pause, "Play");
        assert!(!idle.play_enabled);
        assert!(!idle.next_enabled);
        assert!(!idle.previous_enabled);

        let playing = tray_labels(&snapshot(Some("A song"), true, true, false));
        assert_eq!(playing.title, "A song — An artist");
        assert_eq!(playing.play_pause, "Pause");
        assert!(playing.play_enabled);
        assert!(playing.next_enabled);
        assert!(!playing.previous_enabled);

        let long = "A song title that is much longer than the tray can show";
        let truncated = tray_labels(&snapshot(Some(long), false, false, false));
        assert!(truncated.title.ends_with('…'));
        assert!(truncated.title.chars().count() <= 57);
    }

    #[test]
    fn embedded_tray_icon_is_a_transparent_64px_png() {
        let icon = image::load_from_memory(TRAY_ICON_PNG).expect("tray icon is valid PNG");
        assert_eq!((icon.width(), icon.height()), (64, 64));
        let rgba = icon.to_rgba8();
        assert_eq!(rgba.get_pixel(0, 0)[3], 0);
        assert!(rgba.get_pixel(32, 32).0[0] > 20);
    }

    #[test]
    fn production_csp_excludes_the_dev_server() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let security = &config["app"]["security"];
        let csp = security["csp"].as_str().expect("production csp");
        let dev_csp = security["devCsp"].as_str().expect("development csp");
        assert!(csp.contains("ipc:"));
        assert!(csp.contains("http://ipc.localhost"));
        assert!(!csp.contains("localhost:1420"));
        assert!(dev_csp.contains("ws://localhost:1420"));
        assert!(dev_csp.contains("http://localhost:1420"));
    }
}
