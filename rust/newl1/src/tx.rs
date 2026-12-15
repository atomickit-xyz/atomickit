//! New L1 type 0x76 batch transaction codec. Port of `packages/sdk/src/tx0x76.ts`;
//! see docs/reference/0x76-format.md for the wire layout and how it was confirmed.
//!
//! ```text
//! 0x76 || rlp([
//!   chain_id, nonce_key, nonce, max_priority_fee_per_gas, max_fee_per_gas, gas_limit,
//!   calls: [[to, value, input], ...], access_list, valid_after, valid_before,
//!   fee_payer_signature, key_authorization, token_fee, signature
//! ])
//! ```

use crate::limits::{self, LimitIssue};
use crate::rlp::{self, Item};
use crate::secp::Secp256k1Key;
use crate::Error;
use alloy_primitives::{keccak256, Address, Bytes, B256, U256};

pub const CODEC_STATUS: &str = "confirmed-devnet-2";
pub const TX_TYPE: u8 = 0x76;
pub const KEYCHAIN_V2_PREFIX: u8 = 0x04;
const FIELD_COUNT: usize = 14;

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BatchCall {
    /// `None` creates a contract (only allowed as the first call).
    pub to: Option<Address>,
    pub value: U256,
    pub data: Bytes,
}

/// Inline key grant. The 8-field wire shape is confirmed; meanings after `key_id` are inferred.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct KeyAuthorization {
    pub chain_id: u64,
    /// 0 = secp256k1, 1 = P256, 2 = WebAuthn.
    pub key_type: u8,
    pub key_id: Bytes,
    pub account: Option<Address>,
    /// Likely expiry in unix seconds (0 = never).
    pub f4: u64,
    /// Optional lists; `None` encodes as the empty string (an empty list fails to decode on Devnet-2).
    pub f5: Option<Vec<Item>>,
    pub f6: Option<Vec<Item>>,
    /// Likely the admin flag.
    pub f7: u64,
    /// Root key's 65-byte signature over [`key_authorization_hash`].
    pub signature: Option<Bytes>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BatchTx {
    pub chain_id: u64,
    pub nonce_key: u64,
    pub nonce: u64,
    pub max_priority_fee_per_gas: u128,
    pub max_fee_per_gas: u128,
    pub gas: u64,
    pub calls: Vec<BatchCall>,
    pub access_list: Vec<Item>,
    pub valid_after: Option<u64>,
    pub valid_before: Option<u64>,
    pub fee_payer_signature: Option<Bytes>,
    pub key_authorization: Option<KeyAuthorization>,
    /// A sponsor pays gas. The account signs before the sponsor.
    pub sponsored: bool,
    /// Raw signature bytes, set by [`parse_batch`].
    pub signature: Option<Bytes>,
}

/// Inputs to [`build_batch`].
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BatchFields {
    pub chain_id: u64,
    pub nonce: u64,
    pub calls: Vec<BatchCall>,
    pub gas: u64,
    pub max_fee_per_gas: u128,
    pub max_priority_fee_per_gas: u128,
    pub valid_after: Option<u64>,
    pub valid_before: Option<u64>,
    pub key_authorization: Option<KeyAuthorization>,
    pub sponsored: bool,
}

/// Build an unsigned batch, enforcing New L1's documented rules.
pub fn build_batch(f: BatchFields) -> Result<BatchTx, Error> {
    let creates: Vec<bool> = f.calls.iter().map(|c| c.to.is_none()).collect();
    let mut issues = limits::check_batch(&creates, f.gas);
    if f.key_authorization.is_some() && creates.first() == Some(&true) {
        issues.push(LimitIssue::new(
            "BATCH_CREATE_WITH_KEYAUTH",
            "A CREATE call cannot be combined with an inline key_authorization.",
        ));
    }
    if !issues.is_empty() {
        return Err(Error::Validation(issues));
    }
    Ok(BatchTx {
        chain_id: f.chain_id,
        nonce_key: limits::NONCE_KEY,
        nonce: f.nonce,
        max_priority_fee_per_gas: f.max_priority_fee_per_gas,
        max_fee_per_gas: f.max_fee_per_gas,
        gas: f.gas,
        calls: f.calls,
        access_list: Vec::new(),
        valid_after: f.valid_after,
        valid_before: f.valid_before,
        fee_payer_signature: None,
        key_authorization: f.key_authorization,
        sponsored: f.sponsored,
        signature: None,
    })
}

