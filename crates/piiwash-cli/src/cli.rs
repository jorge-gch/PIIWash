//! Command-line argument definitions using `clap`.

use std::fs;
use std::path::{Path, PathBuf};

use clap::{Args, Parser, Subcommand, ValueEnum};
use piiwash_core::{
    CsvOptions, CustomRule, DetectorConfig, EntityType, FormatOptions, InputFormat,
    IrreversibleStyle, JsonOptions, RulePack, TokenLocale, TransformMode,
};

use crate::error::{CliError, CliResult};

/// Local zero-server tool to pseudonymize, anonymize, and rehydrate PII.
#[derive(Debug, Parser)]
#[command(
    name = "piiwash",
    version = piiwash_core::version(),
    about = "100% local PII pseudonymization, redaction, and rehydration tool (zero-server).",
    long_about = "PIIWash detects personally identifiable information (PII) in plain text, CSV, JSON, \
and logs locally without transmitting data to any server. Supports reversible pseudonymization \
with encrypted session maps (Argon2id + XChaCha20-Poly1305) and irreversible redaction."
)]
pub struct Cli {
    /// Suppress non-essential diagnostic summaries on stderr.
    #[arg(short, long, global = true)]
    pub quiet: bool,

    /// Subcommand to execute.
    #[command(subcommand)]
    pub command: Command,
}

/// Top-level CLI subcommands.
#[derive(Debug, Subcommand)]
pub enum Command {
    /// Pseudonymize (reversible) or redact (irreversible) PII in text or structured files.
    #[command(visible_alias = "anonymize")]
    Wash(WashArgs),

    /// Restore original values in text (e.g. an LLM reply) using an encrypted session map.
    Rehydrate(RehydrateArgs),

    /// Inspect input for PII detections without modifying the content or printing raw PII.
    Inspect(InspectArgs),

    /// Validate or export portable Team Rule Packs (`.piiwash-rules.json`).
    Rules(RulesArgs),
}

/// Supported format flag values.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, ValueEnum)]
pub enum FormatArg {
    /// Infer format from input file extension (falls back to `plain` for stdin).
    #[default]
    Auto,
    /// Plain unstructured text.
    Plain,
    /// CSV / TSV / semicolon-delimited file.
    Csv,
    /// JSON document.
    Json,
    /// Line-oriented logs (plain, key=value, or JSONL/NDJSON).
    Log,
}

impl FormatArg {
    /// Resolves `FormatArg` into a concrete [`InputFormat`].
    #[must_use]
    pub fn resolve(self, input_path: Option<&Path>) -> InputFormat {
        match self {
            Self::Auto => input_path
                .and_then(Path::extension)
                .and_then(|ext| ext.to_str())
                .map_or(InputFormat::Plain, InputFormat::from_extension),
            Self::Plain => InputFormat::Plain,
            Self::Csv => InputFormat::Csv,
            Self::Json => InputFormat::Json,
            Self::Log => InputFormat::Log,
        }
    }
}

/// Built-in detector names selectable via `--disable`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum DetectorKind {
    /// Email addresses.
    Email,
    /// Phone numbers.
    Phone,
    /// National identity documents (contextual + structured).
    DocumentId,
    /// Payment card numbers (Luhn-validated).
    CreditCard,
    /// IPv4 and IPv6 addresses.
    IpAddress,
}

/// Placeholder style for `--irreversible` mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, ValueEnum)]
pub enum IrreversibleStyleArg {
    /// Non-numbered category tags (e.g. `[CORREO]`, `[DOCUMENTO]`).
    #[default]
    Category,
    /// Uniform `[REDACTADO]` marker.
    Redacted,
}

impl From<IrreversibleStyleArg> for IrreversibleStyle {
    fn from(value: IrreversibleStyleArg) -> Self {
        match value {
            IrreversibleStyleArg::Category => Self::CategoryTag,
            IrreversibleStyleArg::Redacted => Self::Redacted,
        }
    }
}

/// Language for generated structured token prefixes (`es` or `en`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, ValueEnum)]
pub enum TokenLocaleArg {
    /// Spanish tokens (`[PERSONA_1]`, `[CORREO_1]`, `[DOCUMENTO_1]`, `[REDACTADO]`).
    #[default]
    Es,
    /// English tokens (`[PERSON_1]`, `[EMAIL_1]`, `[DOCUMENT_1]`, `[REDACTED]`).
    En,
}

