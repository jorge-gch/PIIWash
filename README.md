# PIIWash

Herramienta **100% local (*zero-server*)** para detectar, seudonimizar, redactar de forma irreversible y rehidratar información personal identificable (PII) en textos, archivos CSV, JSON y logs antes de compartirlos con terceros o con herramientas de inteligencia artificial en la nube.

Disponible en dos interfaces que comparten exactamente el mismo motor escrito en Rust:

- **CLI (`piiwash`):** binario nativo en Rust rápido, apto para terminal, *pipes* y CI/CD.
- **Web (`web/`):** aplicación estática en React + TypeScript que ejecuta el motor compilado a **WebAssembly** dentro de un **Web Worker**, sin servidores externos y con Content Security Policy (CSP) estricta.

---

## Ejemplo de uso

**Entrada:**
```text
El cliente Juan Pérez tiene la cédula 1098765432
y su correo es juan.perez@example.com.
```

**Salida seudonimizada (lista para compartir con un LLM):**
```text
El cliente [PERSONA_1] tiene la cédula [DOCUMENTO_1]
y su correo es [CORREO_1].
```

Cuando recibes la respuesta del LLM utilizando los tokens (`[PERSONA_1]`, `[DOCUMENTO_1]`, `[CORREO_1]`), PIIWash restaura los valores originales localmente en una sola pasada usando el mapa de sesión (en memoria o cargado desde un archivo cifrado `.piiwash.enc`).

---

## Características principales

- **Detectores integrados (motor lineal Rust, inmune a ReDoS):**
  - Correos electrónicos (sin tragarse prefijos `clave=` en logs).
  - Teléfonos internacionales (E.164) y locales formateados.
  - Documentos de identidad (SSN, DNI/NIE español con validación módulo 23, RUT, CURP y detección por contexto como `cédula`, `CC`, `DNI`, `NIT`, `pasaporte`).
  - Tarjetas bancarias validadas con el **algoritmo de Luhn** y prefijos IIN/BIN.
  - Direcciones IPv4 e IPv6 validadas con `std::net` (filtrando versiones `v1.2.3.4` y timestamps).
  - **Términos literales exactos** (p. ej. nombres de clientes o proyectos) y **expresiones regulares personalizadas**.
- **Cuatro formatos con preservación estructural:**
  - Texto plano (preservando `\r\n`/`\n` y Unicode/emojis).
  - CSV / TSV (preservando encabezados, columnas, comillas y autodetectando `,`, `;`, `\t` o `|`).
  - JSON (preservando jerarquía, claves y tipos nativos `bool`/`number`/`null`).
  - Logs mixtos (líneas `clave=valor` y JSONL/NDJSON con recuperación segura ante líneas corruptas).
- **Separación estricta entre modos:**
  - **Seudonimización reversible:** tokens consistentes sin colisiones y rehidratación en una sola pasada con reporte de tokens desconocidos o no usados.
  - **Redacción irreversible:** sin mapa de sesión (`[CORREO]` sin numeración para evitar correlación, o `[REDACTADO]`).
- **Mapas cifrados interoperables (`.piiwash.enc`):** cifrado local autenticado con **Argon2id + XChaCha20-Poly1305** (AAD protegiendo cabeceras). Un mapa exportado por la CLI se puede descifrar en la Web App y viceversa.
- **Revisión humana antes de compartir:** vista interactiva con resaltado exacto UTF-16 en la Web (para descartar falsos positivos antes de aplicar) y subcomando `piiwash inspect` en la CLI (sin imprimir PII en claro).

---

## Requisitos e instalación desde código fuente

### Prerrequisitos
- **Rust** (toolchain estable con `cargo` y `rustup`)
- **Node.js** 20+ y `npm` (solo para la aplicación web)
- **Target WASM y `wasm-pack`** (solo para compilar el paquete WebAssembly):
  ```bash
  rustup target add wasm32-unknown-unknown
  cargo install wasm-pack --locked
  ```

### 1. Compilar e instalar la CLI
```bash
cargo build --release -p piiwash-cli
# Binario generado en: ./target/release/piiwash
```

### 2. Compilar el motor WebAssembly y ejecutar la Web App
```bash
# Compilar piiwash-wasm -> web/src/wasm/pkg
npm --prefix web run build:wasm

# Instalar dependencias web
npm --prefix web install

# Ejecutar en desarrollo local
npm --prefix web run dev

# O generar el build estático de producción (con CSP estricta en web/dist/)
npm --prefix web run build
npm --prefix web run preview
```

---

## Guía rápida de CLI

