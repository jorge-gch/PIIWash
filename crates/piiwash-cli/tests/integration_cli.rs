//! End-to-end integration tests for the `piiwash` CLI binary.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};

const BIN: &str = env!("CARGO_BIN_EXE_piiwash");
static COUNTER: AtomicUsize = AtomicUsize::new(0);

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(label: &str) -> Self {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "piiwash_cli_test_{}_{}_{}",
            std::process::id(),
            label,
            id
        ));
        if let Err(err) = fs::create_dir_all(&path) {
            panic!("failed to create test temp dir: {err}");
        }
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn fixture_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name)
}

fn run_with_stdin(args: &[&str], stdin_data: &str) -> Output {
    let Ok(mut child) = Command::new(BIN)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    else {
        panic!("failed to spawn piiwash binary");
    };

    if let Some(mut stdin) = child.stdin.take()
        && let Err(err) = stdin.write_all(stdin_data.as_bytes())
    {
        panic!("failed to write stdin: {err}");
    }

    match child.wait_with_output() {
        Ok(out) => out,
        Err(err) => panic!("failed to wait on piiwash binary: {err}"),
    }
}

#[test]
fn wash_and_rehydrate_roundtrip_with_encrypted_map_and_0600_perms() {
    let dir = TempDir::new("roundtrip");
    let sample_path = fixture_path("sample.txt");
    let washed_path = dir.path().join("washed.txt");
    let restored_path = dir.path().join("restored.txt");
    let map_path = dir.path().join("session.piiwash.enc");
    let pass_path = dir.path().join("pass.txt");

    if let Err(err) = fs::write(&pass_path, "synthetic-test-passphrase\n") {
        panic!("failed to write passphrase file: {err}");
    }

    let Ok(wash_out) = Command::new(BIN)
        .args([
            "wash",
            "-i",
            &sample_path.to_string_lossy(),
            "-o",
            &washed_path.to_string_lossy(),
            "--map-out",
            &map_path.to_string_lossy(),
            "--passphrase-file",
            &pass_path.to_string_lossy(),
        ])
        .output()
    else {
        panic!("failed to run wash");
    };

    assert!(
        wash_out.status.success(),
        "wash failed: {}",
        String::from_utf8_lossy(&wash_out.stderr)
    );

    let Ok(washed_text) = fs::read_to_string(&washed_path) else {
        panic!("failed to read washed output");
    };
    let Ok(map_text) = fs::read_to_string(&map_path) else {
        panic!("failed to read encrypted map");
    };
    let stderr_text = String::from_utf8_lossy(&wash_out.stderr);

    // Raw PII must not appear in washed output, encrypted map, or stderr diagnostics.
    for sensitive in [
        "ana.torres@example.com",
        "4111-1111-1111-1111",
        "192.0.2.42",
        "1000000123",
    ] {
        assert!(!washed_text.contains(sensitive));
        assert!(!map_text.contains(sensitive));
        assert!(!stderr_text.contains(sensitive));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let Ok(meta) = fs::metadata(&map_path) else {
            panic!("failed to stat map file");
        };
        assert_eq!(meta.permissions().mode() & 0o777, 0o600);
    }

    // Wrong passphrase must fail cleanly without leaking PII.
    let bad_pass_path = dir.path().join("bad_pass.txt");
    if let Err(err) = fs::write(&bad_pass_path, "wrong-passphrase\n") {
        panic!("failed to write bad passphrase file: {err}");
    }
    let Ok(bad_out) = Command::new(BIN)
        .args([
            "rehydrate",
            "-i",
            &washed_path.to_string_lossy(),
            "--map",
            &map_path.to_string_lossy(),
            "--passphrase-file",
            &bad_pass_path.to_string_lossy(),
        ])
        .output()
    else {
        panic!("failed to run rehydrate with wrong passphrase");
    };
    assert!(!bad_out.status.success());
    let bad_err = String::from_utf8_lossy(&bad_out.stderr);
    assert!(bad_err.contains("decryption failed"));
    assert!(!bad_err.contains("ana.torres@example.com"));

    // Correct passphrase restores the original file byte-for-byte.
    let Ok(rehydrate_out) = Command::new(BIN)
        .args([
            "rehydrate",
            "-i",
            &washed_path.to_string_lossy(),
            "-o",
            &restored_path.to_string_lossy(),
            "--map",
            &map_path.to_string_lossy(),
            "--passphrase-file",
            &pass_path.to_string_lossy(),
        ])
        .output()
    else {
        panic!("failed to run rehydrate");
    };
    assert!(
        rehydrate_out.status.success(),
        "rehydrate failed: {}",
        String::from_utf8_lossy(&rehydrate_out.stderr)
    );

    let Ok(original) = fs::read_to_string(&sample_path) else {
        panic!("failed to read fixture");
    };
    let Ok(restored) = fs::read_to_string(&restored_path) else {
        panic!("failed to read restored output");
    };
    assert_eq!(restored, original);
}

