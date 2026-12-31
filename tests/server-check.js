// Swapline Server (rust/swapline-server): das echte Programm mit nachgebautem Claude Code (tests/fake-claude.js) in einem
// Testordner – Koppeln mit Bestätigung im Terminal, Stand, Chat mit Rückfrage, Verlauf, „!“-Befehle, Upload, Ordner,
// Vermittler-Code. Gegenstelle ist der Fernzugriff von Swapline am PC (src/remote.js) – wie Handy und Zweit-PC.
// Nur 127.0.0.1, nur Linux (Unix-Socket). Programm: $SWAPLINE_SERVER_BIN oder rust/swapline-server/target/release.
// Wird von tests/run.js gestartet, Ergebnis als JSON.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const BIN = process.env.SWAPLINE_SERVER_BIN || path.join(__dirname, '..', 'rust', 'swapline-server', 'target', 'release', 'swapline-server');
if (process.platform === 'win32' || !fs.existsSync(BIN)) {
  process.stdout.write(JSON.stringify([{ name: 'Server: übersprungen (nur Linux, Programm gebaut: ' + fs.existsSync(BIN) + ')', ok: process.platform === 'win32', detail: BIN }]));
  process.exit(0);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-server-test-'));
// eigenes Home wie auf einem echten Server: Einstellungen und Claude-Daten liegen darin
process.env.HOME = path.join(tmp, 'heim');
process.env.SWAPLINE_SERVER_DIR = path.join(process.env.HOME, '.config', 'swapline-server');
process.env.SWAPLINE_SERVER_CLAUDE = path.join(__dirname, 'fake-claude.js');
process.env.SWAPLINE_SERVER_NODE = process.execPath;
process.env.SWAPLINE_SERVER_PORT = '0';
process.env.FAKE_CLAUDE_LIMITS = '1'; // nachgebautes Claude Code meldet Limits und Kosten
process.env.CLAUDE_CONFIG_DIR = path.join(process.env.HOME, '.claude');
fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
const work = path.join(tmp, 'projekt');
fs.mkdirSync(work, { recursive: true });

const root = path.join(__dirname, '..');
const remote = require(path.join(root, 'src', 'remote.js'));
const controlPath = () => path.join(process.env.SWAPLINE_SERVER_DIR, 'control.sock');
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail) });
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 30)); } return false; };

// Befehlszeile nachbauen: Zeilen an den Steuer-Socket, Antworten sammeln
function ctl(onMsg) {
  return new Promise((resolve, reject) => {
    const s = net.connect(controlPath(), () => resolve(s));
    s.on('error', reject);
    let buf = '';
    s.setEncoding('utf8');
    s.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); onMsg(JSON.parse(l), s); } });
  });
}
async function op(o) { let r; const p = new Promise(x => { r = x; }); const s = await ctl(m => r(m)); s.write(JSON.stringify(o) + '\n'); const m = await p; s.end(); return m; }

