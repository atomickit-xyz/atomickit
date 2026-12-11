//! Encrypted keystore for one 32-byte secret: a secp256k1 private key or a PQ master seed.
//! scrypt (N = 2^17, r = 8, p = 1) + AES-256-GCM, with the scheme and public ID bound as AAD.
//! Port of `packages/sdk/src/keystore.ts`; files are interchangeable with the TypeScript SDK.

use crate::Error;
use aes_gcm::aead::{Aead, Payload};
use aes_gcm::{Aes256Gcm, KeyInit, Nonce};
use alloy_primitives::hex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

pub const DEFAULT_N: u32 = 1 << 17;
const R: u32 = 8;
const P: u32 = 1;
pub const KEYSTORE_SCHEMES: [&str; 4] = ["secp256k1", "ml-dsa-44", "slh-dsa-sha2-128s", "slh-dsa-shake-128s"];

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Kdf {
    pub name: String,
    pub n: u32,
    pub r: u32,
    pub p: u32,
    pub salt: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Cipher {
    pub name: String,
    pub iv: String,
    pub tag: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeystoreV1 {
    pub version: u8,
    pub kind: String,
    /// secp256k1, ml-dsa-44, slh-dsa-sha2-128s or slh-dsa-shake-128s.
    pub scheme: String,
    /// Public identifier shown without decrypting (address or public key hex).
    pub public_id: String,
    pub kdf: Kdf,
    pub cipher: Cipher,
    pub ciphertext: String,
}

fn derive_key(password: &str, salt: &[u8], n: u32) -> Result<Zeroizing<[u8; 32]>, Error> {
    if password.is_empty() {
        return Err(Error::Keystore("keystore password must not be empty".into()));
    }
    if !n.is_power_of_two() {
        return Err(Error::Keystore("scrypt N must be a power of two".into()));
    }
    let params = scrypt::Params::new(n.trailing_zeros() as u8, R, P, 32).map_err(|e| Error::Keystore(e.to_string()))?;
    let normalized = Zeroizing::new(password.nfkc().collect::<String>());
    let mut key = Zeroizing::new([0u8; 32]);
    scrypt::scrypt(normalized.as_bytes(), salt, &params, key.as_mut()).map_err(|e| Error::Keystore(e.to_string()))?;
    Ok(key)
}

fn aad(scheme: &str, public_id: &str) -> Vec<u8> {
    format!("newl1-keystore/v1/{scheme}/{public_id}").into_bytes()
}

/// Encrypt a 32-byte secret. `n` is the scrypt cost (default 2^17; lower only in tests).
pub fn encrypt_keystore(
    secret: &[u8; 32],
    password: &str,
    scheme: &str,
    public_id: &str,
    n: Option<u32>,
) -> Result<KeystoreV1, Error> {
    if !KEYSTORE_SCHEMES.contains(&scheme) {
        return Err(Error::Keystore(format!("unknown keystore scheme {scheme}")));
    }
    let n = n.unwrap_or(DEFAULT_N);
    let salt = crate::random_32()?;
    let iv: [u8; 12] = crate::random_32()?[..12].try_into().expect("12 bytes");
    let key = derive_key(password, &salt, n)?;
    let cipher = Aes256Gcm::new_from_slice(key.as_slice()).map_err(|e| Error::Keystore(e.to_string()))?;
    let sealed = cipher
        .encrypt(&Nonce::from(iv), Payload { msg: secret, aad: &aad(scheme, public_id) })
        .map_err(|e| Error::Keystore(e.to_string()))?;
    let (ciphertext, tag) = sealed.split_at(sealed.len() - 16);
    Ok(KeystoreV1 {
        version: 1,
        kind: "newl1-keystore".into(),
        scheme: scheme.into(),
        public_id: public_id.into(),
        kdf: Kdf { name: "scrypt".into(), n, r: R, p: P, salt: hex::encode(salt) },
        cipher: Cipher { name: "aes-256-gcm".into(), iv: hex::encode(iv), tag: hex::encode(tag) },
        ciphertext: hex::encode(ciphertext),
    })
}

/// Shown for a wrong password and for any tampering: the two are indistinguishable by design.
pub const WRONG_PASSWORD: &str = "wrong password or corrupted keystore";

/// Decrypt and return the 32-byte secret (zeroed on drop).
pub fn decrypt_keystore(ks: &KeystoreV1, password: &str) -> Result<Zeroizing<[u8; 32]>, Error> {
    if ks.version != 1 || ks.kind != "newl1-keystore" {
        return Err(Error::Keystore("not an AtomicKit keystore v1".into()));
    }
    if ks.kdf.name != "scrypt" || ks.cipher.name != "aes-256-gcm" {
        return Err(Error::Keystore("unsupported keystore algorithms".into()));
    }
    if ks.kdf.r != R || ks.kdf.p != P || ks.kdf.n < 1 << 10 || ks.kdf.n > 1 << 20 {
        return Err(Error::Keystore("keystore scrypt parameters out of range".into()));
    }
    let wrong = || Error::Keystore(WRONG_PASSWORD.into());
    let salt = hex::decode(&ks.kdf.salt).map_err(|_| wrong())?;
    let iv: [u8; 12] = hex::decode(&ks.cipher.iv).map_err(|_| wrong())?.try_into().map_err(|_| wrong())?;
    let mut sealed = hex::decode(&ks.ciphertext).map_err(|_| wrong())?;
    sealed.extend(hex::decode(&ks.cipher.tag).map_err(|_| wrong())?);
    let key = derive_key(password, &salt, ks.kdf.n)?;
    let cipher = Aes256Gcm::new_from_slice(key.as_slice()).map_err(|_| wrong())?;
    let plain = Zeroizing::new(
        cipher
            .decrypt(&Nonce::from(iv), Payload { msg: &sealed, aad: &aad(&ks.scheme, &ks.public_id) })
            .map_err(|_| wrong())?,
    );
    let out: [u8; 32] = plain.as_slice().try_into().map_err(|_| wrong())?;
    Ok(Zeroizing::new(out))
}

pub fn is_keystore(v: &Value) -> bool {
    v.get("kind").and_then(Value::as_str) == Some("newl1-keystore")
}
