//! Protocol limits for 0x76 batches. Same values and issue codes as the TypeScript SDK
//! (`packages/sdk/src/limits.ts`). Source: docs.bnbchain.org/newl1/core-concepts/account-abstraction.

pub const MIN_CALLS: usize = 1;
pub const MAX_CALLS: usize = 64;
pub const MAX_BYTES: usize = 128 * 1024;
pub const GAS_CAP: u64 = 16_777_216;
/// `nonce_key` must be 0 on New L1 today.
pub const NONCE_KEY: u64 = 0;

/// A rule a batch breaks. `code` matches the TypeScript SDK's codes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LimitIssue {
    pub code: &'static str,
    pub message: String,
}

impl LimitIssue {
    pub(crate) fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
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
}
