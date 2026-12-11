//! Protocol limits. Same values and issue codes as the TypeScript SDK (`packages/sdk/src/limits.ts`).
//! Sources: 0x76 batch, docs.bnbchain.org/newl1/core-concepts/account-abstraction (confirmed);
//! Gateway bundles, bnb-chain.github.io PR #983 (documented, unmerged).

use serde::Serialize;

pub const MIN_CALLS: usize = 1;
pub const MAX_CALLS: usize = 64;
pub const MAX_BYTES: usize = 128 * 1024;
pub const GAS_CAP: u64 = 16_777_216;
/// `nonce_key` must be 0 on New L1 today.
pub const NONCE_KEY: u64 = 0;

pub const BUNDLE_MAX_TXS: usize = 32;
pub const BUNDLE_MAX_DECLARED_GAS: u64 = 5_000_000;
pub const BUNDLE_MAX_BYTES: usize = 254 * 1024;
pub const BUNDLE_EXPIRY_SECONDS: u64 = 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
}

/// A rule a batch or bundle breaks. `code` matches the TypeScript SDK's codes.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LimitIssue {
    pub code: &'static str,
    pub message: String,
    pub severity: Severity,
}

impl LimitIssue {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), severity: Severity::Error }
    }

    pub(crate) fn warning(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into(), severity: Severity::Warning }
    }
}

/// Check call count, CREATE placement and the gas cap. `creates[i]` is true when call `i` has no `to`.
pub fn check_batch(creates: &[bool], gas: u64) -> Vec<LimitIssue> {
    let mut issues = Vec::new();
    if creates.len() < MIN_CALLS {
        issues.push(LimitIssue::new("BATCH_EMPTY", "A 0x76 batch needs at least 1 call."));
    }
    if creates.len() > MAX_CALLS {
        issues.push(LimitIssue::new(
            "BATCH_TOO_MANY_CALLS",
            format!("0x76 batch has {} calls; max is {MAX_CALLS}.", creates.len()),
        ));
    }
    for (i, _) in creates.iter().enumerate().skip(1).filter(|(_, &c)| c) {
        issues.push(LimitIssue::new(
            "BATCH_CREATE_NOT_FIRST",
            format!("Call {i} creates a contract; contract creation is only allowed as the first call."),
        ));
    }
    if gas > GAS_CAP {
        issues.push(LimitIssue::new("BATCH_GAS_CAP", format!("Gas {gas} exceeds the 0x76 cap of {GAS_CAP}.")));
    }
    issues
}

/// Byte length of signed txs given as hex strings (with or without 0x).
pub fn hex_byte_length(hex: &str) -> usize {
    hex.strip_prefix("0x").unwrap_or(hex).len().div_ceil(2)
}

/// Check a Gateway bundle of raw signed txs (0x-prefixed hex). Always adds the
/// `BUNDLE_SEMANTICS_UNVERIFIED` warning: bundles are ordered, not all-or-nothing.
pub fn check_bundle(signed_txs: &[String], declared_gas: Option<&[u64]>) -> Vec<LimitIssue> {
    let mut issues = Vec::new();
    if signed_txs.is_empty() {
        issues.push(LimitIssue::new("BUNDLE_EMPTY", "A bundle needs at least 1 transaction."));
    }
    if signed_txs.len() > BUNDLE_MAX_TXS {
        issues.push(LimitIssue::new(
            "BUNDLE_TOO_MANY_TXS",
            format!("Bundle has {} txs; max is {BUNDLE_MAX_TXS}.", signed_txs.len()),
        ));
    }
    let bytes: usize = signed_txs.iter().map(|t| hex_byte_length(t)).sum();
    if bytes > BUNDLE_MAX_BYTES {
        issues.push(LimitIssue::new("BUNDLE_TOO_LARGE", format!("Bundle is {bytes} B; max is {BUNDLE_MAX_BYTES} B.")));
    }
    if let Some(gas) = declared_gas {
        let total: u128 = gas.iter().map(|&g| u128::from(g)).sum();
        if total > u128::from(BUNDLE_MAX_DECLARED_GAS) {
            issues.push(LimitIssue::new(
                "BUNDLE_GAS",
                format!("Declared gas {total} exceeds {BUNDLE_MAX_DECLARED_GAS}."),
            ));
        }
    }
    issues.push(LimitIssue::warning(
        "BUNDLE_SEMANTICS_UNVERIFIED",
        "Gateway bundles guarantee contiguous ordering; per-tx execution outcomes may differ. Not all-or-nothing.",
    ));
    issues
}

