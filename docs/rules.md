# Team Rule Packs (`.piiwash-rules.json`)

Team Rule Packs let organizations version and share standardized PII detection policies across the **native CLI**, **Web App**, and **Manifest V3 Browser Extension** using a single validated JSON schema (`piiwash-rules-v1`).

All parsing, validation, and linear-time regex compilation happen inside `piiwash-core` (compiled identically for native CLI and WebAssembly).

---

## Schema (`piiwash-rules-v1`)

```json
{
  "format": "piiwash-rules-v1",
  "name": "Support Team Synthetic Preset",
  "description": "Masks standard PII alongside synthetic ticket IDs and project codenames.",
  "detectors": {
    "email": true,
    "phone": true,
    "document_id": true,
    "credit_card": true,
    "ip_address": true,
    "token_locale": "en",
    "custom_rules": [
      {
        "kind": "regex",
        "name": "support_ticket",
        "entity_type": { "custom": "TICKET" },
        "pattern": "\\b(?:CASE|SUP)-\\d{4,8}\\b"
      },
      {
        "kind": "literal",
        "name": "internal_project",
        "entity_type": "organization",
        "term": "Project Orion",
        "case_sensitive": false
      }
    ]
  }
}
```

### Field Notes
- `format` *(required)*: must equal `"piiwash-rules-v1"`.
- `name` *(required)*: 1–128 UTF-8 bytes.
- `description` *(optional)*: up to 1,024 UTF-8 bytes.
- `detectors`:
  - `email`, `phone`, `document_id`, `credit_card`, `ip_address` *(optional booleans)*: omit to inherit the base configuration when layering multiple packs.
  - `token_locale` *(optional `"es"` or `"en"`)*: sets the structured token prefix language (`[CORREO_1]` vs. `[EMAIL_1]`).
  - `custom_rules` *(optional array, max 256 rules per pack)*:
    - `kind: "literal"` — exact term matching with word boundaries (`name`, `entity_type`, `term`, optional `case_sensitive`).
    - `kind: "regex"` — linear-time Rust `regex` (`name`, `entity_type`, `pattern`).
- Unknown fields are rejected (`serde(deny_unknown_fields)`) so typos in hand-edited rule files fail fast during validation.

---

## Security Limits

- Maximum rule pack payload size: **512 KiB**.
- Maximum custom rules per pack: **256**.
- Maximum body length per literal term or regex pattern: **4 KiB**.
- Every custom regex is compiled via Rust's linear-time `regex` engine (guaranteed immune to catastrophic backtracking / ReDoS) with bounded NFA/DFA size limits.
- Error messages never echo sensitive literal terms or regex bodies.

---

## Precedence & Composition

When combining multiple rule packs and CLI flags, rules resolve deterministically from lowest to highest priority:

1. Built-in defaults (`es` locale, all 5 built-in detectors enabled).
2. Each `--rules-file <FILE>` applied in the order supplied on the command line (exact duplicate `custom_rules` are skipped).
3. Explicit CLI overrides (`--lang`, `--disable`, `--term`, `--regex`).

---

## Usage Examples

### CLI
```bash
# Validate a rule pack in CI or pre-commit
piiwash rules validate -i fixtures/rule-packs/support-team.piiwash-rules.json

# Apply one or more rule packs during wash or inspect
piiwash wash -i ticket.txt --rules-file fixtures/rule-packs/support-team.piiwash-rules.json -o ticket_clean.txt

# Override the pack's token language from the command line
piiwash wash -i ticket.txt --rules-file fixtures/rule-packs/support-team.piiwash-rules.json --lang es

# Export a new validated rule pack from CLI flags
piiwash rules export \
  --name "Ops Team Standard" \
  --description "Masks internal incident IDs and disables phone detection" \
  --lang en \
  --disable phone \
  --regex INCIDENT='INC-\d{6}' \
  -o ops-team.piiwash-rules.json
```

### Web App & Browser Extension
- **Web App:** Open **Detector configuration → Team Rule Packs (.piiwash-rules.json)** to import a pack, export your active configuration, or load the built-in synthetic preset.
- **Browser Extension:** Click **Load rules (.json)** in the popup toolbar to apply a `.piiwash-rules.json` file strictly in memory.
