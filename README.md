# fuin

Encrypts a file with a key derived from a BIP39 recovery phrase. You enter the phrase on your phone. It never touches the computer's keyboard or disk.

```sh
fuin -e --id gpg:D6CD970DC04287CE private.asc > private.asc.fuin
fuin -d private.asc.fuin > private.asc
```

`fuin` prints a URL and a QR code. Open it, enter the phrase (and optional BIP39 passphrase), and submit. When encrypting, check that the verification code on the page matches the terminal, then press Enter. Each run serves one session and exits; it times out after five minutes.

| Flag | Serves on |
| --- | --- |
| _(default)_ | The Tailscale address |
| `--lan` | The LAN address, for example a phone hotspot |
| `--local` | `127.0.0.1`, opened in this computer's browser |

Use a recovery phrase dedicated to fuin, not a wallet's.

## Install

```sh
mise use -g github:chanyeinthaw/fuin
```

Releases ship `x86_64-unknown-linux-musl` and `aarch64-apple-darwin` binaries.

## Format

A file can be decrypted from this specification without fuin.

```
seed     = BIP39 seed(phrase, passphrase)                  # PBKDF2-HMAC-SHA512, 2048 rounds
file_key = HKDF-SHA256(ikm = seed, salt = none, info = "fuin-v1 file " + id, L = 32)
check    = hex(SHA-256("fuin-v1 fingerprint" || file_key)[0..4]), as XXXX-XXXX
```

A `.fuin` file is UTF-8 text:

```
fuin-v1
id: <id>
check: <check>

<base64(nonce[12] || ChaCha20-Poly1305 ciphertext), 64 columns>
```

The AEAD key is `file_key`, and the associated data is the three header lines, each ending in `\n`.

### Transport

Each session generates an X25519 key and an ML-KEM-768 key, embedded in the page. The page sends:

```
epk, ct     = ephemeral X25519 public key, ML-KEM-768 ciphertext
key         = HKDF-SHA256(ikm = mlkem_secret || x25519_secret, salt = none,
                          info = "fuin-v1 transport" || epk || ct || server_x25519_public, L = 32)
box         = ChaCha20-Poly1305(key, nonce, aad = "fuin-v1 transport").encrypt(file_key)
```

## Develop

```sh
mise run build:web   # rebuild assets/page.html from web/
mise run test
mise run build
```

`web/fixture.ts` regenerates `tests/transport.json`, which checks that the page and the binary agree. Pushing a `v*` tag builds and publishes a release.
