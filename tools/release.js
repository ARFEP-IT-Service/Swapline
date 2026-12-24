// Neue Version der PC-App vom eigenen PC aus veröffentlichen (rund 3 Minuten statt rund 30 über GitHub Actions):
//   node tools/release.js --dry-run   alles prüfen, testen und bauen, nichts veröffentlichen
//   node tools/release.js             danach Commit und Tag v<Version> hochladen und den Release anlegen
// Schlägt eine Prüfung, ein Test oder der Build fehl, wird nichts veröffentlicht. Ein vorhandener Tag wird nie verschoben.
// GitHub testet den Stand danach zusätzlich (ci.yml). Ersatzweg über GitHub: siehe .github/workflows/release.yml.
'use strict';
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const app = path.join(root, 'rust', 'swapline-desktop');
const manifest = path.join(app, 'Cargo.toml');
const dist = path.join(root, 'dist');
const dry = process.argv.includes('--dry-run');
const version = require(path.join(root, 'package.json')).version;
const tag = `v${version}`;
const t0 = Date.now();
const log = text => console.log(`[${String(Math.round((Date.now() - t0) / 1000)).padStart(3)} s] ${text}`);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

// cargo und ein vollständiges Perl (für das fest eingebaute OpenSSL) finden, auch wenn sie nicht im PATH stehen
const extra = [path.join(os.homedir(), '.cargo', 'bin'), path.join(process.env.LOCALAPPDATA || '', 'swapline-build', 'perl', 'perl', 'bin'), 'C:\\Strawberry\\perl\\bin'].filter(p => fs.existsSync(p));
const env = { ...process.env };
const pathKey = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';
env[pathKey] = [...extra, env[pathKey]].join(path.delimiter);

// Rust schreibt Quellpfade in das Programm – ohne diese Umbenennung stünde der Windows-Benutzername in der fertigen App
const releaseEnv = { ...env, CARGO_ENCODED_RUSTFLAGS: [`--remap-path-prefix=${os.homedir()}=home`, `--remap-path-prefix=${root}=swapline`].join('\x1f') };

const running = new Set();
function stopAll() { for (const c of running) spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore' }); } // nur selbst gestartete Prozesse
function run(label, file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    let output = '';
    const child = spawn(file, args, { cwd: root, env, windowsHide: true, ...options });
    running.add(child);
    // Der PC bleibt neben dem Build bedienbar (gilt auch für Unterprozesse)
    if (options.background && child.pid) try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
    for (const s of [child.stdout, child.stderr]) s.on('data', d => { output += d; });
    child.on('error', e => { running.delete(child); reject(new Error(`${label}: ${e.message}`)); });
    child.on('close', code => {
      running.delete(child);
      if (code !== 0) return reject(new Error(`${label} fehlgeschlagen (${code})\n${output.split('\n').filter(l => !/^\s*✓/.test(l)).slice(-40).join('\n')}`));
      const sum = output.match(/\d+ bestanden, \d+ fehlgeschlagen|test result: ok\. \d+ passed/g);
      log(`✓ ${label} (${Math.round((Date.now() - started) / 1000)} s)${sum ? ' – ' + sum.join(' · ') : ''}`);
      resolve(output);
    });
  });
}
const node = (label, args, options) => run(label, process.execPath, args, options);

function checkRepo() {
  const problems = [];
  if (git('branch', '--show-current') !== 'main') problems.push('nicht auf dem Branch main');
  if (git('status', '--porcelain')) problems.push('es gibt nicht übernommene Änderungen');
  git('fetch', '--quiet', 'origin', 'main');
  if (git('rev-list', '--count', 'HEAD..origin/main') !== '0') problems.push('auf GitHub liegen neuere Commits');
  if (git('tag', '--list', tag) || git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) problems.push(`${tag} gibt es schon – neue Versionsnummer nötig`);
  if (spawnSync(process.execPath, ['tools/release-notes.js', tag], { cwd: root }).status !== 0) problems.push(`CHANGELOG.md hat keinen Abschnitt für ${version}`);
  if (spawnSync('gh', ['auth', 'status'], { stdio: 'ignore' }).status !== 0) problems.push('gh ist nicht bei GitHub angemeldet');
  if (!problems.length) return;
  if (!dry) throw new Error('Nicht bereit: ' + problems.join('; '));
  log('Hinweis (Probelauf): ' + problems.join('; '));
}

