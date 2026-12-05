# fuin

Encrypts a file with a key derived from a BIP39 recovery phrase. You enter the phrase on your phone. It never touches the computer's keyboard or disk.

```sh
fuin -e --id gpg:D6CD970DC04287CE -o private.asc.fuin private.asc
fuin -e -a --id gpg:D6CD970DC04287CE -o private.asc.fuin.txt private.asc   # armored text
fuin -d private.asc.fuin -o private.asc
```

`fuin` prints a URL and a QR code. Scan it with the Fuin app in [Shell](https://github.com/chanyeinthaw/shell), or open the URL in a browser. Enter the phrase (and optional BIP39 passphrase), and submit. When encrypting, check that the verification code on the page matches the terminal, then press Enter. When decrypting, a phrase that doesn't open the file is rejected and the session keeps waiting. Each run serves one session and exits; it times out after five minutes.

| Flag | Effect |
| --- | --- |
| `-a`, `--armor` | Write base64 armored text instead of binary |
| `-o`, `--output FILE` | Write to FILE with mode 0600; otherwise stdout (binary is refused on a terminal) |
| `--lan` | Serve on the LAN address, for example a phone hotspot, instead of the Tailscale address |
| `--local` | Serve on `127.0.0.1` and open the page in this computer's browser |

Decryption accepts binary and armored files.

Use a recovery phrase dedicated to fuin, not a wallet's.

## Install

```sh
mise use -g github:chanyeinthaw/fuin
```

Releases ship `x86_64-unknown-linux-musl` and `aarch64-apple-darwin` binaries.

To install the phone app in Shell, use this manifest URL:

```
https://github.com/chanyeinthaw/fuin/releases/latest/download/manifest.json
```

The app opens on a camera view; scanning fuin's QR code starts the session.

## Format

A file can be decrypted from this specification without fuin.

```
seed     = BIP39 seed(phrase, passphrase)                  # PBKDF2-HMAC-SHA512, 2048 rounds
file_key = HKDF-SHA256(ikm = seed, salt = none, info = "fuin-v1 file " + id, L = 32)
```

A `.fuin` file is binary:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 1 | Version, `0x01` |
| 1 | 1 | Length N of the id, 1–255 |
| 2 | N | id, UTF-8 |
| 2+N | 12 | Nonce |
| 14+N | rest | ChaCha20-Poly1305 ciphertext and 16-byte tag |

The AEAD key is `file_key`, and the associated data is bytes `0` to `1+N` (version, length, and id).

Armored output is the binary file in base64, 64 columns, between `-----BEGIN FUIN-----` and `-----END FUIN-----` lines.

The verification code shown while encrypting is `hex(SHA-256("fuin-v1 fingerprint" || file_key)[0..4])`, as `XXXX-XXXX`. It isn't stored in the file.

### Transport

Each session generates an X25519 key and an ML-KEM-768 key. `GET /session` returns them with the operation and id as JSON (`op`, `id`, `x25519`, `mlkem768`, base64). The page posts this to `/submit`:

```
epk, ct     = ephemeral X25519 public key, ML-KEM-768 ciphertext
key         = HKDF-SHA256(ikm = mlkem_secret || x25519_secret, salt = none,
                          info = "fuin-v1 transport" || epk || ct || server_x25519_public, L = 32)
box         = ChaCha20-Poly1305(key, nonce, aad = "fuin-v1 transport").encrypt(file_key)
```

## Develop

`app/` is a React app built with Shell's SDK and UI kit. The same source builds two ways: `pnpm build` makes the Shell mini app, and `mise run build:web` makes the single gzipped page the binary embeds (`assets/page.html.gz`). In Shell it scans fuin's QR code with the embedded camera; in a browser, fuin serves it and it reads `/session` from its own origin.

```sh
mise run build:web   # rebuild assets/page.html.gz from app/
mise run test
mise run build
```

`app/fixture.ts` regenerates `tests/transport.json`, which checks that the page and the binary agree. Pushing a `v<version>` tag publishes the binaries and the Shell bundle (`manifest.json`, zip, icon) in one release. The tag must match both `Cargo.toml` and `app/package.json`.
