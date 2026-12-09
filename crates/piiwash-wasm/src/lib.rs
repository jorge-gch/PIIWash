//! WebAssembly adapter layer for `piiwash-core`.
//!
//! Exposes a minimal, safe boundary between Rust and JavaScript/TypeScript.

/// Returns the core engine version exposed through the WASM adapter.
#[must_use]
pub const fn core_version() -> &'static str {
    piiwash_core::version()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exposes_core_version() {
        assert_eq!(core_version(), piiwash_core::version());
    }
}
