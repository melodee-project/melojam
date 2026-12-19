use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use serde_json::Value;

use crate::models::QueuePersisted;

const VOLUME_KEY: &str = "player.volume";
pub const OUTBOX_MAX_ATTEMPTS: i64 = 20;

fn queue_key(account_id: &str) -> String {
    format!("player.queue.{account_id}")
}

pub struct Store {
    connection: Mutex<Connection>,
}

impl Store {
    pub fn open(path: &Path) -> Result<Self> {
        let connection = Connection::open(path)
            .with_context(|| format!("open local database at {}", path.display()))?;
        connection.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS outbox (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL DEFAULT '',
                payload TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0
            );
            ",
        )?;
        // Forward-compatible migration for databases created before reports
        // were scoped to the account that produced them.
        let has_account = {
            let mut statement = connection.prepare("PRAGMA table_info(outbox)")?;
            let names = statement.query_map([], |row| row.get::<_, String>(1))?;
            let mut found = false;
            for name in names {
                if name? == "account_id" {
                    found = true;
                    break;
                }
            }
            found
        };
        if !has_account {
            connection.execute(
                "ALTER TABLE outbox ADD COLUMN account_id TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let connection = self.connection.lock().expect("settings store poisoned");
        let mut statement = connection.prepare("SELECT value FROM settings WHERE key = ?1")?;
        let mut rows = statement.query(params![key])?;
        if let Some(row) = rows.next()? {
            let value: String = row.get(0)?;
            Ok(Some(value))
        } else {
            Ok(None)
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        let connection = self.connection.lock().expect("settings store poisoned");
        connection.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn remove_setting(&self, key: &str) -> Result<()> {
        let connection = self.connection.lock().expect("settings store poisoned");
        connection.execute("DELETE FROM settings WHERE key = ?1", params![key])?;
        Ok(())
    }

    /// The queue is stored under an account-specific key. The legacy single
    /// key (`player.queue`) is intentionally not read: it predates account
    /// scoping and cannot be attributed safely when accounts are switched.
    pub fn save_queue(&self, queue: &QueuePersisted) -> Result<()> {
        let Some(account_id) = queue.account_id.as_deref() else {
            return Ok(());
        };
        let encoded = serde_json::to_string(queue)?;
        self.set_setting(&queue_key(account_id), &encoded)
    }

    pub fn load_queue(&self, account_id: &str) -> Result<Option<QueuePersisted>> {
        let loaded = self
            .get_setting(&queue_key(account_id))?
            .map(|raw| {
                serde_json::from_str::<QueuePersisted>(&raw).context("stored queue is invalid")
            })
            .transpose()?;
        // The key and the body must both name the requesting account.
        match loaded {
            Some(queue) if queue.account_id.as_deref() == Some(account_id) => Ok(Some(queue)),
            _ => Ok(None),
        }
    }

    pub fn save_volume(&self, volume: f32) -> Result<()> {
        self.set_setting(VOLUME_KEY, &volume.clamp(0.0, 1.0).to_string())
    }

    pub fn load_volume(&self) -> Option<f32> {
        self.get_setting(VOLUME_KEY)
            .ok()
            .flatten()
            .and_then(|raw| raw.parse::<f32>().ok())
            .map(|volume| volume.clamp(0.0, 1.0))
    }

    pub fn enqueue_outbox(&self, account_id: &str, id: &str, payload: &Value) -> Result<()> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        connection.execute(
            "INSERT OR IGNORE INTO outbox (id, account_id, payload, created_at) VALUES (?1, ?2, ?3, ?4)",
            params![id, account_id, payload.to_string(), now],
        )?;
        Ok(())
    }

    pub fn list_outbox(&self, account_id: &str) -> Result<Vec<(String, Value, i64)>> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        let mut statement = connection.prepare(
            "SELECT id, payload, attempts FROM outbox WHERE account_id = ?1 ORDER BY created_at",
        )?;
        let rows = statement.query_map(params![account_id], |row| {
            let id: String = row.get(0)?;
            let payload: String = row.get(1)?;
            let attempts: i64 = row.get(2)?;
            Ok((id, payload, attempts))
        })?;
        let mut result = Vec::new();
        for row in rows {
            let (id, payload, attempts) = row?;
            if let Ok(value) = serde_json::from_str::<Value>(&payload) {
                result.push((id, value, attempts));
            }
        }
        Ok(result)
    }

    pub fn remove_outbox(&self, id: &str) -> Result<()> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        connection.execute("DELETE FROM outbox WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn bump_outbox_attempt(&self, id: &str) -> Result<()> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        connection.execute(
            "UPDATE outbox SET attempts = attempts + 1 WHERE id = ?1",
            params![id],
        )?;
        // Never let a report that keeps failing accumulate forever.
        connection.execute(
            "DELETE FROM outbox WHERE id = ?1 AND attempts >= ?2",
            params![id, OUTBOX_MAX_ATTEMPTS],
        )?;
        Ok(())
    }

    /// Remove rows that already crossed the retry ceiling (for example rows
    /// written by an earlier build before the limit was enforced on increment).
    pub fn prune_outbox(&self, account_id: &str, max_attempts: i64) -> Result<usize> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        Ok(connection.execute(
            "DELETE FROM outbox WHERE account_id = ?1 AND attempts >= ?2",
            params![account_id, max_attempts],
        )?)
    }
}

