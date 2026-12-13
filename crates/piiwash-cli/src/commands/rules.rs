//! Handlers for `piiwash rules validate` and `piiwash rules export`.

use std::process::ExitCode;

use piiwash_core::RulePack;

use crate::cli::{RulesAction, RulesArgs};
use crate::error::CliResult;
use crate::io_util::{read_input, write_output};

/// Executes `piiwash rules <validate|export>`.
pub fn run(args: &RulesArgs, quiet: bool) -> CliResult<ExitCode> {
    match &args.action {
        RulesAction::Validate(validate_args) => {
            let raw = read_input(validate_args.input.as_deref())?;
            let pack = RulePack::from_json_str(&raw)?;
            if !quiet {
                println!(
                    "Valid rule pack '{}' (format={}, custom_rules={}).",
                    pack.name,
                    pack.format,
                    pack.detectors.custom_rules.len()
                );
            }
            Ok(ExitCode::SUCCESS)
        }
        RulesAction::Export(export_args) => {
            let cfg = export_args.detectors.to_detector_config()?;
            let pack = RulePack::from_detector_config(
                export_args.name.clone(),
                export_args.description.clone(),
                &cfg,
            )?;
            let json = pack.to_json_pretty()?;
            write_output(export_args.output.as_deref(), &format!("{json}\n"))?;
            if !quiet && let Some(path) = &export_args.output {
                eprintln!(
                    "Exported rule pack '{}' ({} custom rule(s)) to {}.",
                    pack.name,
                    pack.detectors.custom_rules.len(),
                    path.display()
                );
            }
            Ok(ExitCode::SUCCESS)
        }
    }
}
