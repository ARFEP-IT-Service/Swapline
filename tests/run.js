// Testlauf für Swapline: startet die App (unverpackt) je Testdatei in einem eigenen Testprofil,
// führt die Tests in der Oberfläche aus und gibt eine Tabelle aus. Exitcode 1 bei Fehlern.
//
//   npm test                 alle Tests (ohne Netz, ohne Claude-Aufrufe)
//   npm test -- security     nur Dateien, deren Name "security" enthält
//   npm test -- --no-ui      nur die Prüfungen ohne Oberfläche (tools/release.js startet die Teile gleichzeitig)
//
// Das Testprofil nutzt ein eigenes Konto in einem Temp-Ordner – echte Konten und Einstellungen bleiben unberührt.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const root = path.join(__dirname, '..');
const electron = require(path.join(root, 'node_modules', 'electron'));
const noUi = process.argv[2] === '--no-ui';
const filter = noUi ? '' : process.argv[2] || '';
const files = fs.readdirSync(path.join(__dirname, 'ui')).filter(f => !noUi && f.endsWith('.test.js') && f.includes(filter)).sort();
const helpers = fs.readFileSync(path.join(__dirname, 'ui', '_helpers.js'), 'utf8');
const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');

// Fernzugriff-Test: zweites Konto, Projekt „Arbeit“ (= Testordner) und drei Chats:
// U1 im Projektordner, U2 in einem anderen Ordner (beide Konto test), U3 im Konto test2
function remoteSeed(work, configDir) {
  const other = work + '-other'; // neben dem Projektordner (Unterordner gehören zum Projekt)
  const config2 = path.join(work, 'claude-config-2');
  fs.mkdirSync(other, { recursive: true });
  const chat = (dir, cwd, id, title) => {
    const d = path.join(dir, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, id + '.jsonl'), [
      { type: 'user', cwd, sessionId: id, timestamp: new Date().toISOString(), message: { role: 'user', content: 'Hallo ' + title } },
      { type: 'ai-title', aiTitle: title, sessionId: id },
    ].map(x => JSON.stringify(x)).join('\n') + '\n');
  };
  chat(configDir, work, '11111111-1111-4111-8111-111111111111', 'Chat im Projekt');
  chat(configDir, other, '22222222-2222-4222-8222-222222222222', 'Chat woanders');
  chat(config2, work, '33333333-3333-4333-8333-333333333333', 'Chat im zweiten Konto');
  return {
    bypassAcknowledged: true, // Warnung zu „Alles erlauben“ schon bestätigt (sonst blockiert der native Dialog den Testlauf)
    profiles: [{ id: 'test', name: 'Testkonto', color: '#1581FF', configDir }, { id: 'test2', name: 'Zweitkonto', color: '#22C55E', configDir: config2 }],
    projects: [{ id: 'p-work', name: 'Arbeit', color: '#F59E0B', cwd: work }],
    knownFolders: [work, other],
  };
}

let failed = 0, passed = 0;

