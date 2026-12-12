//! RPC, transaction flow, bundles, doctor, client, codec probe, keystore and signer, against a
//! local mock node and vectors from the TypeScript SDK.

mod common;
use common::mock::{start, Reply};

use alloy_primitives::hex;
use newl1::bundle::{send_bundle, SubmissionPath};
use newl1::client::{NewL1Client, SendBatchOptions};
use newl1::codec_probe::{classify_probe, probe_codec, ProbeVerdict};
use newl1::probe::{assert_safe_to_sign, probe_network, CheckStatus};
use newl1::profiles::{builtin_profiles, get_profile, NetworkProfile};
use newl1::rpc::{quantity_u64, rpc_call, RpcError};
use newl1::tx::{parse_batch, sign_batch_secp256k1, BatchCall};
use newl1::txflow::*;
use newl1::{Address, Error, Secp256k1Key, B256};
use serde_json::{json, Value};
use std::str::FromStr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

const DEVNET2_GENESIS: &str = "0x0f4f5040d324d3e37425180a52bf717e299861b25a55a3e13138ff3850c68a13";

fn profile(id: &str) -> NetworkProfile {
    get_profile(id, builtin_profiles()).unwrap()
}

fn fast() -> Option<PollOptions> {
    Some(PollOptions::new(Duration::from_millis(400), Duration::from_millis(10)))
}

#[test]
fn rpc_errors_map_like_typescript() {
    let m = start(|method, _| match method {
        "ok" => Reply::Result(json!("0x2a")),
        "rpc_err" => Reply::Error(-38001, "nonce too low"),
        _ => Reply::Http(503),
    });
    assert_eq!(quantity_u64(&rpc_call::<String>(&m.url, "ok", json!([])).unwrap()).unwrap(), 42);
    match rpc_call::<Value>(&m.url, "rpc_err", json!([])) {
        Err(Error::Rpc(e)) => {
            assert_eq!((e.code, e.message.as_str()), (-38001, "nonce too low"));
            assert!(!e.retryable());
        }
        other => panic!("{other:?}"),
    }
    match rpc_call::<Value>(&m.url, "http", json!([])) {
        Err(Error::Rpc(e)) => assert_eq!(e.code, -32503),
        other => panic!("{other:?}"),
    }
    assert!(RpcError { code: -38004, message: String::new(), data: None }.retryable());
    assert!(matches!(rpc_call::<Value>("http://127.0.0.1:1", "x", json!([])), Err(Error::Transport(_))));
}

#[test]
fn send_raw_retries_only_minus_38004() {
    let n = Arc::new(AtomicU64::new(0));
    let c = Arc::clone(&n);
    let m = start(move |_, _| {
        if c.fetch_add(1, Ordering::SeqCst) < 2 {
            Reply::Error(-38004, "pool busy")
        } else {
            Reply::Result(json!(format!("0x{}", "ab".repeat(32))))
        }
    });
    let o = RetryOptions { retries: 5, base_delay: Duration::from_millis(1) };
    assert_eq!(send_raw_with_retry(&m.url, &[0x76], o).unwrap(), B256::repeat_byte(0xab));
    assert_eq!(m.count("eth_sendRawTransaction"), 3);
    assert_eq!(m.params("eth_sendRawTransaction")[0], json!(["0x76"]));

    let m = start(|_, _| Reply::Error(-38001, "nonce too low"));
    assert!(send_raw_with_retry(&m.url, &[0x76], o).is_err());
    assert_eq!(m.count("eth_sendRawTransaction"), 1);
}

fn receipt(hash: &Value, status: &str, block: u64, index: u64) -> Value {
    json!({ "transactionHash": hash, "status": status, "blockNumber": format!("0x{block:x}"),
            "transactionIndex": format!("0x{index:x}"), "gasUsed": "0x5208", "type": "0x76" })
}

