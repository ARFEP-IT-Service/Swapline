// Swapline Relay in Rust (rust/swapline-relay): dieselben Fälle wie relay-check.js, aber gegen das Rust-Programm –
// mit den echten Gegenstellen aus src/relay-link.js und src/remote.js (Haupt-PC, Koppeln, TLS-PSK, Geräte).
// Wird von tests/run.js gestartet (nur wenn das Programm gebaut ist), Ergebnis als JSON.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { createRelayLink, readLine, dialMac, checkDial, pairDialKey, hmac } = require(path.join(__dirname, '..', 'src', 'relay-link.js'));
const remote = require(path.join(__dirname, '..', 'src', 'remote.js'));

const EXE = path.join(__dirname, '..', 'rust', 'swapline-relay', 'target', 'release', process.platform === 'win32' ? 'swapline-relay.exe' : 'swapline-relay');
const results = [];
const check = (name, ok, detail = '') => results.push({ name: 'Rust-Relay: ' + name, ok: !!ok, detail: String(detail) });
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise(r => setTimeout(r, 40)); } return false; };
const OPTS = { ciphers: 'ECDHE-PSK-CHACHA20-POLY1305', minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2' };
const hex = n => crypto.randomBytes(n).toString('hex');
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

async function dialRelay(port, hostId, dialKey, who = 'pair') {
  const s = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { s.once('connect', res); s.once('error', rej); });
  const hello = await readLine(s);
  s.write(JSON.stringify({ t: 'dial', hostId, who, mac: dialMac(dialKey, hello.nonce, hostId, who) }) + '\n');
  const r = await readLine(s, 20000).catch(e => ({ t: 'error', error: e.message }));
  if (r.t !== 'ok') { s.destroy(); throw new Error(r.error || 'abgelehnt'); }
  return s;
}
async function hostLogin(port, msg) {
  const s = net.connect(port, '127.0.0.1');
  await new Promise((res, rej) => { s.once('connect', res); s.once('error', rej); });
  const hello = await readLine(s);
  s.write(JSON.stringify(msg(hello.nonce)) + '\n');
  const r = await readLine(s).catch(e => ({ t: 'closed', error: e.message }));
  s.destroy();
  return r;
}
function tlsOver(socket, identity, psk) {
  return new Promise((resolve, reject) => {
    const t = tls.connect({ ...OPTS, socket, pskCallback: () => ({ psk, identity }), checkServerIdentity: () => undefined }, () => resolve(t));
    t.once('error', reject);
  });
}
function lines(t) {
  const q = []; let buf = '', wait = null;
  t.setEncoding('utf8');
  t.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { q.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } if (wait && q.length) { const w = wait; wait = null; w(q.shift()); } });
  return () => new Promise(r => (q.length ? r(q.shift()) : (wait = r)));
}
function startRelay(dir, port, cfg = {}) {
  fs.writeFileSync(path.join(dir, 'relay.json'), JSON.stringify({ port: 47821, logFile: 'relay.log', maxPipesPerHost: 10, maxPipes: 50, ...cfg }));
  const p = spawn(EXE, ['run'], { env: { ...process.env, SWAPLINE_RELAY_DIR: dir, SWAPLINE_RELAY_PORT: String(port), SWAPLINE_RELAY_BIND: '127.0.0.1', SWAPLINE_RELAY_QUIET: '1' }, stdio: 'ignore', windowsHide: true });
  return p;
}
const cli = (dir, ...args) => spawnSync(EXE, args, { env: { ...process.env, SWAPLINE_RELAY_DIR: dir, SWAPLINE_RELAY_QUIET: '1' }, encoding: 'utf8' });
const status = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { return {}; } };

