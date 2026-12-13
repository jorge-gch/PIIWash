# CLI Reference (`piiwash`)

The native `piiwash` binary performs all PII detection, transformation, rehydration, and encryption locally, supporting both file I/O and `stdin`/`stdout` pipelines.

---

## Subcommands

| Subcommand | Alias | Purpose |
|---|---|---|
| `piiwash wash` | `anonymize` | Pseudonymize (reversible) or redact (irreversible) plain text, CSV, JSON, or logs. |
| `piiwash rehydrate` | — | Restore original values using an encrypted `.piiwash.enc` session map. |
| `piiwash inspect` | — | Audit detections without modifying input or printing raw PII values. |

Global flag: `-q` / `--quiet` suppresses non-essential diagnostic summaries on `stderr` (errors are always printed).

---

## 1. `piiwash wash` (alias `anonymize`)

### Options
- `-i, --input <FILE>`: input file path (reads from `stdin` if omitted).
- `-o, --output <FILE>`: output file path (writes to `stdout` if omitted).
- `-f, --format <auto|plain|csv|json|log>`: document format (`auto` infers from file extension `.csv`/`.tsv`, `.json`, `.log`/`.jsonl`/`.ndjson`; defaults to `plain` on `stdin`).
- `--csv-delimiter <CHAR>`: explicit single-byte ASCII CSV delimiter (auto-detected among `,`, `;`, `\t`, `|` if omitted).
- `--csv-no-headers`: treat the first CSV row as data rather than a header row.
- `--json-compact`: emit compact single-line JSON instead of pretty-printed JSON.
- `--irreversible`: perform irreversible redaction without creating any session map (mutually exclusive with `--map-out`).
- `--style <category|redacted>`: placeholder style in irreversible mode (`category` emits `[CORREO]` / `[EMAIL]` without numbering; `redacted` emits `[REDACTADO]` / `[REDACTED]`).
- `--lang <es|en>` *(alias `--token-locale`, default `es`)*: language for generated token prefixes (`[PERSONA_1]`, `[CORREO_1]`, `[DOCUMENTO_1]`, `[REDACTADO]` vs. `[PERSON_1]`, `[EMAIL_1]`, `[DOCUMENT_1]`, `[REDACTED]`).
- `-m, --map-out <FILE>`: encrypt and write the reversible session map to `.piiwash.enc` (owner-only `0600` permissions on Unix).
- `--passphrase-file <FILE>`: read passphrase from a local file for non-interactive scripts/automation.
- `--disable <LIST>`: disable built-in detectors (comma-separated or repeated: `email`, `phone`, `document-id`, `credit-card`, `ip-address`).
- `--term <TEXT>` *(repeatable)*: exact literal term to mask as `[PERSONA_N]` (or `[PERSON_N]` with `--lang en`).
- `--regex <LABEL=PATTERN>` *(repeatable)*: custom linear-time regular expression rule.

### Examples
```bash
# Pseudonymize text and save an encrypted session map (prompts securely with no echo)
piiwash wash -i report.txt -o report_clean.txt --map-out session.piiwash.enc

# Pseudonymize using English token prefixes ([PERSON_1], [EMAIL_1], [CARD_1], etc.)
piiwash wash -i report_en.txt -o report_en_clean.txt --lang en --term "Jane Doe" --map-out session_en.piiwash.enc

# Process a semicolon-delimited CSV
piiwash wash -i customers.csv -o customers_clean.csv --csv-delimiter ';' --map-out customers.piiwash.enc

# Process compact JSON with a custom internal ticket rule
piiwash wash -i event.json --json-compact --regex TICKET='CASE-\d{6}' -o event_clean.json

# Irreversibly redact logs while disabling phone detection
piiwash wash -i app.log --disable phone --irreversible -o app_redacted.log
```

---

## 2. `piiwash rehydrate`

Restores tokens (`[PERSONA_1]`, `[CORREO_1]`, etc.) in a single left-to-right pass and reports any unknown tokens (left untouched) or unused session tokens on `stderr`.

### Options
- `-i, --input <FILE>`: tokenized text or LLM reply (reads from `stdin` if omitted).
- `-o, --output <FILE>`: restored output path (writes to `stdout` if omitted).
- `-m, --map <FILE>` *(required)*: encrypted `.piiwash.enc` session map created by the CLI or exported from the Web App.
- `--passphrase-file <FILE>`: read decryption passphrase from a local file.

### Example
```bash
piiwash rehydrate -i llm_reply.txt --map session.piiwash.enc -o final_reply.txt
```

---

## 3. `piiwash inspect`

Scans input without modifying it and **never prints raw PII values**, making it safe for terminal audits and CI/CD logs.

### Options
- `-i, --input <FILE>`: input file path (reads from `stdin` if omitted).
- `--json`: emit a machine-readable JSON audit report (counts, UTF-8 byte spans, confidence, detector IDs).
- `--fail-on-pii`: exit with status code **`2`** if one or more PII patterns are detected.
- Supports `--lang`, `--disable`, `--term`, and `--regex`.

### CI / Pre-Commit Example
```bash
# Fails the pipeline if detectable PII patterns are present
piiwash inspect -i fixtures/sample.log --json --fail-on-pii
```

---

## Secure Passphrase Handling

By design, `piiwash` **does not accept** a `--password <VALUE>` command-line flag (preventing secret exposure in shell history or `ps aux`). Passphrases are resolved in this order:

1. `--passphrase-file <path>`
2. Environment variable `PIIWASH_PASSPHRASE`
3. Interactive no-echo TTY prompt via `rpassword` (with confirmation when encrypting a new map)

---

## Exit Codes

- `0`: success (or zero PII detected under `inspect --fail-on-pii`).
- `1`: invalid CLI arguments, I/O error, malformed CSV/JSON, or decryption failure.
- `2`: `piiwash inspect --fail-on-pii` found one or more potential PII detections.
