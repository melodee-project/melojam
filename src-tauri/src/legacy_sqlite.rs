//! Read-only reader for the SQLite database used before the move to DecentDB.
//!
//! The importer only needs the small amount of state the old store held:
//! settings (including the JSON queues) and the play-report outbox. The old
//! file is never opened in place or changed: this module copies it and any
//! write-ahead-log sidecars into a private snapshot, optionally lets SQLite
//! recover the snapshot's log, reads the state, and removes the snapshot.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension};

pub struct LegacySetting {
    pub key: String,
    pub value: String,
}

pub struct LegacyOutboxRow {
    pub id: String,
    pub account_id: String,
    pub payload: String,
    pub created_at: i64,
    pub attempts: i64,
    pub next_attempt_at: i64,
}

pub struct LegacyData {
    pub settings: Vec<LegacySetting>,
    pub outbox: Vec<LegacyOutboxRow>,
}

fn table_exists(connection: &Connection, table: &str) -> Result<bool> {
    let found: Option<String> = connection
        .query_row(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?1",
            [table],
            |row| row.get(0),
        )
        .optional()?;
    Ok(found.is_some())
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

fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name: OsString = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

fn snapshot_database(path: &Path, directory: &Path) -> Result<PathBuf> {
    std::fs::create_dir_all(directory).with_context(|| {
        format!(
            "create legacy import scratch directory {}",
            directory.display()
        )
    })?;
    let copy = directory.join("legacy.sqlite3");
    std::fs::copy(path, &copy)
        .with_context(|| format!("copy legacy SQLite database at {}", path.display()))?;
    for suffix in ["-wal", "-shm"] {
        let source = sidecar(path, suffix);
        if source.exists() {
            std::fs::copy(&source, sidecar(&copy, suffix))
                .with_context(|| format!("copy legacy SQLite sidecar at {}", source.display()))?;
        }
    }
    Ok(copy)
}

fn read_connection(connection: &Connection) -> Result<LegacyData> {
    let mut settings = Vec::new();
    if table_exists(connection, "settings")? {
        let mut statement = connection.prepare("SELECT key, value FROM settings")?;
        let rows = statement.query_map([], |row| {
            Ok(LegacySetting {
                key: row.get(0)?,
                value: row.get(1)?,
            })
        })?;
        for row in rows {
            settings.push(row?);
        }
    }

    let mut outbox = Vec::new();
    if table_exists(connection, "outbox")? {
        let account_column = if has_column(connection, "outbox", "account_id")? {
            "account_id"
        } else {
            "''"
        };
        let next_attempt_column = if has_column(connection, "outbox", "next_attempt_at")? {
            "next_attempt_at"
        } else {
            "0"
        };
        let query = format!(
            "SELECT id, {account_column}, payload, created_at, attempts, {next_attempt_column} FROM outbox"
        );
        let mut statement = connection.prepare(&query)?;
        let rows = statement.query_map([], |row| {
            Ok(LegacyOutboxRow {
                id: row.get(0)?,
                account_id: row.get(1)?,
                payload: row.get(2)?,
                created_at: row.get(3)?,
                attempts: row.get(4)?,
                next_attempt_at: row.get(5)?,
            })
        })?;
        for row in rows {
            outbox.push(row?);
        }
    }

    Ok(LegacyData { settings, outbox })
}

/// Read the old store without changing it. A missing settings or outbox table
/// is treated as empty, matching a database an older release created.
pub fn read(path: &Path) -> Result<LegacyData> {
    let directory =
        std::env::temp_dir().join(format!("melojam-legacy-import-{}", uuid::Uuid::new_v4()));
    let result = (|| {
        let copy = snapshot_database(path, &directory)?;
        let connection = Connection::open(&copy)
            .with_context(|| format!("open legacy SQLite snapshot at {}", copy.display()))?;
        read_connection(&connection)
    })();
    let _ = std::fs::remove_dir_all(&directory);
    result
}

#[cfg(test)]
mod tests {
    use super::read;
    use rusqlite::Connection;

    #[test]
    fn reads_an_uncheckpointed_write_ahead_log_from_the_snapshot() {
        let directory =
            std::env::temp_dir().join(format!("melojam-legacy-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("legacy.sqlite3");
        let writer = Connection::open(&path).unwrap();
        writer
            .execute_batch(
                "PRAGMA journal_mode = WAL;
                 PRAGMA wal_autocheckpoint = 0;
                 CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
                 INSERT INTO settings (key, value) VALUES ('player.volume', '0.55');",
            )
            .unwrap();
        assert!(directory.join("legacy.sqlite3-wal").exists());

        let data = read(&path).unwrap();
        assert_eq!(data.settings.len(), 1);
        assert_eq!(data.settings[0].key, "player.volume");
        assert_eq!(data.settings[0].value, "0.55");

        drop(writer);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