fn uint(v: impl Into<u128>) -> Item {
    Item::uint(v.into())
}

fn opt_uint(v: Option<u64>) -> Item {
    Item::uint(v.unwrap_or(0).into())
}

fn key_auth_inner(k: &KeyAuthorization) -> Item {
    Item::List(vec![
        uint(k.chain_id),
        uint(k.key_type),
        Item::bytes(k.key_id.to_vec()),
        k.account.map_or_else(Item::empty, |a| Item::bytes(a.to_vec())),
        uint(k.f4),
        k.f5.clone().map_or_else(Item::empty, Item::List),
        k.f6.clone().map_or_else(Item::empty, Item::List),
        uint(k.f7),
    ])
}

/// Hash the root key signs for an inline key grant.
/// ASSUMPTION: `keccak256(rlp(inner))`. Not yet confirmed (Devnet-2 rejects all inline grants).
pub fn key_authorization_hash(k: &KeyAuthorization) -> B256 {
    keccak256(rlp::encode(&key_auth_inner(k)))
}

enum FeePayerSlot {
    Wire,
    Account,
    Sponsor(Address),
}

fn fee_payer_field(tx: &BatchTx, slot: FeePayerSlot) -> Item {
    let marker = || if tx.sponsored { Item::bytes(vec![0u8]) } else { Item::empty() };
    match slot {
        FeePayerSlot::Sponsor(sender) => Item::bytes(sender.to_vec()),
        FeePayerSlot::Account if tx.fee_payer_signature.is_some() => Item::bytes(vec![0u8]),
        FeePayerSlot::Account => marker(),
        FeePayerSlot::Wire => tx.fee_payer_signature.as_ref().map_or_else(marker, |s| Item::bytes(s.to_vec())),
    }
}

fn body_fields(tx: &BatchTx, slot: FeePayerSlot) -> Vec<Item> {
    vec![
        uint(tx.chain_id),
        uint(tx.nonce_key),
        uint(tx.nonce),
        uint(tx.max_priority_fee_per_gas),
        uint(tx.max_fee_per_gas),
        uint(tx.gas),
        Item::List(
            tx.calls
                .iter()
                .map(|c| {
                    Item::List(vec![
                        c.to.map_or_else(Item::empty, |a| Item::bytes(a.to_vec())),
                        Item::bytes(c.value.to_be_bytes_trimmed_vec()),
                        Item::bytes(c.data.to_vec()),
                    ])
                })
                .collect(),
        ),
        Item::List(tx.access_list.clone()),
        opt_uint(tx.valid_after),
        opt_uint(tx.valid_before),
        fee_payer_field(tx, slot),
        tx.key_authorization.as_ref().map_or_else(Item::empty, |k| {
            Item::List(vec![
                key_auth_inner(k),
                Item::bytes(k.signature.as_ref().map(|s| s.to_vec()).unwrap_or_default()),
            ])
        }),
        Item::empty(), // token_fee
    ]
}

fn typed_hash(body: Vec<Item>) -> B256 {
    let mut buf = vec![TX_TYPE];
    buf.extend(rlp::encode(&Item::List(body)));
    keccak256(buf)
}

/// Hash the root account signs: `keccak256(0x76 || rlp(fields 0-12))`.
pub fn batch_sign_payload(tx: &BatchTx) -> B256 {
    typed_hash(body_fields(tx, FeePayerSlot::Account))
}

/// Hash the sponsor signs. Field 10 holds the sender, so the signature cannot be moved to another sender.
pub fn fee_payer_sign_payload(tx: &BatchTx, sender: Address) -> B256 {
    typed_hash(body_fields(tx, FeePayerSlot::Sponsor(sender)))
}

/// Hash an access key signs for `account`: `keccak256(0x04 || signing_hash || account)`.
pub fn access_key_sign_payload(tx: &BatchTx, account: Address) -> B256 {
    let mut buf = vec![KEYCHAIN_V2_PREFIX];
    buf.extend_from_slice(batch_sign_payload(tx).as_slice());
    buf.extend_from_slice(account.as_slice());
    keccak256(buf)
}

/// Keychain V2 signature: `0x04 || account || inner`.
pub fn keychain_signature(account: Address, inner: &[u8]) -> Vec<u8> {
    let mut out = vec![KEYCHAIN_V2_PREFIX];
    out.extend_from_slice(account.as_slice());
    out.extend_from_slice(inner);
    out
}

