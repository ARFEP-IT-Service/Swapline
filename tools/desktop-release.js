// Release-Dateien für Swapline Desktop (Tauri) in dist/: Swapline-Setup-<Version>.exe, Ordner für die ZIP-Variante und
// latest.yml im Format von electron-updater – die liest Swapline bis 0.25 (Electron) für sein Update, und dieselbe Datei
// liest auch das Update von Swapline Desktop (src/update.rs). SHA-512 als base64, wie electron-updater es prüft.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.join(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const app = path.join(root, 'rust', 'swapline-desktop');
const nsis = path.join(app, 'target', 'release', 'bundle', 'nsis');
const setupSrc = fs.readdirSync(nsis).find(f => f.startsWith(`Swapline_${version}_`) && f.endsWith('-setup.exe'));
if (!setupSrc) throw new Error(`Installationsprogramm für ${version} fehlt in ${nsis}`);
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const setup = `Swapline-Setup-${version}.exe`;
fs.copyFileSync(path.join(nsis, setupSrc), path.join(dist, setup));
const data = fs.readFileSync(path.join(dist, setup));
const sha512 = crypto.createHash('sha512').update(data).digest('base64');
fs.writeFileSync(path.join(dist, 'latest.yml'), [
  `version: ${version}`,
  'files:',
  `  - url: ${setup}`,
  `    sha512: ${sha512}`,
  `    size: ${data.length}`,
  `path: ${setup}`,
  `sha512: ${sha512}`,
  `releaseDate: '${new Date().toISOString()}'`,
  '',
].join('\n'));

// ZIP-Variante (ohne Installation, ohne eigenes Update): Programm, LICENSE, Hinweise, Lizenztexte
const zipDir = path.join(dist, 'zip', `Swapline-${version}-windows`);
fs.mkdirSync(zipDir, { recursive: true });
fs.copyFileSync(path.join(app, 'target', 'release', 'Swapline.exe'), path.join(zipDir, 'Swapline.exe'));
fs.cpSync(path.join(app, 'bundle-res'), zipDir, { recursive: true });
// Zeitstempel auf jetzt (Lizenzdateien aus crates.io haben teils Daten vor 1980 – das kann ZIP nicht speichern)
const touch = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) touch(p); fs.utimesSync(p, new Date(), new Date()); } };
touch(zipDir);
for (const f of ['Swapline.exe', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'licenses/rust/CRATES.md']) if (!fs.existsSync(path.join(zipDir, f))) throw new Error('ZIP unvollständig: ' + f);
console.log(`dist/: ${setup} (${(data.length / 1048576).toFixed(1)} MB), latest.yml, zip/Swapline-${version}-windows`);