/// New L1 charges the declared gas limit, not gas used. Warn when the declared limit is far above the estimate.
pub fn check_declared_gas(estimated: u64, declared: u64, max_margin_pct: u64) -> Vec<LimitIssue> {
    if declared < estimated {
        return vec![LimitIssue::new(
            "GAS_BELOW_ESTIMATE",
            format!("Declared {declared} < estimated {estimated}; tx will likely fail."),
        )];
    }
    let limit = u128::from(estimated) * u128::from(100 + max_margin_pct) / 100;
    if u128::from(declared) > limit {
        return vec![LimitIssue::warning(
            "GAS_OVERPAY",
            format!(
                "Declared {declared} is more than {max_margin_pct}% above estimate {estimated}; New L1 charges the declared limit."
            ),
        )];
    }
    Vec::new()
}

/// Suggested gas limit: estimate plus a bounded margin, rounded up.
pub fn gas_with_margin(estimated: u64, margin_pct: u64) -> u64 {
    let v = (u128::from(estimated) * u128::from(100 + margin_pct)).div_ceil(100);
    u64::try_from(v).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_match_typescript() {
        let codes = |c: &[bool], g| check_batch(c, g).into_iter().map(|i| i.code).collect::<Vec<_>>();
        assert!(codes(&[true, false], 21_000).is_empty());
        assert_eq!(codes(&[], 0), ["BATCH_EMPTY"]);
        assert_eq!(codes(&[false; 65], 0), ["BATCH_TOO_MANY_CALLS"]);
        assert_eq!(codes(&[false, true], 0), ["BATCH_CREATE_NOT_FIRST"]);
        assert_eq!(codes(&[false], GAS_CAP + 1), ["BATCH_GAS_CAP"]);
    }

    #[test]
    fn bundle_and_gas_rules_match_typescript() {
        let codes = |i: Vec<LimitIssue>| i.into_iter().map(|i| i.code).collect::<Vec<_>>();
        assert_eq!(codes(check_bundle(&["0x01".into()], None)), ["BUNDLE_SEMANTICS_UNVERIFIED"]);
        assert_eq!(check_bundle(&["0x01".into()], None)[0].severity, Severity::Warning);
        assert_eq!(codes(check_bundle(&[], None)), ["BUNDLE_EMPTY", "BUNDLE_SEMANTICS_UNVERIFIED"]);
        assert_eq!(codes(check_bundle(&vec!["0x01".into(); 33], None))[0], "BUNDLE_TOO_MANY_TXS");
        let big = format!("0x{}", "00".repeat(254 * 1024 + 1));
        assert_eq!(codes(check_bundle(&[big], None))[0], "BUNDLE_TOO_LARGE");
        assert_eq!(codes(check_bundle(&["0x01".into()], Some(&[3_000_000, 2_000_001])))[0], "BUNDLE_GAS");
        assert_eq!(codes(check_declared_gas(100, 99, 20)), ["GAS_BELOW_ESTIMATE"]);
        assert!(check_declared_gas(100, 120, 20).is_empty());
        assert_eq!(codes(check_declared_gas(100, 121, 20)), ["GAS_OVERPAY"]);
        assert_eq!(gas_with_margin(100_000, 10), 110_000);
        assert_eq!(gas_with_margin(101, 10), 112); // 111.1 rounds up
        assert_eq!(hex_byte_length("0xabc"), 2);
    }
}
