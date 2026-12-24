// Artefakte: Seiten (HTML), Grafiken (SVG), Diagramme (Mermaid) und Dokumente (Markdown), die Claude schreibt, neben dem Chat
// ansehen – mit Versionen, Code, Kopieren, Speichern und Vollbild. Quelle sind die Werkzeug-Aufrufe Write und Edit im Chat,
// also auch bei Chats auf einem Haupt-PC oder Server. Seiten laufen nie in der Oberfläche selbst, sondern in einem
// abgeschotteten Rahmen mit eigener Herkunft und eigener Content-Security-Policy, die der Hauptprozess setzt (artifact:put):
// kein Zugriff auf Swapline, keine Dateien, kein Internet, solange es der Nutzer nicht für dieses Artefakt erlaubt.
'use strict';

const ART_EXT = { html: 'html', htm: 'html', svg: 'svg', md: 'md', markdown: 'md', mmd: 'mermaid', mermaid: 'mermaid' };
const ART_LABEL = { html: 'HTML', svg: 'SVG', md: 'Markdown', mermaid: N_('Diagramm') };
const ART_FILE = { html: 'html', svg: 'svg', md: 'md', mermaid: 'mmd' };
const ART_ICONS = {
  html: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M7 6.500h.01M10 6.500h.01"/>', svg: '<circle cx="8.500" cy="8.500" r="4.500"/><path d="M13 20 17 11l4 9ZM4 15h6v5H4Z"/>',
  md: '<path d="M6 3h8l5 5v13H6ZM14 3v5h5M9 13h7M9 17h5"/>', mermaid: '<rect x="8.500" y="3" width="7" height="5" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/><rect x="14" y="16" width="7" height="5" rx="1"/><path d="M12 8v4M6.500 16v-4h11v4"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>', save: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  out: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>', max: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>', prev: '<path d="m14 6-6 6 6 6"/>', next: '<path d="m10 6 6 6-6 6"/>',
};
const ART_MAX = 5e6;
const artKind = name => ART_EXT[(/\.([a-z]+)$/i.exec(name || '') || [])[1]?.toLowerCase()] || null;
const artKey = file => String(file).replace(/\\/g, '/').toLowerCase();
const isArtWrite = it => it?.kind === 'tool' && it.name === 'Write' && typeof it.input?.content === 'string' && !!artKind(it.input.file_path);
const artTool = it => it?.kind === 'tool' && ['Write', 'Edit', 'MultiEdit'].includes(it.name) && !!artKind(it.input?.file_path);

// Alle Artefakte eines Chats mit ihren Versionen. Edit wird auf die letzte bekannte Fassung angewendet; Änderungen an
// Dateien, die Claude nicht in diesem Chat geschrieben hat, ergeben kein Artefakt (der Ausgangstext ist unbekannt).
const artCache = new WeakMap();
function artifactsOf(t) {
  const c = artCache.get(t);
  if (c && c.n === t.items.length && c.first === t.items[0] && c.old === t.artOld) return c.list;
  const map = new Map(), here = t.artOld && new Set(t.items.map(it => it.id)); // artOld: aus dem noch nicht geladenen Teil
  const items = t.artOld ? [...t.artOld.filter(it => !here.has(it.id)), ...t.items] : t.items;
  for (const it of items) {
    if (!artTool(it) || it.result == null || it.isError) continue;
    const key = artKey(it.input.file_path);
    let a = map.get(key), text = null;
    if (it.name === 'Write') { if (typeof it.input.content === 'string') text = it.input.content; }
    else if (a) {
      text = a.versions.at(-1).text;
      for (const e of it.name === 'MultiEdit' ? it.input.edits || [] : [it.input]) {
        if (text == null || typeof e?.old_string !== 'string' || typeof e.new_string !== 'string' || !e.old_string || !text.includes(e.old_string)) { text = null; break; }
        text = e.replace_all ? text.split(e.old_string).join(e.new_string) : text.replace(e.old_string, () => e.new_string);
      }
    }
    if (text == null || text.length > ART_MAX) continue;
    if (!a) map.set(key, a = { key, file: String(it.input.file_path), name: String(it.input.file_path).split(/[\\/]/).pop(), kind: artKind(it.input.file_path), versions: [] });
    a.versions.push({ text, it });
    a.at = items.indexOf(it);
  }
  const list = [...map.values()].sort((a, b) => b.at - a.at); // zuletzt geändertes zuerst
  artCache.set(t, { n: t.items.length, first: t.items[0], old: t.artOld, list });
  return list;
}

