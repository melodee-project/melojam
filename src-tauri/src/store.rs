use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

use crate::models::QueuePersisted;

const VOLUME_KEY: &str = "player.volume";
pub const OUTBOX_MAX_AGE_MILLIS: i64 = 7 * 24 * 60 * 60 * 1000;

pub fn backoff_millis(after_attempt: i64) -> i64 {
    let exponent = after_attempt.max(1).saturating_sub(1).min(20);
    (60_000_i64.saturating_mul(1_i64 << exponent)).min(6 * 60 * 60 * 1000)
}

fn has_column(connection: &Connection, table: &str, column: &str) -> Result<bool> {
    let mut statement = connection.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = statement.query_map([], |row| row.get::<_, String>(1))?;
    for name in names {
        if name? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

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
                attempts INTEGER NOT NULL DEFAULT 0,
                next_attempt_at INTEGER NOT NULL DEFAULT 0
            );
            ",
        )?;
        // Forward-compatible migrations for databases created before reports
        // were scoped to accounts or retried with a due time.
        if !has_column(&connection, "outbox", "account_id")? {
            connection.execute(
                "ALTER TABLE outbox ADD COLUMN account_id TEXT NOT NULL DEFAULT ''",
                [],
            )?;
        }
        if !has_column(&connection, "outbox", "next_attempt_at")? {
            connection.execute(
                "ALTER TABLE outbox ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0",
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
            "INSERT OR IGNORE INTO outbox (id, account_id, payload, created_at, next_attempt_at) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![id, account_id, payload.to_string(), now],
        )?;
        Ok(())
    }

    pub fn list_outbox_due(
        &self,
        account_id: &str,
        now_millis: i64,
    ) -> Result<Vec<(String, Value, i64)>> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        let mut statement = connection.prepare(
            "SELECT id, payload, attempts FROM outbox WHERE account_id = ?1 AND next_attempt_at <= ?2 ORDER BY created_at",
        )?;
        let rows = statement.query_map(params![account_id, now_millis], |row| {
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

    pub fn bump_outbox_attempt(&self, id: &str, now_millis: i64) -> Result<()> {
        let mut connection = self.connection.lock().expect("outbox store poisoned");
        let transaction = connection.transaction()?;
        let attempts: Option<i64> = transaction
            .query_row(
                "SELECT attempts FROM outbox WHERE id = ?1",
                params![id],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(attempts) = attempts {
            let attempts = attempts.saturating_add(1);
            let next_attempt_at = now_millis.saturating_add(backoff_millis(attempts));
            transaction.execute(
                "UPDATE outbox SET attempts = ?2, next_attempt_at = ?3 WHERE id = ?1",
                params![id, attempts, next_attempt_at],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    /// Remove rows older than the retention window, across all accounts.
    pub fn prune_outbox_expired(&self, now_millis: i64) -> Result<usize> {
        let connection = self.connection.lock().expect("outbox store poisoned");
        let cutoff = now_millis.saturating_sub(OUTBOX_MAX_AGE_MILLIS);
        Ok(connection.execute("DELETE FROM outbox WHERE created_at < ?1", params![cutoff])?)
    }
}

#[cfg(test)]
mod tests {
    use super::{backoff_millis, Store, OUTBOX_MAX_AGE_MILLIS};
    use crate::models::{QueueEntry, QueueTrack, RepeatMode};
    use rusqlite::{params, Connection};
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
    fn outbox_backoff_grows_and_caps_at_six_hours() {
        assert_eq!(backoff_millis(1), 60_000);
        assert_eq!(backoff_millis(2), 120_000);
        assert_eq!(backoff_millis(3), 240_000);
        assert_eq!(backoff_millis(20), 6 * 60 * 60 * 1000);
        assert_eq!(backoff_millis(100), 6 * 60 * 60 * 1000);
        let mut previous = 0;
        for attempt in 1..=20 {
            let current = backoff_millis(attempt);
            assert!(current >= previous);
            previous = current;
        }
    }

    #[test]
    fn list_outbox_due_excludes_rows_whose_next_attempt_is_future() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let payload = json!({ "eventId": "event-a", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "due-now", &payload)
            .unwrap();
        store
            .enqueue_outbox("account-a", "due-later", &payload)
            .unwrap();
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "UPDATE outbox SET next_attempt_at = 1000 WHERE id = 'due-now'",
                    [],
                )
                .unwrap();
            connection
                .execute(
                    "UPDATE outbox SET next_attempt_at = 5000 WHERE id = 'due-later'",
                    [],
                )
                .unwrap();
        }
        let due = store.list_outbox_due("account-a", 3000).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].0, "due-now");
    }

    #[test]
    fn bump_outbox_attempt_reschedules_without_deleting() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let payload = json!({ "eventId": "event-a", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "event-a", &payload)
            .unwrap();
        let now = crate::player::now_millis();
        store.bump_outbox_attempt("event-a", now).unwrap();
        assert!(store.list_outbox_due("account-a", now).unwrap().is_empty());
        let later = store.list_outbox_due("account-a", now + 60_000).unwrap();
        assert_eq!(later.len(), 1);
        assert_eq!(later[0].2, 1);
        store.bump_outbox_attempt("event-a", now + 60_000).unwrap();
        assert!(store
            .list_outbox_due("account-a", now + 60_000)
            .unwrap()
            .is_empty());
        let later = store.list_outbox_due("account-a", now + 180_000).unwrap();
        assert_eq!(later.len(), 1);
        assert_eq!(later[0].2, 2);
    }

    #[test]
    fn prune_outbox_expired_removes_old_rows_across_accounts() {
        let store = Store::open(Path::new(":memory:")).unwrap();
        let now = crate::player::now_millis();
        let payload = json!({ "eventId": "event-a", "trackId": "track-a" });
        store
            .enqueue_outbox("account-a", "old-a", &payload)
            .unwrap();
        store
            .enqueue_outbox("account-b", "old-b", &payload)
            .unwrap();
        store
            .enqueue_outbox("account-b", "fresh-b", &payload)
            .unwrap();
        {
            let connection = store.connection.lock().unwrap();
            connection
                .execute(
                    "UPDATE outbox SET created_at = ?1 WHERE id = 'old-a'",
                    params![now - OUTBOX_MAX_AGE_MILLIS - 1],
                )
                .unwrap();
            connection
                .execute(
                    "UPDATE outbox SET created_at = ?1 WHERE id = 'old-b'",
                    params![now - OUTBOX_MAX_AGE_MILLIS - 1],
                )
                .unwrap();
            connection
                .execute(
                    "UPDATE outbox SET created_at = ?1 WHERE id = 'fresh-b'",
                    params![now],
                )
                .unwrap();
        }
        assert_eq!(store.prune_outbox_expired(now).unwrap(), 2);
        assert!(store
            .list_outbox_due("account-a", now + 1)
            .unwrap()
            .is_empty());
        assert_eq!(
            store.list_outbox_due("account-b", now + 1).unwrap().len(),
            1
        );
    }

    #[test]
    fn opens_a_legacy_outbox_and_adds_next_attempt_at() {
        let path =
            std::env::temp_dir().join(format!("melojam-outbox-{}.sqlite3", uuid::Uuid::new_v4()));
        {
            let connection = Connection::open(&path).unwrap();
            connection
                .execute_batch(
                    "CREATE TABLE outbox (
                        id TEXT PRIMARY KEY,
                        account_id TEXT NOT NULL DEFAULT '',
                        payload TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0
                    );
                    INSERT INTO outbox (id, account_id, payload, created_at, attempts)
                    VALUES ('legacy', 'account-a', '{\"eventId\":\"legacy\"}', 1, 0);",
                )
                .unwrap();
        }
        let store = Store::open(&path).unwrap();
        let names: Vec<String> = {
            let connection = store.connection.lock().unwrap();
            let mut statement = connection.prepare("PRAGMA table_info(outbox)").unwrap();
            statement
                .query_map([], |row| row.get::<_, String>(1))
                .unwrap()
                .map(|name| name.unwrap())
                .collect()
        };
        assert!(names.iter().any(|name| name == "next_attempt_at"));
        let due = store.list_outbox_due("account-a", i64::MAX).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].0, "legacy");
        drop(store);
        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(path.with_extension("sqlite3-wal"));
        let _ = std::fs::remove_file(path.with_extension("sqlite3-shm"));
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
        let now = crate::player::now_millis();
        let items = store.list_outbox_due("account-a", now + 1).unwrap();
        assert_eq!(items.len(), 1);
        assert!(store
            .list_outbox_due("account-b", now + 1)
            .unwrap()
            .is_empty());
        store.bump_outbox_attempt("event-1", now).unwrap();
        assert_eq!(
            store.list_outbox_due("account-a", now + 60_000).unwrap()[0].2,
            1
        );
        store.remove_outbox("event-1").unwrap();
        assert!(store
            .list_outbox_due("account-a", now + 60_000)
            .unwrap()
            .is_empty());
    }
}