impl From<TokenLocaleArg> for TokenLocale {
    fn from(value: TokenLocaleArg) -> Self {
        match value {
            TokenLocaleArg::Es => Self::Es,
            TokenLocaleArg::En => Self::En,
        }
    }
}

/// Shared detector configuration flags used by `wash`, `inspect`, and `rules export`.
#[derive(Debug, Args)]
pub struct DetectorArgs {
    /// Load one or more Team Rule Packs (`.piiwash-rules.json`), applied in order before CLI overrides.
    #[arg(long = "rules-file", value_name = "FILE")]
    pub rules_files: Vec<PathBuf>,

    /// Language used for generated structured tokens (`es` or `en`; overrides any `--rules-file` locale).
    #[arg(long = "lang", visible_alias = "token-locale", value_enum)]
    pub lang: Option<TokenLocaleArg>,

    /// Built-in detectors to disable (comma-separated or repeated).
    #[arg(long = "disable", value_delimiter = ',')]
    pub disable: Vec<DetectorKind>,

    /// Exact literal term to mask as a person/entity (repeatable, e.g. `--term "Juan Pérez"`).
    #[arg(long = "term", value_name = "TEXT")]
    pub terms: Vec<String>,

    /// Custom regex rule in `LABEL=PATTERN` form (repeatable, e.g. `--regex TICKET=CASE-\d{6}`).
    #[arg(long = "regex", value_name = "LABEL=PATTERN")]
    pub regex_rules: Vec<String>,
}

impl DetectorArgs {
    /// Converts CLI detector flags and optional `--rules-file` packs into a validated [`DetectorConfig`].
    ///
    /// Precedence order (later overrides earlier):
    /// 1. Built-in defaults (`es` locale, all built-in detectors enabled).
    /// 2. `--rules-file` packs in the exact order provided.
    /// 3. Explicit CLI flags (`--lang`, `--disable`, `--term`, `--regex`).
    ///
    /// # Errors
    /// Returns [`CliError::Io`] if a rule pack cannot be read, [`CliError::Core`] if a
    /// rule pack fails validation, or [`CliError::Usage`] if `--regex` is malformed.
    pub fn to_detector_config(&self) -> CliResult<DetectorConfig> {
        let mut cfg = DetectorConfig::default();

        for path in &self.rules_files {
            let raw = fs::read_to_string(path).map_err(|source| CliError::Io {
                context: "reading rule pack file",
                source,
            })?;
            let pack = RulePack::from_json_str(&raw)?;
            pack.apply_to(&mut cfg);
        }

        if let Some(lang) = self.lang {
            cfg.token_locale = lang.into();
        }

        for disabled in &self.disable {
            match disabled {
                DetectorKind::Email => cfg.email = false,
                DetectorKind::Phone => cfg.phone = false,
                DetectorKind::DocumentId => cfg.document_id = false,
                DetectorKind::CreditCard => cfg.credit_card = false,
                DetectorKind::IpAddress => cfg.ip_address = false,
            }
        }

        for (idx, term) in self.terms.iter().enumerate() {
            cfg.custom_rules.push(CustomRule::Literal {
                name: format!("cli_term_{}", idx + 1),
                entity_type: EntityType::Person,
                term: term.clone(),
                case_sensitive: false,
            });
        }

        for spec in &self.regex_rules {
            let Some((label, pattern)) = spec.split_once('=') else {
                return Err(CliError::Usage(
                    "--regex must be formatted as LABEL=PATTERN".to_owned(),
                ));
            };
            let trimmed_label = label.trim();
            if trimmed_label.is_empty() || pattern.is_empty() {
                return Err(CliError::Usage(
                    "--regex requires both a non-empty LABEL and PATTERN".to_owned(),
                ));
            }
            cfg.custom_rules.push(CustomRule::Regex {
                name: trimmed_label.to_owned(),
                entity_type: EntityType::Custom(trimmed_label.to_owned()),
                pattern: pattern.to_owned(),
            });
        }

        Ok(cfg)
    }
}

