use serde::{de::DeserializeOwned, Deserialize, Serialize};

/// A Melodee server profile. Credentials are never part of this structure.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerConfig {
    pub server_url: String,
    #[serde(default)]
    pub ca_path: Option<String>,
    #[serde(default = "default_client_id")]
    pub client_id: String,
}

fn default_client_id() -> String {
    "melojam".to_owned()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerProbe {
    pub server_url: String,
    pub api_version: String,
    pub api_title: String,
    pub supported: bool,
    pub message: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountSummary {
    pub id: String,
    pub display_name: String,
    pub avatar_revision: Option<i64>,
}

/// Additive server capabilities advertised by `/api/v1/capabilities`.
///
/// Fields stay optional so a server that omits an additive property keeps the
/// client's documented fallback instead of failing the whole session.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCapabilities {
    #[serde(default)]
    pub api_version: Option<String>,
    #[serde(default)]
    pub server_version: Option<String>,
    #[serde(default)]
    pub max_artwork_bytes: Option<u64>,
    #[serde(default)]
    pub account_avatar: Option<bool>,
    #[serde(default)]
    pub default_page_size: Option<u32>,
    #[serde(default)]
    pub max_page_size: Option<u32>,
    #[serde(default)]
    pub native_playback_presence: Option<bool>,
    #[serde(default)]
    pub playlist_list_counts: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub server_url: String,
    pub client_id: String,
    pub scopes: Vec<String>,
    pub account: AccountSummary,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capabilities: Option<ServerCapabilities>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePrompt {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: i64,
    pub interval: i64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevicePollResult {
    /// `pending`, `slow_down`, `denied`, `expired`, `authorized`, or `error`.
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session: Option<SessionInfo>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    /// Present when sign-in succeeded in memory but the credential could not be
    /// persisted to the OS keyring or local profile.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiResponse {
    pub status: u16,
    pub data: serde_json::Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueTrack {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub artist_id: Option<String>,
    #[serde(default)]
    pub artist_name: Option<String>,
    /// Main artist of the track's representative Release, when known.
    #[serde(default)]
    pub release_artist_id: Option<String>,
    #[serde(default)]
    pub release_artist_name: Option<String>,
    #[serde(default)]
    pub release_id: Option<String>,
    #[serde(default)]
    pub release_title: Option<String>,
    #[serde(default)]
    pub release_year: Option<i16>,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub available: Option<bool>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEntry {
    pub occurrence_id: String,
    pub track: QueueTrack,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum RepeatMode {
    #[default]
    Off,
    All,
    One,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerSnapshot {
    pub status: String,
    pub is_playing: bool,
    pub current_occurrence_id: Option<String>,
    pub current_track: Option<QueueTrack>,
    pub queue_revision: u64,
    pub queue_length: usize,
    pub queue_position: Option<usize>,
    pub shuffle: bool,
    pub repeat_mode: RepeatMode,
    pub volume: f32,
    pub position_ms: i64,
    pub duration_ms: Option<i64>,
    pub error: Option<String>,
    pub can_go_next: bool,
    pub can_go_previous: bool,
    pub autoplay: bool,
    pub autoplay_pending: bool,
    pub autoplay_error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayerQueue {
    pub revision: u64,
    pub current_occurrence_id: Option<String>,
    pub entries: Vec<QueueEntry>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayTracksRequest {
    pub tracks: Vec<QueueTrack>,
    #[serde(default)]
    pub start_index: usize,
    /// When present and true, choose a random starting track and enable shuffle.
    #[serde(default)]
    pub shuffle: Option<bool>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueRequest {
    pub tracks: Vec<QueueTrack>,
    /// `end` or `next`.
    #[serde(default = "default_enqueue_mode")]
    pub mode: String,
}

fn default_enqueue_mode() -> String {
    "end".to_owned()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeRequest {
    pub client_id: String,
    pub scopes: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceCodeResponse {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: i64,
    pub interval: i64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceTokenResponse {
    pub access_token: String,
    #[serde(default)]
    pub scopes: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferredAsset {
    pub playable: bool,
    pub stream_url: String,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub digest: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackMembership {
    pub release_id: String,
    #[serde(default)]
    pub is_addition: bool,
    #[serde(default)]
    pub release_main_artist_id: Option<String>,
    #[serde(default)]
    pub release_main_artist_name: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackDetail {
    pub id: String,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<i64>,
    #[serde(default)]
    pub artist_id: Option<String>,
    #[serde(default)]
    pub artist_name: Option<String>,
    #[serde(default)]
    pub release_id: Option<String>,
    #[serde(default)]
    pub release_title: Option<String>,
    #[serde(default)]
    pub release_year: Option<i16>,
    #[serde(default)]
    pub memberships: Vec<TrackMembership>,
    #[serde(default)]
    pub preferred_asset: Option<PreferredAsset>,
}

impl TrackDetail {
    /// The main artist of the Track's representative Release membership.
    ///
    /// The Track summary names the representative Release; the membership list
    /// also carries each containing Release's main artist. A membership that
    /// matches the summary Release wins, otherwise the first non-addition
    /// membership does, matching the server's representative-Release ordering.
    pub fn representative_release_artist(&self) -> Option<(&str, &str)> {
        let matching = self.release_id.as_deref().and_then(|release_id| {
            self.memberships
                .iter()
                .find(|membership| membership.release_id == release_id)
        });
        let membership = matching
            .or_else(|| {
                self.memberships
                    .iter()
                    .find(|membership| !membership.is_addition)
            })
            .or_else(|| self.memberships.first())?;
        let artist_id = membership.release_main_artist_id.as_deref()?;
        let artist_name = membership.release_main_artist_name.as_deref()?;
        Some((artist_id, artist_name))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueuePersisted {
    /// Account that owns this queue. Written to an account-scoped settings key
    /// and verified again when the queue is loaded.
    #[serde(default)]
    pub account_id: Option<String>,
    pub entries: Vec<QueueEntry>,
    pub current_occurrence_id: Option<String>,
    #[serde(default)]
    pub shuffle: bool,
    #[serde(default)]
    pub repeat_mode: RepeatMode,
    #[serde(default = "default_volume")]
    pub volume: f32,
    #[serde(default)]
    pub shuffle_remaining: Vec<String>,
    #[serde(default)]
    pub history: Vec<String>,
    #[serde(default)]
    pub queue_revision: u64,
}

fn default_volume() -> f32 {
    0.8
}

pub fn parse_json<T: DeserializeOwned>(value: serde_json::Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|error| format!("unexpected server response: {error}"))
}

#[cfg(test)]
mod tests {
    use super::{QueueTrack, TrackDetail};

    #[test]
    fn queue_tracks_accept_legacy_records_without_a_release_year() {
        let legacy: QueueTrack =
            serde_json::from_str(r#"{"id":"track-1","title":"A song"}"#).unwrap();
        assert_eq!(legacy.release_year, None);
        assert_eq!(legacy.release_artist_name, None);

        let current: QueueTrack =
            serde_json::from_str(r#"{"id":"track-1","title":"A song","releaseYear":1999}"#)
                .unwrap();
        assert_eq!(current.release_year, Some(1999));
    }

    #[test]
    fn track_details_read_the_release_year() {
        let detail: TrackDetail = serde_json::from_str(
            r#"{"id":"track-1","title":"A song","releaseTitle":"An album","releaseYear":1977}"#,
        )
        .unwrap();
        assert_eq!(detail.release_year, Some(1977));
    }

    #[test]
    fn track_detail_resolves_the_shown_releases_main_artist() {
        let detail: TrackDetail = serde_json::from_str(
            r#"{
                "id": "track-1",
                "title": "A song",
                "releaseId": "release-a",
                "memberships": [
                    {
                        "releaseId": "release-b",
                        "releaseTitle": "Other",
                        "isAddition": false,
                        "releaseMainArtistId": "artist-b",
                        "releaseMainArtistName": "Other Artist"
                    },
                    {
                        "releaseId": "release-a",
                        "releaseTitle": "Album",
                        "isAddition": false,
                        "releaseMainArtistId": "artist-a",
                        "releaseMainArtistName": "Main Artist"
                    }
                ]
            }"#,
        )
        .unwrap();
        assert_eq!(
            detail.representative_release_artist(),
            Some(("artist-a", "Main Artist"))
        );
    }

    #[test]
    fn track_detail_falls_back_to_a_non_addition_membership() {
        let detail: TrackDetail = serde_json::from_str(
            r#"{
                "id": "track-1",
                "title": "A song",
                "memberships": [
                    {
                        "releaseId": "release-a",
                        "releaseTitle": "Bonus",
                        "isAddition": true,
                        "releaseMainArtistId": "artist-a",
                        "releaseMainArtistName": "Bonus Artist"
                    },
                    {
                        "releaseId": "release-b",
                        "releaseTitle": "Album",
                        "isAddition": false,
                        "releaseMainArtistId": "artist-b",
                        "releaseMainArtistName": "Album Artist"
                    }
                ]
            }"#,
        )
        .unwrap();
        assert_eq!(
            detail.representative_release_artist(),
            Some(("artist-b", "Album Artist"))
        );
    }
}
