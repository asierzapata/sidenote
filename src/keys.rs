//! Space keys: 256 random bits, shown once, stored only as a SHA-256 hash.
//!
//! A slow password hash would add nothing here: the keys are random, so there is no
//! dictionary to try, and a fast hash keeps the per-request lookup cheap.

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha256};

const PREFIX: &str = "sn_";
const CAPTURE_PREFIX: &str = "sn_cap_";

pub fn generate() -> String {
    generate_with_prefix(PREFIX)
}

pub fn generate_capture() -> String {
    generate_with_prefix(CAPTURE_PREFIX)
}

/// A name for one ticket that no other will ever have.
pub fn generate_ticket() -> String {
    generate_with_prefix("sidenote-")
}

fn generate_with_prefix(prefix: &str) -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random source is available");
    format!("{prefix}{}", URL_SAFE_NO_PAD.encode(bytes))
}

pub fn hash(key: &str) -> String {
    Sha256::digest(key.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_long_random_and_distinct() {
        let a = generate();
        let b = generate();
        assert_ne!(a, b);
        // 32 bytes in unpadded base64 is 43 characters.
        assert_eq!(a.len(), PREFIX.len() + 43);
        assert_eq!(hash(&a), hash(&a));
        assert_ne!(hash(&a), hash(&b));
    }
}
