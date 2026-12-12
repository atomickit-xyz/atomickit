//! `atomickit`: Rust port of the TypeScript CLI (`packages/cli`). Same commands, options, output
//! and exit codes, except `scan`, which stays in the TypeScript CLI.

mod args;
mod commands;
mod context;

use std::process::ExitCode;

pub const VERSION: &str = "0.0.1";

fn banner() -> String {
    format!("atomickit v{VERSION} (independent, devnet only, pre-1.0: do not use keys that hold real value)")
}

fn help() -> String {
    format!(
        "{}

Usage: atomickit <command> [options]

Commands:
  profiles [--registry file]     List network profiles and what is confirmed
  doctor  [--profile id] [--rpc url] [--gateway url] [--registry file] [--json] [--write-profile file]
                                 Probe a network: chain ID, client, genesis, newl1_* methods, Gateway, PQ precompiles.
                                 --write-profile saves the probed values as a registry file
  registry sign <file> --key keystore | registry verify <file> --signer 0x..
                                 Sign or verify a profile registry (NEWL1_TRUSTED_SIGNERS enforces it on load)
  send    --key keystore --call to[:value[:data]]... [--gas n] [--profile id] [--rpc url] [--dry-run] [--wait]
                                 Build, sign and send a 0x76 batch (all calls succeed or none do)
  sim     --from 0x.. --call to[:value[:data]]... [--profile id] [--rpc url]
                                 Simulate each call with eth_call and estimate gas
  bundle  <file> [--profile id] [--rpc url] [--gateway url] [--track]
                                 Submit a JSON array of signed raw txs with newl1_sendBundle
  keys    --account 0x.. --key-id 0x.. [--profile id] [--rpc url]
                                 Read an access key with newl1_getKey
  keygen  [--scheme secp256k1|ml-dsa-44|slh-dsa-sha2-128s|slh-dsa-shake-128s] [--out file] [--insecure-plaintext]
                                 Generate a key; --out writes an encrypted keystore (password: prompt or NEWL1_PASSWORD)
  codec-probe --rpc url [--json] Check whether a node accepts our candidate 0x76 and PQ access-key encoding.
                                 Uses a fresh empty key: nothing can execute and no funds are needed
  limits                         Print 0x76 batch, Gateway bundle and PQ size/gas limits
  bundle-check <file>            Check a JSON array of signed raw txs against Gateway bundle limits

  scan is not in the Rust CLI: use the TypeScript CLI (npx @atomickit/newl1-cli scan ...)

Options:
  -h, --help     Show help
  -v, --version  Show version
",
        banner()
    )
}

fn run(argv: &[String]) -> Result<u8, String> {
    let Some((cmd, rest)) = argv.split_first() else {
        println!("{}", help());
        return Ok(0);
    };
    match cmd.as_str() {
        "-h" | "--help" | "help" => {
            println!("{}", help());
            Ok(0)
        }
        "-v" | "--version" => {
            println!("{VERSION}");
            Ok(0)
        }
        "profiles" => commands::profiles(rest),
        "doctor" => commands::doctor(rest),
        "registry" => commands::registry(rest),
        "send" => commands::send(rest),
        "sim" => commands::sim(rest),
        "bundle" => commands::bundle(rest),
        "keys" => commands::keys(rest),
        "keygen" => commands::keygen(rest),
        "codec-probe" => commands::codec_probe(rest),
        "limits" => commands::limits(),
        "bundle-check" => commands::bundle_check(rest),
        "scan" => {
            eprintln!("scan is not in the Rust CLI: use the TypeScript CLI (npx @atomickit/newl1-cli scan ...)");
            Ok(2)
        }
        other => {
            eprint!("Unknown command \"{other}\".\n\n{}", help());
            Ok(2)
        }
    }
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    match run(&argv) {
        Ok(code) => ExitCode::from(code),
        Err(msg) => {
            eprintln!("error: {msg}");
            ExitCode::from(1)
        }
    }
}