// ---------- Karte im Chat ----------
const showsArt = (t, it) => artTool(it) && !it.isError && (isArtWrite(it) || artifactsOf(t).some(a => a.versions.some(v => v.it === it)));
function artCard(t, it) {
  const kind = artKind(it.input.file_path), name = String(it.input.file_path).split(/[\\/]/).pop(), busy = it.result == null;
  const a = busy || it.isError ? null : artifactsOf(t).find(x => x.key === artKey(it.input.file_path)), v = a ? a.versions.findIndex(x => x.it === it) : -1;
  if (!busy && v < 0) return null;
  return el('button', { class: 'art-card' + (busy ? ' busy' : ''), disabled: busy, title: it.input.file_path, onclick: () => openArtifact(t, { key: a.key, v: v === a.versions.length - 1 ? null : v }) },
    el('span', { class: 'art-ic' }, icon(ART_ICONS[kind])),
    el('span', { class: 'art-t' }, el('b', {}, name), el('small', {}, busy ? _('wird geschrieben …') : _(ART_LABEL[kind]) + ' · ' + _('Version {n}', { n: v + 1 }))),
    busy ? el('span', { class: 'spinner' }) : el('span', { class: 'art-go' }, _('Ansehen')));
}
// Knopf „Vorschau“ an Codeblöcken in Antworten
function artSnippet(pre) {
  const code = pre.querySelector('code'), lang = (/language-(\w+)/.exec(code?.className || '') || [])[1], text = code?.textContent || '';
  const kind = lang === 'mermaid' ? 'mermaid' : lang === 'svg' || (lang === 'xml' && /^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) ? 'svg' : lang === 'html' ? 'html' : null;
  if (!kind || !text.trim()) return null;
  const title = kind === 'html' ? (/<title>([^<]{1,60})<\/title>/i.exec(text) || [])[1]?.trim() : '';
  return el('button', { class: 'copy art-show', onclick: () => { const t = currentTab(); if (t) openArtifact(t, { snippet: { key: null, name: title || _(ART_LABEL[kind]), kind, versions: [{ text }] } }); } }, _('Vorschau'));
}

// ---------- Fenster neben dem Chat ----------
const artOpen = new Map(); // Chat → { key | snippet, v (null = neueste), code, net }
const artClosed = new Set(); // vom Nutzer geschlossen: nicht von selbst wieder öffnen
let artShown = null, artSeq = 0, artMax = false;

