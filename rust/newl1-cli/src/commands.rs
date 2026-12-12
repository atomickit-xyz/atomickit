//! The commands. Output and exit codes follow the TypeScript CLI (`packages/cli/src`).

use crate::args::{parse, Kind};
use crate::banner;
use crate::context::*;
use newl1::bundle::BundleResult;
use newl1::client::{NewL1Client, SendBatchOptions};
use newl1::codec_probe::{probe_codec, ProbeVerdict};
use newl1::keystore::{encrypt_keystore, KEYSTORE_SCHEMES};
use newl1::limits::{self, check_bundle, gas_with_margin, Severity};
use newl1::pq::PQ_TABLE;
use newl1::probe::{probe_network, CheckStatus};
use newl1::profiles::{make_registry, parse_registry};
use newl1::registry::{sign_registry, verify_registry, RegistryTrust};
use newl1::rpc::{quantity, quantity_u128, quantity_u64, rpc_call, to_hex};
use newl1::secp::Secp256k1Key;
use newl1::signer::public_id_for;
use newl1::tx::{
    build_batch, sign_batch_secp256k1, sign_batch_with_access_key, BatchCall, BatchFields, BatchTx, CODEC_STATUS,
};
use newl1::txflow::{get_access_key, track_bundle, wait_for_receipt};
use newl1::{Address, Bytes, Error, U256};
use serde_json::{json, Value};
use zeroize::Zeroizing;

type Res = Result<u8, String>;

pub fn profiles(args: &[String]) -> Res {
    let a = parse(args, &[("registry", Kind::Str)], false)?;
    for p in load_profiles(a.get("registry"))? {
        let (ok, missing) = p.is_usable();
        let status = |k: &str| p.status.get(k).cloned().unwrap_or_else(|| "?".into());
        println!("{}{}", p.id, if p.deprecated { " (deprecated)" } else { "" });
        println!("  chainId:  {} [{}]", p.chain_id.map_or("unknown".into(), |c| c.to_string()), status("chainId"));
        println!("  rpc:      {} [{}]", p.rpc_urls.first().map_or("unknown", String::as_str), status("rpcUrls"));
        println!("  gateway:  {}", p.gateway_url.as_deref().unwrap_or("unknown"));
        println!("  explorer: {}", p.explorer_url.as_deref().unwrap_or("unknown"));
        if !ok {
            println!("  not usable yet: missing {}", missing.join(", "));
        }
        for n in &p.notes {
            println!("  note: {n}");
        }
        println!();
    }
    Ok(0)
}

pub fn doctor(args: &[String]) -> Res {
    let a = parse(
        args,
        &[
            ("profile", Kind::Str),
            ("rpc", Kind::Str),
            ("gateway", Kind::Str),
            ("registry", Kind::Str),
            ("json", Kind::Bool),
            ("write-profile", Kind::Str),
        ],
        false,
    )?;
    let profile = resolve_profile(a.get("profile"), a.get("registry"), a.get("rpc"), a.get("gateway"))?;
    let report = probe_network(&profile, None);
    if let Some(out) = a.get("write-profile") {
        let c = &report.capabilities;
        let chain_id = c.chain_id.ok_or("cannot write a profile: the node did not answer eth_chainId")?;
        let mut probed = profile.clone();
        probed.chain_id = Some(chain_id);
        probed.genesis_hash = c.genesis_hash.clone();
        if let Some(u) = &report.rpc_url {
            probed.rpc_urls = vec![u.clone()];
        }
        probed.status.insert("chainId".into(), "confirmed".into());
        probed.status.insert("rpcUrls".into(), "confirmed".into());
        probed
            .status
            .insert("genesisHash".into(), if c.genesis_hash.is_some() { "confirmed" } else { "unknown" }.into());
        probed.notes.push(format!(
            "Probed {} ({}).",
            now_iso(),
            c.client_version.as_deref().unwrap_or("unknown client")
        ));
        let reg = make_registry(&[probed], now_iso()).map_err(msg)?;
        let body = serde_json::to_string_pretty(&reg).map_err(|e| e.to_string())? + "\n";
        std::fs::write(out, body).map_err(|e| format!("{out}: {e}"))?;
        eprintln!("profile written to {out}");
    }
    if a.flag("json") {
        println!("{}", serde_json::to_string_pretty(&report).map_err(|e| e.to_string())?);
    } else {
        println!("{}", banner());
        println!("profile: {}   rpc: {}\n", report.profile, report.rpc_url.as_deref().unwrap_or("-"));
        for c in &report.checks {
            let icon = match c.status {
                CheckStatus::Pass => "ok  ",
                CheckStatus::Warn => "warn",
                CheckStatus::Fail => "FAIL",
                CheckStatus::Skip => "skip",
            };
            println!("[{icon}] {:<28} {}", c.name, c.detail);
        }
        println!(
            "\n{}",
            if report.ok { "Ready (review warnings above)." } else { "Not ready: signing would be refused." }
        );
    }
    Ok(if report.ok { 0 } else { 1 })
}

