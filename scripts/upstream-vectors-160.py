"""Writes vectors/upstream-b8baf1b.json with upstream's own reference signer for the sphincs-160 set (vectors/sphincs160.py,
ethereum/lean-sphincs @ b8baf1b), so our WASM build can be checked against it byte for byte. Slow (minutes per
signature); run once per pin."""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "vectors"))
import sphincs160 as sphincs  # noqa: E402

CASES = [
    (bytes(32), bytes(range(40))),
    (bytes([1]) * 32, bytes([0xA5]) * 40),
    (bytes([0xFF]) * 32, bytes(40)),
]

vectors = []
for seed, message in CASES:
    pk, sk = sphincs.keygen(seed, sphincs.STANDARD)
    sig = sphincs.sign(sk, message)
    assert sig is not None and sphincs.verify(pk, message, sig)
    vectors.append({"seed": seed.hex(), "publicKey": pk.hex(), "message": message.hex(), "signature": sig.hex()})
    print(f"vector {len(vectors)} done", flush=True)

with open(os.path.join(HERE, "..", "vectors", "upstream-b8baf1b.json"), "w") as f:
    json.dump(vectors, f, indent=1)
print(f"wrote {len(vectors)} vectors")
