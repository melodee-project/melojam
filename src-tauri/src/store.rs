use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use decentdb::{Db, DbConfig, QueryRow, Value};
use serde_json::Value as JsonValue;

use crate::legacy_sqlite;
use crate::models::QueuePersisted;

const VOLUME_KEY: &str = "player.volume";
const IMPORT_MARKER_KEY: &str = "legacy_sqlite_import";
pub const OUTBOX_MAX_AGE_MILLIS: i64 = 7 * 24 * 60 * 60 * 1000;

/// Forward-only schema migrations. Version 1 is the schema first used by the
/// DecentDB-backed store; the SQLite schema is imported separately.
const SCHEMA_MIGRATIONS: &[(i64, &str)] = &[(
    1,
    "CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT '',
        payload TEXT NOT NULL,
        created_at INT64 NOT NULL,
        attempts INT64 NOT NULL DEFAULT 0,
        next_attempt_at INT64 NOT NULL DEFAULT 0
    );",
)];

pub fn backoff_millis(after_attempt: i64) -> i64 {
    let exponent = after_attempt.max(1).saturating_sub(1).min(20);
    (60_000_i64.saturating_mul(1_i64 << exponent)).min(6 * 60 * 60 * 1000)
}

fn queue_key(account_id: &str) -> String {
    format!("player.queue.{account_id}")
}

fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
}

fn text_cell(row: &QueryRow, index: usize, column: &str) -> Result<String> {
    match row.values().get(index) {
        Some(Value::Text(value)) => Ok(value.clone()),
        _ => bail!("local database column {column} is not text"),
    }
}

fn int_cell(row: &QueryRow, index: usize, column: &str) -> Result<i64> {
    match row.values().get(index) {
        Some(Value::Int64(value)) => Ok(*value),
        _ => bail!("local database column {column} is not an integer"),
    }
}

/// Run `action` in a transaction, rolling back if it or the commit fails.
fn in_transaction<T>(database: &Db, action: impl FnOnce(&Db) -> Result<T>) -> Result<T> {
    database.begin_transaction()?;
    match action(database) {
        Ok(value) => {
            if let Err(error) = database.commit_transaction() {
                let _ = database.rollback_transaction();
                return Err(error.into());
            }
            Ok(value)
        }
        Err(error) => {
            let _ = database.rollback_transaction();
            Err(error)
        }
    }
}

fn meta_value(database: &Db, key: &str) -> Result<Option<String>> {
    let result =
        database.execute_with_params("SELECT value FROM meta WHERE key = $1", &[text(key)])?;
    match result.rows().first() {
        Some(row) => Ok(Some(text_cell(row, 0, "value")?)),
        None => Ok(None),
    }
}

fn set_meta(database: &Db, key: &str, value: &str) -> Result<()> {
    database.execute_with_params(
        "INSERT INTO meta (key, value) VALUES ($1, $2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        &[text(key), text(value)],
    )?;
    Ok(())
}

fn schema_version(database: &Db) -> Result<i64> {
    match meta_value(database, "schema_version")? {
        Some(value) => value
            .parse::<i64>()
            .with_context(|| format!("invalid local database schema version {value:?}")),
        None => Ok(0),
    }
}

fn apply_schema(database: &Db) -> Result<()> {
    let current = schema_version(database)?;
    for (version, sql) in SCHEMA_MIGRATIONS {
        if *version > current {
            in_transaction(database, |database| {
                database.execute_batch(sql)?;
                set_meta(database, "schema_version", &version.to_string())
            })?;
        }
    }
    Ok(())
}

fn count_table(database: &Db, table: &str) -> Result<i64> {
    let result = database.execute(&format!("SELECT COUNT(*) FROM {table}"))?;
    let row = result
        .rows()
        .first()
        .with_context(|| format!("counting rows in {table} returned no result"))?;
    int_cell(row, 0, "count")
}

pub struct Store {
    database: Mutex<Db>,
}

impl Store {
    /// Open or create the DecentDB store without importing legacy data.
    #[cfg(test)]
    pub fn open(path: &Path) -> Result<Self> {
        let store = Self::open_database(path)?;
        store.ensure_import_marker("none")?;
        Ok(store)
    }

    /// Open or create the DecentDB store and, on first use, import the old
    /// SQLite database when it exists next to it.
    pub fn open_with_legacy(path: &Path, legacy_path: &Path) -> Result<Self> {
        let store = Self::open_database(path)?;
        store.import_legacy_if_needed(legacy_path)?;
        Ok(store)
    }

