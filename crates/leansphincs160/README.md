A copy of [leansphincs 0.1.0](https://github.com/symbolicsoft/leansphincs-rs) (MIT OR Apache-2.0, its licences kept here),
patched to the sphincs-160 parameter set that ethereum/lean-sphincs adopted in PR #90 (merge commit b8baf1b): 20-byte
hashes, FORS k=17 a=10, hypertree 5+5+20, WOTS+C v=40 w=16 T=375, 40-byte messages and the context `leanSPHINCS:160-v1`.
The changes are the parameters, the digest's bit layout, the key-derivation padding, the automated profile's height and
the signing limits. Checked byte for byte against upstream's own Python signer at b8baf1b (vectors/upstream-b8baf1b.json).
Replace with the upstream crate once it ships this set.
