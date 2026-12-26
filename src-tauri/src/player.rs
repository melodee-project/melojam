use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use rodio::{Decoder, DeviceSinkBuilder, MixerDeviceSink, Player};
use serde_json::json;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;
use tokio::sync::mpsc::error::TryRecvError;
use tokio::sync::{mpsc, Mutex};
use uuid::Uuid;

use crate::api::{native_playback_presence, resolve_media_url, ActiveSession, SessionStore};
use crate::media_session::MediaSession;
use crate::models::{
    EnqueueRequest, PlayTracksRequest, PlayerQueue, PlayerSnapshot, QueueEntry, QueuePersisted,
    QueueTrack, RepeatMode,
};
use crate::notifications::NotificationService;
use crate::presence::{PresenceChange, PresenceMonitor, PresenceObservation, PresenceScope};
use crate::store::Store;

const AUDIO_CACHE_LIMIT_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const HISTORY_LIMIT: usize = 200;
const PROGRESS_INTERVAL: Duration = Duration::from_millis(300);
const PRESENCE_POLL_INTERVAL: Duration = Duration::from_millis(500);
const PLAYER_STATE_EVENT: &str = "player:state";
const AUTOPLAY_KEY: &str = "player.autoplay";
const AUTOPLAY_BATCH_SIZE: u32 = 20;

enum AudioCommand {
    Play { generation: u64, path: PathBuf },
    Pause,
    Resume,
    Seek { generation: u64, position_ms: i64 },
    SetVolume(f32),
    Stop,
}

enum AudioEvent {
    Started { generation: u64 },
    Progress { generation: u64, position_ms: i64 },
    Ended { generation: u64 },
    Error { generation: u64, message: String },
}

const OUTPUT_STALL_AFTER: Duration = Duration::from_secs(5);
const OUTPUT_RECOVERY_LIMIT: u32 = 3;

fn output_stalled(last_advance: Instant, now: Instant, sink_empty: bool, paused: bool) -> bool {
    !sink_empty && !paused && now.duration_since(last_advance) >= OUTPUT_STALL_AFTER
}

struct AudioWorker {
    stream: Option<MixerDeviceSink>,
    sink: Option<Player>,
    current_generation: Option<u64>,
    volume: f32,
    last_progress: Instant,
    current_path: Option<PathBuf>,
    last_position_ms: i64,
    last_advance: Instant,
    recoveries: u32,
    stall_handled: bool,
}

impl AudioWorker {
    fn new() -> Self {
        Self {
            stream: None,
            sink: None,
            current_generation: None,
            volume: 0.8,
            last_progress: Instant::now(),
            current_path: None,
            last_position_ms: 0,
            last_advance: Instant::now(),
            recoveries: 0,
            stall_handled: false,
        }
    }

    fn idle_or_paused(&self) -> bool {
        self.sink
            .as_ref()
            .is_none_or(|active_sink| active_sink.is_paused())
    }

    fn process(&mut self, command: AudioCommand, events: &mpsc::UnboundedSender<AudioEvent>) {
        match command {
            AudioCommand::Play { generation, path } => {
                self.recoveries = 0;
                self.stall_handled = false;
                self.last_position_ms = 0;
                self.last_advance = Instant::now();
                let file = match File::open(&path) {
                    Ok(file) => file,
                    Err(error) => {
                        let _ = events.send(AudioEvent::Error {
                            generation,
                            message: format!("Could not open the cached audio file: {error}"),
                        });
                        return;
                    }
                };
                let decoder = match Decoder::new(BufReader::new(file)) {
                    Ok(decoder) => decoder,
                    Err(error) => {
                        let _ = events.send(AudioEvent::Error {
                            generation,
                            message: format!("This audio format could not be decoded: {error}"),
                        });
                        return;
                    }
                };
                if self.stream.is_none() {
                    match DeviceSinkBuilder::open_default_sink() {
                        Ok(new_stream) => self.stream = Some(new_stream),
                        Err(error) => {
                            let _ = events.send(AudioEvent::Error {
                                generation,
                                message: format!("No audio output device is available: {error}"),
                            });
                            return;
                        }
                    }
                }
                let Some(device_sink) = self.stream.as_ref() else {
                    return;
                };
                let new_sink = Player::connect_new(device_sink.mixer());
                if let Some(old_sink) = self.sink.take() {
                    old_sink.stop();
                }
                new_sink.set_volume(self.volume);
                new_sink.append(decoder);
                new_sink.play();
                self.sink = Some(new_sink);
                self.current_generation = Some(generation);
                self.current_path = Some(path);
                self.last_progress = Instant::now();
                self.last_advance = Instant::now();
                let _ = events.send(AudioEvent::Started { generation });
            }
            AudioCommand::Pause => {
                if let Some(active_sink) = self.sink.as_ref() {
                    active_sink.pause();
                }
            }
            AudioCommand::Resume => {
                if let Some(active_sink) = self.sink.as_ref() {
                    active_sink.play();
                    self.last_position_ms = active_sink.get_pos().as_millis() as i64;
                    self.last_advance = Instant::now();
                }
            }
            AudioCommand::Seek {
                generation,
                position_ms,
            } => {
                if self.current_generation == Some(generation) {
                    self.last_position_ms = position_ms.max(0);
                    self.last_advance = Instant::now();
                    self.stall_handled = false;
                    if let Some(active_sink) = self.sink.as_ref() {
                        if let Err(error) =
                            active_sink.try_seek(Duration::from_millis(position_ms.max(0) as u64))
                        {
                            let _ = events.send(AudioEvent::Error {
                                generation,
                                message: format!("Could not seek in this track: {error}"),
                            });
                        }
                    }
                }
            }
            AudioCommand::SetVolume(value) => {
                self.volume = value.clamp(0.0, 1.0);
                if let Some(active_sink) = self.sink.as_ref() {
                    active_sink.set_volume(self.volume);
                }
            }
            AudioCommand::Stop => {
                if let Some(old_sink) = self.sink.take() {
                    old_sink.stop();
                }
                self.current_generation = None;
                self.current_path = None;
                self.last_position_ms = 0;
                self.stall_handled = false;
            }
        }
    }

    fn emit_progress_if_due(&mut self, events: &mpsc::UnboundedSender<AudioEvent>) {
        let Some(generation) = self.current_generation else {
            return;
        };
        let Some(active_sink) = self.sink.as_ref() else {
            return;
        };
        if self.last_progress.elapsed() < PROGRESS_INTERVAL {
            return;
        }
        let position_ms = active_sink.get_pos().as_millis() as i64;
        if position_ms != self.last_position_ms {
            self.last_position_ms = position_ms;
            self.last_advance = Instant::now();
            self.stall_handled = false;
        } else if !self.stall_handled
            && output_stalled(
                self.last_advance,
                Instant::now(),
                active_sink.empty(),
                active_sink.is_paused(),
            )
        {
            self.stall_handled = true;
            self.recover_output(events, generation);
            return;
        }
        let _ = events.send(AudioEvent::Progress {
            generation,
            position_ms,
        });
        self.last_progress = Instant::now();
    }

    fn recover_output(&mut self, events: &mpsc::UnboundedSender<AudioEvent>, generation: u64) {
        if self.recoveries >= OUTPUT_RECOVERY_LIMIT {
            self.fail_output(
                events,
                generation,
                "Audio output is still unavailable after repeated recovery attempts. Reconnect a device and press play.",
            );
            return;
        }
        let Some(path) = self.current_path.clone() else {
            self.fail_output(
                events,
                generation,
                "Audio output stopped and no output device is available. Reconnect a device and press play.",
            );
            return;
        };
        let position_ms = self.last_position_ms;
        let was_paused = self.sink.as_ref().is_some_and(Player::is_paused);
        if let Some(old_sink) = self.sink.take() {
            old_sink.stop();
        }
        self.stream = None;
        let stream = match DeviceSinkBuilder::open_default_sink() {
            Ok(stream) => stream,
            Err(_) => {
                self.fail_output(
                    events,
                    generation,
                    "Audio output stopped and no output device is available. Reconnect a device and press play.",
                );
                return;
            }
        };
        let file = match File::open(&path) {
            Ok(file) => file,
            Err(_) => {
                self.fail_output(
                    events,
                    generation,
                    "Audio output stopped and the cached audio could not be reopened. Press play to retry.",
                );
                return;
            }
        };
        let decoder = match Decoder::new(BufReader::new(file)) {
            Ok(decoder) => decoder,
            Err(_) => {
                self.fail_output(
                    events,
                    generation,
                    "Audio output stopped and the cached audio could not be decoded. Press play to retry.",
                );
                return;
            }
        };
        let sink = Player::connect_new(stream.mixer());
        sink.set_volume(self.volume);
        sink.append(decoder);
        if position_ms > 0 {
            let _ = sink.try_seek(Duration::from_millis(position_ms as u64));
        }
        if !was_paused {
            sink.play();
        }
        self.stream = Some(stream);
        self.sink = Some(sink);
        self.recoveries = self.recoveries.saturating_add(1);
        self.last_position_ms = position_ms;
        self.last_advance = Instant::now();
        self.last_progress = Instant::now();
        self.stall_handled = false;
    }

    fn fail_output(
        &mut self,
        events: &mpsc::UnboundedSender<AudioEvent>,
        generation: u64,
        message: &str,
    ) {
        self.stream = None;
        self.sink = None;
        self.current_generation = None;
        self.current_path = None;
        self.last_position_ms = 0;
        self.stall_handled = false;
        let _ = events.send(AudioEvent::Error {
            generation,
            message: message.to_owned(),
        });
    }

    fn check_finished(&mut self, events: &mpsc::UnboundedSender<AudioEvent>) {
        if !self
            .sink
            .as_ref()
            .is_some_and(|active_sink| active_sink.empty())
        {
            return;
        }
        let Some(generation) = self.current_generation.take() else {
            return;
        };
        self.sink = None;
        self.current_path = None;
        self.last_position_ms = 0;
        let _ = events.send(AudioEvent::Ended { generation });
        self.last_progress = Instant::now();
    }
}

fn spawn_audio_worker(
    events: mpsc::UnboundedSender<AudioEvent>,
) -> mpsc::UnboundedSender<AudioCommand> {
    let (commands_tx, mut commands_rx) = mpsc::unbounded_channel::<AudioCommand>();
    let _ = std::thread::Builder::new()
        .name("melojam-audio".to_owned())
        .spawn(move || {
            let mut worker = AudioWorker::new();

            'worker: loop {
                // Idle, stopped and paused sinks have no progress to report. Sleep
                // until a command arrives instead of busy-looping on a timer.
                if worker.idle_or_paused() {
                    let Some(command) = commands_rx.blocking_recv() else {
                        break;
                    };
                    worker.process(command, &events);
                    loop {
                        match commands_rx.try_recv() {
                            Ok(command) => worker.process(command, &events),
                            Err(TryRecvError::Empty) => break,
                            Err(TryRecvError::Disconnected) => break 'worker,
                        }
                    }
                    continue;
                }

                loop {
                    match commands_rx.try_recv() {
                        Ok(command) => worker.process(command, &events),
                        Err(TryRecvError::Empty) => break,
                        Err(TryRecvError::Disconnected) => break 'worker,
                    }
                }
                if worker.idle_or_paused() {
                    continue;
                }

                worker.emit_progress_if_due(&events);
                worker.check_finished(&events);
                std::thread::sleep(Duration::from_millis(16));
            }
        });
    commands_tx
}