// Übersetzungen (ohne App): jeder Text, der in app.js über _('…') bzw. N_('…') angezeigt wird, und jeder
// feste Text aus index.html (data-i18n, title, placeholder, aria-label) braucht einen Eintrag im englischen
// Wörterbuch EN in src/renderer/i18n.js. Schlüssel ist der deutsche Text.
function checkTranslations() {
  const vm = require('vm');
  const dir = path.join(root, 'src', 'renderer');
  const i18n = fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8');
  const { EN } = vm.runInNewContext(i18n + '\n;({ EN })', { navigator: { language: 'de' }, document: { documentElement: {} } });
  const app = ['app.js', 'shell.js', 'xmas.js'].map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const keys = new Map(); // Text -> Fundstelle
  for (const m of app.matchAll(/\bN?_\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.set(vm.runInNewContext(`'${m[1]}'`), 'app.js');
  for (const m of html.matchAll(/\s(?:title|placeholder|aria-label)="([^"]*)"/g)) if (m[1].trim()) keys.set(m[1], 'index.html');
  for (const m of html.matchAll(/<[^>]*\sdata-i18n\b[^>]*>([^<]*)</g)) if (m[1].trim()) keys.set(m[1].trim(), 'index.html');
  const results = [];
  const missing = [...keys].filter(([k]) => !Object.prototype.hasOwnProperty.call(EN, k));
  results.push({ name: `Übersetzungen: alle ${keys.size} Texte haben einen englischen Eintrag`, ok: !missing.length, detail: missing.map(([k, f]) => `${f}: ${JSON.stringify(k)}`).join('\n      ') });
  // _() nur mit festem Text in einfachen Anführungszeichen (Template-Strings und Variablen würden die Prüfung umgehen)
  const dynamic = [...app.matchAll(/\b_\(\s*[`"]/g)].length;
  results.push({ name: 'Übersetzungen: _() nur mit festen Texten in einfachen Anführungszeichen', ok: !dynamic, detail: `${dynamic} Aufruf(e) mit " oder \`` });
  // Platzhalter müssen in beiden Sprachen gleich sein
  const ph = s => [...s.matchAll(/\{(\w+)\}/g)].map(x => x[1]).sort().join(',');
  const badPh = Object.entries(EN).filter(([de, en]) => ph(de) !== ph(en));
  results.push({ name: 'Übersetzungen: gleiche Platzhalter {…} in Deutsch und Englisch', ok: !badPh.length, detail: badPh.map(([k]) => JSON.stringify(k)).join('\n      ') });
  // Türkisch (src/renderer/i18n-tr.js): jeder Text der Oberfläche und jedes tr('…') in src/main.js, gleiche Platzhalter
  const TR = require(path.join(dir, 'i18n-tr.js'));
  const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  const mainKeys = [...mainSrc.matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)].map(m => vm.runInNewContext(`'${m[1]}'`));
  const missTr = [...new Set([...keys.keys(), ...mainKeys])].filter(k => !Object.prototype.hasOwnProperty.call(TR, k));
  results.push({ name: `Übersetzungen: alle Texte haben einen türkischen Eintrag`, ok: !missTr.length, detail: missTr.map(k => JSON.stringify(k)).join('\n      ') });
  const badTr = Object.entries(TR).filter(([de, t]) => typeof t !== 'string' || !t.trim() || ph(de) !== ph(t));
  results.push({ name: 'Übersetzungen: gleiche Platzhalter {…} in Deutsch und Türkisch', ok: !badTr.length, detail: badTr.map(([k]) => JSON.stringify(k)).join('\n      ') });
  // Texte mit eingesetzten Werten (Template-Strings) brauchen Türkisch als dritten Wert
  const tpl2 = [...mainSrc.matchAll(/\btr\(`[^`]*`,\s*`[^`]*`\)/g)].length;
  results.push({ name: 'Übersetzungen: tr(`…`) in main.js mit türkischem dritten Wert', ok: !tpl2, detail: `${tpl2} Aufruf(e) nur mit Deutsch und Englisch` });
  const unused = Object.keys(EN).filter(k => !keys.has(k));
  if (unused.length) console.log(`  (Hinweis: ${unused.length} ungenutzte Einträge in EN: ${unused.slice(0, 10).map(k => JSON.stringify(k)).join(', ')})`);
  return results;
}
if (!filter || 'i18n'.includes(filter)) { // npm test -- i18n: nur diese Prüfung
  console.log('\ni18n');
  let results;
  try { results = checkTranslations(); } catch (e) { results = [{ name: 'Übersetzungen prüfen', ok: false, detail: e.message }]; }
  for (const r of results) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
  }
}

if (!filter || 'server'.includes(filter)) { // Swapline Server (rust/swapline-server): echtes Programm mit nachgebautem Claude Code (nur Linux)
  console.log('\nserver');
  let results;
  try { results = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'server-check.js')], { encoding: 'utf8', timeout: 600000 }).stdout); }
  catch (e) { results = [{ name: 'Server prüfen', ok: false, detail: e.message }]; }
  for (const r of results) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
  }
}

if (!filter || 'import'.includes(filter)) { // Chatliste aus der Electron-Version übernehmen (Swapline Desktop)
  console.log('\nimport');
  let results;
  try { results = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'electron-import-check.js')], { encoding: 'utf8', timeout: 30000 }).stdout); }
  catch (e) { results = [{ name: 'Übernahme prüfen', ok: false, detail: e.message }]; }
  for (const r of results) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
  }
}

if (!filter || 'emoji'.includes(filter)) { // Smileys → Emojis (dieselben Fälle prüft EmojiTest in der Handy-App)
  console.log('\nemoji');
  const { emojify } = require(path.join(root, 'src', 'renderer', 'emoji.js'));
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'emoji-cases.json'), 'utf8'));
  const bad = cases.filter(c => emojify(c.in) !== c.out);
  if (!bad.length) passed++; else failed++;
  console.log(`  ${!bad.length ? '✓' : '✕'} Smileys: ${cases.length} Fälle (Code, Uhrzeiten, URLs und Aufzählungen bleiben)${!bad.length ? '' : '\n      ' + bad.map(c => JSON.stringify(c.in) + ' → ' + JSON.stringify(emojify(c.in))).join('\n      ')}`);
}

