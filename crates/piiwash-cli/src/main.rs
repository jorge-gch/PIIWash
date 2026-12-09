//! Command-line interface binary for PIIWash.

#![forbid(unsafe_code)]

fn main() {
    println!("piiwash v{}", piiwash_core::version());
}
