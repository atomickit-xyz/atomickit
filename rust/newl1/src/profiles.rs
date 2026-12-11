//! Network profiles for New L1 devnets and BSC testnet. Port of `packages/profiles`.
//!
//! The built-ins are `profiles.json`, exported from the TypeScript package by
//! `pnpm rust:vectors` (CI fails if it drifts). Values BNB has not published are `null`.
//! Never hardcode chain IDs: resolve a profile, then probe it before signing.

use crate::Error;
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::OnceLock;

const BUILTIN_JSON: &str = include_str!("profiles.json");

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeCurrency {
    pub name: String,
    pub symbol: String,
    pub decimals: u8,
}

/// BEP-736 precompile candidates. The BEP text says 0x101/0x102; bsc PR #3917 and the BNB demo use 0x71/0x72.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PqPrecompiles {
    pub mldsa44: Vec<String>,
    #[serde(rename = "slhdsaSha2_128s")]
    pub slhdsa_sha2_128s: Vec<String>,
    pub status: String,
    pub activation_timestamp: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NetworkProfile {
    pub id: String,
    pub name: String,
    /// `newl1` or `bsc`.
    pub kind: String,
    /// Deprecated profiles stay listed so tools can explain why they fail.
    pub deprecated: bool,
    pub chain_id: Option<u64>,
    pub rpc_urls: Vec<String>,
    pub ws_urls: Vec<String>,
    pub explorer_url: Option<String>,
    /// New L1 Gateway public adapter for `newl1_sendBundle`, if any.
    pub gateway_url: Option<String>,
    /// Genesis block hash, used to detect devnet resets.
    pub genesis_hash: Option<String>,
    pub native_currency: NativeCurrency,
    pub pq_precompiles: Option<PqPrecompiles>,
    /// Per-field provenance: confirmed, documented, draft, conflict or unknown.
    pub status: IndexMap<String, String>,
    pub notes: Vec<String>,
    pub sources: Vec<String>,
}

impl NetworkProfile {
    pub fn is_newl1(&self) -> bool {
        self.kind == "newl1"
    }

    /// True if the profile has what is needed to connect and sign; `missing` says what is not.
    pub fn is_usable(&self) -> (bool, Vec<String>) {
        let mut missing = Vec::new();
        if self.chain_id.is_none() {
            missing.push("chainId".to_string());
        }
        if self.rpc_urls.is_empty() {
            missing.push("rpcUrls".to_string());
        }
        let ok = missing.is_empty() && !self.deprecated;
        if self.deprecated {
            missing.push("(deprecated)".to_string());
        }
        (ok, missing)
    }

    /// Override the RPC URL (e.g. Devnet-3 on day one) without editing the registry.
    pub fn with_rpc(mut self, url: impl Into<String>) -> Self {
        self.rpc_urls = vec![url.into()];
        self
    }

    pub fn with_gateway(mut self, url: impl Into<String>) -> Self {
        self.gateway_url = Some(url.into());
        self
    }
}

/// The built-in profiles: Devnet-3, Devnet-2, BSC testnet.
pub fn builtin_profiles() -> &'static [NetworkProfile] {
    static CELL: OnceLock<Vec<NetworkProfile>> = OnceLock::new();
    CELL.get_or_init(|| serde_json::from_str(BUILTIN_JSON).expect("embedded profiles.json is valid"))
}

pub fn get_profile(id: &str, registry: &[NetworkProfile]) -> Result<NetworkProfile, Error> {
    registry.iter().find(|p| p.id == id).cloned().ok_or_else(|| {
        let known: Vec<_> = registry.iter().map(|p| p.id.as_str()).collect();
        Error::Profile(format!("Unknown network profile \"{id}\". Known: {}", known.join(", ")))
    })
}