struct ActiveAttempt {
    track_id: String,
    event_id: String,
    account_id: String,
}

struct PlayerState {
    queue: Vec<QueueEntry>,
    current: Option<String>,
    shuffle: bool,
    repeat_mode: RepeatMode,
    volume: f32,
    status: String,
    is_playing: bool,
    audio_loaded: bool,
    position_ms: i64,
    duration_ms: Option<i64>,
    error: Option<String>,
    queue_revision: u64,
    shuffle_remaining: Vec<String>,
    history: Vec<String>,
    generation: u64,
    attempt: Option<ActiveAttempt>,
    account_id: Option<String>,
    autoplay: bool,
    autoplay_candidates: Vec<QueueTrack>,
    autoplay_for: Option<String>,
    autoplay_request: Option<(u64, String)>,
    autoplay_error: Option<String>,
}

impl PlayerState {
    fn take_outgoing(&mut self) -> Option<(ActiveAttempt, i64)> {
        self.attempt
            .take()
            .map(|attempt| (attempt, self.position_ms))
    }

    fn begin_load(&mut self, occurrence_id: String, duration_ms: Option<i64>) -> u64 {
        self.clear_autoplay_attempt();
        self.current = Some(occurrence_id);
        self.shuffle_remaining
            .retain(|id| self.current.as_deref() != Some(id.as_str()));
        self.status = "loading".to_owned();
        self.is_playing = false;
        self.audio_loaded = false;
        self.position_ms = 0;
        self.duration_ms = duration_ms;
        self.error = None;
        self.attempt = None;
        self.generation = self.generation.wrapping_add(1);
        self.generation
    }

    fn reset_to_idle(&mut self) {
        self.clear_autoplay_attempt();
        self.current = None;
        self.status = "idle".to_owned();
        self.is_playing = false;
        self.audio_loaded = false;
        self.position_ms = 0;
        self.duration_ms = None;
        self.error = None;
        self.attempt = None;
        self.generation = self.generation.wrapping_add(1);
        self.queue_revision = self.queue_revision.wrapping_add(1);
    }

    fn finish_ended(&mut self) {
        self.status = "ended".to_owned();
        self.is_playing = false;
        self.audio_loaded = false;
        self.attempt = None;
        self.autoplay_candidates.clear();
        self.autoplay_for = None;
        self.autoplay_request = None;
        self.generation = self.generation.wrapping_add(1);
    }

    fn clear_autoplay_attempt(&mut self) {
        self.autoplay_candidates.clear();
        self.autoplay_for = None;
        self.autoplay_request = None;
        self.autoplay_error = None;
    }
}

pub type PlayerStateListener = Arc<dyn Fn(&PlayerSnapshot) + Send + Sync>;

struct PlayerInner {
    state: Mutex<PlayerState>,
    session: Arc<SessionStore>,
    store: Arc<Store>,
    commands: mpsc::UnboundedSender<AudioCommand>,
    cache_dir: PathBuf,
    detail_cache: Mutex<HashMap<String, (crate::models::TrackDetail, Instant)>>,
    download_locks: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
    app: Option<AppHandle>,
    notifications: Option<Arc<NotificationService>>,
    media_session: std::sync::Mutex<Option<Arc<MediaSession>>>,
    state_listener: std::sync::Mutex<Option<PlayerStateListener>>,
}

impl PlayerInner {
    fn emit(&self, snapshot: &PlayerSnapshot) {
        if let Some(app) = &self.app {
            let _ = app.emit(PLAYER_STATE_EVENT, snapshot);
        }
        let media_session = self
            .media_session
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        if let Some(media_session) = media_session {
            media_session.publish_snapshot(snapshot);
        }
        let listener = self
            .state_listener
            .lock()
            .ok()
            .and_then(|guard| guard.clone());
        if let Some(listener) = listener {
            listener(snapshot);
        }
    }
}

fn spawn_presence_monitor(inner: Weak<PlayerInner>) {
    tauri::async_runtime::spawn(async move {
        let mut monitor = PresenceMonitor::default();
        let mut interval = tokio::time::interval(PRESENCE_POLL_INTERVAL);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            let Some(inner) = inner.upgrade() else {
                break;
            };
            let session = inner.session.active();
            let scope = session
                .as_ref()
                .map(|session| PresenceScope::new(&session.base_url, &session.account.id));
            let enabled = session
                .as_ref()
                .is_some_and(|session| native_playback_presence(session.capabilities.as_ref()));
            let (generation, track_id, audio_loaded, is_playing, position_ms) = {
                let state = inner.state.lock().await;
                let track_id = state.current.as_deref().and_then(|current| {
                    state
                        .queue
                        .iter()
                        .find(|entry| entry.occurrence_id == current)
                        .map(|entry| entry.track.id.clone())
                });
                (
                    state.generation,
                    track_id,
                    state.audio_loaded,
                    state.is_playing,
                    state.position_ms,
                )
            };
            let action = monitor.observe(&PresenceObservation {
                now: Instant::now(),
                scope: scope.as_ref(),
                enabled,
                generation,
                track_id: track_id.as_deref(),
                audio_loaded,
                is_playing,
                position_ms,
            });
            let Some(action) = action else {
                continue;
            };
            let Some(session) = inner.session.active() else {
                continue;
            };
            let current_scope = PresenceScope::new(&session.base_url, &session.account.id);
            let current_enabled = native_playback_presence(session.capabilities.as_ref());
            if current_scope != action.scope || !current_enabled {
                continue;
            }
            match action.change {
                PresenceChange::Update(update) => {
                    let _ = session.set_playback_presence(&update).await;
                }
                PresenceChange::Clear {
                    track_id,
                    playback_id,
                } => {
                    let _ = session
                        .clear_playback_presence(&track_id, &playback_id)
                        .await;
                }
            }
        }
    });
}

#[derive(Clone)]
pub struct PlayerService {
    inner: Arc<PlayerInner>,
}

impl PlayerService {
    /// Test-only headless constructor. Production setup uses `with_app` so player
    /// state can be emitted.
    #[cfg(test)]
    pub fn new(store: Arc<Store>, session: Arc<SessionStore>, cache_dir: PathBuf) -> Self {
        Self::with_app(store, session, cache_dir, None, None)
    }

    pub fn with_app(
        store: Arc<Store>,
        session: Arc<SessionStore>,
        cache_dir: PathBuf,
        app: Option<AppHandle>,
        notifications: Option<Arc<NotificationService>>,
    ) -> Self {
        let (events_tx, mut events_rx) = mpsc::unbounded_channel::<AudioEvent>();
        let commands = spawn_audio_worker(events_tx);
        let _ = fs::create_dir_all(&cache_dir);
        let volume = store.load_volume().unwrap_or(0.8);
        let autoplay = store
            .get_setting(AUTOPLAY_KEY)
            .ok()
            .flatten()
            .is_some_and(|value| value == "true");
        let state = PlayerState {
            queue: Vec::new(),
            current: None,
            shuffle: false,
            repeat_mode: RepeatMode::Off,
            volume,
            status: "idle".to_owned(),
            is_playing: false,
            audio_loaded: false,
            position_ms: 0,
            duration_ms: None,
            error: None,
            queue_revision: 1,
            shuffle_remaining: Vec::new(),
            history: Vec::new(),
            generation: 0,
            attempt: None,
            account_id: None,
            autoplay,
            autoplay_candidates: Vec::new(),
            autoplay_for: None,
            autoplay_request: None,
            autoplay_error: None,
        };

        let inner = Arc::new(PlayerInner {
            state: Mutex::new(state),
            session,
            store,
            commands,
            cache_dir,
            detail_cache: Mutex::new(HashMap::new()),
            download_locks: Mutex::new(HashMap::new()),
            app,
            notifications,
            media_session: std::sync::Mutex::new(None),
            state_listener: std::sync::Mutex::new(None),
        });

        // Apply the restored volume before anything can enqueue Play. The audio
        // worker starts with its own default, and the command channel is FIFO.
        let _ = inner.commands.send(AudioCommand::SetVolume(volume));
        spawn_presence_monitor(Arc::downgrade(&inner));

        let listener_inner = inner.clone();
        tauri::async_runtime::spawn(async move {
            while let Some(event) = events_rx.recv().await {
                match event {
                    AudioEvent::Started { generation } => {
                        let target = {
                            let state = listener_inner.state.lock().await;
                            if state.generation == generation {
                                state.current.clone().and_then(|occurrence_id| {
                                    current_entry(&state)
                                        .map(|entry| (occurrence_id, entry.track.clone()))
                                })
                            } else {
                                None
                            }
                        };
                        if let Some((occurrence_id, track)) = target {
                            if let Some(notifications) = listener_inner.notifications.clone() {
                                tauri::async_runtime::spawn(async move {
                                    if let Err(error) = notifications
                                        .notify_track_started(&occurrence_id, &track)
                                        .await
                                    {
                                        eprintln!(
                                            "warning: could not show the track notification: {error}"
                                        );
                                    }
                                });
                            }
                        }
                    }
                    AudioEvent::Progress {
                        generation,
                        position_ms,
                    } => {
                        let snapshot = {
                            let mut state = listener_inner.state.lock().await;
                            if state.generation == generation {
                                state.position_ms = position_ms.max(0);
                                Some(snapshot_from(&state))
                            } else {
                                None
                            }
                        };
                        if let Some(snapshot) = snapshot {
                            listener_inner.emit(&snapshot);
                        }
                    }
                    AudioEvent::Ended { generation } => {
                        handle_natural_end(&listener_inner, generation).await;
                    }
                    AudioEvent::Error {
                        generation,
                        message,
                    } => {
                        let snapshot = {
                            let mut state = listener_inner.state.lock().await;
                            if state.generation == generation {
                                state.status = "error".to_owned();
                                state.is_playing = false;
                                state.audio_loaded = false;
                                state.attempt = None;
                                state.error = Some(message);
                                Some(snapshot_from(&state))
                            } else {
                                None
                            }
                        };
                        if let Some(snapshot) = snapshot {
                            listener_inner.emit(&snapshot);
                        }
                    }
                }
            }
        });

        Self { inner }
    }

    pub fn attach_media_session(&self, session: Arc<MediaSession>) {
        if let Ok(mut guard) = self.inner.media_session.lock() {
            *guard = Some(session);
        }
    }

    pub fn attach_state_listener(&self, listener: PlayerStateListener) {
        if let Ok(mut guard) = self.inner.state_listener.lock() {
            *guard = Some(listener);
        }
    }

