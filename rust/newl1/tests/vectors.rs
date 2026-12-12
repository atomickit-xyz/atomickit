//! Byte-for-byte checks against vectors exported from the TypeScript SDK
//! (packages/sdk/scripts/rust-vectors.mjs). Regenerate with `pnpm rust:vectors`.

use alloy_primitives::hex;
use newl1::pq::{derive_scheme_seed, PqScheme};
use newl1::tx::*;
use newl1::{Address, Bytes, Secp256k1Key, U256};
use serde_json::Value;
use std::str::FromStr;

const CODEC: &str = include_str!("vectors/codec.json");
const PQ: &str = include_str!("vectors/pq.json");

fn s<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(Value::as_str)
}

fn bytes(v: &str) -> Vec<u8> {
    hex::decode(v).unwrap()
}

fn hx(b: impl AsRef<[u8]>) -> String {
    format!("0x{}", hex::encode(b))
}

fn num<T: FromStr>(v: &Value, k: &str) -> T
where
    T::Err: std::fmt::Debug,
{
    match v.get(k) {
        Some(Value::String(x)) => x.parse().unwrap(),
        Some(Value::Number(n)) => n.to_string().parse().unwrap(),
        None => "0".parse().unwrap(),
        other => panic!("{k}: unexpected {other:?}"),
    }
}

fn addr(v: &str) -> Address {
    Address::from_str(v).unwrap()
}

fn key(hex_key: &str) -> Secp256k1Key {
    Secp256k1Key::from_slice(&bytes(hex_key)).unwrap()
}

fn fields(f: &Value) -> BatchFields {
    let calls = f["calls"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| BatchCall {
            to: s(c, "to").map(addr),
            value: s(c, "value").map_or(U256::ZERO, |v| U256::from_str_radix(v, 10).unwrap()),
            data: s(c, "data").map_or_else(Bytes::new, |d| Bytes::from(bytes(d))),
        })
        .collect();
    let key_authorization = f.get("keyAuthorization").map(|k| KeyAuthorization {
        chain_id: num(k, "chainId"),
        key_type: num(k, "keyType"),
        key_id: Bytes::from(bytes(s(k, "keyId").unwrap())),
        account: s(k, "account").map(addr),
        f4: num(k, "f4"),
        f5: None,
        f6: None,
        f7: num(k, "f7"),
        signature: s(k, "signature").map(|x| Bytes::from(bytes(x))),
    });
    BatchFields {
        chain_id: num(f, "chainId"),
        nonce: num(f, "nonce"),
        calls,
        gas: num(f, "gas"),
        max_fee_per_gas: num(f, "maxFeePerGas"),
        max_priority_fee_per_gas: num(f, "maxPriorityFeePerGas"),
        valid_after: f.get("validAfter").map(|_| num(f, "validAfter")),
        valid_before: f.get("validBefore").map(|_| num(f, "validBefore")),
        key_authorization,
        sponsored: f.get("sponsored").and_then(Value::as_bool).unwrap_or(false),
    }
}

