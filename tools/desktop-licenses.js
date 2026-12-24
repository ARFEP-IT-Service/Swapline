// Lizenzen für Swapline Desktop (Tauri): legt rust/swapline-desktop/bundle-res mit LICENSE, THIRD_PARTY_NOTICES.md und
// licenses/ an (Rust-Pakete samt OpenSSL aus `cargo metadata`, marked, DOMPurify, NSIS) – tauri.conf.json nimmt den Ordner
// ins Installationsprogramm. Prüft, dass jede in den Hinweisen genannte Datei vorhanden ist.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const app = path.join(root, 'rust', 'swapline-desktop');
const out = path.join(app, 'bundle-res');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'licenses'), { recursive: true });
// licenses/ (marked, DOMPurify, NSIS …) wird erzeugt und liegt nicht im Repository
execFileSync(process.execPath, [path.join(__dirname, 'collect-licenses.js')], { stdio: 'inherit' });
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
fs.copyFileSync(path.join(app, 'THIRD_PARTY_NOTICES.md'), path.join(out, 'THIRD_PARTY_NOTICES.md'));
for (const f of ['marked-18.1.3.txt', 'dompurify-3.4.17-LICENSE.txt', 'dompurify-3.4.17-LICENSE-MPL.txt', 'Installer-NSIS-COPYING.txt'])
  fs.copyFileSync(path.join(root, 'licenses', f), path.join(out, 'licenses', f));
// Mermaid (Diagramme): eigene Lizenz und die Hinweise auf übernommenen Code (d3 u. a.) aus dem Kopf der Datei
const mermaid = path.join(root, 'node_modules', 'mermaid'), mermaidVersion = require(path.join(mermaid, 'package.json')).version;
const mermaidHead = /^\/\*!([\s\S]*?)\*\//.exec(fs.readFileSync(path.join(mermaid, 'dist', 'mermaid.min.js'), 'utf8'));
if (!mermaidHead) throw new Error('Mermaid: Hinweise zu übernommenem Code fehlen');
fs.writeFileSync(path.join(out, 'licenses', `mermaid-${mermaidVersion}.txt`), fs.readFileSync(path.join(mermaid, 'LICENSE'), 'utf8') + '\n\n' + mermaidHead[1].trim() + '\n');
execFileSync(process.execPath, [path.join(__dirname, 'collect-rust-licenses.js'), path.join(app, 'Cargo.toml'), 'x86_64-pc-windows-msvc', path.join(out, 'licenses', 'rust'), 'openssl-src'], { stdio: 'inherit' });

const notices = fs.readFileSync(path.join(out, 'THIRD_PARTY_NOTICES.md'), 'utf8');
const missing = [...notices.matchAll(/`(licenses\/[^`*<]+)`/g)].map(m => m[1]).filter(f => !fs.existsSync(path.join(out, f)));
if (!fs.readdirSync(path.join(out, 'licenses', 'rust')).some(d => d.startsWith('openssl-src-'))) missing.push('licenses/rust/openssl-src-*');
if (missing.length) { console.error('Fehlende Lizenztexte: ' + missing.join(', ')); process.exit(1); }
console.log('rust/swapline-desktop/bundle-res bereit');
