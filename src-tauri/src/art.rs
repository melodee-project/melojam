use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::SystemTime;

use base64::Engine as _;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::api::SessionStore;
use crate::models::QueueTrack;

const ARTWORK_CACHE_LIMIT_BYTES: u64 = 256 * 1024 * 1024;

pub struct ArtService {
    session: Arc<SessionStore>,
    cache_root: PathBuf,
}

impl ArtService {
    pub fn new(session: Arc<SessionStore>, cache_root: PathBuf) -> Self {
        Self {
            session,
            cache_root,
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
        let root = self.cache_root.clone();
        let protected = cache_path.to_path_buf();
        drop(tokio::task::spawn_blocking(move || {
            let _ = prune_artwork_cache(&root, &protected);
        }));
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
    let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    collect_cache_files(root, &mut files, &mut total)?;
    if total <= ARTWORK_CACHE_LIMIT_BYTES {
        return Ok(());
    }
    files.sort_by_key(|(_, _, modified)| *modified);
    for (path, size, _) in files {
        if total <= ARTWORK_CACHE_LIMIT_BYTES {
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
    use super::{decode_with_limits, resize_jpeg};
    use image::error::LimitErrorKind;
    use image::{DynamicImage, ImageError, ImageFormat, Limits, Rgb, RgbImage};
    use std::io::Cursor;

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
}
