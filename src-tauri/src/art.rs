use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

use base64::Engine as _;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::api::SessionStore;
use crate::models::QueueTrack;

const ARTWORK_CACHE_LIMIT_BYTES: u64 = 256 * 1024 * 1024;
const PRUNE_WRITE_INTERVAL: u32 = 64;
const PRUNE_MIN_INTERVAL: Duration = Duration::from_secs(600);

#[derive(Default)]
struct PruneGate {
    writes_since_prune: u32,
    last_prune: Option<Instant>,
    in_flight: bool,
}

fn prune_due(gate: &PruneGate, now: Instant) -> bool {
    gate.writes_since_prune >= PRUNE_WRITE_INTERVAL
        && gate
            .last_prune
            .is_none_or(|last| now.duration_since(last) >= PRUNE_MIN_INTERVAL)
}

pub struct ArtService {
    session: Arc<SessionStore>,
    cache_root: PathBuf,
    prune_gate: Arc<tokio::sync::Mutex<PruneGate>>,
}

impl ArtService {
    pub fn new(session: Arc<SessionStore>, cache_root: PathBuf) -> Self {
        Self {
            session,
            cache_root,
            prune_gate: Arc::new(tokio::sync::Mutex::new(PruneGate::default())),
        }
    }

    async fn account_directory(&self) -> Result<PathBuf, String> {
        let session = self
            .session
            .active()
            .ok_or_else(|| "Sign in to load images.".to_owned())?;
        let mut hasher = Sha256::new();
        hasher.update(session.base_url.as_bytes());
        hasher.update(b"|");
        hasher.update(session.account.id.as_bytes());
        let label = hex_prefix(&hasher.finalize(), 8);
        let directory = self.cache_root.join(label);
        tokio::fs::create_dir_all(&directory)
            .await
            .map_err(|error| format!("Could not prepare the image cache: {error}"))?;
        Ok(directory)
    }

    pub async fn artwork_data_url(
        &self,
        kind: &str,
        id: &str,
        size: u32,
    ) -> Result<String, String> {
        let cache_path = self.artwork_jpeg_file(kind, id, size).await?;
        let bytes = tokio::fs::read(&cache_path)
            .await
            .map_err(|error| format!("Could not read cached artwork: {error}"))?;
        Ok(data_url(&bytes))
    }

    async fn artwork_jpeg_file(&self, kind: &str, id: &str, size: u32) -> Result<PathBuf, String> {
        if !matches!(kind, "artist" | "release" | "track" | "playlist") {
            return Err("Unsupported artwork type.".to_owned());
        }
        if id.is_empty()
            || id.len() > 64
            || !id
                .chars()
                .all(|character| character.is_ascii_hexdigit() || character == '-')
        {
            return Err("Invalid artwork owner id.".to_owned());
        }
        let size = clamp_size(size);
        let directory = self.account_directory().await?;
        let cache_path = directory.join(format!("{kind}-{id}-{size}.jpg"));
        if tokio::fs::try_exists(&cache_path).await.unwrap_or(false) {
            return Ok(cache_path);
        }
        let (content_type, bytes) = self.session.fetch_artwork(kind, id).await?;
        let jpeg = process_image(bytes, content_type.as_deref(), size).await?;
        self.cache_image(&cache_path, &jpeg).await?;
        Ok(cache_path)
    }

