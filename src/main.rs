//! fuin: encrypt files with a key derived from a BIP39 recovery phrase entered on your phone.

mod crypto;
mod server;

use std::io::Write;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{ArgGroup, Parser};

use server::{Bind, Op};

#[derive(Parser)]
#[command(version, about, group(ArgGroup::new("mode").required(true).args(["encrypt", "decrypt"])))]
struct Cli {
    /// Encrypt FILE and write the sealed text to stdout
    #[arg(short, long, requires = "id")]
    encrypt: bool,
    /// Decrypt a .fuin FILE and write the plaintext to stdout
    #[arg(short, long)]
    decrypt: bool,
    /// Scope for the derived key, e.g. "gpg:D6CD970DC04287CE" (encrypt only)
    #[arg(long, conflicts_with = "decrypt")]
    id: Option<String>,
    /// Serve on the LAN address instead of the Tailscale address
    #[arg(long, conflicts_with = "local")]
    lan: bool,
    /// Serve on 127.0.0.1 and open the page in this computer's browser
    #[arg(long)]
    local: bool,
    file: PathBuf,
}

fn run(cli: Cli) -> Result<(), String> {
    let bind = match (cli.lan, cli.local) {
        (true, _) => Bind::Lan,
        (_, true) => Bind::Local,
        _ => Bind::Tailnet,
    };
    let input = std::fs::read(&cli.file).map_err(|error| format!("reading {}: {error}", cli.file.display()))?;
    let output = if cli.encrypt {
        let id = cli.id.expect("clap requires --id with --encrypt");
        crypto::validate_id(&id)?;
        let key = server::receive_key(Op::Encrypt, &id, bind)?;
        crypto::seal(&id, &key, &input).into_bytes()
    } else {
        let text = String::from_utf8(input).map_err(|_| "not a fuin file")?;
        let sealed = crypto::parse(&text)?;
        let key = server::receive_key(Op::Decrypt { check: &sealed.check }, &sealed.id, bind)?;
        crypto::open(&sealed, &key)?
    };
    std::io::stdout().write_all(&output).map_err(|error| format!("writing output: {error}"))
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