    pub async fn attach_account(&self, account_id: &str) {
        let inner = self.inner.clone();
        let already_attached = {
            let state = inner.state.lock().await;
            state.account_id.as_deref() == Some(account_id)
        };
        if already_attached {
            return;
        }

        let loaded = match inner.store.load_queue(account_id) {
            Ok(queue) => queue,
            Err(error) => {
                eprintln!("warning: could not load the saved queue for this account: {error}");
                None
            }
        };
        let stored_volume = inner.store.load_volume();

        let (snapshot, volume) = {
            let mut state = inner.state.lock().await;
            if state.account_id.as_deref() == Some(account_id) {
                return;
            }
            // Wipe every trace of the previous account's in-memory queue before
            // attaching the restored account's queue.
            state.queue.clear();
            state.history.clear();
            state.shuffle_remaining.clear();
            state.shuffle = false;
            state.repeat_mode = RepeatMode::Off;
            state.account_id = Some(account_id.to_owned());
            state.reset_to_idle();
            if let Some(volume) = stored_volume {
                state.volume = volume;
            }

            if let Some(saved) = loaded {
                let entries = saved.entries;
                let valid: HashSet<String> = entries
                    .iter()
                    .map(|entry| entry.occurrence_id.clone())
                    .collect();
                let mut current = saved.current_occurrence_id.filter(|id| valid.contains(id));
                if current.is_none() {
                    current = entries.first().map(|entry| entry.occurrence_id.clone());
                }
                let shuffle_remaining = saved
                    .shuffle_remaining
                    .into_iter()
                    .filter(|id| valid.contains(id) && Some(id) != current.as_ref())
                    .collect();
                let mut history: Vec<String> = saved
                    .history
                    .into_iter()
                    .filter(|id| valid.contains(id))
                    .collect();
                trim_history(&mut history);

                state.volume = stored_volume.unwrap_or(saved.volume).clamp(0.0, 1.0);
                state.shuffle = saved.shuffle;
                state.repeat_mode = saved.repeat_mode;
                state.queue = entries;
                state.current = current;
                state.shuffle_remaining = shuffle_remaining;
                state.history = history;
                state.queue_revision = state.queue_revision.max(saved.queue_revision);
                state.duration_ms = current_entry(&state).and_then(|entry| entry.track.duration_ms);
                state.status = if state.current.is_some() {
                    "stopped".to_owned()
                } else {
                    "idle".to_owned()
                };
            }
            (snapshot_from(&state), state.volume)
        };

        // Stop any audio from the previous account, then apply the restored
        // volume before playback can be started for the new account.
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.commands.send(AudioCommand::SetVolume(volume));
        let _ = inner.store.save_volume(volume);
        inner.emit(&snapshot);
    }

    /// Clear the active player without touching the signed-out account's saved
    /// queue, so switching accounts cannot expose the previous account's queue.
    pub async fn detach_account(&self) {
        let inner = self.inner.clone();
        let (outgoing, played_ms, snapshot) = {
            let mut state = inner.state.lock().await;
            let outgoing = state.take_outgoing();
            let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
            state.queue.clear();
            state.history.clear();
            state.shuffle_remaining.clear();
            state.shuffle = false;
            state.repeat_mode = RepeatMode::Off;
            state.account_id = None;
            state.reset_to_idle();
            (
                outgoing.map(|(attempt, _)| attempt),
                played_ms,
                snapshot_from(&state),
            )
        };
        let _ = inner.commands.send(AudioCommand::Stop);
        inner.emit(&snapshot);
        if let Some(attempt) = outgoing {
            report_attempt(&inner, attempt, played_ms, "interrupted");
        }
    }

    pub async fn snapshot(&self) -> PlayerSnapshot {
        let state = self.inner.state.lock().await;
        snapshot_from(&state)
    }

    pub async fn queue(&self) -> PlayerQueue {
        let state = self.inner.state.lock().await;
        PlayerQueue {
            revision: state.queue_revision,
            current_occurrence_id: state.current.clone(),
            entries: state.queue.clone(),
        }
    }

    pub async fn play_tracks(&self, request: PlayTracksRequest) -> Result<PlayerSnapshot, String> {
        if request.tracks.is_empty() {
            return Err("There are no tracks to play.".to_owned());
        }
        let mut tracks = request.tracks;
        let start_index = request.start_index.min(tracks.len().saturating_sub(1));
        let requested_shuffle = request.shuffle;
        let mut entries: Vec<QueueEntry> = tracks
            .drain(..)
            .map(|track| QueueEntry {
                occurrence_id: Uuid::new_v4().to_string(),
                track,
            })
            .collect();
        let shuffled = if requested_shuffle == Some(true) {
            shuffled_start(&entries)
        } else {
            None
        };
        let start_id = shuffled
            .as_ref()
            .map(|(start, _)| start.clone())
            .unwrap_or_else(|| entries[start_index].occurrence_id.clone());
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if let Some(shuffle) = requested_shuffle {
            state.shuffle = shuffle;
        }
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        state.queue = std::mem::take(&mut entries);
        state.history.clear();
        let duration = state
            .queue
            .iter()
            .find(|entry| entry.occurrence_id == start_id)
            .and_then(|entry| entry.track.duration_ms);
        let generation = state.begin_load(start_id.clone(), duration);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        state.shuffle_remaining = match shuffled {
            Some((_, remaining)) => remaining,
            None if state.shuffle => shuffled_queue_ids(&state.queue, &start_id),
            None => Vec::new(),
        };
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.store.save_queue(&persisted);
        let _ = inner.commands.send(AudioCommand::Stop);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "skipped");
        }
        spawn_load(inner.clone(), generation, start_id);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn enqueue(&self, request: EnqueueRequest) -> Result<PlayerSnapshot, String> {
        if request.tracks.is_empty() {
            return Ok(self.snapshot().await);
        }
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        let mut new_entries: Vec<QueueEntry> = request
            .tracks
            .into_iter()
            .map(|track| QueueEntry {
                occurrence_id: Uuid::new_v4().to_string(),
                track,
            })
            .collect();
        let new_ids: Vec<String> = new_entries
            .iter()
            .map(|entry| entry.occurrence_id.clone())
            .collect();
        match request.mode.as_str() {
            "next" => {
                if let Some(current_id) = state.current.clone() {
                    if let Some(index) = state
                        .queue
                        .iter()
                        .position(|entry| entry.occurrence_id == current_id)
                    {
                        let insert_at = index + 1;
                        state
                            .queue
                            .splice(insert_at..insert_at, new_entries.drain(..));
                    } else {
                        state.queue.append(&mut new_entries);
                    }
                    if state.shuffle {
                        // The scheduler pops from the end of shuffle_remaining, so
                        // reverse-play-next entries become the soonest picks.
                        for id in new_ids.into_iter().rev() {
                            state.shuffle_remaining.push(id);
                        }
                    }
                } else {
                    state.queue.append(&mut new_entries);
                    if state.shuffle {
                        state.shuffle_remaining.extend(new_ids);
                    }
                }
            }
            _ => {
                state.queue.append(&mut new_entries);
                if state.shuffle {
                    if state.current.is_some() {
                        insert_ids_random(&mut state.shuffle_remaining, new_ids);
                    } else {
                        state.shuffle_remaining.extend(new_ids);
                        shuffle_ids(&mut state.shuffle_remaining);
                    }
                }
            }
        }
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.store.save_queue(&persisted);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn remove_entry(&self, occurrence_id: &str) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if state.current.as_deref() == Some(occurrence_id) {
            return Err("Skip to another track before removing the current one.".to_owned());
        }
        state
            .queue
            .retain(|entry| entry.occurrence_id != occurrence_id);
        state.shuffle_remaining.retain(|id| id != occurrence_id);
        state.history.retain(|id| id != occurrence_id);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.store.save_queue(&persisted);
        schedule_autoplay(&inner).await;
        Ok(snapshot_of(&inner).await)
    }

    pub async fn move_entry(
        &self,
        occurrence_id: &str,
        offset: i64,
    ) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        let Some(index) = state
            .queue
            .iter()
            .position(|entry| entry.occurrence_id == occurrence_id)
        else {
            return Err("That queue item no longer exists.".to_owned());
        };
        if offset == 0 {
            return Ok(snapshot_from(&state));
        }
        let target = index as i64 + offset;
        if target < 0 || target >= state.queue.len() as i64 {
            return Ok(snapshot_from(&state));
        }
        let moved = state.queue.remove(index);
        state.queue.insert(target as usize, moved);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.store.save_queue(&persisted);
        schedule_autoplay(&inner).await;
        Ok(snapshot_of(&inner).await)
    }

    pub async fn clear_queue(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        state.queue.clear();
        state.history.clear();
        state.shuffle_remaining.clear();
        state.reset_to_idle();
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.store.save_queue(&persisted);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "interrupted");
        }
        Ok(snapshot_of(&inner).await)
    }

    pub async fn play_index(&self, index: usize) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        let Some((target_id, duration)) = state
            .queue
            .get(index)
            .map(|entry| (entry.occurrence_id.clone(), entry.track.duration_ms))
        else {
            return Err("That queue position no longer exists.".to_owned());
        };
        if state.current.as_deref() == Some(target_id.as_str()) {
            let should_toggle = !matches!(state.status.as_str(), "playing" | "loading");
            drop(state);
            if should_toggle {
                return self.toggle().await;
            }
            return Ok(self.snapshot().await);
        }
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        if let Some(current) = state.current.clone() {
            push_history(&mut state, current);
        }
        let generation = state.begin_load(target_id.clone(), duration);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.store.save_queue(&persisted);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "skipped");
        }
        spawn_load(inner.clone(), generation, target_id);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn next(&self) -> Result<PlayerSnapshot, String> {
        self.skip_to_next().await
    }

    pub async fn previous(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if state.current.is_none() {
            return Ok(snapshot_from(&state));
        }
        let target = select_previous(&mut state);
        if target.is_none() {
            return Ok(snapshot_from(&state));
        }
        let target_id = target.expect("checked above");
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        let duration = state
            .queue
            .iter()
            .find(|entry| entry.occurrence_id == target_id)
            .and_then(|entry| entry.track.duration_ms);
        let generation = state.begin_load(target_id.clone(), duration);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.store.save_queue(&persisted);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "skipped");
        }
        spawn_load(inner.clone(), generation, target_id);
        Ok(snapshot_of(&inner).await)
    }

    async fn skip_to_next(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if state.current.is_none() {
            return Ok(snapshot_from(&state));
        }
        let target = select_next(&mut state, false);
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        let Some(target_id) = target else {
            state.finish_ended();
            let persisted = persisted_from(&state);
            drop(state);
            let _ = inner.commands.send(AudioCommand::Stop);
            let _ = inner.store.save_queue(&persisted);
            if let Some((attempt, _)) = outgoing {
                report_attempt(&inner, attempt, played_ms, "skipped");
            }
            return Ok(snapshot_of(&inner).await);
        };
        let duration = state
            .queue
            .iter()
            .find(|entry| entry.occurrence_id == target_id)
            .and_then(|entry| entry.track.duration_ms);
        let generation = state.begin_load(target_id.clone(), duration);
        state.queue_revision = state.queue_revision.wrapping_add(1);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.store.save_queue(&persisted);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "skipped");
        }
        spawn_load(inner.clone(), generation, target_id);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn toggle(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if state.status == "playing" {
            state.is_playing = false;
            state.status = "paused".to_owned();
            drop(state);
            let _ = inner.commands.send(AudioCommand::Pause);
            return Ok(snapshot_of(&self.inner).await);
        }
        if state.status == "paused" && state.audio_loaded {
            state.is_playing = true;
            state.status = "playing".to_owned();
            drop(state);
            let _ = inner.commands.send(AudioCommand::Resume);
            return Ok(snapshot_of(&self.inner).await);
        }
        if state.status == "loading" {
            return Ok(snapshot_from(&state));
        }
        let Some(current_id) = state.current.clone() else {
            return Ok(snapshot_from(&state));
        };
        let outgoing = state.take_outgoing();
        let played_ms = outgoing.as_ref().map_or(0, |(_, played)| *played);
        let duration = state.duration_ms;
        let generation = state.begin_load(current_id.clone(), duration);
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.commands.send(AudioCommand::Stop);
        let _ = inner.store.save_queue(&persisted);
        if let Some((attempt, _)) = outgoing {
            report_attempt(&inner, attempt, played_ms, "interrupted");
        }
        spawn_load(inner.clone(), generation, current_id);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn pause(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let paused = {
            let mut state = inner.state.lock().await;
            if state.status == "playing" {
                state.status = "paused".to_owned();
                state.is_playing = false;
                true
            } else {
                false
            }
        };
        if paused {
            let _ = inner.commands.send(AudioCommand::Pause);
        }
        Ok(snapshot_of(&inner).await)
    }

    pub async fn resume(&self) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if state.status == "paused" && state.audio_loaded {
            state.status = "playing".to_owned();
            state.is_playing = true;
            drop(state);
            let _ = inner.commands.send(AudioCommand::Resume);
            return Ok(snapshot_of(&inner).await);
        }
        drop(state);
        self.toggle().await
    }

    pub async fn seek(&self, position_ms: i64) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        if !state.audio_loaded {
            return Err("This track is not ready to seek yet.".to_owned());
        }
        let duration = state.duration_ms.unwrap_or(i64::MAX).max(0);
        let target = position_ms.max(0).min(duration);
        state.position_ms = target;
        let generation = state.generation;
        drop(state);
        let _ = inner.commands.send(AudioCommand::Seek {
            generation,
            position_ms: target,
        });
        Ok(snapshot_of(&inner).await)
    }

    pub async fn set_volume(&self, volume: f32) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        let volume = volume.clamp(0.0, 1.0);
        state.volume = volume;
        drop(state);
        let _ = inner.commands.send(AudioCommand::SetVolume(volume));
        let _ = inner.store.save_volume(volume);
        Ok(snapshot_of(&inner).await)
    }

    pub async fn set_autoplay(&self, enabled: bool) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        inner
            .store
            .set_setting(AUTOPLAY_KEY, if enabled { "true" } else { "false" })
            .map_err(|error| format!("Could not save the autoplay setting: {error}"))?;
        let snapshot = {
            let mut state = inner.state.lock().await;
            state.autoplay = enabled;
            state.autoplay_error = None;
            state.autoplay_candidates.clear();
            state.autoplay_for = None;
            state.autoplay_request = None;
            snapshot_from(&state)
        };
        inner.emit(&snapshot);
        if enabled {
            schedule_autoplay(&inner).await;
        }
        Ok(snapshot_of(&inner).await)
    }

    pub async fn set_shuffle(&self, shuffle: bool) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let persisted = {
            let mut state = inner.state.lock().await;
            if state.shuffle != shuffle {
                state.shuffle = shuffle;
                if shuffle {
                    state.shuffle_remaining = state
                        .current
                        .clone()
                        .map(|current| shuffled_queue_ids(&state.queue, &current))
                        .unwrap_or_else(|| {
                            let mut ids: Vec<String> = state
                                .queue
                                .iter()
                                .map(|entry| entry.occurrence_id.clone())
                                .collect();
                            shuffle_ids(&mut ids);
                            ids
                        });
                } else {
                    state.shuffle_remaining.clear();
                }
                Some(persisted_from(&state))
            } else {
                None
            }
        };
        if let Some(persisted) = persisted {
            let _ = inner.store.save_queue(&persisted);
        }
        schedule_autoplay(&inner).await;
        Ok(snapshot_of(&inner).await)
    }

    pub async fn set_repeat(&self, repeat_mode: RepeatMode) -> Result<PlayerSnapshot, String> {
        let inner = self.inner.clone();
        let mut state = inner.state.lock().await;
        state.repeat_mode = repeat_mode;
        let persisted = persisted_from(&state);
        drop(state);
        let _ = inner.store.save_queue(&persisted);
        schedule_autoplay(&inner).await;
        Ok(snapshot_of(&inner).await)
    }
}

