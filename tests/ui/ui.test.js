// Oberfläche: Chats, Projekte, Eingabe, Anhänge, Karten, Anzeige-Optionen (ohne Netz, ohne Claude-Aufrufe)
(async () => {
  const input = $('#input');
  const t = makeTab({ title: 'Testchat' }); tabs.push(t); await openTab(t.id);
  check('Chat öffnet sich', $('#ch-title').textContent === 'Testchat' && !$('#chat-view').hidden);
  input.blur();
  $('#btn-mic').click();
  await new Promise(r => setTimeout(r, 50));
  check('Diktieren: Mikrofon-Knopf setzt den Fokus ins Eingabefeld', document.activeElement === input && (await api.dictate()) === true);

  // Nachrichten und Kosten
  t.items.push({ kind: 'me', text: 'Frage', time: Date.now() }, { kind: 'ai', text: '## Antwort\n- **fett**\n\n```js\nx()\n```', time: Date.now() });
  renderMessages();
  check('Antwort wird als Markdown gerendert', !!document.querySelector('.msg.ai .bubble h2') && !!document.querySelector('.md pre code'));
  check('Uhrzeit und Kopieren-Knopf unter der Antwort', !!document.querySelector('.ai-foot .msg-time') && !!document.querySelector('.copy-answer'));
  t.running = true;
  ingest(t, { type: 'result', duration_ms: 1200, total_cost_usd: 0.5, swapline_cost_delta: 0.0123 });
  check('Kostenzeile zeigt Zuwachs der Antwort', /\$0\.012/.test([...document.querySelectorAll('.result-line')].at(-1)?.textContent || ''));

  // Umbenennen
  $('#ch-title').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  const ti = $('.modal.rename input'); ti.value = '  Neuer   Name s ';
  renderChat(); // laufende Antwort zeichnet den Kopf neu – Eingabe darf nicht verloren gehen
  check('Umbenennen bleibt offen, während der Chat neu gezeichnet wird', $('.modal.rename input') === ti && document.activeElement === ti);
  key(ti, 'Enter');
  check('Chat umbenennen (Leerzeichen bereinigt, „s“ bleibt)', t.title === 'Neuer Name s' && $('#ch-title').textContent === 'Neuer Name s' && !$('.modal.rename'), t.title);
  t.sessionId = 'sess-umbenannt'; rememberTitle(t); t.sessionId = null;
  check('Umbenannter Chat heißt auch im Verlauf so', sessionTitle({ sessionId: 'sess-umbenannt', title: 'Alt' }) === 'Neuer Name s' && sessionTitle({ sessionId: 'x', title: 'Alt' }) === 'Alt');

  // Werkzeug-Aufrufe
  const tool = (name, result = 'ok') => ({ kind: 'tool', id: Math.random().toString(36), name, input: { command: 'ls' }, result });
  t.items.push(tool('Read'), tool('Bash'), { kind: 'ai', text: 'x', time: Date.now() }, tool('Edit'));
  for (const [mode, expect] of [['all', [3, 0]], ['compact', [3, 2]], ['hidden', [0, 0]]]) {
    store = await api.setSettings({ toolView: mode }); renderMessages();
    const got = [document.querySelectorAll('#messages .tool').length, document.querySelectorAll('#messages .tool-group').length];
    check(`Werkzeug-Aufrufe „${mode}“`, JSON.stringify(got) === JSON.stringify(expect), JSON.stringify(got));
  }
  store = await api.setSettings({ toolView: 'all' });

  // Karten
  ingest(t, { type: 'control_request', request_id: 'p1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '# Plan\n1. A' } } });
  check('Plan-Karte mit drei Knöpfen', [...(document.querySelector('.card.plan')?.querySelectorAll('button') || [])].length === 3);
  ingest(t, { type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [{ question: 'Farbe?', options: [{ label: 'Blau' }, { label: 'Rot' }] }] } } });
  check('Fragen-Karte mit Antwortmöglichkeiten', document.querySelectorAll('.card .opt').length === 2);
  ingest(t, { type: 'system', subtype: 'away_summary', content: 'Ziel ist X.' });
  check('Recap wird angezeigt', /Ziel ist X/.test(document.querySelector('.recap')?.textContent || ''));
  ingest(t, { type: 'system', subtype: 'task_started', task_id: 'b1', description: 'Build', task_type: 'local_bash' });
  check('Hintergrund-Aufgabe erscheint in der Leiste', /läuft/.test($('#bgbar').textContent) && !$('#bgbar').hidden);
  t.running = false; renderList();
  check('Chat bleibt aktiv, solange eine Hintergrund-Aufgabe läuft', !!document.querySelector('#list .item.active .busy.bg'));
  ingest(t, { type: 'system', subtype: 'task_notification', task_id: 'b1', status: 'completed', summary: 'fertig' });
  check('Hintergrund-Aufgabe beendet', /beendet/.test($('#bgbar').textContent) && !document.querySelector('#list .item.active .busy'));
  bgDoneHideMs = 150;
  ingest(t, { type: 'system', subtype: 'task_started', task_id: 'b2', description: 'Kurz', task_type: 'local_bash' });
  ingest(t, { type: 'system', subtype: 'task_started', task_id: 'b3', description: 'Fehler', task_type: 'local_bash' });
  ingest(t, { type: 'system', subtype: 'task_notification', task_id: 'b2', status: 'completed', summary: 'ok' });
  ingest(t, { type: 'system', subtype: 'task_notification', task_id: 'b3', status: 'failed', summary: 'kaputt' });
  await sleep(400);
  check('Erfolgreich beendete Aufgaben verschwinden von selbst, fehlgeschlagene bleiben', !t.tasks.b2 && t.tasks.b3?.status === 'failed' && !$('#bgbar').hidden, JSON.stringify(Object.keys(t.tasks)));
  delete t.tasks.b1; delete t.tasks.b3; renderBgBar(t);
  check('Ohne Aufgaben ist die Leiste weg', $('#bgbar').hidden);
  bgDoneHideMs = 4000;

  // Knopf „Ganz nach unten“
  for (let i = 0; i < 40; i++) t.items.push({ kind: 'ai', text: 'Zeile ' + i + '\n\n'.repeat(3) + 'Text', time: Date.now() });
  renderMessages();
  const box = $('#messages');
  box.scrollTop = 0; updateBottomBtn();
  check('Weiter oben: Knopf „Ganz nach unten“ sichtbar', !$('#btn-bottom').hidden);
  scrollToBottom(false); updateBottomBtn();
  check('Unten angekommen: Knopf wieder weg', $('#btn-bottom').hidden && box.scrollHeight - box.scrollTop - box.clientHeight < 5);

  // /-Befehle und Eingabe-Verlauf
  typeInto(input, '/ren');
  check('/-Befehle: Liste mit Treffer', (document.querySelector('#cmd-popup .cmd-name')?.textContent || '').startsWith('/rename'));
  key(input, 'Escape');
  check('/-Befehle: Esc schließt die Liste', !$('#cmd-popup'));
  rememberInput('eins'); rememberInput('zwei');
  typeInto(input, ''); key(input, 'ArrowUp'); const a = input.value; key(input, 'ArrowUp'); const b = input.value; key(input, 'ArrowDown'); key(input, 'ArrowDown');
  check('Eingabe-Verlauf ↑↑↓↓', a === 'zwei' && b === 'eins' && input.value === '', JSON.stringify([a, b, input.value]));

  // Anhänge
  const cv = document.createElement('canvas'); cv.width = cv.height = 8;
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  await addFiles([new File([blob], 'bild.png', { type: 'image/png' })]);
  check('Bild-Anhang erscheint', attachments.length === 1 && !!document.querySelector('#attachbar img'));
  attachments = []; renderAttachments();

  // Projekte
  store = await api.projects.add({ name: 'A' }); const A = store.projects.at(-1).id;
  store = await api.projects.add({ name: 'Leer' }); const L = store.projects.at(-1).id;
  const ta = makeTab({ title: 'In A', projectId: A, updated: 5 }); tabs.push(ta);
  await switchProject(A);
  check('Projektwechsel öffnet Chat des Projekts', activeTabId === ta.id);
  await switchProject(L);
  check('Leeres Projekt zeigt Startansicht', activeTabId === null && !$('#empty').hidden);
  await switchProject('all');

  // Projekt-Ordner in der Leiste
  store = await api.projects.groupAdd({ name: 'Kunden', color: '#1581FF' }); const G = store.projectGroups.at(-1).id;
  store = await api.projects.add({ name: 'Kunde A', groupId: G }); const PA = store.projects.at(-1).id;
  renderRail();
  check('Ordner in der Leiste mit Projekt darin', !!document.querySelector('.rail-group-wrap.open .rail-group-kids .rail-profile'));
  toggleGroup(G);
  check('Ordner zuklappbar, Anzahl sichtbar', !document.querySelector('.rail-group-kids') && document.querySelector('.rail-group .count')?.textContent === '1');
  toggleGroup(G);
  store = await api.projects.update(PA, { groupId: 'g-gibtsnicht' });
  check('Ungültiger Ordner wird verworfen', !store.projects.find(p => p.id === PA).groupId);
  await moveProjectToGroup(PA, G);
  check('Projekt in Ordner verschoben', store.projects.find(p => p.id === PA).groupId === G);
  store = await api.projects.groupRemove(G); renderRail();
  check('Ordner löschen behält die Projekte', store.projects.some(p => p.id === PA && !p.groupId) && !store.projectGroups.length && !document.querySelector('.rail-group'));

  // Geräte in der Leiste (gekoppelte Haupt-PCs)
  remoteState = { hosts: [{ id: 'h1', name: 'Büro PC', address: '100.64.0.5', port: 47820 }], state: 'off', host: { devices: [] } }; renderRail();
  check('Leiste zeigt den Haupt-PC wie ein Projekt (nicht verbunden)', document.querySelectorAll('#rail-hosts .rail-profile').length === 1 && !!document.querySelector('#rail-hosts .badge.off') && !$('#rail-hosts-sep').hidden);
  remoteState = { hosts: [], state: 'off', host: { devices: [] } }; renderRail();
  check('Ohne gekoppelte Haupt-PCs kein Geräte-Bereich', !$('#rail-hosts').children.length && $('#rail-hosts-sep').hidden);
  await switchProject('all'); // projects.add macht das neue Projekt aktiv

  // Suche in offenen Chats (Nachrichtentext)
  $('#search').value = 'antwort'; renderList();
  check('Suche findet Chat über Nachrichtentext', [...document.querySelectorAll('#list .item .title')].some(e => e.textContent === 'Neuer Name s'));
  $('#search').value = ''; renderList();

  // Feste Antworttexte an Claude: immer Englisch, auch bei deutscher Oberfläche
  const sentToClaude = [];
  const origRespond = claudeRespond, origSend = claudeSend;
  claudeRespond = (_t, id, resp) => { sentToClaude.push(resp); return Promise.resolve(true); };
  claudeSend = (_t, content) => { sentToClaude.push(content); return Promise.resolve(true); };
  const tc = makeTab({ title: 'Antworttexte' }); tabs.push(tc); await openTab(tc.id);
  const card = (tool, input) => { ingest(tc, { type: 'control_request', request_id: 'r' + sentToClaude.length + tool, request: { subtype: 'can_use_tool', tool_name: tool, input } }); return [...document.querySelectorAll('#messages .card')].at(-1); };
  [...card('Bash', { command: 'ls' }).querySelectorAll('button')].at(-1).click();
  [...card('ExitPlanMode', { plan: 'P' }).querySelectorAll('button')].at(-1).click();
  const pc = card('ExitPlanMode', { plan: 'P2' }); pc.querySelector('textarea').value = 'kürzer bitte'; pc.querySelectorAll('button')[1].click();
  [...card('AskUserQuestion', { questions: [{ question: 'Q?', options: [{ label: 'A' }] }] }).querySelectorAll('button')].at(-1).click();
  check('Antworttexte an Claude auf Englisch (Ablehnen, Plan ablehnen/überarbeiten, Frage überspringen)',
    JSON.stringify(sentToClaude.map(r => r.message)) === JSON.stringify(['The user declined this action.', 'The user rejected the plan.', 'Please revise the plan: kürzer bitte', 'The user does not want to answer the question.']),
    JSON.stringify(sentToClaude.map(r => r.message)));
  check('Oberfläche zeigt dazu deutsche Texte', /Abgelehnt/.test($('#messages').textContent) && /Übersprungen/.test($('#messages').textContent));
  status[tc.profileId] = { loggedIn: true };
  sentToClaude.length = 0;
  attachments = [{ kind: 'image', name: 'a.png', media: 'image/png', data: 'iVBORw0KGgo=' }, { kind: 'file', name: 'b.txt', path: 'C:\\x\\b.txt', size: 1 }];
  $('#input').value = ''; await sendMessage();
  const sentText = sentToClaude[0]?.find?.(b => b.type === 'text')?.text || '';
  check('Platzhalter bei Anhängen an Claude auf Englisch', sentText.startsWith('See attached image.') && sentText.includes('Attached files:'), sentText);
  check('Sprechblase zeigt Platzhalter übersetzt', tc.items.at(-1).text === 'Siehe angehängtes Bild.', tc.items.at(-1).text);
  claudeRespond = origRespond; claudeSend = origSend; tc.running = false;
  tabs.splice(tabs.indexOf(tc), 1); delete status[tc.profileId];

  // Updates: neuer Standard „Nur benachrichtigen“, alte Einstellung „Automatisch“ wurde umgestellt
  check('Update-Standard: alte Einstellung autoUpdate → „Nur benachrichtigen“', store.settings.updateMode === 'notify' && !('autoUpdate' in store.settings), JSON.stringify(store.settings));

  // Eigenes Bild für einen Chat (verkleinert, nur lokal)
  const ic = makeTab({ title: 'Mit Bild' }); tabs.push(ic);
  const big = document.createElement('canvas'); big.width = 400; big.height = 300; big.getContext('2d').fillRect(0, 0, 400, 300);
  const small = await shrinkIcon(big.toDataURL('image/png'));
  const probe = await new Promise(r => { const i = new Image(); i.onload = () => r(i.naturalWidth + 'x' + i.naturalHeight); i.src = small; });
  check('Chat-Bild wird auf 96 px verkleinert', probe === '96x96', probe);
  chatIcons[chatIconKey(ic)] = small; renderList();
  check('Chat-Bild erscheint in der Liste', [...document.querySelectorAll('#list .item')].some(x => x.textContent.includes('Mit Bild') && x.querySelector('.avatar.img img')));
  removeChatIcon(ic);
  check('Chat-Bild entfernen', !chatIcon(ic));
  tabs.splice(tabs.indexOf(ic), 1); renderList();

  // Projekte eines Haupt-PCs/Servers als Filter
  hostStores.hx = { profiles: [{ id: 'p', name: 'P', color: '#1581FF' }], activeProfileId: 'p', projects: [{ id: 'hp1', name: 'Web', color: '#1581FF', cwd: '/srv/web' }], projectGroups: [], favorites: [], allowedFolders: ['/srv/web'], settings: { model: '', effort: '', permissionMode: 'default' }, scope: { limited: false, newChats: true }, canEditProjects: true };
  const savedRemote = remoteState;
  remoteState = { hosts: [{ id: 'hx', kind: 'ssh', name: 'VPS', address: 'ich@vps.example', port: 22, state: 'connected' }], host: { devices: [] } };
  const w1 = makeTab({ title: 'In Web', host: 'hx', profileId: 'p', cwd: '/srv/web/app' }), w2 = makeTab({ title: 'Woanders', host: 'hx', profileId: 'p', cwd: '/tmp' });
  tabs.push(w1, w2); await switchProject('host:hx');
  const listTitles = () => [...document.querySelectorAll('#list .item .title')].map(e => e.textContent);
  check('Projekte des Haupt-PCs als Filter sichtbar', !$('#host-projects').hidden && [...document.querySelectorAll('#host-projects .hp-chip span')].some(x => x.textContent === 'Web') && !!document.querySelector('#host-projects .hp-add'));
  check('Ohne Filter alle Chats des Haupt-PCs', listTitles().includes('In Web') && listTitles().includes('Woanders'));
  openHosts.add('hx'); renderRail();
  check('Leiste: Projekte des Haupt-PCs aufgeklappt', !!document.querySelector('#rail-hosts .rail-host-wrap.open .rail-group-kids .rail-profile'));
  clickHost('hx'); // schon offen und ohne Filter -> zuklappen
  check('Leiste: erneuter Klick klappt zu (Anzahl sichtbar)', !document.querySelector('#rail-hosts .rail-host-wrap.open') && document.querySelector('#rail-hosts .count')?.textContent === '1');
  clickHost('hx');
  document.querySelector('#rail-hosts .rail-group-kids .rail-profile').click();
  check('Leiste: Klick auf Projekt filtert die Chats', hostProjectFilter.hx === 'hp1' && listTitles().join() === 'In Web', listTitles().join());
  delete hostProjectFilter.hx; openHosts.delete('hx');
  hostProjectFilter.hx = 'hp1'; renderList();
  check('Filter zeigt nur Chats im Projektordner', listTitles().join() === 'In Web', listTitles().join());
  delete hostProjectFilter.hx; delete hostStores.hx; remoteState = savedRemote;
  tabs.splice(tabs.indexOf(w1), 1); tabs.splice(tabs.indexOf(w2), 1);
  await switchProject('all');
  check('In eigener Ansicht keine Haupt-PC-Projektleiste', $('#host-projects').hidden);

  // Geteilte Ansicht: zwei Chats nebeneinander
  const s1 = makeTab({ title: 'Links' }), s2 = makeTab({ title: 'Rechts' }); tabs.push(s1, s2);
  await openTab(s1.id); openSplit(s2.id); await sleep(80);
  const paneTitle = i => panes[i].root.querySelector('[data-pid="ch-title"]').textContent;
  check('Geteilte Ansicht: zwei Hälften nebeneinander', panes.length === 2 && $('#chat').classList.contains('split'));
  check('Links der erste, rechts der zweite Chat', paneTitle(0) === 'Links' && paneTitle(1) === 'Rechts', paneTitle(0) + ' | ' + paneTitle(1));
  appendItem(s1, { kind: 'ai', text: 'Antwort links', time: Date.now() });
  const paneText = i => panes[i].root.querySelector('[data-pid="messages"]').textContent;
  check('Antwort für die andere Hälfte erscheint dort und nur dort', /Antwort links/.test(paneText(0)) && !/Antwort links/.test(paneText(1)));
  check('Nur die aktive Hälfte trägt die IDs', document.querySelectorAll('#messages').length === 1 && panes[1].root.contains($('#messages')));
  await openTab(s1.id);
  check('Chat der anderen Hälfte: Fokus springt hin statt doppelt zu öffnen', focusedPane === 0 && activeTabId === s1.id && paneTitle(1) === 'Rechts');
  closePane(1);
  check('Zweite Hälfte schließen', panes.length === 1 && !$('#chat').classList.contains('split') && activeTabId === s1.id);
  tabs.splice(tabs.indexOf(s1), 1); tabs.splice(tabs.indexOf(s2), 1); renderList();

  // Einstellungen und Erweiterungen öffnen
  openSettings();
  check('Einstellungen öffnen', !!$('.modal.settings'));
  check('Updates: Hinweis im Entwicklungsmodus', /installierten App/.test($('#update-info')?.textContent || ''));
  showUpdate({ status: 'ready', version: '9.9.9', supported: true });
  check('Update bereit: Hinweis und Neustart-Knopf', /9.9.9/.test($('#update-banner')?.textContent || '') && !$('#update-restart').hidden);
  $('#update-banner button.ghost').click();
  check('Update-Hinweis lässt sich wegklicken', !$('#update-banner'));
  const modeSel = [...document.querySelectorAll('.modal.settings select')].find(s => s.querySelector('option[value="notify"]'));
  check('Einstellung Updates: Nur benachrichtigen (Standard) / Automatisch / Aus', !!modeSel && [...modeSel.options].map(o => o.value).join() === 'notify,auto,off' && modeSel.value === 'notify');
  showUpdate({ status: 'available', version: '9.9.8', supported: true });
  check('Update verfügbar: Knopf „Herunterladen“ (kein Neustart)', /Version 9\.9\.8 verfügbar/.test($('#update-banner')?.textContent || '') && $('#update-banner button.primary')?.textContent === 'Herunterladen' && $('#update-restart').textContent === 'Herunterladen');
  showUpdate({ status: 'ready', version: '9.9.8', supported: true });
  check('Update geladen: fragt „Jetzt neu starten“ oder „Später“', /jetzt neu starten\?/.test($('#update-banner')?.textContent || '') && $('#update-banner button.primary')?.textContent === 'Jetzt neu starten' && $('#update-banner button.ghost')?.textContent === 'Später');
  check('Neustart ohne geladenes Update abgelehnt', (await api.update.install()) === false && (await api.update.download()) === false);
  $('#update-banner button.ghost').click();
  check('„Später“ schließt den Hinweis ohne Neustart', !$('#update-banner'));
  showUpdate({ status: 'latest', supported: true });
  check('Kein Hinweis, wenn aktuell', !$('#update-banner') && $('#update-restart').hidden);
  $('#modal-root').replaceChildren();

  // Sprache: Englisch (feste Texte aus index.html, Einstellungen, Platzhalter) und zurück
  check('Start auf Deutsch (Testprofil language: de)', LANG === 'de' && document.documentElement.lang === 'de' && $('#search').placeholder === 'Suchen …');
  setLang('en'); translateStatic(); renderList(); openSettings();
  check('Englisch: Titel der Einstellungen', ($('.modal.settings h2')?.firstChild?.textContent || '') === 'Settings', $('.modal.settings h2')?.textContent);
  check('Englisch: Sprachauswahl als erstes Feld', ($('.modal.settings .field span')?.textContent || '') === 'Language' && !!$('.modal.settings select option[value="en"]'));
  check('Englisch: Suchfeld und Reiter', $('#search').placeholder === 'Search …' && $('#seg [data-view="history"]').textContent === 'History', $('#search').placeholder);
  check('Englisch: title-Attribute', $('#btn-search').title === 'Search (Ctrl+K)' && $('#btn-new-chat').title === 'New chat (Ctrl+N)');
  check('Englisch: Platzhalter {v} werden ersetzt', _('Lade Version {v} … {p} %', { v: '1', p: 50 }) === 'Downloading version 1 … 50%' && _('{n} Schritte', { n: 3 }) === '3 steps');
  check('Englisch: Datumsgruppen', groupLabel(Date.now()) === 'Today' && document.documentElement.lang === 'en');
  check('Unbekannter Text bleibt deutsch', _('Gibt es nicht {x}', { x: 1 }) === 'Gibt es nicht 1');
  $('#modal-root').replaceChildren();
  setLang('de'); translateStatic(); renderList();
  check('Zurück auf Deutsch', $('#search').placeholder === 'Suchen …' && $('#btn-search').title === 'Suchen (Strg+K)' && $('#seg [data-view="history"]').textContent === 'Verlauf');

  // Smileys → Emojis beim Tippen (Leerzeichen), Rücktaste macht es rückgängig; Anzeige eigener Nachrichten
  await openTab(t.id);
  input.value = 'Danke :D '; input.setSelectionRange(9, 9);
  input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: ' ', bubbles: true }));
  check('Smileys: „:D“ + Leerzeichen → 😄', input.value === 'Danke 😄 ', input.value);
  key(input, 'Backspace');
  check('Smileys: Rücktaste direkt danach stellt „:D“ wieder her', input.value === 'Danke :D ', input.value);
  input.value = '`x :D `'; input.setSelectionRange(7, 7);
  input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: ' ', bubbles: true }));
  check('Smileys: in Code nicht', input.value === '`x :D `', input.value);
  input.value = '';
  t.items.push({ kind: 'me', text: 'Alt ;) <3', time: Date.now() }); renderMessages();
  check('Smileys: eigene Nachrichten mit Emojis angezeigt', [...document.querySelectorAll('#messages .msg.me .bubble')].some(b => b.textContent.includes('Alt 😉 ❤️')));

  // /export, /summary, /resume
  const te = makeTab({ title: 'Export', cwd: WORK }); tabs.push(te); await openTab(te.id);
  te.items.push({ kind: 'me', text: 'Bitte testen', time: Date.now() }, { kind: 'ai', text: 'Mache ich.', time: Date.now() },
    { kind: 'tool', id: 'x1', name: 'Bash', input: { command: 'npm test' }, result: '42 passed' },
    { kind: 'perm', requestId: 'p9', toolName: 'Bash', input: { command: 'git push' }, answered: '✓ Erlaubt' },
    { kind: 'bash', id: 'b9', command: 'git status', output: 'clean ``` mit Backticks', code: 0, state: 'done' }, { kind: 'result', text: '✓ 3.2 s · $0.012' });
  const mdOut = chatMarkdown(te);
  check('/export: Markdown mit Nachrichten, Werkzeug (Eingabe + Ergebnis), Rückfrage, „!“-Befehl, Kosten',
    /^# Export/.test(mdOut) && /### Du/.test(mdOut) && /### Claude/.test(mdOut) && /npm test/.test(mdOut) && /42 passed/.test(mdOut) && /git push[\s\S]*✓ Erlaubt/.test(mdOut) && /\*\*! git status\*\*/.test(mdOut) && /\$0\.012/.test(mdOut), mdOut.slice(0, 300));
  check('/export: Backticks in Ausgaben brechen den Code-Block nicht', /````\nclean ``` mit Backticks\n````/.test(mdOut));
  const sentSum = [], origSend2 = claudeSend;
  claudeSend = (_t, content) => { sentSum.push(content); return Promise.resolve(true); };
  typeInto(input, '/summary'); key(input, 'Enter');
  await until(() => sentSum.length > 0, 3000);
  check('/summary: fester Auftrag an Claude, Sprechblase zeigt „/summary“', /Summarize this conversation/.test(sentSum[0] || '') && te.items.at(-1)?.text === '/summary', JSON.stringify(sentSum));
  claudeSend = origSend2; te.running = false;
  typeInto(input, '/resume'); key(input, 'Enter');
  check('/resume: Verlauf wird geöffnet', $('#seg [data-view="history"]').classList.contains('active'));
  view = 'chats'; setSeg(); renderList();

  // Rückfragen nach Risiko: kritisch rot, Vorsicht orange, normal ohne Hinweis
  await openTab(t.id);
  ingest(t, { type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git push --force' } } });
  ingest(t, { type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm install x' } } });
  ingest(t, { type: 'control_request', request_id: 'r3', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } });
  const cards = [...document.querySelectorAll('#messages .card')].slice(-3);
  check('Rückfrage kritisch: rot mit Grund', cards[0]?.classList.contains('risk-critical') && /Kritisch.*Git-Verlauf/.test(cards[0].querySelector('.risk-badge')?.textContent || ''), cards[0]?.className);
  check('Rückfrage Vorsicht: orange mit Grund', cards[1]?.classList.contains('risk-medium') && /Vorsicht.*Pakete/.test(cards[1].querySelector('.risk-badge')?.textContent || ''), cards[1]?.className);
  check('Rückfrage normal: kein Hinweis', cards[2] && !cards[2].className.includes('risk-') && !cards[2].querySelector('.risk-badge'));

  try {
  // Bilder in Antworten: Datei aus dem Ordner des Chats (probe.png legt run.js an), Internet nur auf Klick, http nie
  const ti = makeTab({ title: 'Bilder', cwd: WORK }); tabs.push(ti); await openTab(ti.id);
  ingest(ti, { type: 'assistant', message: { content: [{ type: 'text', text: 'Hier:\n\n![Probe](probe.png)\n\n![Web](https://example.com/a.png)\n\n![Alt](http://example.com/b.png)\n\n![Fremd](C:\\Windows\\win.png)' }] } });
  const loaded = await until(() => /^data:image\/png;base64,/.test(document.querySelector('#messages img.md-img')?.src || ''), 8000);
  check('Bilder: Datei aus dem Ordner des Chats wird angezeigt', loaded);
  {
    // Dateien aus Antworten direkt im Chat: Markdown, Video, Ton, PDF, verlinkte Daten – nicht: falscher Inhalt, fremde Ordner, bloß erwähnte Texte
    const tf = makeTab({ title: 'Dateien', cwd: WORK }); tabs.push(tf); await openTab(tf.id);
    ingest(tf, { type: 'assistant', message: { content: [{ type: 'text', text: 'Fertig: `notiz.md`, Video `clip.mp4`, [Ton](ton.mp3), `doku.pdf`, [Daten](daten.json), `fake.mp4`, `C:\\Windows\\win.ini` und `package.json`.' }] } });
    await until(() => document.querySelectorAll('#messages .file-embeds .embed:not(.loading)').length >= 5 && !document.querySelector('#messages .file-embeds .embed.loading'), 8000);
    const emb = [...document.querySelectorAll('#messages .file-embeds .embed')];
    const names = emb.map(e => e.querySelector('.embed-name').textContent.replace(/^\S+ /, ''));
    check('Dateien: Markdown, Video, Ton, PDF und verlinkte Daten erscheinen im Chat', JSON.stringify(names) === JSON.stringify(['ton.mp3', 'daten.json', 'notiz.md', 'clip.mp4', 'doku.pdf']), JSON.stringify(names));
    const by = n => emb[names.indexOf(n)];
    check('Dateien: Video und Ton mit Player (blob:), Markdown dargestellt', /^blob:/.test(by('clip.mp4')?.querySelector('video')?.src || '') && /^blob:/.test(by('ton.mp3')?.querySelector('audio')?.src || '')
      && by('notiz.md')?.querySelector('h1')?.textContent === 'Überschrift' && by('daten.json')?.querySelector('pre')?.textContent.includes('"a":1'));
    check('Dateien: falscher Inhalt, fremde Ordner und bloß erwähnte Texte nicht gezeigt', !names.includes('fake.mp4') && !names.some(n => /win\.ini|package\.json/.test(n)));
    check('Dateien: PDF mit „Öffnen“ am eigenen PC', !!by('doku.pdf') && [...by('doku.pdf').querySelectorAll('button')].some(b => b.textContent === 'Öffnen'));
    await openTab(ti.id); // zurück zum Bilder-Chat für die folgenden Prüfungen
  }
  check('Bilder: Internet-Bild nur als Knopf (nichts geladen)', /example\.com/.test(document.querySelector('#messages .img-load')?.textContent || '') && ![...document.querySelectorAll('#messages img')].some(i => /example\.com/.test(i.src)));
  await until(() => !!document.querySelector('#messages .img-missing'), 5000);
  check('Bilder: http-Bilder verworfen, Datei außerhalb abgelehnt', ![...document.querySelectorAll('#messages img')].some(i => /b\.png/.test(i.dataset.src || i.src)) && /Fremd/.test(document.querySelector('#messages .img-missing')?.textContent || ''), JSON.stringify([...document.querySelectorAll('#messages .md img, #messages .img-missing, #messages .img-load')].map(x => x.outerHTML.slice(0, 140))));
  document.querySelector('#messages img.md-img')?.click();
  check('Bilder: Klick zeigt das Bild groß', !!document.querySelector('.modal.image-view img'));
  $('#modal-root').replaceChildren();
  ingest(ti, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'readimg', name: 'Read', input: { file_path: WORK + '\\probe.png' } }] } });
  ingest(ti, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'readimg', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } }] }] } });
  renderMessages();
  check('Bilder: Bild, das Claude liest, als Vorschau in der Werkzeug-Karte', !!document.querySelector('#messages .tool .t-thumbs img'));
  } catch (e) { check('Bilder-Test', false, e.stack || e.message); }

  // Haupt-PC-Chat mit älterem Verlauf: Knopf oben im Chat
  t.olderFrom = 12; await openTab(t.id); renderMessages();
  check('Ältere Nachrichten: Knopf oben im Chat', /Ältere Nachrichten laden/.test(document.querySelector('#messages .older button')?.textContent || ''));
  t.olderFrom = null; renderMessages();
  check('Ältere Nachrichten: ohne älteren Verlauf kein Knopf', !document.querySelector('#messages .older'));

  // „!“-Befehle: direkt im Ordner des Chats ausführen, Ausgabe als Karte, im Verlauf wieder als Karte
  const tb = makeTab({ title: 'Befehle', cwd: WORK }); tabs.push(tb); await openTab(tb.id);
  typeInto(input, '!echo swapline-bang');
  check('„!“: Eingabefeld im Befehlsmodus', $('#composer').classList.contains('bash-mode'));
  key(input, 'Enter');
  const ran = await until(() => tb.items.some(x => x.kind === 'bash' && x.state === 'done'), 20000);
  const bi = tb.items.find(x => x.kind === 'bash');
  check('„!“: Befehl läuft im Ordner des Chats, Ausgabe im Chat', ran && /swapline-bang/.test(bi.output) && !Number(bi.code) && !!document.querySelector('#messages .tool.bash'), JSON.stringify(bi));
  check('„!“: kein Aufruf von Claude, Eingabefeld wieder normal', !tb.running && input.value === '' && !$('#composer').classList.contains('bash-mode'));
  check('„!“: ungültiger Chat abgelehnt', (await api.session.bash({ id: 'x' }, 'echo nein')) === false && (await api.session.bash({ ...plainTab(tb), cwd: 'C:\\Windows' }, 'echo nein')) === false);
  const th = makeTab({ title: 'Verlauf' });
  ingest(th, { type: 'user', message: { role: 'user', content: '<bash-input>ls</bash-input>\n<bash-stdout>a.txt</bash-stdout>\n\nWas siehst du?' } }, true);
  check('„!“ im Verlauf: Befehls-Karte und eigene Nachricht', th.items[0]?.kind === 'bash' && th.items[0].command === 'ls' && th.items[0].output === 'a.txt' && th.items[1]?.kind === 'me' && th.items[1].text === 'Was siehst du?', JSON.stringify(th.items));
  // Token aus Umgebungsvariable je Konto: nur Ja/Nein wird gespeichert, nie ein Token; Status meldet nur „gesetzt?“
  const pid0 = store.profiles[0].id;
  let ps = await api.profiles.update(pid0, { name: store.profiles[0].name, color: store.profiles[0].color, envToken: false });
  const envOff = ps.profiles.find(x => x.id === pid0).envToken;
  ps = await api.profiles.update(pid0, { name: store.profiles[0].name, color: store.profiles[0].color, envToken: 'abc123' });
  const envBad = ps.profiles.find(x => x.id === pid0).envToken;
  const st0 = await api.profiles.status(pid0);
  check('Konto: Umgebungsvariablen-Token nur als Schalter, Status ohne Inhalt', envOff === false && envBad === false && typeof st0.envTokenAvailable === 'boolean' && !JSON.stringify(ps).includes('abc123') && !('CLAUDE_CODE_OAUTH_TOKEN' in st0), JSON.stringify({ envOff, envBad, st0: Object.keys(st0) }));
  await api.profiles.update(pid0, { name: store.profiles[0].name, color: store.profiles[0].color, envToken: true });
  // Token in Swapline einstellen: landet nur in der Windows-Variable des Kontos (im Test nur in der Umgebung), nie in den
  // Einstellungen; jedes Konto hat seine eigene Variable
  const TOK = 'sk-ant-oat01-' + 'TESTONLY'.repeat(6);
  check('Token: Unsinn abgelehnt', !!(await api.profiles.tokenSet(pid0, 'hallo')).error && !!(await api.profiles.tokenSet(pid0, 'sk-ant-x y')).error);
  const tset = await api.profiles.tokenSet(pid0, TOK);
  const tst = await api.profiles.status(pid0);
  const added = await api.profiles.add({ name: 'Zweitkonto-Token', color: '#22C55E' });
  const p2 = added.profiles[added.profiles.length - 1];
  const st2 = await api.profiles.status(p2.id);
  check('Token: je Konto eigene Variable (Standardkonto CLAUDE_CODE_OAUTH_TOKEN), anderes Konto ohne Token', tset.ok && tst.envTokenAvailable && tst.envToken && tst.tokenVar === (store.profiles[0].isDefault ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'SWAPLINE_CLAUDE_TOKEN_' + pid0.toUpperCase())
    && /^SWAPLINE_CLAUDE_TOKEN_[A-Z0-9_]+$/.test(st2.tokenVar) && st2.tokenVar !== tst.tokenVar && !st2.envTokenAvailable, JSON.stringify({ tset, v1: tst.tokenVar, v2: st2.tokenVar, a2: st2.envTokenAvailable }));
  check('Token: steht nirgends in Einstellungen oder Status', !JSON.stringify(await api.getStore()).includes('TESTONLY') && !JSON.stringify(tst).includes('TESTONLY'));
  await api.profiles.remove(p2.id);
  await api.profiles.tokenClear(pid0);
  check('Token: entfernen', !(await api.profiles.status(pid0)).envTokenAvailable);
  // Einstellung „Kleine Aufgaben an günstigere Modelle abgeben“: nur true/false, Standard aus
  const hs0 = (await api.getStore()).settings.helpers;
  const hsBad = await api.setSettings({ helpers: 'ja' });
  const hsOn = await api.setSettings({ helpers: true });
  check('Hilfsmodelle: Standard aus, nur Ja/Nein, einschaltbar', hs0 !== true && hsBad.settings.helpers !== 'ja' && hsOn.settings.helpers === true);
  await api.setSettings({ helpers: false });
  // Eigene Nachricht bearbeiten: Anker = letzte Nachricht davor (aus dem Verlauf), Leiste und Abbrechen
  const tEd = makeTab({ title: 'Bearbeiten', sessionId: '33333333-3333-4333-8333-333333333333' }); tabs.push(tEd);
  ingest(tEd, { type: 'user', uuid: 'u1', message: { role: 'user', content: 'Erste Frage' } }, true);
  ingest(tEd, { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Erste Antwort' }] } }, true);
  ingest(tEd, { type: 'user', uuid: 'u2', message: { role: 'user', content: 'Zweite Frage' } }, true);
  const mes = tEd.items.filter(x => x.kind === 'me');
  check('Bearbeiten: erste Nachricht ohne Anker (neu), zweite setzt nach der ersten Antwort an', mes[0].anchor === null && mes[1].anchor === 'a1' && canEdit(tEd, mes[1]), JSON.stringify(mes.map(x => x.anchor)));
  await openTab(tEd.id);
  startEdit(tEd, mes[1]);
  check('Bearbeiten: Text im Eingabefeld, Hinweisleiste sichtbar', $('#input').value === 'Zweite Frage' && !!$('#edit-bar'));
  $('#edit-bar button').click();
  check('Bearbeiten: Abbrechen leert Feld und Leiste', !tEd.editFrom && !$('#edit-bar') && $('#input').value === '');
  check('Bearbeiten: nicht bei Chats eines Haupt-PCs oder Geräts', !canEdit({ host: 'x' }, mes[1]) && !canEdit({ deviceChat: 'Handy' }, mes[1]) && !canEdit({ mirror: true }, mes[1]));
  tabs.splice(tabs.indexOf(tEd), 1);
  // Verlaufsdatei von Claude Code gelöscht: verständlicher Hinweis, die nächste Nachricht beginnt neu
  {
    const gone = '66666666-6666-4666-8666-666666666666', hint = _('Der alte Verlauf dieses Chats ist nicht mehr auf diesem PC. Claude Code löscht Verläufe, die lange nicht benutzt wurden. Mit deiner nächsten Nachricht beginnt hier eine neue Unterhaltung, Claude kennt das Frühere dann nicht mehr.');
    const tg = makeTab({ title: 'Weg', sessionId: gone, cwd: WORK, loaded: false }); tabs.push(tg); await openTab(tg.id);
    check('Verlauf gelöscht: Hinweis statt leerem Chat, Sitzung gelöst', tg.sessionId === null && $('#messages').textContent.includes(hint) && tabs.includes(tg), tg.sessionId + ' ' + $('#messages').textContent.slice(0, 120));
    Object.assign(tg, { sessionId: gone, running: true, items: [{ kind: 'me', text: 'hallo' }] });
    ingest(tg, { type: 'result', subtype: 'error_during_execution', is_error: true, duration_ms: 0, errors: ['No conversation found with session ID: ' + gone] });
    await sleep(150);
    const txt = $('#messages').textContent;
    check('Verlauf fehlt beim Senden: klare Meldung, danach geht es neu weiter', !tg.running && tg.sessionId === null && txt.includes('hallo') && txt.includes(hint) && txt.includes(_('Deine letzte Nachricht kam nicht an. Bitte schick sie noch einmal.')) && !txt.includes(errorLabel('error_during_execution')), txt.slice(0, 200));
    tabs.splice(tabs.indexOf(tg), 1);
  }
  // Chats sichern: aus → Ordner leer, an → alle Verläufe kopiert (nur in der Rust-App)
  if (api.backup) {
    const b0 = await api.backup.info(), b1 = await api.backup.set(true), b2 = await api.backup.run();
    check('Sicherung: Standard aus, Einschalten sichert sofort, danach nichts doppelt', !b0.on && b0.count === 1 && b1.on && b1.count > 1 && b1.at > 0 && !b1.errors && b2.copied === 0 && b2.count === b1.count, JSON.stringify([b0, b1, b2]));
    openSettings(); await sleep(200);
    check('Sicherung: Stand in den Einstellungen', $('#modal-root .backup-state')?.textContent.includes(_('Zuletzt gesichert: {t} · {n} Chats, {s}', { t: '', n: '', s: '' }).split(':')[0]), $('#modal-root .backup-state')?.textContent);
    $('#modal-root').replaceChildren();
    const LOST = '99999999-9999-4999-8999-999999999999', l0 = await api.backup.lost();
    await openLostChats(); const shown = $('#modal-root').textContent; $('#modal-root').replaceChildren();
    check('Sicherung: fehlender Chat steht in der Liste', l0.length === 1 && l0[0].sessionId === LOST && shown.includes('Nur in der Sicherung'), JSON.stringify(l0));
    const tb = makeTab({ title: 'Gesichert', sessionId: LOST, cwd: WORK, loaded: false }); tabs.push(tb); await openTab(tb.id);
    check('Sicherung: beim Öffnen kommt der fehlende Verlauf von selbst zurück', tb.sessionId === LOST && $('#messages').textContent.includes('Nur in der Sicherung'), $('#messages').textContent.slice(0, 200));
    tabs.splice(tabs.indexOf(tb), 1);
    check('Sicherung: vorhandener Chat und Unsinn werden nicht zurückgeholt', (await api.backup.lost()).length === 0 && !(await api.backup.restore({ profileId: 'test', sessionId: '44444444-4444-4444-8444-444444444444' })).ok && !(await api.backup.restore({ profileId: '../x', sessionId: '..' })).ok && !(await api.backup.restore({ profileId: 'test', sessionId: '../../x' })).ok);
    await api.backup.set(false);
  }
  // Neben den Punkten steht, was Claude gerade tut und wie lange schon
  { const ts = makeTab({ title: 'Schritt' }); ts.running = true; tabs.push(ts); await openTab(ts.id);
  const step = () => ts.typingEl.querySelector('.step').textContent, ev = event => ingest(ts, { type: 'stream_event', event });
  const s0 = step(); ev({ type: 'content_block_start', content_block: { type: 'thinking' } });
  const s1 = step(); ts.step.since -= 83000; await sleep(1200); const s2 = step();
  ev({ type: 'content_block_stop' }); ev({ type: 'content_block_start', content_block: { type: 'tool_use', name: 'Write' } }); const s3 = step();
  ingest(ts, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'st1', name: 'Bash', input: { command: 'npm test', description: 'Tests laufen' } }] } }); ev({ type: 'content_block_stop' }); const s4 = step();
  ingest(ts, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'st1', content: 'ok' }] } }); showStep(ts); const s5 = step();
  ingest(ts, { type: 'control_request', request_id: 'sr1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'x' } } }); showStep(ts); const s6 = step();
  check('Schrittanzeige: Nachdenken mit laufender Zeit', s0 === _('Claude arbeitet') && s1 === _('Denkt nach') && /· 1:2[3-6]$/.test(s2), [s0, s1, s2].join(' | '));
  check('Schrittanzeige: Werkzeug vorbereiten, ausführen, fertig, Rückfrage', s3 === _('Bereitet vor: {tool}', { tool: toolLabel('Write') }) && s4 === toolLabel('Bash') + ': Tests laufen' && s5 === _('Claude arbeitet') && s6 === _('Wartet auf deine Antwort'), [s3, s4, s5, s6].join(' | '));
  ingest(ts, { type: 'result', subtype: 'success', duration_ms: 1 });
  check('Schrittanzeige: am Ende weg', ts.typingEl.hidden && !ts.step && !ts.block);
  tabs.splice(tabs.indexOf(ts), 1); }
  // Vorlesen: satzweise während des Streamens, Code-Blöcke nicht, Rest am Ende; im Test wird nichts abgespielt
  const said = [];
  const realSpeak = speechSynthesis.speak.bind(speechSynthesis);
  speechSynthesis.speak = u => { said.push(u.text); setTimeout(() => u.onend && u.onend(), 0); };
  store = await api.setSettings({ speak: true, speakRate: 1.3 });
  const badRate = await api.setSettings({ speakRate: 9 });
  const tv = makeTab({ title: 'Vorlesen' }); tabs.push(tv); await openTab(tv.id);
  const feed = d => ingest(tv, { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: d } } });
  feed('Hallo Welt. Das ist ein'); const afterFirst = [...said];
  feed(' Test! Hier Code:\n```js\nconst x = 1;'); const midCode = [...said];
  feed('\n```\nFertig');
  ingest(tv, { type: 'assistant', message: { content: [{ type: 'text', text: 'Hallo Welt. Das ist ein Test! Hier Code:\n```js\nconst x = 1;\n```\nFertig' }] } });
  await sleep(50);
  check('Vorlesen: erst fertige Sätze, nie mitten im Code, Rest am Ende', afterFirst.join('|') === 'Hallo Welt.' && !midCode.join(' ').includes('const') && said.join(' ').includes('(Code-Block)') && said.join(' ').endsWith('Fertig') && !said.join(' ').includes('const x'), JSON.stringify(said));
  check('Vorlesen: Tempo nur 0,5–2', badRate.settings.speakRate === 1.3);
  check('Vorlesen: Markdown wird zu Sprechtext', speechText('## Titel\n- **fett** und [Link-Text](https://x.y) `code`') === 'Titel fett und Link-Text code');
  store = await api.setSettings({ speak: false });
  speechSynthesis.speak = realSpeak;
  tabs.splice(tabs.indexOf(tv), 1);
  // Von Claude geschriebene Datei: Vorschau im Chat (Markdown gerendert, nichts ausgeführt), Öffnen nur sicher
  const tw = makeTab({ title: 'Datei', cwd: WORK });
  const wItem = { kind: 'tool', name: 'Write', input: { file_path: WORK + '/notiz.md', content: '# Überschrift\n\nText <script>window.__xss=1</script><img src=x onerror="window.__xss=2">' }, result: 'ok' };
  const prev = renderItem(tw, wItem);
  const fp = prev.querySelector('.file-preview');
  check('Datei von Claude: Vorschau im Chat mit Name und Markdown', !!fp && fp.querySelector('.fp-name').textContent.includes('notiz.md') && !!fp.querySelector('.fp-body h1') && fp.querySelector('.fp-body h1').textContent === 'Überschrift');
  document.body.append(prev); await sleep(50); prev.remove();
  check('Datei von Claude: Skripte in der Vorschau werden nicht ausgeführt', !window.__xss && !fp.querySelector('script') && !fp.querySelector('[onerror]'));
  const codePrev = renderItem(tw, { kind: 'tool', name: 'Write', input: { file_path: WORK + '/a.html', content: '<b>fett</b>' }, result: 'ok' });
  check('Datei von Claude: HTML wird im Chat nicht dargestellt', codePrev.matches('.tool') && !codePrev.querySelector('iframe') && !codePrev.textContent.includes('fett'));
  const BS = String.fromCharCode(92);
  const okInfo = await api.files.info(WORK, 'probe.png'), batInfo = await api.files.info(WORK, 'skript.bat');
  check('Datei öffnen: Bild im Projektordner ja, Skript nur im Explorer', okInfo.ok && okInfo.canOpen && batInfo.ok && !batInfo.canOpen
    && (await api.files.open(WORK, 'probe.png')).ok && !!(await api.files.open(WORK, 'skript.bat')).error && (await api.files.open(WORK, 'skript.bat', true)).ok, JSON.stringify({ okInfo, batInfo }));
  check('Datei öffnen: außerhalb der Ordner, Netzwerkpfade und Unsinn abgelehnt', !(await api.files.info(WORK, ['C:', 'Windows', 'win.ini'].join(BS))).ok
    && !(await api.files.info(WORK, BS + BS + 'server' + BS + 'x.txt')).ok && !(await api.files.info(WORK, '..' + BS + '..' + BS + 'x')).ok && !!(await api.files.open('', 'probe.png')).error);
  // Claude-Code-Update: Hinweis mit Knopf, „Später“ gilt je Version, ohne neue Version kein Hinweis
  localStorage.removeItem('swapline.ccDismissed');
  showClaudeUpdate({ status: 'latest', current: '2.1.358' });
  const ccNone = !$('#cc-banner');
  showClaudeUpdate({ status: 'available', current: '2.1.352', version: '2.1.358' });
  const ccShown = $('#cc-banner')?.textContent.includes('2.1.358') && !!$('#cc-banner button.primary');
  $('#cc-banner button.ghost').click();
  showClaudeUpdate({ status: 'available', current: '2.1.352', version: '2.1.358' });
  const ccLater = !$('#cc-banner');
  showClaudeUpdate({ status: 'available', current: '2.1.352', version: '2.1.359' });
  const ccNext = !!$('#cc-banner');
  showClaudeUpdate({ status: 'idle' }); localStorage.removeItem('swapline.ccDismissed');
  check('Claude-Code-Update: Hinweis, „Später“ je Version', ccNone && ccShown && ccLater && ccNext && !$('#cc-banner'), JSON.stringify({ ccNone, ccShown, ccLater, ccNext }));
  // Einstellungen: veralteter Standard wird beim Öffnen durch die frische Liste ersetzt, die Auswahl bleibt
  const realLoad = loadModels, oldInfo = modelInfo[store.activeProfileId];
  const mi = n => ({ models: [{ value: 'default', displayName: 'Default', description: n + ' · x' }, { value: 'opus', displayName: n }] });
  modelInfo[store.activeProfileId] = mi('Opus 5.5');
  loadModels = async (pid, refresh) => (refresh ? (modelInfo[pid] = mi('Opus 5.6')) : modelInfo[pid]);
  openSettings(); await sleep(50);
  const mTexts = [...document.querySelectorAll('.modal option')].map(o => o.textContent);
  loadModels = realLoad; if (oldInfo) modelInfo[store.activeProfileId] = oldInfo; else delete modelInfo[store.activeProfileId];
  check('Einstellungen: Standard-Modell wird beim Öffnen aktualisiert', mTexts.includes('Standard · Opus 5.6') && !mTexts.some(x => x.includes('Opus 5.5')), JSON.stringify(mTexts.slice(0, 6)));
  // Verlauf: dieselbe Sitzung in zwei Konten – geöffnet wird die aus dem angezeigten Konto
  const SID = '44444444-4444-4444-8444-444444444444', acc = store.activeProfileId;
  const foreign = makeTab({ title: 'Alte Kopie', profileId: 'anderes-konto', sessionId: SID }); tabs.push(foreign);
  await resumeFromHistory({ sessionId: SID, title: 'Aktuell', cwd: '', mtime: Date.now() - 9e6 }); await sleep(100);
  const mine = currentTab();
  check('Verlauf öffnet den Chat aus dem angezeigten Konto', mine !== foreign && mine?.profileId === acc && mine.sessionId === SID && store.activeProfileId === acc);
  await resumeFromHistory({ sessionId: SID, title: 'Aktuell', cwd: '', mtime: 1 });
  check('Verlauf: offener Chat desselben Kontos wird nicht doppelt geöffnet', currentTab() === mine && tabs.filter(x => x.sessionId === SID).length === 2);
  // Chat öffnen: sofort sichtbar, Verlauf kommt danach (vom Ende der Datei, älteres beim Hochscrollen)
  const tl = makeTab({ title: 'Langer Chat', sessionId: '55555555-5555-4555-8555-555555555555', cwd: WORK, loaded: false }); tabs.push(tl);
  const opening = openTab(tl.id), now = [$('#ch-title').textContent, !!$('#messages .hist-load'), currentTab() === tl].join();
  tl.items.push({ kind: 'me', text: 'Schon getippt', time: Date.now() }); openTab(tl.id); await opening; await sleep(50);
  const me = () => tl.items.filter(x => x.kind === 'me').map(x => x.text);
  check('Chat öffnet sofort und lädt danach', now === 'Langer Chat,true,true' && !$('#messages .hist-load') && !tl.loading, now);
  check('Zuerst nur die letzten Nachrichten, neue bleiben dahinter', me().length === 11 && me()[0] === 'Frage 21' && me().at(-1) === 'Schon getippt' && tl.olderFrom > 0 && !!$('#messages .older'), me().join());
  check('Bearbeiten: erste geladene Nachricht kennt die davor', tl.items.find(x => x.kind === 'me').anchor === '00000000-0000-4000-8000-000000000020');
  await until(() => tl.artOld, 3000);
  check('Artefakte aus dem älteren Teil sind da, mit allen Versionen', artifactsOf(tl).length === 1 && artifactsOf(tl)[0].versions.map(v => v.text).join() === '<b>1</b>,<b>2</b>', JSON.stringify(artifactsOf(tl).map(a => a.versions.map(v => v.text))));
  const nShown = tl.items.length, whole = await wholeChat(tl), mdAll = chatMarkdown(whole), at = [1, 2, 20, 21, 30].map(i => mdAll.indexOf('Antwort ' + i + '\n'));
  check('Export: ganzer Verlauf in richtiger Reihenfolge, Ansicht unverändert', at.every((x, i) => x >= 0 && (!i || x > at[i - 1])) && whole.items.filter(x => x.kind === 'me').length === 31 && tl.items.length === nShown && tl.olderFrom > 0, at.join());
  const anchor0 = tl.lastUuid; await loadOlder(tl);
  check('Ältere Nachrichten: lückenlos davor, keine doppelt, Artefakt bleibt gleich', me().length === 31 && me()[0] === 'Frage 1' && new Set(me()).size === 31 && tl.olderFrom === null && artifactsOf(tl)[0].versions.length === 2 && tl.lastUuid === anchor0, me().length + ' ' + tl.olderFrom);
  tabs.splice(tabs.indexOf(tl), 1); await openTab(mine.id);
  // Rückfragen in der App statt Windows-Fenster
  const pressA = (k, o) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
  const askIt = async f => { const p = ask('Kopf?\n\nErklärung', 'Mach es'); await sleep(20); const open = !!$('#ask'); await f(); return [open, await p, !$('#ask')].join(); };
  check('Rückfrage: Bestätigen, Abbrechen, Klick daneben', (await askIt(() => $('#ask .primary').click())) === 'true,true,true' && (await askIt(() => $('#ask .ghost').click())) === 'true,false,true'
    && (await askIt(() => $('#ask').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))) === 'true,false,true');
  openSettings(); await sleep(50);
  const nTabs = tabs.length, escOk = await askIt(async () => { check('Rückfrage: Fokus auf „Abbrechen“, Tab wechselt zum anderen Knopf', document.activeElement.textContent === 'Abbrechen' && (pressA('Tab'), document.activeElement.textContent === 'Mach es')); pressA('n', { ctrlKey: true }); pressA('Escape'); });
  check('Rückfrage: Esc bricht nur sie ab, Tastenkürzel dahinter ruhen', escOk === 'true,false,true' && !!$('.modal.settings') && tabs.length === nTabs, escOk);
  $('#modal-root').replaceChildren();
  let order = ''; const q1 = ask('A', 'ok').then(v => (order += 'A' + v)), q2 = ask('B', 'ok').then(v => (order += 'B' + v)); await sleep(20);
  const one = document.querySelectorAll('#ask').length === 1 && $('#ask b').textContent === 'A'; $('#ask .primary').click(); await sleep(20); $('#ask .ghost').click(); await Promise.all([q1, q2]);
  check('Rückfragen kommen nacheinander', one && order === 'AtrueBfalse', order);
  mine.running = true; closeTab(mine.id); await sleep(20); const still = tabs.includes(mine) && !!$('#ask'); $('#ask .ghost').click(); await sleep(20);
  check('Arbeitenden Chat schließen fragt in der App', still && tabs.includes(mine)); mine.running = false;
  store = { ...store, profiles: [...store.profiles, { id: 'zwei', name: 'Zwei', color: '#22C55E' }] };
  const mv = moveTabToProfile(mine, 'zwei'); await sleep(20); const mvText = $('#ask')?.textContent || ''; $('#ask .ghost').click();
  check('Konto wechseln fragt in der App, Abbrechen lässt alles wie es war', (await mv) === false && mvText.includes('Chat in Konto „Zwei“ übertragen?') && mvText.includes('Firmen- und Privatkonten') && mine.profileId === acc && mine.sessionId === SID, mvText);
  store = { ...store, profiles: store.profiles.filter(p => p.id !== 'zwei') };
  const asked = askClose(2); await sleep(20); const cl = $('#ask')?.textContent || ''; askClose(2); await sleep(20); const single = document.querySelectorAll('#ask').length === 1; $('#ask .ghost').click(); await asked; await sleep(20);
  check('Swapline schließen fragt in der App, nur einmal', cl.includes('in 2 Chats') && single && !$('#ask'), cl);
  // Chat schließen und „Rückgängig“
  tabs.splice(tabs.indexOf(mine), 1); tabs.splice(1, 0, mine); mine.items = [{ kind: 'me', text: 'Bleibt da', time: Date.now() }]; renderChat();
  closeTab(mine.id);
  const undo = $('#toast button'), gone = !tabs.includes(mine);
  check('Chat schließen bietet „Rückgängig“ an', gone && undo?.textContent === 'Rückgängig' && getComputedStyle($('#toast')).pointerEvents === 'auto');
  undo.click(); await sleep(100);
  check('Rückgängig: Chat mit Inhalt an derselben Stelle wieder offen', tabs[1] === mine && currentTab() === mine && mine.profileId === acc && $('#messages').textContent.includes('Bleibt da') && !$('#toast').classList.contains('show'));
  check('Rückgängig: Chat ist wieder gespeichert', JSON.parse(localStorage.getItem(LS_TABS)).tabs.some(x => x.id === mine.id));
  closeTab(mine.id); closeTab(foreign.id);
  // Konto „Ollama (lokal)“ (nur Swapline Desktop; tests/run.js startet dafür ein nachgebautes Ollama)
  if (window.__TAURI__) {
    const claudeId = store.activeProfileId, claudeModel = (await api.setSettings({ model: 'claude-opus-5-6' })).settings.model; store = await api.getStore();
    openAccounts();
    $('.modal.accounts .add-ollama').click();
    await until(() => store.profiles.some(isOllama) && status[store.profiles.find(isOllama).id]);
    const op = store.profiles.find(isOllama), box = () => [...document.querySelectorAll('#acc-list .acc')].find(x => x.textContent.includes('Ollama (lokal)'));
    await until(() => box()?.textContent.includes('Bereit'));
    check('Ollama: Konto hinzugefügt, bereit, nur lokale Modelle mit Werkzeugen', box()?.textContent.includes('Bereit · 2 Modelle') && !$('.add-ollama'), box()?.textContent);
    check('Ollama: keine Anmeldung und kein Token, Warnung bei kleinem Kontext', !/Anmelden|Abmelden/.test(box().querySelector('.btns').textContent) && box().querySelector('.info.warn')?.textContent.includes('4096'), box().textContent);
    check('Ollama: Anmeldung und Token auch im Hauptprozess gesperrt', !!(await api.profiles.tokenSet(op.id, 'sk-ant-oat01-' + 'TESTONLY'.repeat(6)))?.error && (await api.profiles.tokenCreate(op.id)) === false && (await api.profiles.loginConsole(op.id)) === false);
    const evil = await api.profiles.add({ name: 'Fremd', color: '#22C55E', provider: 'http://boese.example' }), ev = evil.profiles[evil.profiles.length - 1];
    check('Ollama: andere Anbieter werden nicht übernommen', !('provider' in ev), JSON.stringify(ev));
    store = await api.profiles.remove(ev.id);
    // Modelle laden, abbrechen, löschen
    [...box().querySelectorAll('button')].find(b => b.textContent === 'Modelle').click();
    await until(() => $('#ollama-list .acc'));
    check('Modelle: Liste zeigt alle, ungeeignete gekennzeichnet', $('#ollama-list').textContent.includes('lokal-klein:9b6,6 GB') && /nur-einbettung:latest[^]*nicht nutzbar/.test($('#ollama-list').textContent), $('#ollama-list').textContent);
    const loadModel = n => { $('.modal.ollama-models input').value = n; $('.modal.ollama-models .load').click(); };
    loadModel('ollama pull langsam:1b');
    await until(() => $('#ollama-pull').textContent.includes('40 %'));
    const at40 = $('#ollama-pull').textContent, second = await api.ollama.pull('zweites:1b');
    [...document.querySelectorAll('#ollama-pull button')].find(b => b.textContent === 'Abbrechen').click();
    check('Modelle: Fortschritt, nur ein Download gleichzeitig, Abbrechen', at40.includes('langsam:1b') && at40.includes('5 GB') && !!second.error && await until(() => !$('#ollama-pull').textContent && !ollamaPull), at40 + JSON.stringify(second));
    loadModel('gibtsnicht:1b');
    check('Modelle: Fehler von Ollama wird gezeigt', await until(() => $('#toast').textContent.includes('file does not exist')), $('#toast').textContent);
    loadModel('neu:1b');
    check('Modelle: geladenes Modell steht in der Liste', await until(() => $('#ollama-list').textContent.includes('neu:1b')) && $('#toast').textContent.includes('geladen'));
    check('Modelle: ungültige Namen und Cloud-Modelle abgelehnt', (await Promise.all(['--x', 'a b', '', 'glm:cloud'].map(n => api.ollama.pull(n)))).every(r => r.error) && !!(await api.ollama.remove('a b')).error);
    const row = () => [...document.querySelectorAll('#ollama-list .acc')].find(x => x.textContent.includes('neu:1b'));
    row().querySelector('button').click(); await until(() => $('#ask'));
    const asked = $('#ask').textContent; [...document.querySelectorAll('#ask button')].find(b => b.textContent === 'Löschen').click();
    check('Modelle: Löschen fragt nach und entfernt das Modell', asked.includes('neu:1b') && await until(() => !row()), asked);
    // Chat mit Claude offen: Konto wechseln lässt ihn in Ruhe
    const cc = makeTab({ title: 'Mit Claude', sessionId: '77777777-7777-4777-8777-777777777777', items: [{ kind: 'me', text: 'x', time: Date.now() }] }); tabs.push(cc); await openTab(cc.id, false);
    await switchProfile(op.id);
    check('Ollama: Claude-Chat bleibt beim Claude-Konto, Ollama ist aktiv', cc.profileId === claudeId && store.activeProfileId === op.id && page === 'home', cc.profileId + ' ' + page);
    const mv = await api.session.moveProfile({ tabId: cc.id, sessionId: cc.sessionId, cwd: WORK, fromProfileId: claudeId, toProfileId: op.id });
    check('Ollama: Übertragen auch im Hauptprozess abgelehnt', mv?.ok === false && /Ollama/.test(mv.error || ''), JSON.stringify(mv));
    check('Ollama: Verbrauch zeigt „Lokal, ohne Limits“', $('#btn-account').textContent.includes('Lokal, ohne Limits') && !$('#btn-account .meter'), $('#btn-account').textContent);
    localStorage.removeItem(LS_OLLAMA_MODEL);
    const ot = makeTab({ title: 'Mit Ollama', cwd: WORK }); tabs.push(ot); await openTab(ot.id, false);
    await loadModels(op.id); renderChatChip(ot);
    check('Ollama: neuer Chat ohne Claude-Vorgabe, Standard ist das erste lokale Modell', claudeModel === 'claude-opus-5-6' && ot.model === '' && $('#ch-settings').textContent.includes('lokal-klein:9b'), ot.model + ' ' + $('#ch-settings').textContent);
    openChatSettingsMenu(); await sleep(300);
    const names = $('#chat-menu').textContent;
    check('Ollama: Menü zeigt lokale Modelle, keine Claude-, Cloud- oder Einbettungsmodelle', names.includes('hf.co/jemand/Lokal_Gross:Q4_K_M') && !/Opus|Sonnet|fern:cloud|nur-einbettung/.test(names), names);
    [...document.querySelectorAll('#chat-menu .pm-item')].find(x => x.textContent.startsWith('hf.co/')).click(); await sleep(300);
    check('Ollama: gewähltes Modell gilt für neue Chats, nicht für Claude', ot.model === 'hf.co/jemand/Lokal_Gross:Q4_K_M' && makeTab({}).model === ot.model && makeTab({ profileId: claudeId }).model === 'claude-opus-5-6', ot.model);
    openSettings(); await sleep(200);
    check('Ollama: Einstellungen bieten weiter Claude-Modelle als Vorgabe an', !$('.modal.settings').textContent.includes('lokal-klein'));
    setPage('chat');
    // leerer Chat: Wechsel zu Claude und zurück setzt das Modell zurück
    await moveTabToProfile(ot, claudeId); const m1 = ot.model; 
    check('Ollama: leerer Chat wechselt das Konto, Modell wird zurückgesetzt', ot.profileId === claudeId && m1 === '', m1);
    await moveTabToProfile(ot, op.id);
    // Ollama aus: Nachricht bleibt im Eingabefeld
    const shut = () => api.session.bash(plainTab(ot), 'echo x > aus');
    const sh = await shut(); await until(() => ot.items.some(i => i.kind === 'bash' && i.state === 'done')); status[op.id] = await api.profiles.status(op.id);
    const offText = stateText(status[op.id]); typeInto($('#input'), 'Bist du da?'); await sendMessage();
    check('Ollama aus: klare Meldung, Nachricht bleibt im Eingabefeld', offText === 'Ollama läuft nicht' && $('#input').value === 'Bist du da?' && !ot.running && $('#toast').textContent.includes('Ollama starten'), JSON.stringify(sh) + offText + ' | ' + $('#input').value + ' | ' + $('#toast').textContent);
    typeInto($('#input'), '');
    await api.session.send(plainTab(ot), 'Hallo'); await until(() => ot.items.some(i => i.error), 3000);
    check('Ollama aus: Start im Hauptprozess meldet es im Chat', ot.items.some(i => i.error && /Ollama läuft nicht/.test(i.text)) && !ot.running, JSON.stringify(ot.items));
    closeTab(ot.id, true); closeTab(cc.id, true);
    store = await api.profiles.setActive(claudeId); store = await api.profiles.remove(op.id); await api.setSettings({ model: '' }); store = await api.getStore(); renderRail();
  }
  return T;
})()