function openArtifact(t, s) {
  closeMenus();
  artOpen.set(t.id, { v: null, code: false, net: false, ...s });
  syncArtifact();
}
function closeArtifact() {
  if (!artShown) return;
  const s = artOpen.get(artShown.t.id);
  if (s?.key) artClosed.add(artShown.t.id + ' ' + s.key);
  artOpen.delete(artShown.t.id); artMax = false;
  syncArtifact();
  $('#input')?.focus();
}
// Neues oder geändertes Artefakt: offene Ansicht auffrischen. Was Claude ausdrücklich als Artefakt anlegt (Ordner
// „artifacts“), öffnet sich von selbst, solange Platz ist und der Nutzer es nicht geschlossen hat.
function artChanged(t, it) {
  artCache.delete(t);
  if (it.result != null && !it.isError && isArtWrite(it) && t.id === activeTabId && page === 'chat' && panes.length === 1 && window.innerWidth >= 1000
    && /(^|\/)artifacts\/[^/]+$/.test(artKey(it.input.file_path)) && !artOpen.has(t.id) && !artClosed.has(t.id + ' ' + artKey(it.input.file_path))) artOpen.set(t.id, { key: artKey(it.input.file_path), v: null, code: false, net: false });
  syncArtifact();
}
function syncArtifact() {
  const chat = $('#chat'), ids = page === 'chat' ? [activeTabId, ...panes.map((p, j) => paneTabId(p, j))] : [];
  for (const p of panes) { const t = tabs.find(x => x.id === paneTabId(p, panes.indexOf(p))), b = p.root.querySelector('[data-pid="ch-art"]'), n = t ? artifactsOf(t).length : 0; if (b) { b.hidden = !n; b.querySelector('span').textContent = n; } }
  const id = ids.find(x => artOpen.has(x)), t = id && tabs.find(x => x.id === id), s = t && artOpen.get(id);
  const a = s && (s.snippet || artifactsOf(t).find(x => x.key === s.key));
  let box = $('#artifact');
  if (!a) { artShown = null; artMax = false; box?.remove(); chat.classList.remove('art', 'art-left'); document.body.classList.remove('art-max'); syncSide(); return; }
  if (!box) box = el('aside', { id: 'artifact', 'aria-label': _('Artefakt') });
  if (box !== chat.lastElementChild) { chat.append(box); artShown = null; }
  chat.classList.add('art'); syncSide();
  chat.classList.toggle('art-left', panes.length > 1 && paneTabId(panes[1], 1) === id); // geteilt: über der anderen Hälfte
  box.classList.toggle('max', artMax); document.body.classList.toggle('art-max', artMax);
  box.style.setProperty('--art-w', Math.min(.75, Math.max(.25, uiGet('artWidth', .5))) * 100 + '%');
  const v = Math.min(s.v ?? a.versions.length - 1, a.versions.length - 1), cur = a.versions[v];
  const same = artShown && artShown.t === t && artShown.text === cur.text && artShown.key === a.key && artShown.code === s.code && artShown.net === s.net;
  artShown = { t, s, a, v, text: cur.text, key: a.key, code: s.code, net: s.net, frame: same ? artShown.frame : null };
  const head = artHead(t, s, a, v);
  if (same) { box.querySelector('.art-head').replaceWith(head); return; }
  box.replaceChildren(artGrip(chat, box), head, el('div', { class: 'art-note', hidden: true }), artBody(t, s, a, cur.text));
}
function artHead(t, s, a, v) {
  const text = a.versions[v].text, n = a.versions.length, all = artifactsOf(t), local = a.file && !t.host;
  const set = patch => { Object.assign(s, patch); syncArtifact(); };
  const btn = (ic, title, onclick, attrs = {}) => { const b = el('button', { class: 'icon-btn', title, 'aria-label': title, onclick, ...attrs }, icon(ic)); return b; };
  const go = i => set({ v: i >= n - 1 ? null : i, net: false });
  const outside = local ? btn(ART_ICONS.out, a.kind === 'html' ? _('Im Browser öffnen') : _('Mit dem Standardprogramm öffnen'), async () => { const r = await api.files.open(t.cwd || '', a.file, false); if (r?.error) toast(r.error); }) : null;
  return el('header', { class: 'art-head' },
    el('button', { class: 'art-name', title: a.file || a.name, disabled: all.length < 2, onclick: e => artList(e, t, a) }, icon(ART_ICONS[a.kind]), el('b', {}, a.name), all.length > 1 ? el('span', { class: 'art-n' }, '▾') : null),
    n > 1 ? el('span', { class: 'art-ver' }, btn(ART_ICONS.prev, _('Ältere Version'), () => go(v - 1), { disabled: v === 0 }), el('span', {}, _('{n} von {all}', { n: v + 1, all: n })), btn(ART_ICONS.next, _('Neuere Version'), () => go(v + 1), { disabled: v === n - 1 })) : null,
    el('span', { class: 'grow' }),
    el('span', { class: 'switch art-view' }, ...[[false, _('Vorschau')], [true, _('Code')]].map(([c, l]) => el('button', { class: s.code === c ? 'active' : '', 'aria-pressed': String(s.code === c), onclick: () => set({ code: c }) }, l))),
    btn(ART_ICONS.copy, _('Inhalt kopieren'), async () => { if (await api.copyText(text)) toast(_('✓ Kopiert')); else toast(_('Kopieren nicht möglich')); }),
    btn(ART_ICONS.save, _('Speichern unter …'), async () => { const base = a.name.replace(/\.[a-z]+$/i, ''); const r = await api.artifact.save(base + '.' + ART_FILE[a.kind], text); if (r?.error) toast(r.error); else if (r?.ok) toast(_('Gespeichert')); }),
    outside,
    btn(ART_ICONS.max, artMax ? _('Vollbild beenden (Esc)') : _('Vollbild'), () => { artMax = !artMax; syncArtifact(); }),
    btn(ICONS.x, _('Schließen'), closeArtifact, { 'data-art': 'close' }));
}
function artList(e, t, cur) {
  const r = e.currentTarget.getBoundingClientRect(); closeMenus();
  document.body.append(el('div', { class: 'popmenu art-list', style: `left:${Math.min(r.left, window.innerWidth - 330)}px; top:${r.bottom + 6}px` }, artifactsOf(t).map(a =>
    el('button', { class: 'pm-item' + (a.key === cur.key ? ' sel' : ''), title: a.file, onclick: () => openArtifact(t, { key: a.key }) }, el('span', { class: 'pm-ic' }, icon(ART_ICONS[a.kind])), el('span', { class: 'pm-t' }, a.name), el('small', { class: 'muted' }, _('Version {n}', { n: a.versions.length }))))));
}
// Breite ziehen
function artGrip(chat, box) {
  const g = el('div', { class: 'art-grip', title: _('Breite ändern') });
  let c = null, x = 0, raf = 0; // Maße nur zu Beginn lesen, höchstens einmal je Bild anwenden, erst am Ende speichern
  const width = () => Math.min(.75, Math.max(.25, (c.right - x) / c.width));
  const apply = () => { raf = 0; if (!c) return; markSizing(); box.style.setProperty('--art-w', width() * 100 + '%'); };
  g.onpointerdown = e => { e.preventDefault(); g.setPointerCapture(e.pointerId); c = chat.getBoundingClientRect(); x = null; box.classList.add('drag'); };
  g.onpointermove = e => { if (!c) return; x = e.clientX; if (!raf) raf = requestAnimationFrame(apply); };
  g.onpointerup = () => { if (c && x !== null) { apply(); uiSet('artWidth', width()); } c = null; box.classList.remove('drag'); }; g.onpointercancel = g.onpointerup;
  return g;
}
function artBody(t, s, a, text) {
  if (s.code) return el('div', { class: 'art-body' }, el('pre', { class: 'art-code' }, text));
  if (a.kind === 'md') { const b = el('div', { class: 'art-body md art-md' }); b.innerHTML = md(text); enhanceCode(b); hydrateImages(t, b); return b; }
  const frame = el('iframe', { class: 'art-frame', sandbox: 'allow-scripts allow-forms', referrerpolicy: 'no-referrer', title: a.name }), seq = ++artSeq;
  artShown.frame = frame;
  api.artifact.put(artDocument(a.kind, text), !!s.net).then(r => { if (seq !== artSeq) return; if (r?.url) frame.src = r.url; else artNote(r?.error || _('Vorschau nicht möglich')); });
  return el('div', { class: 'art-body' + (a.kind === 'html' ? ' art-page' : '') }, frame);
}
function artNote(text, label, onclick) {
  const n = $('#artifact .art-note'); if (!n) return;
  n.hidden = false;
  fill(n, el('span', {}, text), label ? el('button', { class: 'ghost small', onclick: () => { n.hidden = true; onclick(); } }, label) : null, el('button', { class: 'icon-btn', title: _('Ausblenden'), onclick: () => { n.hidden = true; } }, icon(ICONS.x)));
}