fn spawn_load(inner: Arc<PlayerInner>, generation: u64, occurrence_id: String) {
    tauri::async_runtime::spawn(async move {
        schedule_autoplay(&inner).await;
        if let Err(error) = load_and_play(inner.clone(), generation, &occurrence_id).await {
            let snapshot = {
                let mut state = inner.state.lock().await;
                if state.generation == generation
                    && state.current.as_deref() == Some(occurrence_id.as_str())
                {
                    state.status = "error".to_owned();
                    state.is_playing = false;
                    state.audio_loaded = false;
                    state.attempt = None;
                    state.error = Some(error);
                    Some(snapshot_from(&state))
                } else {
                    None
                }
            };
            if let Some(snapshot) = snapshot {
                inner.emit(&snapshot);
            }
            return;
        }
        // load_and_play updates playback state without returning a snapshot of
        // its own; publish the completed transition to the UI.
        let _ = snapshot_of(&inner).await;
    });
}

fn apply_track_detail_metadata(
    state: &mut PlayerState,
    occurrence_id: &str,
    detail: &crate::models::TrackDetail,
    duration_ms: Option<i64>,
) -> bool {
    let changed = {
        let Some(entry) = state
            .queue
            .iter_mut()
            .find(|entry| entry.occurrence_id == occurrence_id)
        else {
            return false;
        };
        let track = &mut entry.track;
        let mut changed = false;
        if let Some(duration_ms) = duration_ms {
            if track.duration_ms != Some(duration_ms) {
                track.duration_ms = Some(duration_ms);
                changed = true;
            }
        }
        if let Some(title) = detail.title.as_deref().filter(|title| !title.is_empty()) {
            if track.title != title {
                track.title = title.to_owned();
                changed = true;
            }
        }
        if let Some(artist_id) = detail.artist_id.as_deref() {
            if track.artist_id.as_deref() != Some(artist_id) {
                track.artist_id = Some(artist_id.to_owned());
                changed = true;
            }
        }
        if let Some(artist_name) = detail.artist_name.as_deref() {
            if track.artist_name.as_deref() != Some(artist_name) {
                track.artist_name = Some(artist_name.to_owned());
                changed = true;
            }
        }
        if let Some((artist_id, artist_name)) = detail.representative_release_artist() {
            if track.release_artist_id.as_deref() != Some(artist_id) {
                track.release_artist_id = Some(artist_id.to_owned());
                changed = true;
            }
            if track.release_artist_name.as_deref() != Some(artist_name) {
                track.release_artist_name = Some(artist_name.to_owned());
                changed = true;
            }
        }
        if let Some(release_id) = detail.release_id.as_deref() {
            if track.release_id.as_deref() != Some(release_id) {
                track.release_id = Some(release_id.to_owned());
                changed = true;
            }
        }
        if let Some(release_title) = detail.release_title.as_deref() {
            if track.release_title.as_deref() != Some(release_title) {
                track.release_title = Some(release_title.to_owned());
                changed = true;
            }
        }
        if let Some(release_year) = detail.release_year {
            if track.release_year != Some(release_year) {
                track.release_year = Some(release_year);
                changed = true;
            }
        }
        changed
    };
    if changed {
        state.queue_revision = state.queue_revision.wrapping_add(1);
    }
    changed
}

async fn load_and_play(
    inner: Arc<PlayerInner>,
    generation: u64,
    occurrence_id: &str,
) -> Result<(), String> {
    let track_id = {
        let state = inner.state.lock().await;
        if state.generation != generation {
            return Ok(());
        }
        if state.current.as_deref() != Some(occurrence_id) {
            return Ok(());
        }
        let Some(entry) = current_entry(&state) else {
            return Ok(());
        };
        entry.track.id.clone()
    };

    let detail = resolve_track_detail(&inner, &track_id).await?;
    let Some(asset) = detail.preferred_asset.as_ref() else {
        return Err("This track has no playable audio file.".to_owned());
    };
    if !asset.playable {
        return Err("This track's audio file is not currently available.".to_owned());
    }
    if asset.stream_url.trim().is_empty() {
        return Err("The server did not provide a stream for this track.".to_owned());
    }
    let duration = detail.duration_ms;
    let (metadata_snapshot, metadata_persisted) = {
        let mut state = inner.state.lock().await;
        if state.generation != generation || state.current.as_deref() != Some(occurrence_id) {
            return Ok(());
        }
        state.duration_ms = duration;
        let changed = apply_track_detail_metadata(&mut state, occurrence_id, &detail, duration);
        (
            changed.then(|| snapshot_from(&state)),
            changed.then(|| persisted_from(&state)),
        )
    };
    if let Some(persisted) = metadata_persisted {
        let _ = inner.store.save_queue(&persisted);
    }
    if let Some(snapshot) = metadata_snapshot {
        inner.emit(&snapshot);
    }

    let path = prepare_audio_file(&inner, generation, &detail, asset).await?;

    // Check and hand the file to the audio worker while holding the state lock.
    // State-changing commands take the same lock before sending Stop, so a stale
    // loader can never enqueue Play after a newer Stop.
    let mut state = inner.state.lock().await;
    if state.generation != generation || state.current.as_deref() != Some(occurrence_id) {
        return Ok(());
    }
    let _ = inner.commands.send(AudioCommand::Play { generation, path });
    state.status = "playing".to_owned();
    state.is_playing = true;
    state.audio_loaded = true;
    state.position_ms = 0;
    state.error = None;
    state.duration_ms = duration.or(state.duration_ms);
    let account_id = state
        .account_id
        .clone()
        .or_else(|| inner.session.active().map(|session| session.account.id));
    state.attempt = account_id.map(|account_id| ActiveAttempt {
        track_id: track_id.clone(),
        event_id: Uuid::new_v4().to_string(),
        account_id,
    });
    let prefetch = select_next_preview(&state);
    drop(state);
    if let Some(target_id) = prefetch {
        let prefetch_inner = inner.clone();
        tauri::async_runtime::spawn(async move {
            let next_track = {
                let state = prefetch_inner.state.lock().await;
                state
                    .queue
                    .iter()
                    .find(|entry| entry.occurrence_id == target_id)
                    .map(|entry| entry.track.clone())
            };
            if let Some(track) = next_track {
                if let Some(notifications) = prefetch_inner.notifications.clone() {
                    notifications.prefetch_artwork(&track).await;
                }
                if track.id != current_track_id(&prefetch_inner).await.unwrap_or_default() {
                    let _ = prepare_audio_for_track(&prefetch_inner, generation, &track.id).await;
                }
            }
        });
    }
    Ok(())
}

