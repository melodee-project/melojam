use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
    SeekDirection,
};
use tauri::AppHandle;
use tokio::sync::{mpsc as tokio_mpsc, watch};

use crate::art::ArtService;
use crate::models::PlayerSnapshot;

const MEDIA_CONTROLS_WAIT_MS: u64 = 1500;

#[derive(Clone, Debug, PartialEq)]
pub enum MediaCommand {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Stop,
    SeekByMs(i64),
    SetPositionMs(i64),
    SetVolume(f32),
    SetShuffle(bool),
    Raise,
}

pub type MediaCommandHandler = Arc<dyn Fn(MediaCommand) + Send + Sync + 'static>;

pub fn translate_control_event(event: MediaControlEvent) -> Option<MediaCommand> {
    match event {
        MediaControlEvent::Play => Some(MediaCommand::Play),
        MediaControlEvent::Pause => Some(MediaCommand::Pause),
        MediaControlEvent::Toggle => Some(MediaCommand::Toggle),
        MediaControlEvent::Next => Some(MediaCommand::Next),
        MediaControlEvent::Previous => Some(MediaCommand::Previous),
        MediaControlEvent::Stop => Some(MediaCommand::Stop),
        MediaControlEvent::SeekBy(direction, duration) => {
            let ms = i64::try_from(duration.as_millis()).unwrap_or(i64::MAX);
            Some(MediaCommand::SeekByMs(match direction {
                SeekDirection::Forward => ms,
                SeekDirection::Backward => -ms,
            }))
        }
        MediaControlEvent::SetPosition(MediaPosition(position)) => Some(
            MediaCommand::SetPositionMs(i64::try_from(position.as_millis()).unwrap_or(i64::MAX)),
        ),
        MediaControlEvent::SetVolume(volume) => {
            Some(MediaCommand::SetVolume(volume.clamp(0.0, 1.0) as f32))
        }
        MediaControlEvent::SetShuffle(shuffle) => Some(MediaCommand::SetShuffle(shuffle)),
        MediaControlEvent::Raise => Some(MediaCommand::Raise),
        _ => None,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OwnedMediaMetadata {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub duration_ms: Option<i64>,
    pub artwork_path: Option<PathBuf>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OwnedMediaPlayback {
    Stopped,
    Paused { position_ms: i64 },
    Playing { position_ms: i64 },
}

#[derive(Clone, Debug, PartialEq)]
pub struct MediaUpdate {
    pub metadata: OwnedMediaMetadata,
    pub playback: OwnedMediaPlayback,
    pub volume: f32,
    pub shuffle: bool,
}

#[derive(Clone, Debug)]
struct ArtworkResult {
    occurrence_id: String,
    path: Option<PathBuf>,
}

enum SessionMessage {
    Update(MediaUpdate),
    Shutdown,
}

pub struct MediaSession {
    updates: Sender<SessionMessage>,
    snapshots: watch::Sender<Option<PlayerSnapshot>>,
    _thread: JoinHandle<()>,
}

impl MediaSession {
    pub fn start(
        command_handler: MediaCommandHandler,
        app: Option<AppHandle>,
        art: Option<Arc<ArtService>>,
    ) -> Result<Arc<Self>, String> {
        let hwnd = platform_window_handle(&app);
        let config = PlatformConfig {
            dbus_name: "melojam",
            display_name: "MeloJam",
            hwnd,
        };
        let mut controls = MediaControls::new(config)
            .map_err(|error| format!("could not create OS media controls: {error}"))?;
        let handler = command_handler.clone();
        controls
            .attach(move |event| {
                if let Some(command) = translate_control_event(event) {
                    handler(command);
                }
            })
            .map_err(|error| format!("could not attach OS media controls: {error}"))?;

        let (update_tx, update_rx) = mpsc::channel::<SessionMessage>();
        let thread = thread::Builder::new()
            .name("melojam-media-session".to_owned())
            .spawn(move || {
                run_media_session(controls, update_rx);
            })
            .map_err(|error| format!("could not start the media-session thread: {error}"))?;

        let (snapshot_tx, mut snapshot_rx) = watch::channel::<Option<PlayerSnapshot>>(None);
        let async_update_tx = update_tx.clone();
        tauri::async_runtime::spawn(async move {
            let (art_tx, mut art_rx) = tokio_mpsc::unbounded_channel::<ArtworkResult>();
            let mut current_occurrence: Option<String> = None;
            let mut current_artwork: Option<PathBuf> = None;

            loop {
                tokio::select! {
                    changed = snapshot_rx.changed() => {
                        if changed.is_err() {
                            break;
                        }
                        let snapshot = snapshot_rx.borrow().clone();
                        let Some(snapshot) = snapshot else {
                            continue;
                        };
                        let occurrence = snapshot.current_occurrence_id.clone();
                        if occurrence != current_occurrence {
                            current_occurrence = occurrence.clone();
                            current_artwork = None;
                            if let (Some(occurrence_id), Some(track), Some(art_service)) =
                                (occurrence, snapshot.current_track.clone(), art.as_ref())
                            {
                                let art_tx = art_tx.clone();
                                let art_service = art_service.clone();
                                let occurrence_id = occurrence_id.clone();
                                tokio::spawn(async move {
                                    let path = tokio::time::timeout(
                                        Duration::from_millis(MEDIA_CONTROLS_WAIT_MS),
                                        art_service.notification_artwork_path(&track),
                                    )
                                    .await
                                    .ok()
                                    .and_then(Result::ok);
                                    let _ = art_tx.send(ArtworkResult {
                                        occurrence_id,
                                        path,
                                    });
                                });
                            }
                        }
                        let update = build_media_update(&snapshot, current_artwork.clone());
                        if async_update_tx
                            .send(SessionMessage::Update(update))
                            .is_err()
                        {
                            break;
                        }
                    }
                    artwork = art_rx.recv() => {
                        let Some(artwork) = artwork else {
                            continue;
                        };
                        if current_occurrence.as_deref() == Some(artwork.occurrence_id.as_str()) {
                            current_artwork = artwork.path;
                            if let Some(snapshot) = snapshot_rx.borrow().clone() {
                                let update = build_media_update(&snapshot, current_artwork.clone());
                                let _ = async_update_tx.send(SessionMessage::Update(update));
                            }
                        }
                    }
                }
            }
        });

        Ok(Arc::new(Self {
            updates: update_tx,
            snapshots: snapshot_tx,
            _thread: thread,
        }))
    }

    pub fn publish_snapshot(&self, snapshot: &PlayerSnapshot) {
        let _ = self.snapshots.send(Some(snapshot.clone()));
    }
}

impl Drop for MediaSession {
    fn drop(&mut self) {
        let _ = self.updates.send(SessionMessage::Shutdown);
    }
}

fn run_media_session(mut controls: MediaControls, receiver: mpsc::Receiver<SessionMessage>) {
    let mut last_metadata: Option<OwnedMediaMetadata> = None;
    let mut last_playback: Option<OwnedMediaPlayback> = None;
    let mut last_volume: Option<f32> = None;
    let mut last_shuffle: Option<bool> = None;

    while let Ok(message) = receiver.recv() {
        match message {
            SessionMessage::Shutdown => break,
            SessionMessage::Update(update) => {
                if last_metadata.as_ref() != Some(&update.metadata) {
                    let cover_url = update
                        .metadata
                        .artwork_path
                        .as_deref()
                        .and_then(|path| url::Url::from_file_path(path).ok())
                        .map(|url| url.to_string());
                    let metadata = MediaMetadata {
                        title: update.metadata.title.as_deref(),
                        artist: update.metadata.artist.as_deref(),
                        album: update.metadata.album.as_deref(),
                        duration: update
                            .metadata
                            .duration_ms
                            .filter(|ms| *ms >= 0)
                            .map(|ms| Duration::from_millis(ms as u64)),
                        cover_url: cover_url.as_deref(),
                    };
                    if let Err(error) = controls.set_metadata(metadata) {
                        eprintln!("warning: could not update OS media metadata: {error}");
                    }
                    last_metadata = Some(update.metadata);
                }

                if last_playback.as_ref() != Some(&update.playback) {
                    let playback = match &update.playback {
                        OwnedMediaPlayback::Stopped => MediaPlayback::Stopped,
                        OwnedMediaPlayback::Paused { position_ms } => MediaPlayback::Paused {
                            progress: Some(MediaPosition(Duration::from_millis(
                                (*position_ms).max(0) as u64,
                            ))),
                        },
                        OwnedMediaPlayback::Playing { position_ms } => MediaPlayback::Playing {
                            progress: Some(MediaPosition(Duration::from_millis(
                                (*position_ms).max(0) as u64,
                            ))),
                        },
                    };
                    if let Err(error) = controls.set_playback(playback) {
                        eprintln!("warning: could not update OS media playback: {error}");
                    }
                    last_playback = Some(update.playback);
                }

                #[cfg(target_os = "linux")]
                {
                    if last_volume != Some(update.volume.clamp(0.0, 1.0)) {
                        if let Err(error) =
                            controls.set_volume(update.volume.clamp(0.0, 1.0) as f64)
                        {
                            eprintln!("warning: could not update OS media volume: {error}");
                        }
                        last_volume = Some(update.volume.clamp(0.0, 1.0));
                    }
                }
                #[cfg(not(target_os = "linux"))]
                {
                    let _ = last_volume;
                    last_volume = Some(update.volume);
                }

                #[cfg(target_os = "macos")]
                {
                    if last_shuffle != Some(update.shuffle) {
                        if let Err(error) = controls.set_shuffle(Some(update.shuffle)) {
                            eprintln!("warning: could not update OS shuffle state: {error}");
                        }
                        last_shuffle = Some(update.shuffle);
                    }
                }
                #[cfg(not(target_os = "macos"))]
                {
                    let _ = last_shuffle;
                    last_shuffle = Some(update.shuffle);
                }
            }
        }
    }
}

pub fn build_media_update(snapshot: &PlayerSnapshot, artwork_path: Option<PathBuf>) -> MediaUpdate {
    let track = snapshot.current_track.as_ref();
    let metadata = OwnedMediaMetadata {
        title: track.map(|track| track.title.clone()),
        artist: track.and_then(|track| {
            track
                .artist_name
                .clone()
                .or_else(|| track.release_artist_name.clone())
        }),
        album: track.and_then(|track| track.release_title.clone()),
        duration_ms: snapshot
            .duration_ms
            .or_else(|| track.and_then(|track| track.duration_ms)),
        artwork_path,
    };
    let playback = if track.is_none() {
        OwnedMediaPlayback::Stopped
    } else {
        match snapshot.status.as_str() {
            "playing" => OwnedMediaPlayback::Playing {
                // Quantize updates to seconds so MPRIS/SMTC property changes are
                // not emitted for every 300 ms progress event.
                position_ms: (snapshot.position_ms.max(0) / 1000) * 1000,
            },
            "paused" => OwnedMediaPlayback::Paused {
                position_ms: (snapshot.position_ms.max(0) / 1000) * 1000,
            },
            _ => OwnedMediaPlayback::Stopped,
        }
    };
    MediaUpdate {
        metadata,
        playback,
        volume: snapshot.volume.clamp(0.0, 1.0),
        shuffle: snapshot.shuffle,
    }
}

#[cfg(target_os = "windows")]
fn platform_window_handle(app: &Option<AppHandle>) -> Option<*mut std::ffi::c_void> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use tauri::Manager;

    let app = app.as_ref()?;
    let window = app.get_webview_window("main")?;
    let handle = window.window_handle().ok()?;
    match handle.as_raw() {
        RawWindowHandle::Win32(handle) => Some(handle.hwnd.get() as *mut std::ffi::c_void),
        _ => None,
    }
}

#[cfg(not(target_os = "windows"))]
fn platform_window_handle(_app: &Option<AppHandle>) -> Option<*mut std::ffi::c_void> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{PlayerSnapshot, QueueTrack, RepeatMode};

    fn snapshot(status: &str, is_playing: bool) -> PlayerSnapshot {
        PlayerSnapshot {
            status: status.to_owned(),
            is_playing,
            current_occurrence_id: Some("occ-1".to_owned()),
            current_track: Some(QueueTrack {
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
            }),
            queue_revision: 1,
            queue_length: 1,
            queue_position: Some(0),
            shuffle: true,
            repeat_mode: RepeatMode::All,
            volume: 0.7,
            position_ms: 45_678,
            duration_ms: Some(120_000),
            error: None,
            can_go_next: true,
            can_go_previous: false,
            autoplay: false,
            autoplay_pending: false,
            autoplay_error: None,
        }
    }

    #[test]
    fn maps_snapshot_to_media_update() {
        let update = build_media_update(&snapshot("playing", true), None);
        assert_eq!(update.metadata.title.as_deref(), Some("A Song"));
        assert_eq!(update.metadata.artist.as_deref(), Some("An Artist"));
        assert_eq!(update.metadata.album.as_deref(), Some("An Album"));
        assert_eq!(update.metadata.duration_ms, Some(120_000));
        assert_eq!(
            update.playback,
            OwnedMediaPlayback::Playing {
                position_ms: 45_000
            }
        );
        assert_eq!(update.volume, 0.7);
        assert!(update.shuffle);
    }

    #[test]
    fn maps_paused_and_stopped_states() {
        assert_eq!(
            build_media_update(&snapshot("paused", false), None).playback,
            OwnedMediaPlayback::Paused {
                position_ms: 45_000
            }
        );
        assert_eq!(
            build_media_update(&snapshot("stopped", false), None).playback,
            OwnedMediaPlayback::Stopped
        );
        let mut empty = snapshot("playing", true);
        empty.current_track = None;
        let update = build_media_update(&empty, None);
        assert_eq!(update.metadata.title, None);
        assert_eq!(update.playback, OwnedMediaPlayback::Stopped);
    }

    #[cfg(target_os = "linux")]
    #[test]
    #[ignore = "requires a live desktop session bus"]
    fn exposes_mpris_service_and_receives_media_commands() {
        use std::sync::mpsc as std_mpsc;

        let (tx, rx) = std_mpsc::channel();
        let dbus_name = format!("melojam-test-{}", std::process::id());
        let mut controls = MediaControls::new(PlatformConfig {
            dbus_name: &dbus_name,
            display_name: "MeloJam Test",
            hwnd: None,
        })
        .expect("create media controls");
        controls
            .attach(move |event| {
                let _ = tx.send(translate_control_event(event));
            })
            .expect("attach media controls");
        controls
            .set_metadata(MediaMetadata {
                title: Some("Test Track"),
                artist: Some("Test Artist"),
                album: Some("Test Album"),
                duration: Some(Duration::from_secs(120)),
                cover_url: None,
            })
            .expect("set metadata");
        controls
            .set_playback(MediaPlayback::Playing {
                progress: Some(MediaPosition(Duration::from_secs(10))),
            })
            .expect("set playback");
        std::thread::sleep(Duration::from_millis(250));

        let connection = zbus::block_on(zbus::Connection::session()).expect("session bus");
        let service = format!("org.mpris.MediaPlayer2.{dbus_name}");
        let path = "/org/mpris/MediaPlayer2";
        let player_interface = "org.mpris.MediaPlayer2.Player";
        zbus::block_on(connection.call_method(
            Some(service.as_str()),
            path,
            Some(player_interface),
            "PlayPause",
            &(),
        ))
        .expect("PlayPause call");
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(2)).unwrap(),
            Some(MediaCommand::Toggle)
        );
        zbus::block_on(connection.call_method(
            Some(service.as_str()),
            path,
            Some(player_interface),
            "Next",
            &(),
        ))
        .expect("Next call");
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(2)).unwrap(),
            Some(MediaCommand::Next)
        );
        zbus::block_on(connection.call_method(
            Some(service.as_str()),
            path,
            Some("org.freedesktop.DBus.Properties"),
            "Get",
            &(player_interface, "Metadata"),
        ))
        .expect("Metadata property");
    }

    #[test]
    fn translates_os_media_events_to_player_commands() {
        assert_eq!(
            translate_control_event(MediaControlEvent::Play),
            Some(MediaCommand::Play)
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::Next),
            Some(MediaCommand::Next)
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::Toggle),
            Some(MediaCommand::Toggle)
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::SeekBy(
                SeekDirection::Backward,
                Duration::from_millis(5000)
            )),
            Some(MediaCommand::SeekByMs(-5000))
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::SetPosition(MediaPosition(
                Duration::from_millis(1200)
            ))),
            Some(MediaCommand::SetPositionMs(1200))
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::SetVolume(0.4)),
            Some(MediaCommand::SetVolume(0.4))
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::SetShuffle(true)),
            Some(MediaCommand::SetShuffle(true))
        );
        assert_eq!(
            translate_control_event(MediaControlEvent::Raise),
            Some(MediaCommand::Raise)
        );
    }
}