/// Merge profiles (raw JSON) over a base list: same id = shallow field override, new id = appended.
pub fn merge_registry(remote: &[Value], base: &[NetworkProfile]) -> Result<Vec<NetworkProfile>, Error> {
    let mut merged: Vec<(String, Map<String, Value>)> = base
        .iter()
        .map(|p| match serde_json::to_value(p) {
            Ok(Value::Object(m)) => Ok((p.id.clone(), m)),
            _ => Err(Error::Profile("profile did not serialize to an object".into())),
        })
        .collect::<Result<_, _>>()?;
    for p in remote {
        let obj = p.as_object().ok_or_else(|| Error::Profile("registry profile is not an object".into()))?;
        let id = obj
            .get("id")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::Profile("registry profile without id".into()))?;
        match merged.iter_mut().find(|(i, _)| i == id) {
            Some((_, m)) => m.extend(obj.clone()),
            None => merged.push((id.to_string(), obj.clone())),
        }
    }
    merged
        .into_iter()
        .map(|(id, m)| {
            serde_json::from_value(Value::Object(m)).map_err(|e| Error::Profile(format!("profile {id}: {e}")))
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RegistrySignature {
    pub signer: String,
    pub sig: String,
}

/// Registry file v1. Profiles stay raw JSON so signatures cover exactly the bytes in the file.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryFile {
    pub version: u8,
    /// ISO timestamp of when the values were collected.
    pub updated_at: String,
    pub profiles: Vec<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signature: Option<RegistrySignature>,
}

/// Deterministic JSON with sorted keys, byte-identical to the TypeScript `canonicalJson`.
pub fn canonical_json(v: &Value) -> String {
    match v {
        Value::Array(a) => format!("[{}]", a.iter().map(canonical_json).collect::<Vec<_>>().join(",")),
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            // JS sorts keys by UTF-16 code units.
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            let parts: Vec<String> =
                keys.into_iter().map(|k| format!("{}:{}", Value::String(k.clone()), canonical_json(&o[k]))).collect();
            format!("{{{}}}", parts.join(","))
        }
        other => other.to_string(),
    }
}

/// The bytes a registry signature covers: everything except the signature itself.
pub fn registry_signing_payload(r: &RegistryFile) -> String {
    let mut m = Map::new();
    m.insert("version".into(), Value::from(r.version));
    m.insert("updatedAt".into(), Value::from(r.updated_at.clone()));
    m.insert("profiles".into(), Value::Array(r.profiles.clone()));
    canonical_json(&Value::Object(m))
}

fn url_ok(u: &str) -> bool {
    ["http://", "https://", "ws://", "wss://"].iter().any(|p| u.starts_with(p))
}

/// Parse and sanity-check a registry. Does not check the signature (see `registry::verify_registry`).
pub fn parse_registry(json: Value) -> Result<RegistryFile, Error> {
    let r: RegistryFile =
        serde_json::from_value(json).map_err(|_| Error::Profile("not an AtomicKit registry v1".into()))?;
    if r.version != 1 {
        return Err(Error::Profile("not an AtomicKit registry v1".into()));
    }
    for p in &r.profiles {
        let id = p.get("id").and_then(Value::as_str).filter(|s| !s.is_empty());
        let id = id.ok_or_else(|| Error::Profile("registry profile without id".into()))?;
        match p.get("chainId") {
            None | Some(Value::Null) => {}
            Some(Value::Number(n)) if n.as_u64().is_some_and(|c| c > 0) => {}
            Some(_) => return Err(Error::Profile(format!("bad chainId in {id}"))),
        }
        for key in ["rpcUrls", "wsUrls"] {
            for u in p.get(key).and_then(Value::as_array).into_iter().flatten() {
                match u.as_str() {
                    Some(s) if url_ok(s) => {}
                    _ => return Err(Error::Profile(format!("bad URL in {id}: {u}"))),
                }
            }
        }
    }
    Ok(r)
}

pub fn load_registry_file(path: &std::path::Path) -> Result<RegistryFile, Error> {
    let text = std::fs::read_to_string(path).map_err(|e| Error::Profile(format!("{}: {e}", path.display())))?;
    parse_registry(serde_json::from_str(&text).map_err(|e| Error::Profile(format!("{}: {e}", path.display())))?)
}

pub fn make_registry(profiles: &[NetworkProfile], updated_at: impl Into<String>) -> Result<RegistryFile, Error> {
    let profiles = profiles
        .iter()
        .map(|p| serde_json::to_value(p).map_err(|e| Error::Profile(e.to_string())))
        .collect::<Result<_, _>>()?;
    Ok(RegistryFile { version: 1, updated_at: updated_at.into(), profiles, signature: None })
}