async fn current_track_id(inner: &Arc<PlayerInner>) -> Option<String> {
    let state = inner.state.lock().await;
    current_entry(&state).map(|entry| entry.track.id.clone())
}

async fn resolve_track_detail(
    inner: &Arc<PlayerInner>,
    track_id: &str,
) -> Result<crate::models::TrackDetail, String> {
    const DETAIL_TTL: Duration = Duration::from_secs(120);
    const DETAIL_MAX: usize = 160;
    {
        let cache = inner.detail_cache.lock().await;
        if let Some((detail, stored_at)) = cache.get(track_id) {
            if stored_at.elapsed() < DETAIL_TTL {
                return Ok(detail.clone());
            }
        }
    }
    let detail = inner.session.fetch_track_detail(track_id).await?;
    let mut cache = inner.detail_cache.lock().await;
    if cache.len() >= DETAIL_MAX {
        cache.retain(|_, (_, stored_at)| stored_at.elapsed() < DETAIL_TTL);
        if cache.len() >= DETAIL_MAX {
            cache.clear();
        }
    }
    cache.insert(track_id.to_owned(), (detail.clone(), Instant::now()));
    Ok(detail)
}

async fn prepare_audio_for_track(
    inner: &Arc<PlayerInner>,
    generation: u64,
    track_id: &str,
) -> Result<PathBuf, String> {
    let detail = resolve_track_detail(inner, track_id).await?;
    let Some(asset) = detail.preferred_asset.as_ref() else {
        return Err("This track has no playable audio file.".to_owned());
    };
    if !asset.playable || asset.stream_url.trim().is_empty() {
        return Err("This track is not currently available.".to_owned());
    }
    prepare_audio_file(inner, generation, &detail, asset).await
}

fn audio_cache_file_name(id: &str, asset_digest: Option<&str>, format: Option<&str>) -> String {
    let mut hasher = Sha256::new();
    hasher.update(id.as_bytes());
    hasher.update(b":");
    if let Some(digest) = asset_digest {
        hasher.update(digest.as_bytes());
    }
    let digest_bytes = hasher.finalize();
    let mut digest = String::with_capacity(digest_bytes.len() * 2);
    for byte in digest_bytes {
        let _ = write!(digest, "{byte:02x}");
    }
    let extension = format
        .unwrap_or("mp3")
        .chars()
        .filter(|character| character.is_ascii_alphanumeric())
        .collect::<String>();
    let extension = if extension.is_empty() {
        "mp3".to_owned()
    } else {
        extension.to_lowercase()
    };
    format!("{digest}.{extension}")
}

async fn prepare_audio_file(
    inner: &Arc<PlayerInner>,
    generation: u64,
    detail: &crate::models::TrackDetail,
    asset: &crate::models::PreferredAsset,
) -> Result<PathBuf, String> {
    let session = inner
        .session
        .active()
        .ok_or_else(|| "Sign in to your Melodee server first.".to_owned())?;
    let file_name =
        audio_cache_file_name(&detail.id, asset.digest.as_deref(), asset.format.as_deref());
    let directory = inner.cache_dir.join("audio");
    let _ = fs::create_dir_all(&directory);
    let path = directory.join(&file_name);
    if path.exists() {
        return Ok(path);
    }

    // Singleflight per cached file. Concurrent prefetch and direct selection of
    // the same track coordinate here; the waiter re-checks the final path after
    // the first download finishes.
    let lock = {
        let mut locks = inner.download_locks.lock().await;
        locks
            .entry(file_name.clone())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    };
    let result = {
        let _guard = lock.lock().await;
        if tokio::fs::try_exists(&path).await.unwrap_or(false) {
            Ok(())
        } else {
            download_audio_file(
                inner, generation, &session, asset, &directory, &file_name, &path,
            )
            .await
        }
    };
    release_download_lock(inner, &file_name, &lock).await;
    result.map(|()| path)
}

async fn release_download_lock(
    inner: &Arc<PlayerInner>,
    file_name: &str,
    lock: &Arc<tokio::sync::Mutex<()>>,
) {
    let mut locks = inner.download_locks.lock().await;
    let removable = locks
        .get(file_name)
        .is_some_and(|existing| Arc::ptr_eq(existing, lock) && Arc::strong_count(existing) == 2);
    if removable {
        locks.remove(file_name);
    }
}

async fn download_audio_file(
    inner: &Arc<PlayerInner>,
    generation: u64,
    session: &ActiveSession,
    asset: &crate::models::PreferredAsset,
    directory: &Path,
    file_name: &str,
    path: &Path,
) -> Result<(), String> {
    let url = resolve_media_url(&session.base_url, &asset.stream_url)?;
    let mut request = session
        .http
        .get(url)
        .bearer_auth(&session.token)
        .timeout(Duration::from_secs(600));
    if native_playback_presence(session.capabilities.as_ref()) {
        request = request.header("X-Melodee-Presence", "explicit");
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("Could not stream this track: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "The server refused to stream this track (HTTP {}).",
            status.as_u16()
        ));
    }
    if let Some(length) = response.content_length() {
        if length > 512 * 1024 * 1024 {
            return Err("This track file is unexpectedly large.".to_owned());
        }
    }
    let partial_path = directory.join(format!("{file_name}.{}.part", Uuid::new_v4()));
    let mut partial = PartialDownload::new(partial_path.clone());
    let mut file = tokio::fs::File::create(&partial_path)
        .await
        .map_err(|error| format!("Could not prepare the audio cache: {error}"))?;
    let mut response = response;
    loop {
        let chunk = response
            .chunk()
            .await
            .map_err(|error| format!("The audio stream was interrupted: {error}"))?;
        let Some(chunk) = chunk else {
            break;
        };
        {
            let state = inner.state.lock().await;
            if state.generation != generation {
                return Err("Playback moved on while this track was loading.".to_owned());
            }
        }
        file.write_all(&chunk)
            .await
            .map_err(|error| format!("Could not write the audio cache: {error}"))?;
    }
    file.flush()
        .await
        .map_err(|error| format!("Could not finish writing the audio cache: {error}"))?;
    drop(file);
    tokio::fs::rename(&partial_path, path)
        .await
        .map_err(|error| format!("Could not finish caching the track: {error}"))?;
    partial.disarm();
    let _ = prune_audio_cache(directory, path);
    Ok(())
}

struct PartialDownload {
    path: PathBuf,
    armed: bool,
}

