// Übernahme der Chatliste aus der Electron-Version (rust/swapline-desktop/src/import.js) mit nachgebautem localStorage.
// Wird von tests/run.js gestartet, Ergebnis als JSON.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'rust', 'swapline-desktop', 'src', 'import.js'), 'utf8');
const importElectron = new Function(src + '\nreturn importElectron;')();
const results = [];
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail: String(detail) });
const T = 'swapline.tabs.v1', M = 'swapline.electronImported';
const store = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) }; };
const list = (...t) => JSON.stringify({ activeTabId: t[0]?.id || null, lastOpened: {}, tabs: t });
const tab = (id, updated, extra = {}) => ({ id, updated, title: id, profileId: 'default', ...extra });
const ids = ls => JSON.parse(ls.getItem(T)).tabs.map(t => t.id).sort().join();

let ls = store();
importElectron(ls, { [T]: list(tab('a', 5), tab('b', 6)), 'swapline.inputHistory': '["x"]' }, 's1');
check('Übernahme: leerer Speicher bekommt alle Chats und den Eingabeverlauf', ids(ls) === 'a,b' && ls.getItem('swapline.inputHistory') === '["x"]' && ls.getItem(M) === 's1');

ls.setItem(T, list(tab('a', 9)));
importElectron(ls, { [T]: list(tab('a', 5), tab('b', 6)) }, 's1');
check('Übernahme: nur einmal – geschlossene Chats kommen nicht zurück', ids(ls) === 'a');

ls = store({ [T]: list(tab('t1', 3, { profileId: 'test' }), tab('neu', 4)), [M]: '1' });
importElectron(ls, { [T]: list(tab('a', 5), tab('b', 6)) }, 's1');
check('Übernahme: alter Teststand (0.27.2) wird ersetzt, eigene Chats bleiben', ids(ls) === 'a,b,neu', ids(ls));

ls = store({ [T]: list(tab('a', 9)), [M]: '1' });
importElectron(ls, { [T]: list(tab('a', 5), tab('b', 6)) }, 's1');
check('Übernahme: wer seit 0.26 hier arbeitet, behält seinen Stand', ids(ls) === 'a' && ls.getItem(M) === 's1');

ls = store({ [T]: list(tab('a', 9, { title: 'neu' }), tab('c', 7)), [M]: 's1' });
importElectron(ls, { [T]: list(tab('a', 5, { title: 'alt' }), tab('b', 10)) }, 's2');
check('Übernahme: nach Rückkehr zu 0.25 zusammengeführt, neuerer Stand gewinnt', ids(ls) === 'a,b,c' && JSON.parse(ls.getItem(T)).tabs.find(t => t.id === 'a').title === 'neu', ids(ls));

ls = store({ [T]: list(tab('a', 9)) });
importElectron(ls, { [T]: 'kaputt' }, 's1');
check('Übernahme: unlesbarer alter Stand löscht nichts', ids(ls) === 'a');

process.stdout.write(JSON.stringify(results));
