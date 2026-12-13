# PIIWash Architecture

This document describes the internal architecture of PIIWash, module boundaries, and key Architectural Decision Records (ADRs) that enable the exact same Rust privacy engine to run natively in the CLI and locally in the browser via WebAssembly.

---

## 1. Cargo Workspace Overview

```text
                       ┌──────────────────────────────────────────┐
                       │          piiwash-core (Rust)             │
                       │     100% pure, #![forbid(unsafe_code)]   │
                       │      no filesystem I/O, no networking    │
                       │                                          │
                       │  • detector/   (Regex + Luhn + std::net) │
                       │  • resolver.rs (O(k log k) BTreeMap)     │
                       │  • session.rs  (SessionMap + Zeroize)    │
                       │  • engine.rs   (Reversible/Irrev/Rehydr) │
                       │  • formats/    (Plain, CSV, JSON, Log)   │
                       │  • crypto.rs   (Argon2id + XChaCha20)    │
                       └─────────────┬──────────────┬─────────────┘
                                     │              │
                        x86_64 / aarch64       wasm32-unknown-unknown
                                     │              │
                                     ▼              ▼
                 ┌───────────────────────┐   ┌──────────────────────────┐
                 │  piiwash-cli (Rust)   │   │   piiwash-wasm (Rust)    │
                 │  • clap + rpassword   │   │   • wasm-bindgen API     │
                 │  • stdin/stdout/files │   │   • PiiWashSession       │
                 │  • 0600 file perms    │   │   • Utf16Mapper (O(n))   │
                 └───────────────────────┘   └────────────┬─────────────┘
                                                          │
                                                          ▼
                                             ┌──────────────────────────┐
                                             │   web/ (React + TS)      │
                                             │   • Dedicated Web Worker │
                                             │   • Typed RPC client     │
                                             │   • UTF-16 review UI     │
                                             │   • Strict prod CSP      │
                                             └──────────────────────────┘
```

---

## 2. Two-Step Processing Pipeline (`analyze` → Review → `apply`)

To support mandatory **human review before sharing**, the core engine decouples detection from transformation:

1. **Analysis (`Engine::analyze` / `analyze_with_external`):**
   - Runs all enabled detectors from `DetectorConfig` (each implementing `Detector: Send + Sync`).
   - Every `Detection` stores **only** a UTF-8 byte `Span { start, end }`, `EntityType`, `Confidence`, and `detector_id`—never a copy of the raw PII substring.
   - `resolve_overlaps` produces a strictly non-overlapping, start-sorted list deterministically (`EntityType::priority` → `Confidence` → longer `Span` → earlier `start` → `detector_id`) in **`O(k log k)`** time using an interval-indexed `BTreeMap<usize, usize>`.
2. **Review & Transformation (`apply_detections` / `Engine::process_format`):**
   - Users can discard false positives or add custom literal terms (`CustomRule::Literal`) before applying redaction.
   - `collect_reserved_tokens` scans the full document once (`O(N)`) for literal `[PREFIX_N]` substrings so token allocation avoids collisions in `O(1)` per entity across multi-megabyte documents.
   - In reversible mode, a single `SessionMap` is shared across every CSV cell, JSON string value, and log line to guarantee consistent tokens across the entire document.
   - In irreversible mode, no `SessionMap` is ever created (`session: None`).
3. **Single-Pass Rehydration (`rehydrate`):**
   - Scans tokenized input left-to-right in a **single pass** for `[PREFIX_N]` tokens, preventing recursive/chained substitution attacks and reporting both `unknown_tokens` and `unused_session_tokens`.

---

## 3. Architectural Decision Records (ADRs)

### ADR-01: Linear-Time Rust `regex` Crate Instead of Backtracking Engines
- **Decision:** Use Rust's `regex` crate with static `OnceLock` compilation and a `1 MiB` compiled-size cap on custom user patterns.
- **Rationale:** Finite-automaton matching guarantees linear `O(n)` execution immune to Regular Expression Denial of Service (ReDoS), unlike backtracking engines (PCRE / JavaScript `RegExp`).

### ADR-02: Keeping `SessionMap` Inside WASM Linear Memory
- **Decision:** `PiiWashSession` in `piiwash-wasm` owns `Option<SessionMap>` inside WebAssembly memory within the Web Worker, returning only tokenized output, non-sensitive statistics, span metadata, or encrypted `.piiwash.enc` envelopes to JavaScript.
- **Rationale:** Minimizes plaintext PII duplication on the JavaScript heap and ensures `clear_session()` triggers Rust `Drop` + `zeroize` directly inside WASM memory.

### ADR-03: Incremental UTF-8 ↔ UTF-16 Offset Mapping at the WASM Boundary
- **Decision:** `crates/piiwash-wasm/src/utf16.rs` maps sorted Rust UTF-8 byte offsets to JavaScript UTF-16 code unit offsets in a single `O(n)` pass.
- **Rationale:** Accented characters (`á`, `é`, `ñ`) and 4-byte emojis (`🌳`, `🔒`) differ in length between UTF-8 and UTF-16; exposing `start_utf16`/`end_utf16` ensures exact highlighting in React without off-by-one drift.

### ADR-04: Pure-Rust Authenticated Encryption (Argon2id + XChaCha20-Poly1305)
- **Decision:** Use pure-Rust RustCrypto crates (`argon2`, `chacha20poly1305`, `getrandom` with the `js` feature) wrapped in a versioned JSON envelope (`piiwash-session-v1`) with AAD header binding.
- **Rationale:** Compiles cleanly without C toolchains to both native targets and `wasm32-unknown-unknown`, provides 192-bit random nonces resistant to collision, and guarantees bidirectional CLI ↔ Web interoperability.

### ADR-05: Optional Local NER via ONNX Runtime Web (`ner.worker.ts` — v1.1)
- **Decision:** Run `onnxruntime-web/wasm` inside a lazily spawned secondary Web Worker (`web/src/workers/ner.worker.ts`) backed by a pure TypeScript cased WordPiece tokenizer (`web/src/ner/wordpiece.ts`), sliding-window encoder (>512 tokens), and BIO decoder (`web/src/ner/bioDecoder.ts`). Local ORT WASM binaries are copied to `/ort/` at build/dev time (zero CDN), and predictions are merged into `piiwash-core` through `PiiWashSession::analyze_with_external` (UTF-16 → UTF-8 validated).
- **Rationale:** Keeps the default deterministic Rust experience instantaneous with zero ONNX overhead until opted in, preserves strict `'self'` CSP compliance, supports both BERT and DistilBERT ONNX models automatically (`token_type_ids` detection), and reuses the exact same Rust overlap resolver, session map, rehydration, and `.piiwash.enc` encryption.

### ADR-06: Zero-Dependency Auditable Dual-Cache PWA Service Worker (v1.2)
- **Decision:** Generate a small standalone Service Worker (`dist/sw.js`) directly from a Vite `generateBundle` plugin (`web/src/pwa/swSource.ts` + `web/vite.config.ts`) instead of adding Workbox/`vite-plugin-pwa`, isolating core precached assets (`piiwash-app-<sha256>`) from optional model/runtime weights (`piiwash-models-v1`).
- **Rationale:** Zero transitive npm dependencies, transparent allowlist-only caching (strictly same-origin `GET` without query strings on `/`, `/index.html`, `/assets/*`, `/icons/*`, `/manifest.webmanifest`, `/ort/*`, and `/models/*`), automatic stale-cache eviction on app updates without re-downloading 130 MB NER weights, and instant offline startup.