#[test]
fn codec_matches_typescript() {
    let v: Value = serde_json::from_str(CODEC).unwrap();
    let keys = &v["keys"];
    let root = key(s(keys, "rootKey").unwrap());
    let access = key(s(keys, "accessKey").unwrap());
    let sponsor = key(s(keys, "sponsorKey").unwrap());
    let account = addr(s(keys, "account").unwrap());
    assert_eq!(root.address(), account);

    let cases = v["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 6);
    for c in cases {
        let name = s(c, "name").unwrap();
        let mut tx = build_batch(fields(&c["fields"])).unwrap();
        assert_eq!(hx(batch_sign_payload(&tx)), s(c, "signPayload").unwrap(), "{name}: sign payload");
        assert_eq!(
            hx(access_key_sign_payload(&tx, account)),
            s(c, "accessKeySignPayload").unwrap(),
            "{name}: access-key payload"
        );

        if let Some(k) = &tx.key_authorization {
            assert_eq!(hx(key_authorization_hash(k)), s(c, "keyAuthorizationHash").unwrap(), "{name}: key auth hash");
            let resigned = sign_key_authorization(k, &root).unwrap();
            assert_eq!(resigned.signature, k.signature, "{name}: key auth signature");
        }
        if tx.sponsored {
            assert_eq!(
                hx(fee_payer_sign_payload(&tx, account)),
                s(c, "feePayerSignPayload").unwrap(),
                "{name}: sponsor payload"
            );
            tx = sign_fee_payer(&tx, account, &sponsor).unwrap();
            assert_eq!(
                hx(tx.fee_payer_signature.as_ref().unwrap()),
                s(c, "feePayerSignature").unwrap(),
                "{name}: sponsor sig"
            );
            // Sponsoring does not change what the account signs.
            assert_eq!(hx(batch_sign_payload(&tx)), s(c, "signPayload").unwrap(), "{name}: payload after sponsor");
        }

        let root_signed = sign_batch_secp256k1(&tx, &root).unwrap();
        assert_eq!(hx(&root_signed), s(c, "rootSigned").unwrap(), "{name}: root-signed bytes");
        let ak_signed = sign_batch_with_access_key(&tx, account, &access).unwrap();
        assert_eq!(hx(&ak_signed), s(c, "accessKeySigned").unwrap(), "{name}: access-key-signed bytes");

        // parse -> re-serialize is the identity, and the signature recovers the account.
        for raw in [&root_signed, &ak_signed] {
            let parsed = parse_batch(raw).unwrap();
            let sig = parsed.signature.clone().unwrap();
            assert_eq!(&serialize_signed_batch(&parsed, &sig).unwrap(), raw, "{name}: round trip");
            assert_eq!(parsed.calls, tx.calls, "{name}: calls");
            assert_eq!(parsed.sponsored, tx.sponsored, "{name}: sponsored flag");
        }
        let parsed = parse_batch(&root_signed).unwrap();
        let recovered = newl1::secp::recover_address(&batch_sign_payload(&parsed), &parsed.signature.unwrap()).unwrap();
        assert_eq!(recovered, account, "{name}: recovery");
    }
}

#[test]
fn validation_errors() {
    let a = Address::repeat_byte(0xaa);
    let base = || BatchFields {
        chain_id: 1105,
        gas: 100_000,
        calls: vec![BatchCall { to: Some(a), ..Default::default() }],
        ..Default::default()
    };
    let code = |f: BatchFields| match build_batch(f) {
        Err(newl1::Error::Validation(i)) => i.iter().map(|i| i.code).collect::<Vec<_>>(),
        other => panic!("expected a validation error, got {other:?}"),
    };
    assert_eq!(code(BatchFields { calls: vec![], ..base() }), ["BATCH_EMPTY"]);
    assert_eq!(code(BatchFields { gas: 16_777_217, ..base() }), ["BATCH_GAS_CAP"]);
    let create = BatchCall { to: None, ..Default::default() };
    assert_eq!(
        code(BatchFields { calls: vec![base().calls[0].clone(), create.clone()], ..base() }),
        ["BATCH_CREATE_NOT_FIRST"]
    );
    assert_eq!(
        code(BatchFields { calls: vec![create], key_authorization: Some(KeyAuthorization::default()), ..base() }),
        ["BATCH_CREATE_WITH_KEYAUTH"]
    );
    let big = BatchCall { to: Some(a), data: Bytes::from(vec![1u8; 130 * 1024]), ..Default::default() };
    let tx = build_batch(BatchFields { calls: vec![big], ..base() }).unwrap();
    assert!(
        matches!(serialize_signed_batch(&tx, &[0u8; 65]), Err(newl1::Error::Validation(i)) if i[0].code == "BATCH_TOO_LARGE")
    );
}

#[test]
fn parse_rejects_bad_input() {
    assert!(parse_batch(&[]).is_err());
    assert!(parse_batch(&bytes("02c0")).is_err()); // wrong type byte
    assert!(parse_batch(&bytes("76c0")).is_err()); // wrong field count
    let self_sponsor = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
    let tx = build_batch(BatchFields {
        chain_id: 1105,
        gas: 21_000,
        sponsored: true,
        calls: vec![BatchCall { to: Some(Address::ZERO), ..Default::default() }],
        ..Default::default()
    })
    .unwrap();
    assert!(sign_fee_payer(&tx, self_sponsor.address(), &self_sponsor).is_err());
}

#[test]
fn pq_seeds_match_typescript() {
    let v: Value = serde_json::from_str(PQ).unwrap();
    for c in v.as_array().unwrap() {
        let master: [u8; 32] = bytes(s(c, "masterSeed").unwrap()).try_into().unwrap();
        assert_eq!(hx(derive_scheme_seed(&master, PqScheme::MlDsa44)), s(c, "derivedSeed").unwrap());
        assert_eq!(hx(derive_scheme_seed(&master, PqScheme::SlhDsaSha2_128s)), s(c, "slhDsaSha2DerivedSeed").unwrap());
        assert_eq!(hx(derive_scheme_seed(&master, PqScheme::SlhDsaShake128s)), s(c, "slhDsaShakeDerivedSeed").unwrap());
    }
}

#[cfg(feature = "pq")]
#[test]
fn ml_dsa_44_matches_typescript() {
    use newl1::pq::{ml_dsa_44_verify, MlDsa44KeyPair};
    let v: Value = serde_json::from_str(PQ).unwrap();
    for c in v.as_array().unwrap() {
        let master: [u8; 32] = bytes(s(c, "masterSeed").unwrap()).try_into().unwrap();
        let digest: [u8; 32] = bytes(s(c, "digest").unwrap()).try_into().unwrap();
        let kp = MlDsa44KeyPair::from_master_seed(&master);
        assert_eq!(hx(&kp.public_key), s(c, "publicKey").unwrap());
        assert_eq!(hx(kp.secret_key()), s(c, "secretKey").unwrap());
        let det = kp.sign_deterministic(&digest).unwrap();
        assert_eq!(hx(&det), s(c, "deterministicSignature").unwrap());
        assert!(ml_dsa_44_verify(&kp.public_key, &digest, &det));
        let hedged = kp.sign(&digest).unwrap();
        assert!(ml_dsa_44_verify(&kp.public_key, &digest, &hedged));
        let mut other = digest;
        other[0] ^= 1;
        assert!(!ml_dsa_44_verify(&kp.public_key, &other, &det));
        assert!(!ml_dsa_44_verify(&kp.public_key, &digest, &det[1..]));
    }
}

#[cfg(feature = "pq")]
#[test]
fn slh_dsa_matches_typescript() {
    use newl1::pq::{slh_dsa_verify, SlhDsaKeyPair, SLH_DSA_128S_SIGNATURE_LEN};
    let v: Value = serde_json::from_str(include_str!("vectors/slh-dsa.json")).unwrap();
    let cases = v.as_array().unwrap();
    assert_eq!(cases.len(), 4);
    for (i, c) in cases.iter().enumerate() {
        let scheme = match s(c, "scheme").unwrap() {
            "slh-dsa-sha2-128s" => PqScheme::SlhDsaSha2_128s,
            "slh-dsa-shake-128s" => PqScheme::SlhDsaShake128s,
            other => panic!("unknown scheme {other}"),
        };
        let master: [u8; 32] = bytes(s(c, "masterSeed").unwrap()).try_into().unwrap();
        let digest: [u8; 32] = bytes(s(c, "digest").unwrap()).try_into().unwrap();
        let kp = SlhDsaKeyPair::from_master_seed(scheme, &master).unwrap();
        assert_eq!(hx(&kp.public_key), s(c, "publicKey").unwrap(), "{scheme:?}: public key");
        assert_eq!(hx(kp.secret_key()), s(c, "secretKey").unwrap(), "{scheme:?}: secret key");
        let det = kp.sign_deterministic(&digest).unwrap();
        assert_eq!(det.len(), SLH_DSA_128S_SIGNATURE_LEN);
        assert_eq!(hx(&det), s(c, "deterministicSignature").unwrap(), "{scheme:?}: deterministic signature");
        assert!(slh_dsa_verify(scheme, &kp.public_key, &digest, &det));
        let mut other = digest;
        other[31] ^= 1;
        assert!(!slh_dsa_verify(scheme, &kp.public_key, &other, &det));
        let wrong_scheme =
            if scheme == PqScheme::SlhDsaSha2_128s { PqScheme::SlhDsaShake128s } else { PqScheme::SlhDsaSha2_128s };
        assert!(!slh_dsa_verify(wrong_scheme, &kp.public_key, &digest, &det));
        assert!(!slh_dsa_verify(PqScheme::MlDsa44, &kp.public_key, &digest, &det));
        assert!(!slh_dsa_verify(scheme, &kp.public_key, &digest, &det[1..]));
        if i < 2 {
            // Hedged signatures differ from the deterministic one but still verify.
            let hedged = kp.sign(&digest).unwrap();
            assert_ne!(hedged, det);
            assert!(slh_dsa_verify(scheme, &kp.public_key, &digest, &hedged));
        }
    }
    assert!(SlhDsaKeyPair::from_master_seed(PqScheme::MlDsa44, &[0; 32]).is_err());
}

#[cfg(feature = "pq")]
#[test]
fn pq_access_key_matches_typescript() {
    use newl1::pq_account::*;
    let v: Value = serde_json::from_str(include_str!("vectors/pq-account.json")).unwrap();
    let master: [u8; 32] = bytes(s(&v, "masterSeed").unwrap()).try_into().unwrap();
    let account = addr(s(&v, "account").unwrap());
    let root = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
    assert_eq!(root.address(), account);
    assert_eq!(v["keyType"], PQ_KEY_TYPE);
    assert_eq!(s(&v, "signaturePrefix").unwrap(), hx([PQ_SIGNATURE_PREFIX]));

    let key = PqAccessKey::from_master_seed(&master).unwrap().deterministic();
    assert_eq!(hx(key.public_key()), s(&v, "publicKey").unwrap());
    assert_eq!(key.key_id(), addr(s(&v, "keyId").unwrap()), "key ID (ox deriveSlhDsa128Address)");

    // The grant Rust builds equals the one TS built and signed.
    let grant = build_pq_key_authorization(1105, account, &key, &root).unwrap();
    let f = fields(&v["fields"]);
    assert_eq!(Some(&grant), f.key_authorization.as_ref());
    assert_eq!(hx(key_authorization_hash(&grant)), s(&v, "keyAuthorizationHash").unwrap());

    let tx = build_batch(f).unwrap();
    assert_eq!(hx(access_key_sign_payload(&tx, account)), s(&v, "accessKeySignPayload").unwrap());
    let raw = sign_batch_with_pq_access_key(&tx, account, &key).unwrap();
    assert_eq!(hx(&raw), s(&v, "deterministicSigned").unwrap(), "deterministic PQ batch");

    let ok = PqVerification { ok: true, account: Some(account), key_id: Some(key.key_id()) };
    assert_eq!(verify_pq_batch_signature(&raw).unwrap(), ok);

    // Hedged signing (the default) verifies too.
    let hedged_key = PqAccessKey::from_master_seed(&master).unwrap();
    let hedged = sign_batch_with_pq_access_key(&tx, account, &hedged_key).unwrap();
    assert_ne!(hedged, raw);
    assert_eq!(verify_pq_batch_signature(&hedged).unwrap(), ok);

    // A signature made for another account does not verify when moved to this one.
    let other = Address::repeat_byte(0xbb);
    let mut moved =
        parse_batch(&sign_batch_with_pq_access_key(&tx, other, &key).unwrap()).unwrap().signature.unwrap().to_vec();
    moved[1..21].copy_from_slice(account.as_slice());
    let moved_raw = serialize_signed_batch(&tx, &moved).unwrap();
    assert!(!verify_pq_batch_signature(&moved_raw).unwrap().ok);

    // Wrong shapes: secp256k1 access-key signature, and a non-0x06 inner prefix.
    let secp = sign_batch_with_access_key(&tx, account, &root).unwrap();
    assert_eq!(verify_pq_batch_signature(&secp).unwrap(), PqVerification { ok: false, account: None, key_id: None });
    let mut bad_prefix = parse_batch(&raw).unwrap().signature.unwrap().to_vec();
    bad_prefix[21] = 0x05;
    let r = verify_pq_batch_signature(&serialize_signed_batch(&tx, &bad_prefix).unwrap()).unwrap();
    assert_eq!(r, PqVerification { ok: false, account: Some(account), key_id: None });

    assert!(pq_key_id(&[0u8; 31]).is_err());
}

const BSC_PQ: &str = include_str!("vectors/bsc-pq.json");

fn user_operation(o: &Value) -> newl1::erc4337::UserOperation {
    let b = |k: &str| s(o, k).map_or_else(Bytes::new, |x| Bytes::from(bytes(x)));
    let u256 = |k: &str| s(o, k).map_or(U256::ZERO, |x| U256::from_str_radix(x, 10).unwrap());
    newl1::erc4337::UserOperation {
        sender: addr(s(o, "sender").unwrap()),
        nonce: u256("nonce"),
        factory: s(o, "factory").map(addr),
        factory_data: b("factoryData"),
        call_data: b("callData"),
        call_gas_limit: num(o, "callGasLimit"),
        verification_gas_limit: num(o, "verificationGasLimit"),
        pre_verification_gas: u256("preVerificationGas"),
        max_fee_per_gas: num(o, "maxFeePerGas"),
        max_priority_fee_per_gas: num(o, "maxPriorityFeePerGas"),
        paymaster: s(o, "paymaster").map(addr),
        paymaster_verification_gas_limit: num(o, "paymasterVerificationGasLimit"),
        paymaster_post_op_gas_limit: num(o, "paymasterPostOpGasLimit"),
        paymaster_data: b("paymasterData"),
        signature: b("signature"),
    }
}

#[test]
fn user_op_hash_v08_matches_viem() {
    use newl1::erc4337::{user_op_hash_v08, ENTRY_POINT_V08};
    let v: Value = serde_json::from_str(BSC_PQ).unwrap();
    assert_eq!(addr(s(&v, "entryPoint").unwrap()), ENTRY_POINT_V08);
    let ops = v["userOps"].as_array().unwrap();
    assert_eq!(ops.len(), 6);
    for c in ops {
        let name = s(c, "name").unwrap();
        let op = user_operation(&c["userOperation"]);
        let chain_id = c["chainId"].as_u64().unwrap();
        assert_eq!(hx(user_op_hash_v08(&op, ENTRY_POINT_V08, chain_id)), s(c, "userOpHash").unwrap(), "{name}");
        // The signature is not part of the hash.
        let signed = newl1::erc4337::UserOperation { signature: Bytes::from(vec![1u8; 65]), ..op.clone() };
        assert_eq!(
            user_op_hash_v08(&signed, ENTRY_POINT_V08, chain_id),
            user_op_hash_v08(&op, ENTRY_POINT_V08, chain_id)
        );
    }
}

#[cfg(feature = "pq")]
#[test]
fn bsc_pq_owner_matches_typescript() {
    use newl1::bsc_pq::*;
    use newl1::erc4337::{user_op_hash_v08, ENTRY_POINT_V08};
    use newl1::B256;
    let v: Value = serde_json::from_str(BSC_PQ).unwrap();
    let op = user_operation(&v["userOps"][0]["userOperation"]);
    let owners = v["owners"].as_array().unwrap();
    assert_eq!(owners.len(), 2);
    for c in owners {
        let scheme = match s(c, "scheme").unwrap() {
            "ml-dsa-44" => BscPqScheme::MlDsa44,
            "slh-dsa-sha2-128s" => BscPqScheme::SlhDsaSha2_128s,
            other => panic!("unknown scheme {other}"),
        };
        assert_eq!(u64::from(scheme.algorithm_id()), c["algorithmId"].as_u64().unwrap());
        assert_eq!(scheme.user_op_signature_len() as u64, c["signatureBytes"].as_u64().unwrap());
        let master: [u8; 32] = bytes(s(c, "masterSeed").unwrap()).try_into().unwrap();
        let owner = BscPqOwner::from_master_seed(scheme, &master).unwrap().deterministic();
        assert_eq!(hx(owner.public_key()), s(c, "publicKey").unwrap(), "{scheme:?}: public key");
        let owner_hash = owner.owner_key_hash();
        assert_eq!(hx(owner_hash), s(c, "ownerKeyHash").unwrap(), "{scheme:?}: owner hash");

        let (hash, signed) = sign_user_operation_pq(&op, &owner, ENTRY_POINT_V08, 97).unwrap();
        assert_eq!(hx(hash), s(c, "userOpHash").unwrap());
        assert_eq!(hx(&signed.signature), s(c, "deterministicSignature").unwrap(), "{scheme:?}: signature");
        assert_eq!(hx(precompile_input(scheme, &signed.signature, &hash).unwrap()), s(c, "precompileInput").unwrap());
        assert!(verify_pq_user_op_signature(scheme, &signed.signature, &hash, &owner_hash));

        // Same failures as PQAccount._verify: wrong owner, wrong hash, wrong length.
        assert!(!verify_pq_user_op_signature(scheme, &signed.signature, &hash, &B256::repeat_byte(1)));
        let other = user_op_hash_v08(
            &newl1::erc4337::UserOperation { nonce: U256::from(1), ..op.clone() },
            ENTRY_POINT_V08,
            97,
        );
        assert!(!verify_pq_user_op_signature(scheme, &signed.signature, &other, &owner_hash));
        let mut long = signed.signature.to_vec();
        long.push(0);
        assert!(!verify_pq_user_op_signature(scheme, &long, &hash, &owner_hash));
        assert!(precompile_input(scheme, &long, &hash).is_err());

        // Hedged signing (the default) verifies too.
        let hedged = BscPqOwner::from_master_seed(scheme, &master).unwrap();
        let (_, hedged_op) = sign_user_operation_pq(&op, &hedged, ENTRY_POINT_V08, 97).unwrap();
        assert_ne!(hedged_op.signature, signed.signature);
        assert!(verify_pq_user_op_signature(scheme, &hedged_op.signature, &hash, &owner_hash));
    }
}

#[test]
fn profiles_and_registry_match_typescript() {
    use newl1::profiles::*;
    use newl1::registry::*;
    let v: Value = serde_json::from_str(include_str!("vectors/registry.json")).unwrap();
    let builtins = builtin_profiles();
    assert_eq!(
        builtins.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
        ["newl1-devnet-3", "newl1-devnet-2", "bsc-testnet"]
    );
    assert_eq!(get_profile("newl1-devnet-2", builtins).unwrap().chain_id, Some(1105));
    assert!(get_profile("nope", builtins).is_err());
    let mut unfilled = get_profile("newl1-devnet-3", builtins).unwrap();
    (unfilled.chain_id, unfilled.rpc_urls) = (None, vec![]);
    let (ok, missing) = unfilled.is_usable();
    assert!(!ok);
    assert_eq!(missing, ["chainId", "rpcUrls"]);

    let reg = parse_registry(v["registry"].clone()).unwrap();
    assert_eq!(registry_signing_payload(&reg), s(&v, "signingPayload").unwrap(), "canonical JSON of the registry");
    assert_eq!(canonical_json(&reg.profiles[1]), s(&v, "canonicalOdd").unwrap(), "canonical JSON escaping");
    assert_eq!(hx(registry_hash(&reg)), s(&v, "hash").unwrap());

    // Rust signs the same bytes as TypeScript and accepts TypeScript's signature.
    let root = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
    let unsigned = RegistryFile { signature: None, ..reg.clone() };
    assert_eq!(sign_registry(&unsigned, &root).unwrap(), reg);
    assert_eq!(verify_registry(&reg, &[root.address()]), RegistryTrust::Ok { signer: root.address() });
    assert!(
        matches!(verify_registry(&reg, &[Address::ZERO]), RegistryTrust::Rejected { reason } if reason.contains("not trusted"))
    );
    assert!(
        matches!(verify_registry(&unsigned, &[root.address()]), RegistryTrust::Rejected { reason } if reason == "registry is not signed")
    );
    let mut tampered = reg.clone();
    tampered.updated_at.push('Z');
    assert!(
        matches!(verify_registry(&tampered, &[root.address()]), RegistryTrust::Rejected { reason } if reason.contains("declared signer"))
    );
    assert!(apply_registry(&tampered, Some(&[root.address()])).is_err());
    let applied = apply_registry(&reg, Some(&[root.address()])).unwrap();
    assert_eq!(applied.len(), 4);
    assert_eq!(applied[3].chain_id, Some(424242));

    // Shallow merge, same as mergeRegistry.
    let remote =
        vec![serde_json::json!({ "id": "newl1-devnet-3", "chainId": 777, "rpcUrls": ["https://example.invalid/rpc"] })];
    let merged = merge_registry(&remote, builtins).unwrap();
    let expected: Vec<NetworkProfile> = serde_json::from_value(v["merged"].clone()).unwrap();
    assert_eq!(merged, expected);

    // parse_registry rejects what the TypeScript one rejects.
    assert!(parse_registry(serde_json::json!({ "version": 2, "updatedAt": "", "profiles": [] })).is_err());
    let bad_url =
        serde_json::json!({ "version": 1, "updatedAt": "", "profiles": [{ "id": "x", "rpcUrls": ["ftp://x"] }] });
    assert!(parse_registry(bad_url).is_err());
    let bad_chain = serde_json::json!({ "version": 1, "updatedAt": "", "profiles": [{ "id": "x", "chainId": -1 }] });
    assert!(parse_registry(bad_chain).is_err());
}
