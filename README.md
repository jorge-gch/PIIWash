# PIIWash

A **100% local (zero-server)** privacy tool to detect, pseudonymize, irreversibly redact, and rehydrate personally identifiable information (PII) in plain text, CSV, JSON, and logs before sharing them with third parties or pasting them into cloud AI tools.

Available through three local interfaces powered by the exact same Rust core engine:

- **CLI (`piiwash`):** fast native Rust binary for terminal workflows, stdin/stdout pipes, and CI/CD pipelines.
- **Web (`web/`):** installable offline **PWA** built with React + TypeScript running the Rust engine compiled to **WebAssembly** inside a dedicated **Web Worker**, with zero external servers, an auditable dual-cache Service Worker, and a strict Content Security Policy (CSP).
- **Browser Extension (`extension/`):** least-privilege **Manifest V3** popup for Chrome/Edge/Firefox (`"permissions": []`, zero host permissions) running the compiled WASM module locally.

---

## Example

**Input:**
```text
El cliente Juan Pérez tiene la cédula 1098765432
y su correo es juan.perez@example.com.
```

**Pseudonymized output (safe to share with an LLM):**
```text
El cliente [PERSONA_1] tiene la cédula [DOCUMENTO_1]
y su correo es [CORREO_1].
```

When you receive the LLM's response referencing those tokens (`[PERSONA_1]`, `[DOCUMENTO_1]`, `[CORREO_1]`), PIIWash restores the original values locally in a single pass using the session map (held in memory or loaded from an encrypted `.piiwash.enc` file).

---

## Key Features

- **Built-in detectors (linear-time Rust `regex` engine, immune to ReDoS):**
  - Email addresses (preserving `key=` prefixes in structured logs and query strings).
  - Phone numbers (international E.164 and formatted local numbers).
  - National identity documents (US SSN, Spanish DNI/NIE with modulo-23 checksum validation, Chilean RUT, Mexican CURP, and context-triggered IDs such as `cédula`, `CC`, `DNI`, `NIT`, `passport`).
  - Payment cards validated with the **Luhn checksum algorithm** and known IIN/BIN prefixes.
  - IPv4 and IPv6 addresses validated via `std::net` (filtering out software versions like `v1.2.3.4` and timestamps).
  - **Custom literal terms** (e.g., client names or project codenames) and **custom regular expressions**.
  - **Optional local neural NER (v1.1, Web App):** quantized ONNX Runtime Web (`onnxruntime-web/wasm`) running in a dedicated Web Worker to detect free-form **Person** (`[PERSONA_N]`), **Organization** (`[ORGANIZACION_N]`), and **Location** (`[UBICACION_N]`) entities offline without CDN or remote APIs.
- **Four structure-preserving formats:**
  - Plain text (preserving `\r\n`/`\n` line endings and multibyte Unicode/emojis).
  - CSV / TSV (preserving headers, rows, columns, quotes, and auto-detecting `,`, `;`, `\t`, or `|`).
  - JSON (preserving hierarchy, keys, and native `bool`/`number`/`null` types).
  - Mixed logs (`key=value` and JSONL/NDJSON with safe plain-text fallback on corrupted JSON lines).
- **Strict separation of privacy modes:**
  - **Reversible pseudonymization:** consistent, collision-free tokens with single-pass rehydration and explicit reporting of unknown or unused tokens.
  - **Irreversible redaction:** never generates or retains a session map; emits non-numbered category tags (`[CORREO]` / `[EMAIL]`) to prevent co-occurrence linkability, or uniform `[REDACTADO]` / `[REDACTED]` markers.
- **Bilingual Spanish / English (ES / EN) support:**
  - Live **ES / EN** language switcher in the Web App and Browser Extension (auto-detected from `navigator.language`, stored strictly in memory with zero `localStorage` writes) that synchronizes both interface copy and generated token prefixes (`[PERSONA_1]` / `[CORREO_1]` vs. `[PERSON_1]` / `[EMAIL_1]`).
  - CLI `--lang <es|en>` (alias `--token-locale`, default `es`) for matching token prefixes in terminal pipelines.