    fn open_database(path: &Path) -> Result<Self> {
        let database = Db::open_or_create(path, DbConfig::default())
            .with_context(|| format!("open local database at {}", path.display()))?;
        database
            .execute(
                "CREATE TABLE IF NOT EXISTS meta (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                )",
            )
            .context("create local database metadata table")?;
        apply_schema(&database)?;
        Ok(Self {
            database: Mutex::new(database),
        })
    }

    #[cfg(test)]
    fn ensure_import_marker(&self, value: &str) -> Result<()> {
        let database = self.database.lock().expect("settings store poisoned");
        if meta_value(&database, IMPORT_MARKER_KEY)?.is_none() {
            set_meta(&database, IMPORT_MARKER_KEY, value)?;
        }
        Ok(())
    }

    fn import_legacy_if_needed(&self, legacy_path: &Path) -> Result<()> {
        let database = self.database.lock().expect("settings store poisoned");
        if meta_value(&database, IMPORT_MARKER_KEY)?.is_some() {
            return Ok(());
        }
        if !legacy_path.exists() {
            set_meta(&database, IMPORT_MARKER_KEY, "none")?;
            return Ok(());
        }

        let legacy = legacy_sqlite::read(legacy_path)
            .with_context(|| format!("read legacy database {}", legacy_path.display()))?;
        in_transaction(&database, |database| {
            for setting in &legacy.settings {
                database.execute_with_params(
                    "INSERT INTO settings (key, value) VALUES ($1, $2)
                     ON CONFLICT(key) DO NOTHING",
                    &[text(&setting.key), text(&setting.value)],
                )?;
            }
            for row in &legacy.outbox {
                database.execute_with_params(
                    "INSERT INTO outbox (id, account_id, payload, created_at, attempts, next_attempt_at)
                     VALUES ($1, $2, $3, $4, $5, $6)
                     ON CONFLICT(id) DO NOTHING",
                    &[
                        text(&row.id),
                        text(&row.account_id),
                        text(&row.payload),
                        Value::Int64(row.created_at),
                        Value::Int64(row.attempts),
                        Value::Int64(row.next_attempt_at),
                    ],
                )?;
            }

            let settings_count = count_table(database, "settings")?;
            let outbox_count = count_table(database, "outbox")?;
            if settings_count != legacy.settings.len() as i64
                || outbox_count != legacy.outbox.len() as i64
            {
                bail!(
                    "legacy import verification failed: {} settings and {} outbox rows in the legacy database, {settings_count} settings and {outbox_count} outbox rows imported",
                    legacy.settings.len(),
                    legacy.outbox.len()
                );
            }

            set_meta(database, IMPORT_MARKER_KEY, "complete")
        })
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>> {
        let database = self.database.lock().expect("settings store poisoned");
        let result = database
            .execute_with_params("SELECT value FROM settings WHERE key = $1", &[text(key)])?;
        match result.rows().first() {
            Some(row) => Ok(Some(text_cell(row, 0, "value")?)),
            None => Ok(None),
        }
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<()> {
        let database = self.database.lock().expect("settings store poisoned");
        database.execute_with_params(
            "INSERT INTO settings (key, value) VALUES ($1, $2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            &[text(key), text(value)],
        )?;
        Ok(())
    }

    pub fn remove_setting(&self, key: &str) -> Result<()> {
        let database = self.database.lock().expect("settings store poisoned");
        database.execute_with_params("DELETE FROM settings WHERE key = $1", &[text(key)])?;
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

    pub fn enqueue_outbox(&self, account_id: &str, id: &str, payload: &JsonValue) -> Result<()> {
        let database = self.database.lock().expect("outbox store poisoned");
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        database.execute_with_params(
            "INSERT INTO outbox (id, account_id, payload, created_at, next_attempt_at)
             VALUES ($1, $2, $3, $4, $4)
             ON CONFLICT(id) DO NOTHING",
            &[
                text(id),
                text(account_id),
                text(&payload.to_string()),
                Value::Int64(now),
            ],
        )?;
        Ok(())
    }

    pub fn list_outbox_due(
        &self,
        account_id: &str,
        now_millis: i64,
    ) -> Result<Vec<(String, JsonValue, i64)>> {
        let database = self.database.lock().expect("outbox store poisoned");
        let result = database.execute_with_params(
            "SELECT id, payload, attempts FROM outbox
             WHERE account_id = $1 AND next_attempt_at <= $2
             ORDER BY created_at",
            &[text(account_id), Value::Int64(now_millis)],
        )?;
        let mut rows = Vec::new();
        for row in result.rows() {
            let id = text_cell(row, 0, "id")?;
            let payload = text_cell(row, 1, "payload")?;
            let attempts = int_cell(row, 2, "attempts")?;
            if let Ok(value) = serde_json::from_str::<JsonValue>(&payload) {
                rows.push((id, value, attempts));
            }
        }
        Ok(rows)
    }

    pub fn remove_outbox(&self, id: &str) -> Result<()> {
        let database = self.database.lock().expect("outbox store poisoned");
        database.execute_with_params("DELETE FROM outbox WHERE id = $1", &[text(id)])?;
        Ok(())
    }

    pub fn bump_outbox_attempt(&self, id: &str, now_millis: i64) -> Result<()> {
        let database = self.database.lock().expect("outbox store poisoned");
        in_transaction(&database, |database| {
            let result = database
                .execute_with_params("SELECT attempts FROM outbox WHERE id = $1", &[text(id)])?;
            let Some(row) = result.rows().first() else {
                return Ok(());
            };
            let attempts = int_cell(row, 0, "attempts")?.saturating_add(1);
            let next_attempt_at = now_millis.saturating_add(backoff_millis(attempts));
            database.execute_with_params(
                "UPDATE outbox SET attempts = $2, next_attempt_at = $3 WHERE id = $1",
                &[
                    text(id),
                    Value::Int64(attempts),
                    Value::Int64(next_attempt_at),
                ],
            )?;
            Ok(())
        })
    }

    /// Remove rows older than the retention window, across all accounts.
    pub fn prune_outbox_expired(&self, now_millis: i64) -> Result<usize> {
        let database = self.database.lock().expect("outbox store poisoned");
        let cutoff = now_millis.saturating_sub(OUTBOX_MAX_AGE_MILLIS);
        let result = database.execute_with_params(
            "DELETE FROM outbox WHERE created_at < $1",
            &[Value::Int64(cutoff)],
        )?;
        Ok(result.affected_rows() as usize)
    }
}

#[cfg(test)]
mod tests {
    use super::{backoff_millis, Store, OUTBOX_MAX_AGE_MILLIS};
    use crate::models::{QueueEntry, QueueTrack, RepeatMode};
    use decentdb::Value;
    use rusqlite::Connection;
    use serde_json::json;
    use std::path::{Path, PathBuf};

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

    fn temporary_directory() -> PathBuf {
        let directory =
            std::env::temp_dir().join(format!("melojam-store-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        directory
    }

    fn set_outbox_time(store: &Store, id: &str, column: &str, value: i64) {
        let database = store.database.lock().unwrap();
        database
            .execute_with_params(
                &format!("UPDATE outbox SET {column} = $1 WHERE id = $2"),
                &[Value::Int64(value), Value::Text(id.to_owned())],
            )
            .unwrap();
    }

    #[test]
    fn queue_round_trips_through_decentdb() {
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
    fn settings_and_queues_persist_across_reopen() {
        let directory = temporary_directory();
        let path = directory.join("melojam.ddb");
        {
            let store = Store::open(&path).unwrap();
            store.save_volume(0.37).unwrap();
            store.save_queue(&queue("account-a")).unwrap();
            store.set_setting("player.queue", "not-scoped").unwrap();
        }
        let store = Store::open(&path).unwrap();
        assert_eq!(store.load_volume(), Some(0.37));
        assert_eq!(
            store
                .load_queue("account-a")
                .unwrap()
                .unwrap()
                .queue_revision,
            7
        );
        store.remove_setting("player.queue").unwrap();
        assert!(store.get_setting("player.queue").unwrap().is_none());
        drop(store);
        std::fs::remove_dir_all(directory).unwrap();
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
        set_outbox_time(&store, "due-now", "next_attempt_at", 1000);
        set_outbox_time(&store, "due-later", "next_attempt_at", 5000);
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
        // Capture the reference time after the writes: a durable insert can take
        // more than a millisecond, which would push a due time past `now + 1`.
        let now = crate::player::now_millis();
        set_outbox_time(
            &store,
            "old-a",
            "created_at",
            now - OUTBOX_MAX_AGE_MILLIS - 1,
        );
        set_outbox_time(
            &store,
            "old-b",
            "created_at",
            now - OUTBOX_MAX_AGE_MILLIS - 1,
        );
        set_outbox_time(&store, "fresh-b", "created_at", now);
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

    fn write_legacy_database(path: &Path, include_account_columns: bool) {
        let connection = Connection::open(path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );
                INSERT INTO settings (key, value) VALUES
                    ('player.volume', '0.6'),
                    ('player.queue.account-a', '{\"accountId\":\"account-a\",\"entries\":[],\"currentOccurrenceId\":null,\"shuffle\":false,\"repeatMode\":\"off\",\"volume\":0.6,\"shuffleRemaining\":[],\"history\":[],\"queueRevision\":3}');",
            )
            .unwrap();
        if include_account_columns {
            connection
                .execute_batch(
                    "CREATE TABLE outbox (
                        id TEXT PRIMARY KEY,
                        account_id TEXT NOT NULL DEFAULT '',
                        payload TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0,
                        next_attempt_at INTEGER NOT NULL DEFAULT 0
                    );
                    INSERT INTO outbox (id, account_id, payload, created_at, attempts, next_attempt_at)
                    VALUES ('report-a', 'account-a', '{\"eventId\":\"report-a\"}', 10, 2, 3000);",
                )
                .unwrap();
        } else {
            connection
                .execute_batch(
                    "CREATE TABLE outbox (
                        id TEXT PRIMARY KEY,
                        payload TEXT NOT NULL,
                        created_at INTEGER NOT NULL,
                        attempts INTEGER NOT NULL DEFAULT 0
                    );
                    INSERT INTO outbox (id, payload, created_at, attempts)
                    VALUES ('report-a', '{\"eventId\":\"report-a\"}', 10, 2);",
                )
                .unwrap();
        }
    }

    #[test]
    fn imports_the_legacy_sqlite_store_without_touching_it() {
        let directory = temporary_directory();
        let legacy_path = directory.join("melojam.sqlite3");
        write_legacy_database(&legacy_path, true);
        let before = std::fs::read(&legacy_path).unwrap();

        let store = Store::open_with_legacy(&directory.join("melojam.ddb"), &legacy_path).unwrap();
        assert_eq!(store.load_volume(), Some(0.6));
        assert_eq!(
            store
                .load_queue("account-a")
                .unwrap()
                .unwrap()
                .queue_revision,
            3
        );
        let due = store.list_outbox_due("account-a", 3000).unwrap();
        assert_eq!(due.len(), 1);
        assert_eq!(due[0].0, "report-a");
        assert_eq!(due[0].2, 2);
        assert_eq!(std::fs::read(&legacy_path).unwrap(), before);

        drop(store);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn imports_legacy_rows_created_before_account_scoping() {
        let directory = temporary_directory();
        let legacy_path = directory.join("melojam.sqlite3");
        write_legacy_database(&legacy_path, false);

        let store = Store::open_with_legacy(&directory.join("melojam.ddb"), &legacy_path).unwrap();
        assert_eq!(store.list_outbox_due("", 100).unwrap().len(), 1);
        assert_eq!(store.list_outbox_due("", 100).unwrap()[0].2, 2);
        assert!(store.list_outbox_due("account-a", 100).unwrap().is_empty());

        drop(store);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn does_not_import_after_the_store_is_initialised() {
        let directory = temporary_directory();
        let path = directory.join("melojam.ddb");
        Store::open(&path)
            .unwrap()
            .set_setting("keep", "yes")
            .unwrap();

        let legacy_path = directory.join("melojam.sqlite3");
        write_legacy_database(&legacy_path, true);
        let store = Store::open_with_legacy(&path, &legacy_path).unwrap();
        assert_eq!(store.get_setting("keep").unwrap().as_deref(), Some("yes"));
        assert_eq!(store.load_volume(), None);
        assert!(store
            .list_outbox_due("account-a", i64::MAX)
            .unwrap()
            .is_empty());

        drop(store);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn a_failed_import_rolls_back_and_leaves_the_legacy_file() {
        let directory = temporary_directory();
        let path = directory.join("melojam.ddb");
        let legacy_path = directory.join("melojam.sqlite3");
        {
            let store = Store::open(&path).unwrap();
            store.set_setting("keep", "yes").unwrap();
            // Simulate a store whose import never completed.
            let database = store.database.lock().unwrap();
            database
                .execute("DELETE FROM meta WHERE key = 'legacy_sqlite_import'")
                .unwrap();
        }
        write_legacy_database(&legacy_path, true);
        let before = std::fs::read(&legacy_path).unwrap();

        assert!(Store::open_with_legacy(&path, &legacy_path).is_err());

        let store = Store::open(&path).unwrap();
        assert_eq!(store.get_setting("keep").unwrap().as_deref(), Some("yes"));
        assert!(store.get_setting("player.volume").unwrap().is_none());
        assert!(store
            .list_outbox_due("account-a", i64::MAX)
            .unwrap()
            .is_empty());
        assert_eq!(std::fs::read(&legacy_path).unwrap(), before);

        drop(store);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
