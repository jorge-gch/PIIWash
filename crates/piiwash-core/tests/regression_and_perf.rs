//! Regression, Unicode edge-case, and large-file performance tests for `piiwash-core`.

use std::fmt::Write as _;
use std::time::Instant;

use piiwash_core::{
    CsvOptions, CustomRule, DetectorConfig, Engine, EntityType, FormatOptions, InputFormat,
    JsonOptions, TransformMode, rehydrate,
};

#[test]
fn unicode_multibyte_and_emoji_edge_cases_roundtrip_cleanly() {
    let config = DetectorConfig {
        custom_rules: vec![CustomRule::Literal {
            name: "persona_unicode".to_owned(),
            entity_type: EntityType::Person,
            term: "Álvaro Núñez".to_owned(),
            case_sensitive: false,
        }],
        ..DetectorConfig::default()
    };
    let Ok(engine) = Engine::new(&config) else {
        panic!("engine should initialize");
    };

    let input = "🔒 日本語 Кириллица — Álvaro Núñez (cédula 1098765432) ✉️ alvaro@example.com 🌐 2001:db8::99 🌳";
    let Ok(out) = engine.anonymize(input, TransformMode::Reversible) else {
        panic!("unicode anonymize should succeed");
    };

    assert_eq!(
        out.text,
        "🔒 日本語 Кириллица — [PERSONA_1] (cédula [DOCUMENTO_1]) ✉️ [CORREO_1] 🌐 [IP_1] 🌳"
    );
    let Some(session) = out.session else {
        panic!("session must exist");
    };
    assert_eq!(rehydrate(&out.text, &session).text, input);
}

#[test]
fn csv_embedded_newlines_escaped_quotes_and_cross_row_token_collision() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };
    // Row 2 literally contains `[CORREO_1]` while Row 1 contains a real email.
    // Whole-document pre-scanned collision avoidance must assign `[CORREO_2]` to Row 1!
    let input = "id,nota,correo\n1,\"Línea 1\nCon \"\"comillas\"\"\",ana@example.com\n2,\"Literal [CORREO_1] aquí\",ana@example.com\n";

    let opts = FormatOptions {
        csv: CsvOptions {
            delimiter: Some(b','),
            has_headers: true,
        },
        json: JsonOptions::default(),
    };
    let Ok(out) = engine.process_format(input, InputFormat::Csv, &opts, TransformMode::Reversible)
    else {
        panic!("complex CSV should succeed");
    };

    assert!(out.text.contains("Literal [CORREO_1] aquí"));
    assert_eq!(out.text.matches("[CORREO_2]").count(), 2);
    assert!(!out.text.contains("ana@example.com"));

    let Some(session) = out.session else {
        panic!("session must exist");
    };
    let restored = rehydrate(&out.text, &session);

    // Compare parsed CSV records cell-for-cell (RFC 4180 canonical quoting omits unnecessary quotes).
    let parse_rows = |src: &str| -> Vec<Vec<String>> {
        let mut rdr = csv::ReaderBuilder::new().from_reader(src.as_bytes());
        rdr.records()
            .filter_map(std::result::Result::ok)
            .map(|r| r.iter().map(ToOwned::to_owned).collect())
            .collect()
    };
    assert_eq!(parse_rows(&restored.text), parse_rows(input));
    assert_eq!(
        parse_rows(&restored.text)[0][1],
        "Línea 1\nCon \"comillas\""
    );
    assert_eq!(parse_rows(&restored.text)[1][1], "Literal [CORREO_1] aquí");
}

#[test]
fn overlapping_priority_regression_email_beats_numeric_doc_and_card_beats_phone() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };
    // Email with all-digit local part preceded by `cédula` + Luhn card with hyphens.
    let input = "cédula 1098765432@example.com y tarjeta 4111-1111-1111-1111";
    let Ok(out) = engine.anonymize(input, TransformMode::Reversible) else {
        panic!("overlap test should succeed");
    };
    assert_eq!(out.text, "cédula [CORREO_1] y tarjeta [TARJETA_1]");
}

#[test]
fn large_multi_megabyte_csv_and_plain_files_scale_linearly() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };

    // Build a ~2.2 MB synthetic CSV with 15,000 rows and 15,000 unique emails + IPs + docs.
    let rows = 15_000usize;
    let mut csv_input = String::with_capacity(rows * 140);
    csv_input.push_str("id,correo,telefono,ip,documento\n");
    for i in 0..rows {
        let octet3 = (i / 250) % 250;
        let octet4 = (i % 250) + 1;
        let _ = writeln!(
            csv_input,
            "{i},user{i}@example.com,+57 300 {:03} {:04},192.0.{octet3}.{octet4},CC {:010}",
            (i / 1000) % 1000,
            i % 10_000,
            1_000_000_000 + i
        );
    }
    assert!(
        csv_input.len() > 1_000_000,
        "synthetic CSV should exceed 1 MB"
    );

    let start = Instant::now();
    let Ok(out) = engine.process_format(
        &csv_input,
        InputFormat::Csv,
        &FormatOptions::default(),
        TransformMode::Reversible,
    ) else {
        panic!("large CSV processing should succeed");
    };
    let wash_elapsed = start.elapsed();

    assert_eq!(out.stats.total_replacements, rows * 4);
    assert!(!out.text.contains("user0@example.com"));
    assert!(!out.text.contains("user14999@example.com"));

    let Some(session) = out.session else {
        panic!("session must exist");
    };
    let rehydrate_start = Instant::now();
    let restored = rehydrate(&out.text, &session);
    let rehydrate_elapsed = rehydrate_start.elapsed();

    assert_eq!(restored.text, csv_input);
    assert_eq!(restored.replaced_count, rows * 4);

    // Even in unoptimized debug mode, O(N) / O(K log K) should finish well within a few seconds.
    assert!(
        wash_elapsed.as_secs() < 15,
        "large CSV wash regressed to non-linear time: {wash_elapsed:?}"
    );
    assert!(
        rehydrate_elapsed.as_secs() < 5,
        "large CSV rehydrate took too long: {rehydrate_elapsed:?}"
    );
}

#[test]
fn large_plain_text_with_thousands_of_detections_resolves_overlaps_fast() {
    let Ok(engine) = Engine::with_defaults() else {
        panic!("default engine should initialize");
    };

    // Build a ~1.5 MB single plain-text block containing 10,000 lines (40,000 detections total)
    // to specifically exercise `resolve_overlaps` at scale.
    let lines = 10_000usize;
    let mut text = String::with_capacity(lines * 150);
    for i in 0..lines {
        let _ = writeln!(
            text,
            "Evento #{i}: correo user{i}@example.com, CC {:010}, IP 198.51.100.{}, tarjeta 4111-1111-1111-1111.",
            1_000_000_000 + i,
            (i % 250) + 1
        );
    }

    let start = Instant::now();
    let Ok(out) = engine.anonymize(&text, TransformMode::Reversible) else {
        panic!("large plain text anonymize should succeed");
    };
    let elapsed = start.elapsed();

    assert_eq!(out.stats.total_replacements, lines * 4);
    let Some(session) = out.session else {
        panic!("session must exist");
    };
    assert_eq!(rehydrate(&out.text, &session).text, text);
    assert!(
        elapsed.as_secs() < 15,
        "large plain text anonymization regressed: {elapsed:?}"
    );
}