if (!filter || 'risk'.includes(filter)) { // Einstufung von Rückfragen (dieselben Fälle prüft RiskTest in der Handy-App)
  console.log('\nrisk');
  const { permRisk } = require(path.join(root, 'src', 'renderer', 'risk.js'));
  const cases = JSON.parse(fs.readFileSync(path.join(__dirname, 'risk-cases.json'), 'utf8'));
  const bad = cases.filter(c => { const r = permRisk(c.tool, c.input); return r.level !== c.level || r.reason !== c.reason; });
  const ok = !bad.length;
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? '✓' : '✕'} Rückfragen: ${cases.length} Fälle richtig eingestuft (kritisch, Vorsicht, normal)${ok ? '' : '\n      ' + bad.map(c => JSON.stringify(c.input)).join('\n      ')}`);
}

if (!filter || 'helpers'.includes(filter)) { // Hilfsagenten (Haiku/Sonnet) nur mit Einstellung, gültiges JSON für --agents
  console.log('\nhelpers');
  const { claudeArgs } = require(path.join(root, 'src', 'chat-core.js'));
  const off = claudeArgs({ model: 'opus' }), on = claudeArgs({ model: 'opus' }, { helpers: true });
  let agents = null; try { agents = JSON.parse(on[on.indexOf('--agents') + 1]); } catch {}
  const ok = !off.includes('--agents') && !!agents && agents['swapline-light']?.model === 'haiku' && agents['swapline-medium']?.model === 'sonnet'
    && Object.values(agents).every(a => a.description && a.prompt) && on[on.indexOf('--model') + 1] === 'opus';
  const art = claudeArgs({ model: 'opus' }, { artifacts: true }), rustHint = /ARTIFACT_HINT: &str = "([^"]+)"/.exec(fs.readFileSync(path.join(root, 'rust', 'swapline-desktop', 'src', 'core.rs'), 'utf8'))?.[1];
  const artOk = !off.includes('--append-system-prompt') && !!rustHint && art[art.indexOf('--append-system-prompt') + 1] === rustHint;
  if (artOk) passed++; else failed++;
  console.log(`  ${artOk ? '✓' : '✕'} Artefakte: Hinweis für Claude nur mit Einstellung, gleicher Text in beiden Fassungen`);
  const S1 = '11111111-1111-4111-8111-111111111111', A1 = '22222222-2222-4222-8222-222222222222';
  const br = claudeArgs({ sessionId: S1, resumeAt: A1 }), noSess = claudeArgs({ resumeAt: A1 });
  const brOk = br.join(' ').includes(`--resume ${S1} --resume-session-at ${A1} --fork-session`) && !noSess.includes('--resume-session-at');
  if (brOk) passed++; else failed++;
  console.log(`  ${brOk ? '✓' : '✕'} Bearbeiten: ab früherer Nachricht als eigener Zweig (--resume-session-at … --fork-session), nur mit Sitzung${brOk ? '' : '\n      ' + br.join(' ')}`);
  { // Verlauf in ein anderes Konto übertragen
    const { transferSession } = require(path.join(root, 'src', 'chat-core.js')), d = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-transfer-'));
    const a = path.join(d, 'a.jsonl'), b = path.join(d, 'b.jsonl'), put = ids => fs.writeFileSync(a, ids.map(i => JSON.stringify({ uuid: i })).join('\n') + '\n'), n = f => fs.readFileSync(f, 'utf8').trim().split('\n').length;
    put(['1', '2']); const t1 = transferSession(a, b), o1 = t1.ok && n(b) === 2 && !fs.existsSync(a) && n(a + '.moved') === 2;
    put(['1', '2', '3']); const o2 = transferSession(a, b).ok && n(b) === 3;
    put(['1']); const t3 = transferSession(a, b), o3 = t3.newer && n(b) === 3 && n(a + '.moved') === 3;
    put(['1', '9']); const t4 = transferSession(a, b), o4 = t4.conflict && !t4.ok && n(b) === 3 && n(a) === 2;
    fs.rmSync(d, { recursive: true, force: true });
    const trOk = o1 && o2 && o3 && o4; if (trOk) passed++; else failed++;
    console.log(`  ${trOk ? '✓' : '✕'} Kontowechsel: neuerer Stand im Zielkonto wird nie überschrieben ${trOk ? '' : [o1, o2, o3, o4]}`);
  }
  if (ok) passed++; else failed++;
  console.log(`  ${ok ? '✓' : '✕'} Hilfsagenten: nur mit Einstellung, Haiku für Leichtes, Sonnet für Mittleres, Hauptmodell bleibt${ok ? '' : '\n      ' + JSON.stringify(on)}`);
}

if (!filter || 'licenses'.includes(filter)) { // Lizenzhinweise (ohne Build): PC-App und Swapline Relay
  console.log('\nlicenses');
  const notices = fs.readFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), 'utf8').toLowerCase();
  const deps = Object.keys(require(path.join(root, 'package.json')).dependencies);
  const missDeps = deps.filter(p => !notices.includes('| ' + p.toLowerCase() + ' '));
  const relayNotices = fs.readFileSync(path.join(root, 'relay', 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const yml = fs.readFileSync(path.join(root, 'relay', 'electron-builder.yml'), 'utf8');
  const relayFiles = [...yml.matchAll(/^\s+- ([\w.-]+\.(?:txt|html))$/gm)].map(m => m[1]);
  const missRelay = relayFiles.filter(f => !relayNotices.includes('licenses/' + f));
  const relayOk = relayFiles.length >= 5 && !missRelay.length && /from: LICENSE/.test(yml) && /from: relay\/THIRD_PARTY_NOTICES\.md/.test(yml);
  for (const [ok, name, detail] of [
    [!missDeps.length, `Lizenzen: alle ${deps.length} Abhängigkeiten der PC-App in THIRD_PARTY_NOTICES.md`, missDeps.join(', ')],
    [relayOk, 'Lizenzen: Relay-Installer enthält LICENSE, Hinweise und Lizenztexte (Electron, Chromium, FFmpeg, NSIS)', missRelay.join(', ') || relayFiles.join(', ')],
  ]) { if (ok) passed++; else failed++; console.log(`  ${ok ? '✓' : '✕'} ${name}${ok ? '' : '\n      ' + detail}`); }
}

if (!filter || 'upnp'.includes(filter)) { // öffentliche Adresse per UPnP (nachgebauter Router, ohne Netz)
  console.log('\nupnp');
  let results;
  try { results = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'upnp-check.js')], { encoding: 'utf8', timeout: 30000 }).stdout); }
  catch (e) { results = [{ name: 'UPnP prüfen', ok: false, detail: e.message }]; }
  for (const r of results) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
  }
}

if (!filter || 'relay'.includes(filter)) { // Vermittler + Haupt-PC + Gerät über den Vermittler (echt, nur 127.0.0.1)
  console.log('\nrelay');
  let results;
  try {
    results = JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'relay-check.js')], { encoding: 'utf8', timeout: 60000 }).stdout);
    results.push(...JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'relay-app-check.js')], { encoding: 'utf8', timeout: 90000 }).stdout)); // App „Swapline Relay“
    results.push(...JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'relay-update-check.js')], { encoding: 'utf8', timeout: 30000 }).stdout)); // eingebautes Update
    results.push(...JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'relay-rust-check.js')], { encoding: 'utf8', timeout: 180000 }).stdout)); // Dienst in Rust (falls gebaut)
    results.push(...JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'history-page-check.js')], { encoding: 'utf8', timeout: 30000 }).stdout)); // Verlauf in Seiten (Fernzugriff)
    results.push(...JSON.parse(spawnSync(process.execPath, [path.join(__dirname, 'images-check.js')], { encoding: 'utf8', timeout: 30000 }).stdout)); // Bilder in Antworten
  } catch (e) { results = [...(results || []), { name: 'Vermittler prüfen', ok: false, detail: e.message }]; }
  for (const r of results) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '\n      ' + r.detail}`);
  }
}