pub fn registry(args: &[String]) -> Res {
    let usage = "usage: atomickit registry sign|verify <file>";
    let (sub, rest) = args.split_first().ok_or(usage)?;
    let a = parse(rest, &[("key", Kind::Str), ("signer", Kind::Multi), ("out", Kind::Str)], true)?;
    let file = a.positionals.first().ok_or(usage)?;
    let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let reg = parse_registry(serde_json::from_str(&text).map_err(|e| format!("{file}: {e}"))?).map_err(msg)?;
    match sub.as_str() {
        "sign" => {
            let key = a.get("key").ok_or("registry sign needs --key <secp256k1 keystore>")?;
            let k = load_key(key)?;
            if k.scheme != "secp256k1" {
                return Err("registry signing key must be secp256k1".into());
            }
            let signed =
                sign_registry(&reg, &Secp256k1Key::from_slice(k.secret.as_slice()).map_err(msg)?).map_err(msg)?;
            let out = a.get("out").unwrap_or(file);
            std::fs::write(out, serde_json::to_string_pretty(&signed).map_err(|e| e.to_string())? + "\n")
                .map_err(|e| format!("{out}: {e}"))?;
            println!("signed by {} -> {out}", signed.signature.as_ref().map_or("", |s| s.signer.as_str()));
            Ok(0)
        }
        "verify" => {
            let signers = a.all("signer");
            if signers.is_empty() {
                return Err("registry verify needs --signer 0x.. (one or more)".into());
            }
            let trusted: Vec<Address> = signers
                .iter()
                .map(|s| parse_address(s).ok_or(format!("bad --signer {s}")))
                .collect::<Result<_, _>>()?;
            match verify_registry(&reg, &trusted) {
                RegistryTrust::Ok { signer } => {
                    println!("ok: signed by trusted {}", signer.to_checksum(None));
                    Ok(0)
                }
                RegistryTrust::Rejected { reason } => {
                    println!("REJECTED: {reason}");
                    Ok(1)
                }
            }
        }
        _ => Err(usage.into()),
    }
}

/// Parse "to[:value[:data]]". Value in wei.
pub fn parse_call(s: &str) -> Result<BatchCall, String> {
    let mut parts = s.split(':');
    let (to, value, data) = (parts.next().unwrap_or(""), parts.next(), parts.next());
    let to = parse_address(to).ok_or(format!("bad call \"{s}\": expected to[:valueWei[:0xdata]]"))?;
    let value = match value.filter(|v| !v.is_empty()) {
        Some(v) if v.chars().all(|c| c.is_ascii_digit()) => {
            U256::from_str_radix(v, 10).map_err(|_| format!("bad value in \"{s}\""))?
        }
        Some(_) => return Err(format!("bad value in \"{s}\"")),
        None => U256::ZERO,
    };
    let data = match data.filter(|d| !d.is_empty()) {
        Some(d) => Bytes::from(parse_hex(d).ok_or(format!("bad data in \"{s}\""))?),
        None => Bytes::new(),
    };
    Ok(BatchCall { to: Some(to), value, data })
}

fn with_raw_to(calls: &[String]) -> Result<Vec<(String, BatchCall)>, String> {
    calls.iter().map(|c| Ok((c.split(':').next().unwrap_or("").to_string(), parse_call(c)?))).collect()
}

/// AA surcharges from the New L1 docs (approximate).
const SURCHARGE_KEYCHAIN: u64 = 3_000;

struct SimCall {
    /// As the user typed it (the TypeScript CLI prints it unchanged).
    to: String,
    gas: Option<u64>,
    error: Option<String>,
}