#[cfg(test)]
mod tests {
    use super::Store;
    use crate::models::{QueueEntry, QueueTrack, RepeatMode};
    use serde_json::json;
    use std::path::Path;

    fn queue(account_id: &str) -> crate::models::QueuePersisted {
        crate::models::QueuePersisted {
            account_id: Some(account_id.to_owned()),
            entries: vec![QueueEntry {
                occurrence_id: "a".to_owned(),
                track: QueueTrack {
                    id: "track-a".to_owned(),
                    title: "Track A".to_owned(),
                    artist_id: Some("artist".to_owned()),
                    artist_name: Some("Artist".to_owned()),
                    release_artist_id: Some("release-artist".to_owned()),
                    release_artist_name: Some("Release Artist".to_owned()),
                    release_id: Some("release".to_owned()),
                    release_title: Some("Album".to_owned()),
                    release_year: Some(1999),
                    duration_ms: Some(123_000),
                    available: Some(true),
                },
            }],
            current_occurrence_id: Some("a".to_owned()),
            shuffle: true,
            repeat_mode: RepeatMode::All,
            volume: 0.42,
            shuffle_remaining: vec![],
            history: vec![],
            queue_revision: 7,
        }
    }

    #[test]
    fn queue_round_trips_through_sqlite() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        assert!(store.load_queue("account-a").unwrap().is_none());
        let saved = queue("account-a");
        store.save_queue(&saved).unwrap();
        let loaded = store.load_queue("account-a").unwrap().unwrap();
        assert_eq!(loaded.entries[0].track.title, "Track A");
        assert_eq!(
            loaded.entries[0].track.release_title.as_deref(),
            Some("Album")
        );
        assert_eq!(
            loaded.entries[0].track.release_artist_name.as_deref(),
            Some("Release Artist")
        );
        assert_eq!(loaded.entries[0].track.release_year, Some(1999));
        assert_eq!(loaded.current_occurrence_id.as_deref(), Some("a"));
        assert_eq!(loaded.repeat_mode, RepeatMode::All);
        assert!(loaded.shuffle);
        assert_eq!(loaded.queue_revision, 7);
    }

    #[test]
    fn queues_are_scoped_to_accounts() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let mut first = queue("account-a");
        first.entries[0].track.title = "A queue".to_owned();
        let mut second = queue("account-b");
        second.entries[0].track.title = "B queue".to_owned();
        store.save_queue(&first).unwrap();
        store.save_queue(&second).unwrap();
        assert_eq!(
            store.load_queue("account-a").unwrap().unwrap().entries[0]
                .track
                .title,
            "A queue"
        );
        assert_eq!(
            store.load_queue("account-b").unwrap().unwrap().entries[0]
                .track
                .title,
            "B queue"
        );

        // A legacy unscoped queue cannot leak into a signed-in account.
        let legacy = serde_json::to_string(&queue("legacy-owner")).unwrap();
        store.set_setting("player.queue", &legacy).unwrap();
        assert!(store.load_queue("account-c").unwrap().is_none());

        // A mismatched account id inside an account-scoped record is rejected.
        let mismatched = serde_json::to_string(&queue("account-a")).unwrap();
        store
            .set_setting("player.queue.account-b", &mismatched)
            .unwrap();
        assert!(store.load_queue("account-b").unwrap().is_none());
    }

    #[test]
    fn outbox_attempt_limit_prunes_rows() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let payload = json!({ "eventId": "event-limit", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "event-limit", &payload)
            .unwrap();
        for _ in 0..19 {
            store.bump_outbox_attempt("event-limit").unwrap();
        }
        assert_eq!(store.list_outbox("account-a").unwrap()[0].2, 19);
        store.bump_outbox_attempt("event-limit").unwrap();
        assert!(store.list_outbox("account-a").unwrap().is_empty());
    }

    #[test]
    fn prune_outbox_is_account_scoped() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let payload = json!({ "eventId": "event-a", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "event-a", &payload)
            .unwrap();
        store
            .enqueue_outbox("account-b", "event-b", &payload)
            .unwrap();
        store.bump_outbox_attempt("event-a").unwrap();
        store.bump_outbox_attempt("event-b").unwrap();
        assert_eq!(store.prune_outbox("account-a", 1).unwrap(), 1);
        assert!(store.list_outbox("account-a").unwrap().is_empty());
        assert_eq!(store.list_outbox("account-b").unwrap().len(), 1);
    }

    #[test]
    fn outbox_is_idempotent_and_removable() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let payload = json!({ "eventId": "event-1", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "event-1", &payload)
            .unwrap();
        store
            .enqueue_outbox("account-a", "event-1", &payload)
            .unwrap();
        let items = store.list_outbox("account-a").unwrap();
        assert_eq!(items.len(), 1);
        assert!(store.list_outbox("account-b").unwrap().is_empty());
        store.bump_outbox_attempt("event-1").unwrap();
        assert_eq!(store.list_outbox("account-a").unwrap()[0].2, 1);
        store.remove_outbox("event-1").unwrap();
        assert!(store.list_outbox("account-a").unwrap().is_empty());
    }
}