#[test]
fn receipts_nonces_and_bundle_tracking() {
    let polls = Arc::new(AtomicU64::new(0));
    let p = Arc::clone(&polls);
    let m = start(move |method, params| match method {
        "eth_getTransactionReceipt" if p.fetch_add(1, Ordering::SeqCst) < 2 => Reply::Result(Value::Null),
        "eth_getTransactionReceipt" => Reply::Result(receipt(&params[0], "0x1", 7, 0)),
        _ => Reply::Http(500),
    });
    let r = wait_for_receipt(&m.url, &B256::repeat_byte(1), fast()).unwrap();
    assert!(r.success());
    assert_eq!(r.other["type"], json!("0x76"));
    assert_eq!(m.count("eth_getTransactionReceipt"), 3);

    // Nonce manager: the send uses the ordered-tip nonce and returns once it is consumed.
    let next = Arc::new(AtomicU64::new(3));
    let n = Arc::clone(&next);
    let m = start(move |method, _| match method {
        "eth_getTransactionCount" => Reply::Result(json!(format!("0x{:x}", n.load(Ordering::SeqCst)))),
        _ => Reply::Http(500),
    });
    let nm = NonceManager::with_options(&m.url, PollOptions::new(Duration::from_secs(2), Duration::from_millis(5)));
    let n2 = Arc::clone(&next);
    let hash = nm
        .run(Address::ZERO, |nonce| {
            assert_eq!(nonce, 3);
            n2.store(4, Ordering::SeqCst);
            Ok(B256::repeat_byte(9))
        })
        .unwrap();
    assert_eq!(hash, B256::repeat_byte(9));
    let stuck =
        NonceManager::with_options(&m.url, PollOptions::new(Duration::from_millis(50), Duration::from_millis(5)));
    assert!(stuck.run(Address::ZERO, |_| Ok(B256::ZERO)).is_err(), "nonce never consumed -> timeout");

    // Bundle tracking: contiguous success, mixed outcome, and expiry.
    let txs = vec![vec![1u8], vec![2u8], vec![3u8]];
    let hashes: Vec<String> = txs.iter().map(|t| raw_tx_hash(t).to_string()).collect();
    let h = hashes.clone();
    let m = start(move |_, params| {
        let i = h.iter().position(|x| Some(x.as_str()) == params[0].as_str()).unwrap();
        Reply::Result(receipt(&params[0], if i == 1 { "0x0" } else { "0x1" }, 10, 4 + i as u64))
    });
    let t = track_bundle(&m.url, &txs, fast()).unwrap();
    assert_eq!(t.contiguous, Some(true));
    assert!(t.mixed_outcome);
    assert!(!t.expired);
    assert_eq!(t.txs[1].status, TrackedStatus::Reverted);
    let m = start(|_, _| Reply::Result(Value::Null));
    let t = track_bundle(&m.url, &txs, Some(PollOptions::new(Duration::from_millis(30), Duration::from_millis(5))))
        .unwrap();
    assert!(t.expired);
    assert_eq!(t.contiguous, None);
}

#[test]
fn access_key_reads() {
    let m = start(|_, params| {
        if params[1] == json!(Address::ZERO) {
            Reply::Result(
                json!({ "sigType": "0x0", "expiry": "0x0", "isRevoked": false, "isAdmin": false, "scoped": false, "spendLimit": "0x0", "spendPeriod": "0x0", "spent": "0x0" }),
            )
        } else {
            Reply::Result(
                json!({ "sigType": "0x7", "expiry": "0x10", "isAdmin": true, "spendLimit": "0x64", "spent": "0x1" }),
            )
        }
    });
    let none = get_access_key(&m.url, Address::ZERO, Address::ZERO, "latest").unwrap();
    assert!(!none.registered);
    assert_eq!(none.sig_type, "secp256k1");
    let k = get_access_key(&m.url, Address::ZERO, Address::repeat_byte(1), "latest").unwrap();
    assert!(k.registered && k.is_admin);
    assert_eq!(k.sig_type, "unknown(7)");
    assert_eq!(k.spend_limit, newl1::U256::from(100));
}

