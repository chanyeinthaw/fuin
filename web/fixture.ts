// Regenerates ../tests/transport.json, which src/crypto.rs uses to check that the
// page's derivation and transport match the binary. Run with `pnpm fixture`.
import { writeFile } from "node:fs/promises";
import { x25519 } from "@noble/curves/ed25519.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { mnemonicToSeed } from "@scure/bip39";
import { deriveFileKey, fingerprint, sealForSession } from "./src/crypto.ts";

// Official BIP39 test vector (Trezor), so the derivation is anchored to the spec.
const mnemonic = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const passphrase = "TREZOR";
const expectedSeed =
  "c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04";
if (bytesToHex(await mnemonicToSeed(mnemonic, passphrase)) !== expectedSeed) throw new Error("BIP39 vector mismatch");

const id = "gpg:TEST";
const x25519Secret = new Uint8Array(32).fill(7);
const mlkemSeed = new Uint8Array(64).fill(9);
const fileKey = await deriveFileKey(mnemonic, passphrase, id);
const submission = sealForSession(fileKey, {
  x25519: x25519.getPublicKey(x25519Secret),
  mlkem768: ml_kem768.keygen(mlkemSeed).publicKey,
});

const fixture = {
  x25519_secret: bytesToHex(x25519Secret),
  mlkem_seed: bytesToHex(mlkemSeed),
  id,
  file_key: bytesToHex(fileKey),
  fingerprint: fingerprint(fileKey),
  submission,
};
await writeFile("../tests/transport.json", `${JSON.stringify(fixture, null, 2)}\n`);