impl PartialDownload {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for PartialDownload {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn prune_audio_cache(directory: &Path, protected: &Path) -> std::io::Result<()> {
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        if path.extension().and_then(|value| value.to_str()) == Some("part") {
            continue;
        }
        if let Ok(metadata) = entry.metadata() {
            if metadata.is_file() {
                total += metadata.len();
                files.push((
                    path,
                    metadata.len(),
                    metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                ));
            }
        }
    }
    if total <= AUDIO_CACHE_LIMIT_BYTES {
        return Ok(());
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    for (path, size, _) in files {
        if total <= AUDIO_CACHE_LIMIT_BYTES {
            break;
        }
        if path == protected {
            continue;
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
    Ok(())
}

async fn handle_natural_end(inner: &Arc<PlayerInner>, generation: u64) {
    let (snapshot, persisted, outgoing, played_ms, next) = {
        let mut state = inner.state.lock().await;
        if state.generation != generation || state.current.is_none() {
            return;
        }
        let played_ms = state
            .duration_ms
            .unwrap_or(state.position_ms)
            .max(state.position_ms);
        let outgoing = state.take_outgoing().map(|(attempt, _)| attempt);
        let mut target = select_next(&mut state, true);
        if target.is_none() && append_autoplay_candidates(&mut state) {
            target = select_next(&mut state, true);
        }
        let next = if let Some(target_id) = target {
            let duration = state
                .queue
                .iter()
                .find(|entry| entry.occurrence_id == target_id)
                .and_then(|entry| entry.track.duration_ms);
            let generation = state.begin_load(target_id.clone(), duration);
            state.queue_revision = state.queue_revision.wrapping_add(1);
            Some((generation, target_id))
        } else {
            state.finish_ended();
            state.position_ms = played_ms;
            None
        };
        let persisted = persisted_from(&state);
        let snapshot = snapshot_from(&state);
        (snapshot, persisted, outgoing, played_ms, next)
    };
    let _ = inner.store.save_queue(&persisted);
    if let Some(attempt) = outgoing {
        report_attempt(inner, attempt, played_ms, "completed");
    }
    inner.emit(&snapshot);
    if let Some((next_generation, target_id)) = next {
        spawn_load(inner.clone(), next_generation, target_id);
    }
}

fn trim_history(history: &mut Vec<String>) {
    if history.len() > HISTORY_LIMIT {
        let excess = history.len() - HISTORY_LIMIT;
        history.drain(0..excess);
    }
}

fn push_history(state: &mut PlayerState, id: String) {
    state.history.push(id);
    trim_history(&mut state.history);
}

fn current_entry(state: &PlayerState) -> Option<&QueueEntry> {
    let current = state.current.as_ref()?;
    state
        .queue
        .iter()
        .find(|entry| &entry.occurrence_id == current)
}

async fn snapshot_of(inner: &Arc<PlayerInner>) -> PlayerSnapshot {
    let snapshot = {
        let state = inner.state.lock().await;
        snapshot_from(&state)
    };
    inner.emit(&snapshot);
    snapshot
}

fn snapshot_from(state: &PlayerState) -> PlayerSnapshot {
    let current = current_entry(state);
    let position = state.current.as_ref().and_then(|current| {
        state
            .queue
            .iter()
            .position(|entry| &entry.occurrence_id == current)
    });
    PlayerSnapshot {
        status: state.status.clone(),
        is_playing: state.is_playing,
        current_occurrence_id: state.current.clone(),
        current_track: current.map(|entry| entry.track.clone()),
        queue_revision: state.queue_revision,
        queue_length: state.queue.len(),
        queue_position: position,
        shuffle: state.shuffle,
        repeat_mode: state.repeat_mode.clone(),
        volume: state.volume,
        position_ms: state.position_ms,
        duration_ms: state.duration_ms,
        error: state.error.clone(),
        can_go_next: can_go_next(state),
        can_go_previous: can_go_previous(state),
        autoplay: state.autoplay,
        autoplay_pending: state.autoplay_request.is_some(),
        autoplay_error: state.autoplay_error.clone(),
    }
}

fn persisted_from(state: &PlayerState) -> QueuePersisted {
    QueuePersisted {
        account_id: state.account_id.clone(),
        entries: state.queue.clone(),
        current_occurrence_id: state.current.clone(),
        shuffle: state.shuffle,
        repeat_mode: state.repeat_mode.clone(),
        volume: state.volume,
        shuffle_remaining: state.shuffle_remaining.clone(),
        history: state.history.clone(),
        queue_revision: state.queue_revision,
    }
}

fn can_go_next(state: &PlayerState) -> bool {
    if state.current.is_none() {
        return false;
    }
    if state.shuffle {
        return state
            .shuffle_remaining
            .iter()
            .any(|id| state.queue.iter().any(|entry| &entry.occurrence_id == id))
            || state.repeat_mode == RepeatMode::All;
    }
    let index = state.current.as_ref().and_then(|current| {
        state
            .queue
            .iter()
            .position(|entry| &entry.occurrence_id == current)
    });
    match index {
        Some(index) => index + 1 < state.queue.len() || state.repeat_mode == RepeatMode::All,
        None => false,
    }
}

fn can_go_previous(state: &PlayerState) -> bool {
    if state
        .history
        .iter()
        .any(|id| state.queue.iter().any(|entry| &entry.occurrence_id == id))
    {
        return true;
    }
    if state.shuffle {
        return false;
    }
    state
        .current
        .as_ref()
        .and_then(|current| {
            state
                .queue
                .iter()
                .position(|entry| &entry.occurrence_id == current)
        })
        .is_some_and(|index| index > 0)
}

fn autoplay_eligible(state: &PlayerState, current: &str) -> bool {
    state.autoplay
        && state.repeat_mode == RepeatMode::Off
        && matches!(state.status.as_str(), "loading" | "playing" | "paused")
        && state.current.as_deref() == Some(current)
        && select_next_preview(state).is_none()
}

fn filter_autoplay_candidates(state: &PlayerState, items: Vec<QueueTrack>) -> Vec<QueueTrack> {
    let mut seen: HashSet<String> = state
        .queue
        .iter()
        .map(|entry| entry.track.id.clone())
        .collect();
    items
        .into_iter()
        .filter(|track| track.available != Some(false) && seen.insert(track.id.clone()))
        .take(AUTOPLAY_BATCH_SIZE as usize)
        .collect()
}

/// Ask for the next batch when the current entry is the final one in the
/// planned playback. The result is only appended if that entry ends naturally.
async fn schedule_autoplay(inner: &Arc<PlayerInner>) {
    let request = {
        let mut state = inner.state.lock().await;
        let Some(current) = state.current.clone() else {
            return;
        };
        if !autoplay_eligible(&state, &current)
            || state.autoplay_for.as_deref() == Some(current.as_str())
            || state.autoplay_request.is_some()
        {
            return;
        }
        let Some(seed) = current_entry(&state).map(|entry| entry.track.id.clone()) else {
            return;
        };
        state.autoplay_request = Some((state.generation, current.clone()));
        state.autoplay_error = None;
        let snapshot = snapshot_from(&state);
        (snapshot, state.generation, current, seed)
    };
    let (snapshot, generation, occurrence, seed) = request;
    inner.emit(&snapshot);

    let inner = inner.clone();
    tauri::async_runtime::spawn(async move {
        let result = inner
            .session
            .fetch_autoplay(&seed, AUTOPLAY_BATCH_SIZE)
            .await;
        let snapshot = {
            let mut state = inner.state.lock().await;
            if state.generation != generation
                || state.current.as_deref() != Some(occurrence.as_str())
                || state.autoplay_request.as_ref() != Some(&(generation, occurrence.clone()))
            {
                return;
            }
            state.autoplay_request = None;
            if !state.autoplay {
                return;
            }
            state.autoplay_for = Some(occurrence);
            match result {
                Ok(items) => {
                    let items = filter_autoplay_candidates(&state, items);
                    if items.is_empty() {
                        state.autoplay_candidates.clear();
                        state.autoplay_error = Some(
                            "No more tracks are available. Playback will stop at the end of the queue."
                                .to_owned(),
                        );
                    } else {
                        state.autoplay_candidates = items;
                        state.autoplay_error = None;
                    }
                }
                Err(_) => {
                    state.autoplay_candidates.clear();
                    state.autoplay_error = Some(
                        "Autoplay is unavailable right now. Playback will stop at the end of the queue."
                            .to_owned(),
                    );
                }
            }
            Some(snapshot_from(&state))
        };
        if let Some(snapshot) = snapshot {
            inner.emit(&snapshot);
        }
    });
}

fn append_autoplay_candidates(state: &mut PlayerState) -> bool {
    if !state.autoplay || state.repeat_mode != RepeatMode::Off {
        return false;
    }
    let Some(current) = state.current.clone() else {
        return false;
    };
    if state.autoplay_for.as_deref() != Some(current.as_str()) {
        return false;
    }
    let candidates = std::mem::take(&mut state.autoplay_candidates);
    state.autoplay_for = None;
    state.autoplay_error = None;
    if candidates.is_empty() {
        return false;
    }
    let mut new_ids = Vec::with_capacity(candidates.len());
    for track in candidates {
        let occurrence_id = Uuid::new_v4().to_string();
        new_ids.push(occurrence_id.clone());
        state.queue.push(QueueEntry {
            occurrence_id,
            track,
        });
    }
    state.queue_revision = state.queue_revision.wrapping_add(1);
    if state.shuffle {
        shuffle_ids(&mut new_ids);
        state.shuffle_remaining = new_ids;
    }
    true
}

fn select_next(state: &mut PlayerState, natural: bool) -> Option<String> {
    let current = state.current.clone()?;
    if natural && state.repeat_mode == RepeatMode::One {
        return Some(current);
    }
    let target = if state.shuffle {
        let mut picked = None;
        while let Some(candidate) = state.shuffle_remaining.pop() {
            if candidate == current {
                continue;
            }
            if state
                .queue
                .iter()
                .any(|entry| entry.occurrence_id == candidate)
            {
                picked = Some(candidate);
                break;
            }
        }
        if picked.is_none() && state.repeat_mode == RepeatMode::All {
            let mut candidates: Vec<String> = state
                .queue
                .iter()
                .map(|entry| entry.occurrence_id.clone())
                .filter(|id| id != &current)
                .collect();
            shuffle_ids(&mut candidates);
            picked = candidates.pop();
            state.shuffle_remaining = candidates;
        }
        picked
    } else {
        let index = state
            .queue
            .iter()
            .position(|entry| entry.occurrence_id == current)?;
        if index + 1 < state.queue.len() {
            Some(state.queue[index + 1].occurrence_id.clone())
        } else if state.repeat_mode == RepeatMode::All && !state.queue.is_empty() {
            Some(state.queue[0].occurrence_id.clone())
        } else {
            None
        }
    };
    if let Some(next) = &target {
        if next != &current {
            push_history(state, current);
        }
    }
    target
}

fn select_next_preview(state: &PlayerState) -> Option<String> {
    let current = state.current.clone()?;
    if state.repeat_mode == RepeatMode::One {
        return None;
    }
    if state.shuffle {
        return state.shuffle_remaining.iter().rev().find_map(|candidate| {
            if candidate == &current {
                None
            } else {
                Some(candidate.clone())
            }
        });
    }
    let index = state
        .queue
        .iter()
        .position(|entry| entry.occurrence_id == current)?;
    if index + 1 < state.queue.len() {
        Some(state.queue[index + 1].occurrence_id.clone())
    } else if state.repeat_mode == RepeatMode::All {
        state.queue.first().map(|entry| entry.occurrence_id.clone())
    } else {
        None
    }
}

fn select_previous(state: &mut PlayerState) -> Option<String> {
    let current = state.current.clone()?;
    while let Some(candidate) = state.history.pop() {
        if candidate == current {
            continue;
        }
        if state
            .queue
            .iter()
            .any(|entry| entry.occurrence_id == candidate)
        {
            return Some(candidate);
        }
    }
    if state.shuffle {
        return None;
    }
    let index = state
        .queue
        .iter()
        .position(|entry| entry.occurrence_id == current)?;
    if index > 0 {
        Some(state.queue[index - 1].occurrence_id.clone())
    } else {
        None
    }
}

fn shuffled_queue_ids(queue: &[QueueEntry], current: &str) -> Vec<String> {
    let mut ids: Vec<String> = queue
        .iter()
        .map(|entry| entry.occurrence_id.clone())
        .filter(|id| id != current)
        .collect();
    shuffle_ids(&mut ids);
    ids
}

fn shuffled_start(entries: &[QueueEntry]) -> Option<(String, Vec<String>)> {
    let ids: Vec<String> = entries
        .iter()
        .map(|entry| entry.occurrence_id.clone())
        .collect();
    if ids.is_empty() {
        return None;
    }
    let start_index = random_index(ids.len());
    let start_id = ids[start_index].clone();
    let mut remaining = ids;
    remaining.remove(start_index);
    shuffle_ids(&mut remaining);
    Some((start_id, remaining))
}

fn random_index(length: usize) -> usize {
    if length <= 1 {
        0
    } else {
        fastrand::usize(..length)
    }
}

fn shuffle_ids(ids: &mut [String]) {
    fastrand::shuffle(ids);
}

fn insert_ids_random(existing: &mut Vec<String>, ids: Vec<String>) {
    for id in ids {
        let position = fastrand::usize(..=existing.len());
        existing.insert(position, id);
    }
}

fn report_attempt(
    inner: &Arc<PlayerInner>,
    attempt: ActiveAttempt,
    played_ms: i64,
    completion: &str,
) {
    if played_ms <= 0 && completion != "completed" {
        return;
    }
    let payload = json!({
        "eventId": attempt.event_id,
        "trackId": attempt.track_id,
        "playedMs": played_ms.max(0),
        "completion": completion,
        "occurredAtMillis": now_millis(),
    });
    if let Err(error) = inner
        .store
        .enqueue_outbox(&attempt.account_id, &attempt.event_id, &payload)
    {
        eprintln!("warning: could not queue playback report: {error}");
        return;
    }
    let session = inner.session.clone();
    tauri::async_runtime::spawn(async move {
        session.flush_outbox().await;
    });
}

pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::QueueTrack;

    fn entry(id: &str) -> QueueEntry {
        QueueEntry {
            occurrence_id: id.to_owned(),
            track: QueueTrack {
                id: format!("track-{id}"),
                title: format!("Track {id}"),
                artist_id: None,
                artist_name: None,
                release_artist_id: None,
                release_artist_name: None,
                release_id: None,
                release_title: None,
                release_year: None,
                duration_ms: Some(100_000),
                available: Some(true),
            },
        }
    }

    struct TestPlayer {
        player: PlayerService,
        store: Arc<Store>,
        cache: PathBuf,
    }

    impl Drop for TestPlayer {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.cache);
        }
    }

    fn test_player() -> TestPlayer {
        let store = Arc::new(Store::open(Path::new(":memory:")).unwrap());
        let session = Arc::new(SessionStore::new(store.clone()));
        let cache = std::env::temp_dir().join(format!("melojam-player-{}", Uuid::new_v4()));
        let player = PlayerService::new(store.clone(), session, cache.clone());
        TestPlayer {
            player,
            store,
            cache,
        }
    }

