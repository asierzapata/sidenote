//! Local image attachments stored under `<data_dir>/files/`.
//!
//! Each upload receives a 128-bit random capability ID (`att_<32 hex>`) so `<img>` tags in
//! rendered markdown can load it directly without carrying a bearer token.

use std::path::Path;

use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::error::ApiError;

pub const MAX_ATTACHMENT_BYTES: usize = 10 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageType {
    Png,
    Jpeg,
    Webp,
    Gif,
}

impl ImageType {
    pub fn from_mime(mime: &str) -> Option<Self> {
        let base = mime.split(';').next()?.trim().to_ascii_lowercase();
        match base.as_str() {
            "image/png" => Some(Self::Png),
            "image/jpeg" => Some(Self::Jpeg),
            "image/webp" => Some(Self::Webp),
            "image/gif" => Some(Self::Gif),
            _ => None,
        }
    }

    pub fn detect(bytes: &[u8]) -> Option<Self> {
        if bytes.len() >= 8 && &bytes[..8] == b"\x89PNG\r\n\x1a\n" {
            Some(Self::Png)
        } else if bytes.len() >= 3 && &bytes[..3] == b"\xff\xd8\xff" {
            Some(Self::Jpeg)
        } else if bytes.len() >= 6 && (&bytes[..6] == b"GIF87a" || &bytes[..6] == b"GIF89a") {
            Some(Self::Gif)
        } else if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }

    pub fn mime(self) -> &'static str {
        match self {
            Self::Png => "image/png",
            Self::Jpeg => "image/jpeg",
            Self::Webp => "image/webp",
            Self::Gif => "image/gif",
        }
    }

    pub fn ext(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Jpeg => "jpg",
            Self::Webp => "webp",
            Self::Gif => "gif",
        }
    }
}

#[derive(Debug, Serialize)]
pub struct Attachment {
    pub id: String,
    pub filename: String,
    pub mime_type: String,
    pub size_bytes: i64,
    pub url: String,
    pub markdown: String,
}

pub fn is_valid_id(id: &str) -> bool {
    id.strip_prefix("att_")
        .is_some_and(|hex| hex.len() == 32 && hex.chars().all(|c| c.is_ascii_hexdigit()))
}

fn generate_id() -> String {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).expect("the OS random source is available");
    let mut id = String::with_capacity(36);
    id.push_str("att_");
    for b in bytes {
        id.push_str(&format!("{b:02x}"));
    }
    id
}

fn sanitize_filename(raw: Option<&str>, kind: ImageType) -> String {
    let cleaned = raw
        .map(|s| {
            // Strip any directory component and control/markdown-breaking characters.
            let base = s.rsplit(['/', '\\']).next().unwrap_or(s);
            let filtered: String = base
                .chars()
                .filter(|c| !c.is_control() && !matches!(c, '[' | ']' | '\n' | '\r'))
                .take(200)
                .collect();
            filtered.trim().to_string()
        })
        .filter(|s| !s.is_empty());
    cleaned.unwrap_or_else(|| format!("image.{}", kind.ext()))
}

pub fn save(
    conn: &Connection,
    files_dir: &Path,
    now: &str,
    declared_mime: &str,
    raw_filename: Option<&str>,
    bytes: &[u8],
) -> Result<Attachment, ApiError> {
    if bytes.is_empty() {
        return Err(ApiError::BadRequest("attachment body is empty".into()));
    }
    if bytes.len() > MAX_ATTACHMENT_BYTES {
        return Err(ApiError::BadRequest("attachment must be 10 MB or smaller".into()));
    }
    let kind = ImageType::from_mime(declared_mime)
        .ok_or_else(|| ApiError::BadRequest("Content-Type must be image/png, image/jpeg, image/webp, or image/gif".into()))?;
    let detected = ImageType::detect(bytes)
        .ok_or_else(|| ApiError::BadRequest("file does not look like a PNG, JPEG, WebP, or GIF image".into()))?;
    if detected != kind {
        return Err(ApiError::BadRequest("image bytes do not match the declared Content-Type".into()));
    }

    let id = generate_id();
    let filename = sanitize_filename(raw_filename, kind);
    let sha256: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    let size_bytes = bytes.len() as i64;

    std::fs::create_dir_all(files_dir).map_err(|e| ApiError::Internal(e.into()))?;
    let path = files_dir.join(format!("{id}.{}", kind.ext()));
    std::fs::write(&path, bytes).map_err(|e| ApiError::Internal(e.into()))?;

    if let Err(err) = conn.execute(
        "INSERT INTO attachments (id, filename, mime_type, size_bytes, sha256, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, filename, kind.mime(), size_bytes, sha256, now],
    ) {
        let _ = std::fs::remove_file(&path);
        return Err(err.into());
    }

    let url = format!("/api/v1/attachments/{id}");
    let markdown = format!("![{filename}]({url})");
    Ok(Attachment { id, filename, mime_type: kind.mime().to_string(), size_bytes, url, markdown })
}

pub fn load(conn: &Connection, files_dir: &Path, id: &str) -> Result<(String, Vec<u8>), ApiError> {
    if !is_valid_id(id) {
        return Err(ApiError::NotFound);
    }
    let mime_type: String = conn
        .query_row("SELECT mime_type FROM attachments WHERE id = ?1", params![id], |row| row.get(0))
        .optional()?
        .ok_or(ApiError::NotFound)?;
    let kind = ImageType::from_mime(&mime_type).ok_or(ApiError::NotFound)?;
    let path = files_dir.join(format!("{id}.{}", kind.ext()));
    let bytes = std::fs::read(&path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            ApiError::NotFound
        } else {
            ApiError::Internal(e.into())
        }
    })?;
    Ok((mime_type, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn magic_bytes_detection_works() {
        assert_eq!(ImageType::detect(b"\x89PNG\r\n\x1a\nrest"), Some(ImageType::Png));
        assert_eq!(ImageType::detect(b"\xff\xd8\xff\xe0rest"), Some(ImageType::Jpeg));
        assert_eq!(ImageType::detect(b"GIF89arest"), Some(ImageType::Gif));
        assert_eq!(ImageType::detect(b"GIF87arest"), Some(ImageType::Gif));
        assert_eq!(ImageType::detect(b"RIFF\x00\x00\x00\x00WEBPVP8 "), Some(ImageType::Webp));
        assert_eq!(ImageType::detect(b"<svg></svg>"), None);
        assert_eq!(ImageType::detect(b"plain text"), None);
    }

    #[test]
    fn id_validation_is_strict() {
        let id = generate_id();
        assert!(is_valid_id(&id));
        assert!(!is_valid_id("att_short"));
        assert!(!is_valid_id("../att_0123456789abcdef0123456789abcdef"));
        assert!(!is_valid_id("att_0123456789abcdef0123456789abcdeg"));
    }
}