/// Serialize with raw signature bytes; checks the 128 KiB limit on the real encoding.
pub fn serialize_signed_batch(tx: &BatchTx, signature: &[u8]) -> Result<Vec<u8>, Error> {
    let mut fields = body_fields(tx, FeePayerSlot::Wire);
    fields.push(Item::bytes(signature.to_vec()));
    let mut raw = vec![TX_TYPE];
    raw.extend(rlp::encode(&Item::List(fields)));
    if raw.len() > limits::MAX_BYTES {
        return Err(Error::Validation(vec![LimitIssue::new(
            "BATCH_TOO_LARGE",
            format!("Encoded batch is {} B; max is {} B.", raw.len(), limits::MAX_BYTES),
        )]));
    }
    Ok(raw)
}

/// Sign with the account's root secp256k1 key and serialize.
pub fn sign_batch_secp256k1(tx: &BatchTx, root: &Secp256k1Key) -> Result<Vec<u8>, Error> {
    serialize_signed_batch(tx, &root.sign_hash(&batch_sign_payload(tx))?)
}

/// Sign with a secp256k1 access key on behalf of `account` and serialize.
pub fn sign_batch_with_access_key(tx: &BatchTx, account: Address, access_key: &Secp256k1Key) -> Result<Vec<u8>, Error> {
    let inner = access_key.sign_hash(&access_key_sign_payload(tx, account))?;
    serialize_signed_batch(tx, &keychain_signature(account, &inner))
}

/// Add the sponsor's signature. The sponsor must not be the sender (Devnet-2 rejects self-sponsorship).
pub fn sign_fee_payer(tx: &BatchTx, sender: Address, sponsor: &Secp256k1Key) -> Result<BatchTx, Error> {
    if !tx.sponsored {
        return Err(Error::Signing("build the batch with sponsored = true before the sponsor signs".into()));
    }
    if sponsor.address() == sender {
        return Err(Error::Signing("the sponsor cannot be the sender (self-sponsorship is rejected)".into()));
    }
    let sig = sponsor.sign_hash(&fee_payer_sign_payload(tx, sender))?;
    Ok(BatchTx { fee_payer_signature: Some(Bytes::copy_from_slice(&sig)), ..tx.clone() })
}

/// Sign an inline key grant with the root key.
pub fn sign_key_authorization(k: &KeyAuthorization, root: &Secp256k1Key) -> Result<KeyAuthorization, Error> {
    let sig = root.sign_hash(&key_authorization_hash(k))?;
    Ok(KeyAuthorization { signature: Some(Bytes::copy_from_slice(&sig)), ..k.clone() })
}

fn address(item: &Item) -> Result<Option<Address>, Error> {
    match item.as_bytes()? {
        [] => Ok(None),
        b if b.len() == 20 => Ok(Some(Address::from_slice(b))),
        b => Err(Error::Decode(format!("expected a 20-byte address, got {} bytes", b.len()))),
    }
}

fn opt_list(item: &Item) -> Result<Option<Vec<Item>>, Error> {
    match item {
        Item::List(l) => Ok(Some(l.clone())),
        i if i.is_empty_bytes() => Ok(None),
        _ => Err(Error::Decode("expected a list or the empty string".into())),
    }
}

fn nonzero(v: u64) -> Option<u64> {
    (v != 0).then_some(v)
}

fn small<T: TryFrom<u64>>(item: &Item, what: &str) -> Result<T, Error> {
    T::try_from(item.as_u64()?).map_err(|_| Error::Decode(format!("{what} out of range")))
}