fn simulate(url: &str, from: Address, calls: &[(String, BatchCall)], extra: u64) -> (Vec<SimCall>, u64) {
    let mut per_call = Vec::new();
    let mut sum = 0u64;
    for (to, c) in calls {
        let to = to.clone();
        let req = json!({ "from": from, "to": c.to.unwrap_or_default(), "value": format!("0x{:x}", c.value), "data": to_hex(&c.data) });
        let r = rpc_call::<Value>(url, "eth_call", json!([req, "latest"]))
            .and_then(|_| rpc_call::<String>(url, "eth_estimateGas", json!([req])))
            .and_then(|g| quantity_u64(&g));
        match r {
            Ok(g) => {
                sum += g.saturating_sub(21_000);
                per_call.push(SimCall { to, gas: Some(g), error: None });
            }
            Err(e) => per_call.push(SimCall { to, gas: None, error: Some(msg(e)) }),
        }
    }
    (per_call, gas_with_margin(21_000 + sum + extra, 15))
}

fn rpc_of(p: &newl1::profiles::NetworkProfile) -> Result<String, String> {
    p.rpc_urls.first().cloned().ok_or_else(|| format!("no RPC for {}: pass --rpc", p.id))
}

pub fn sim(args: &[String]) -> Res {
    let a = parse(
        args,
        &[
            ("from", Kind::Str),
            ("call", Kind::Multi),
            ("profile", Kind::Str),
            ("rpc", Kind::Str),
            ("registry", Kind::Str),
        ],
        false,
    )?;
    let from = a.get("from").and_then(parse_address).ok_or("sim needs --from 0x..")?;
    let calls = a.all("call");
    if calls.is_empty() {
        return Err("sim needs at least one --call to[:value[:data]]".into());
    }
    let calls = with_raw_to(&calls)?;
    let profile = resolve_profile(a.get("profile"), a.get("registry"), a.get("rpc"), None)?;
    let (per_call, suggested) = simulate(&rpc_of(&profile)?, from, &calls, 0);
    for c in &per_call {
        match (&c.gas, &c.error) {
            (Some(g), _) => println!("ok   {}  gas {g}", c.to),
            (None, e) => println!("FAIL {}  {}", c.to, e.as_deref().unwrap_or("")),
        }
    }
    println!("suggested 0x76 gas limit: {suggested} (estimate; New L1 charges the declared limit)");
    Ok(if per_call.iter().all(|c| c.gas.is_some()) { 0 } else { 1 })
}

enum Signer {
    Root(Secp256k1Key),
    AccessKey(Address, Secp256k1Key),
    #[cfg(feature = "pq")]
    Pq(Address, newl1::pq_account::PqAccessKey),
}

impl Signer {
    fn sign(&self, tx: &BatchTx) -> Result<Vec<u8>, Error> {
        match self {
            Signer::Root(k) => sign_batch_secp256k1(tx, k),
            Signer::AccessKey(account, k) => sign_batch_with_access_key(tx, *account, k),
            #[cfg(feature = "pq")]
            Signer::Pq(account, k) => newl1::pq_account::sign_batch_with_pq_access_key(tx, *account, k),
        }
    }
}

