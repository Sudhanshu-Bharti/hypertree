"""Writes vectors/upstream-1758c48.json with upstream's own reference signer (vectors/sphincs.py, ethereum/lean-sphincs
@ 1758c48), so our WASM build can be checked against it byte for byte. Slow (minutes per signature); run once per pin."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vectors"))
import sphincs  # noqa: E402

CASES = [
    (bytes(32), bytes(range(36))),  # upstream's own __main__ case
    (bytes([1]) * 32, bytes.fromhex("9e30ae83d7f4b3f665f7f5406a76127c40dbdd106f7d40c8e2ca5ed981c9b2b8ac45f2d1")),  # text "gm"
    (bytes([0xFF]) * 32, bytes.fromhex("d1860bde9c2c9c263dc7b49db7b7594b68a9ff6ad945f83727b94e2576c3c3189e578169")),  # text ""
]

vectors = []
for seed, message in CASES:
    pk, sk = sphincs.keygen(seed, sphincs.STANDARD)
    sig = sphincs.sign(sk, message)
    assert sphincs.verify(pk, message, sig)
    vectors.append({"seed": seed.hex(), "publicKey": pk.hex(), "message": message.hex(), "signature": sig.hex()})
    print(f"vector {len(vectors)} done", flush=True)

with open(os.path.join(HERE, "..", "vectors", "upstream-1758c48.json"), "w") as f:
    json.dump(vectors, f, indent=1)
print(f"wrote {len(vectors)} vectors")