/// Decode a raw 0x76 transaction.
pub fn parse_batch(raw: &[u8]) -> Result<BatchTx, Error> {
    let (&ty, body) = raw.split_first().ok_or_else(|| Error::Decode("empty input".into()))?;
    if ty != TX_TYPE {
        return Err(Error::Decode(format!("not a 0x76 transaction (type byte 0x{ty:02x})")));
    }
    let item = rlp::decode(body)?;
    let f = item.as_list()?;
    if f.len() != FIELD_COUNT {
        return Err(Error::Decode(format!("expected {FIELD_COUNT} fields, got {}", f.len())));
    }
    let calls = f[6]
        .as_list()?
        .iter()
        .map(|c| {
            let c = c.as_list()?;
            if c.len() != 3 {
                return Err(Error::Decode(format!("a call has 3 fields, got {}", c.len())));
            }
            let value = c[1].as_bytes()?;
            if value.first() == Some(&0) {
                return Err(rlp::RlpError::LeadingZero.into());
            }
            Ok(BatchCall {
                to: address(&c[0])?,
                value: U256::try_from_be_slice(value).ok_or(rlp::RlpError::IntegerOverflow)?,
                data: Bytes::copy_from_slice(c[2].as_bytes()?),
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    let key_authorization = match &f[11] {
        Item::List(ka) => {
            let [inner, sig] = ka.as_slice() else {
                return Err(Error::Decode(format!("key_authorization has 2 parts, got {}", ka.len())));
            };
            let i = inner.as_list()?;
            if i.len() != 8 {
                return Err(Error::Decode(format!("key_authorization has 8 fields, got {}", i.len())));
            }
            let sig = sig.as_bytes()?;
            Some(KeyAuthorization {
                chain_id: i[0].as_u64()?,
                key_type: small(&i[1], "key_type")?,
                key_id: Bytes::copy_from_slice(i[2].as_bytes()?),
                account: address(&i[3])?,
                f4: i[4].as_u64()?,
                f5: opt_list(&i[5])?,
                f6: opt_list(&i[6])?,
                f7: i[7].as_u64()?,
                signature: (!sig.is_empty()).then(|| Bytes::copy_from_slice(sig)),
            })
        }
        i if i.is_empty_bytes() => None,
        _ => return Err(Error::Decode("key_authorization must be a list or the empty string".into())),
    };
    let fee_payer = f[10].as_bytes()?;
    if !f[12].is_empty_bytes() {
        return Err(Error::Decode("token_fee is set; its structure is not known yet".into()));
    }
    Ok(BatchTx {
        chain_id: f[0].as_u64()?,
        nonce_key: f[1].as_u64()?,
        nonce: f[2].as_u64()?,
        max_priority_fee_per_gas: f[3].as_u128()?,
        max_fee_per_gas: f[4].as_u128()?,
        gas: f[5].as_u64()?,
        calls,
        access_list: f[7].as_list()?.to_vec(),
        valid_after: nonzero(f[8].as_u64()?),
        valid_before: nonzero(f[9].as_u64()?),
        sponsored: !fee_payer.is_empty(),
        fee_payer_signature: (!fee_payer.is_empty() && fee_payer != [0u8]).then(|| Bytes::copy_from_slice(fee_payer)),
        key_authorization,
        signature: Some(Bytes::copy_from_slice(f[13].as_bytes()?)),
    })
}

/// A plain 65-byte `r || s || v` signature with v = 0/1, rewritten with v = 27/28. Anything else is unchanged.
fn canonical_sig65(item: &mut Item) {
    if let Item::Bytes(b) = item {
        if b.len() == 65 && b[64] < 2 {
            b[64] += 27;
        }
    }
}

/// The encoding the node keeps and hashes. Observed on Devnet-3 (Dec 15, 2026): the node accepts the
/// sender and fee-payer signatures with v = 0/1 but stores them with v = 27/28, so the tx hash it
/// returns is keccak256 of that form, not of the bytes we sent. Keychain-wrapped and key-grant
/// signatures are left as they are: how the node stores those is not confirmed.
pub fn canonical_batch_raw(raw: &[u8]) -> Result<Vec<u8>, Error> {
    let (&ty, body) = raw.split_first().ok_or_else(|| Error::Decode("empty input".into()))?;
    if ty != TX_TYPE {
        return Err(Error::Decode(format!("not a 0x76 transaction (type byte 0x{ty:02x})")));
    }
    let mut f = match rlp::decode(body)? {
        Item::List(f) => f,
        Item::Bytes(_) => return Err(Error::Decode("expected a list".into())),
    };
    if f.len() != FIELD_COUNT {
        return Err(Error::Decode(format!("expected {FIELD_COUNT} fields, got {}", f.len())));
    }
    canonical_sig65(&mut f[10]);
    canonical_sig65(&mut f[13]);
    let mut out = vec![TX_TYPE];
    out.extend(rlp::encode(&Item::List(f)));
    Ok(out)
}

/// The tx hash the node reports for a raw 0x76 transaction: keccak256 of its canonical encoding.
/// Input that doesn't decode as 0x76 hashes as sent.
pub fn batch_hash(raw: &[u8]) -> B256 {
    canonical_batch_raw(raw).map_or_else(|_| keccak256(raw), keccak256)
}