pub fn send(args: &[String]) -> Res {
    let a = parse(
        args,
        &[
            ("key", Kind::Str),
            ("access-key", Kind::Str),
            ("account", Kind::Str),
            ("call", Kind::Multi),
            ("gas", Kind::Str),
            ("profile", Kind::Str),
            ("rpc", Kind::Str),
            ("registry", Kind::Str),
            ("valid-for", Kind::Str),
            ("dry-run", Kind::Bool),
            ("wait", Kind::Bool),
        ],
        false,
    )?;
    let calls = a.all("call");
    if calls.is_empty() {
        return Err("send needs at least one --call to[:value[:data]]".into());
    }
    let sim_calls = with_raw_to(&calls)?;
    let calls: Vec<BatchCall> = sim_calls.iter().map(|(_, c)| c.clone()).collect();
    let profile = resolve_profile(a.get("profile"), a.get("registry"), a.get("rpc"), None)?;
    let url = rpc_of(&profile)?;

    let (from, signer, extra) = if let Some(path) = a.get("key") {
        let k = load_key(path)?;
        if k.scheme != "secp256k1" {
            return Err("--key must be a secp256k1 root key; use --access-key for access keys".into());
        }
        let key = Secp256k1Key::from_slice(k.secret.as_slice()).map_err(msg)?;
        (key.address(), Signer::Root(key), 0)
    } else if let Some(path) = a.get("access-key") {
        let account = a
            .get("account")
            .and_then(parse_address)
            .ok_or("--access-key needs --account 0x.. (the account it signs for)")?;
        let k = load_key(path)?;
        let signer = match k.scheme.as_str() {
            "secp256k1" => Signer::AccessKey(account, Secp256k1Key::from_slice(k.secret.as_slice()).map_err(msg)?),
            #[cfg(feature = "pq")]
            "slh-dsa-shake-128s" => {
                eprintln!("warning: PQ access-key signing is an unverified candidate format");
                Signer::Pq(account, newl1::pq_account::PqAccessKey::from_master_seed(&k.secret).map_err(msg)?)
            }
            other => return Err(format!("access key scheme {other} is not supported for New L1 signing")),
        };
        (account, signer, SURCHARGE_KEYCHAIN)
    } else {
        return Err("send needs --key <root keystore> or --access-key <keystore> --account 0x..".into());
    };

    let gas = match a.get("gas") {
        Some(g) => g.parse::<u64>().map_err(|_| format!("bad --gas {g}"))?,
        None => {
            let (per_call, suggested) = simulate(&url, from, &sim_calls, extra);
            let failed: Vec<String> = per_call
                .iter()
                .filter(|c| c.gas.is_none())
                .map(|c| format!("{}: {}", c.to, c.error.as_deref().unwrap_or("")))
                .collect();
            if !failed.is_empty() {
                return Err(format!("simulation failed: {}", failed.join("; ")));
            }
            suggested
        }
    };
    let valid_before = match a.get("valid-for") {
        Some(v) => Some(now_secs() + v.parse::<u64>().map_err(|_| format!("bad --valid-for {v}"))?),
        None => None,
    };

    if a.flag("dry-run") {
        let chain_id = match profile.chain_id {
            Some(c) => c,
            None => quantity_u64(&rpc_call::<String>(&url, "eth_chainId", json!([])).map_err(msg)?).map_err(msg)?,
        };
        let nonce =
            quantity_u64(&rpc_call::<String>(&url, "eth_getTransactionCount", json!([from, "latest"])).map_err(msg)?)
                .map_err(msg)?;
        let gp = quantity_u128(&rpc_call::<String>(&url, "eth_gasPrice", json!([])).map_err(msg)?).map_err(msg)?;
        let tx = build_batch(BatchFields {
            chain_id,
            nonce,
            calls: calls.clone(),
            gas,
            max_priority_fee_per_gas: gp,
            max_fee_per_gas: gp.saturating_mul(2),
            valid_before,
            ..Default::default()
        })
        .map_err(msg)?;
        let raw = signer.sign(&tx).map_err(msg)?;
        println!("{}", banner());
        println!(
            "from {}  nonce {nonce}  gas {gas}  calls {}  size {} B",
            from.to_checksum(None),
            calls.len(),
            raw.len()
        );
        println!("{}", to_hex(&raw));
        println!("dry run: not sent");
        return Ok(0);
    }

    let client = NewL1Client::new(profile.clone(), None);
    let hash = client
        .send_batch(calls, SendBatchOptions { from, gas, valid_before, ..Default::default() }, |tx| signer.sign(tx))
        .map_err(msg)?;
    println!("sent {hash}");
    if let Some(e) = &profile.explorer_url {
        println!("{}/tx/{hash}", e.trim_end_matches('/'));
    }
    if a.flag("wait") {
        let r = wait_for_receipt(&url, &hash, None).map_err(msg)?;
        println!(
            "status {}  block {}  gasUsed {}",
            if r.success() { "success (all calls)" } else { "reverted (no call took effect)" },
            quantity(&r.block_number).map_err(msg)?,
            quantity(&r.gas_used).map_err(msg)?
        );
        return Ok(if r.success() { 0 } else { 1 });
    }
    Ok(0)
}

fn read_signed_txs(file: &str) -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let txs: Value = serde_json::from_str(&text).map_err(|e| format!("{file}: {e}"))?;
    txs.as_array()
        .filter(|a| a.iter().all(|t| t.as_str().is_some_and(|s| s.starts_with("0x"))))
        .map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect())
        .ok_or_else(|| "file must be a JSON array of 0x-prefixed signed txs".into())
}

