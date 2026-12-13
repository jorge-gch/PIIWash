# Browser Extension (Manifest V3 — Chrome / Edge / Firefox)

The PIIWash browser extension runs the exact same Rust engine compiled to WebAssembly (`piiwash-wasm`) directly inside a compact popup so you can pseudonymize, irreversibly redact, or rehydrate snippets right before pasting into cloud AI tools.

---

## Least-Privilege Security Model

Unlike extensions that inject content scripts into every website you visit, PIIWash follows strict least-privilege isolation:

- **Zero host permissions:** No `<all_urls>`, no `activeTab`, no `tabs`, and no `content_scripts`. The extension cannot read or scrape any web page DOM.
- **Zero browser permissions (`"permissions": []`):** No `storage`, no `webRequest`, no `scripting`, and no background telemetry.
- **Strict MV3 Content Security Policy (`extension_pages`):**
  ```text
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
  ```
- **In-memory session only:** Reversible mappings live exclusively inside WASM linear memory while the popup is open (never persisted to `chrome.storage`, `localStorage`, or `IndexedDB`).
- **Encrypted session portability:** Because closing an MV3 popup clears its RAM, export an encrypted `.piiwash.enc` file (Argon2id + XChaCha20-Poly1305) directly from the popup whenever you need to rehydrate a reply later — interoperable with both the CLI and the full Web App.

---

## Installing from GitHub Releases

Pre-built extension archives are published alongside each tagged release:

1. Download `piiwash-extension-<tag>.zip` and `piiwash-extension-<tag>.zip.sha256`.
2. Verify integrity:
   ```bash
   sha256sum -c piiwash-extension-<tag>.zip.sha256
   ```
3. Extract into a local folder (`unzip piiwash-extension-<tag>.zip -d piiwash-extension/`) and follow the instructions under [Loading Unpacked Locally](#loading-unpacked-locally).

---

## Building from Source

```bash
# 1. Compile piiwash-wasm (if not already built)
npm --prefix web run build:wasm

# 2. Build the unpacked MV3 extension bundle into extension/dist/
npm --prefix web run build:extension
```

The generated `extension/dist/` folder (~1.5 MB uncompressed) contains:
- `manifest.json` (MV3 for Chromium + Gecko metadata for Firefox 109+)
- `popup.html`
- `icons/icon-192.png`, `icons/icon-512.png`
- `assets/piiwash_wasm_bg-*.wasm`, `assets/popup-*.js`, `assets/popup-*.css`

---

## Loading Unpacked Locally

### Chrome / Edge / Brave (Chromium)
1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extension/dist/`.

### Firefox (109+)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and select `extension/dist/manifest.json`.

---

## Features in the Popup

- **Bilingual ES / EN switcher** synchronized with generated token prefixes (`[CORREO_1]` vs. `[EMAIL_1]`).
- **Reversible pseudonymization** and **irreversible redaction** modes.
- **Quick custom literal terms** (e.g., client names) and **Team Rule Pack import (`.piiwash-rules.json`)**.
- **One-click copy** of protected or rehydrated text.
- **Encrypted `.piiwash.enc` export & import** compatible with `piiwash-cli` and the PIIWash Web App.
