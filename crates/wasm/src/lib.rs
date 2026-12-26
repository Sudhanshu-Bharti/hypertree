//! Browser bindings for leanSPHINCS: the audited set (ethereum/lean-sphincs @ 1758c48: 36 B keys, 36 B messages, 5,646 B
//! signatures) and sphincs-160 (@ 27c690a: 40 B keys, 40 B messages, 6,772 B signatures).
use leansphincs::{MESSAGE_LEN, Profile, SEED_LEN, SIGNATURE_LEN, SigningKey, VerifyingKey};
use wasm_bindgen::prelude::*;

fn array<const L: usize>(bytes: &[u8], what: &str) -> Result<[u8; L], JsError> {
    bytes.try_into().map_err(|_| JsError::new(&format!("{what} must be {L} bytes, got {}", bytes.len())))
}

/// A Standard-profile key (340,000 signing requests max). The caller supplies the 32-byte seed from a CSPRNG.
#[wasm_bindgen]
pub struct Signer(SigningKey);

#[wasm_bindgen]
impl Signer {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &[u8]) -> Result<Signer, JsError> {
        Ok(Self(SigningKey::from_seed(&array::<SEED_LEN>(seed, "seed")?, Profile::Standard)))
    }

    #[wasm_bindgen(js_name = publicKey)]
    pub fn public_key(&self) -> Vec<u8> {
        self.0.verifying_key().to_bytes().to_vec()
    }

    pub fn sign(&self, message: &[u8]) -> Result<Vec<u8>, JsError> {
        let sig = self.0.sign(&array::<MESSAGE_LEN>(message, "message")?).map_err(|e| JsError::new(&e.to_string()))?;
        Ok(sig.to_vec())
    }
}

#[wasm_bindgen(js_name = signatureLimit)]
pub fn signature_limit() -> u32 {
    Profile::Standard.signature_limit()
}

#[wasm_bindgen]
pub fn verify(public_key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    let (Ok(pk), Ok(m), Ok(sig)) = (public_key.try_into(), message.try_into(), <[u8; SIGNATURE_LEN]>::try_from(signature)) else {
        return false;
    };
    VerifyingKey::from_bytes(&pk).verify(&m, &sig).is_ok()
}

/// sphincs-160 (ethereum/lean-sphincs @ 27c690a): 40 B keys, 40 B messages, 6,772 B signatures, 130,687 signing
/// requests per Standard-profile key. Not covered by the audit of the default set.
#[wasm_bindgen]
pub struct Signer160(leansphincs160::SigningKey);

#[wasm_bindgen]
impl Signer160 {
    #[wasm_bindgen(constructor)]
    pub fn new(seed: &[u8]) -> Result<Signer160, JsError> {
        let seed = array::<{ leansphincs160::SEED_LEN }>(seed, "seed")?;
        Ok(Self(leansphincs160::SigningKey::from_seed(&seed, leansphincs160::Profile::Standard)))
    }

    #[wasm_bindgen(js_name = publicKey)]
    pub fn public_key(&self) -> Vec<u8> {
        self.0.verifying_key().to_bytes().to_vec()
    }

    pub fn sign(&self, message: &[u8]) -> Result<Vec<u8>, JsError> {
        let m = array::<{ leansphincs160::MESSAGE_LEN }>(message, "message")?;
        Ok(self.0.sign(&m).map_err(|e| JsError::new(&e.to_string()))?.to_vec())
    }
}

#[wasm_bindgen(js_name = signatureLimit160)]
pub fn signature_limit_160() -> u32 {
    leansphincs160::Profile::Standard.signature_limit()
}