#[test]
fn bundles_check_limits_before_sending() {
    let m = start(|_, _| Reply::Result(json!({ "bundleHash": "0xb0" })));
    let r = send_bundle(&m.url, SubmissionPath::NodeRpc, &["0x01".into()], None).unwrap();
    assert_eq!(r.bundle_id.as_deref(), Some("0xb0"));
    assert_eq!(r.guarantee, "ordered-contiguous");
    assert_eq!(r.warnings[0].code, "BUNDLE_SEMANTICS_UNVERIFIED");
    assert_eq!(m.params("newl1_sendBundle")[0], json!([{ "transactions": ["0x01"] }]));
    assert!(matches!(send_bundle(&m.url, SubmissionPath::NodeRpc, &[], None), Err(Error::Validation(_))));
    assert_eq!(m.count("newl1_sendBundle"), 1, "an invalid bundle is not sent");
}

/// A Devnet-2-like node. `chain` is what eth_chainId reports.
fn devnet_node(chain: u64) -> common::mock::MockRpc {
    start(move |method, params| match method {
        "eth_chainId" => Reply::Result(json!(format!("0x{chain:x}"))),
        "web3_clientVersion" => Reply::Result(json!("newl1/v0.2")),
        "eth_getBlockByNumber" => Reply::Result(json!({ "hash": DEVNET2_GENESIS })),
        "newl1_subscribe" => Reply::Error(-32601, "the method newl1_subscribe does not exist/is not available"),
        "newl1_sendBundle" | "newl1_getKey" => Reply::Error(-32602, "invalid params"),
        "eth_gasPrice" => Reply::Result(json!("0x3b9aca00")),
        "eth_getTransactionCount" => Reply::Result(json!("0x0")),
        "eth_call" if params[0]["to"].as_str().is_some_and(|t| t.ends_with("72")) => {
            Reply::Result(json!(format!("0x{}1", "0".repeat(63))))
        }
        "eth_call" => Reply::Result(json!("0x")),
        "eth_sendRawTransaction" => Reply::Error(-32000, "insufficient funds for gas * price + value"),
        _ => Reply::Error(-32601, "method not found"),
    })
}

#[test]
fn doctor_matches_typescript_rules() {
    let m = devnet_node(1105);
    let r = probe_network(&profile("newl1-devnet-2"), Some(&m.url));
    let status = |name: &str| r.checks.iter().find(|c| c.name == name).map(|c| c.status);
    assert_eq!(status("profile"), Some(CheckStatus::Warn), "Devnet-2 is deprecated");
    assert_eq!(status("chainId"), Some(CheckStatus::Pass));
    assert_eq!(status("genesis"), Some(CheckStatus::Pass));
    assert_eq!(status("newl1 methods"), Some(CheckStatus::Pass));
    assert_eq!(status("gateway"), Some(CheckStatus::Skip));
    assert!(r.ok);
    assert!(!r.capabilities.newl1_methods["newl1_subscribe"]);
    assert!(r.capabilities.newl1_methods["newl1_getKey"]);
    assert_eq!(r.capabilities.client_version.as_deref(), Some("newl1/v0.2"));
    assert!(assert_safe_to_sign(&r, &profile("newl1-devnet-2")).is_ok());

    let wrong = devnet_node(56);
    let r = probe_network(&profile("newl1-devnet-2"), Some(&wrong.url));
    assert!(!r.ok);
    assert!(assert_safe_to_sign(&r, &profile("newl1-devnet-2")).is_err());

    // Devnet-3 as it was before its values were published (the built-in gets filled on day one).
    let mut unfilled = profile("newl1-devnet-3");
    (unfilled.chain_id, unfilled.rpc_urls, unfilled.genesis_hash) = (None, vec![], None);
    let r = probe_network(&unfilled, None);
    assert_eq!((r.ok, r.checks[0].name.as_str()), (false, "rpc"), "no RPC URL");

    let mut reset = profile("newl1-devnet-2");
    reset.genesis_hash = Some(format!("0x{}", "00".repeat(32)));
    assert!(!probe_network(&reset, Some(&m.url)).ok, "genesis change fails");

    let dead = probe_network(&profile("newl1-devnet-2"), Some("http://127.0.0.1:1"));
    assert!(!dead.ok);
    assert!(dead.checks.iter().any(|c| c.name == "rpc" && c.detail.starts_with("eth_chainId failed")));
}