```bash
# 1. Auditar un archivo sin modificarlo ni imprimir PII en claro
piiwash inspect -i fixtures/sample.txt

# 2. Seudonimizar y guardar un mapa cifrado (.piiwash.enc, permisos 0600 en Unix)
piiwash wash -i fixtures/sample.txt -o limpio.txt --map-out sesion.piiwash.enc

# 3. Rehidratar la respuesta del LLM usando el mapa cifrado
piiwash rehydrate -i respuesta_llm.txt --map sesion.piiwash.enc -o respuesta_final.txt

# 4. Usar términos exactos por stdin/stdout
echo "El cliente Juan Pérez tiene la cédula 1098765432 y su correo es juan@example.com." \
  | piiwash wash --quiet --term "Juan Pérez"

# 5. Redacción irreversible sobre un CSV (sin generar mapa)
piiwash wash -i fixtures/sample.csv -o limpio.csv --irreversible
```

Consulta la referencia completa de comandos, banderas y códigos de salida en [docs/cli.md](docs/cli.md).

---

## Pruebas y verificación de paridad CLI ↔ WASM

Todas las pruebas utilizan exclusivamente **datos 100% sintéticos** ([fixtures/README.md](fixtures/README.md)).

```bash
# Formato, análisis estático estricto y pruebas completas de Rust (unitarias, integración, seguridad y multi-MB)
cargo fmt --all -- --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace

# Verificación de paridad byte a byte CLI <-> WASM e interoperabilidad bidireccional .piiwash.enc
cargo build -p piiwash-cli
npm --prefix web run build:wasm
node scripts/verify_cli_wasm_parity.mjs

# Pruebas, lint, verificación de tipos y build estático de la Web App
npm --prefix web run lint
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
```

---

## Seguridad, privacidad y limitaciones conocidas

PIIWash está diseñado bajo principios estrictos de privacidad local:

- Cero servidores y cero peticiones de red durante el procesamiento.
- `#![forbid(unsafe_code)]` en `piiwash-core` y `piiwash-cli`, borrado en memoria con `zeroize` y errores/logs sanitizados sin PII.
- Build web con CSP estricta (`connect-src 'self'`, `object-src 'none'`, `script-src 'self' 'wasm-unsafe-eval'`) y cero uso de `localStorage`/`sessionStorage`/`IndexedDB`/cookies.

**Limitaciones importantes (revisión humana obligatoria):**
- La detección automática por expresiones regulares y validadores **no garantiza anonimización completa**. Los nombres propios sin regla explícita, direcciones postales libres o **cuasi-identificadores contextuales** pueden requerir revisión manual o la adición de términos personalizados (`--term` / campo rápido en la Web).
- En modo reversible, los datos seudonimizados siguen siendo datos personales mientras exista el mapa `.piiwash.enc`.

Lee el modelo de amenazas completo y la especificación criptográfica en [docs/security.md](docs/security.md).

---

## Estructura del repositorio

```text
PIIWash/
├── crates/
│   ├── piiwash-core/   # Motor puro Rust: detectores, formatos, sesión, rehidratación y cifrado
│   ├── piiwash-cli/    # Binario CLI (clap + rpassword) y pruebas de integración
│   └── piiwash-wasm/   # Adaptador wasm-bindgen + mapeo UTF-8/UTF-16
├── web/                # SPA React + TypeScript + Vite + Tailwind + Web Worker WASM
├── fixtures/           # Datos 100% sintéticos (RFC 2606 / RFC 5737 / RFC 3849)
├── scripts/            # Verificación automatizada de paridad CLI <-> WASM
├── docs/               # architecture.md, cli.md, security.md
└── .github/workflows/  # CI y GitHub Releases
```

---

## Documentación adicional

- [Arquitectura técnica y decisiones de diseño (ADRs)](docs/architecture.md)
- [Referencia completa de la CLI](docs/cli.md)
- [Modelo de seguridad, criptografía y limitaciones](docs/security.md)

---

## Hoja de ruta (Post-MVP)

- **v1.1 — NER local opcional con ONNX Runtime Web:** segundo Web Worker para ejecutar un modelo NER multilingüe cuantizado (INT8) y detectar nombres de personas/organizaciones en texto libre sin servidor, conectado al punto de extensión `Analyzer::analyze_with_external` ya disponible en `piiwash-core`.
- **v1.2 — Modo PWA offline instalable:** Service Worker para caché local de la aplicación estática y del modelo NER opcional.
- **v1.3 — Extensión de navegador y nuevos formatos:** soporte para interceptar prompts en el portapapeles y exportación de reglas personalizadas compartibles por equipo (JSON/TOML).

---

## Licencia

Distribuido bajo licencia **MIT**. Consulta [LICENSE](LICENSE).