pub fn bundle(args: &[String]) -> Res {
    let a = parse(
        args,
        &[
            ("profile", Kind::Str),
            ("rpc", Kind::Str),
            ("gateway", Kind::Str),
            ("registry", Kind::Str),
            ("track", Kind::Bool),
        ],
        true,
    )?;
    let file = a.positionals.first().ok_or("usage: atomickit bundle <signed-txs.json>")?;
    let txs = read_signed_txs(file)?;
    let profile = resolve_profile(a.get("profile"), a.get("registry"), a.get("rpc"), a.get("gateway"))?;
    let client = NewL1Client::new(profile, None);
    let res: BundleResult = client.send_bundle(&txs, None).map_err(msg)?;
    println!("submitted via {} ({}); guarantee: {}", res.submission_path.as_str(), res.submitted_to, res.guarantee);
    println!("response: {}", res.raw);
    for w in &res.warnings {
        println!("note: {}", w.message);
    }
    if a.flag("track") {
        let raws = txs.iter().map(|t| parse_hex(t).ok_or(format!("bad tx hex {t}"))).collect::<Result<Vec<_>, _>>()?;
        let url = client.rpc_url.clone().ok_or("no RPC URL to track receipts")?;
        let t = track_bundle(&url, &raws, None).map_err(msg)?;
        for x in &t.txs {
            let at = x.block_number.map_or(String::new(), |b| format!("  block {b} index {}", x.index.unwrap_or(0)));
            println!("{:<8} {}{at}", x.status.as_str(), x.hash);
        }
        let contiguous = t.contiguous.map_or("null".to_string(), |c| c.to_string());
        println!("contiguous: {contiguous}  mixed outcome: {}  expired: {}", t.mixed_outcome, t.expired);
    }
    Ok(0)
}

pub fn keys(args: &[String]) -> Res {
    let a = parse(
        args,
        &[
            ("account", Kind::Str),
            ("key-id", Kind::Str),
            ("profile", Kind::Str),
            ("rpc", Kind::Str),
            ("registry", Kind::Str),
            ("json", Kind::Bool),
        ],
        false,
    )?;
    let need = "keys needs --account 0x.. --key-id 0x..";
    let account = a.get("account").and_then(parse_address).ok_or(need)?;
    let key_id = a.get("key-id").and_then(parse_address).ok_or(need)?;
    let profile = resolve_profile(a.get("profile"), a.get("registry"), a.get("rpc"), None)?;
    let k = get_access_key(&rpc_of(&profile)?, account, key_id, "latest").map_err(msg)?;
    if a.flag("json") {
        let mut v = serde_json::to_value(&k).map_err(|e| e.to_string())?;
        for f in ["expiry", "spendLimit", "spendPeriod", "spent"] {
            let n: U256 = serde_json::from_value(v[f].clone()).map_err(|e| e.to_string())?;
            v[f] = json!(n.to_string());
        }
        println!("{}", serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?);
    } else if !k.registered {
        println!("not registered");
    } else {
        let never = k.expiry.is_zero() || k.expiry == U256::from(u64::MAX);
        let expiry = if never {
            "never".to_string()
        } else {
            iso8601(u128::try_from(k.expiry).unwrap_or(u128::MAX / 1000).saturating_mul(1000))
        };
        println!(
            "{}{}{}  expiry {expiry}  scoped {}  spend {}/{} per {}s",
            k.sig_type,
            if k.is_admin { " admin" } else { "" },
            if k.is_revoked { " REVOKED" } else { "" },
            k.scoped,
            k.spent,
            k.spend_limit,
            k.spend_period
        );
    }
    Ok(0)
}

pub fn keygen(args: &[String]) -> Res {
    let a = parse(args, &[("scheme", Kind::Str), ("out", Kind::Str), ("insecure-plaintext", Kind::Bool)], false)?;
    let scheme = a.get("scheme").unwrap_or("ml-dsa-44");
    if !KEYSTORE_SCHEMES.contains(&scheme) {
        return Err(format!("--scheme must be one of {}", KEYSTORE_SCHEMES.join(", ")));
    }
    let seed = Zeroizing::new(newl1::random_32().map_err(msg)?);
    let public_id = public_id_for(scheme, &seed).map_err(msg)?;
    println!("{}", banner());
    println!("scheme:      {scheme}");
    if scheme == "secp256k1" {
        println!("address:     {public_id}");
    } else {
        let t = PQ_TABLE.iter().find(|t| t.0 == scheme).expect("scheme is in PQ_TABLE");
        println!("public key:  {} B  {}...", (public_id.len() - 2) / 2, &public_id[..public_id.len().min(34)]);
        let gas = if t.5 > 0 { format!(", verify gas {} (BEP-736 draft)", t.5) } else { String::new() };
        println!("signature:   {} B{gas}", t.4);
    }
    let Some(out) = a.get("out") else {
        println!("key not saved (pass --out <file> to keep it).");
        return Ok(0);
    };
    if a.flag("insecure-plaintext") {
        let body = json!({ "version": 1, "scheme": scheme, "seed": newl1_hex(seed.as_slice()), "publicKey": public_id, "warning": "UNENCRYPTED devnet seed" });
        write_private(out, &(serde_json::to_string_pretty(&body).map_err(|e| e.to_string())? + "\n"))?;
        println!("UNENCRYPTED seed written to {out} (mode 600). Do not commit it.");
    } else {
        let password = get_password("New keystore password: ", true)?;
        let ks = encrypt_keystore(&seed, &password, scheme, &public_id, None).map_err(msg)?;
        write_private(out, &(serde_json::to_string_pretty(&ks).map_err(|e| e.to_string())? + "\n"))?;
        println!("encrypted keystore written to {out} (scrypt + AES-256-GCM, mode 600).");
    }
    Ok(0)
}