#[test]
fn wash_stdin_supports_custom_terms_and_irreversible_mode() {
    let input = "El cliente Juan Pérez tiene la cédula 1098765432 y su correo es juan@example.com.";
    let out = run_with_stdin(&["wash", "--quiet", "--term", "Juan Pérez"], input);
    assert!(out.status.success());
    assert_eq!(
        String::from_utf8_lossy(&out.stdout),
        "El cliente [PERSONA_1] tiene la cédula [DOCUMENTO_1] y su correo es [CORREO_1]."
    );

    let irrev = run_with_stdin(
        &[
            "wash",
            "--quiet",
            "--irreversible",
            "--style",
            "redacted",
            "--term",
            "Juan Pérez",
        ],
        input,
    );
    assert!(irrev.status.success());
    assert_eq!(
        String::from_utf8_lossy(&irrev.stdout),
        "El cliente [REDACTADO] tiene la cédula [REDACTADO] y su correo es [REDACTADO]."
    );

    // English token locale (`--lang en`)
    let en_rev = run_with_stdin(
        &["wash", "--quiet", "--lang", "en", "--term", "Juan Pérez"],
        input,
    );
    assert!(en_rev.status.success());
    assert_eq!(
        String::from_utf8_lossy(&en_rev.stdout),
        "El cliente [PERSON_1] tiene la cédula [DOCUMENT_1] y su correo es [EMAIL_1]."
    );

    let en_irrev = run_with_stdin(
        &[
            "wash",
            "--quiet",
            "--lang",
            "en",
            "--irreversible",
            "--style",
            "redacted",
            "--term",
            "Juan Pérez",
        ],
        input,
    );
    assert!(en_irrev.status.success());
    assert_eq!(
        String::from_utf8_lossy(&en_irrev.stdout),
        "El cliente [REDACTED] tiene la cédula [REDACTED] y su correo es [REDACTED]."
    );
}

#[test]
fn wash_auto_detects_csv_json_and_log_formats() {
    for (file, must_hide) in [
        ("sample.csv", "ana.torres@example.com"),
        ("sample.json", "4111 1111 1111 1111"),
        ("sample.log", "198.51.100.7"),
    ] {
        let path = fixture_path(file);
        let Ok(out) = Command::new(BIN)
            .args(["wash", "--quiet", "-i", &path.to_string_lossy()])
            .output()
        else {
            panic!("failed to run wash on {file}");
        };
        assert!(out.status.success(), "wash failed for {file}");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(!stdout.contains(must_hide));
        if file == "sample.json" {
            assert!(serde_json::from_str::<serde_json::Value>(&stdout).is_ok());
        }
    }
}

