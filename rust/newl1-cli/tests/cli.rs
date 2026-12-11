//! Runs the `atomickit` binary against a local mock node.

#[path = "../../newl1/tests/common/mock.rs"]
mod mock;
use mock::{start, Reply};

use serde_json::{json, Value};
use std::process::{Command, Output};

const GENESIS: &str = "0x0f4f5040d324d3e37425180a52bf717e299861b25a55a3e13138ff3850c68a13";

fn newl1(args: &[&str], envs: &[(&str, &str)]) -> Output {
    let mut c = Command::new(env!("CARGO_BIN_EXE_atomickit"));
    c.args(args).env_remove("NEWL1_PASSWORD").env_remove("NEWL1_REGISTRY").env_remove("NEWL1_TRUSTED_SIGNERS");
    for (k, v) in envs {
        c.env(k, v);
    }
    c.output().unwrap()
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn err(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).into_owned()
}

fn node() -> mock::MockRpc {
    start(|method, _| match method {
        "eth_chainId" => Reply::Result(json!("0x451")),
        "web3_clientVersion" => Reply::Result(json!("newl1/mock")),
        "eth_getBlockByNumber" => Reply::Result(json!({ "hash": GENESIS })),
        "eth_gasPrice" => Reply::Result(json!("0x3b9aca00")),
        "eth_getTransactionCount" => Reply::Result(json!("0x0")),
        "eth_call" => Reply::Result(json!("0x")),
        "eth_estimateGas" => Reply::Result(json!("0xc350")),
        "eth_sendRawTransaction" => Reply::Error(-32000, "insufficient funds for gas * price + value"),
        _ => Reply::Error(-32601, "method not found"),
    })
}

fn tmp(name: &str) -> String {
    let dir = std::env::temp_dir().join(format!("newl1-cli-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name).to_string_lossy().into_owned()
}

#[test]
fn help_version_and_unknown() {
    assert_eq!(out(&newl1(&["--version"], &[])), "0.0.1\n");
    assert!(out(&newl1(&[], &[])).contains("Usage: atomickit <command>"));
    assert_eq!(newl1(&["nope"], &[]).status.code(), Some(2));
    let scan = newl1(&["scan"], &[]);
    assert_eq!(scan.status.code(), Some(2));
    assert!(err(&scan).contains("TypeScript CLI"));
    let bad = newl1(&["limits", "--x"], &[]);
    assert!(bad.status.success(), "limits ignores arguments, like the TS CLI");
    assert_eq!(newl1(&["doctor", "--nope"], &[]).status.code(), Some(1));
}

#[test]
fn doctor_against_mock_node() {
    let m = node();
    let o = newl1(&["doctor", "--profile", "newl1-devnet-2", "--rpc", &m.url, "--json"], &[]);
    assert_eq!(o.status.code(), Some(0), "{}", err(&o));
    let r: Value = serde_json::from_str(&out(&o)).unwrap();
    assert_eq!(r["capabilities"]["chainId"], json!(1105));
    let o = newl1(&["doctor", "--profile", "bsc-testnet", "--rpc", &m.url], &[]);
    assert_eq!(o.status.code(), Some(1), "chain mismatch fails");
    assert!(out(&o).contains("Not ready"));
}

#[test]
fn keygen_registry_and_send_dry_run() {
    let pw = [("NEWL1_PASSWORD", "pw for tests")];
    let ks = tmp("root.json");
    let _ = std::fs::remove_file(&ks);
    assert!(
        newl1(&["keygen", "--scheme", "secp256k1", "--out", &ks], &[]).status.code() == Some(1),
        "no TTY, no password"
    );
    let o = newl1(&["keygen", "--scheme", "secp256k1", "--out", &ks], &pw);
    assert!(o.status.success(), "{}", err(&o));
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(std::fs::metadata(&ks).unwrap().permissions().mode() & 0o777, 0o600);
    }
    let key: Value = serde_json::from_str(&std::fs::read_to_string(&ks).unwrap()).unwrap();
    let addr = key["publicId"].as_str().unwrap().to_string();
    assert_eq!(key["kdf"]["n"], json!(131072));

    // Registry: sign, verify, and enforce trusted signers on load.
    let reg = tmp("reg.json");
    std::fs::write(&reg, r#"{"version":1,"updatedAt":"2026-12-11T00:00:00.000Z","profiles":[{"id":"x","chainId":5}]}"#)
        .unwrap();
    assert!(newl1(&["registry", "sign", &reg, "--key", &ks], &pw).status.success());
    assert!(newl1(&["registry", "verify", &reg, "--signer", &addr], &[]).status.success());
    let other = "0x1111111111111111111111111111111111111111";
    assert_eq!(newl1(&["registry", "verify", &reg, "--signer", other], &[]).status.code(), Some(1));
    let listed = newl1(&["profiles"], &[("NEWL1_REGISTRY", reg.as_str()), ("NEWL1_TRUSTED_SIGNERS", addr.as_str())]);
    assert!(out(&listed).lines().any(|l| l == "x"), "{}", err(&listed));
    let refused = newl1(&["profiles"], &[("NEWL1_REGISTRY", reg.as_str()), ("NEWL1_TRUSTED_SIGNERS", other)]);
    assert_eq!(refused.status.code(), Some(1));
    assert!(err(&refused).contains("registry rejected"));

    // Dry run: the printed tx decodes and is signed by the keystore's key.
    let m = node();
    let o = newl1(
        &[
            "send",
            "--profile",
            "newl1-devnet-2",
            "--rpc",
            &m.url,
            "--key",
            &ks,
            "--call",
            &format!("{other}:7"),
            "--dry-run",
        ],
        &pw,
    );
    assert!(o.status.success(), "{}", err(&o));
    let raw = out(&o).lines().find(|l| l.starts_with("0x76")).unwrap().to_string();
    let tx = newl1::tx::parse_batch(&newl1::hex::decode(&raw).unwrap()).unwrap();
    assert_eq!((tx.chain_id, tx.gas), (1105, newl1::limits::gas_with_margin(21_000 + 29_000, 15)));
    assert_eq!(m.count("eth_sendRawTransaction"), 0, "dry run sends nothing");
    // A real send reaches the node and reports its error.
    let o = newl1(
        &["send", "--profile", "newl1-devnet-2", "--rpc", &m.url, "--key", &ks, "--call", other, "--gas", "60000"],
        &pw,
    );
    assert_eq!(o.status.code(), Some(1));
    assert!(err(&o).contains("insufficient funds"));
    let o = newl1(
        &["send", "--profile", "newl1-devnet-2", "--rpc", &m.url, "--key", &ks, "--call", other],
        &[("NEWL1_PASSWORD", "wrong")],
    );
    assert!(err(&o).contains("wrong password"));
}

#[test]
fn bundle_check_and_codec_probe() {
    let f = tmp("bundle.json");
    std::fs::write(&f, r#"["0x01","0x0203"]"#).unwrap();
    assert!(newl1(&["bundle-check", &f], &[]).status.success());
    std::fs::write(&f, "[]").unwrap();
    assert_eq!(newl1(&["bundle-check", &f], &[]).status.code(), Some(1));
    let m = node();
    let o = newl1(&["codec-probe", "--rpc", &m.url, "--json"], &[]);
    assert_eq!(o.status.code(), Some(1), "self-sponsored was not hash-confirmed");
    let r: Value = serde_json::from_str(&out(&o)).unwrap();
    assert!(r.as_array().unwrap().iter().all(|x| x["verdict"] == "decoded"));
}
