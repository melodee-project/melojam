//! Capability-gated native playback presence.
//!
//! Presence is operational state for Melodee's now-playing surfaces, not a
//! listening fact. This module owns the pure state machine that turns player
//! observations into the newest applicable update or clear. The player polls it
//! and sends best-effort HTTP requests; failures never enter the play outbox.

use std::time::{Duration, Instant};

use serde::Serialize;
use uuid::Uuid;

pub const PRESENCE_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(5);
const MAX_PRESENCE_MS: i64 = 86_400_000;
const MAX_LISTENED_TICK_MS: i64 = 15_000;
const POSITION_DRIFT_TOLERANCE_MS: i64 = 2_000;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PresenceScope {
    pub server_url: String,
    pub account_id: String,
}

impl PresenceScope {
    pub fn new(server_url: &str, account_id: &str) -> Self {
        Self {
            server_url: server_url.trim_end_matches('/').to_owned(),
            account_id: account_id.to_owned(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PresenceState {
    Playing,
    Paused,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceUpdate {
    pub track_id: String,
    pub playback_id: String,
    pub position_ms: i64,
    pub played_ms: i64,
    pub state: PresenceState,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PresenceChange {
    Update(PresenceUpdate),
    Clear {
        track_id: String,
        playback_id: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PresenceAction {
    pub scope: PresenceScope,
    pub change: PresenceChange,
}

#[derive(Clone, Debug)]
pub struct PresenceObservation<'a> {
    pub now: Instant,
    pub scope: Option<&'a PresenceScope>,
    pub enabled: bool,
    pub generation: u64,
    pub track_id: Option<&'a str>,
    pub audio_loaded: bool,
    pub is_playing: bool,
    pub position_ms: i64,
}

struct PresenceAttempt {
    scope: PresenceScope,
    generation: u64,
    track_id: String,
    playback_id: String,
    position_ms: i64,
    played_ms: i64,
    playing: bool,
    last_tick: Instant,
    last_report: Instant,
}

/// Coalesces player state into one current presence occurrence. A started
/// occurrence gets a fresh playback id; the server's replacement rules make a
/// newer report safe even when an older request arrives late.
#[derive(Default)]
pub struct PresenceMonitor {
    attempt: Option<PresenceAttempt>,
}

impl PresenceMonitor {
    pub fn observe(&mut self, observation: &PresenceObservation<'_>) -> Option<PresenceAction> {
        let Some(scope) = observation.scope else {
            self.attempt = None;
            return None;
        };
        if !observation.enabled {
            self.attempt = None;
            return None;
        }
        let Some(track_id) = observation.track_id else {
            return self.clear();
        };
        if !observation.audio_loaded {
            return self.clear();
        }
        if self
            .attempt
            .as_ref()
            .is_some_and(|attempt| attempt.scope != *scope)
        {
            return self.clear();
        }
        if self.attempt.as_ref().is_some_and(|attempt| {
            attempt.generation != observation.generation || attempt.track_id != track_id
        }) {
            if !observation.is_playing {
                return self.clear();
            }
            return self.start_attempt(scope, observation, track_id);
        }

        if self.attempt.is_none() {
            if !observation.is_playing {
                return None;
            }
            return self.start_attempt(scope, observation, track_id);
        }

        let attempt = self.attempt.as_mut()?;
        let elapsed_ms = i64::try_from(
            observation
                .now
                .saturating_duration_since(attempt.last_tick)
                .as_millis(),
        )
        .unwrap_or(i64::MAX);
        let playing = observation.is_playing;
        if attempt.playing {
            attempt.played_ms = clamp(
                attempt
                    .played_ms
                    .saturating_add(elapsed_ms.min(MAX_LISTENED_TICK_MS)),
            );
        }
        let position_ms = clamp(observation.position_ms);
        let expected_position_delta = if attempt.playing {
            elapsed_ms.min(MAX_LISTENED_TICK_MS)
        } else {
            0
        };
        let seeked = (position_ms.saturating_sub(attempt.position_ms) - expected_position_delta)
            .abs()
            > POSITION_DRIFT_TOLERANCE_MS;
        let state_changed = attempt.playing != playing;
        let heartbeat = playing
            && observation
                .now
                .saturating_duration_since(attempt.last_report)
                >= PRESENCE_HEARTBEAT_INTERVAL;
        attempt.position_ms = position_ms;
        attempt.playing = playing;
        attempt.last_tick = observation.now;
        if !state_changed && !seeked && !heartbeat {
            return None;
        }
        attempt.last_report = observation.now;
        Some(PresenceAction {
            scope: attempt.scope.clone(),
            change: PresenceChange::Update(update_for(attempt)),
        })
    }

    fn start_attempt(
        &mut self,
        scope: &PresenceScope,
        observation: &PresenceObservation<'_>,
        track_id: &str,
    ) -> Option<PresenceAction> {
        let attempt = PresenceAttempt {
            scope: scope.clone(),
            generation: observation.generation,
            track_id: track_id.to_owned(),
            playback_id: Uuid::new_v4().to_string(),
            position_ms: clamp(observation.position_ms),
            played_ms: 0,
            playing: true,
            last_tick: observation.now,
            last_report: observation.now,
        };
        let action = PresenceAction {
            scope: scope.clone(),
            change: PresenceChange::Update(update_for(&attempt)),
        };
        self.attempt = Some(attempt);
        Some(action)
    }

    fn clear(&mut self) -> Option<PresenceAction> {
        let attempt = self.attempt.take()?;
        Some(PresenceAction {
            scope: attempt.scope,
            change: PresenceChange::Clear {
                track_id: attempt.track_id,
                playback_id: attempt.playback_id,
            },
        })
    }
}

fn update_for(attempt: &PresenceAttempt) -> PresenceUpdate {
    PresenceUpdate {
        track_id: attempt.track_id.clone(),
        playback_id: attempt.playback_id.clone(),
        position_ms: clamp(attempt.position_ms),
        played_ms: clamp(attempt.played_ms),
        state: if attempt.playing {
            PresenceState::Playing
        } else {
            PresenceState::Paused
        },
    }
}

fn clamp(value: i64) -> i64 {
    value.clamp(0, MAX_PRESENCE_MS)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scope() -> PresenceScope {
        PresenceScope::new("https://music.example", "account-a")
    }

    fn observation<'a>(
        now: Instant,
        scope: &'a PresenceScope,
        generation: u64,
        track_id: &'a str,
        playing: bool,
        position_ms: i64,
    ) -> PresenceObservation<'a> {
        PresenceObservation {
            now,
            scope: Some(scope),
            enabled: true,
            generation,
            track_id: Some(track_id),
            audio_loaded: true,
            is_playing: playing,
            position_ms,
        }
    }

    fn update(action: PresenceAction) -> PresenceUpdate {
        match action.change {
            PresenceChange::Update(update) => update,
            PresenceChange::Clear { .. } => panic!("expected an update"),
        }
    }

    fn clear(action: PresenceAction) -> (String, String) {
        match action.change {
            PresenceChange::Update(_) => panic!("expected a clear"),
            PresenceChange::Clear {
                track_id,
                playback_id,
            } => (track_id, playback_id),
        }
    }

    #[test]
    fn serializes_the_native_contract_fields() {
        let update = PresenceUpdate {
            track_id: "track-a".to_owned(),
            playback_id: "playback-a".to_owned(),
            position_ms: 1_000,
            played_ms: 500,
            state: PresenceState::Paused,
        };
        assert_eq!(
            serde_json::to_value(update).unwrap(),
            serde_json::json!({
                "trackId": "track-a",
                "playbackId": "playback-a",
                "positionMs": 1_000,
                "playedMs": 500,
                "state": "paused"
            })
        );
    }

    #[test]
    fn starts_only_after_playback_and_heartbeats_with_cumulative_listening() {
        let scope = scope();
        let start = Instant::now();
        let mut monitor = PresenceMonitor::default();
        assert!(monitor
            .observe(&observation(start, &scope, 1, "track-a", false, 0))
            .is_none());
        let first = update(
            monitor
                .observe(&observation(start, &scope, 1, "track-a", true, 0))
                .expect("starting playback reports presence"),
        );
        assert_eq!(first.state, PresenceState::Playing);
        assert_eq!(first.played_ms, 0);
        assert!(monitor
            .observe(&observation(
                start + Duration::from_secs(1),
                &scope,
                1,
                "track-a",
                true,
                1_000,
            ))
            .is_none());
        let heartbeat = update(
            monitor
                .observe(&observation(
                    start + Duration::from_secs(5),
                    &scope,
                    1,
                    "track-a",
                    true,
                    5_000,
                ))
                .expect("heartbeat reports presence"),
        );
        assert_eq!(heartbeat.played_ms, 5_000);
        assert_eq!(heartbeat.position_ms, 5_000);
    }

    #[test]
    fn pause_and_resume_report_without_counting_paused_time() {
        let scope = scope();
        let start = Instant::now();
        let mut monitor = PresenceMonitor::default();
        monitor.observe(&observation(start, &scope, 1, "track-a", true, 0));
        let paused = update(
            monitor
                .observe(&observation(
                    start + Duration::from_secs(1),
                    &scope,
                    1,
                    "track-a",
                    false,
                    1_000,
                ))
                .expect("pause reports presence"),
        );
        assert_eq!(paused.state, PresenceState::Paused);
        assert_eq!(paused.played_ms, 1_000);
        assert!(monitor
            .observe(&observation(
                start + Duration::from_secs(10),
                &scope,
                1,
                "track-a",
                false,
                1_000,
            ))
            .is_none());
        let resumed = update(
            monitor
                .observe(&observation(
                    start + Duration::from_secs(11),
                    &scope,
                    1,
                    "track-a",
                    true,
                    1_000,
                ))
                .expect("resume reports presence"),
        );
        assert_eq!(resumed.state, PresenceState::Playing);
        assert_eq!(resumed.played_ms, 1_000);
    }

    #[test]
    fn seeking_reports_position_without_inflating_played_time() {
        let scope = scope();
        let start = Instant::now();
        let mut monitor = PresenceMonitor::default();
        monitor.observe(&observation(start, &scope, 1, "track-a", true, 0));
        let sought = update(
            monitor
                .observe(&observation(
                    start + Duration::from_secs(1),
                    &scope,
                    1,
                    "track-a",
                    true,
                    60_000,
                ))
                .expect("seek reports presence"),
        );
        assert_eq!(sought.position_ms, 60_000);
        assert_eq!(sought.played_ms, 1_000);
    }

    #[test]
    fn a_new_occurrence_replaces_presence_and_gets_a_fresh_playback_id() {
        let scope = scope();
        let start = Instant::now();
        let mut monitor = PresenceMonitor::default();
        let first = update(
            monitor
                .observe(&observation(start, &scope, 1, "track-a", true, 0))
                .unwrap(),
        );
        let second = update(
            monitor
                .observe(&observation(start, &scope, 2, "track-b", true, 0))
                .expect("a started replacement reports the new occurrence"),
        );
        assert_eq!(second.track_id, "track-b");
        assert_ne!(first.playback_id, second.playback_id);

        let (track, playback) = clear(
            monitor
                .observe(&observation(start, &scope, 3, "track-c", false, 0))
                .expect("a loading replacement clears the old occurrence"),
        );
        assert_eq!(track, "track-b");
        assert_eq!(playback, second.playback_id);
    }

    #[test]
    fn stopping_and_switching_accounts_clear_without_cross_account_updates() {
        let scope = scope();
        let other = PresenceScope::new("https://music.example", "account-b");
        let start = Instant::now();
        let mut monitor = PresenceMonitor::default();
        monitor.observe(&observation(start, &scope, 1, "track-a", true, 0));
        let (track, _) = clear(monitor.clear().expect("stop clears presence"));
        assert_eq!(track, "track-a");

        monitor.observe(&observation(start, &scope, 1, "track-a", true, 0));
        let action = monitor
            .observe(&observation(start, &other, 1, "track-a", true, 0))
            .expect("account change clears the old account's presence");
        assert_eq!(action.scope, scope);
        assert!(matches!(action.change, PresenceChange::Clear { .. }));
    }

    #[test]
    fn absence_of_the_capability_suppresses_presence() {
        let scope = scope();
        let now = Instant::now();
        let mut monitor = PresenceMonitor::default();
        let mut observation = observation(now, &scope, 1, "track-a", true, 0);
        observation.enabled = false;
        assert!(monitor.observe(&observation).is_none());
    }
}