    fn tracks(ids: &[&str]) -> Vec<QueueTrack> {
        ids.iter().map(|id| entry(id).track).collect()
    }

    fn occurrence_for(queue: &PlayerQueue, track_id: &str) -> String {
        queue
            .entries
            .iter()
            .find(|entry| entry.track.id == track_id)
            .unwrap_or_else(|| panic!("missing track {track_id}"))
            .occurrence_id
            .clone()
    }

    fn queue_persisted(account_id: &str, ids: &[&str], current: Option<&str>) -> QueuePersisted {
        QueuePersisted {
            account_id: Some(account_id.to_owned()),
            entries: ids.iter().map(|id| entry(id)).collect(),
            current_occurrence_id: current.map(str::to_owned),
            shuffle: false,
            repeat_mode: RepeatMode::Off,
            volume: 0.8,
            shuffle_remaining: Vec::new(),
            history: Vec::new(),
            queue_revision: 1,
        }
    }

    fn state(ids: &[&str], current: &str) -> PlayerState {
        PlayerState {
            queue: ids.iter().map(|id| entry(id)).collect(),
            current: Some(current.to_owned()),
            shuffle: false,
            repeat_mode: RepeatMode::Off,
            volume: 0.8,
            status: "playing".to_owned(),
            is_playing: true,
            audio_loaded: true,
            position_ms: 0,
            duration_ms: Some(100_000),
            error: None,
            queue_revision: 1,
            shuffle_remaining: Vec::new(),
            history: Vec::new(),
            generation: 1,
            attempt: None,
            account_id: None,
            autoplay: false,
            autoplay_candidates: Vec::new(),
            autoplay_for: None,
            autoplay_request: None,
            autoplay_error: None,
        }
    }

    #[test]
    fn autoplay_candidates_are_appended_as_ordinary_queue_entries() {
        let mut player = state(&["a"], "a");
        player.autoplay = true;
        player.autoplay_for = Some("a".to_owned());
        player.autoplay_candidates = tracks(&["b", "c"]);
        assert_eq!(player.autoplay_error, None);

        assert!(append_autoplay_candidates(&mut player));
        assert_eq!(player.queue.len(), 3);
        assert!(player.autoplay_candidates.is_empty());
        assert_eq!(player.autoplay_for, None);
        assert_eq!(player.queue_revision, 2);

        let next = select_next(&mut player, true).expect("the first candidate plays next");
        let next_track = player
            .queue
            .iter()
            .find(|entry| entry.occurrence_id == next)
            .map(|entry| entry.track.id.as_str());
        assert_eq!(next_track, Some("track-b"));
    }

    #[test]
    fn autoplay_only_waits_for_a_natural_end_and_is_off_by_default() {
        let mut player = state(&["a", "b"], "a");
        assert!(!autoplay_eligible(&player, "a"));
        player.autoplay = true;
        assert!(!autoplay_eligible(&player, "a"));

        let mut player = state(&["a"], "a");
        assert!(!autoplay_eligible(&player, "a"));
        player.autoplay = true;
        player.autoplay_for = Some("a".to_owned());
        player.autoplay_candidates = tracks(&["b"]);
        assert_eq!(select_next(&mut player, false), None);
        assert_eq!(player.queue.len(), 1);

        player.repeat_mode = RepeatMode::All;
        assert!(!autoplay_eligible(&player, "a"));
        player.repeat_mode = RepeatMode::One;
        assert!(!autoplay_eligible(&player, "a"));
    }

    #[test]
    fn autoplay_candidates_exclude_queued_and_duplicate_tracks() {
        let player = state(&["a"], "a");
        let candidates = tracks(&["b", "a", "b", "c"]);
        let filtered = filter_autoplay_candidates(&player, candidates);
        let ids: Vec<&str> = filtered.iter().map(|track| track.id.as_str()).collect();
        assert_eq!(ids, vec!["track-b", "track-c"]);
    }

    #[test]
    fn autoplay_does_not_append_when_switched_off_or_when_repeating() {
        let mut player = state(&["a"], "a");
        player.autoplay = true;
        player.autoplay_for = Some("a".to_owned());
        player.autoplay_candidates = tracks(&["b"]);
        player.repeat_mode = RepeatMode::All;
        assert!(!append_autoplay_candidates(&mut player));
        assert_eq!(player.queue.len(), 1);

        player.repeat_mode = RepeatMode::Off;
        player.autoplay = false;
        assert!(!append_autoplay_candidates(&mut player));
        assert_eq!(player.queue.len(), 1);
    }

    #[test]
    fn autoplay_append_respects_shuffle() {
        let mut player = state(&["a"], "a");
        player.autoplay = true;
        player.autoplay_for = Some("a".to_owned());
        player.autoplay_candidates = tracks(&["b", "c"]);
        player.shuffle = true;
        assert!(append_autoplay_candidates(&mut player));
        assert_eq!(player.shuffle_remaining.len(), 2);
        let next = select_next(&mut player, true).expect("shuffle picks a candidate");
        let next_track = player
            .queue
            .iter()
            .find(|entry| entry.occurrence_id == next)
            .map(|entry| entry.track.id.clone());
        assert!(matches!(next_track.as_deref(), Some("track-b" | "track-c")));
    }

    #[test]
    fn detail_metadata_carries_the_release_main_artist_into_the_queue_entry() {
        let mut player = state(&["a"], "a");
        let detail: crate::models::TrackDetail = serde_json::from_str(
            r#"{
                "id": "track-a",
                "title": "Track a",
                "durationMs": 123456,
                "artistId": "performer",
                "artistName": "Performer",
                "releaseId": "release-a",
                "releaseTitle": "Album",
                "releaseYear": 2001,
                "memberships": [
                    {
                        "releaseId": "release-a",
                        "isAddition": false,
                        "releaseMainArtistId": "artist-a",
                        "releaseMainArtistName": "Main Artist"
                    }
                ]
            }"#,
        )
        .unwrap();
        assert!(apply_track_detail_metadata(
            &mut player,
            "a",
            &detail,
            Some(123_456)
        ));
        let track = &player.queue[0].track;
        assert_eq!(track.artist_name.as_deref(), Some("Performer"));
        assert_eq!(track.release_artist_id.as_deref(), Some("artist-a"));
        assert_eq!(track.release_artist_name.as_deref(), Some("Main Artist"));
        assert_eq!(track.release_id.as_deref(), Some("release-a"));
        assert_eq!(player.queue_revision, 2);
        assert!(!apply_track_detail_metadata(
            &mut player,
            "a",
            &detail,
            Some(123_456)
        ));
        assert_eq!(player.queue_revision, 2);
    }

    #[test]
    fn history_is_capped_to_the_most_recent_entries() {
        let mut player = state(&["a"], "a");
        for index in 0..(HISTORY_LIMIT + 25) {
            push_history(&mut player, format!("entry-{index}"));
        }
        assert_eq!(player.history.len(), HISTORY_LIMIT);
        assert_eq!(player.history.first().unwrap(), "entry-25");
        assert_eq!(
            player.history.last().unwrap(),
            &format!("entry-{}", HISTORY_LIMIT + 24)
        );
    }