#[cfg(feature = "pq")]
#[test]
fn doctor_finds_bsc_precompiles_and_precompile_verify() {
    use newl1::bsc_pq::{sign_user_operation_pq, verify_via_precompile, BscPqOwner, BscPqScheme};
    let m = devnet_node(97);
    let r = probe_network(&profile("bsc-testnet"), Some(&m.url));
    assert_eq!(
        r.capabilities.pq_precompiles["slh-dsa-sha2-128s"].as_deref(),
        Some("0x0000000000000000000000000000000000000072")
    );
    assert_eq!(r.capabilities.pq_precompiles["ml-dsa-44"], None);
    // The known-answer input is a real signature: it verifies locally.
    let kat = hex::decode(newl1::probe::known_answer_input(newl1::pq::PqScheme::MlDsa44).unwrap()).unwrap();
    let (pk, rest) = kat.split_at(1312);
    assert!(newl1::pq::ml_dsa_44_verify(pk, &[0xab; 32], &rest[32..]));

    let owner = BscPqOwner::from_master_seed(BscPqScheme::SlhDsaSha2_128s, &[9; 32]).unwrap();
    let (hash, op) = sign_user_operation_pq(&Default::default(), &owner, Address::ZERO, 97).unwrap();
    let bsc = profile("bsc-testnet");
    assert!(
        verify_via_precompile(&bsc, BscPqScheme::SlhDsaSha2_128s, &op.signature, &hash, Some(&m.url), None).unwrap()
    );
    assert!(!verify_via_precompile(&bsc, BscPqScheme::MlDsa44, &[0; 3732], &hash, Some(&m.url), None).unwrap());
    let call = m.params("eth_call").last().unwrap()[0].clone();
    assert!(call["to"].as_str().unwrap().ends_with("101"), "tries every configured candidate");
    assert!(verify_via_precompile(
        &profile("newl1-devnet-2"),
        BscPqScheme::MlDsa44,
        &[0; 3732],
        &hash,
        Some(&m.url),
        None
    )
    .is_err());
}

