"""Known-answer cross-check of the SDK's ML-DSA-44 against dilithium-py (independent implementation).

Usage: python -I scripts/kat/ml_dsa_check.py vectors.json
Checks, per vector: key derivation from the same seed gives identical keys; deterministic
signatures are byte-identical; each library verifies the other's signatures.
"""
import json
import sys

try:
    from dilithium_py.ml_dsa import ML_DSA_44 as M
except ImportError:
    sys.exit("dilithium-py is not installed for this python: pip install dilithium-py==1.5.1")

vectors = json.load(open(sys.argv[1]))["ml-dsa-44"]
failures = 0
for i, v in enumerate(vectors):
    b = bytes.fromhex
    pk, sk = M.key_derive(b(v["derivedSeed"]))
    checks = {
        "public key identical": pk.hex() == v["publicKey"],
        "secret key identical": sk.hex() == v["secretKey"],
        "deterministic signature identical": M.sign(sk, b(v["digest"]), deterministic=True).hex() == v["deterministicSignature"],
        "SDK hedged signature verifies": M.verify(pk, b(v["digest"]), b(v["signature"])),
        "tampered digest rejected": not M.verify(pk, bytes([b(v["digest"])[0] ^ 1]) + b(v["digest"])[1:], b(v["signature"])),
    }
    for name, ok in checks.items():
        print(f"  {'ok  ' if ok else 'FAIL'}  vector {i}: {name}")
        failures += 0 if ok else 1
    v["foreignSignature"] = M.sign(sk, b(v["digest"])).hex()

json.dump({"ml-dsa-44": vectors}, open(sys.argv[1] + ".foreign.json", "w"))
print(f"{len(vectors)} vectors, {failures} failures")
sys.exit(1 if failures else 0)
