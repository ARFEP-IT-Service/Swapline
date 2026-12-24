// Artefakte: Karten und Versionen aus Write/Edit, Fenster neben dem Chat, abgeschotteter Rahmen (keine Verbindung zu Swapline,
// kein Internet ohne Erlaubnis), Diagramme, Links nur auf Klick, Einstellung für Claude
(async () => {
try {
const tick = (ms = 120) => sleep(ms);
const btn = text => [...document.querySelectorAll('#artifact button')].find(b => b.textContent === text || b.title === text);
const msgs = []; const onMsg = e => { if (e.data?.probe) msgs.push(e.data.probe); }; window.addEventListener('message', onMsg);
const probe = async (html, net = false) => { msgs.length = 0; openArtifact(t, { snippet: { key: null, name: 'Probe', kind: 'html', versions: [{ text: html }] }, net }); await until(() => msgs.length, 6000); return msgs[0] || {}; };
xmasToday = () => new Date(2026, 5, 1); applyXmas();
const w = (id, file, content, extra = {}) => ({ kind: 'tool', id, name: 'Write', input: { file_path: WORK + '/' + file, content }, result: 'ok', ...extra });
const e = (id, file, old_string, new_string, extra = {}) => ({ kind: 'tool', id, name: 'Edit', input: { file_path: WORK + '/' + file, old_string, new_string }, result: 'ok', ...extra });
const t = makeTab({ title: 'Artefakte', cwd: WORK }); t.loaded = true; tabs.push(t);
t.items = [{ kind: 'me', text: 'Mach eine Seite', time: Date.now() }, w('1', 'seite.html', '<!doctype html><title>S</title><h1>Eins</h1>'), e('2', 'seite.html', 'Eins', '$& Zwei'),
  e('3', 'seite.html', 'gibt es nicht', 'x'), e('4', 'fremd.html', 'a', 'b'), w('5', 'notiz.md', '# Titel\n\n<img src=x onerror="window.__art=1">'), w('6', 'kaputt.svg', '<svg/>', { isError: true }),
  w('7', 'plan.mmd', 'graph TD\n  A[Start] --> B[Ende]'), w('8', 'prog.js', 'let a = 1'), { kind: 'ai', text: 'Fertig\n\n```svg\n<svg viewBox="0 0 10 10"><circle r="4"/></svg>\n```\n\n```js\nlet a\n```', time: Date.now() }];
await openTab(t.id); await tick();
const list = artifactsOf(t);
check('Artefakte: Seite, Dokument und Diagramm, zuletzt geändertes zuerst', list.map(a => a.name).join() === 'plan.mmd,notiz.md,seite.html', list.map(a => a.name).join());
const s = list.find(a => a.name === 'seite.html');
check('Artefakte: Änderungen ergeben Versionen, unpassende nicht', s.versions.length === 2 && s.versions[1].text.includes('<h1>$& Zwei</h1>'), s.versions.map(v => v.text).join(' | '));
const cards = [...document.querySelectorAll('#messages .art-card')];
check('Karten im Chat mit Name und Version', cards.map(c => c.querySelector('b').textContent + c.querySelector('small').textContent.slice(-1)).join() === 'seite.html1,seite.html2,plan.mmd1', cards.map(c => c.textContent).join());
check('Knopf oben im Chat zeigt die Anzahl', !$('#ch-art').hidden && $('#ch-art').textContent === '3');
check('Codeblöcke: Vorschau nur bei Seite, Grafik und Diagramm', document.querySelectorAll('#messages .art-show').length === 1);
cards[1].click(); await tick();
check('Klick öffnet das Fenster neben dem Chat, neueste Version', !!$('#artifact') && $('#artifact .art-ver').textContent === '2 von 2' && $('#artifact').getBoundingClientRect().left >= $('#chat .pane').getBoundingClientRect().right - 1);
await until(() => /artifact/.test($('.art-frame')?.src || ''));
const f = $('.art-frame');
check('Rahmen ist abgeschottet', f.getAttribute('sandbox') === 'allow-scripts allow-forms' && /^(http:\/\/artifact\.localhost|artifact:\/\/localhost)\/[0-9a-f]{32}$/.test(f.src), f.outerHTML);
btn('Ältere Version').click(); await tick();
check('Ältere Version', $('#artifact .art-ver').textContent === '1 von 2' && artShown.text.includes('<h1>Eins</h1>'));
btn('Code').click(); await tick();
check('Code als Text', $('.art-code').textContent === s.versions[0].text && !$('.art-frame'));
btn('Neuere Version').click(); await tick();
check('Umschalter bleibt auf Code', $('.art-code').textContent === s.versions[1].text);
btn('Vorschau').click(); await tick();
const f2 = $('.art-frame'); renderChat(); await tick();
check('Neuzeichnen des Chats lädt die Vorschau nicht neu', $('.art-frame') === f2);
t.items.push(e('9', 'seite.html', 'Zwei', 'Drei')); artChanged(t, t.items.at(-1)); await tick();
check('Neue Version erscheint sofort', $('#artifact .art-ver').textContent === '3 von 3' && artShown.text.includes('Drei'));
$('.art-name').click(); await tick();
check('Liste aller Artefakte', document.querySelectorAll('.art-list .pm-item').length === 3);
[...document.querySelectorAll('.art-list .pm-item')].find(b => b.textContent.includes('notiz.md')).click(); await tick();
check('Markdown wird dargestellt, nichts ausgeführt', $('.art-md h1')?.textContent === 'Titel' && !$('.art-md [onerror]') && !window.__art);
btn('Vollbild').click(); await tick(); const big = $('#artifact').getBoundingClientRect().width > innerWidth - 40;
key(document.body, 'Escape'); await tick();
check('Vollbild, Esc beendet es', big && !$('#artifact').classList.contains('max') && !!$('#artifact'));
btn('Schließen').click(); await tick();
check('Schließen', !$('#artifact') && !$('#chat').classList.contains('art'));

// Abschottung: von innen geprüft
const inside = await probe(`<!doctype html><script>(async () => { const o = {}; const no = async f => { try { const r = await f(); return r === undefined ? 'undefined' : 'JA ' + String(r).slice(0, 60); } catch { return 'nein'; } };
  o.origin = self.origin; o.parent = await no(() => parent.document.title); o.api = await no(() => parent.api.getStore); o.own = [typeof window.api, typeof window.__TAURI__, typeof window.__TAURI_INTERNALS__, typeof window.require].join();
  o.top = await no(() => { top.location.href = 'https://example.invalid/'; return 'gesetzt'; }); o.pop = String(window.open('https://example.invalid/'));
  for (const [k, u] of [['app', 'http://tauri.localhost/index.html'], ['ipc', 'http://ipc.localhost/ipc'], ['web', 'https://example.invalid/'], ['datei', 'file:///C:/Windows/win.ini']]) o[k] = await no(async () => (await fetch(u, { mode: 'no-cors' })).type);
  o.cw = typeof (window.chrome && window.chrome.webview); o.msg = await no(() => { window.ipc.postMessage(JSON.stringify({ cmd: 'ipc', callback: 1, error: 2, payload: { ch: 'settings:set', args: [{ emoji: false }] }, options: {} })); return undefined; });
  try { localStorage.setItem('a', '1'); o.ls = localStorage.getItem('a'); } catch { o.ls = 'nein'; }
  o.fn = new Function('return 7')(); parent.postMessage({ probe: o }, '*'); })()<\/script>`);
check('Rahmen: eigene Herkunft, kein Zugriff auf Swapline', inside.origin === 'null' && inside.parent === 'nein' && inside.api === 'nein' && inside.own.startsWith('undefined,') && inside.own.endsWith(',undefined'), JSON.stringify(inside));
// Tauri fügt seine Brücke auch in Unterrahmen ein – jeder Weg zum Hauptprozess muss trotzdem ins Leere laufen
const attack = nested => `<script>(async () => { const o = {}; let W = window; try { if (${nested}) { const i = document.createElement('iframe'); document.documentElement.append(i); await new Promise(r => setTimeout(r, 200)); W = i.contentWindow; }
  const t = (k, f) => Promise.race([Promise.resolve().then(f).then(() => { o[k] = 'OK'; }, e => { o[k] = 'Fehler'; }), new Promise(r => setTimeout(() => { o[k] ??= 'keine Antwort'; r(); }, 700))]);
  await Promise.all([t('api', () => W.api.setSettings({ emoji: false })), t('core', () => W.__TAURI__.core.invoke('ipc', { ch: 'settings:set', args: [{ emoji: false }] })), t('innen', () => W.__TAURI_INTERNALS__.invoke('ipc', { ch: 'settings:set', args: [{ emoji: false }] })), t('roh', () => { W.chrome.webview.postMessage('{}'); return new Promise(() => {}); })]); } catch (e) { o.fehler = String(e).slice(0, 120); }
  parent.postMessage({ probe: o }, '*'); })()<\/script>`;
for (const [name, nested, net] of [['Skript im Rahmen', false, false], ['mit Internet-Erlaubnis', false, true], ['innerer Rahmen', true, false]]) {
  const o = await probe(attack(nested), net);
  check('Kein Befehl an Swapline: ' + name, Object.keys(o).length > 0 && !Object.values(o).includes('OK') && (await api.getStore()).settings.emoji !== false, JSON.stringify(o));
}
await probe(`<!doctype html><script>fetch('https://example.invalid/').catch(() => {}); parent.postMessage({ probe: { ok: 1 } }, '*')<\/script>`);
check('Rahmen: kein Zugriff auf App, Internet oder Dateien', ['app', 'ipc', 'web', 'datei'].every(k => inside[k] === 'nein') && inside.pop === 'null' && inside.top !== undefined, JSON.stringify(inside));
await tick(400);
check('Rahmen: Nachricht an den Hauptprozess bleibt ohne Wirkung', (await api.getStore()).settings.emoji !== false && !!$('#artifact'));
check('Rahmen: Skripte und Speicher der Seite funktionieren', inside.ls === '1' && inside.fn === 7);
check('Internet-Zugriff wird gemeldet, nicht ausgeführt', !$('.art-note').hidden && $('.art-note').textContent.includes('Internet'), $('.art-note')?.textContent);
btn('Erlauben').click(); await tick(300);
check('Erlauben gilt nur für dieses Artefakt', artShown.net === true && (await probe(`<script>parent.postMessage({ probe: { ok: 1 } }, '*')<\/script>`)).ok === 1 && artShown.net === false);
await probe(`<a id="l" href="https://example.invalid/x">x</a><script>l.click(); parent.postMessage({ probe: { ok: 1 } }, '*')<\/script>`); await tick(200);
check('Link: Ziel wird gezeigt, öffnet erst auf Klick', $('.art-note').textContent.includes('https://example.invalid/x') && !!btn('Im Browser öffnen') && (await until(() => !!$('.art-frame'), 500)));
await probe(`<script>parent.postMessage({ probe: { ok: 1 } }, '*'); setTimeout(() => { throw new Error('Knall <b>') }, 20)<\/script>`); await until(() => !$('.art-note').hidden, 2000);
check('Fehler der Seite als Text, Vorschlag kommt ins Eingabefeld', $('.art-note').textContent.includes('Knall <b>') && !$('.art-note b'));
btn('Claude beheben lassen').click(); await tick();
check('Vorschlag wird nicht von selbst gesendet', $('#input').value.includes('Knall') && !t.running); $('#input').value = '';
window.postMessage({ swArt: 1, type: 'link', url: 'https://example.invalid/fremd' }, '*'); await tick();
check('Meldungen nur vom gezeigten Rahmen', !$('.art-note').textContent.includes('fremd'));

// Diagramm: Mermaid läuft im Rahmen
openArtifact(t, { key: artKey(WORK + '/plan.mmd') }); msgs.length = 0;
const good = artDocument('mermaid', 'graph TD\n  A[Start] --> B[Ende]').replace(`document.title = 'ok';`, `parent.postMessage({ probe: { svg: !!d.querySelector('svg'), text: d.textContent } }, '*');`);
const put = await api.artifact.put(good); const fr = el('iframe', { sandbox: 'allow-scripts', src: put.url, style: 'position:fixed;width:400px;height:300px' }); document.body.append(fr);
await until(() => msgs.length, 8000); fr.remove();
check('Diagramm wird gezeichnet', msgs[0]?.svg === true && msgs[0].text.includes('Start') && msgs[0].text.includes('Ende'), JSON.stringify(msgs[0]));
check('Inhalt zu groß oder ungültig wird abgelehnt', !!(await api.artifact.put('x'.repeat(6000001))).error && !!(await api.artifact.put(null)).error && !!(await api.artifact.save('x.exe', 'a')).error);
closeArtifact();

// Von selbst öffnen: nur Ordner „artifacts“, nicht nach dem Schließen
const live = (id, file) => { const it = w(id, file, '<h1>x</h1>', { result: undefined }); appendItem(t, it); const busy = it.el.querySelector('.art-card')?.disabled; it.result = 'ok'; refreshItem(t, it); return busy; };
const busy = live('20', 'src/index.html'); await tick(); const no1 = !$('#artifact');
live('21', 'artifacts/uebersicht.html'); await tick(); const yes = $('#artifact .art-name b')?.textContent;
btn('Schließen').click(); await tick(); live('22', 'artifacts/uebersicht.html'); await tick();
check('Öffnet sich von selbst nur im Ordner artifacts und nicht nach dem Schließen', busy === true && no1 && yes === 'uebersicht.html' && !$('#artifact'), [busy, no1, yes].join());
store.settings.toolView = 'hidden'; renderMessages();
check('Karten bleiben sichtbar, wenn Werkzeuge ausgeblendet sind', document.querySelectorAll('#messages .art-card').length >= 5 && !document.querySelector('#messages .tool'));
store.settings.toolView = 'all'; renderMessages();
openArtifact(t, { key: artKey(WORK + '/seite.html') }); const t2 = makeTab({ title: 'Anderer', cwd: '' }); t2.loaded = true; tabs.push(t2); await openTab(t2.id); await tick(); const away = !$('#artifact');
await openTab(t.id); await tick();
check('Fenster gehört zum Chat', away && $('#artifact .art-name b').textContent === 'seite.html');
openSplit(t2.id); await tick(200);
const ar = $('#artifact').getBoundingClientRect(), pr = panes[0].root.getBoundingClientRect();
check('Zwei Chats: Fenster liegt über der anderen Hälfte', ar.left >= pr.right - 12 && document.documentElement.scrollWidth <= innerWidth, JSON.stringify([ar.left, pr.right]));
closePane(1); await tick();
if ($('.art-grip')) { // Rand ziehen: höchstens einmal je Bild, gespeichert wird erst beim Loslassen
  const g = $('.art-grip'), c = $('#chat').getBoundingClientRect(), w0 = uiGet('artWidth', .5), pe = (t, x) => g.dispatchEvent(new PointerEvent(t, { clientX: x, pointerId: 1, bubbles: true }));
  g.setPointerCapture = () => {}; pe('pointerdown', c.left + c.width / 2); pe('pointermove', c.left + c.width * .4); await sleep(80);
  const live = $('#artifact').style.getPropertyValue('--art-w'), during = uiGet('artWidth', .5) === w0 && document.body.classList.contains('sizing');
  pe('pointerup', 0); await sleep(300);
  check('Artefakt breiter ziehen: folgt sofort, gespeichert erst beim Loslassen', Math.abs(parseFloat(live) - 60) < .5 && during && Math.abs(uiGet('artWidth', .5) - .6) < .005 && !document.body.classList.contains('sizing'), live + ' ' + uiGet('artWidth'));
  uiSet('artWidth', w0);
}
store = await api.setSettings({ artifacts: false }); const off = store.settings.artifacts; store = await api.setSettings({ artifacts: 'ja' }); const bad = store.settings.artifacts; store = await api.setSettings({ artifacts: true });
check('Einstellung an/aus, Unsinn abgelehnt', off === false && bad === false && store.settings.artifacts === true);
window.removeEventListener('message', onMsg);
} catch (e) { check('Testlauf ohne Fehler', false, e.stack); }
return T;
})()