// Testprofil löschen: WebView2 (Swapline Desktop) legt schreibgeschützte Dateien an, die fs.rmSync unter Windows nicht
// entfernt, und gibt sie erst kurz nach dem Beenden frei – dann über PowerShell (Remove-Item -Force) nachfassen
function rmTree(p) {
  try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  catch { spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Remove-Item -LiteralPath $env:SW_DEL -Recurse -Force -ErrorAction SilentlyContinue'], { env: { ...process.env, SW_DEL: p }, stdio: 'ignore' }); }
}
for (const file of files) {
  const name = path.basename(file, '.test.js');
  const profile = `ci-${name}`;
  const userData = path.join(appData, `Swapline-${profile}`);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-test-'));
  const configDir = path.join(work, 'claude-config');
  fs.mkdirSync(configDir, { recursive: true });
  rmTree(userData);
  fs.mkdirSync(userData, { recursive: true });
  // Testkonto mit eigenem (leerem) Konfigurationsordner; Benachrichtigungen aus, damit nichts aufpoppt
  fs.writeFileSync(path.join(userData, 'swapline.json'), JSON.stringify({
    profiles: [{ id: 'test', name: 'Testkonto', color: '#1581FF', configDir }], activeProfileId: 'test',
    favorites: [], usage: {}, projects: [], activeProjectId: 'all', costFixV1: true, costFixV2: true, knownFoldersSeeded: true, knownFolders: [work],
    // language: 'de' – die Prüfungen erwarten deutsche Texte, auch auf Rechnern mit englischem System
    settings: { model: '', permissionMode: 'default', claudePath: '', theme: 'system', notify: 'off', sound: 'off', autoUpdate: true, language: 'de' },
    // Fernzugriff-Test: Warnung zu „Alles erlauben“ schon bestätigt (sonst blockiert der native Dialog den Testlauf)
    ...(name === 'remote' ? remoteSeed(work, configDir) : {}),
    // Umstellung auf 0.19: Geräte und Vermittler wie von 0.18 gespeichert (Schlüssel hier nur Platzhalter)
    ...(name === 'migrate' ? { remoteHost: { enabled: false, port: 47820, devices: [
      { id: '0123456789abcdef', name: 'Altes Handy', createdAt: 1, allowBypass: true, allowProjects: true, keyEnc: 'x' },
      { id: 'fedcba9876543210', name: 'Alter Laptop', createdAt: 2, allowBypass: false, keyEnc: 'x' }],
      relay: { enabled: true, address: 'relay.example', port: 47821, secretEnc: 'x', hostId: '00112233aabbccdd', dialKeyEnc: 'x' } } } : {}),
  }));
  // Langer Chat (30 Fragen) mit einem Artefakt in zwei Fassungen im älteren Teil
  if (name === 'ui') { const d = path.join(configDir, 'projects', work.replace(/[^a-zA-Z0-9]/g, '-')), id = n => '00000000-0000-4000-8000-0000000000' + String(n).padStart(2, '0'), L = [];
    fs.mkdirSync(d, { recursive: true });
    for (let i = 1; i <= 30; i++) {
      const tool = i === 2 ? { name: 'Write', input: { file_path: work + '\\artifacts\\alt.html', content: '<b>1</b>' } } : i === 5 ? { name: 'Edit', input: { file_path: work + '\\artifacts\\alt.html', old_string: '1', new_string: '2' } } : null;
      L.push({ type: 'user', uuid: 'u' + i, cwd: work, message: { role: 'user', content: 'Frage ' + i } }, { type: 'assistant', uuid: tool ? 'a' + i : id(i), message: { role: 'assistant', content: [{ type: 'text', text: 'Antwort ' + i }, ...(tool ? [{ type: 'tool_use', id: 'w' + i, ...tool }] : [])] } });
      if (tool) L.push({ type: 'user', uuid: id(i), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'w' + i, content: 'ok' }] } });
    }
    fs.writeFileSync(path.join(d, '44444444-4444-4444-8444-444444444444.jsonl'), JSON.stringify({ type: 'user', uuid: 'v1', cwd: work, message: { role: 'user', content: 'Aus dem Verlauf' } }) + '\n');
    // nur noch in der Sicherung vorhandener Chat
    const bak = path.join(userData, 'Sicherung', 'test', path.basename(d)); fs.mkdirSync(bak, { recursive: true });
    fs.writeFileSync(path.join(bak, '99999999-9999-4999-8999-999999999999.jsonl'), JSON.stringify({ type: 'user', uuid: 'b1', cwd: work, message: { role: 'user', content: 'Nur in der Sicherung' } }) + '\n');
    fs.writeFileSync(path.join(d, '55555555-5555-4555-8555-555555555555.jsonl'), L.map(x => JSON.stringify(x)).join('\n') + '\n'); }
  // kleines Bild außerhalb des App-Ordners: die Oberfläche darf es nicht laden
  fs.writeFileSync(path.join(work, 'skript.bat'), '@echo off\r\n'); // Dateivorschau: darf nur im Explorer gezeigt, nie geöffnet werden
  // Dateien aus Antworten direkt zeigen: Markdown, Video/Ton (nur Kopf, Inhalt passt zur Endung), PDF, JSON, falsches Video
  fs.writeFileSync(path.join(work, 'notiz.md'), '# Überschrift\n\nText der Notiz\n');
  fs.writeFileSync(path.join(work, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]));
  fs.writeFileSync(path.join(work, 'ton.mp3'), Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64)]));
  fs.writeFileSync(path.join(work, 'doku.pdf'), '%PDF-1.4\n%%EOF\n');
  fs.writeFileSync(path.join(work, 'daten.json'), '{"a":1}\n');
  fs.writeFileSync(path.join(work, 'fake.mp4'), 'kein Video');
  fs.writeFileSync(path.join(work, 'probe.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  const script = path.join(work, 'test.js');
  // In eine Funktion gekapselt, damit Hilfsnamen nicht mit globalen Namen der Oberfläche kollidieren
  const body = fs.readFileSync(path.join(__dirname, 'ui', file), 'utf8');
  // Tauri: jede Prüfung zusätzlich in <Ergebnis>.log (zeigt bei einem Hänger, wo es stehen blieb)
  const trace = process.env.SWAPLINE_DESKTOP === 'tauri' ? "\nconst __check = check; check = (n, ok, d) => { window.__TAURI__.core.invoke('ipc', { ch: 'test:log', args: [n + ' ' + !!ok] }); __check(n, ok, d); };\n" : '';
  fs.writeFileSync(script, `(async () => {\n${helpers.replace('__WORK__', JSON.stringify(work)).replace('const check =', 'let check =') + trace}\nreturn await (\n${body}\n);\n})()`);
  const out = path.join(work, 'result.json');
  const t0 = Date.now();
  // SWAPLINE_DESKTOP=tauri: dieselben Prüfungen gegen Swapline Desktop (Tauri, Debug-Build aus rust/swapline-desktop)
  const tauri = process.env.SWAPLINE_DESKTOP === 'tauri';
  // Konto „Ollama (lokal)“: nachgebautes Ollama, nie das echte dieses PCs
  let ollama = null, ollamaPort = '';
  if (tauri && name === 'ui') {
    ollama = spawn(process.execPath, [path.join(__dirname, 'fake-ollama.js'), work], { stdio: 'ignore' });
    for (let i = 0; i < 100 && !ollamaPort; i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); try { ollamaPort = fs.readFileSync(path.join(work, 'port'), 'utf8'); } catch {} }
  }
  spawnSync(tauri ? path.join(root, 'rust', 'swapline-desktop', 'target', 'debug', 'swapline-desktop.exe') : electron, tauri ? [] : ['.', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], { // Fenster auch hinter anderen weiterzeichnen
    cwd: root, timeout: 180000, stdio: 'ignore',
    env: { ...process.env, SWAPLINE_PROFILE: profile, SWAPLINE_TEST_JS: script, SWAPLINE_TEST_OUT: out, SWAPLINE_SCREENSHOT_DELAY: '1500', SWAPLINE_TEST_AUTOPAIR: '1', SWAPLINE_OLLAMA_PORT: ollamaPort || process.env.SWAPLINE_OLLAMA_PORT || '' },
  });
  if (ollama) ollama.kill();
  let result;
  try { result = JSON.parse(fs.readFileSync(out, 'utf8')); } catch {
    let last = ''; try { last = fs.readFileSync(out + '.log', 'utf8').trim().split('\n').pop(); } catch {}
    result = { error: 'Kein Ergebnis (App abgestürzt oder Zeitüberschreitung)' + (last ? ' – zuletzt: ' + last : '') };
  }
  console.log(`\n${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  if (!Array.isArray(result)) { failed++; console.log('  ✕ ' + (result?.error || 'ungültiges Ergebnis')); }
  else for (const r of result) {
    if (r.ok) passed++; else failed++;
    console.log(`  ${r.ok ? '✓' : '✕'} ${r.name}${r.ok ? '' : '  → ' + (r.detail || '')}`);
  }
  rmTree(userData);
  try { rmTree(work); } catch (e) { console.log('  (Testordner bleibt liegen: ' + e.code + ')'); } // von Windows noch gesperrt: kein Testfehler
  try { rmTree(work + '-other'); } catch {}
}
console.log(`\n${passed} bestanden, ${failed} fehlgeschlagen`);
process.exit(failed ? 1 : 0);
