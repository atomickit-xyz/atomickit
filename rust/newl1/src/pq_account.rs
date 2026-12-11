//! Post-quantum signing for an EXISTING New L1 address: CANDIDATE, UNVERIFIED.
//! Port of `packages/sdk/src/pqAccount.ts`.
//!
//! Confirmed on Devnet-2 (Dec 11, 2026): access keys sign
//! `keccak256(0x04 || signing_hash || account)`, wrapped as `0x04 || account || inner`
//! (keychain V2), and inline key grants are an 8-field list signed by the root key.
//!
//! Guessed from Tempo, whose 0x76 transaction New L1 resembles:
//! - the scheme is SLH-DSA-SHAKE-128s;
//! - the inner signature is `0x06 || publicKey(32) || signature(7856)`;
//! - the key ID is Tempo's address derivation of the public key ([`pq_key_id`]);
//! - the key-type code in a grant is [`PQ_KEY_TYPE`].
//!
//! Devnet-2 rejects SLH-DSA signatures. Test on Devnet-3 with `atomickit codec-probe`.

use crate::pq::{slh_dsa_verify, PqScheme, SlhDsaKeyPair, SLH_DSA_128S_PUBLIC_KEY_LEN, SLH_DSA_128S_SIGNATURE_LEN};
use crate::secp::Secp256k1Key;
use crate::tx::{
    access_key_sign_payload, keychain_signature, parse_batch, serialize_signed_batch, sign_key_authorization, BatchTx,
    KeyAuthorization, KEYCHAIN_V2_PREFIX,
};
use crate::{Address, Bytes, Error, B256};
use sha3::digest::{ExtendableOutput, Update, XofReader};
use sha3::Shake256;

pub const PQ_SIGNATURE_PREFIX: u8 = 0x06;
/// Key-type code for SLH-DSA in a key grant. GUESS (Tempo uses 4).
pub const PQ_KEY_TYPE: u8 = 4;
/// Domain string of Tempo's SLH-DSA-128s address derivation (ox `deriveSlhDsa128Address`).
pub const PQ_KEY_ID_DOMAIN: &[u8] = b"tempo:slh-dsa:shake-128s:address:v1";
const SCHEME: PqScheme = PqScheme::SlhDsaShake128s;
/// `0x04 || account || 0x06 || publicKey || signature`.
const KEYCHAIN_PQ_SIGNATURE_LEN: usize = 1 + 20 + 1 + SLH_DSA_128S_PUBLIC_KEY_LEN + SLH_DSA_128S_SIGNATURE_LEN;

/// Key ID of an SLH-DSA-128s public key: the last 20 bytes of
/// `shake256(PQ_KEY_ID_DOMAIN || publicKey, 32 bytes)`.
pub fn pq_key_id(public_key: &[u8]) -> Result<Address, Error> {
    if public_key.len() != SLH_DSA_128S_PUBLIC_KEY_LEN {
        return Err(Error::Pq(format!(
            "SLH-DSA-128s public key must be {SLH_DSA_128S_PUBLIC_KEY_LEN} bytes, got {}",
            public_key.len()
        )));
    }
    let mut hasher = Shake256::default();
    hasher.update(PQ_KEY_ID_DOMAIN);
    hasher.update(public_key);
    let mut digest = [0u8; 32];
    hasher.finalize_xof().read(&mut digest);
    Ok(Address::from_slice(&digest[12..]))
}

/// An SLH-DSA-SHAKE-128s access key.
#[derive(Debug)]
pub struct PqAccessKey {
    key: SlhDsaKeyPair,
    key_id: Address,
    deterministic: bool,
}

impl PqAccessKey {
    /// Same key as the TypeScript SDK's `pqAccessKey(masterSeed)`.
    pub fn from_master_seed(master_seed: &[u8; 32]) -> Result<Self, Error> {
        let key = SlhDsaKeyPair::from_master_seed(SCHEME, master_seed)?;
        let key_id = pq_key_id(&key.public_key)?;
        Ok(Self { key, key_id, deterministic: false })
    }

    /// Sign deterministically instead of hedged. For reproducible test vectors; hedged is the default.
    pub fn deterministic(mut self) -> Self {
        self.deterministic = true;
        self
    }

    pub fn public_key(&self) -> &[u8] {
        &self.key.public_key
    }

    pub fn key_id(&self) -> Address {
        self.key_id
    }

    pub fn sign(&self, digest: &B256) -> Result<Vec<u8>, Error> {
        if self.deterministic {
            self.key.sign_deterministic(&digest.0)
        } else {
            self.key.sign(&digest.0)
        }
    }
}

/// Root-signed grant that registers the PQ key on `account`.
pub fn build_pq_key_authorization(
    chain_id: u64,
    account: Address,
    key: &PqAccessKey,
    root: &Secp256k1Key,
) -> Result<KeyAuthorization, Error> {
    let grant = KeyAuthorization {
        chain_id,
        key_type: PQ_KEY_TYPE,
        key_id: Bytes::copy_from_slice(key.key_id().as_slice()),
        account: Some(account),
        ..Default::default()
    };
    sign_key_authorization(&grant, root)
}

/// Inner PQ signature bytes: `0x06 || publicKey || signature`.
pub fn pq_inner_signature(key: &PqAccessKey, digest: &B256) -> Result<Vec<u8>, Error> {
    let mut out = vec![PQ_SIGNATURE_PREFIX];
    out.extend_from_slice(key.public_key());
    out.extend(key.sign(digest)?);
    Ok(out)
}

/// Sign a 0x76 batch with the PQ access key on behalf of `account` (address unchanged).
pub fn sign_batch_with_pq_access_key(tx: &BatchTx, account: Address, key: &PqAccessKey) -> Result<Vec<u8>, Error> {
    let inner = pq_inner_signature(key, &access_key_sign_payload(tx, account))?;
    serialize_signed_batch(tx, &keychain_signature(account, &inner))
}

/// Result of [`verify_pq_batch_signature`].
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PqVerification {
    pub ok: bool,
    /// The account named in the keychain signature, if the signature has the PQ shape.
    pub account: Option<Address>,
    /// Key ID of the embedded public key, if the inner signature has the 0x06 prefix.
    pub key_id: Option<Address>,
}

/// Local check that the PQ signature in a serialized batch verifies. Errors only when the
/// transaction does not decode.
pub fn verify_pq_batch_signature(raw: &[u8]) -> Result<PqVerification, Error> {
    let tx = parse_batch(raw)?;
    let sig: &[u8] = tx.signature.as_deref().map_or(&[], |s| s.as_ref());
    if sig.len() != KEYCHAIN_PQ_SIGNATURE_LEN || sig[0] != KEYCHAIN_V2_PREFIX {
        return Ok(PqVerification { ok: false, account: None, key_id: None });
    }
    let account = Address::from_slice(&sig[1..21]);
    if sig[21] != PQ_SIGNATURE_PREFIX {
        return Ok(PqVerification { ok: false, account: Some(account), key_id: None });
    }
    let public_key = &sig[22..22 + SLH_DSA_128S_PUBLIC_KEY_LEN];
    let signature = &sig[22 + SLH_DSA_128S_PUBLIC_KEY_LEN..];
    let digest = access_key_sign_payload(&tx, account);
    let ok = slh_dsa_verify(SCHEME, public_key, &digest.0, signature);
    Ok(PqVerification { ok, account: Some(account), key_id: Some(pq_key_id(public_key)?) })
}