    /// Resolve a local, resized artwork file suitable for an OS notification.
    /// The first available candidate wins; the caller falls back to the app icon
    /// when no track artwork can be resolved.
    pub async fn notification_artwork_path(&self, track: &QueueTrack) -> Result<PathBuf, String> {
        let mut candidates: Vec<(&str, String)> = Vec::new();
        if let Some(release_id) = track
            .release_id
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            candidates.push(("release", release_id.to_owned()));
        }
        let track_id = track.id.trim();
        if !track_id.is_empty() {
            candidates.push(("track", track_id.to_owned()));
        }
        let mut last_error = "No artwork is available for this track.".to_owned();
        for (kind, id) in candidates {
            match self.artwork_jpeg_file(kind, &id, 512).await {
                Ok(path) => return Ok(path),
                Err(error) => last_error = error,
            }
        }
        Err(last_error)
    }

    pub async fn avatar_data_url(
        &self,
        revision: Option<i64>,
        size: u32,
    ) -> Result<String, String> {
        let size = clamp_size(size);
        let directory = self.account_directory().await?;
        let revision_label =
            revision.map_or_else(|| "current".to_owned(), |value| value.to_string());
        let cache_path = directory.join(format!("avatar-{revision_label}-{size}.jpg"));
        if let Ok(bytes) = tokio::fs::read(&cache_path).await {
            return Ok(data_url(&bytes));
        }
        let (content_type, bytes) = self.session.fetch_avatar().await?;
        let jpeg = process_image(bytes, content_type.as_deref(), size).await?;
        self.cache_image(&cache_path, &jpeg).await?;
        Ok(data_url(&jpeg))
    }

    async fn cache_image(&self, cache_path: &Path, bytes: &[u8]) -> Result<(), String> {
        atomic_write(cache_path, bytes)
            .await
            .map_err(|error| format!("Could not cache image: {error}"))?;
        let should_prune = {
            let mut gate = self.prune_gate.lock().await;
            gate.writes_since_prune = gate.writes_since_prune.saturating_add(1);
            let now = Instant::now();
            if !gate.in_flight && prune_due(&gate, now) {
                gate.in_flight = true;
                gate.last_prune = Some(now);
                gate.writes_since_prune = 0;
                true
            } else {
                false
            }
        };
        if should_prune {
            let root = self.cache_root.clone();
            let protected = cache_path.to_path_buf();
            let gate = self.prune_gate.clone();
            tauri::async_runtime::spawn(async move {
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = prune_artwork_cache(&root, &protected);
                })
                .await;
                gate.lock().await.in_flight = false;
            });
        }
        Ok(())
    }

    pub async fn clear_avatar_cache(&self) -> Result<(), String> {
        let directory = self.account_directory().await?;
        let mut entries = tokio::fs::read_dir(&directory)
            .await
            .map_err(|error| format!("Could not read the image cache: {error}"))?;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|error| format!("Could not inspect the image cache: {error}"))?
        {
            let name = entry.file_name();
            if name.to_string_lossy().starts_with("avatar-") {
                if let Err(error) = tokio::fs::remove_file(entry.path()).await {
                    if error.kind() != io::ErrorKind::NotFound {
                        return Err(format!("Could not clear cached avatars: {error}"));
                    }
                }
            }
        }
        Ok(())
    }

    pub async fn clear_cache(&self) -> Result<(), String> {
        if tokio::fs::try_exists(&self.cache_root)
            .await
            .unwrap_or(false)
        {
            tokio::fs::remove_dir_all(&self.cache_root)
                .await
                .map_err(|error| format!("Could not clear the image cache: {error}"))?;
        }
        Ok(())
    }
}

fn clamp_size(size: u32) -> u32 {
    size.clamp(32, 1024)
}

fn data_url(bytes: &[u8]) -> String {
    format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

async fn process_image(
    bytes: Vec<u8>,
    content_type: Option<&str>,
    size: u32,
) -> Result<Vec<u8>, String> {
    if let Some(content_type) = content_type {
        if !content_type.starts_with("image/") {
            return Err("The server returned something other than an image.".to_owned());
        }
    }
    tokio::task::spawn_blocking(move || resize_jpeg(&bytes, size))
        .await
        .map_err(|error| format!("Image processing task failed: {error}"))?
}

fn decode_with_limits(
    bytes: &[u8],
    limits: image::Limits,
) -> Result<image::DynamicImage, image::ImageError> {
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()?;
    reader.limits(limits);
    reader.decode()
}

fn resize_jpeg(bytes: &[u8], size: u32) -> Result<Vec<u8>, String> {
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(12_000);
    limits.max_image_height = Some(12_000);
    let image = decode_with_limits(bytes, limits).map_err(|error| match error {
        image::ImageError::Limits(limit)
            if matches!(limit.kind(), image::error::LimitErrorKind::DimensionError) =>
        {
            "Image dimensions are unexpectedly large.".to_owned()
        }
        image::ImageError::Limits(limit)
            if matches!(
                limit.kind(),
                image::error::LimitErrorKind::InsufficientMemory
            ) =>
        {
            "Image is too large to decode.".to_owned()
        }
        other => format!("Could not decode image: {other}"),
    })?;
    // `DynamicImage::thumbnail` fits the source within the bounding box and
    // preserves aspect ratio. `imageops::thumbnail` would stretch it to a square.
    let resized = image.thumbnail(size, size).to_rgb8();
    let mut output = std::io::Cursor::new(Vec::new());
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, 86);
    encoder
        .encode_image(&image::DynamicImage::ImageRgb8(resized))
        .map_err(|error| format!("Could not prepare image: {error}"))?;
    Ok(output.into_inner())
}

async fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "The image cache path has no parent directory.".to_owned())?;
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .ok_or_else(|| "The image cache filename is not valid.".to_owned())?;
    let temporary = parent.join(format!("{stem}.{}.tmp", Uuid::new_v4()));
    if let Err(error) = tokio::fs::write(&temporary, bytes).await {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(error.to_string());
    }
    match tokio::fs::rename(&temporary, path).await {
        Ok(()) => Ok(()),
        Err(first_error) => {
            // Windows refuses to rename over an existing file. A remove + retry
            // is safe here because the temporary name is unique per writer.
            let retry = tokio::fs::try_exists(path).await.unwrap_or(false)
                && tokio::fs::remove_file(path).await.is_ok();
            if retry {
                if let Err(second_error) = tokio::fs::rename(&temporary, path).await {
                    let _ = tokio::fs::remove_file(&temporary).await;
                    return Err(second_error.to_string());
                }
                Ok(())
            } else {
                let _ = tokio::fs::remove_file(&temporary).await;
                Err(first_error.to_string())
            }
        }
    }
}

fn prune_artwork_cache(root: &Path, protected: &Path) -> io::Result<()> {
    prune_artwork_cache_with_limit(root, protected, ARTWORK_CACHE_LIMIT_BYTES)
}

fn prune_artwork_cache_with_limit(root: &Path, protected: &Path, limit: u64) -> io::Result<()> {
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    collect_cache_files(root, &mut files, &mut total)?;
    if total <= limit {
        return Ok(());
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    for (path, size, _) in files {
        if total <= limit {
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

fn collect_cache_files(
    directory: &Path,
    files: &mut Vec<(PathBuf, u64, SystemTime)>,
    total: &mut u64,
) -> io::Result<()> {
    let entries = match fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    for entry in entries {
        let entry = entry?;
        let path = entry.path();
        let metadata = entry.metadata()?;
        if metadata.is_dir() {
            collect_cache_files(&path, files, total)?;
        } else if metadata.is_file()
            && path.extension().and_then(|value| value.to_str()) == Some("jpg")
        {
            *total += metadata.len();
            files.push((
                path,
                metadata.len(),
                metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
            ));
        }
    }
    Ok(())
}

fn hex_prefix(bytes: &[u8], count: usize) -> String {
    let mut output = String::with_capacity(count * 2);
    for byte in bytes.iter().take(count) {
        output.push_str(&format!("{byte:02x}"));
    }
    output
}

#[cfg(test)]
mod tests {
    use super::{
        decode_with_limits, prune_artwork_cache_with_limit, prune_due, resize_jpeg, PruneGate,
        PRUNE_MIN_INTERVAL, PRUNE_WRITE_INTERVAL,
    };
    use image::error::LimitErrorKind;
    use image::{DynamicImage, ImageError, ImageFormat, Limits, Rgb, RgbImage};
    use std::fs;
    use std::io::Cursor;
    use std::path::PathBuf;
    use std::time::{Duration, Instant, SystemTime};
    use uuid::Uuid;

    #[test]
    fn resizing_non_square_image_preserves_aspect_ratio() {
        let source = DynamicImage::ImageRgb8(RgbImage::from_fn(400, 200, |x, y| {
            Rgb([(x % 255) as u8, (y % 255) as u8, 120])
        }));
        let mut input = Cursor::new(Vec::new());
        source.write_to(&mut input, ImageFormat::Png).unwrap();

        let output = resize_jpeg(input.get_ref(), 100).unwrap();
        let resized = image::load_from_memory(&output).unwrap();
        assert_eq!((resized.width(), resized.height()), (100, 50));
        assert!(resized.width() <= 100);
        assert!(resized.height() <= 100);
    }

    #[test]
    fn webp_avatar_bytes_are_converted_for_display() {
        let source = DynamicImage::ImageRgb8(RgbImage::from_fn(64, 64, |x, y| {
            Rgb([(x * 3) as u8, (y * 3) as u8, 120])
        }));
        let mut input = Cursor::new(Vec::new());
        source.write_to(&mut input, ImageFormat::WebP).unwrap();

        let output = resize_jpeg(input.get_ref(), 32).unwrap();
        let resized = image::load_from_memory(&output).unwrap();
        assert_eq!((resized.width(), resized.height()), (32, 32));
    }

    #[test]
    fn decode_with_limits_enforces_dimensions_before_allocating() {
        let source = DynamicImage::ImageRgb8(RgbImage::from_fn(11, 4, |x, y| {
            Rgb([(x * 10) as u8, (y * 20) as u8, 120])
        }));
        let mut input = Cursor::new(Vec::new());
        source.write_to(&mut input, ImageFormat::Png).unwrap();
        decode_with_limits(input.get_ref(), Limits::default()).unwrap();
        let mut limits = Limits::default();
        limits.max_image_width = Some(10);
        match decode_with_limits(input.get_ref(), limits).unwrap_err() {
            ImageError::Limits(limit) => {
                assert_eq!(limit.kind(), LimitErrorKind::DimensionError);
            }
            other => panic!("unexpected error: {other}"),
        }
        assert!(decode_with_limits(b"not an image", Limits::default()).is_err());
    }

    fn aged_jpeg(path: &std::path::Path, age: Duration) {
        fs::write(path, vec![b'x'; 100]).unwrap();
        let file = fs::OpenOptions::new().write(true).open(path).unwrap();
        file.set_modified(SystemTime::now() - age).unwrap();
    }

    fn art_temp_dir() -> PathBuf {
        std::env::temp_dir().join(format!("melojam-art-{}", Uuid::new_v4()))
    }

    #[test]
    fn prune_due_requires_both_enough_writes_and_elapsed_time() {
        let now = Instant::now();
        let mut gate = PruneGate {
            writes_since_prune: PRUNE_WRITE_INTERVAL - 1,
            last_prune: None,
            in_flight: false,
        };
        assert!(!prune_due(&gate, now));
        gate.writes_since_prune = PRUNE_WRITE_INTERVAL;
        assert!(prune_due(&gate, now));
        gate.last_prune = Some(now);
        assert!(!prune_due(
            &gate,
            now + PRUNE_MIN_INTERVAL - Duration::from_secs(1)
        ));
        assert!(prune_due(&gate, now + PRUNE_MIN_INTERVAL));
    }

    #[test]
    fn prune_removes_only_the_oldest_file_when_over_limit() {
        let root = art_temp_dir();
        fs::create_dir_all(&root).unwrap();
        let oldest = root.join("oldest.jpg");
        let middle = root.join("middle.jpg");
        let newest = root.join("newest.jpg");
        aged_jpeg(&oldest, Duration::from_secs(3 * 3600));
        aged_jpeg(&middle, Duration::from_secs(2 * 3600));
        aged_jpeg(&newest, Duration::from_secs(3600));
        prune_artwork_cache_with_limit(&root, &newest, 250).unwrap();
        assert!(!oldest.exists());
        assert!(middle.exists());
        assert!(newest.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prune_skips_protected_files_and_ignores_non_jpegs() {
        let root = art_temp_dir();
        fs::create_dir_all(&root).unwrap();
        let oldest = root.join("oldest.jpg");
        let middle = root.join("middle.jpg");
        let newest = root.join("newest.jpg");
        let other = root.join("other.png");
        aged_jpeg(&oldest, Duration::from_secs(3 * 3600));
        aged_jpeg(&middle, Duration::from_secs(2 * 3600));
        aged_jpeg(&newest, Duration::from_secs(3600));
        fs::write(&other, vec![b'x'; 1_000]).unwrap();
        prune_artwork_cache_with_limit(&root, &oldest, 250).unwrap();
        assert!(oldest.exists());
        assert!(!middle.exists());
        assert!(newest.exists());
        assert!(other.exists());
        let _ = fs::remove_dir_all(&root);
    }
}