/// Arguments for `piiwash wash` (alias: `anonymize`).
#[derive(Debug, Args)]
pub struct WashArgs {
    /// Input file path (reads from stdin if omitted).
    #[arg(short = 'i', long = "input", value_name = "FILE")]
    pub input: Option<PathBuf>,

    /// Output file path (writes to stdout if omitted).
    #[arg(short = 'o', long = "output", value_name = "FILE")]
    pub output: Option<PathBuf>,

    /// Document format (`auto` infers from input file extension).
    #[arg(short = 'f', long = "format", value_enum, default_value_t = FormatArg::Auto)]
    pub format: FormatArg,

    /// Explicit single-byte ASCII CSV delimiter (auto-detected if omitted).
    #[arg(long = "csv-delimiter", value_name = "CHAR")]
    pub csv_delimiter: Option<char>,

    /// Treat the first CSV row as data rather than a header row.
    #[arg(long = "csv-no-headers")]
    pub csv_no_headers: bool,

    /// Emit compact single-line JSON instead of pretty-printed JSON.
    #[arg(long = "json-compact")]
    pub json_compact: bool,

    /// Run irreversible redaction (generates no reversible session map).
    #[arg(long = "irreversible", conflicts_with = "map_out")]
    pub irreversible: bool,

    /// Placeholder style when `--irreversible` is enabled.
    #[arg(long = "style", value_enum, default_value_t = IrreversibleStyleArg::Category)]
    pub style: IrreversibleStyleArg,

    /// Save the encrypted reversible session map to this file (`.piiwash.enc`).
    #[arg(short = 'm', long = "map-out", value_name = "FILE")]
    pub map_out: Option<PathBuf>,

    /// Read encryption passphrase from a local file (for automation/scripts; otherwise prompts on TTY or reads `PIIWASH_PASSPHRASE`).
    #[arg(long = "passphrase-file", value_name = "FILE")]
    pub passphrase_file: Option<PathBuf>,

    /// Detector selection and custom rule options.
    #[command(flatten)]
    pub detectors: DetectorArgs,
}

impl WashArgs {
    /// Builds [`FormatOptions`] from CLI flags.
    ///
    /// # Errors
    /// Returns [`CliError::Usage`] if `--csv-delimiter` is not an ASCII byte.
    pub fn to_format_options(&self) -> CliResult<FormatOptions> {
        let delimiter = match self.csv_delimiter {
            Some(ch) if ch.is_ascii() => Some(ch as u8),
            Some(_) => {
                return Err(CliError::Usage(
                    "--csv-delimiter must be a single ASCII character".to_owned(),
                ));
            }
            None => None,
        };

        Ok(FormatOptions {
            csv: CsvOptions {
                delimiter,
                has_headers: !self.csv_no_headers,
            },
            json: JsonOptions {
                pretty: !self.json_compact,
                anonymize_keys: false,
            },
        })
    }

    /// Resolves the [`TransformMode`] selected by the user.
    #[must_use]
    pub fn transform_mode(&self) -> TransformMode {
        if self.irreversible {
            TransformMode::Irreversible {
                style: self.style.into(),
            }
        } else {
            TransformMode::Reversible
        }
    }
}

/// Arguments for `piiwash rehydrate`.
#[derive(Debug, Args)]
pub struct RehydrateArgs {
    /// Input file containing tokenized text (reads from stdin if omitted).
    #[arg(short = 'i', long = "input", value_name = "FILE")]
    pub input: Option<PathBuf>,

    /// Output file for rehydrated text (writes to stdout if omitted).
    #[arg(short = 'o', long = "output", value_name = "FILE")]
    pub output: Option<PathBuf>,

    /// Encrypted session map file (`.piiwash.enc`) produced by `piiwash wash --map-out`.
    #[arg(short = 'm', long = "map", value_name = "FILE")]
    pub map: PathBuf,

    /// Read decryption passphrase from a local file (otherwise prompts on TTY or reads `PIIWASH_PASSPHRASE`).
    #[arg(long = "passphrase-file", value_name = "FILE")]
    pub passphrase_file: Option<PathBuf>,
}

