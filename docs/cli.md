# Referencia de la CLI (`piiwash`)

La CLI nativa de PIIWash ejecuta todo el procesamiento localmente en tu máquina y soporta tanto archivos como flujos `stdin`/`stdout`.

---

## Subcomandos

| Subcomando | Alias | Propósito |
|---|---|---|
| `piiwash wash` | `anonymize` | Seudonimiza (reversible) o redacta (irreversible) texto, CSV, JSON o logs. |
| `piiwash rehydrate` | — | Restaura valores originales usando un mapa cifrado `.piiwash.enc`. |
| `piiwash inspect` | — | Audita detecciones sin modificar el archivo ni imprimir PII en claro. |

Opción global: `-q` / `--quiet` suprime los resúmenes informativos en `stderr` (los errores críticos siguen reportándose).

---

## 1. `piiwash wash` (alias `anonymize`)

### Opciones principales
- `-i, --input <FILE>`: archivo de entrada (si se omite, lee de `stdin`).
- `-o, --output <FILE>`: archivo de salida (si se omite, escribe a `stdout`).
- `-f, --format <auto|plain|csv|json|log>`: formato del documento (`auto` infiere desde la extensión `.csv`/`.tsv`, `.json`, `.log`/`.jsonl`/`.ndjson`; en `stdin` usa `plain`).
- `--csv-delimiter <CHAR>`: delimitador ASCII explícito (por defecto se autodetecta entre `,`, `;`, `\t`, `|`).
- `--csv-no-headers`: trata la primera fila del CSV como datos en lugar de encabezado.
- `--json-compact`: emite JSON compacto en una sola línea.
- `--irreversible`: ejecuta redacción irreversible sin mapa (incompatible con `--map-out`).
- `--style <category|redacted>`: estilo en modo irreversible (`[CORREO]` por defecto o `[REDACTADO]`).
- `-m, --map-out <FILE>`: guarda el mapa reversible cifrado con Argon2id + XChaCha20-Poly1305 (permisos `0600` en Unix).
- `--passphrase-file <FILE>`: lee la contraseña desde un archivo local para scripts/automatización.
- `--disable <LISTA>`: desactiva detectores integrados separados por coma (`email`, `phone`, `document-id`, `credit-card`, `ip-address`).
- `--term <TEXT>` *(repetible)*: término literal exacto a proteger como `[PERSONA_N]`.
- `--regex <LABEL=PATTERN>` *(repetible)*: regla personalizada con expresión regular lineal.

### Ejemplos
```bash
# Seudonimizar un archivo de texto y guardar mapa cifrado (pedirá contraseña sin eco)
piiwash wash -i reporte.txt -o reporte_limpio.txt --map-out sesion.piiwash.enc

# Procesar CSV delimitado por punto y coma
piiwash wash -i clientes.csv -o clientes_limpio.csv --csv-delimiter ';' --map-out clientes.piiwash.enc

# Procesar JSON compacto con regla personalizada para tickets internos
piiwash wash -i evento.json --json-compact --regex TICKET='CASE-\d{6}' -o evento_limpio.json

# Procesar logs desactivando el detector de teléfonos
piiwash wash -i app.log --disable phone --irreversible -o app_redactado.log
```

---

## 2. `piiwash rehydrate`

Restaura tokens (`[PERSONA_1]`, `[CORREO_1]`, etc.) en una sola pasada e informa por `stderr` si detecta tokens desconocidos o tokens de la sesión ausentes en la respuesta.

### Opciones
- `-i, --input <FILE>`: texto tokenizado o respuesta del LLM (`stdin` si se omite).
- `-o, --output <FILE>`: salida restaurada (`stdout` si se omite).
- `-m, --map <FILE>` *(obligatorio)*: archivo `.piiwash.enc` generado por la CLI o exportado desde la Web App.
- `--passphrase-file <FILE>`: contraseña para automatización.

### Ejemplo
```bash
piiwash rehydrate -i respuesta_ia.txt --map sesion.piiwash.enc -o respuesta_final.txt
```

---

## 3. `piiwash inspect`

Analiza un archivo o flujo sin modificarlo y **sin imprimir nunca los valores originales en claro** (útil para auditoría previa y pipelines de CI/CD).

### Opciones
- `-i, --input <FILE>`: archivo a inspeccionar (`stdin` si se omite).
- `--json`: salida estructurada en JSON (conteos, spans UTF-8, confianza y detector).
- `--fail-on-pii`: termina con código de salida **`2`** si encuentra uno o más patrones de PII.
- Soporta `--disable`, `--term` y `--regex`.

### Ejemplo en CI / pre-commit
```bash
# Falla el paso de CI si el archivo contiene patrones de PII detectables
piiwash inspect -i fixtures/sample.log --json --fail-on-pii
```

---

## Gestión segura de contraseñas

Por diseño, `piiwash` **no acepta** una bandera `--password <VALOR>` en línea de comandos (evitando exposición en `~/.bash_history` o `ps aux`). El orden de resolución de contraseñas es:

1. `--passphrase-file <archivo>`
2. Variable de entorno `PIIWASH_PASSPHRASE`
3. Solicitud interactiva sin eco desde la terminal (`rpassword`, con confirmación al crear un mapa nuevo)

---

## Códigos de salida

- `0`: operación completada correctamente (o sin PII detectada en `inspect --fail-on-pii`).
- `1`: error de argumentos, I/O, formato malformado o fallo de descifrado.
- `2`: `piiwash inspect --fail-on-pii` detectó uno o más posibles elementos de PII.
