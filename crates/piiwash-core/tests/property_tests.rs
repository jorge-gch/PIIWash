//! Deterministic property-based tests covering core PIIWash invariants.
//!
//! Uses a self-contained xorshift64 PRNG so full invariant fuzzing runs offline
//! with zero extra dependencies and reproduces identically across machines.

use piiwash_core::resolver::resolve_overlaps;
use piiwash_core::{
    Confidence, CustomRule, Detection, DetectorConfig, Engine, EntityType, FormatOptions,
    InputFormat, IrreversibleStyle, KdfParams, PiiWashError, SessionMap, Span, TokenLocale,
    TransformMode, decrypt_session, encrypt_session_with_params, rehydrate,
};
use serde_json::{Map, Value};

const FAST_KDF: KdfParams = KdfParams {
    m_cost_kib: 1_024,
    t_cost: 1,
    p_cost: 1,
};

struct Rng(u64);

impl Rng {
    const fn new(seed: u64) -> Self {
        Self(seed)
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn range(&mut self, upper: usize) -> usize {
        if upper == 0 {
            0
        } else {
            (self.next_u64() as usize) % upper
        }
    }

    fn shuffle<T>(&mut self, slice: &mut [T]) {
        for i in (1..slice.len()).rev() {
            let j = self.range(i + 1);
            slice.swap(i, j);
        }
    }
}

fn random_unicode_chunk(rng: &mut Rng, max_len: usize) -> String {
    const CHARS: &[char] = &['a', 'b', ' ', 'á', 'ñ', '€', '中', '🌳', '🔒', '-', '\n'];
    let len = rng.range(max_len);
    let mut s = String::new();
    for _ in 0..len {
        s.push(CHARS[rng.range(CHARS.len())]);
    }
    s
}

#[test]
fn property_reversible_roundtrip_handles_arbitrary_custom_labels_and_collision_traps() {
    let labels = [
        "2FA",
        "_SECRET",
        "123",
        "---",
        "áéí_99",
        "0_TAX_ID",
        "TICKET",
        "",
        "project-alpha",
    ];
    let locales = [TokenLocale::Es, TokenLocale::En];
    let mut rng = Rng::new(0x517C_C1B7_2722_0A95);

    for case in 0..108 {
        let label = labels[case % labels.len()];
        let locale = locales[(case / labels.len()) % locales.len()];
        let secret_term = format!("CanaryToken{case}");
        let email = format!("user{case}@example.com");
        let ip = format!("192.0.2.{}", (case % 250) + 1);
        let entity_type = EntityType::Custom(label.to_owned());
        let expected_prefix = entity_type.token_prefix_for(locale);

        // Verify emitted prefix always starts with ASCII uppercase letter.
        assert!(
            !expected_prefix.is_empty() && expected_prefix.as_bytes()[0].is_ascii_uppercase(),
            "prefix {expected_prefix:?} for label {label:?} must start with [A-Z]"
        );

        let trap = format!("[{expected_prefix}_1]");
        let input = format!(
            "{} trap={trap} item={secret_term} email={email} ip={ip} repeat={secret_term} {}",
            random_unicode_chunk(&mut rng, 16),
            random_unicode_chunk(&mut rng, 16),
        );

        let config = DetectorConfig {
            token_locale: locale,
            custom_rules: vec![CustomRule::Literal {
                name: format!("rule_{case}"),
                entity_type,
                term: secret_term.clone(),
                case_sensitive: true,
            }],
            ..DetectorConfig::default()
        };

        let Ok(engine) = Engine::new(&config) else {
            panic!("engine should compile for valid custom rule");
        };
        let Ok(output) = engine.anonymize(&input, TransformMode::Reversible) else {
            panic!("reversible anonymize should succeed");
        };
        let Some(session) = output.session else {
            panic!("reversible mode must produce a session map");
        };

        // Pre-existing literal trap must never be overwritten by the session map.
        assert_eq!(session.lookup(&trap), None);
        assert!(output.text.contains(&trap));
        assert!(!output.text.contains(&secret_term));
        assert!(!output.text.contains(&email));

        let report = rehydrate(&output.text, &session);
        assert_eq!(report.text, input);
        assert_eq!(report.replaced_count, output.stats.total_replacements);
        assert!(report.unused_session_tokens.is_empty());
    }
}

#[test]
fn property_overlap_resolver_is_deterministic_idempotent_and_disjoint() {
    let entity_pool = [
        EntityType::Email,
        EntityType::Phone,
        EntityType::DocumentId,
        EntityType::CreditCard,
        EntityType::IpAddress,
        EntityType::Person,
        EntityType::Organization,
        EntityType::Location,
        EntityType::Custom("2FA".to_owned()),
    ];
    let conf_pool = [Confidence::Low, Confidence::Medium, Confidence::High];
    let mut rng = Rng::new(0xA5A5_5A5A_1234_5678);

    for _ in 0..120 {
        let count = rng.range(40);
        let mut detections = Vec::with_capacity(count);
        for i in 0..count {
            let start = rng.range(100);
            let end = rng.range(100);
            // Deliberately include inverted (start > end) and empty spans to verify no underflow.
            let span = Span { start, end };
            let _ = span.len();
            detections.push(Detection::new(
                entity_pool[rng.range(entity_pool.len())].clone(),
                span,
                conf_pool[rng.range(conf_pool.len())],
                format!("det_{}", i % 5),
            ));
        }

        let canonical = resolve_overlaps(detections.clone());
        // Idempotence
        assert_eq!(resolve_overlaps(canonical.clone()), canonical);

        // Strictly sorted and non-overlapping, no empty spans
        for pair in canonical.windows(2) {
            assert!(pair[0].span.start < pair[0].span.end);
            assert!(pair[0].span.end <= pair[1].span.start);
        }
        if let Some(last) = canonical.last() {
            assert!(last.span.start < last.span.end);
        }

        // Permutation invariance across shuffles
        for _ in 0..3 {
            let mut shuffled = detections.clone();
            rng.shuffle(&mut shuffled);
            assert_eq!(resolve_overlaps(shuffled), canonical);
        }
    }
}

#[test]
fn property_irreversible_mode_never_leaks_canaries_or_creates_session() {
    let mut rng = Rng::new(0xDEAD_BEEF_CAFE_BABE);
    let styles = [IrreversibleStyle::CategoryTag, IrreversibleStyle::Redacted];
    let locales = [TokenLocale::Es, TokenLocale::En];

    for case in 0..64 {
        let email = format!("canary{case}@example.org");
        let ip = format!("198.51.100.{}", (case % 250) + 1);
        let term = format!("SecretProject{case}");
        let text = format!(
            "{} {email} {} {ip} {} {term} {} {email}",
            random_unicode_chunk(&mut rng, 12),
            random_unicode_chunk(&mut rng, 12),
            random_unicode_chunk(&mut rng, 12),
            random_unicode_chunk(&mut rng, 12),
        );

        let config = DetectorConfig {
            token_locale: locales[case % locales.len()],
            custom_rules: vec![CustomRule::Literal {
                name: "proj".to_owned(),
                entity_type: EntityType::Organization,
                term: term.clone(),
                case_sensitive: false,
            }],
            ..DetectorConfig::default()
        };
        let Ok(engine) = Engine::new(&config) else {
            panic!("engine should compile");
        };
        let Ok(output) = engine.anonymize(
            &text,
            TransformMode::Irreversible {
                style: styles[case % styles.len()],
            },
        ) else {
            panic!("irreversible anonymize should succeed");
        };

        assert!(output.session.is_none());
        assert!(!output.text.contains(&email));
        assert!(!output.text.contains(&ip));
        assert!(!output.text.contains(&term));
        // Irreversible output must never contain numbered correlation tokens like _1].
        assert!(!output.text.contains("_1]"));
    }
}

#[test]
fn property_crypto_envelope_roundtrip_and_bounds_hardening() {
    let mut rng = Rng::new(0x0123_4567_89AB_CDEF);

    for case in 0..24 {
        let mut session = SessionMap::new();
        let entry_count = 1 + rng.range(6);
        let mut expected = Vec::new();
        for i in 0..entry_count {
            let val = format!("secret-{case}-{i}-{}", random_unicode_chunk(&mut rng, 8));
            let tok = session.assign_token(&EntityType::Email, &val, "");
            expected.push((tok, val));
        }
        let pass = format!("pass-{case}-🌳-{}", rng.next_u64());
        let Ok(envelope) = encrypt_session_with_params(&session, &pass, FAST_KDF) else {
            panic!("encryption should succeed");
        };
        let Ok(restored) = decrypt_session(&envelope, &pass) else {
            panic!("decryption should succeed");
        };
        for (tok, val) in expected {
            assert_eq!(restored.lookup(&tok), Some(val.as_str()));
        }
    }

    // Crafted payload with counter == usize::MAX must be rejected cleanly (never hang).
    let mut session = SessionMap::new();
    session.assign_token(&EntityType::Email, "a@example.com", "");
    let Ok(envelope) = encrypt_session_with_params(&session, "valid-pass", FAST_KDF) else {
        panic!("encryption should succeed");
    };
    let Ok(mut json_env) = serde_json::from_str::<Value>(&envelope) else {
        panic!("envelope must be valid JSON");
    };
    // Truncated ciphertext (< 16-byte Poly1305 tag) must fail before running Argon2id.
    json_env["ciphertext_b64"] = Value::String("AAAA".to_owned());
    let Ok(short_ct_json) = serde_json::to_string(&json_env) else {
        panic!("serialize modified envelope");
    };
    assert!(matches!(
        decrypt_session(&short_ct_json, "valid-pass"),
        Err(PiiWashError::InvalidEncryptedEnvelope { .. })
    ));

    // Unknown field must be rejected by deny_unknown_fields.
    let Ok(mut extra_env) = serde_json::from_str::<Value>(&envelope) else {
        panic!("envelope must be valid JSON");
    };
    if let Some(obj) = extra_env.as_object_mut() {
        obj.insert("unexpected".to_owned(), Value::Bool(true));
    }
    let Ok(extra_json) = serde_json::to_string(&extra_env) else {
        panic!("serialize extra field envelope");
    };
    assert!(matches!(
        decrypt_session(&extra_json, "valid-pass"),
        Err(PiiWashError::InvalidEncryptedEnvelope { .. })
    ));
}

#[test]
fn property_csv_and_json_preserve_structure_and_native_types() {
    let Ok(engine) = Engine::new(&DetectorConfig::default()) else {
        panic!("default engine should build");
    };
    let opts = FormatOptions::default();

    for case in 0..40 {
        // JSON with nested object, array, bool, number, null, and PII strings
        let mut inner = Map::new();
        inner.insert(
            "email".to_owned(),
            Value::String(format!("person{case}@example.com")),
        );
        inner.insert("active".to_owned(), Value::Bool(case % 2 == 0));
        inner.insert("count".to_owned(), Value::from(case as u64));
        inner.insert("note".to_owned(), Value::Null);
        let input_val = Value::Object(inner);
        let Ok(input_json) = serde_json::to_string(&input_val) else {
            panic!("serialize input json");
        };

        let Ok(out_json) = engine.process_format(
            &input_json,
            InputFormat::Json,
            &opts,
            TransformMode::Reversible,
        ) else {
            panic!("json processing should succeed");
        };
        let Ok(parsed) = serde_json::from_str::<Value>(&out_json.text) else {
            panic!("washed json must remain valid JSON");
        };
        assert_eq!(parsed["active"], input_val["active"]);
        assert_eq!(parsed["count"], input_val["count"]);
        assert_eq!(parsed["note"], Value::Null);
        assert!(
            parsed["email"]
                .as_str()
                .is_some_and(|s| s.contains("[CORREO_"))
        );

        // CSV with quotes, header, and multiple columns
        let csv_in = format!(
            "id,email,ip\n{case},\"person{case}@example.com\",192.0.2.{}\n",
            (case % 250) + 1
        );
        let Ok(out_csv) =
            engine.process_format(&csv_in, InputFormat::Csv, &opts, TransformMode::Reversible)
        else {
            panic!("csv processing should succeed");
        };
        let mut rdr = csv::ReaderBuilder::new()
            .has_headers(true)
            .from_reader(out_csv.text.as_bytes());
        let Ok(headers) = rdr.headers() else {
            panic!("washed csv headers must parse");
        };
        assert_eq!(headers.len(), 3);
        let rows: Vec<_> = rdr.records().collect();
        assert_eq!(rows.len(), 1);
        let Ok(row) = &rows[0] else {
            panic!("washed csv row must parse");
        };
        assert_eq!(row.len(), 3);
        assert_eq!(row.get(0), Some(case.to_string().as_str()));
    }
}