// ---------- Inhalt des Rahmens ----------
// Läuft vor dem Artefakt: meldet blockierte Internet-Zugriffe, Fehler und Klicks auf Links. Der Inhalt gilt als fremd – die
// Oberfläche nimmt nur diese Meldungen an, zeigt sie als Text und öffnet nichts ohne Klick des Nutzers.
const ART_BRIDGE = `<script>(() => {
  const say = m => parent.postMessage({ swArt: 1, ...m }, '*');
  const mem = () => { const m = new Map(); return { getItem: k => m.has(String(k)) ? m.get(String(k)) : null, setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
  for (const k of ['localStorage', 'sessionStorage']) try { Object.defineProperty(window, k, { value: mem() }); } catch {}
  addEventListener('securitypolicyviolation', e => { if (/^https?:|^wss?:/.test(e.blockedURI)) say({ type: 'blocked', url: String(e.blockedURI).slice(0, 300) }); });
  addEventListener('error', e => { if (e.message) say({ type: 'error', text: String(e.message).slice(0, 300) }); });
  addEventListener('unhandledrejection', e => say({ type: 'error', text: String(e.reason && e.reason.message || e.reason).slice(0, 300) }));
  addEventListener('keydown', e => { if (e.key === 'Escape') say({ type: 'esc' }); });
  addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href]'); if (a && /^https?:/i.test(a.getAttribute('href'))) { e.preventDefault(); say({ type: 'link', url: a.href.slice(0, 2000) }); } }, true);
})()<\/script>`;
// Grafik und Diagramm: Mausrad zoomt, Ziehen verschiebt, Doppelklick passt wieder ein
const ART_VIEWER = `(() => {
  const d = document.getElementById('d'); let s = 1, x = 0, y = 0, p = null;
  const draw = () => { d.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(' + s + ')'; };
  addEventListener('wheel', e => { e.preventDefault(); const n = Math.min(12, Math.max(.2, s * Math.exp(-e.deltaY / 500))), cx = e.clientX - innerWidth / 2, cy = e.clientY - innerHeight / 2; x = cx - (cx - x) * n / s; y = cy - (cy - y) * n / s; s = n; draw(); }, { passive: false });
  addEventListener('pointerdown', e => { p = [e.clientX - x, e.clientY - y]; }); addEventListener('pointermove', e => { if (p && e.buttons) { x = e.clientX - p[0]; y = e.clientY - p[1]; draw(); } }); addEventListener('pointerup', () => { p = null; });
  addEventListener('dblclick', () => { s = 1; x = y = 0; draw(); });
})();`;
function artDocument(kind, text) {
  if (kind === 'html') { const dt = /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(text)?.[0] || ''; return dt + ART_BRIDGE + text.slice(dt.length); }
  const css = getComputedStyle(document.documentElement), dark = css.colorScheme === 'dark';
  const bg = kind === 'svg' ? '#fff' : css.getPropertyValue('--bg').trim(), fg = kind === 'svg' ? '#222' : css.getPropertyValue('--text').trim();
  const page = (body, script) => `<!doctype html><meta charset="utf-8">${ART_BRIDGE}<style>html,body{margin:0;height:100%;overflow:hidden;background:${bg};color:${fg};font:14px system-ui,sans-serif}#d{height:100%;box-sizing:border-box;padding:24px;display:grid;place-items:center;cursor:grab}#d>svg{max-width:100%;max-height:calc(100vh - 48px);width:100%;height:100%}pre{white-space:pre-wrap;max-width:100%}</style><div id="d">${body}</div>${script}`;
  if (kind === 'svg') return page(text.replace(/^\s*<\?xml[^>]*>/i, '').replace(/<!doctype[^>]*>/i, ''), `<script>${ART_VIEWER}<\/script>`);
  const src = JSON.stringify(text).replace(/</g, '\\u003c');
  return page('', `<script src="/lib/mermaid.js"><\/script><script>${ART_VIEWER}
(async () => { const d = document.getElementById('d'); try { mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: '${dark ? 'dark' : 'default'}' }); const r = await mermaid.render('m', ${src}); d.innerHTML = r.svg; const g = d.querySelector('svg'); g.style.maxWidth = '100%'; g.removeAttribute('height'); document.title = 'ok'; }
catch (e) { const p = document.createElement('pre'); p.textContent = String(e && e.message || e); d.replaceChildren(p); parent.postMessage({ swArt: 1, type: 'error', text: p.textContent.slice(0, 300) }, '*'); } })();<\/script>`);
}
window.addEventListener('message', e => {
  const m = e.data;
  if (!artShown?.frame || e.source !== artShown.frame.contentWindow || !m || m.swArt !== 1) return; // nur der gerade gezeigte Rahmen
  const { t, s } = artShown, str = x => (typeof x === 'string' ? x : '').slice(0, 2000);
  if (m.type === 'esc') { if (artMax) { artMax = false; syncArtifact(); } }
  else if (m.type === 'blocked' && !s.net) { let host = ''; try { host = new URL(str(m.url)).host; } catch {} artNote(_('Diese Seite möchte etwas aus dem Internet laden{host}. Ohne Erlaubnis bleibt sie offline.', { host: host ? ' (' + host + ')' : '' }), _('Erlauben'), () => { s.net = true; syncArtifact(); }); }
  else if (m.type === 'error' && $('#artifact .art-note')?.hidden) { const text = str(m.text), name = artShown.a.name; artNote(_('Fehler in der Vorschau: {text}', { text }), _('Claude beheben lassen'), () => {
    if (t.id !== activeTabId) return; const i = $('#input'); i.value = (i.value ? i.value + '\n' : '') + _('In {name} tritt dieser Fehler auf, bitte beheben: {text}', { name, text }); i.dispatchEvent(new Event('input')); i.focus(); }); }
  else if (m.type === 'link') { let u = null; try { u = new URL(str(m.url)); } catch {} if (u?.protocol === 'https:') artNote(u.href.length > 120 ? u.href.slice(0, 120) + ' …' : u.href, _('Im Browser öffnen'), () => { const l = el('a', { href: u.href }); document.body.append(l); l.click(); l.remove(); }); }
});
