# Arquitectura de PIIWash

Este documento describe la arquitectura interna de PIIWash, las fronteras entre módulos y las decisiones técnicas (ADRs) que permiten ejecutar exactamente el mismo motor de privacidad en una CLI nativa y en el navegador vía WebAssembly.

---

## 1. Visión general del Cargo Workspace

```text
                       ┌──────────────────────────────────────────┐
                       │          piiwash-core (Rust)             │
                       │    100% puro, #![forbid(unsafe_code)]    │
                       │       sin red ni sistema de archivos     │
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
                 │  • permisos 0600      │   │   • Utf16Mapper (O(n))   │
                 └───────────────────────┘   └────────────┬─────────────┘
                                                          │
                                                          ▼
                                             ┌──────────────────────────┐
                                             │   web/ (React + TS)      │
                                             │   • Web Worker dedicado  │
                                             │   • RPC tipado           │
                                             │   • Revisión UTF-16 UI   │
                                             │   • CSP estricta (build) │
                                             └──────────────────────────┘
```

---

## 2. Flujo de procesamiento en dos pasos (`analyze` → revisión → `apply`)

Para cumplir el requisito de seguridad de **revisión humana antes de compartir**, el motor separa la detección de la transformación:

1. **Análisis (`Engine::analyze` / `analyze_with_external`):**
   - Ejecuta los detectores habilitados según `DetectorConfig` (todos implementan el trait `Detector: Send + Sync`).
   - Cada `Detection` almacena **únicamente** un `Span { start, end }` (bytes UTF-8), `EntityType`, `Confidence` y `detector_id`, sin copiar la PII original.
   - `resolve_overlaps` elimina solapamientos de forma determinista (`EntityType::priority` → `Confidence` → mayor longitud → menor `start` → `detector_id`) usando un índice `BTreeMap<usize, usize>` en tiempo `O(k log k)`.
2. **Revisión y aplicación (`apply_detections` / `Engine::process_format`):**
   - El usuario puede desmarcar falsos positivos o añadir términos exactos (`CustomRule::Literal`).
   - `collect_reserved_tokens` escanea el documento completo una sola vez (`O(N)`) para detectar cadenas literales con forma `[PREFIJO_N]` y garantizar asignación libre de colisiones en `O(1)` por entidad.
   - En modo reversible, un único `SessionMap` se comparte entre todas las celdas de un CSV, campos de un JSON o líneas de un log para mantener tokens consistentes.
   - En modo irreversible, `SessionMap` nunca se crea (`session: None`).
3. **Rehidratación (`rehydrate`):**
   - Ejecuta una **única pasada secuencial** de izquierda a derecha buscando `[PREFIJO_N]`, evitando sustituciones recursivas/encadenadas y reportando `unknown_tokens` y `unused_session_tokens`.

---

## 3. Decisiones arquitectónicas clave (ADRs)

### ADR-01: Crate `regex` de Rust frente a motores con *backtracking*
- **Decisión:** Usar el crate `regex` de Rust compilado una sola vez mediante `OnceLock`.
- **Motivo:** Garantiza tiempo lineal `O(n)` basado en autómatas finitos (inmune a ataques ReDoS incluso en reglas personalizadas con límite de memoria `1 MiB`).

### ADR-02: `SessionMap` residente en memoria lineal de WebAssembly
- **Decisión:** En `piiwash-wasm`, `PiiWashSession` mantiene el `Option<SessionMap>` dentro de la memoria WASM del Web Worker y solo devuelve al hilo de UI el texto tokenizado, estadísticas, detecciones por offset o el sobre cifrado `.piiwash.enc`.
- **Motivo:** Reduce copias de secretos en el heap de JavaScript y garantiza que `clear_session()` invoque `Drop` + `zeroize` directamente en Rust.

### ADR-03: Conversión incremental UTF-8 ↔ UTF-16 en la frontera WASM
- **Decisión:** `crates/piiwash-wasm/src/utf16.rs` convierte los offsets de bytes UTF-8 de Rust a unidades de código UTF-16 de JavaScript en una sola pasada `O(n)`.
- **Motivo:** Caracteres acentuados en español (`á`, `é`, `ñ`) y emojis de 4 bytes (`🌳`, `🔒`) tienen distinta longitud en UTF-8 y UTF-16; exponer `start_utf16`/`end_utf16` permite resaltar exactamente cada entidad en React sin desplazamientos.

### ADR-04: Cifrado autenticado Argon2id + XChaCha20-Poly1305 con AAD
- **Decisión:** Utilizar crates puros RustCrypto (`argon2`, `chacha20poly1305`, `getrandom` con feature `js`) con formato JSON versionado `piiwash-session-v1`.
- **Motivo:** Compila sin código C tanto a nativo como a `wasm32-unknown-unknown`, proporciona nonces de 192 bits resistentes a colisión aleatoria y garantiza interoperabilidad bidireccional exacta entre CLI y Web.

### ADR-05: Preparación modular para NER local (ONNX Runtime Web — v1.1)
- **Decisión:** Exponer `Analyzer::analyze_with_external(&self, text, external: Vec<Detection>)` en `piiwash-core` y ejecutar el motor web en Web Workers.
- **Motivo:** Un futuro Web Worker con `onnxruntime-web` y un modelo NER cuantizado solo tendrá que producir `Detection` con `EntityType::Person` / `Custom("ORG")` y pasarlos a `analyze_with_external`, heredando automáticamente la validación UTF-8, resolución de solapamientos, consistencia de tokens, formatos, rehidratación y cifrado sin modificar el núcleo.
