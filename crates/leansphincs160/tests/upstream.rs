// sphincs-160 against upstream's own Python signer at b8baf1b (vectors/upstream-b8baf1b.json), byte for byte.
use leansphincs160::{Profile, SigningKey};

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap_or(0)).collect()
}

fn field<'a>(json: &'a str, name: &str, nth: usize) -> &'a str {
    let key = format!("\"{name}\": \"");
    let start = json.match_indices(&key).nth(nth).map_or(0, |(i, _)| i + key.len());
    &json[start..start + json[start..].find('"').unwrap_or(0)]
}

#[test]
fn matches_upstream_vectors() {
    let json = include_str!("../../../vectors/upstream-b8baf1b.json");
    for n in 0..3 {
        let seed: [u8; 32] = unhex(field(json, "seed", n)).try_into().unwrap_or([0; 32]);
        let key = SigningKey::from_seed(&seed, Profile::Standard);
        assert_eq!(key.verifying_key().to_bytes().to_vec(), unhex(field(json, "publicKey", n)), "public key {n}");
        let message: [u8; 40] = unhex(field(json, "message", n)).try_into().unwrap_or([0; 40]);
        let sig = key.sign(&message);
        assert_eq!(sig.as_ref().map(|s| s.to_vec()).ok(), Some(unhex(field(json, "signature", n))), "signature {n}");
    }
}
