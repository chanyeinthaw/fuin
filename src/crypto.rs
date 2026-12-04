//! Fuin's file format, verification code, and the phone → computer transport.
//! The page side lives in web/src/crypto.ts; both follow the spec in README.md.

use base64::{Engine, engine::general_purpose::STANDARD as B64};
use chacha20poly1305::{
    ChaCha20Poly1305, KeyInit,
    aead::{Aead, Payload},
};
use hkdf::Hkdf;
use ml_kem::{Decapsulate, DecapsulationKey768, KeyExport, Seed, ml_kem_768::Ciphertext};
use sha2::{Digest, Sha256};
use x25519_dalek::{PublicKey, StaticSecret};

pub const FORMAT: &str = "fuin-v1";
const TRANSPORT: &[u8] = b"fuin-v1 transport";

pub type FileKey = [u8; 32];

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("OS random number generator");
    bytes
}

/// Short code shown on the page and in the terminal to confirm both hold the same key.
pub fn fingerprint(key: &FileKey) -> String {
    let digest = Sha256::new().chain_update(b"fuin-v1 fingerprint").chain_update(key).finalize();
    let hex: String = digest[..4].iter().map(|byte| format!("{byte:02X}")).collect();
    format!("{}-{}", &hex[..4], &hex[4..])
}

/// IDs are written into the file header, so they must stay on one line.
pub fn validate_id(id: &str) -> Result<(), String> {
    match id {
        "" => Err("--id must not be empty".into()),
        _ if id.chars().count() > 256 => Err("--id must be at most 256 characters".into()),
        _ if id.chars().any(char::is_control) => Err("--id must not contain control characters".into()),
        _ => Ok(()),
    }
}

/// One-time hybrid X25519 + ML-KEM-768 keys for receiving the file key from the page.
pub struct Session {
    x25519: StaticSecret,
    mlkem: DecapsulationKey768,
}

impl Session {
    pub fn new() -> Self {
        Self::from_secrets(random(), random())
    }

    fn from_secrets(x25519: [u8; 32], mlkem_seed: [u8; 64]) -> Self {
        Self { x25519: StaticSecret::from(x25519), mlkem: DecapsulationKey768::from_seed(Seed::from(mlkem_seed)) }
    }

    /// Public keys for the page, base64-encoded as (x25519, mlkem768).
    pub fn public_keys(&self) -> (String, String) {
        let x25519 = PublicKey::from(&self.x25519);
        let mlkem = self.mlkem.encapsulation_key().to_bytes();
        (B64.encode(x25519.as_bytes()), B64.encode(mlkem.as_slice()))
    }

    /// Decrypt the page's submission (JSON with base64 `epk`, `ct`, `nonce`, `box`).
    pub fn open(&self, body: &[u8]) -> Result<FileKey, String> {
        let json: serde_json::Value = serde_json::from_slice(body).map_err(|_| "malformed submission")?;
        let field = |name: &str| -> Result<Vec<u8>, String> {
            json[name].as_str().and_then(|text| B64.decode(text).ok()).ok_or_else(|| format!("missing {name}"))
        };
        let epk: [u8; 32] = field("epk")?.try_into().map_err(|_| "bad epk")?;
        let ct_bytes = field("ct")?;
        let ct = Ciphertext::try_from(ct_bytes.as_slice()).map_err(|_| "bad ct")?;
        let nonce: [u8; 12] = field("nonce")?.try_into().map_err(|_| "bad nonce")?;

        let server_public = PublicKey::from(&self.x25519);
        let classical = self.x25519.diffie_hellman(&PublicKey::from(epk));
        let quantum = self.mlkem.decapsulate(&ct);
        let info = [TRANSPORT, &epk, &ct_bytes, server_public.as_bytes()].concat();
        let ikm = [quantum.as_slice(), classical.as_bytes()].concat();
        let mut transport_key = [0; 32];
        Hkdf::<Sha256>::new(None, &ikm).expand(&info, &mut transport_key).expect("32 bytes is a valid HKDF length");

        let key = ChaCha20Poly1305::new(&transport_key.into())
            .decrypt(&nonce.into(), Payload { msg: &field("box")?, aad: TRANSPORT })
            .map_err(|_| "submission failed to decrypt")?;
        key.try_into().map_err(|_| "file key must be 32 bytes".into())
    }
}

