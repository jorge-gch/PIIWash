//! Core engine for PIIWash.
//!
//! This crate is intentionally pure (no filesystem I/O, no network access)
//! so it compiles cleanly to both native targets (CLI) and WebAssembly (Web).

#![forbid(unsafe_code)]

/// Returns the semantic version of the `piiwash-core` engine.
#[must_use]
pub const fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_non_empty() {
        assert!(!version().is_empty());
        assert_eq!(version(), "0.1.0");
    }
}
