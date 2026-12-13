//! Command-line interface binary for PIIWash.

#![forbid(unsafe_code)]

mod cli;
mod commands;
mod error;
mod io_util;

use std::process::ExitCode;

use clap::Parser;

use crate::cli::{Cli, Command};

fn main() -> ExitCode {
    let cli = Cli::parse();

    let result = match &cli.command {
        Command::Wash(args) => commands::wash::run(args, cli.quiet),
        Command::Rehydrate(args) => commands::rehydrate::run(args, cli.quiet),
        Command::Inspect(args) => commands::inspect::run(args),
        Command::Rules(args) => commands::rules::run(args, cli.quiet),
    };

    match result {
        Ok(code) => code,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
