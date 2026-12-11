//! `doctor`: probe a network profile before signing. Port of `packages/sdk/src/probe.ts`.

use crate::profiles::NetworkProfile;
use crate::rpc::{quantity_u64, rpc_call, rpc_call_with_timeout};
use crate::Error;
use indexmap::IndexMap;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckStatus {
    Pass,
    Warn,
    Fail,
    Skip,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Check {
    pub name: String,
    pub status: CheckStatus,
    pub detail: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub chain_id: Option<u64>,
    pub client_version: Option<String>,
    pub genesis_hash: Option<String>,
    pub newl1_methods: IndexMap<String, bool>,
    pub gateway_reachable: Option<bool>,
    /// `unsupported`, `unknown` or `supported`.
    pub pq_signing: String,
    /// Scheme → active precompile address, or `None` when no candidate answered.
    pub pq_precompiles: IndexMap<String, Option<String>>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DoctorReport {
    pub profile: String,
    pub rpc_url: Option<String>,
    pub checks: Vec<Check>,
    pub capabilities: Capabilities,
    /// False if any check failed. Signing must be refused when false.
    pub ok: bool,
}

/// New L1 methods, probed with empty params: "method not found" (-32601) means absent.
pub const NEWL1_METHODS: [&str; 3] = ["newl1_sendBundle", "newl1_getKey", "newl1_subscribe"];

/// Same rule as the TypeScript SDK: any JSON-RPC answer other than "not found" means the method exists.
pub fn method_exists(url: &str, method: &str) -> bool {
    match rpc_call_with_timeout::<Value>(url, method, json!([]), Duration::from_secs(5)) {
        Ok(_) => true,
        Err(Error::Rpc(e)) => {
            let m = e.message.to_lowercase();
            e.code != -32601 && !["not found", "does not exist", "not available"].iter().any(|p| m.contains(p))
        }
        Err(_) => false,
    }
}

#[cfg(feature = "pq")]
fn is_true_word(out: &str) -> bool {
    out.strip_prefix("0x").is_some_and(|h| !h.is_empty() && h.trim_start_matches('0') == "1")
}

/// BEP-736 input for a fixed public test key and digest (not a secret).
#[cfg(feature = "pq")]
pub fn known_answer_input(scheme: crate::pq::PqScheme) -> Result<String, Error> {
    use crate::pq::{encode_precompile_input, MlDsa44KeyPair, PqScheme, SlhDsaKeyPair};
    let seed = [7u8; 32];
    let digest = [0xabu8; 32];
    let (pk, sig) = match scheme {
        PqScheme::MlDsa44 => {
            let k = MlDsa44KeyPair::from_master_seed(&seed);
            let sig = k.sign_deterministic(&digest)?;
            (k.public_key, sig)
        }
        s => {
            let k = SlhDsaKeyPair::from_master_seed(s, &seed)?;
            let sig = k.sign_deterministic(&digest)?;
            (k.public_key.clone(), sig)
        }
    };
    Ok(crate::rpc::to_hex(encode_precompile_input(&pk, &digest, &sig)))
}

/// Probe a profile: chain ID match, client version, genesis (reset detection), New L1
/// methods, Gateway reachability and BSC PQ precompiles. `rpc_url` overrides the profile's first URL.
pub fn probe_network(profile: &NetworkProfile, rpc_url: Option<&str>) -> DoctorReport {
    let mut checks = Vec::new();
    let mut caps = Capabilities { pq_signing: "unknown".into(), ..Default::default() };
    let url = rpc_url.map(str::to_string).or_else(|| profile.rpc_urls.first().cloned());
    let mut check = |name: &str, status, detail: String| checks.push(Check { name: name.into(), status, detail });

    if profile.deprecated {
        let note = profile.notes.first().map(String::as_str).unwrap_or("");
        check("profile", CheckStatus::Warn, format!("{} is deprecated. {note}", profile.name));
    }
    let done = |checks: Vec<Check>, caps, url| DoctorReport {
        profile: profile.id.clone(),
        rpc_url: url,
        ok: !checks.iter().any(|c| c.status == CheckStatus::Fail),
        checks,
        capabilities: caps,
    };
    let Some(u) = url.clone() else {
        check(
            "rpc",
            CheckStatus::Fail,
            format!("No RPC URL for {} (not published yet). Pass --rpc <url>.", profile.id),
        );
        return done(checks, caps, url);
    };

    match rpc_call::<String>(&u, "eth_chainId", json!([])).and_then(|h| quantity_u64(&h)) {
        Ok(id) => {
            caps.chain_id = Some(id);
            match profile.chain_id {
                None => check(
                    "chainId",
                    CheckStatus::Warn,
                    format!("Node reports {id}; profile has no pinned chain ID. Pin it before signing."),
                ),
                Some(p) if p != id => {
                    check("chainId", CheckStatus::Fail, format!("Mismatch: profile {p}, node {id}. Refusing to sign."))
                }
                Some(_) => check("chainId", CheckStatus::Pass, id.to_string()),
            }
        }
        Err(e) => {
            check("rpc", CheckStatus::Fail, format!("eth_chainId failed: {e}"));
            return done(checks, caps, url);
        }
    }

    match rpc_call::<String>(&u, "web3_clientVersion", json!([])) {
        Ok(v) => {
            check("clientVersion", CheckStatus::Pass, v.clone());
            caps.client_version = Some(v);
        }
        Err(_) => check("clientVersion", CheckStatus::Warn, "web3_clientVersion not available".into()),
    }

    match rpc_call::<Option<Value>>(&u, "eth_getBlockByNumber", json!(["0x0", false])) {
        Ok(block) => {
            caps.genesis_hash = block.as_ref().and_then(|b| b.get("hash")).and_then(Value::as_str).map(str::to_string);
            match (&profile.genesis_hash, &caps.genesis_hash) {
                (Some(want), Some(got)) if !want.eq_ignore_ascii_case(got) => check(
                    "genesis",
                    CheckStatus::Fail,
                    format!("Genesis changed ({got}); the devnet was reset. Update the profile."),
                ),
                (want, got) => check(
                    "genesis",
                    if want.is_some() { CheckStatus::Pass } else { CheckStatus::Warn },
                    got.clone().unwrap_or_else(|| "unknown".into()),
                ),
            }
        }
        Err(_) => check("genesis", CheckStatus::Warn, "could not read block 0".into()),
    }

    if profile.is_newl1() {
        for m in NEWL1_METHODS {
            caps.newl1_methods.insert(m.to_string(), method_exists(&u, m));
        }
        let present: Vec<&str> = NEWL1_METHODS.into_iter().filter(|m| caps.newl1_methods[*m]).collect();
        if present.is_empty() {
            check("newl1 methods", CheckStatus::Warn, "none detected".into());
        } else {
            check("newl1 methods", CheckStatus::Pass, present.join(", "));
        }
        match &profile.gateway_url {
            Some(g) => {
                let reachable = method_exists(g, "newl1_sendBundle");
                caps.gateway_reachable = Some(reachable);
                check("gateway", if reachable { CheckStatus::Pass } else { CheckStatus::Warn }, g.clone());
            }
            None => check("gateway", CheckStatus::Skip, "no Gateway URL in profile".into()),
        }
        check("pq signing", CheckStatus::Warn, "New L1 PQ format unpublished; native PQ signing disabled.".into());
    }

    if let Some(pre) = &profile.pq_precompiles {
        // Known-answer probe: only an address that verifies a locally made signature counts.
        #[cfg(feature = "pq")]
        {
            use crate::pq::PqScheme;
            for (scheme, candidates) in
                [(PqScheme::MlDsa44, &pre.mldsa44), (PqScheme::SlhDsaSha2_128s, &pre.slhdsa_sha2_128s)]
            {
                let name = scheme.name();
                let found = known_answer_input(scheme).ok().and_then(|kat| {
                    candidates.iter().find(|addr| {
                        rpc_call::<String>(&u, "eth_call", json!([{ "to": addr, "data": kat }, "latest"]))
                            .is_ok_and(|out| is_true_word(&out))
                    })
                });
                caps.pq_precompiles.insert(name.to_string(), found.cloned());
                match found {
                    Some(addr) => check(
                        &format!("precompile {name}"),
                        CheckStatus::Pass,
                        format!("{addr} verified a known-answer signature"),
                    ),
                    None => check(
                        &format!("precompile {name}"),
                        CheckStatus::Warn,
                        format!("not active at {}", candidates.join(" or ")),
                    ),
                }
            }
        }
        #[cfg(not(feature = "pq"))]
        {
            let _ = pre;
            check("precompiles", CheckStatus::Skip, "built without the pq feature".into());
        }
    }

    done(checks, caps, url)
}

/// Refuse unless the node's chain ID equals the profile's pinned chain ID. Call before every signing session.
pub fn assert_safe_to_sign(report: &DoctorReport, profile: &NetworkProfile) -> Result<(), Error> {
    let Some(want) = profile.chain_id else {
        return Err(Error::Refused(format!("{} has no pinned chain ID; refusing to sign.", profile.id)));
    };
    if !report.ok || report.capabilities.chain_id != Some(want) {
        return Err(Error::Refused(format!("Network check failed for {}; refusing to sign.", profile.id)));
    }
    Ok(())
}

#[cfg(feature = "pq")]
pub(crate) fn precompile_true(out: &str) -> bool {
    is_true_word(out)
}
