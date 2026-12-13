//! Handler for `piiwash inspect` (non-destructive, zero-PII-leak audit).

use std::collections::BTreeMap;
use std::process::ExitCode;

use piiwash_core::{Detection, Engine};
use serde::Serialize;

use crate::cli::InspectArgs;
use crate::error::{CliError, CliResult};
use crate::io_util::read_input;

/// Exit code returned when `--fail-on-pii` is enabled and PII is detected.
pub const EXIT_CODE_PII_FOUND: u8 = 2;

#[derive(Serialize)]
struct InspectReport {
    total_detections: usize,
    counts_by_type: BTreeMap<String, usize>,
    detections: Vec<Detection>,
}

/// Executes the `inspect` subcommand without modifying input or printing raw PII.
pub fn run(args: &InspectArgs) -> CliResult<ExitCode> {
    let detector_config = args.detectors.to_detector_config()?;
    let input = read_input(args.input.as_deref())?;
    let engine = Engine::new(&detector_config)?;
    let detections = engine.analyze(&input);

    let mut counts_by_type = BTreeMap::new();
    for det in &detections {
        let key = det
            .entity_type
            .token_prefix_for(detector_config.token_locale)
            .into_owned();
        *counts_by_type.entry(key).or_insert(0) += 1;
    }

    let total = detections.len();

    if args.json {
        let report = InspectReport {
            total_detections: total,
            counts_by_type,
            detections,
        };
        let rendered = serde_json::to_string_pretty(&report).map_err(|_| CliError::JsonOutput)?;
        println!("{rendered}");
    } else if total == 0 {
        println!("No PII patterns detected (heuristic check — review manually before sharing).");
    } else {
        println!("Detected {total} potential PII match(es) (raw values intentionally omitted):");
        for (kind, count) in &counts_by_type {
            println!("  - {kind}: {count}");
        }
        println!("\nLocations (UTF-8 byte spans):");
        for det in &detections {
            println!(
                "  [{}..{}] {} (confidence={:?}, detector={})",
                det.span.start,
                det.span.end,
                det.entity_type
                    .token_prefix_for(detector_config.token_locale),
                det.confidence,
                det.detector_id
            );
        }
    }

    if args.fail_on_pii && total > 0 {
        Ok(ExitCode::from(EXIT_CODE_PII_FOUND))
    } else {
        Ok(ExitCode::SUCCESS)
    }
}
