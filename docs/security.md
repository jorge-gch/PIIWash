# PIIWash — Security, Privacy & Known Limitations

This document outlines the threat model, verifiable security properties, cryptographic specification, and **honest limitations** of PIIWash.

---

## 1. Zero-Server Privacy Guarantees

1. **100% local execution:** Both the native CLI (`piiwash`) and the web app (`web/` running `piiwash-wasm` inside a Web Worker) perform all detection, transformation, rehydration, and encryption on the user's machine.
2. **No external servers or network calls:** PIIWash has no backend, telemetry, analytics, remote fonts, or external API calls.
3. **Ephemeral memory by default:**
   - In the web app, the reversible `SessionMap` lives exclusively inside **WebAssembly linear memory** within the Web Worker. It is never written to `localStorage`, `sessionStorage`, `IndexedDB`, or `document.cookie`.
   - In the CLI, session maps are only persisted when the user explicitly supplies `--map-out <file>`, and are always written **encrypted** with `0600` owner-only permissions on Unix.

---

## 2. Pseudonymization vs. Anonymization

| PIIWash Mode | Behavior | Session Map? | Legal & Privacy Implications |
|---|---|---|---|
| **Reversible pseudonymization** | Replaces values with consistent tokens (`[CORREO_1]`, `[DOCUMENTO_1]`). | Yes (`SessionMap` in memory or encrypted `.piiwash.enc`). | Under regulations such as GDPR (Art. 4(5)), pseudonymized data **remains personal data** as long as the mapping enabling re-identification exists. Treat `.piiwash.enc` files as secrets. |
| **Irreversible redaction** | Replaces values with non-numbered category tags (`[CORREO]`) or uniform `[REDACTADO]`. | **No** (`session: None`). | Cannot be rehydrated from PIIWash and eliminates co-occurrence linkability across repeated values. However, free text may still contain **quasi-identifiers** (role + date + city + event) enabling indirect re-identification. |

---

## 3. Cryptographic Specification for Encrypted Maps (`.piiwash.enc`)

Encrypted session envelopes are versioned (`piiwash-session-v1`) and fully interoperable between the CLI and Web App:

- **Key Derivation Function (KDF):** `Argon2id` (version `0x13`), OWASP-aligned interactive defaults (`m_cost = 64 MiB`, `t_cost = 3`, `p_cost = 1`) with a fresh 128-bit random salt per encryption (`getrandom` / Web Crypto `crypto.getRandomValues`).
- **Authenticated Encryption (AEAD):** `XChaCha20-Poly1305` with a 256-bit derived key and a fresh 192-bit random nonce per encryption.
- **Header Authentication (AAD):** Format version, algorithm identifiers, `m_cost`/`t_cost`/`p_cost`, and salt are bound as Associated Authenticated Data. Flipping a single bit in either the header or ciphertext causes decryption to fail with a sanitized `DecryptionFailed` error.
- **Decryption DoS Protection:** Before running Argon2id during decryption, KDF parameters are checked against strict safety bounds (`1 MiB..=256 MiB`, `t = 1..=10`, `p = 1..=8`) to prevent untrusted `.piiwash.enc` files from exhausting memory or CPU.
- **Safe CLI Passphrase Input:** Passphrases are never passed as command-line flags; interactive input uses no-echo TTY prompts (`rpassword`), with `--passphrase-file` and `PIIWASH_PASSPHRASE` available for automation.

---

## 4. Memory Hygiene & Realistic Browser Boundaries

- **Native Rust (`piiwash-core` / `piiwash-cli`):**
  - `#![forbid(unsafe_code)]` is enforced on both crates.
  - `SessionMap::drop` zeroizes every stored sensitive string in memory using `zeroize`.
  - Derived keys (`Zeroizing<[u8; 32]>`), CLI passphrases (`Zeroizing<String>`), and intermediate plaintext JSON buffers (`Zeroizing<Vec<u8>>`) are zeroized automatically on drop, including on error paths.
- **Honest browser limitations (JavaScript / WebAssembly):**
  - While `SessionMap` resides in WASM linear memory and is zeroized when clicking **Limpiar sesión**, text typed into `<textarea>` or displayed in the DOM exists as immutable JavaScript `string` values managed by the browser's garbage collector, which does not guarantee deterministic byte-level wiping.
  - Recommendation: close the browser tab after handling highly sensitive documents and avoid running untrusted browser extensions with DOM or clipboard permissions.

---

## 5. Web Hardening (Strict CSP & Offline Execution)

Production builds (`web/dist/index.html`) automatically inject the following Content Security Policy:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
```

- Blocks outbound connections to remote origins (`connect-src 'self'`), third-party scripts/fonts, JavaScript `eval()`, and inline styles (`'unsafe-inline'`).
- **Offline PWA Service Worker (`dist/sw.js`):**
  - Strictly caches only same-origin `GET` requests without query strings on an explicit allowlist of static paths (`/`, `/index.html`, `/manifest.webmanifest`, `/assets/*`, `/icons/*` in `piiwash-app-<hash>`, and opt-in `/ort/*`, `/models/*` in `piiwash-models-v1`).
  - Never caches `POST`, `blob:` URLs, `/sw.js`, cross-origin requests, user documents, or session maps. Users can clear `piiwash-models-v1` directly from the UI at any time.
- When hosting `web/dist/` on your own static server (Nginx, Caddy, Cloudflare Pages, GitHub Pages), additionally configure these HTTP response headers:
  - `Content-Security-Policy: ...; frame-ancestors 'none'` (or `X-Frame-Options: DENY`)
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`

---

## 6. Zero PII Leakage in Errors & Diagnostics

- `PiiWashError`, `Detection`, `CustomRule`, `SessionMap`, `AnonymizeOutput`, `FormatOutput`, and `RehydrateReport` omit or redact raw PII in all `Display` and `Debug` implementations.
- Malformed CSV and JSON errors report only line/column numbers and static reasons—never the failing text snippet.
- `piiwash inspect` never prints raw sensitive substrings.

---

## 7. Known Detector Limitations (Human Review Required)

PIIWash **does not guarantee complete automatic anonymization**:

- **Potential false negatives:**
  - Free-form person names, company names, and postal addresses cannot be reliably detected via regex alone. Use either explicit custom terms (`--term` in CLI / quick-add term in Web) or the **optional local ONNX NER detector (v1.1)** in the Web App.
  - Neural NER models are probabilistic: they can miss uncommon names, all-caps/unaccented names, or text lacking grammatical context (such as CSV cells or terse logs), and can occasionally false-positive on brand names or common nouns.
  - Bare numeric IDs without an accompanying context keyword (`cédula`, `CC`, `DNI`, `NIT`, etc.) or structured country format are intentionally skipped by default to avoid flooding output with false positives.
  - Unformatted phone numbers lacking country code or separators (e.g., bare 10-digit sequences) may not be flagged.
- **Potential false positives:**
  - Internal tracking numbers formatted like local phone numbers or numeric codes preceded by `doc`/`id`.
  - Always inspect detections via the Web interactive review surface or `piiwash inspect` before sharing content externally.

---

## 8. Threat Model

- **In scope:** Accidental PII exposure when pasting text/CSVs/JSON/logs into cloud LLMs; silent network exfiltration by web dependencies; ReDoS attacks via crafted inputs (mitigated by Rust's linear-time `regex` automata); unauthorized offline reading or tampering of `.piiwash.enc` files; token collision corruption and chained rehydration attacks.
- **Out of scope:** A local machine already compromised by malware/keyloggers, malicious browser extensions with DOM/clipboard access, or weak user-chosen passphrases for `.piiwash.enc` files.
