//! Handler for `piiwash wash` (alias: `anonymize`).

use std::process::ExitCode;

use piiwash_core::{Engine, encrypt_session};
use zeroize::Zeroizing;

use crate::cli::WashArgs;
use crate::error::CliResult;
use crate::io_util::{read_input, read_passphrase, write_output, write_secret_file};

/// Executes the `wash` subcommand.
pub fn run(args: &WashArgs, quiet: bool) -> CliResult<ExitCode> {
    let detector_config = args.detectors.to_detector_config()?;
    let format_options = args.to_format_options()?;
    let format = args.format.resolve(args.input.as_deref());
    let mode = args.transform_mode();

    let input = Zeroizing::new(read_input(args.input.as_deref())?);
    let engine = Engine::new(&detector_config)?;
    let output = engine.process_format(&input, format, &format_options, mode)?;

    if let Some(map_path) = &args.map_out
        && let Some(session) = &output.session
    {
        let passphrase = read_passphrase(args.passphrase_file.as_deref(), true)?;
        let encrypted = encrypt_session(session, &passphrase)?;
        write_secret_file(map_path, &encrypted)?;
    }

    write_output(args.output.as_deref(), &output.text)?;

    if !quiet {
        for warning in &output.warnings {
            eprintln!("warning: {warning}");
        }
        eprintln!(
            "piiwash: replaced {} occurrence(s) across {} unique entit(ies) [format={format:?}, mode={}]",
            output.stats.total_replacements,
            output.stats.unique_entities,
            if args.irreversible {
                "irreversible"
            } else {
                "reversible"
            }
        );
        if !output.stats.counts_by_type.is_empty() {
            let breakdown: Vec<String> = output
                .stats
                .counts_by_type
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect();
            eprintln!("piiwash: breakdown: {}", breakdown.join(", "));
        }
        if !args.irreversible && args.map_out.is_none() && output.stats.total_replacements > 0 {
            eprintln!(
                "piiwash: note: no --map-out specified; pass --map-out <file> to save an encrypted map for later rehydration."
            );
        }
    }

    Ok(ExitCode::SUCCESS)
}