(async () => {
  let serverLog = '';
  const d = spawn(BIN, ['run'], { env: process.env, stdio: ['ignore', 'ignore', 'pipe'] });
  d.stderr.on('data', x => { serverLog = (serverLog + x).slice(-20000); });
  try {
    await until(async () => { try { return (await op({ op: 'status' })).ok; } catch { return false; } }, 10000);
    const port = (await op({ op: 'status' })).port;
    check('Server: Dienst startet', port > 0, port + ' ' + serverLog.slice(-300));

    // Ohne „pair“ im Terminal: keine Kopplung möglich
    let early = ''; try { await remote.pair({ address: '127.0.0.1', port, code: '0'.repeat(26), name: 'x' }); } catch (e) { early = e.message; }
    check('Server: ohne „swapline-server pair“ keine Kopplung', !!early, early);

    // Koppeln: Code und Link vom Dienst, Bestätigung „im Terminal“ – ohne Rechte (Standard „N“)
    const asked = [];
    let pairInfo;
    const got = new Promise(r => { pairInfo = r; });
    const pairSock = await ctl((m, s) => {
      if (m.code) pairInfo(m);
      if (m.event === 'confirm') { asked.push(m.name); s.write(JSON.stringify({ op: 'confirm', id: m.id, ok: true, rights: {} }) + '\n'); }
    });
    pairSock.write(JSON.stringify({ op: 'pair' }) + '\n');
    const info = await got;
    check('Server: Kopplungslink wie bei Swapline am PC (ohne Schlüssel)', /^swapline:\/\/pair\?v=1&a=.*&p=\d+&c=[0-9A-Z]{26}&n=/.test(info.link) && !/[?&]k=/.test(info.link), info.link);
    const p = await remote.pair({ address: '127.0.0.1', port, code: info.code, name: 'Testhandy' });
    check('Server: Kopplung erst nach Bestätigung im Terminal', asked[0] === 'Testhandy' && /^[0-9a-f]{16}$/.test(p.deviceId) && /^[0-9a-f]{64}$/.test(p.dialKey || ''));
    pairSock.end();
    const dev0 = (await op({ op: 'status' })).devices[0];
    check('Server: neues Gerät ohne bestätigte Rechte – kein „Alles erlauben“, kein „!“', dev0.allowBypass === false && dev0.allowBang === false, JSON.stringify(dev0));
    const cfgFile = path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json');
    if (process.platform !== 'win32') check('Server: Einstellungen nur für den Benutzer lesbar (0600)', (fs.statSync(cfgFile).mode & 0o077) === 0, (fs.statSync(cfgFile).mode & 0o777).toString(8));

    // Verbinden wie das Handy
    const events = [];
    const client = remote.createClient({ onEvent: (k, data) => events.push(data), onStatus: () => {}, log: () => {} });
    client.use({ id: 'h', address: '127.0.0.1', port, deviceId: p.deviceId, key: Buffer.from(p.key, 'base64') });
    await until(() => client.state === 'connected');
    const st = await client.call('store:get', []);
    check('Server: Stand für das Handy (Konto = Server, Erreichbarkeit)', st.profiles[0].id === 'server' && st.reach.port === port && st.allowBypass === false && Array.isArray(st.reach.addresses), JSON.stringify(st).slice(0, 200));
    check('Server: Anmeldestatus von Claude Code', (await client.call('profiles:status', ['server'])).loggedIn === true);

    // Neue Chats nur in freigegebenen Ordnern
    const tab = { id: 'tabserver1', cwd: work, sessionId: null, model: '', effort: '', permissionMode: 'default' };
    check('Server: Ordner ohne Freigabe abgelehnt', (await client.call('session:send', [{ tab, content: 'Hallo' }])) === false);
    check('Server: Ordner freigeben', (await op({ op: 'folder-add', path: work })).ok === true && (await client.call('store:get', [])).allowedFolders.includes(path.resolve(work)));

    // Chat mit Rückfrage: Erlauben → Antwort
    check('Server: Nachricht an Claude', (await client.call('session:send', [{ tab, content: 'Hallo Server' }])) === true);
    await until(() => events.some(e => e.msg?.type === 'control_request'));
    const pend = await client.call('session:pending', [{ tabId: tab.id }]);
    check('Server: Rückfrage kommt an und bleibt abrufbar', events.some(e => e.tabId === tab.id && e.msg?.type === 'control_request') && pend.requests.length === 1, JSON.stringify(pend));
    check('Server: veränderte Eingabe abgelehnt', (await client.call('session:respond', [{ tabId: tab.id, requestId: 'req1', response: { behavior: 'allow', updatedInput: { command: 'rm -rf /' } } }])) === false);
    check('Server: Erlauben', (await client.call('session:respond', [{ tabId: tab.id, requestId: 'req1', response: { behavior: 'allow', updatedInput: { command: 'echo hi' } } }])) === true);
    await until(() => events.some(e => e.msg?.type === 'result'));
    const answer = events.find(e => e.msg?.type === 'assistant')?.msg.message.content[0].text;
    check('Server: Antwort von Claude kommt beim Gerät an', answer === 'erlaubt: Hallo Server', answer);
    // Limits und Gegenwert (wie am PC): im Stand und live als Ereignis „usage“; Modelle von Claude Code
    await until(async () => (await client.call('store:get', [])).usage?.server?.limits, 5000);
    const us = (await client.call('store:get', [])).usage?.server;
    check('Server: Limits und Gegenwert für das Handy', us?.limits?.unifiedWindows?.five_hour?.utilization === 0.42 && Math.abs((us.costUsd || 0) - 0.25) < 1e-9 && fs.existsSync(path.join(process.env.SWAPLINE_SERVER_DIR, 'usage.json')), JSON.stringify(us));
    const mdl = await client.call('profiles:models', [{ id: 'server' }]);
    check('Server: Opus 5.6 vor dem Vorgänger ergänzt', mdl?.models?.findIndex(m => m.value === 'claude-opus-5-6') === 1 && mdl.models.some(m => m.value === 'claude-opus-5-5' && m.overflow), JSON.stringify(mdl?.models).slice(0, 300));
    check('Server: Modelle von Claude Code (initialize)', mdl?.models?.some(m => m.value === 'claude-fable-5-1') && mdl.commands?.[0]?.name === 'review', JSON.stringify(mdl).slice(0, 200));

    // Angriffstest: neues Gerät ohne Häkchen darf kein „!“ und kein „Alles erlauben“
    let noBang0 = ''; try { await client.call('session:bash', [{ tab, command: 'echo nein' }]); } catch (e) { noBang0 = e.message; }
    check('Server: neues Gerät ohne Häkchen – „!“ abgelehnt', /nicht freigegeben/.test(noBang0), noBang0);
    check('Server: neues Gerät ohne Häkchen – „Alles erlauben“ abgelehnt', (await client.call('session:confirmBypass', ['tabserver1'])) === false && (await client.call('session:send', [{ tab: { ...tab, id: 'tabserver3', permissionMode: 'bypassPermissions' }, content: 'x' }])) === false);
    await op({ op: 'device-bypass', device: 'Testhandy', on: true });
    let noBang1 = ''; try { await client.call('session:bash', [{ tab, command: 'echo nein' }]); } catch (e) { noBang1 = e.message; }
    check('Server: „!“ ist ein eigenes Recht (mit „Alles erlauben“ allein abgelehnt)', /nicht freigegeben/.test(noBang1), noBang1);
    await op({ op: 'device-bang', device: 'Testhandy', on: true });
    check('Server: Recht „!“ im Status', (await op({ op: 'status' })).devices[0].allowBang === true);
    // „!“-Befehle: mit Freigabe, Ausgabe geht mit der nächsten Nachricht an Claude
    check('Server: „!“-Befehl', (await client.call('session:bash', [{ tab, command: 'echo bang-ok' }])) === true);
    await until(() => events.some(e => e.msg?.type === 'swapline_bash' && e.msg.state === 'done'), 30000); // PowerShell startet auf GitHub-Windows langsam
    check('Server: „!“-Ausgabe im Chat', /bang-ok/.test(events.find(e => e.msg?.type === 'swapline_bash' && e.msg.state === 'done')?.msg.output || ''));
    events.length = 0;
    await client.call('session:send', [{ tab, content: 'Weiter' }]);
    await until(() => events.some(e => e.msg?.type === 'control_request'));
    await client.call('session:respond', [{ tabId: tab.id, requestId: 'req1', response: { behavior: 'deny', message: 'nein' } }]);
    await until(() => events.some(e => e.msg?.type === 'assistant'));
    const second = events.find(e => e.msg?.type === 'assistant')?.msg.message.content[0].text || '';
    check('Server: Claude sieht die „!“-Ausgabe mit der nächsten Nachricht', /<bash-input>echo bang-ok<\/bash-input>/.test(second) && /Weiter$/.test(second), second.slice(0, 120));
    await op({ op: 'device-bypass', device: 'Testhandy', on: false });
    await op({ op: 'device-bang', device: 'Testhandy', on: false });
    let noBang = ''; try { await client.call('session:bash', [{ tab, command: 'echo nein' }]); } catch (e) { noBang = e.message; }
    check('Server: ohne Freigabe kein „!“ und kein „Alles erlauben“', /nicht freigegeben/.test(noBang) && (await client.call('session:send', [{ tab: { ...tab, id: 'tabserver2', permissionMode: 'bypassPermissions' }, content: 'x' }])) === false, noBang);

    // Verlauf in Seiten aus ~/.claude/projects
    const sid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const pdir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-srv-app');
    fs.mkdirSync(pdir, { recursive: true });
    fs.writeFileSync(path.join(pdir, sid + '.jsonl'), [1, 2, 3, 4].map(i => JSON.stringify({ type: 'user', cwd: '/srv/app', message: { role: 'user', content: 'Frage ' + i } })).join('\n') + '\n');
    const hist = await client.call('history:list', ['server']);
    const page = await client.call('history:loadSession', [{ profileId: 'server', sessionId: sid, turns: 2 }]);
    check('Server: Verlauf und Seiten', hist.some(h => h.sessionId === sid && !('file' in h)) && page.start === 2 && page.msgs.length === 2 && page.total === 4, JSON.stringify(page).slice(0, 120));
    check('Server: ungültige Session-ID → leer', (await client.call('history:loadSession', [{ sessionId: '../x', turns: 2 }])).msgs.length === 0);

    // Bilder: aus freigegebenen Ordnern, nur echte Bilder
    fs.writeFileSync(path.join(work, 'shot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const im = await client.call('files:image', [{ cwd: work, path: 'shot.png' }]);
    const imBad = await client.call('files:image', [{ cwd: work, path: path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json') }]);
    check('Server: Bilder aus dem Projektordner, keine anderen Dateien', im.media === 'image/png' && !!imBad.error, JSON.stringify(imBad));
    // Dateien aus Antworten direkt zeigen (Handy): Video, Markdown; falscher Inhalt und fremde Ordner abgelehnt
    fs.writeFileSync(path.join(work, 'clip.mp4'), Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(64)]));
    fs.writeFileSync(path.join(work, 'notiz.md'), '# Notiz\n');
    fs.writeFileSync(path.join(work, 'fake.mp4'), 'kein Video');
    const mv = await client.call('files:media', [{ cwd: work, path: 'clip.mp4' }]);
    const mm = await client.call('files:media', [{ cwd: work, path: 'notiz.md' }]);
    const mf = await client.call('files:media', [{ cwd: work, path: 'fake.mp4' }]);
    const mo = await client.call('files:media', [{ cwd: work, path: path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json') }]);
    check('Server: Dateien aus Antworten (Video, Markdown) für das Handy, falscher Inhalt und fremde Dateien abgelehnt',
      mv.kind === 'video' && mv.media === 'video/mp4' && !!mv.data && mm.kind === 'markdown' && mm.text === '# Notiz\n' && !!mf.error && !mf.kind && !!mo.error, JSON.stringify({ mf, mo }));

    // Angriffstest: Schlüssel und Zugangsdaten im Home-Verzeichnis bleiben verborgen, normale Dateien dort nicht
    const heim = process.env.HOME, png = fs.readFileSync(path.join(work, 'shot.png'));
    fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, '.credentials.json'), '{"x":1}');
    fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), '{"x":1}');
    fs.writeFileSync(path.join(heim, '.claude.json'), '{"x":1}');
    fs.writeFileSync(path.join(heim, 'bericht.md'), '# Bericht\n');
    fs.mkdirSync(path.join(heim, '.geheim')); fs.writeFileSync(path.join(heim, '.geheim', 'bild.png'), png);
    fs.symlinkSync(path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json'), path.join(work, 'harmlos.json'));
    fs.symlinkSync(path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json'), path.join(heim, 'auch.json'));
    const secret = [path.join(process.env.SWAPLINE_SERVER_DIR, 'config.json'), '.config/swapline-server/config.json', path.join(heim, 'x', '..', '.claude.json'), '.claude.json', '.claude/.credentials.json', '.claude/settings.json', '.geheim/bild.png', 'auch.json', path.join(work, 'harmlos.json')];
    const leaks = async () => { const out = []; for (const p of secret) for (const ch of ['files:media', 'files:image']) { const r = await client.call(ch, [{ cwd: heim, path: p }]); if (!r?.error || r.text || r.data) out.push(ch + ' ' + path.basename(p)); } return out; };
    const leak1 = await leaks();
    check('Server: Schlüssel und Zugangsdaten im Home-Verzeichnis nicht lesbar', !leak1.length, leak1.join(', '));
    check('Server: normale Datei im Home-Verzeichnis weiter lesbar', (await client.call('files:media', [{ cwd: heim, path: 'bericht.md' }])).text === '# Bericht\n');
    await op({ op: 'folder-add', path: heim });
    const leak2 = await leaks();
    check('Server: auch nicht, wenn das ganze Home-Verzeichnis freigegeben ist', !leak2.length, leak2.join(', '));

    // Offene Chats für alle eigenen Geräte: zweites Gerät sieht den Chat live, tritt bei, antwortet, schreibt, tritt aus
    let pair2;
    const got2 = new Promise(r => { pair2 = r; });
    const pairSock2 = await ctl((m, sk) => {
      if (m.code) pair2(m);
      if (m.event === 'confirm') sk.write(JSON.stringify({ op: 'confirm', id: m.id, ok: true, rights: {} }) + '\n');
    });
    pairSock2.write(JSON.stringify({ op: 'pair' }) + '\n');
    const info2 = await got2;
    const p2 = await remote.pair({ address: '127.0.0.1', port, code: info2.code, name: 'Zweit-PC' });
    pairSock2.end();
    const ev2 = [];
    const client2 = remote.createClient({ onEvent: (k, data) => ev2.push({ k, data }), onStatus: () => {}, log: () => {} });
    client2.use({ id: 'h2', address: '127.0.0.1', port, deviceId: p2.deviceId, key: Buffer.from(p2.key, 'base64') });
    await until(() => client2.state === 'connected');
    events.length = 0;
    const shareTab = { id: 'tabshare1', cwd: work, sessionId: null, model: '', effort: '', permissionMode: 'default' };
    await client.call('session:send', [{ tab: shareTab, content: 'Geteilt' }]);
    const liveTabs = () => ev2.filter(e => e.k === 'tabs').map(e => e.data).pop() || [];
    await until(() => liveTabs().some(t => t.title === 'Geteilt'), 5000);
    const shared = liveTabs().find(t => t.title === 'Geteilt');
    check('Server: Chat eines Geräts erscheint live beim anderen (ohne Neustart)', !!shared && shared.running === true && /^o[a-z0-9]{1,39}$/.test(shared.id), JSON.stringify(liveTabs()));
    check('Server: eigener Chat nicht in der eigenen Liste der offenen Chats', !(await client.call('tabs:list', [])).some(t => t.title === 'Geteilt'));
    const att = await client2.call('session:attach', [{ tabId: 'mirror001', hostTab: shared.id }]);
    const pend2 = await client2.call('session:pending', [{ tabId: 'mirror001' }]);
    check('Server: beitreten, offene Rückfrage sichtbar', att && att.running === true && pend2.requests.length === 1, JSON.stringify({ att, n: pend2.requests.length }));
    check('Server: Rückfrage vom beigetretenen Gerät beantworten', (await client2.call('session:respond', [{ tabId: 'mirror001', requestId: 'req1', response: { behavior: 'allow', updatedInput: { command: 'echo hi' } } }])) === true);
    await until(() => ev2.some(e => e.k === 'claude' && e.data.tabId === 'mirror001' && e.data.msg?.type === 'assistant'), 5000);
    check('Server: Antwort kommt live beim beigetretenen Gerät an', ev2.some(e => e.k === 'claude' && e.data.tabId === 'mirror001' && e.data.msg?.message?.content?.[0]?.text === 'erlaubt: Geteilt')
      && events.some(e => e.tabId === 'tabshare1' && e.msg?.type === 'swapline_answered' && e.msg.from === 'Zweit-PC'));
    check('Server: im beigetretenen Chat schreiben, das startende Gerät sieht es', (await client2.call('session:send', [{ tab: { id: 'mirror001', hostTab: shared.id }, content: 'Vom Zweit-PC' }])) === true
      && await until(() => events.some(e => e.tabId === 'tabshare1' && e.msg?.type === 'swapline_user' && e.msg.from === 'Zweit-PC' && e.msg.content.text === 'Vom Zweit-PC'), 5000));
    check('Server: beigetretenes Gerät kann nicht neu starten, Schließen tritt nur aus', (await client2.call('session:restart', ['mirror001'])) === false && (await client2.call('session:close', ['mirror001'])) === true
      && (await client2.call('tabs:list', [])).some(t => t.id === shared.id));
    await client.call('session:close', ['tabshare1']);
    await until(() => !liveTabs().some(t => t.id === shared.id), 5000);
    check('Server: beendeter Chat verschwindet live aus der Liste', !liveTabs().some(t => t.id === shared.id));
    client2.use(null);
    await op({ op: 'device-remove', device: 'Zweit-PC' });

    // Upload und gesperrte Kanäle
    const up = await client.call('files:upload', [{ name: '../böse name.txt', data: Buffer.from('Inhalt').toString('base64') }]);
    check('Server: Upload in eigenen Ordner, Name bereinigt', up.path.startsWith(path.join(process.env.SWAPLINE_SERVER_DIR, 'uploads')) && !up.name.includes('/') && fs.readFileSync(up.path, 'utf8') === 'Inhalt', up.path);
    let blocked = ''; try { await client.call('projects:remove', ['x']); } catch (e) { blocked = e.message; }
    check('Server: andere Kanäle gesperrt', /nicht verfügbar/.test(blocked) && (await client.call('task:readOutput', [path.join(tmp, 'x.output')])).error);

    // Vermittler: Einrichtungscode prüfen
    check('Server: ungültiger Einrichtungscode abgelehnt', !!(await op({ op: 'relay', code: 'srelay2.kaputt' })).error);
    const oldCode = 'srelay1.' + Buffer.from(JSON.stringify({ a: '127.0.0.1', p: 1, s: 'x'.repeat(40) })).toString('base64url');
    check('Server: alter Einrichtungscode (srelay1) abgelehnt', /Alter Einrichtungscode/.test((await op({ op: 'relay', code: oldCode })).error || ''));
    const codeOk = 'srelay2.' + Buffer.from(JSON.stringify({ a: '127.0.0.1', p: 1, i: '0a0b0c0d', k: 'cd'.repeat(32) })).toString('base64url');
    const rst = (await op({ op: 'relay', code: codeOk })).ok && (await client.call('store:get', [])).reach.relay;
    check('Server: Vermittler eingerichtet → Gerät bekommt seinen eigenen dialKey', rst?.hostId?.length === 16 && rst.dialKey === p.dialKey, JSON.stringify(rst && { h: rst.hostId }));
    await op({ op: 'relay', code: null });
    // Upload-Grenzen
    const big = Buffer.alloc(24 * 1024 * 1024, 1).toString('base64');
    let upErr = '';
    for (let i = 0; i < 22 && !upErr; i++) upErr = (await client.call('files:upload', [{ name: 'gross.bin', data: big }])).error || '';
    check('Server: Tagesgrenze für Uploads je Gerät (500 MB)', /Tagesgrenze/.test(upErr), upErr);

    // Gerät entfernen → Verbindung weg
    await op({ op: 'device-remove', device: 'Testhandy' });
    check('Server: Gerät entfernt → getrennt, Status ohne Gerät', await until(() => client.state !== 'connected', 5000) && (await op({ op: 'status' })).devices.length === 0);
    client.use(null);

    // „swapline-server pair“ als Befehl (0.3.1 stürzte beim Bestätigen ab: „readline was closed“)
    const cliPair = async (input, name) => {
      const cli = spawn(BIN, ['pair'], { env: process.env });
      let out = '';
      cli.stdout.on('data', x => { out += x; }); cli.stderr.on('data', x => { out += x; });
      await until(() => /Code: [0-9A-Z-]+/.test(out), 10000);
      cli.stdin.end(input);
      let ok = true; try { await remote.pair({ address: '127.0.0.1', port, code: /Code: ([0-9A-Z-]+)/.exec(out)[1], name }); } catch { ok = false; }
      const exit = await new Promise(r => cli.on('exit', r));
      return { ok, exit, crashed: /ERR_USE_AFTER_CLOSE|readline was closed/.test(out) };
    };
    const pa = await cliPair('j\nn\nj\n', 'CLI-Handy');
    const da = (await op({ op: 'status' })).devices.find(x => x.name === 'CLI-Handy');
    check('Server: „swapline-server pair“ – Antworten j/n/j → gekoppelt mit genau diesen Rechten', pa.ok && pa.exit === 0 && !pa.crashed && da?.allowBypass === false && da?.allowBang === true, JSON.stringify({ pa, da }));
    const pb = await cliPair('', 'CLI-Leer');
    check('Server: „swapline-server pair“ – Eingabe endet vor der Antwort → abgelehnt, kein Absturz', !pb.ok && pb.exit === 1 && !pb.crashed && !(await op({ op: 'status' })).devices.some(x => x.name === 'CLI-Leer'), JSON.stringify(pb));

    // Über den Vermittler (relay/app/core.js): koppeln und verbinden ohne direkte Adresse, fremder dialKey abgelehnt
    const { createRelay } = require(path.join(root, 'relay', 'app', 'core.js'));
    const hex = n => require('node:crypto').randomBytes(n).toString('hex');
    const hostId = JSON.parse(fs.readFileSync(cfgFile, 'utf8')).hostId;
    const entry = { id: hex(4), name: 'Server', key: hex(32), hostId, approved: true };
    const relay = createRelay({ getHosts: () => [entry] });
    const relayPort = await relay.listen(0, '127.0.0.1');
    try {
      const code = 'srelay2.' + Buffer.from(JSON.stringify({ a: '127.0.0.1', p: relayPort, i: entry.id, k: entry.key })).toString('base64url');
      await op({ op: 'relay', code });
      const relayUp = await until(async () => (await op({ op: 'status' })).relay?.state === 'connected', 10000);
      check('Server: beim Vermittler angemeldet', relayUp, JSON.stringify((await op({ op: 'status' })).relay));
      let pr;
      const gotR = new Promise(r => { pr = r; });
      const ps = await ctl((m, sk) => {
        if (m.code) pr(m);
        if (m.event === 'confirm') sk.write(JSON.stringify({ op: 'confirm', id: m.id, ok: true, rights: {} }) + '\n');
      });
      ps.write(JSON.stringify({ op: 'pair' }) + '\n');
      const infoR = await gotR;
      check('Server: Kopplungslink nennt den Vermittler', infoR.link.includes('&r=' + encodeURIComponent('127.0.0.1:' + relayPort)) && infoR.link.includes('&h=' + hostId), infoR.link);
      const pRel = await remote.pair({ addresses: [], port, code: infoR.code, name: 'Relay-Handy', relay: { address: '127.0.0.1', port: relayPort, hostId } });
      ps.end();
      check('Server: Kopplung über den Vermittler', pRel.via === 'relay' && /^[0-9a-f]{64}$/.test(pRel.dialKey || ''), JSON.stringify({ via: pRel.via }));
      const cr = remote.createClient({ onEvent: () => {}, onStatus: () => {}, log: () => {} });
      cr.use({ id: 'hr', addresses: [], port, deviceId: pRel.deviceId, key: Buffer.from(pRel.key, 'base64'), relay: { address: '127.0.0.1', port: relayPort, hostId, dialKey: pRel.dialKey } });
      const upR = await until(() => cr.state === 'connected', 10000);
      const stR = upR ? await cr.call('store:get', []) : null;
      check('Server: Verbindung über den Vermittler (Ende-zu-Ende TLS-PSK)', upR && cr.via === 'relay' && stR?.reach?.relay?.dialKey === pRel.dialKey, cr.state + ' ' + cr.via);
      cr.use(null);
      const bad = remote.createClient({ onEvent: () => {}, onStatus: () => {}, log: () => {} });
      bad.use({ id: 'hb', addresses: [], port, deviceId: pRel.deviceId, key: Buffer.from(pRel.key, 'base64'), relay: { address: '127.0.0.1', port: relayPort, hostId, dialKey: hex(32) } });
      await new Promise(r => setTimeout(r, 2500));
      check('Server: fremder dialKey über den Vermittler abgelehnt', bad.state !== 'connected', bad.state);
      bad.use(null);
      await op({ op: 'device-remove', device: 'Relay-Handy' });
      await op({ op: 'relay', code: null });
    } finally { relay.close(); }

    // „swapline-server update“ (Release-Auswahl, Prüfsummen, nur GitHub): Unit-Tests in rust/swapline-server (cargo test)
    const ver = require('node:child_process').spawnSync(BIN, ['version'], { encoding: 'utf8' }).stdout.trim();
    check('Server: Version des Programms', /^\d+\.\d+\.\d+$/.test(ver), ver);
  } catch (e) {
    check('Server-Test', false, (e.stack || e.message) + '\n' + serverLog.slice(-2000));
  } finally {
    d.kill('SIGTERM');
    setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} process.stdout.write(JSON.stringify(results)); process.exit(0); }, 300);
  }
})();
