# PIIWash — Seguridad, Privacidad y Limitaciones

Este documento detalla el modelo de amenazas, las garantías técnicas verificables, el diseño criptográfico y las **limitaciones honestas** de PIIWash.

---

## 1. Principios de privacidad (Zero-Server)

1. **Procesamiento 100% local:** Tanto la CLI nativa (`piiwash`) como la aplicación web (`web/` ejecutando `piiwash-wasm` dentro de un Web Worker) ejecutan toda la detección, transformación, rehidratación y cifrado en el equipo del usuario.
2. **Sin transmisión de datos ni APIs externas:** No existe backend, telemetría, analítica, fuentes externas ni llamadas de red durante el procesamiento.
3. **Almacenamiento efímero por defecto:**
   - En la aplicación web, el mapa reversible (`SessionMap`) reside exclusivamente en la **memoria lineal de WebAssembly** dentro del Web Worker. Nunca se escribe en `localStorage`, `sessionStorage`, `IndexedDB` ni `document.cookie`.
   - En la CLI, el mapa solo se persiste si el usuario pasa explícitamente `--map-out <archivo>` y siempre **cifrado** con permisos `0600` (solo lectura/escritura para el propietario en Unix).

---

## 2. Seudonimización vs. Anonimización (diferencia legal y técnica)

| Modo en PIIWash | Qué hace | ¿Genera mapa? | Consideración legal y técnica |
|---|---|---|---|
| **Seudonimización reversible** | Reemplaza cada valor por un token consistente (`[CORREO_1]`, `[DOCUMENTO_1]`). | Sí (`SessionMap` en memoria o `.piiwash.enc` cifrado). | Bajo RGPD/GDPR (Art. 4.5), los datos seudonimizados **siguen siendo datos personales** mientras exista el mapa que permite reidentificarlos. Protege el archivo `.piiwash.enc` como un secreto. |
| **Redacción irreversible** | Reemplaza por etiquetas sin numeración (`[CORREO]`) o `[REDACTADO]`. | **No** (`session: None`). | Imposible rehidratar desde PIIWash y elimina correlación entre repeticiones (*linkability*). Sin embargo, un texto aún puede contener **cuasi-identificadores** (cargo + fecha + ciudad + evento) que permitan reidentificación indirecta. |

---

## 3. Especificación criptográfica de mapas persistidos (`.piiwash.enc`)

Los mapas exportados desde la CLI o desde la Web App son totalmente interoperables y utilizan el formato versionado `piiwash-session-v1`:

- **Derivación de clave (KDF):** `Argon2id` (versión `0x13`), parámetros interactivos alineados con OWASP (`m_cost = 64 MiB`, `t_cost = 3`, `p_cost = 1`) con *salt* aleatorio de 128 bits por exportación (`getrandom` / Web Crypto `crypto.getRandomValues`).
- **Cifrado autenticado (AEAD):** `XChaCha20-Poly1305` con clave de 256 bits y *nonce* aleatorio de 192 bits por exportación.
- **Autenticación de cabeceras (AAD):** La versión de formato, algoritmos, parámetros `m_cost`/`t_cost`/`p_cost` y *salt* se autentican como *Associated Authenticated Data*. Modificar un solo bit en la cabecera o en el texto cifrado hace fallar el descifrado con error sanitizado (`DecryptionFailed`).
- **Protección contra DoS en descifrado:** Antes de derivar la clave, se valida que los parámetros KDF declarados estén dentro de límites seguros (`1 MiB..=256 MiB`, `t=1..=10`, `p=1..=8`).
- **Entrada segura de contraseñas en CLI:** Nunca existe un flag `--password` en argumentos de línea de comandos (evitando exposición en `ps` o historial del shell). Se lee sin eco desde TTY (`rpassword`), o desde `--passphrase-file` / `PIIWASH_PASSPHRASE` para automatización.

---

## 4. Higiene de memoria y sus límites reales

