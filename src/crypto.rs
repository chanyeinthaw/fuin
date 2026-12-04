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

/// IDs are stored with a one-byte length and shown in the terminal.
pub fn validate_id(id: &str) -> Result<(), String> {
    match id {
        "" => Err("--id must not be empty".into()),
        _ if id.len() > 255 => Err("--id must be at most 255 bytes".into()),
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

const VERSION: u8 = 1;
const ARMOR_BEGIN: &str = "-----BEGIN FUIN-----";
const ARMOR_END: &str = "-----END FUIN-----";

/// A parsed `.fuin` file: `version | id_len | id | nonce[12] | ciphertext+tag`.
pub struct Sealed {
    pub id: String,
    /// `version | id_len | id`, authenticated as associated data.
    header: Vec<u8>,
    nonce: [u8; 12],
    ciphertext: Vec<u8>,
}

fn header(id: &str) -> Vec<u8> {
    let len = u8::try_from(id.len()).expect("validate_id caps ids at 255 bytes");
    [&[VERSION, len], id.as_bytes()].concat()
}

/// Encrypt `plaintext` into the binary format.
pub fn seal(id: &str, key: &FileKey, plaintext: &[u8]) -> Vec<u8> {
    let header = header(id);
    let nonce = random::<12>();
    let ciphertext = ChaCha20Poly1305::new(&(*key).into())
        .encrypt(&nonce.into(), Payload { msg: plaintext, aad: &header })
        .expect("in-memory encryption");
    [header.as_slice(), &nonce, &ciphertext].concat()
}

/// Wrap binary output in base64 at 64 columns between BEGIN/END lines.
pub fn armor(bytes: &[u8]) -> String {
    let body = B64.encode(bytes);
    let lines: Vec<&str> = body.as_bytes().chunks(64).map(|line| std::str::from_utf8(line).expect("base64 is ASCII")).collect();
    format!("{ARMOR_BEGIN}\n{}\n{ARMOR_END}\n", lines.join("\n"))
}

/// Accept armored or raw binary input.
fn dearmor(input: &[u8]) -> Result<Vec<u8>, String> {
    let Ok(text) = std::str::from_utf8(input) else { return Ok(input.to_vec()) };
    let Some(rest) = text.trim_start().strip_prefix(ARMOR_BEGIN) else { return Ok(input.to_vec()) };
    let body = rest.split(ARMOR_END).next().filter(|_| rest.contains(ARMOR_END)).ok_or("armor is missing its END line")?;
    B64.decode(body.split_whitespace().collect::<String>()).map_err(|_| "armor is not valid base64".into())
}

pub fn parse(input: &[u8]) -> Result<Sealed, String> {
    let bytes = dearmor(input)?;
    let [version, len, rest @ ..] = bytes.as_slice() else { return Err("not a fuin file".into()) };
    if *version != VERSION {
        return Err(format!("unsupported fuin version {version}"));
    }
    let len = usize::from(*len);
    if rest.len() < len + 12 + 16 {
        return Err("truncated fuin file".into());
    }
    let (id, rest) = rest.split_at(len);
    let id = std::str::from_utf8(id).map_err(|_| "id is not UTF-8")?.to_owned();
    let (nonce, ciphertext) = rest.split_at(12);
    Ok(Sealed { header: header(&id), id, nonce: nonce.try_into().expect("split at 12"), ciphertext: ciphertext.to_vec() })
}

pub fn open(sealed: &Sealed, key: &FileKey) -> Result<Vec<u8>, String> {
    ChaCha20Poly1305::new(&(*key).into())
        .decrypt(&sealed.nonce.into(), Payload { msg: &sealed.ciphertext, aad: &sealed.header })
        .map_err(|_| "wrong recovery phrase, or the file was modified".into())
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
    fn round_trips_and_rejects_tampered_id() {
        let key = [3; 32];
        let sealed = seal("gpg:TEST", &key, b"secret");
        assert_eq!(open(&parse(&sealed).unwrap(), &key).unwrap(), b"secret");
        assert_eq!(open(&parse(armor(&sealed).as_bytes()).unwrap(), &key).unwrap(), b"secret");
        let mut tampered = sealed.clone();
        tampered[2] = b'G';
        assert!(open(&parse(&tampered).unwrap(), &key).is_err());
    }
}