#[test]
fn client_sends_a_batch_after_doctor() {
    let sent = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let nonce = Arc::new(AtomicU64::new(5));
    let (s, n) = (Arc::clone(&sent), Arc::clone(&nonce));
    let m = start(move |method, params| match method {
        "eth_chainId" => Reply::Result(json!("0x451")),
        "eth_getBlockByNumber" => Reply::Result(json!({ "hash": DEVNET2_GENESIS })),
        "eth_gasPrice" => Reply::Result(json!("0x3b9aca00")),
        "eth_getTransactionCount" => Reply::Result(json!(format!("0x{:x}", n.load(Ordering::SeqCst)))),
        "eth_sendRawTransaction" => {
            s.lock().unwrap().push(params[0].as_str().unwrap().to_string());
            n.store(6, Ordering::SeqCst);
            Reply::Result(json!(format!("0x{}", "cd".repeat(32))))
        }
        _ => Reply::Error(-32601, "method not found"),
    });
    let mut p = profile("newl1-devnet-2");
    p.deprecated = false;
    let client = NewL1Client::new(p, Some(m.url.clone()))
        .with_order_wait(PollOptions::new(Duration::from_secs(2), Duration::from_millis(5)));
    let key = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
    let to = Address::repeat_byte(0xaa);
    let hash = client
        .send_batch(
            vec![BatchCall { to: Some(to), ..Default::default() }],
            SendBatchOptions { from: key.address(), gas: 50_000, ..Default::default() },
            |tx| sign_batch_secp256k1(tx, &key),
        )
        .unwrap();
    assert_eq!(hash, B256::repeat_byte(0xcd));
    let raw = hex::decode(&sent.lock().unwrap()[0]).unwrap();
    let tx = parse_batch(&raw).unwrap();
    assert_eq!((tx.chain_id, tx.nonce, tx.gas), (1105, 5, 50_000));
    assert_eq!((tx.max_priority_fee_per_gas, tx.max_fee_per_gas), (1_000_000_000, 2_000_000_000));
    assert_eq!(m.count("eth_chainId"), 1, "doctor ran once and was cached");

    // A client whose node reports another chain refuses to sign or send.
    let other = devnet_node(56);
    let c = NewL1Client::new(profile("newl1-devnet-2"), Some(other.url.clone()));
    let r = c.send_batch(
        vec![BatchCall { to: Some(to), ..Default::default() }],
        SendBatchOptions { from: key.address(), gas: 50_000, ..Default::default() },
        |tx| sign_batch_secp256k1(tx, &key),
    );
    assert!(matches!(r, Err(Error::Refused(_))));
    assert_eq!(other.count("eth_sendRawTransaction"), 0);
    assert!(matches!(c.send_raw_transaction(&[0x76]), Err(Error::Refused(_))));
}

#[test]
fn codec_probe_sends_every_variant_from_one_empty_key() {
    let m = devnet_node(1105);
    let results = probe_codec(&m.url).unwrap();
    let variants: Vec<&str> = results.iter().map(|r| r.variant.as_str()).collect();
    let mut expected = vec!["root-secp256k1", "access-key-secp256k1", "self-sponsored", "inline-key-grant"];
    if cfg!(feature = "pq") {
        expected.push("pq-access-key");
    }
    assert_eq!(variants, expected);
    assert!(results.iter().all(|r| r.verdict == ProbeVerdict::Decoded && r.sender == results[0].sender));
    // Every probe tx decodes with our own codec, and the self-sponsored one carries a sponsor signature.
    for (raw, r) in m.params("eth_sendRawTransaction").iter().zip(&results) {
        let tx = parse_batch(&hex::decode(raw[0].as_str().unwrap()).unwrap()).unwrap();
        assert_eq!(tx.chain_id, 1105);
        assert_eq!(tx.fee_payer_signature.is_some(), r.variant == "self-sponsored");
    }
}

#[test]
fn classifier_bundle_and_gas_rules_match_typescript() {
    let v: Value = serde_json::from_str(include_str!("vectors/behavior.json")).unwrap();
    for c in v["probeMessages"].as_array().unwrap() {
        let sender = Address::from_str(c["result"]["sender"].as_str().unwrap()).unwrap();
        let got = classify_probe(
            c["variant"].as_str().unwrap(),
            sender,
            c["msg"].as_str().unwrap(),
            c["sent"].as_bool().unwrap(),
        );
        let got = serde_json::to_value(&got).unwrap();
        let mut want = c["result"].clone();
        want["sender"] = json!(sender); // TS keeps checksum case; compare addresses, not case
        assert_eq!(got, want, "{}", c["msg"]);
    }
    for c in v["bundleChecks"].as_array().unwrap() {
        let txs: Vec<String> = serde_json::from_value(c["txs"].clone()).unwrap();
        let gas: Option<Vec<u64>> =
            c["declaredGas"].as_array().map(|a| a.iter().map(|g| g.as_str().unwrap().parse().unwrap()).collect());
        let got = serde_json::to_value(newl1::limits::check_bundle(&txs, gas.as_deref())).unwrap();
        assert_eq!(got, c["issues"]);
    }
    for c in v["gasMargins"].as_array().unwrap() {
        let est: u64 = c["estimated"].as_str().unwrap().parse().unwrap();
        let got = newl1::limits::gas_with_margin(est, c["marginPct"].as_u64().unwrap());
        assert_eq!(got.to_string(), c["result"].as_str().unwrap());
    }
}