(async () => {
  if (!fs.existsSync(EXE)) { process.stdout.write(JSON.stringify([])); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-rust-relay-'));
  const procs = [];
  try {
    // Eintrag per Befehl anlegen (wie in der App): Einrichtungscode srelay2
    const code = cli(dir, 'add', 'Büro <PC>', 'relay.example').stdout.trim();
    const dec = JSON.parse(Buffer.from(code.slice(8), 'base64url').toString());
    const entry = JSON.parse(fs.readFileSync(path.join(dir, 'hosts.json'), 'utf8')).hosts[0];
    check('„add“ erzeugt srelay2-Code mit eigenem Schlüssel, Name bereinigt', code.startsWith('srelay2.') && dec.i === entry.id && dec.k === entry.key && dec.a === 'relay.example' && entry.name === 'Büro PC' && !entry.approved, code.slice(0, 20));

    const port = await freePort();
    procs.push(startRelay(dir, port));
    check('startet und schreibt status.json', await until(() => status(dir).listening === true && status(dir).engine === 'rust'), JSON.stringify(status(dir)));

    // Angriffe
    const legacy = await hostLogin(port, n => ({ t: 'host', hostId: hex(8), mac: hmac('x'.repeat(48), `host|${n}|00`) }));
    check('alter Einrichtungscode (srelay1) abgelehnt', legacy.t === 'error' && legacy.error === 'veraltet', JSON.stringify(legacy));
    const guess = await hostLogin(port, n => ({ t: 'host', key: entry.id, hostId: hex(8), mac: hmac(hex(32), `host|${n}|x`) }));
    check('fremder PC ohne Schlüssel abgelehnt', guess.t === 'closed', JSON.stringify(guess));

    // Haupt-PC wie in Swapline (remote.js + relay-link.js)
    let devices = [];
    const host = remote.createHost({
      getDevices: () => devices, saveDevices: l => { devices = l; },
      encrypt: s => Buffer.from(s).toString('base64'), decrypt: s => Buffer.from(s, 'base64').toString(),
      confirmPair: async () => ({ ok: true, rights: {} }),
      dispatch: async (dev, ch, args) => (ch === 'echo' ? { device: dev.name, args } : null),
      log: () => {}, onChange: () => {},
    });
    const hostPort = await host.start(0, '127.0.0.1');
    const hostId = hex(8);
    const verifyDial = (who, nonce, mac) => {
      if (who === 'pair') { const k = host.pairDialKey(); return !!k && checkDial(k, nonce, hostId, 'pair', mac); }
      const d = devices.find(x => x.id === who);
      return !!d?.dialKeyEnc && checkDial(Buffer.from(d.dialKeyEnc, 'base64').toString(), nonce, hostId, who, mac);
    };
    const link = createRelayLink({ onSocket: (s, from) => host.adopt(s, from), onStatus: () => {} });
    const cfg = { address: '127.0.0.1', port, keyId: entry.id, key: entry.key, hostId, verifyDial };
    link.use(cfg);
    await until(() => link.state === 'pending');
    await until(() => (status(dir).waiting || []).some(w => w.entry === entry.id && w.hostId === hostId));
    check('neuer PC wartet auf „Erlauben“ (status.json)', link.state === 'pending' && (status(dir).waiting || []).length === 1, link.state);
    const appr = cli(dir, 'approve', entry.id);
    check('„approve“ bindet die Kennung', appr.status === 0 && JSON.parse(fs.readFileSync(path.join(dir, 'hosts.json'), 'utf8')).hosts[0].hostId === hostId, appr.stderr);
    await new Promise(r => setTimeout(r, 2300)); // übernimmt hosts.json alle 2 s
    link.use(cfg);
    check('nach „Erlauben“ angemeldet', await until(() => link.state === 'connected'), link.state + ' ' + link.detail);
    const stolen = await hostLogin(port, n => { const h = hex(8); return { t: 'host', key: entry.id, hostId: h, mac: hmac(entry.key, `host|${n}|${h}`) }; });
    check('kopierter Code auf anderem PC abgelehnt', stolen.t === 'closed', JSON.stringify(stolen));

    // Koppeln und Anfragen nur über den Vermittler (TLS-PSK Ende-zu-Ende)
    const { code: pc } = host.startPairing();
    const secret16 = remote.b32decode(pc);
    let wrongPair = ''; try { await dialRelay(port, hostId, pairDialKey(crypto.randomBytes(16)), 'pair'); } catch (e) { wrongPair = e.message; }
    check('Koppeln nur mit dem Schlüssel aus dem gültigen Code', wrongPair === 'abgelehnt', wrongPair);
    const pairKey = crypto.createHash('sha256').update('swapline-pair-v1').update(secret16).digest();
    const pt = await tlsOver(await dialRelay(port, hostId, pairDialKey(secret16), 'pair'), 'pair', pairKey);
    const nextP = lines(pt);
    pt.write(JSON.stringify({ t: 'pair', name: 'Handy' }) + '\n');
    const paired = await nextP();
    check('Koppeln über den Vermittler', paired.t === 'paired' && /^[0-9a-f]{64}$/.test(paired.dialKey || ''), paired.t);
    pt.destroy();
    const dt = await tlsOver(await dialRelay(port, hostId, paired.dialKey, paired.deviceId), paired.deviceId, Buffer.from(paired.key, 'base64'));
    const next = lines(dt);
    dt.write(JSON.stringify({ t: 'req', id: 1, ch: 'echo', args: ['hallo'] }) + '\n');
    const res = await next();
    check('Anfrage und Antwort durch den Vermittler', res.t === 'res' && res.value?.device === 'Handy' && res.value.args[0] === 'hallo', JSON.stringify(res));
    dt.write(JSON.stringify({ t: 'req', id: 2, ch: 'echo', args: ['x'.repeat(300000)] }) + '\n');
    const big = await next();
    check('große Antworten (300 kB) durch den Vermittler', big.t === 'res' && big.value?.args?.[0]?.length === 300000);
    await until(() => status(dir).pipes >= 1, 3000);
    check('Leitung im Status sichtbar', status(dir).pipes >= 1, JSON.stringify(status(dir).hostList));
    dt.destroy();
    let other = ''; try { await dialRelay(port, hostId, paired.dialKey, hex(8)); } catch (e) { other = e.message; }
    check('dialKey gilt nicht unter fremder Geräte-ID', other === 'abgelehnt', other);
    devices = devices.filter(d => d.id !== paired.deviceId);
    let gone = ''; try { await dialRelay(port, hostId, paired.dialKey, paired.deviceId); } catch (e) { gone = e.message; }
    check('entferntes Gerät abgelehnt', gone === 'abgelehnt', gone);

    // Grenzen (eigene Instanz: 1 Leitung je PC)
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-rust-relay2-'));
    fs.copyFileSync(path.join(dir, 'hosts.json'), path.join(dir2, 'hosts.json'));
    const port2 = await freePort();
    procs.push(startRelay(dir2, port2, { maxPipesPerHost: 1, maxPipes: 1 }));
    await until(() => status(dir2).listening === true);
    const held = [];
    const link2 = createRelayLink({ onSocket: s => held.push(s), onStatus: () => {} });
    devices.push({ id: 'abcdefabcdefabcd', name: 'X', dialKeyEnc: Buffer.from('ab'.repeat(32)).toString('base64') });
    link2.use({ ...cfg, port: port2 });
    await until(() => link2.state === 'connected');
    const first = await dialRelay(port2, hostId, 'ab'.repeat(32), 'abcdefabcdefabcd').catch(e => e);
    let full = ''; try { await dialRelay(port2, hostId, 'ab'.repeat(32), 'abcdefabcdefabcd'); } catch (e) { full = e.message; }
    check('Grenze je PC („voll“)', !(first instanceof Error) && full === 'voll', (first instanceof Error ? first.message : 'erste ok') + ' / ' + full);
    if (!(first instanceof Error)) first.destroy();
    held.forEach(x => x.destroy()); link2.use(null);

    // Sperre nach 10 Fehlversuchen, aufheben per Befehl
    // (gesperrte Verbindungen enden schon vor dem „hello“ – das ist gewollt)
    for (let i = 0; i < 10; i++) await hostLogin(port, n => ({ t: 'host', key: entry.id, hostId: hex(8), mac: hmac(hex(32), `host|${n}|x`) })).catch(() => {});
    await until(() => (status(dir).blockedList || []).some(b => b.ip === '127.0.0.1'), 4000);
    const bl = (status(dir).blockedList || [])[0];
    check('gesperrte Adresse mit Anzahl und Grund', bl && bl.count >= 10 && /falsche Anmeldung/.test(bl.reason), JSON.stringify(bl));
    const ub = cli(dir, 'unblock', '127.0.0.1');
    await until(() => (status(dir).blockedList || []).length === 0, 5000);
    check('„unblock“ hebt die Sperre auf', ub.status === 0 && (status(dir).blockedList || []).length === 0 && !fs.existsSync(path.join(dir, 'unblock.json')));

    // Entfernen: PC wird sofort getrennt
    cli(dir, 'remove', entry.id);
    await until(() => link.state !== 'connected', 6000);
    check('entfernter PC getrennt', link.state !== 'connected' && status(dir).hosts === 0, link.state);
    link.use(null); host.stop();

    // TLS statt Anmeldung: verständlicher Hinweis im Protokoll
    let perr = {}; try { await remote.pair({ address: '127.0.0.1', port, code: '0'.repeat(26), name: 'x' }); } catch (e) { perr = e; }
    await new Promise(r => setTimeout(r, 300));
    check('Adresse des Vermittlers als Haupt-PC → Hinweis im Protokoll', /statt Anmeldung.*Kopplungslink/.test(fs.readFileSync(path.join(dir, 'relay.log'), 'utf8')), perr.code);
    check('Protokoll ohne Schlüssel', !fs.readFileSync(path.join(dir, 'relay.log'), 'utf8').includes(entry.key));

    // ungültige Einstellungen: startet nicht, Hinweis im Status
    const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'swapline-rust-relay3-'));
    fs.writeFileSync(path.join(dir3, 'relay.json'), 'kaputt');
    const bad = spawnSync(EXE, ['run'], { env: { ...process.env, SWAPLINE_RELAY_DIR: dir3, SWAPLINE_RELAY_QUIET: '1' }, timeout: 10000 });
    check('ungültige Einstellungen → startet nicht, Hinweis im Status', bad.status === 1 && /Einstellungen/.test(status(dir3).lastError || ''), status(dir3).lastError);
  } catch (e) {
    check('Test', false, e.stack || e.message);
  } finally {
    for (const p of procs) try { p.kill(); } catch {}
  }
  process.stdout.write(JSON.stringify(results));
  process.exit(0);
})();
