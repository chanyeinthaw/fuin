// Fuin's key derivation and phone → computer transport.
// Must match src/crypto.rs; the format is specified in README.md.
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { mnemonicToSeed } from "@scure/bip39";

/** Per-session public keys the binary embeds in the page. */
export interface SessionKeys {
  readonly x25519: Uint8Array;
  readonly mlkem768: Uint8Array;
}

/** The encrypted file key posted back to the binary. Fields are base64. */
export interface Submission {
  readonly epk: string;
  readonly ct: string;
  readonly nonce: string;
  readonly box: string;
}

const TRANSPORT_AAD = utf8ToBytes("fuin-v1 transport");

/** BIP39 seed (with optional passphrase) → 32-byte file key scoped to `id`. */
export const deriveFileKey = async (mnemonic: string, passphrase: string, id: string) =>
  hkdf(sha256, await mnemonicToSeed(mnemonic, passphrase), undefined, utf8ToBytes(`fuin-v1 file ${id}`), 32);

/** Short code shown on both screens to confirm they hold the same key. */
export const fingerprint = (fileKey: Uint8Array) => {
  const hex = Array.from(sha256(concatBytes(utf8ToBytes("fuin-v1 fingerprint"), fileKey)).slice(0, 4))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
};

/** Encrypt the file key to the session's hybrid X25519 + ML-KEM-768 keys. */
export const sealForSession = (fileKey: Uint8Array, keys: SessionKeys): Submission => {
  const ephemeral = x25519.utils.randomSecretKey();
  const epk = x25519.getPublicKey(ephemeral);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(keys.mlkem768);
  const transportKey = hkdf(
    sha256,
    concatBytes(sharedSecret, x25519.getSharedSecret(ephemeral, keys.x25519)),
    undefined,
    concatBytes(TRANSPORT_AAD, epk, cipherText, keys.x25519),
    32,
  );
  const nonce = randomBytes(12);
  const box = chacha20poly1305(transportKey, nonce, TRANSPORT_AAD).encrypt(fileKey);
  return { epk: toBase64(epk), ct: toBase64(cipherText), nonce: toBase64(nonce), box: toBase64(box) };
};

export const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
