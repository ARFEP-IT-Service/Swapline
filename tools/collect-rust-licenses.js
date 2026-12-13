// Lizenztexte der Rust-Bibliotheken, die in swapline-relay.exe einkompiliert sind: aus `cargo metadata` (nur Pakete,
// die im Programm landen – ohne reine Build-/Test-Abhängigkeiten) die LICENSE-/COPYING-Dateien nach
// licenses/rust/<Paket>-<Version>/ kopieren und eine Liste licenses/rust/CRATES.md schreiben. Läuft vor dem Relay-Build.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const manifest = path.join(root, 'rust', 'swapline-relay', 'Cargo.toml');
const out = path.join(root, 'licenses', 'rust');
const meta = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--manifest-path', manifest, '--filter-platform', 'x86_64-pc-windows-msvc'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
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
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const rows = [], missing = [];
for (const id of keep) {
  const p = byId.get(id);
  if (!p || id === meta.resolve.root) continue;
  const dir = path.dirname(p.manifest_path);
  const files = fs.readdirSync(dir).filter(f => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
  const target = path.join(out, `${p.name}-${p.version}`);
  fs.mkdirSync(target, { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(dir, f), path.join(target, f));
  if (!files.length) {
    // ohne eigene Datei: Lizenz laut Cargo.toml festhalten (meist „MIT OR Apache-2.0“, Texte liegen bei anderen Paketen)
    fs.writeFileSync(path.join(target, 'LICENSE-NOTE.txt'), `${p.name} ${p.version}\nLizenz laut Cargo.toml: ${p.license || '(keine Angabe)'}\nQuelle: ${p.repository || 'https://crates.io/crates/' + p.name}\n`);
    missing.push(p.name);
  }
  rows.push(`| ${p.name} | ${p.version} | ${p.license || '–'} | \`licenses/rust/${p.name}-${p.version}/\` |`);
}
rows.sort();
fs.writeFileSync(path.join(out, 'CRATES.md'), `# Rust-Bibliotheken in swapline-relay.exe\n\n| Paket | Version | Lizenz | Text |\n|---|---|---|---|\n${rows.join('\n')}\n\nDazu die Rust-Standardbibliothek (MIT OR Apache-2.0), https://github.com/rust-lang/rust.\n`);
console.log(`licenses/rust/: ${rows.length} Rust-Pakete${missing.length ? ` (ohne eigene Lizenzdatei: ${missing.join(', ')})` : ''}`);
