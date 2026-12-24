mod api;
mod art;
mod media_session;
mod models;
mod notifications;
mod player;
mod store;

use std::sync::Arc;

use tauri::menu::MenuBuilder;
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, State};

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

fn setup_system_tray(app: &AppHandle) -> Result<(), String> {
    let decoded = image::load_from_memory(TRAY_ICON_PNG)
        .map_err(|error| format!("the embedded tray icon could not be decoded: {error}"))?;
    let rgba = decoded.into_rgba8();
    let (width, height) = rgba.dimensions();
    let tray_icon = tauri::image::Image::new_owned(rgba.into_raw(), width, height);
    let menu = MenuBuilder::new(app)
        .text("tray-show", "Show MeloJam")
        .separator()
        .text("tray-quit", "Quit MeloJam")
        .build()
        .map_err(|error| format!("the tray menu could not be created: {error}"))?;
    TrayIconBuilder::with_id("melojam-tray")
        .icon(tray_icon)
        .menu(&menu)
        .tooltip("MeloJam")
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray-show" => show_main_window(app),
            "tray-quit" => app.exit(0),
            _ => {}
        })
        .build(app)
        .map_err(|error| format!("the tray icon could not be created: {error}"))?;
    Ok(())
}

fn start_system_tray(app: &AppHandle) {
    #[cfg(target_os = "linux")]
    {
        // libappindicator is loaded dynamically. If the desktop lacks it, keep the
        // app usable and surface the missing-tray condition in the log.
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| setup_system_tray(app))) {
            Ok(Ok(())) => {}
            Ok(Err(error)) => eprintln!("warning: could not create the system tray icon: {error}"),
            Err(_) => eprintln!(
                "warning: the system tray is unavailable on this desktop; continuing without it."
            ),
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        if let Err(error) = setup_system_tray(app) {
            eprintln!("warning: could not create the system tray icon: {error}");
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let store = Arc::new(Store::open(&data_dir.join("melojam.sqlite3"))?);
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
            start_system_tray(app.handle());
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running MeloJam");
}

#[cfg(test)]
mod tests {
    use super::TRAY_ICON_PNG;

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
