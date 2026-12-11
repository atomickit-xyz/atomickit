//! Profiles, keys, passwords and small helpers shared by the commands.

use newl1::keystore::{decrypt_keystore, is_keystore, KeystoreV1};
use newl1::profiles::{builtin_profiles, get_profile, load_registry_file, NetworkProfile};
use newl1::registry::apply_registry;
use newl1::{Address, Error};
use serde_json::Value;
use std::io::IsTerminal;
use std::path::Path;
use std::str::FromStr;
use std::time::{SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

/// The message alone, as the TypeScript CLI prints `err.message`.
pub fn msg(e: Error) -> String {
    match e {
        Error::Rpc(e) => e.message,
        Error::Profile(m) | Error::Refused(m) | Error::Keystore(m) | Error::Transport(m) => m,
        other => other.to_string(),
    }
}

/// Profiles = built-ins, overlaid with `--registry <file>` or NEWL1_REGISTRY. If
/// NEWL1_TRUSTED_SIGNERS (comma-separated addresses) is set, the registry must be signed by one of them.
pub fn load_profiles(registry: Option<&str>) -> Result<Vec<NetworkProfile>, String> {
    let path = registry.map(str::to_string).or_else(|| std::env::var("NEWL1_REGISTRY").ok());
    let Some(path) = path else {
        return Ok(builtin_profiles().to_vec());
    };
    let reg = load_registry_file(Path::new(&path)).map_err(msg)?;
    let trusted: Vec<Address> = std::env::var("NEWL1_TRUSTED_SIGNERS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| Address::from_str(s).map_err(|_| format!("bad address in NEWL1_TRUSTED_SIGNERS: {s}")))
        .collect::<Result<_, _>>()?;
    apply_registry(&reg, (!trusted.is_empty()).then_some(trusted.as_slice())).map_err(msg)
}

pub fn resolve_profile(
    profile: Option<&str>,
    registry: Option<&str>,
    rpc: Option<&str>,
    gateway: Option<&str>,
) -> Result<NetworkProfile, String> {
    let mut p = get_profile(profile.unwrap_or("newl1-devnet-3"), &load_profiles(registry)?).map_err(msg)?;
    if let Some(r) = rpc {
        p = p.with_rpc(r);
    }
    if let Some(g) = gateway {
        p = p.with_gateway(g);
    }
    Ok(p)
}

/// Password from NEWL1_PASSWORD, or a hidden prompt on a terminal.
pub fn get_password(prompt: &str, confirm: bool) -> Result<Zeroizing<String>, String> {
    if let Ok(p) = std::env::var("NEWL1_PASSWORD") {
        return Ok(Zeroizing::new(p));
    }
    if !std::io::stdin().is_terminal() {
        return Err("no TTY for a password prompt: set NEWL1_PASSWORD".into());
    }
    let pw = Zeroizing::new(rpassword::prompt_password(prompt).map_err(|e| e.to_string())?);
    if confirm {
        let again = Zeroizing::new(rpassword::prompt_password("Repeat password: ").map_err(|e| e.to_string())?);
        if *again != *pw {
            return Err("passwords do not match".into());
        }
    }
    Ok(pw)
}

pub struct LoadedKey {
    pub scheme: String,
    pub secret: Zeroizing<[u8; 32]>,
}

/// Load an encrypted keystore, or a legacy plaintext seed file (with a warning).
pub fn load_key(path: &str) -> Result<LoadedKey, String> {
    let text = std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?;
    let json: Value = serde_json::from_str(&text).map_err(|e| format!("{path}: {e}"))?;
    if is_keystore(&json) {
        let ks: KeystoreV1 = serde_json::from_value(json).map_err(|e| format!("{path}: {e}"))?;
        let pw = get_password(&format!("Password for {path}: "), false)?;
        let secret = decrypt_keystore(&ks, &pw).map_err(msg)?;
        return Ok(LoadedKey { scheme: ks.scheme, secret });
    }
    if let (Some(scheme), Some(seed)) = (json["scheme"].as_str(), json["seed"].as_str()) {
        eprintln!("warning: {path} is an UNENCRYPTED seed file");
        let bytes = Zeroizing::new(newl1_hex(seed).ok_or_else(|| format!("{path}: bad seed"))?);
        let secret: [u8; 32] = bytes.as_slice().try_into().map_err(|_| format!("{path}: seed must be 32 bytes"))?;
        return Ok(LoadedKey { scheme: scheme.to_string(), secret: Zeroizing::new(secret) });
    }
    Err(format!("{path} is not an AtomicKit keystore"))
}

fn newl1_hex(s: &str) -> Option<Vec<u8>> {
    let h = s.strip_prefix("0x").unwrap_or(s);
    if h.len() % 2 != 0 {
        return None;
    }
    (0..h.len()).step_by(2).map(|i| u8::from_str_radix(&h[i..i + 2], 16).ok()).collect()
}

pub fn parse_hex(s: &str) -> Option<Vec<u8>> {
    s.strip_prefix("0x").and_then(|_| newl1_hex(s))
}

/// viem's `isAddress`: 0x + 40 hex chars (checksum checked when mixed case).
pub fn parse_address(s: &str) -> Option<Address> {
    let h = s.strip_prefix("0x")?;
    if h.len() != 40 || !h.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let mixed = h.chars().any(|c| c.is_ascii_lowercase()) && h.chars().any(|c| c.is_ascii_uppercase());
    if mixed {
        Address::parse_checksummed(s, None).ok()
    } else {
        Address::from_str(s).ok()
    }
}

/// Write a file readable only by the owner (mode 600 on Unix).
pub fn write_private(path: &str, body: &str) -> Result<(), String> {
    use std::io::Write;
    let mut o = std::fs::OpenOptions::new();
    o.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        o.mode(0o600);
    }
    let mut f = o.open(path).map_err(|e| format!("{path}: {e}"))?;
    f.write_all(body.as_bytes()).map_err(|e| format!("{path}: {e}"))
}

pub fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// `new Date(ms).toISOString()`: `2026-12-11T00:00:00.000Z`.
pub fn iso8601(ms: u128) -> String {
    let secs = (ms / 1000) as i64;
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Civil-from-days (H. Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", rem / 3600, rem % 3600 / 60, rem % 60, ms % 1000)
}

pub fn now_iso() -> String {
    iso8601(SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_dates_match_js() {
        assert_eq!(iso8601(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso8601(1_765_411_200_123), "2025-12-11T00:00:00.123Z");
        assert_eq!(iso8601(1_900_000_000_000), "2030-03-17T17:46:40.000Z");
        assert_eq!(iso8601(951_782_400_000), "2000-02-29T00:00:00.000Z");
    }

    #[test]
    fn addresses_follow_viem_is_address() {
        assert!(parse_address("0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A").is_some());
        assert!(parse_address("0x19e7e376e7c213b7e7e7e46cc70a5dd086daff2a").is_some());
        assert!(parse_address("0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2b").is_none(), "bad checksum");
        assert!(parse_address("0x1234").is_none());
    }
}
