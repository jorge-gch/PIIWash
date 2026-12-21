//! Safe file, stdio, and passphrase I/O helpers for `piiwash-cli`.

use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;

use zeroize::Zeroizing;

use crate::error::{CliError, CliResult};

/// Environment variable consulted when `--passphrase-file` is omitted and stdin is non-interactive.
pub const PASSPHRASE_ENV_VAR: &str = "PIIWASH_PASSPHRASE";

/// Reads UTF-8 text from `path`, or from `stdin` when `path` is `None`.
pub fn read_input(path: Option<&Path>) -> CliResult<String> {
    match path {
        Some(p) => fs::read_to_string(p).map_err(|source| CliError::Io {
            context: "reading input file",
            source,
        }),
        None => {
            let mut buf = String::new();
            io::stdin()
                .read_to_string(&mut buf)
                .map_err(|source| CliError::Io {
                    context: "reading stdin",
                    source,
                })?;
            Ok(buf)
        }
    }
}

/// Writes `content` to `path`, or to `stdout` when `path` is `None`.
pub fn write_output(path: Option<&Path>, content: &str) -> CliResult<()> {
    match path {
        Some(p) => fs::write(p, content).map_err(|source| CliError::Io {
            context: "writing output file",
            source,
        }),
        None => {
            let mut stdout = io::stdout().lock();
            stdout
                .write_all(content.as_bytes())
                .map_err(|source| CliError::Io {
                    context: "writing stdout",
                    source,
                })?;
            stdout.flush().map_err(|source| CliError::Io {
                context: "flushing stdout",
                source,
            })
        }
    }
}

/// Writes an encrypted session map file with restrictive owner-only permissions (`0600` on Unix).
pub fn write_secret_file(path: &Path, content: &str) -> CliResult<()> {
    let mut opts = OpenOptions::new();
    opts.write(true).create(true).truncate(true);

    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    let mut file = opts.open(path).map_err(|source| CliError::Io {
        context: "creating encrypted session map file",
        source,
    })?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        file.set_permissions(perms).map_err(|source| CliError::Io {
            context: "setting permissions on session map file",
            source,
        })?;
    }

    file.write_all(content.as_bytes())
        .map_err(|source| CliError::Io {
            context: "writing encrypted session map file",
            source,
        })?;

    Ok(())
}

/// Obtains a non-empty passphrase without exposing it in CLI arguments.
///
/// Resolution order:
/// 1. `--passphrase-file <path>` (trims trailing `\r`/`\n`).
/// 2. Environment variable `PIIWASH_PASSPHRASE`.
/// 3. Interactive no-echo TTY prompt via `rpassword` (with confirmation when `confirm == true`).
pub fn read_passphrase(
    passphrase_file: Option<&Path>,
    confirm: bool,
) -> CliResult<Zeroizing<String>> {
    if let Some(path) = passphrase_file {
        let mut raw = Zeroizing::new(fs::read_to_string(path).map_err(|source| CliError::Io {
            context: "reading passphrase file",
            source,
        })?);
        while raw.ends_with(['\r', '\n']) {
            raw.pop();
        }
        if raw.is_empty() {
            return Err(CliError::Passphrase("passphrase file is empty".to_owned()));
        }
        return Ok(raw);
    }

    if let Ok(env_val) = std::env::var(PASSPHRASE_ENV_VAR) {
        let mut env_zero = Zeroizing::new(env_val);
        while env_zero.ends_with(['\r', '\n']) {
            env_zero.pop();
        }
        if env_zero.is_empty() {
            return Err(CliError::Passphrase(format!(
                "{PASSPHRASE_ENV_VAR} is set but empty"
            )));
        }
        return Ok(env_zero);
    }

    let first = Zeroizing::new(
        rpassword::prompt_password("Passphrase for session map: ").map_err(|source| {
            CliError::Io {
                context: "reading passphrase from terminal",
                source,
            }
        })?,
    );

    if first.is_empty() {
        return Err(CliError::Passphrase(
            "passphrase must not be empty".to_owned(),
        ));
    }

    if confirm {
        let second = Zeroizing::new(rpassword::prompt_password("Confirm passphrase: ").map_err(
            |source| CliError::Io {
                context: "confirming passphrase from terminal",
                source,
            },
        )?);
        if *first != *second {
            return Err(CliError::Passphrase("passphrases do not match".to_owned()));
        }
    }

    Ok(first)
}
