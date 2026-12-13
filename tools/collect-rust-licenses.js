// Lizenztexte der Rust-Bibliotheken, die in ein Programm einkompiliert sind: aus `cargo metadata` (nur Pakete, die im
// Programm landen – ohne reine Build-/Test-Abhängigkeiten) die LICENSE-/COPYING-Dateien nach <Ziel>/<Paket>-<Version>/
// kopieren und eine Liste <Ziel>/CRATES.md schreiben.
//   ohne Angaben: swapline-relay.exe (Windows) → licenses/rust – läuft vor dem Relay-Build
//   node tools/collect-rust-licenses.js <Cargo.toml> <Ziel-Plattform> <Ziel-Ordner> [Paket mit Build-Code, das mit ins
//   Programm kommt …] – z. B. für Swapline Server mit fest eingebautem OpenSSL: … openssl-src
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const [argManifest, argTarget, argOut, ...embedded] = process.argv.slice(2);
const manifest = path.resolve(argManifest || path.join(root, 'rust', 'swapline-relay', 'Cargo.toml'));
const target = argTarget || 'x86_64-pc-windows-msvc';
const out = path.resolve(argOut || path.join(root, 'licenses', 'rust'));
const program = path.basename(path.dirname(manifest)) + (target.includes('windows') ? '.exe' : '');
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--manifest-path', manifest, '--filter-platform', target, '--all-features'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
const byId = new Map(meta.packages.map(p => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map(n => [n.id, n]));
// nur normale Abhängigkeiten (dep_kinds kind === null) ab dem Programm
const keep = new Set(), todo = [meta.resolve.root];
while (todo.length) {
  const id = todo.pop();
  if (keep.has(id)) continue;
  keep.add(id);
  for (const d of nodes.get(id)?.deps || []) if (d.dep_kinds.some(k => k.kind === null)) todo.push(d.pkg);
}
// Build-Abhängigkeiten, deren Code trotzdem im Programm landet (z. B. openssl-src: fest eingebautes OpenSSL)
for (const p of meta.packages) if (embedded.includes(p.name)) keep.add(p.id);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const rows = [], missing = [];
for (const id of keep) {
  const p = byId.get(id);
  if (!p || id === meta.resolve.root) continue;
  const dir = path.dirname(p.manifest_path);
  const files = fs.readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
  const dest = path.join(out, `${p.name}-${p.version}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(dest, f));
  // openssl-src: die Lizenz von OpenSSL selbst liegt im Unterordner openssl/
  for (const f of ['openssl/LICENSE.txt', 'openssl/LICENSE']) if (fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(dir, f), path.join(dest, 'OpenSSL-' + path.basename(f)));
  if (!files.length) {
    // ohne eigene Datei: Lizenz laut Cargo.toml festhalten (meist „MIT OR Apache-2.0“, Texte liegen bei anderen Paketen)
    fs.writeFileSync(path.join(dest, 'LICENSE-NOTE.txt'), `${p.name} ${p.version}\nLizenz laut Cargo.toml: ${p.license || '(keine Angabe)'}\nQuelle: ${p.repository || 'https://crates.io/crates/' + p.name}\n`);
    missing.push(p.name);
  }
  rows.push(`| ${p.name} | ${p.version} | ${p.license || '–'} | \`licenses/rust/${p.name}-${p.version}/\` |`);
}
rows.sort();
fs.writeFileSync(path.join(out, 'CRATES.md'), `# Rust-Bibliotheken in swapline-relay.exe\n\n| Paket | Version | Lizenz | Text |\n|---|---|---|---|\n${rows.join('\n')}\n\nDazu die Rust-Standardbibliothek (MIT OR Apache-2.0), https://github.com/rust-lang/rust.\n`);
console.log(`${path.relative(root, out) || out}: ${rows.length} Rust-Pakete${missing.length ? ` (ohne eigene Lizenzdatei: ${missing.join(', ')})` : ''}`);