- **Rust nativo (`piiwash-core` / `piiwash-cli`):**
  - `#![forbid(unsafe_code)]` activo en ambos crates.
  - `SessionMap` sobrescribe en memoria todos sus strings originales con `zeroize` al liberarse (`Drop`).
  - Claves derivadas (`Zeroizing<[u8; 32]>`), contraseñas CLI (`Zeroizing<String>`) y buffers JSON en claro durante cifrado/descifrado (`Zeroizing<Vec<u8>>`) se limpian automáticamente al salir de ámbito.
- **Límites honestos en el navegador (JavaScript / WebAssembly):**
  - Aunque `SessionMap` vive dentro de la memoria lineal de WASM y se limpia con `zeroize` al pulsar **Limpiar sesión**, el texto que el usuario escribe en `<textarea>` o que se muestra en el DOM existe como `string` inmutable gestionado por el recolector de basura (GC) del navegador, que no ofrece borrado determinista byte a byte.
  - Recomendación: cierra la pestaña tras terminar sesiones altamente confidenciales y evita usar PIIWash en navegadores con extensiones no confiables que puedan leer el DOM o el portapapeles.

---

## 5. Endurecimiento web (CSP y ejecución offline)

El build de producción (`web/dist/index.html`) inyecta automáticamente la siguiente Content Security Policy:

```text
default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'
```

- Bloquea conexiones salientes (`connect-src 'self'`), scripts remotos, fuentes externas, `eval()` de JavaScript y estilos en línea (`'unsafe-inline'`).
- Al desplegar `web/dist/` en un servidor estático propio (Nginx, Caddy, Cloudflare Pages, GitHub Pages), se recomienda añadir además las cabeceras HTTP:
  - `Frame-Ancestors` en CSP HTTP (`frame-ancestors 'none'`) o `X-Frame-Options: DENY` (anti-clickjacking).
  - `X-Content-Type-Options: nosniff`.
  - `Referrer-Policy: no-referrer`.

---

## 6. Ausencia de fugas en errores, logs y diagnóstico

- `PiiWashError`, `Detection`, `CustomRule`, `SessionMap`, `AnonymizeOutput`, `FormatOutput` y `RehydrateReport` redactan o excluyen la PII original en sus implementaciones de `Display` y `Debug`.
- Los errores de CSV/JSON malformados informan únicamente número de línea/columna y motivo estático, nunca el fragmento de texto fallido.
- `piiwash inspect` nunca imprime valores originales en claro.

---

## 7. Limitaciones conocidas de los detectores (revisión humana obligatoria)

PIIWash **no garantiza anonimización completa automática**:

- **Falsos negativos posibles:**
  - Nombres propios, apellidos, nombres de empresas o direcciones postales en texto libre no se detectan automáticamente mediante expresiones regulares; usa **Términos exactos** (`--term` en CLI o el campo rápido en la Web) para protegerlos (un módulo NER local opcional con ONNX Runtime Web está planificado en la hoja de ruta v1.1).
  - Documentos numéricos sin palabra clave de contexto (`cédula`, `CC`, `DNI`, `NIT`, etc.) ni formato estructurado no se marcan por defecto para evitar inundar el texto de falsos positivos.
  - Teléfonos sin código de país ni separadores (`3001234567` suelto) pueden no detectarse.
- **Falsos positivos posibles:**
  - Números de referencia internos con formato parecido a teléfonos locales o documentos precedidos por `doc`/`id`.
  - Usa siempre la **revisión interactiva** en la web o `piiwash inspect` en la CLI antes de compartir el contenido con servicios externos.

---

## 8. Modelo de amenazas

- **Dentro del alcance:** Filtración de PII al pegar documentos/logs/CSVs en LLMs en la nube; exfiltración por dependencias de red en la app web; ataques ReDoS por textos maliciosos (mitigado por el motor de autómatas finitos de Rust `regex`); acceso sin autorización a archivos `.piiwash.enc` en reposo o manipulación de sus cabeceras/cifrado; sustituciones corruptas por colisión de tokens o rehidratación recursiva.
- **Fuera del alcance:** Un equipo local ya comprometido por malware/keyloggers, extensiones maliciosas del navegador con acceso al DOM/portapapeles, o contraseñas triviales elegidas por el usuario para cifrar `.piiwash.enc`.