#[wasm_bindgen(js_name = verify160)]
pub fn verify_160(public_key: &[u8], message: &[u8], signature: &[u8]) -> bool {
    let (Ok(pk), Ok(m), Ok(sig)) =
        (public_key.try_into(), message.try_into(), <[u8; leansphincs160::SIGNATURE_LEN]>::try_from(signature))
    else {
        return false;
    };
    leansphincs160::VerifyingKey::from_bytes(&pk).verify(&m, &sig).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    // Upstream vector 0 (vectors/upstream-1758c48.json): seed 00×32.
    const PK0: &str = "bfa620a555fbb192a36d609f2004d659b720b63e4d20df2634c6115701c4ffffa4897b29";

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    fn signer(seed: [u8; 32]) -> Signer {
        match Signer::new(&seed) {
            Ok(s) => s,
            Err(_) => panic!("a 32-byte seed is accepted"),
        }
    }

    #[test]
    fn public_key_matches_upstream_vector() {
        assert_eq!(hex(&signer([0; 32]).public_key()), PK0);
    }

    #[test]
    fn signs_and_verifies_and_rejects_bad_input() {
        let s = signer([7; 32]);
        let pk = s.public_key();
        let m = [42u8; MESSAGE_LEN];
        let sig = match s.sign(&m) {
            Ok(sig) => sig,
            Err(_) => panic!("a 36-byte message signs"),
        };
        assert_eq!(sig.len(), SIGNATURE_LEN);
        assert!(verify(&pk, &m, &sig));
        let mut tampered = sig.clone();
        tampered[100] ^= 1;
        assert!(!verify(&pk, &m, &tampered));
        assert!(!verify(&pk[1..], &m, &sig));
        assert!(!verify(&pk, &m[1..], &sig));
        assert!(!verify(&pk, &m, &sig[1..]));
        assert_eq!(signature_limit(), 340_000);
    }

    // Upstream vector 0 for sphincs-160 (vectors/upstream-b8baf1b.json): seed 00×32.
    const PK160: &str = "7738fcd7f59fb18e3bbc9fd651c118d08f24fa60061fe4e5792cf79cf3fd4b17397b1206a7a180c2";

    #[test]
    fn sphincs_160_signs_and_verifies_and_keeps_apart_from_the_default_set() {
        let s = match Signer160::new(&[0; 32]) {
            Ok(s) => s,
            Err(_) => panic!("a 32-byte seed is accepted"),
        };
        let pk = s.public_key();
        assert_eq!(hex(&pk), PK160);
        let m = [42u8; 40];
        let sig = match s.sign(&m) {
            Ok(sig) => sig,
            Err(_) => panic!("a 40-byte message signs"),
        };
        assert_eq!(sig.len(), 6772);
        assert!(verify_160(&pk, &m, &sig));
        assert!(!verify_160(&pk, &m[..36], &sig));
        assert!(!verify(&pk, &m, &sig));
        assert_eq!(signature_limit_160(), 130_687);
    }

    fn unhex(s: &str) -> Vec<u8> {
        (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap_or(0)).collect()
    }

    fn field<'a>(json: &'a str, name: &str, nth: usize) -> &'a str {
        let key = format!("\"{name}\": \"");
        let start = json.match_indices(&key).nth(nth).map_or(0, |(i, _)| i + key.len());
        &json[start..start + json[start..].find('"').unwrap_or(0)]
    }

    // Upstream's own Python signer (its scheme code is the same at b8baf1b and 27c690a), byte for byte.
    #[test]
    fn sphincs_160_matches_upstream_vectors() {
        let json = include_str!("../../../vectors/upstream-b8baf1b.json");
        for n in 0..3 {
            let s = match Signer160::new(&unhex(field(json, "seed", n))) {
                Ok(s) => s,
                Err(_) => panic!("a 32-byte seed is accepted"),
            };
            assert_eq!(hex(&s.public_key()), field(json, "publicKey", n), "public key {n}");
            let sig = match s.sign(&unhex(field(json, "message", n))) {
                Ok(sig) => sig,
                Err(_) => panic!("a 40-byte message signs"),
            };
            assert_eq!(hex(&sig), field(json, "signature", n), "signature {n}");
        }
    }
}