    #[test]
    fn next_advances_in_order_and_records_history() {
        let mut queue = state(&["a", "b", "c"], "a");
        let next = select_next(&mut queue, false);
        assert_eq!(next.as_deref(), Some("b"));
        queue.current = next;
        assert_eq!(queue.history, vec!["a".to_owned()]);
        let next = select_next(&mut queue, false);
        assert_eq!(next.as_deref(), Some("c"));
        queue.current = next;
        assert_eq!(queue.history, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(select_next(&mut queue, false), None);
    }

    #[test]
    fn repeat_all_wraps_the_queue() {
        let mut queue = state(&["a", "b"], "b");
        queue.repeat_mode = RepeatMode::All;
        assert_eq!(select_next(&mut queue, false).as_deref(), Some("a"));
        let mut natural = state(&["a", "b"], "b");
        natural.repeat_mode = RepeatMode::All;
        assert_eq!(select_next(&mut natural, true).as_deref(), Some("a"));
    }

    #[test]
    fn repeat_one_only_repeats_naturally() {
        let mut queue = state(&["a", "b"], "a");
        queue.repeat_mode = RepeatMode::One;
        assert_eq!(select_next(&mut queue, true).as_deref(), Some("a"));
        assert_eq!(select_next(&mut queue, false).as_deref(), Some("b"));
    }

    #[test]
    fn shuffle_consumes_remaining_without_duplicates() {
        let mut queue = state(&["a", "b", "c", "d"], "a");
        queue.shuffle = true;
        queue.shuffle_remaining = vec!["b".to_owned(), "c".to_owned(), "d".to_owned()];
        let first = select_next(&mut queue, false).unwrap();
        let second = select_next(&mut queue, false).unwrap();
        let third = select_next(&mut queue, false).unwrap();
        assert_eq!(queue.shuffle_remaining.len(), 0);
        assert_eq!(select_next(&mut queue, false), None);
        let mut seen = vec![first.clone(), second.clone(), third.clone()];
        seen.sort();
        seen.dedup();
        assert_eq!(seen, vec!["b".to_owned(), "c".to_owned(), "d".to_owned()]);
    }

    #[test]
    fn previous_uses_history_before_queue_order() {
        let mut queue = state(&["a", "b", "c"], "c");
        queue.history = vec!["a".to_owned(), "b".to_owned()];
        assert_eq!(select_previous(&mut queue).as_deref(), Some("b"));
        assert_eq!(select_previous(&mut queue).as_deref(), Some("a"));
        let mut no_history = state(&["a", "b", "c"], "b");
        assert_eq!(select_previous(&mut no_history).as_deref(), Some("a"));
    }

    #[test]
    fn shuffled_start_selects_a_track_and_keeps_the_rest() {
        let entries: Vec<QueueEntry> = ["a", "b", "c", "d"].into_iter().map(entry).collect();
        let (start, mut remaining) = shuffled_start(&entries).expect("entries exist");
        assert!(entries.iter().any(|entry| entry.occurrence_id == start));
        assert_eq!(remaining.len(), entries.len() - 1);
        assert!(!remaining.iter().any(|id| id == &start));
        let mut combined = std::mem::take(&mut remaining);
        combined.push(start);
        combined.sort();
        let mut original: Vec<String> = entries
            .iter()
            .map(|entry| entry.occurrence_id.clone())
            .collect();
        original.sort();
        assert_eq!(combined, original);
        assert_eq!(shuffled_start(&[]), None);
    }

    #[test]
    fn shuffle_permutation_preserves_members() {
        let mut ids: Vec<String> = (0..100).map(|index| format!("id-{index}")).collect();
        let original: Vec<String> = ids.clone();
        shuffle_ids(&mut ids);
        ids.sort();
        let mut sorted_original = original;
        sorted_original.sort();
        assert_eq!(ids, sorted_original);
    }

    #[tokio::test]
    async fn play_tracks_clamps_the_start_index_and_builds_shuffle_remaining() {
        let env = test_player();
        env.player
            .play_tracks(PlayTracksRequest {
                tracks: tracks(&["a", "b", "c"]),
                start_index: 99,
                shuffle: None,
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let current = queue.current_occurrence_id.clone().unwrap();
        let current_track = queue
            .entries
            .iter()
            .find(|entry| entry.occurrence_id == current)
            .unwrap();
        assert_eq!(current_track.track.id, "track-c");

        env.player
            .play_tracks(PlayTracksRequest {
                tracks: tracks(&["a", "b", "c"]),
                start_index: 0,
                shuffle: Some(true),
            })
            .await
            .unwrap();
        let state = env.player.inner.state.lock().await;
        assert!(state.shuffle);
        let current = state.current.clone().unwrap();
        assert_eq!(state.shuffle_remaining.len(), 2);
        assert!(!state.shuffle_remaining.contains(&current));
    }

    #[tokio::test]
    async fn enqueue_next_inserts_after_current_and_respects_shuffle() {
        let env = test_player();
        env.player
            .play_tracks(PlayTracksRequest {
                tracks: tracks(&["a", "b", "c"]),
                start_index: 0,
                shuffle: None,
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let current = queue.current_occurrence_id.clone().unwrap();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["d"]),
                mode: "next".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let current_index = queue
            .entries
            .iter()
            .position(|entry| entry.occurrence_id == current)
            .unwrap();
        assert_eq!(queue.entries[current_index + 1].track.id, "track-d");

        env.player.set_shuffle(true).await.unwrap();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["e"]),
                mode: "next".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let added = occurrence_for(&queue, "track-e");
        let state = env.player.inner.state.lock().await;
        assert_eq!(state.shuffle_remaining.last(), Some(&added));
    }

    #[tokio::test]
    async fn enqueue_end_appends_and_shuffles_without_a_current_track() {
        let env = test_player();
        env.player.set_shuffle(true).await.unwrap();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        assert!(queue.current_occurrence_id.is_none());
        let mut ids: Vec<String> = queue
            .entries
            .iter()
            .map(|entry| entry.occurrence_id.clone())
            .collect();
        ids.sort();
        let state = env.player.inner.state.lock().await;
        let mut remaining = state.shuffle_remaining.clone();
        remaining.sort();
        assert_eq!(remaining, ids);
    }

    #[tokio::test]
    async fn remove_entry_rejects_current_and_cleans_shuffle_and_history() {
        let env = test_player();
        env.player
            .play_tracks(PlayTracksRequest {
                tracks: tracks(&["a", "b", "c"]),
                start_index: 1,
                shuffle: None,
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let current = queue.current_occurrence_id.clone().unwrap();
        let remove = occurrence_for(&queue, "track-a");
        let other = occurrence_for(&queue, "track-c");
        {
            let mut state = env.player.inner.state.lock().await;
            state.history = vec![remove.clone()];
            state.shuffle_remaining = vec![remove.clone(), other];
            state.shuffle = true;
        }
        let before = env.player.snapshot().await.queue_revision;
        env.player.remove_entry(&remove).await.unwrap();
        let queue = env.player.queue().await;
        assert!(!queue
            .entries
            .iter()
            .any(|entry| entry.occurrence_id == remove));
        let state = env.player.inner.state.lock().await;
        assert!(!state.history.contains(&remove));
        assert!(!state.shuffle_remaining.contains(&remove));
        assert!(state.queue_revision > before);
        drop(state);
        assert!(env.player.remove_entry(&current).await.is_err());
    }

    #[tokio::test]
    async fn move_entry_swaps_adjacent_entries() {
        let env = test_player();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b", "c"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let second = occurrence_for(&queue, "track-b");
        env.player.move_entry(&second, -1).await.unwrap();
        let queue = env.player.queue().await;
        let ids: Vec<&str> = queue
            .entries
            .iter()
            .map(|entry| entry.track.id.as_str())
            .collect();
        assert_eq!(ids, vec!["track-b", "track-a", "track-c"]);
    }

    #[tokio::test]
    async fn clear_queue_and_detach_account_reset_the_queue_and_revisions() {
        let env = test_player();
        env.player.attach_account("account-a").await;
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let before_clear = env.player.snapshot().await.queue_revision;
        let cleared = env.player.clear_queue().await.unwrap();
        assert_eq!(cleared.queue_revision, before_clear + 1);
        assert!(cleared.current_occurrence_id.is_none());
        assert_eq!(cleared.queue_length, 0);
        assert_eq!(cleared.status, "idle");

        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["c"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let saved_before = env.store.load_queue("account-a").unwrap().unwrap();
        let before_detach = env.player.snapshot().await.queue_revision;
        env.player.detach_account().await;
        let detached = env.player.snapshot().await;
        assert_eq!(detached.queue_revision, before_detach + 1);
        assert_eq!(detached.queue_length, 0);
        assert_eq!(detached.status, "idle");
        let saved_after = env.store.load_queue("account-a").unwrap().unwrap();
        assert_eq!(saved_after.entries.len(), saved_before.entries.len());
    }

    #[tokio::test]
    async fn attach_account_replaces_the_queue_and_validates_current() {
        let env = test_player();
        env.store
            .save_queue(&queue_persisted(
                "account-b",
                &["b1", "b2"],
                Some("missing"),
            ))
            .unwrap();
        env.player.attach_account("account-a").await;
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a1"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        env.player.attach_account("account-b").await;
        let queue = env.player.queue().await;
        let track_ids: Vec<&str> = queue
            .entries
            .iter()
            .map(|entry| entry.track.id.as_str())
            .collect();
        assert_eq!(track_ids, vec!["track-b1", "track-b2"]);
        assert_eq!(
            queue.current_occurrence_id.as_deref(),
            Some(queue.entries[0].occurrence_id.as_str())
        );
    }

    #[tokio::test]
    async fn shuffle_and_repeat_round_trip_through_the_store() {
        let env = test_player();
        env.player.attach_account("account-a").await;
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        env.player.set_shuffle(true).await.unwrap();
        env.player.set_repeat(RepeatMode::All).await.unwrap();
        let saved = env.store.load_queue("account-a").unwrap().unwrap();
        assert!(saved.shuffle);
        assert_eq!(saved.repeat_mode, RepeatMode::All);
    }

    #[tokio::test]
    async fn move_entry_shifts_intervening_entries_down() {
        let env = test_player();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b", "c", "d", "e"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let first = occurrence_for(&queue, "track-a");
        env.player.move_entry(&first, 3).await.unwrap();
        let queue = env.player.queue().await;
        let ids: Vec<&str> = queue
            .entries
            .iter()
            .map(|entry| entry.track.id.as_str())
            .collect();
        assert_eq!(
            ids,
            vec!["track-b", "track-c", "track-d", "track-a", "track-e"]
        );
    }

    #[tokio::test]
    async fn move_entry_shifts_intervening_entries_up() {
        let env = test_player();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b", "c", "d", "e"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let queue = env.player.queue().await;
        let last = occurrence_for(&queue, "track-e");
        env.player.move_entry(&last, -4).await.unwrap();
        let queue = env.player.queue().await;
        let ids: Vec<&str> = queue
            .entries
            .iter()
            .map(|entry| entry.track.id.as_str())
            .collect();
        assert_eq!(
            ids,
            vec!["track-e", "track-a", "track-b", "track-c", "track-d"]
        );
    }

    #[tokio::test]
    async fn move_entry_ignores_same_position_and_out_of_range_offsets() {
        let env = test_player();
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a", "b"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let before = env.player.snapshot().await.queue_revision;
        let queue = env.player.queue().await;
        let first = occurrence_for(&queue, "track-a");
        env.player.move_entry(&first, 0).await.unwrap();
        env.player.move_entry(&first, 99).await.unwrap();
        assert_eq!(env.player.snapshot().await.queue_revision, before);
        assert!(env.player.move_entry("missing", 1).await.is_err());
    }

    #[tokio::test]
    async fn set_volume_writes_only_the_volume_setting() {
        let env = test_player();
        env.player.attach_account("account-a").await;
        env.player
            .enqueue(EnqueueRequest {
                tracks: tracks(&["a"]),
                mode: "end".to_owned(),
            })
            .await
            .unwrap();
        let before = env.store.get_setting("player.queue.account-a").unwrap();
        env.player.set_volume(0.25).await.unwrap();
        assert_eq!(env.store.load_volume(), Some(0.25));
        assert_eq!(
            env.store.get_setting("player.queue.account-a").unwrap(),
            before
        );
    }

    #[tokio::test]
    async fn attach_account_restores_volume_and_falls_back_to_legacy_queue_volume() {
        let env = test_player();
        let mut legacy = queue_persisted("account-a", &["a"], None);
        legacy.volume = 0.37;
        env.store.save_queue(&legacy).unwrap();
        env.player.attach_account("account-a").await;
        assert_eq!(env.player.snapshot().await.volume, 0.37);
        assert_eq!(env.store.load_volume(), Some(0.37));

        let mut second = queue_persisted("account-b", &["b"], None);
        second.volume = 0.37;
        env.store.save_queue(&second).unwrap();
        env.store.save_volume(0.25).unwrap();
        env.player.attach_account("account-b").await;
        assert_eq!(env.player.snapshot().await.volume, 0.25);
    }

    #[tokio::test]
    async fn queued_report_keeps_the_attempt_account_without_an_active_session() {
        let env = test_player();
        report_attempt(
            &env.player.inner,
            ActiveAttempt {
                track_id: "track-a".to_owned(),
                event_id: "event-a".to_owned(),
                account_id: "account-a".to_owned(),
            },
            1_000,
            "skipped",
        );
        let due = env
            .store
            .list_outbox_due("account-a", now_millis() + 1_000)
            .unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].0, "event-a");
    }

    #[test]
    fn audio_cache_file_names_are_digest_only_for_hostile_ids() {
        let cache = Path::new("cache");
        for id in ["../../x", "a/b", "..", "", "track ok"] {
            for format in [None, Some("../MP3")] {
                let name = audio_cache_file_name(id, Some("asset-digest"), format);
                assert!(!name.contains('/'));
                assert!(!name.contains('\\'));
                let (digest, extension) = name.split_once('.').expect("digest and extension");
                assert_eq!(digest.len(), 64);
                assert!(digest
                    .bytes()
                    .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')));
                assert!(!extension.is_empty());
                assert!(extension
                    .chars()
                    .all(|character| character.is_ascii_alphanumeric()));
                assert!(cache.join(&name).starts_with(cache));
            }
        }
    }

    #[test]
    fn output_stall_detection_waits_five_seconds_and_ignores_paused_or_empty_outputs() {
        let start = Instant::now();
        assert!(!output_stalled(start, start, false, false));
        assert!(!output_stalled(
            start,
            start + Duration::from_millis(4_900),
            false,
            false
        ));
        assert!(output_stalled(
            start,
            start + Duration::from_secs(5),
            false,
            false
        ));
        assert!(!output_stalled(
            start,
            start + Duration::from_secs(10),
            false,
            true
        ));
        assert!(!output_stalled(
            start,
            start + Duration::from_secs(10),
            true,
            false
        ));
    }
}