- **Team Rule Packs (`.piiwash-rules.json`):** versioned (`piiwash-rules-v1`), ReDoS-safe JSON rule presets validated in `piiwash-core` and shareable across CLI (`--rules-file`, `piiwash rules validate|export`), Web App, and Browser Extension.
- **Portable encrypted session maps (`.piiwash.enc`):** authenticated local encryption using **Argon2id + XChaCha20-Poly1305** with AAD header binding. Maps exported by the CLI can be decrypted in the Web App and vice versa.
- **Human-in-the-loop review before sharing:** interactive UTF-16 highlighting in the Web App (toggle false positives off before applying) and `piiwash inspect` in the CLI (auditing detections without printing raw PII).

---

## Requirements & Building from Source

### Prerequisites
- **Rust** (stable toolchain with `cargo` and `rustup`)
- **Node.js** 20+ and `npm` (for the web app)
- **WASM target & `wasm-pack`** (to compile the WebAssembly package):
  ```bash
  rustup target add wasm32-unknown-unknown
  cargo install wasm-pack --locked
  ```

### 1. Build the Native CLI
```bash
cargo build --release -p piiwash-cli
# Binary output: ./target/release/piiwash
```

### 2. Build WebAssembly and Run the Web App
```bash
# Compile piiwash-wasm -> web/src/wasm/pkg
npm --prefix web run build:wasm

# Install frontend dependencies
npm --prefix web install

# Start local development server
npm --prefix web run dev

# Or produce the static production bundle (with strict CSP in web/dist/)
npm --prefix web run build
npm --prefix web run preview

# Or build the unpacked Manifest V3 browser extension into extension/dist/
npm --prefix web run build:extension
```

### 3. Optional: Download a Local Quantized NER Model (v1.1)
PIIWash never downloads ML weights from remote hosts inside the browser (enforced by `connect-src 'self'`). To enable the optional local ONNX NER detector, either select a local `.onnx` + `vocab.txt` + `config.json` bundle from disk in the UI, or download a quantized multilingual Spanish/English model once into `web/public/models/ner/` with SHA-256 verification:

```bash
node scripts/fetch_ner_model.mjs
```

---

## CLI Quick Start

```bash
# 1. Inspect a file without modifying it or printing raw PII
piiwash inspect -i fixtures/sample.txt

# 2. Pseudonymize and export an encrypted session map (.piiwash.enc, 0600 permissions on Unix)
piiwash wash -i fixtures/sample.txt -o washed.txt --map-out session.piiwash.enc

# 3. Rehydrate an LLM reply using the encrypted session map
piiwash rehydrate -i llm_reply.txt --map session.piiwash.enc -o restored.txt

# 4. Mask custom literal terms over stdin/stdout
echo "El cliente Juan Pérez tiene la cédula 1098765432 y su correo es juan@example.com." \
  | piiwash wash --quiet --term "Juan Pérez"

# 5. Irreversible redaction on a CSV (no session map generated)
piiwash wash -i fixtures/sample.csv -o washed.csv --irreversible

# 6. Generate English token prefixes ([PERSON_1], [EMAIL_1], [DOCUMENT_1], [REDACTED])
echo "Customer Jane Doe (jane.doe@example.com)" \
  | piiwash wash --quiet --lang en --term "Jane Doe"
```

See the complete command reference, flags, and exit codes in [docs/cli.md](docs/cli.md).

---

## Testing & Cross-Engine Parity (CLI ↔ WASM)

All tests use **100% synthetic data** exclusively ([fixtures/README.md](fixtures/README.md)).