// Der Benutzerordner (und damit der Windows-Benutzername) darf nicht in den ausgelieferten Dateien stehen
function checkPrivate(dir) {
  const needles = [os.homedir()].flatMap(p => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')]).map(p => p.toLowerCase());
  for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const file = path.join(f.parentPath, f.name), data = fs.readFileSync(file);
    const texts = [data.toString('latin1').toLowerCase(), data.toString('utf16le').toLowerCase(), data.subarray(1).toString('utf16le').toLowerCase()];
    if (needles.some(n => texts.some(t => t.includes(n)))) throw new Error(`${f.name} enthält den Benutzerordner dieses PCs`);
  }
}

async function main() {
  log(`Swapline ${version}${dry ? ' – Probelauf, es wird nichts veröffentlicht' : ''}`);
  checkRepo();
  const head = git('rev-parse', 'HEAD');

  await node('Oberfläche vorbereiten', ['tools/desktop-dist.js']);
  await node('Lizenzen sammeln', ['tools/desktop-licenses.js']);
  await run('Test-Build', 'cargo', ['build', '--manifest-path', manifest]);

  // Installationsprogramm und Tests gleichzeitig. Erst Swapline Desktop, dann Electron: beide nutzen dieselben Testprofile.
  const ui = fs.readdirSync(path.join(root, 'tests', 'ui')).filter(f => f.endsWith('.test.js')).map(f => f.replace('.test.js', ''));
  const build = run('Installationsprogramm', 'cmd.exe', ['/d', '/c', 'npx --yes @tauri-apps/cli@2 build'], { cwd: app, env: releaseEnv, background: true });
  const tests = (async () => {
    await Promise.all(ui.map(t => node(`Swapline Desktop: ${t}`, ['tests/run.js', t], { env: { ...env, SWAPLINE_DESKTOP: 'tauri' } })));
    await run('cargo test', 'cargo', ['test', '--manifest-path', manifest]);
    await Promise.all(['--no-ui', ...ui].map(t => node(`npm test: ${t}`, ['tests/run.js', t])));
  })();
  await Promise.all([build, tests]);

  await node('Release-Dateien', ['tools/desktop-release.js']);
  checkPrivate(path.join(dist, 'zip'));
  const zip = path.join(dist, `Swapline-${version}-windows.zip`), setup = path.join(dist, `Swapline-Setup-${version}.exe`);
  await run('ZIP', 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; Compress-Archive -Path $env:SW_FROM -DestinationPath $env:SW_TO"], { env: { ...env, SW_FROM: path.join(dist, 'zip', '*'), SW_TO: zip } });
  const sums = path.join(dist, 'SHA256SUMS.txt');
  fs.writeFileSync(sums, [setup, zip].map(f => `${crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')}  ${path.basename(f)}\n`).join(''));

  if (dry) return log('Probelauf fertig, nichts veröffentlicht. Dateien liegen in dist/');
  if (git('rev-parse', 'HEAD') !== head || git('status', '--porcelain')) throw new Error('Der Quellcode hat sich während des Builds geändert');
  const notes = path.join(dist, 'notes.md');
  fs.writeFileSync(notes, await node('Beschreibung', ['tools/release-notes.js', tag]));
  git('tag', '-a', tag, '-m', `Swapline ${version}`);
  try { git('push', '--quiet', '--atomic', 'origin', 'main', tag); }
  catch (e) { git('tag', '-d', tag); throw e; } // nichts hochgeladen: lokalen Tag zurücknehmen, damit ein neuer Versuch möglich ist
  // gh lädt erst alle Dateien hoch und veröffentlicht danach
  const kind = version.includes('-') ? ['--prerelease', '--latest=false'] : ['--latest'];
  try { await run('Veröffentlichen', 'gh', ['release', 'create', tag, '--verify-tag', '--title', `Swapline ${tag}`, '--notes-file', notes, ...kind, setup, zip, path.join(dist, 'latest.yml'), sums]); }
  catch (e) { throw new Error(`${e.message}\nDer Tag ${tag} ist schon auf GitHub. Ersatzweg: gh workflow run release.yml --ref ${tag}`); }

  // Gegenprobe: Prüfsummen, wie GitHub sie für die hochgeladenen Dateien nennt
  const assets = JSON.parse(execFileSync('gh', ['release', 'view', tag, '--json', 'assets'], { cwd: root, encoding: 'utf8' })).assets;
  for (const f of [setup, zip, path.join(dist, 'latest.yml')]) {
    const want = 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    if (assets.find(a => a.name === path.basename(f))?.digest !== want) throw new Error(`${path.basename(f)} auf GitHub weicht von der gebauten Datei ab`);
  }
  log(`Swapline ${version} ist veröffentlicht: https://github.com/ARFEP-IT-Service/Swapline/releases/tag/${tag}`);
}

main().catch(e => { stopAll(); console.error('\n✕ ' + e.message + '\n'); process.exit(1); });
