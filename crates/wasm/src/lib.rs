//! Browser bindings for leanSPHINCS (ethereum/lean-sphincs params: 36 B keys, 36 B messages, 5,646 B signatures).
use leansphincs::{MESSAGE_LEN, Profile, SEED_LEN, SIGNATURE_LEN, SigningKey, VerifyingKey};
use wasm_bindgen::prelude::*;

fn array<const L: usize>(bytes: &[u8], what: &str) -> Result<[u8; L], JsError> {
    bytes.try_into().map_err(|_| JsError::new(&format!("{what} must be {L} bytes, got {}", bytes.len())))
}

/// A Standard-profile key (340,000 signatures max). The caller supplies the 32-byte seed from a CSPRNG.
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