```bash
# Formatting, strict Clippy lints, and full Rust workspace tests (unit, CLI integration, security, multi-MB perf)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Byte-for-byte CLI <-> WASM parity and bidirectional .piiwash.enc encryption interoperability
cargo build -p piiwash-cli
npm --prefix web run build:wasm
node scripts/verify_cli_wasm_parity.mjs

# Frontend lint, typecheck, unit/security tests, and static production build
npm --prefix web run lint
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
```

---

## Security, Privacy & Known Limitations

PIIWash is built around verifiable local-first privacy guarantees:

- Zero backend servers and zero outbound network requests during processing.
- `#![forbid(unsafe_code)]` in `piiwash-core` and `piiwash-cli`, memory zeroization via `zeroize`, and sanitized error/debug outputs that never print raw PII.
- Production web bundle protected by a strict CSP (`connect-src 'self'`, `object-src 'none'`, `script-src 'self' 'wasm-unsafe-eval'`) with zero writes to `localStorage`, `sessionStorage`, `IndexedDB`, or cookies.

**Important limitations (manual review is mandatory):**
- Automated pattern-based detection **cannot guarantee complete anonymization**. Free-form person names without an explicit rule, unstructured postal addresses, or contextual **quasi-identifiers** require human review or custom literal rules (`--term` / quick-add term in the Web UI).
- In reversible mode, pseudonymized outputs remain personal data under regulations such as GDPR while the `.piiwash.enc` mapping file exists.

Read the complete threat model, cryptographic specification, and memory hygiene boundaries in [docs/security.md](docs/security.md).

---

## Repository Layout

```text
PIIWash/
├── crates/
│   ├── piiwash-core/   # Pure Rust core: detectors, formats, session map, rehydration, AEAD crypto
│   ├── piiwash-cli/    # Native CLI binary (clap + rpassword) and integration tests
│   └── piiwash-wasm/   # wasm-bindgen adapter + incremental UTF-8/UTF-16 offset mapper
├── web/                # React + TypeScript + Vite + Tailwind PWA + WASM Web Worker
├── extension/          # Manifest V3 browser extension manifest & unpacked dist/ output
├── fixtures/           # 100% synthetic test fixtures (RFC 2606 / RFC 5737 / RFC 3849) & sample rule packs
├── scripts/            # Automated CLI <-> WASM parity, crypto interop, and NER model fetch scripts
├── docs/               # architecture.md, cli.md, security.md, rules.md, extension.md
└── .github/workflows/  # Automated CI and GitHub Releases workflows
```

---

## Documentation

- [Technical Architecture & Design Decisions (ADRs)](docs/architecture.md)
- [CLI Command Reference](docs/cli.md)
- [Team Rule Packs (`.piiwash-rules.json`)](docs/rules.md)
- [Browser Extension (Manifest V3)](docs/extension.md)
- [Security Model, Cryptography & Limitations](docs/security.md)

---

## Roadmap

- **v1.1 (Implemented) — Optional Local NER via ONNX Runtime Web:** dedicated Web Worker with cased WordPiece tokenizer, sliding windows (>512 tokens), BIO decoder, local `/ort/` WASM runtime (zero CDN), and `analyze_with_external` fusion into `piiwash-core`.
- **v1.2 (Implemented) — Installable Offline PWA:** Web App Manifest + PNG/SVG icons, zero-dependency auditable dual-cache Service Worker (`piiwash-app-<hash>` for core shell + WASM; `piiwash-models-v1` on-demand for optional `/ort/*` & `/models/*` with one-click cache clear), offline status indicator, and `manifest-src 'self'` CSP hardening.
- **v1.3 (Implemented) — Bilingual ES/EN, Team Rule Packs & MV3 Browser Extension:** ES/EN UI and token prefixes (`--lang es|en`), validated `.piiwash-rules.json` Team Rule Packs interoperable across CLI/Web/Extension, and least-privilege Manifest V3 browser extension (`permissions: []`, zero host permissions).

---

## License

Licensed under the **MIT License**. See [LICENSE](LICENSE).
