//! fuin: encrypt files with a key derived from a BIP39 recovery phrase entered on your phone.

mod crypto;
mod server;

use std::fs::OpenOptions;
use std::io::{IsTerminal, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{ArgGroup, Parser};

use server::{Bind, Op};

#[derive(Parser)]
#[command(version, about, group(ArgGroup::new("mode").required(true).args(["encrypt", "decrypt"])))]
struct Cli {
    /// Encrypt FILE
    #[arg(short, long, requires = "id")]
    encrypt: bool,
    /// Decrypt FILE (binary or armored)
    #[arg(short, long)]
    decrypt: bool,
    /// Scope for the derived key, e.g. "gpg:D6CD970DC04287CE" (encrypt only)
    #[arg(long, conflicts_with = "decrypt")]
    id: Option<String>,
    /// Write base64 armored text instead of binary (encrypt only)
    #[arg(short, long, conflicts_with = "decrypt")]
    armor: bool,
    /// Write to this file (mode 0600) instead of stdout
    #[arg(short, long)]
    output: Option<PathBuf>,
    /// Serve on the LAN address instead of the Tailscale address
    #[arg(long, conflicts_with = "local")]
    lan: bool,
    /// Serve on 127.0.0.1 and open the page in this computer's browser
    #[arg(long)]
    local: bool,
    file: PathBuf,
}

fn write_output(path: Option<&PathBuf>, bytes: &[u8]) -> Result<(), String> {
    match path {
        Some(path) => OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(path)
            .and_then(|mut file| file.write_all(bytes))
            .map_err(|error| format!("writing {}: {error}", path.display())),
        None => std::io::stdout().write_all(bytes).map_err(|error| format!("writing output: {error}")),
    }
}

fn run(cli: Cli) -> Result<(), String> {
    let bind = match (cli.lan, cli.local) {
        (true, _) => Bind::Lan,
        (_, true) => Bind::Local,
        _ => Bind::Tailnet,
    };
    // Check before the session starts, so a mistake doesn't waste a phrase entry.
    if cli.encrypt && !cli.armor && cli.output.is_none() && std::io::stdout().is_terminal() {
        return Err("refusing to write binary to the terminal; use -o FILE or --armor".into());
    }
    let input = std::fs::read(&cli.file).map_err(|error| format!("reading {}: {error}", cli.file.display()))?;
    let output = if cli.encrypt {
        let id = cli.id.expect("clap requires --id with --encrypt");
        crypto::validate_id(&id)?;
        let key = server::receive_key(Op::Encrypt, &id, bind)?;
        let sealed = crypto::seal(&id, &key, &input);
        if cli.armor { crypto::armor(&sealed).into_bytes() } else { sealed }
    } else {
        let sealed = crypto::parse(&input)?;
        let opens = |key: &crypto::FileKey| crypto::open(&sealed, key).is_ok();
        let key = server::receive_key(Op::Decrypt { opens: &opens }, &sealed.id, bind)?;
        crypto::open(&sealed, &key)?
    };
    write_output(cli.output.as_ref(), &output)
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fuin: {error}");
            ExitCode::FAILURE
        }
    }
}
