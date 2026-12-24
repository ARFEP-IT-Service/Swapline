# Third-party notices / Hinweise zu Drittkomponenten

Swapline is licensed under the MIT License (see `LICENSE`). Since 0.26.0 the Windows app is a native program written in Rust
(Tauri) that shows its user interface in the Microsoft Edge WebView2 runtime of Windows. It contains the following third-party
components. Their full license texts are in the `licenses/` folder next to `Swapline.exe`.

Swapline steht unter der MIT-Lizenz (siehe `LICENSE`). Ab 0.26.0 ist die Windows-App ein natives Programm in Rust (Tauri), das
die Oberfläche in der WebView2-Laufzeit von Windows anzeigt. Es enthält die folgenden Drittkomponenten; die vollständigen
Lizenztexte liegen im Ordner `licenses/` neben `Swapline.exe`.

| Component | Version | Used for | License | Full text |
|---|---|---|---|---|
| Tauri and its Rust crates (wry, tao, tokio, serde_json, openssl, …) | see `licenses/rust/CRATES.md` | Application runtime (window, WebView2, events), remote access, updates | MIT, Apache-2.0, BSD, Zlib, Unicode-3.0 or Unlicense (permissive) | `licenses/rust/<crate>-<version>/` |
| OpenSSL 3 (built in via the `openssl-src` crate) | see `licenses/rust/CRATES.md` | TLS-PSK for remote access, HTTPS for updates and web images | Apache-2.0 | `licenses/rust/openssl-src-*/OpenSSL-LICENSE.txt` |
| marked | 18.1.3 | Markdown rendering of chat messages | MIT | `licenses/marked-18.1.3.txt` |
| DOMPurify | 3.4.17 | Sanitizing rendered Markdown | Apache-2.0 OR MPL-2.0 (used under Apache-2.0) | `licenses/dompurify-3.4.17-LICENSE.txt`, `licenses/dompurify-3.4.17-LICENSE-MPL.txt` |
| Mermaid (contains code derived from d3-sankey, d3-array, d3-shape, d3-hierarchy, d3-format, fmin, @braintree/sanitize-url and mermaid-ascii) | 13.0.0 | Drawing diagrams in artifacts | MIT; derived parts MIT, BSD-3-Clause and ISC | `licenses/mermaid-13.0.0.txt` |
| Rust standard library | – | Runtime | MIT OR Apache-2.0 | https://github.com/rust-lang/rust |

Installer only (`Swapline-Setup-<version>.exe`) / nur im Installer:

| Component | Used for | License | Full text |
|---|---|---|---|
| NSIS (Nullsoft Scriptable Install System, as used by the Tauri bundler) | Installer and uninstaller stub | zlib/libpng; LZMA module: CPL-1.0 | `licenses/Installer-NSIS-COPYING.txt` |

## Not included / Nicht enthalten

- **Microsoft Edge WebView2 Runtime** is part of Windows 10/11 and is not shipped with Swapline (on systems without it, the
  installer downloads Microsoft's bootstrapper). It is subject to Microsoft's license terms.
- **Claude Code** is not part of Swapline. Swapline starts the `claude` program that the user has installed separately; Claude
  Code is subject to Anthropic's own terms (https://code.claude.com/docs).

## Trademarks / Marken

“Claude” is a trademark of Anthropic, PBC. Swapline is an unofficial project and is not affiliated with or endorsed by
Anthropic. Microsoft Edge and WebView2 are trademarks of Microsoft Corporation. OpenSSL is a trademark of the OpenSSL Software
Foundation.