/// Arguments for `piiwash inspect`.
#[derive(Debug, Args)]
pub struct InspectArgs {
    /// Input file path (reads from stdin if omitted).
    #[arg(short = 'i', long = "input", value_name = "FILE")]
    pub input: Option<PathBuf>,

    /// Emit machine-readable JSON audit report (never includes raw PII values).
    #[arg(long = "json")]
    pub json: bool,

    /// Exit with code 2 if one or more PII detections are found (useful for CI checks).
    #[arg(long = "fail-on-pii")]
    pub fail_on_pii: bool,

    /// Detector selection and custom rule options.
    #[command(flatten)]
    pub detectors: DetectorArgs,
}

/// Arguments for `piiwash rules`.
#[derive(Debug, Args)]
pub struct RulesArgs {
    /// Rule pack operation to perform.
    #[command(subcommand)]
    pub action: RulesAction,
}

/// Subcommands under `piiwash rules`.
#[derive(Debug, Subcommand)]
pub enum RulesAction {
    /// Validate a `.piiwash-rules.json` file (format, bounds, and linear-time regex compilation).
    Validate(RulesValidateArgs),
    /// Export the effective detector configuration as a validated `.piiwash-rules.json` file.
    Export(RulesExportArgs),
}

/// Arguments for `piiwash rules validate`.
#[derive(Debug, Args)]
pub struct RulesValidateArgs {
    /// Path to the `.piiwash-rules.json` file to validate (reads from stdin if omitted).
    #[arg(short = 'i', long = "input", value_name = "FILE")]
    pub input: Option<PathBuf>,
}

/// Arguments for `piiwash rules export`.
#[derive(Debug, Args)]
pub struct RulesExportArgs {
    /// Human-readable name for the exported rule pack.
    #[arg(long = "name", default_value = "Team Rule Pack")]
    pub name: String,

    /// Optional description of the rule pack scope.
    #[arg(long = "description")]
    pub description: Option<String>,

    /// Output path for the exported `.piiwash-rules.json` file (writes to stdout if omitted).
    #[arg(short = 'o', long = "output", value_name = "FILE")]
    pub output: Option<PathBuf>,

    /// Detector flags and/or existing `--rules-file` packs to combine into the exported pack.
    #[command(flatten)]
    pub detectors: DetectorArgs,
}

#[cfg(test)]
mod tests {
    use clap::CommandFactory;

    use super::*;

    #[test]
    fn clap_definition_is_valid() {
        Cli::command().debug_assert();
    }

    #[test]
    fn rejects_irreversible_combined_with_map_out() {
        let parsed = Cli::try_parse_from([
            "piiwash",
            "wash",
            "--irreversible",
            "--map-out",
            "session.piiwash.enc",
        ]);
        assert!(parsed.is_err());
    }

    #[test]
    fn parses_disable_terms_and_regex_into_detector_config() {
        let parsed = Cli::try_parse_from([
            "piiwash",
            "anonymize",
            "--disable",
            "phone,ip-address",
            "--term",
            "Juan Pérez",
            "--regex",
            "CASE=CASE-\\d{6}",
        ]);

        let Ok(cli) = parsed else {
            panic!("valid arguments should parse");
        };
        let Command::Wash(args) = cli.command else {
            panic!("expected wash command");
        };

        let Ok(cfg) = args.detectors.to_detector_config() else {
            panic!("detector config should build cleanly");
        };
        assert!(cfg.email);
        assert!(!cfg.phone);
        assert!(!cfg.ip_address);
        assert!(cfg.credit_card);
        assert!(cfg.document_id);
        assert_eq!(cfg.custom_rules.len(), 2);
    }

    #[test]
    fn format_arg_auto_infers_from_path() {
        assert_eq!(
            FormatArg::Auto.resolve(Some(Path::new("data.csv"))),
            InputFormat::Csv
        );
        assert_eq!(
            FormatArg::Auto.resolve(Some(Path::new("app.log"))),
            InputFormat::Log
        );
        assert_eq!(
            FormatArg::Auto.resolve(Some(Path::new("payload.json"))),
            InputFormat::Json
        );
        assert_eq!(FormatArg::Auto.resolve(None), InputFormat::Plain);
    }
}