#[test]
fn keystores_interoperate_with_typescript() {
    use newl1::keystore::*;
    use newl1::signer::public_id_for;
    let v: Value = serde_json::from_str(include_str!("fixtures/keystore-ts.json")).unwrap();
    let password = v["password"].as_str().unwrap();
    for k in v["keystores"].as_array().unwrap() {
        let ks: KeystoreV1 = serde_json::from_value(k["keystore"].clone()).unwrap();
        let secret = decrypt_keystore(&ks, password).unwrap();
        assert_eq!(format!("0x{}", hex::encode(secret.as_slice())), k["secret"].as_str().unwrap());
        if cfg!(feature = "pq") || ks.scheme == "secp256k1" {
            assert_eq!(public_id_for(&ks.scheme, &secret).unwrap().to_lowercase(), ks.public_id.to_lowercase());
        }
        // NFKC: the ligature in the password equals plain "ff".
        assert!(decrypt_keystore(&ks, &password.replace('\u{FB00}', "ff")).is_ok());
        assert_eq!(decrypt_keystore(&ks, "wrong").unwrap_err(), Error::Keystore(WRONG_PASSWORD.into()));
        let mut moved = ks.clone();
        moved.public_id = "0x00".into();
        assert!(decrypt_keystore(&moved, password).is_err(), "public ID is bound as AAD");
        assert!(is_keystore(&k["keystore"]));
    }
    let secret = [0x33u8; 32];
    let id = public_id_for("secp256k1", &secret).unwrap();
    let ks = encrypt_keystore(&secret, "pw", "secp256k1", &id, Some(1024)).unwrap();
    assert_eq!(*decrypt_keystore(&ks, "pw").unwrap(), secret);
    assert_eq!((ks.kdf.n, ks.kdf.r, ks.kdf.p, ks.cipher.iv.len(), ks.cipher.tag.len()), (1024, 8, 1, 24, 32));
    assert!(encrypt_keystore(&secret, "", "secp256k1", &id, Some(1024)).is_err());
    assert!(encrypt_keystore(&secret, "pw", "rsa", &id, Some(1024)).is_err());
    let mut weak = ks.clone();
    weak.kdf.n = 512;
    assert!(decrypt_keystore(&weak, "pw").is_err());
}

#[test]
fn signers_share_one_interface() {
    use newl1::signer::{newl1_pq_signer, DigestSigner};
    let digest = B256::repeat_byte(4);
    let k = Secp256k1Key::from_slice(&[0x11; 32]).unwrap();
    let signers: Vec<Box<dyn DigestSigner>> = vec![
        Box::new(k.clone()),
        #[cfg(feature = "pq")]
        Box::new(newl1::signer::mldsa44_signer(&[1; 32])),
    ];
    for s in &signers {
        let sig = s.sign_digest(&digest).unwrap();
        match s.scheme() {
            "secp256k1" => {
                assert_eq!(s.public_key().len(), 65);
                assert_eq!(newl1::secp::recover_address(&digest, &sig).unwrap(), s.address().unwrap());
            }
            #[cfg(feature = "pq")]
            "ml-dsa-44" => {
                assert!(newl1::signer::pq_verify(newl1::pq::PqScheme::MlDsa44, &s.public_key(), &digest, &sig))
            }
            other => panic!("{other}"),
        }
    }
    assert!(newl1_pq_signer(&[0; 32]).is_err());
    // EIP-191 round trip.
    let sig = k.sign_message(b"hello").unwrap();
    assert!(sig[64] == 27 || sig[64] == 28);
    assert_eq!(newl1::secp::recover_message_address(b"hello", &sig).unwrap(), k.address());
}
