//! Handler for `piiwash rehydrate`.

use std::fs;
use std::process::ExitCode;

use piiwash_core::{decrypt_session, rehydrate};
use zeroize::Zeroize;

use crate::cli::RehydrateArgs;
use crate::error::{CliError, CliResult};
use crate::io_util::{read_input, read_passphrase, write_output};

/// Executes the `rehydrate` subcommand.
pub fn run(args: &RehydrateArgs, quiet: bool) -> CliResult<ExitCode> {
    let envelope = fs::read_to_string(&args.map).map_err(|source| CliError::Io {
        context: "reading encrypted session map file",
        source,
    })?;
    let passphrase = read_passphrase(args.passphrase_file.as_deref(), false)?;
    let session = decrypt_session(&envelope, &passphrase)?;

    let input = read_input(args.input.as_deref())?;
    let mut report = rehydrate(&input, &session);

    let write_res = write_output(args.output.as_deref(), &report.text);
    report.text.zeroize();
    write_res?;

    if !quiet {
        eprintln!(
            "piiwash: rehydrated {} token occurrence(s)",
            report.replaced_count
        );
        if !report.unknown_tokens.is_empty() {
            eprintln!(
                "piiwash: warning: unknown token(s) left untouched: {}",
                report.unknown_tokens.join(", ")
            );
        }
        if !report.unused_session_tokens.is_empty() {
            eprintln!(
                "piiwash: note: session token(s) not present in input: {}",
                report.unused_session_tokens.join(", ")
            );
        }
    }

    Ok(ExitCode::SUCCESS)
}