/// A parsed `.fuin` file.
pub struct Sealed {
    pub id: String,
    pub check: String,
    header: String,
    body: Vec<u8>,
}

fn header(id: &str, check: &str) -> String {
    format!("{FORMAT}\nid: {id}\ncheck: {check}\n")
}

/// Encrypt `plaintext` into the text format; the header is authenticated as AAD.
pub fn seal(id: &str, key: &FileKey, plaintext: &[u8]) -> String {
    let header = header(id, &fingerprint(key));
    let nonce = random::<12>();
    let ciphertext = ChaCha20Poly1305::new(&(*key).into())
        .encrypt(&nonce.into(), Payload { msg: plaintext, aad: header.as_bytes() })
        .expect("in-memory encryption");
    let body = B64.encode([nonce.as_slice(), &ciphertext].concat());
    let lines: Vec<&str> = body.as_bytes().chunks(64).map(|line| std::str::from_utf8(line).expect("base64 is ASCII")).collect();
    format!("{header}\n{}\n", lines.join("\n"))
}

pub fn parse(text: &str) -> Result<Sealed, String> {
    let (head, body) = text.split_once("\n\n").ok_or("not a fuin file")?;
    let mut lines = head.lines();
    if lines.next() != Some(FORMAT) {
        return Err(format!("not a {FORMAT} file"));
    }
    let id = lines.next().and_then(|line| line.strip_prefix("id: ")).ok_or("missing id")?.to_owned();
    let check = lines.next().and_then(|line| line.strip_prefix("check: ")).ok_or("missing check")?.to_owned();
    let body = B64.decode(body.split_whitespace().collect::<String>()).map_err(|_| "corrupt body")?;
    if body.len() < 12 + 16 {
        return Err("corrupt body".into());
    }
    Ok(Sealed { header: header(&id, &check), id, check, body })
}

pub fn open(sealed: &Sealed, key: &FileKey) -> Result<Vec<u8>, String> {
    let (nonce, ciphertext) = sealed.body.split_at(12);
    let nonce: [u8; 12] = nonce.try_into().expect("split at 12");
    ChaCha20Poly1305::new(&(*key).into())
        .decrypt(&nonce.into(), Payload { msg: ciphertext, aad: sealed.header.as_bytes() })
        .map_err(|_| "decryption failed: file is corrupt or was modified".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex<const N: usize>(text: &str) -> [u8; N] {
        let bytes: Vec<u8> = (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap()).collect();
        bytes.try_into().unwrap()
    }

    /// The page (web/fixture.ts) and the binary must agree on transport and fingerprint.
    #[test]
    fn opens_page_submission() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!("../tests/transport.json")).unwrap();
        let text = |name: &str| fixture[name].as_str().unwrap();
        let session = Session::from_secrets(hex(text("x25519_secret")), hex(text("mlkem_seed")));
        let key = session.open(fixture["submission"].to_string().as_bytes()).unwrap();
        assert_eq!(key, hex::<32>(text("file_key")));
        assert_eq!(fingerprint(&key), text("fingerprint"));
    }

    #[test]
    fn round_trips_and_rejects_tampered_header() {
        let key = [3; 32];
        let sealed = seal("gpg:TEST", &key, b"secret");
        assert_eq!(open(&parse(&sealed).unwrap(), &key).unwrap(), b"secret");
        let tampered = sealed.replace("id: gpg:TEST", "id: gpg:OTHER");
        assert!(open(&parse(&tampered).unwrap(), &key).is_err());
    }
}