fn newl1_hex(b: &[u8]) -> String {
    to_hex(b)[2..].to_string()
}

pub fn codec_probe(args: &[String]) -> Res {
    let a = parse(args, &[("rpc", Kind::Str), ("json", Kind::Bool)], false)?;
    let rpc = a.get("rpc").ok_or("codec-probe needs --rpc <url>")?;
    let results = probe_codec(rpc).map_err(msg)?;
    if a.flag("json") {
        println!("{}", serde_json::to_string_pretty(&results).map_err(|e| e.to_string())?);
    } else {
        println!("{}", banner());
        println!("codec: {CODEC_STATUS}   rpc: {rpc}\n");
        for r in &results {
            println!("[{}] {}", r.verdict.as_str(), r.variant);
            println!("  {}", r.explanation);
            println!("  node said: {}", r.node_message);
        }
    }
    let bad = results.iter().any(|r| {
        r.verdict == ProbeVerdict::FormatRejected
            || (r.variant == "self-sponsored" && r.verdict != ProbeVerdict::HashConfirmed)
    });
    Ok(u8::from(bad))
}

pub fn limits() -> Res {
    println!("0x76 native batch (confirmed)");
    println!(
        "  calls {}-{}, max {} B, gas cap {}, nonce_key {}",
        limits::MIN_CALLS,
        limits::MAX_CALLS,
        limits::MAX_BYTES,
        limits::GAS_CAP,
        limits::NONCE_KEY
    );
    println!("Gateway bundle (docs PR #983, unmerged)");
    println!(
        "  max {} txs, {} declared gas, {} B, expires after {}s",
        limits::BUNDLE_MAX_TXS,
        limits::BUNDLE_MAX_DECLARED_GAS,
        limits::BUNDLE_MAX_BYTES,
        limits::BUNDLE_EXPIRY_SECONDS
    );
    println!("  ordering is contiguous; execution is NOT all-or-nothing");
    println!("Signature schemes (sizes and verify gas, with the source of each row)");
    for (name, _, pk, _, sig, gas) in PQ_TABLE {
        let verify = if gas > 0 { format!("{gas} gas") } else { "-".to_string() };
        // Only the two BEP-736 schemes have precompiles; keep in step with schemeSource() in the TS CLI.
        let source = match name {
            "secp256k1" => "ecrecover",
            "slh-dsa-shake-128s" => "New L1 candidate (unconfirmed), no precompile",
            _ => "BEP-736 draft",
        };
        println!("  {name:<18} pk {pk:>5} B  sig {sig:>5} B  verify {verify:<9}  {source}");
    }
    Ok(0)
}

pub fn bundle_check(args: &[String]) -> Res {
    let file = args.first().ok_or("usage: atomickit bundle-check <file.json>")?;
    let text = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let txs: Value = serde_json::from_str(&text).map_err(|e| format!("{file}: {e}"))?;
    let txs: Vec<String> = txs
        .as_array()
        .filter(|a| a.iter().all(Value::is_string))
        .map(|a| a.iter().filter_map(|t| t.as_str().map(str::to_string)).collect())
        .ok_or("file must be a JSON array of 0x-prefixed signed txs")?;
    let issues = check_bundle(&txs, None);
    for i in &issues {
        let sev = if i.severity == Severity::Error { "error" } else { "warning" };
        println!("[{sev}] {}: {}", i.code, i.message);
    }
    Ok(u8::from(issues.iter().any(|i| i.severity == Severity::Error)))
}