#[test]
fn inspect_reports_findings_without_leaking_raw_pii_and_supports_fail_on_pii() {
    let sample_path = fixture_path("sample.txt");
    let Ok(out) = Command::new(BIN)
        .args([
            "inspect",
            "--json",
            "--fail-on-pii",
            "-i",
            &sample_path.to_string_lossy(),
        ])
        .output()
    else {
        panic!("failed to run inspect");
    };

    assert_eq!(out.status.code(), Some(2));
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(!stdout.contains("ana.torres@example.com"));
    assert!(!stdout.contains("4111-1111-1111-1111"));
    assert!(!stdout.contains("1000000123"));

    let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&stdout) else {
        panic!("inspect --json must output valid JSON");
    };
    assert!(parsed["total_detections"].as_u64().unwrap_or(0) >= 6);

    // Clean text exits with 0 even with --fail-on-pii.
    let clean = run_with_stdin(&["inspect", "--fail-on-pii"], "Texto completamente limpio.");
    assert_eq!(clean.status.code(), Some(0));
}

#[test]
fn malformed_json_error_never_leaks_sensitive_input() {
    let bad_json = "{\"email\": \"privado@example.com\", \"broken\": }";
    let out = run_with_stdin(&["wash", "--format", "json"], bad_json);
    assert!(!out.status.success());
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(stderr.contains("malformed JSON"));
    assert!(!stderr.contains("privado@example.com"));
}

#[test]
fn rules_validate_export_and_wash_rules_file_work_end_to_end() {
    let pack_path = fixture_path("rule-packs/support-team.piiwash-rules.json");

    // 1. Validate synthetic fixture rule pack
    let Ok(val_out) = Command::new(BIN)
        .args(["rules", "validate", "-i", &pack_path.to_string_lossy()])
        .output()
    else {
        panic!("failed to run rules validate");
    };
    assert!(
        val_out.status.success(),
        "rules validate failed: {}",
        String::from_utf8_lossy(&val_out.stderr)
    );
    assert!(String::from_utf8_lossy(&val_out.stdout).contains("Valid rule pack"));

    // 2. Reject invalid rule pack on stdin
    let bad_val = run_with_stdin(
        &["rules", "validate"],
        r#"{"format":"wrong","name":"Bad","detectors":{}}"#,
    );
    assert!(!bad_val.status.success());

    // 3. Run wash with --rules-file (inherits pack token_locale="en" + custom rules)
    let input = "Project Orion opened CASE-123456 for ACC-AB12CD34 (ana@example.com).";
    let wash_pack = run_with_stdin(
        &[
            "wash",
            "--quiet",
            "--rules-file",
            &pack_path.to_string_lossy(),
        ],
        input,
    );
    assert!(wash_pack.status.success());
    assert_eq!(
        String::from_utf8_lossy(&wash_pack.stdout),
        "[ORGANIZATION_1] opened [TICKET_1] for [ACCOUNT_1] ([EMAIL_1])."
    );

    // 4. Explicit --lang es overrides the pack's token_locale
    let wash_es = run_with_stdin(
        &[
            "wash",
            "--quiet",
            "--rules-file",
            &pack_path.to_string_lossy(),
            "--lang",
            "es",
        ],
        input,
    );
    assert!(wash_es.status.success());
    assert_eq!(
        String::from_utf8_lossy(&wash_es.stdout),
        "[ORGANIZACION_1] opened [TICKET_1] for [ACCOUNT_1] ([CORREO_1])."
    );

    // 5. Export a new pack from CLI flags, then validate and use it
    let tmp = TempDir::new("rules_export");
    let exported_path = tmp.path.join("custom.piiwash-rules.json");
    let Ok(exp_out) = Command::new(BIN)
        .args([
            "rules",
            "export",
            "--name",
            "Ops Preset",
            "--lang",
            "en",
            "--disable",
            "phone",
            "--regex",
            "OPS=OPS-\\d{4}",
            "-o",
            &exported_path.to_string_lossy(),
        ])
        .output()
    else {
        panic!("failed to run rules export");
    };
    assert!(exp_out.status.success());

    let wash_exported = run_with_stdin(
        &[
            "wash",
            "--quiet",
            "--rules-file",
            &exported_path.to_string_lossy(),
        ],
        "OPS-9001 call +57 300 123 4567 or ana@example.com",
    );
    assert!(wash_exported.status.success());
    assert_eq!(
        String::from_utf8_lossy(&wash_exported.stdout),
        "[OPS_1] call +57 300 123 4567 or [EMAIL_1]"
    );
}
