# Third-party notices – Swapline Server / Hinweise zu Drittkomponenten

Swapline Server is part of Swapline and licensed under the MIT License (see `LICENSE`). Since 0.5.0 it is a single,
statically linked program written in Rust (`bin/<arch>/swapline-server` in the package, installed to
`~/.local/share/swapline-server/`). It contains the following third-party components; their license texts are in the
`licenses/` folder next to the program.

Swapline Server gehört zu Swapline und steht unter der MIT-Lizenz (siehe `LICENSE`). Ab 0.5.0 ist es ein einzelnes,
statisch gebautes Programm in Rust. Es enthält die folgenden Drittkomponenten; die Lizenztexte liegen im Ordner
`licenses/` neben dem Programm.

| Component | Used for | License | Full text |
|---|---|---|---|
| OpenSSL 3 (built in via the `openssl-src` crate, version see `licenses/rust/CRATES.md`) | TLS-PSK for remote access, HTTPS for updates and web images | Apache-2.0 | `licenses/rust/openssl-src-*/OpenSSL-LICENSE.txt` |
| musl libc (part of the Rust target `*-unknown-linux-musl`) | C standard library (static program) | MIT | `licenses/musl-COPYRIGHT.txt` |
| Rust standard library | Runtime | MIT OR Apache-2.0 | https://github.com/rust-lang/rust |
| Rust crates listed in `licenses/rust/CRATES.md` (tokio, serde_json, openssl, regex, qrcode, …) | see list | MIT, Apache-2.0, BSD-3-Clause, Zlib, Unlicense or Unicode-3.0 (permissive) | `licenses/rust/<crate>-<version>/` |

OpenSSL is used unmodified as shipped by the `openssl-src` crate (source: https://github.com/openssl/openssl). Apache
License 2.0: the license text is included; no NOTICE file is required by OpenSSL 3.

## Trademarks / Marken

“Claude” is a trademark of Anthropic, PBC. Swapline is an unofficial project and is not affiliated with or endorsed by
Anthropic. OpenSSL is a trademark of the OpenSSL Software Foundation.
