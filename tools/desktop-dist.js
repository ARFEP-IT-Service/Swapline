// Oberfläche für Swapline Desktop (Tauri, rust/swapline-desktop): src/renderer nach rust/swapline-desktop/dist kopieren,
// marked und DOMPurify daneben legen (statt ../../node_modules) und die Content-Security-Policy um den IPC-Kanal von
// Tauri ergänzen. Die Dateien in src/renderer bleiben unverändert. Läuft vor jedem Build (tauri.conf.json).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src', 'renderer');
const out = path.join(root, 'rust', 'swapline-desktop', 'dist');
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true });
fs.mkdirSync(path.join(out, 'vendor'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules', 'marked', 'lib', 'marked.umd.js'), path.join(out, 'vendor', 'marked.umd.js'));
fs.copyFileSync(path.join(root, 'node_modules', 'dompurify', 'dist', 'purify.min.js'), path.join(out, 'vendor', 'purify.min.js'));

fs.copyFileSync(path.join(root, 'node_modules', 'mermaid', 'dist', 'mermaid.min.js'), path.join(out, 'vendor', 'mermaid.min.js')); // nur für Diagramme, läuft im Rahmen der Artefakte

const CSP_IPC = "connect-src ipc: http://ipc.localhost";
for (const f of ['index.html', 'pair-confirm.html']) {
  const p = path.join(out, f);
  let html = fs.readFileSync(p, 'utf8');
  html = html.replace('../../node_modules/marked/lib/marked.umd.js', 'vendor/marked.umd.js')
    .replace('../../node_modules/dompurify/dist/purify.min.js', 'vendor/purify.min.js')
    .replace("connect-src 'none'", CSP_IPC);
  if (html.includes('node_modules') || !html.includes(CSP_IPC)) throw new Error(f + ': Anpassung fehlgeschlagen');
  fs.writeFileSync(p, html);
}
console.log('rust/swapline-desktop/dist bereit');
