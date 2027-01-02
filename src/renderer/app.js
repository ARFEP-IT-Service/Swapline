// Swapline – Oberfläche: Konten, Chats, Favoriten, Verlauf, Nachrichten.
'use strict';

const BRAND = {
  company: 'ARFEP IT-Service',
  city: 'Göttingen',
  website: 'https://arfep.de/',
  contact: 'https://arfep.de/#kontakt',
  repo: 'https://github.com/ARFEP-IT-Service/Swapline',
  logo: dark => `assets/arfep/${dark ? 'logo-white' : 'logo-ink'}.svg`,
};
let VERSION = ''; // aus package.json, kommt beim Start vom Hauptprozess (store:get → appVersion)
const COLORS = ['#1581FF', '#7C5CFF', '#22C55E', '#F97316', '#E5007E', '#06B6D4', '#EAB308', '#64748B'];

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
};
// replaceChildren ohne leere Einträge (null/false würden sonst als Text „null“ erscheinen)
const fill = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false));
const icon = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = d; return s; };
const ICONS = {
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chat: '<path d="M4 5h16v11H11l-5 4v-4H4Z"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 20c1-4 4-6 8-6s7 2 8 6"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  pin: '<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>',
  dots: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
};

marked.setOptions({ gfm: true, breaks: true });
// Dateien, die unter einer Antwort direkt gezeigt werden (Bild, Video, Ton, Markdown, PDF; Texte nur als Link)
const EMBED_MEDIA = 'png|jpe?g|gif|webp|mp4|m4v|webm|mov|mp3|wav|ogg|oga|m4a|flac|md|markdown|pdf';
const EMBED_RE = new RegExp(`\\.(${EMBED_MEDIA}|txt|log|csv|tsv|json|ya?ml|xml|toml|ini)$`, 'i');
// Bilder: Ziel nicht als src (der Browser lädt nichts selbst), sondern als data-src für hydrateImages – auch Windows-Pfade,
// die DOMPurify als unbekanntes Schema verwerfen würde
const escAttr = v => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
marked.use({ renderer: { image({ href, text }) {
  const src = String(href || '').trim();
  if (/^data:image\//i.test(src)) return false; // eingebettete Bilder wie bisher
  return `<img data-src="${escAttr(src.slice(0, 1000))}" alt="${escAttr(text)}">`;
} } });
// Links in Claude-Antworten: nur https (öffnet im Browser). file:, UNC (//host), relative und andere
// Ziele werden entfernt. Bilder: data:-URL direkt; Datei- und Internet-Bilder lädt nie der Browser, sondern sie werden
// als data-src gemerkt und über den Hauptprozess geprüft nachgeladen (hydrateImages).
DOMPurify.addHook('afterSanitizeAttributes', node => {
  if (node.hasAttribute('href')) {
    const href = node.getAttribute('href').trim();
    if (/^https:\/\/[^/\\]/i.test(href)) { node.setAttribute('target', '_blank'); node.setAttribute('rel', 'noopener noreferrer'); }
    else {
      node.removeAttribute('href'); node.setAttribute('title', _('Link entfernt: {href}', { href: href.slice(0, 120) }));
      // Link auf eine Datei (Bild, Video, Markdown …): wird unter der Antwort direkt gezeigt (embedFiles, über den Hauptprozess geprüft)
      if (EMBED_RE.test(href.split(/[?#]/)[0]) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(href.replace(/^file:\/\//i, ''))) node.setAttribute('data-file', href.slice(0, 1000));
    }
  }
  if (node.tagName === 'IMG' && !/^data:image\//i.test(node.getAttribute('src') || '')) {
    const src = (node.getAttribute('src') || node.getAttribute('data-src') || '').trim();
    if (!src || /^(javascript|vbscript|data|blob):/i.test(src)) node.remove();
    else { node.setAttribute('data-src', src.slice(0, 1000)); node.removeAttribute('src'); }
  }
  for (const attr of ['src', 'srcset', 'action', 'formaction', 'xlink:href', 'poster', 'background']) {
    if ((node.tagName !== 'IMG' || attr !== 'src') && node.hasAttribute(attr)) node.removeAttribute(attr);
  }
});
const md = text => DOMPurify.sanitize(marked.parse(text || ''), { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'video', 'audio', 'source', 'picture', 'link', 'meta', 'base'], FORBID_ATTR: ['srcset', 'style', 'background'] });

// ---------- Zustand ----------
let store = null;              // aus dem Hauptprozess
const status = {};             // profileId -> auth status
let view = 'chats';
let tabs = [];                 // Chats
let activeTabId = null;
let lastOpened = {}; // projectId (oder "all") -> zuletzt geöffneter Chat
let historyCache = {};         // profileId -> Liste

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const LS_TABS = 'swapline.tabs.v1';
function saveTabs() {
  try {
    localStorage.setItem(LS_TABS, JSON.stringify({
      activeTabId, lastOpened,
      tabs: tabs.filter(t => !t.mirror && !t.deviceChat).map(t => ({ id: t.id, host: t.host || null, hostProjectId: t.hostProjectId || null, title: t.title, named: !!t.named, profileId: t.profileId, projectId: t.projectId, cwd: t.cwd, sessionId: t.sessionId, model: t.model, effort: t.effort, permissionMode: t.permissionMode, updated: t.updated, preview: t.preview })),
    }));
  } catch {}
}
function loadTabs() {
  try {
    // einmalige Übernahme der Chat-Liste aus früheren Namen der App (Switchdesk, ConsoleAI)
    for (const legacy of ['switchdesk.tabs.v1', 'consoleai.tabs.v1']) {
      if (!localStorage.getItem(LS_TABS) && localStorage.getItem(legacy)) localStorage.setItem(LS_TABS, localStorage.getItem(legacy));
      localStorage.removeItem(legacy);
    }
    return JSON.parse(localStorage.getItem(LS_TABS)) || { tabs: [] };
  } catch { return { tabs: [] }; }
}

const profile = id => store.profiles.find(p => p.id === id);
const activeProfile = () => profile(store.activeProfileId) || store.profiles[0];
const currentTab = () => tabs.find(t => t.id === activeTabId);

// ---------- Geteilte Ansicht (zwei Chats nebeneinander) ----------
let panes = [], focusedPane = 0, paneTemplate = null;
function swapPane(i) { // ohne Neuzeichnen: IDs, offener Chat und Anhänge der Hälfte i werden „aktiv“
  if (i === focusedPane || !panes[i]) return;
  const old = panes[focusedPane];
  old.tabId = activeTabId; old.attachments = attachments;
  for (const e of old.root.querySelectorAll('[data-pid]')) e.removeAttribute('id');
  focusedPane = i;
  const p = panes[i];
  for (const e of p.root.querySelectorAll('[data-pid]')) e.id = e.dataset.pid;
  activeTabId = p.tabId; attachments = p.attachments || [];
}
function focusPane(i) {
  if (i === focusedPane) return;
  swapPane(i);
  panes.forEach((p, j) => p.root.classList.toggle('focused', j === i));
  closeMenus(); closeCommandPopup();
  renderList(); renderProjectHead();
}
function withPane(p, fn) {
  const i = panes.indexOf(p), prev = focusedPane;
  if (i < 0 || i === prev) return fn();
  swapPane(i);
  try { return fn(); } finally { swapPane(prev); }
}
const paneTabId = (p, j) => (j === focusedPane ? activeTabId : p.tabId);
const paneOf = t => panes.find((p, j) => paneTabId(p, j) === t.id);
const shownInPane = id => panes.some((p, j) => paneTabId(p, j) === id);
function rerenderTab(t) { const p = paneOf(t); if (p) withPane(p, renderChat); }
function renderPaneButtons() {
  $('#chat').classList.toggle('split', panes.length > 1); syncSide();
  panes.forEach((p, j) => {
    const b = p.root.querySelector('.pane-btn');
    const close = panes.length > 1;
    b.title = close ? _('Diese Hälfte schließen') : _('Zweiten Chat daneben öffnen (Strg+#)');
    b.replaceChildren(icon(close ? ICONS.x : '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/>'));
    b.onclick = e => { e.stopPropagation(); close ? closePane(j) : openSplit(); };
  });
}
function openSplit(tabId = null) {
  if (panes.length > 1) { if (tabId) { focusPane(1); openTab(tabId); } return; }
  const root = paneTemplate.cloneNode(true);
  $('#chat').append(root);
  translateStatic(root);
  panes.push({ root, tabId: null, attachments: [] });
  bindPane(root);
  focusPane(1);
  renderPaneButtons();
  setPage('chat');
  if (tabId) openTab(tabId); else renderChat();
}
function closePane(i) {
  if (panes.length < 2) return;
  if (focusedPane === i) focusPane(i === 0 ? 1 : 0);
  const p = panes[i];
  panes.splice(i, 1);
  if (focusedPane > i) focusedPane--;
  p.root.remove();
  panes.forEach((x, j) => x.root.classList.toggle('focused', j === focusedPane));
  renderPaneButtons(); renderList(); syncArtifact();
  if (!activeTabId && page === 'chat') setPage('home');
}
const initials = name => (name || '?').trim().split(/\s+/).map(w => w.replace(/^[(\[{„“"']+/, '')[0] || '').join('').slice(0, 2).toUpperCase();
// Avatar: eigenes Bild (Projekte, data:-URL aus dem Hauptprozess) oder Initialen auf Farbe
const avatar = (p, cls = '') => p?.icon
  ? el('div', { class: 'avatar img ' + cls }, el('img', { src: p.icon, alt: '' }))
  : el('div', { class: 'avatar ' + cls, style: `background:${p?.color || '#64748B'}` }, initials(p?.name));
// Eigenes Bild je Chat: verkleinert (96 px) und nur auf diesem PC gespeichert – auch für Chats von Haupt-PCs
const LS_CHAT_ICONS = 'swapline.chatIcons.v1';
const chatIcons = (() => { try { return JSON.parse(localStorage.getItem(LS_CHAT_ICONS)) || {}; } catch { return {}; } })();
const chatIconKey = t => (t.mirror ? t.host + '|m|' + t.hostTab : t.id);
const chatIcon = t => chatIcons[chatIconKey(t)] || null;
// Selbst vergebene Namen: nach Sitzung (gilt auch im Verlauf und nach erneutem Öffnen) und für Chats eines Haupt-PCs,
// deren Titel sonst bei jedem Abgleich zurückkäme
const LS_TITLES = 'swapline.chatTitles.v1';
const chatTitles = (() => { try { return JSON.parse(localStorage.getItem(LS_TITLES)) || {}; } catch { return {}; } })();
const sessionTitle = h => (h.sessionId && chatTitles[h.sessionId]) || h.title;
const mirrorTitle = (host, x) => chatTitles[host + '|m|' + x.id] || sessionTitle(x);
function rememberTitle(t) {
  for (const k of [t.sessionId, t.mirror && t.host + '|m|' + t.hostTab]) if (k) { delete chatTitles[k]; chatTitles[k] = t.title; }
  for (const k of Object.keys(chatTitles).slice(0, -2000)) delete chatTitles[k]; // älteste zuerst
  try { localStorage.setItem(LS_TITLES, JSON.stringify(chatTitles)); } catch {}
}
const chatAvatar = (t, cls = '') => (chatIcon(t) ? avatar({ icon: chatIcon(t) }, cls) : avatar(profileOf(t), cls));
function saveChatIcons() { try { localStorage.setItem(LS_CHAT_ICONS, JSON.stringify(chatIcons)); } catch { toast(_('Bild konnte nicht gespeichert werden (Speicher voll)')); } }
function shrinkIcon(src, size = 96) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = size;
      const s = Math.min(img.naturalWidth || size, img.naturalHeight || size);
      c.getContext('2d').drawImage(img, ((img.naturalWidth || size) - s) / 2, ((img.naturalHeight || size) - s) / 2, s, s, 0, 0, size, size);
      resolve(c.toDataURL('image/png'));
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
async function pickChatIcon(t) {
  const r = await api.projects.pickIcon();
  if (r?.error) return toast(r.error);
  if (!r?.icon) return;
  const small = await shrinkIcon(r.icon);
  if (!small) return toast(_('Bild konnte nicht gelesen werden'));
  chatIcons[chatIconKey(t)] = small; saveChatIcons();
  renderList(); rerenderTab(t);
}
function removeChatIcon(t) { delete chatIcons[chatIconKey(t)]; saveChatIcons(); renderList(); rerenderTab(t); }
const baseName = p => (p || '').split(/[\\/]/).filter(Boolean).pop() || p || 'Home';

// Uhrzeit an Nachrichten: heute nur HH:MM, sonst mit Datum
function msgTime(ts) {
  const d = new Date(ts);
  const hm = d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? hm : d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit' }) + ' ' + hm;
}
function fmtTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return _('Gestern');
  if (now - d < 6 * 864e5) return d.toLocaleDateString(locale(), { weekday: 'short' });
  return d.toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function toast(msg, action = null, ms = 2600) { // action: { label, run } – Knopf neben dem Text
  const t = $('#toast'); t.textContent = msg; t.classList.add('show'); t.classList.toggle('act', !!action);
  const hide = () => t.classList.remove('show', 'act');
  if (action) t.append(el('button', { onclick: () => { hide(); action.run(); } }, action.label));
  clearTimeout(toast._t); toast._t = setTimeout(hide, ms);
}
// Rückfrage in der App: erster Absatz fett, der Rest als Erklärung. true = bestätigt; Esc, Klick daneben und „Abbrechen“ = nein.
// Der Fokus steht auf „Abbrechen“, damit Enter beim Tippen nichts bestätigt. Mehrere Fragen kommen nacheinander.
// „Alles erlauben“ und Plugins fragt weiterhin der Hauptprozess mit einem Windows-Fenster – das kann kein Inhalt der App bestätigen.
let askLast = Promise.resolve();
function ask(text, ok, danger = true) {
  const [head, ...rest] = String(text).split('\n\n');
  const run = () => new Promise(resolve => {
    const before = document.activeElement;
    const done = v => { document.removeEventListener('keydown', keys, true); bg.remove(); before?.focus?.(); resolve(v); };
    const no = el('button', { class: 'ghost', onclick: () => done(false) }, _('Abbrechen')), yes = el('button', { class: 'primary' + (danger ? ' danger' : ''), onclick: () => done(true) }, ok);
    const bg = el('div', { id: 'ask', class: 'modal-bg', onmousedown: e => { if (e.target === bg) done(false); } },
      el('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'ask-t', 'aria-describedby': 'ask-d' },
        el('b', { id: 'ask-t' }, head), el('div', { id: 'ask-d' }, rest.map(x => el('p', {}, x))), el('div', { class: 'ask-btns' }, no, yes)));
    const keys = e => { // Tasten gehören der Frage, nicht der App dahinter
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Tab' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); (document.activeElement === no ? yes : no).focus(); }
      else if (!['Enter', ' '].includes(e.key) || !bg.contains(document.activeElement)) e.preventDefault();
    };
    document.addEventListener('keydown', keys, true);
    document.body.append(bg); no.focus();
  });
  return (askLast = askLast.then(run));
}
// Fenster schließen, während Claude arbeitet (der Hauptprozess wartet kurz auf closeSeen, sonst fragt er selbst)
let askingClose = false;
async function askClose(busy) {
  api.closeSeen?.();
  if (askingClose) return;
  askingClose = true;
  const ok = await ask((busy === 1 ? _('Claude arbeitet noch in 1 Chat (Antwort oder Hintergrund-Aufgabe).') : _('Claude arbeitet noch in {n} Chats (Antwort oder Hintergrund-Aufgabe).', { n: busy })) + '\n\n'
    + _('Beim Schließen wird die laufende Antwort abgebrochen. Bisherige Änderungen und der Verlauf bleiben erhalten – danach kannst du den Chat mit „mach weiter“ fortsetzen.'), _('Trotzdem schließen'));
  askingClose = false;
  if (ok) api.closeNow?.();
}
api.onAskClose?.(d => askClose(d?.busy || 1));
function isDark() {
  const th = store?.settings?.theme || 'system';
  return th === 'dark' || (th === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
}
function applyTheme() {
  const th = store.settings.theme || 'system';
  if (th === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', th);
  renderUsage();
}

// ---------- Projekte, Geräte und Kopf der Liste ----------
const activeProjectId = () => store.activeProjectId || 'all';
const project = id => (store.projects || []).find(x => x.id === id);
// Ansicht: 'all', eine Projekt-ID oder 'host:<id>' (alle Chats eines Haupt-PCs)
const hostOfView = pid => (typeof pid === 'string' && pid.startsWith('host:') ? pid.slice(5) : null);
const tabInProject = (t, pid) => pid === 'all' || (hostOfView(pid) ? t.host === hostOfView(pid) && inHostProject(t.host, t.cwd, t.hostProjectId) : t.projectId === pid);
// Projekte eines Haupt-PCs/Servers: Filter in dessen Ansicht (Zugehörigkeit über den Projektordner)
const hostProjectFilter = {}; // Haupt-PC -> Projekt-ID oder null (alle)
const within = (cwd, dir) => { const n = x => String(x || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); const a = n(cwd), b = n(dir); return !!b && (a === b || a.startsWith(b + '/')); };
const hostPid = x => (typeof x?.projectId === 'string' && /^[\w-]{1,80}$/.test(x.projectId) ? x.projectId : null); // Projekt eines offenen Chats am Haupt-PC
function inHostProject(host, cwd, projectId) {
  const f = hostProjectFilter[host];
  if (!f) return true;
  const p = hostStores[host]?.projects?.find(x => x.id === f);
  // Zuordnung vom Haupt-PC (Projekt-ID) geht vor, sonst der Ordner
  return !p || (projectId ? projectId === p.id : within(cwd, p.cwd));
}

// ---------- Chats von Haupt-PCs (Fernzugriff) ----------
// Ein Chat mit t.host läuft auf diesem Haupt-PC; seine Anfragen gehen über den Hauptprozess genau dorthin.
// Konten, Modelle und Status eines Haupt-PCs werden unter „Haupt-PC|Konto“ geführt (Konto-IDs können doppelt sein).
const hostStores = {}; // Haupt-PC-ID -> Stand vom Haupt-PC (Konten, Ordner, Freigabe …)
const pkey = (host, id) => (host ? host + '|' + id : id);
const tk = t => pkey(t.host, t.profileId);
const hostProfiles = host => (host ? hostStores[host]?.profiles || [] : store.profiles);
const profileOf = t => hostProfiles(t.host).find(p => p.id === t.profileId);
// Konto „Ollama (lokal)“: Modell auf dem PC statt Claude. Chats lassen sich nicht zwischen beiden übertragen.
const isOllama = p => p?.provider === 'ollama';
const LS_OLLAMA_MODEL = 'swapline-ollama-model'; // zuletzt gewähltes lokales Modell, gilt für neue Chats
const otherProvider = (t, to) => isOllama(profileOf(t)) !== isOllama(hostProfiles(t.host).find(p => p.id === to));
const hostInfo = id => remoteState?.hosts?.find(h => h.id === id);
const hostName = id => hostInfo(id)?.name || hostStores[id]?.hostName || _('Haupt-PC');
// Symbol eines Haupt-PCs: eigenes Bild oder Initialen auf Farbe, mit kleinem Bildschirm-Zeichen
const hostAvatar = (h, cls = '') => {
  const a = h?.icon ? avatar({ icon: h.icon }, 'host ' + cls) : el('div', { class: 'avatar host ' + cls, style: `background:${h?.color || '#475569'}` }, initials(h?.name));
  a.append(el('span', { class: 'host-mark' }, icon(h?.kind === 'ssh' ? SERVER : MONITOR)));
  return a;
};
const hostConnected = id => hostInfo(id)?.state === 'connected';
function tapi(x) {
  const host = typeof x === 'string' ? x : x?.host;
  if (!host) return api;
  const call = (ch, ...args) => api.remote.call(host, ch, args);
  return {
    session: {
      send: (tab, content) => call('session:send', { tab, content }),
      bash: (tab, command) => call('session:bash', { tab, command }), bashStop: id => call('session:bashStop', id),
      respond: (tabId, requestId, response) => call('session:respond', { tabId, requestId, response }),
      interrupt: id => call('session:interrupt', id), restart: id => call('session:restart', id), close: id => call('session:close', id),
      confirmBypass: id => call('session:confirmBypass', id),
    },
    images: { file: (cwd, path) => call('files:image', { cwd, path }), web: url => call('web:image', url) },
    files: { media: (cwd, path) => call('files:media', { cwd, path }) },
    history: { list: pid => call('history:list', pid), loadSession: d => call('history:loadSession', d), search: (pid, q) => call('history:search', { profileId: pid, query: q }) },
    profiles: { status: id => call('profiles:status', id), models: (id, refresh) => call('profiles:models', { id, refresh }) },
    readTaskOutput: f => call('task:readOutput', f),
  };
}
const dismissedMirrors = new Set(); // vom Gerät geschlossene Spiegel-Chats (bis der Haupt-PC sie schließt)
function syncMirrors(host, list) {
  if (!Array.isArray(list)) return;
  const ids = new Set(list.map(x => x.id));
  for (const t of [...tabs]) {
    if (!t.mirror || t.host !== host || ids.has(t.hostTab)) continue;
    tabs.splice(tabs.indexOf(t), 1);
    dismissedMirrors.delete(host + '|' + t.hostTab);
    if (activeTabId === t.id) { activeTabId = null; renderChat(); }
    panes.forEach((p, j) => { if (j !== focusedPane && p.tabId === t.id) { p.tabId = null; withPane(p, renderChat); } });
  }
  for (const x of list) {
    if (dismissedMirrors.has(host + '|' + x.id)) continue;
    const t = tabs.find(y => y.mirror && y.host === host && y.hostTab === x.id);
    if (!t) {
      tabs.push(makeTab({ host, hostTab: x.id, mirror: true, projectId: mirrorProjects[host + '|' + x.id] || null, hostProjectId: hostPid(x), title: mirrorTitle(host, x), profileId: x.profileId, cwd: x.cwd, sessionId: x.sessionId,
        model: x.model, effort: x.effort, permissionMode: x.permissionMode, updated: x.updated, preview: x.preview, running: x.running, loaded: false }));
    } else {
      const begun = !t.sessionId && x.sessionId; // Sitzung erst jetzt bekannt: leer geöffneten Chat nachladen
      Object.assign(t, { title: mirrorTitle(host, x) || t.title, preview: x.preview || t.preview, updated: Math.max(t.updated || 0, x.updated || 0), sessionId: x.sessionId || t.sessionId,
        hostProjectId: hostPid(x), model: x.model, effort: x.effort, permissionMode: x.permissionMode });
      if (!t.attached) t.running = x.running;
      if (begun && t.loaded && !t.items.length) { t.loaded = false; if (t.id === activeTabId) openTab(t.id, false); }
    }
  }
  renderList(); renderRail();
  if (currentTab()?.mirror) renderChatChip(currentTab());
}
api.remote.onTabs(({ host, list }) => syncMirrors(host, list));
api.remote.onStoreChanged(({ host }) => { if (hostConnected(host)) refreshHost(host); });
api.onStoreChanged(async () => { store = await api.getStore(); renderRail(); renderList(); });
async function attachMirror(t) {
  if (!t.mirror || t.attached || !hostConnected(t.host)) return;
  const r = await api.remote.call(t.host, 'session:attach', [{ tabId: t.id, hostTab: t.hostTab }]);
  if (r) { t.attached = true; t.running = !!r.running; setTyping(t); if (t.id === activeTabId) updateComposer(); }
}
async function refreshHost(id) {
  for (const t of tabs) if (t.host === id && t.mirror) t.attached = false; // nach (Wieder-)Verbindung neu beitreten
  syncMirrors(id, await api.remote.call(id, 'tabs:list', []));
  const r = await api.remote.call(id, 'store:get', []);
  if (!r) return;
  hostStores[id] = r;
  await Promise.all(r.profiles.map(async p => { status[pkey(id, p.id)] = await tapi(id).profiles.status(p.id); }));
  renderRail(); renderList();
  const t = currentTab();
  if (t?.host === id) { if (!t.loaded || t.mirror) openTab(t.id, false); else renderChat(); }
}
const SERVER = '<rect x="3" y="4" width="18" height="7" rx="1.5"/><rect x="3" y="13" width="18" height="7" rx="1.5"/><path d="M7 7.5h.01M7 16.5h.01"/>';
const MONITOR = '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>';
const GLOBE = '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z"/>';

function renderRail() {
  const pid = activeProjectId();
  const fq = $('#projects-filter').value.trim().toLowerCase(), found = (p, g) => (p.name + ' ' + (g?.name || '')).toLowerCase().includes(fq);
  const busyIn = id => tabs.some(t => t.projectId === id && (t.unread || t.running || bgRunning(t)));
  // Projekte, teils in Ordnern (auf-/zuklappbar; Zustand nur auf diesem Gerät gespeichert)
  const groups = store.projectGroups || [], projects = store.projects || [];
  const inGroup = p => groups.some(g => g.id === p.groupId);
  const groupNodes = groups.map(g => {
    const kids = projects.filter(p => p.groupId === g.id && found(p, g));
    if (fq && !kids.length) return null;
    const open = !!fq || !collapsedGroups.has(g.id);
    const busy = kids.some(p => busyIn(p.id));
    return el('div', { class: 'rail-group-wrap' + (open ? ' open' : '') },
      el('button', {
        class: 'rail-profile rail-group' + (open ? ' open' : '') + (!open && kids.some(p => p.id === pid) ? ' active' : ''),
        title: g.name + '\n' + (kids.length === 1 ? _('1 Projekt') : _('{n} Projekte', { n: kids.length })) + '\n' + _('Klicken: auf-/zuklappen · Rechtsklick: bearbeiten · Projekt hierher ziehen'),
        onclick: () => toggleGroup(g.id),
        oncontextmenu: e => { e.preventDefault(); openGroupForm(g); },
        ondragover: e => { if ([...e.dataTransfer.types].includes('text/project')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
        ondragleave: e => e.currentTarget.classList.remove('drop'),
        ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const id = e.dataTransfer.getData('text/project'); if (id) moveProjectToGroup(id, g.id); },
      }, el('div', { class: 'avatar group', style: `background:${g.color}` }, icon(ICONS.folder)), el('span', { class: 'rl' }, g.name),
        !open && kids.length ? el('span', { class: 'count' }, String(kids.length)) : null,
        busy && !open ? el('span', { class: 'badge on' }) : null),
      open && kids.length ? el('div', { class: 'rail-group-kids' }, ...kids.map(projButton)) : null);
  });
  fill($('#rail-projects'), groupNodes, projects.filter(p => !inGroup(p) && found(p)).map(projButton));
  if (!projects.length) $('#rail-projects').append(el('div', { class: 'list-empty' }, _('Noch keine Projekte.')));
  renderRailHosts();
  function projButton(pr) { return el('button', {
    class: 'rail-profile' + (pr.id === pid ? ' active' : ''),
    title: pr.name + (pr.cwd ? '\n' + pr.cwd : '') + '\n' + _('Rechtsklick: bearbeiten'),
    onclick: () => showProject(pr.id),
    oncontextmenu: e => { e.preventDefault(); openProjectForm(pr); },
    draggable: 'true',
    ondragstart: e => e.dataTransfer.setData('text/project', pr.id),
    ondragover: e => { if ([...e.dataTransfer.types].some(x => x === 'text/chat' || x === 'text/project')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
    ondragleave: e => e.currentTarget.classList.remove('drop'),
    ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); onRailDrop(e, pr.id); },
  }, avatar(pr), el('span', { class: 'rl' }, pr.name), busyIn(pr.id) ? el('span', { class: 'badge on' }) : null); }

  renderUsage();
  renderProjectHead();
  renderTop();
  if (page === 'projects') renderProjectsPage();
}

function renderProjectHead() {
  const pid = activeProjectId(), pr = project(pid), hv = hostOfView(pid);
  $('#btn-back').hidden = pid === 'all' && !looseOnly && view === 'chats';
  $('#list-view').hidden = pid !== 'all' || looseOnly || view !== 'chats';
  document.querySelectorAll('#list-view button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.lv === listView())));
  if (hv) {
    const av = hostAvatar(hostInfo(hv) || { name: hostName(hv) }, 'lg');
    av.id = 'ph-avatar';
    $('#ph-avatar').replaceWith(av);
    $('#ph-name').textContent = hostName(hv);
    const count = tabs.filter(t => t.host === hv).length;
    $('#ph-sub').textContent = (hostConnected(hv) ? _('Haupt-PC · verbunden') : _('Haupt-PC · nicht verbunden')) + ' · ' + (count === 1 ? _('1 Chat') : _('{n} Chats', { n: count }));
    $('#ph-sub').title = hostInfo(hv) ? hostInfo(hv).address + ':' + hostInfo(hv).port : '';
    $('#btn-project-edit').hidden = true;
    renderHostProjects(hv);
    return;
  }
  $('#host-projects').hidden = true;
  const av = pr ? avatar(pr, 'lg') : el('div', { class: 'avatar lg globe' }, icon(GLOBE));
  av.id = 'ph-avatar';
  $('#ph-avatar').replaceWith(av);
  av.hidden = !pr;
  $('#ph-name').textContent = pr ? pr.name : view === 'history' ? _('Verlauf') : view === 'favorites' ? _('Favoriten') : looseOnly ? _('Ohne Projekt') : _('Alle Chats');
  const count = tabs.filter(t => tabInProject(t, pid)).length;
  $('#ph-sub').textContent = pr ? (groupName(pr) ? groupName(pr) + ' · ' : '') + (pr.cwd || _('ohne festen Ordner')) + ' · ' + (count === 1 ? _('1 Chat') : _('{n} Chats', { n: count })) : view === 'history' ? _('Konto: {name}', { name: activeProfile().name }) : '';
  $('#ph-sub').title = pr?.cwd || '';
  $('#btn-project-edit').hidden = !pr;
}

async function switchProject(id, open = true) {
  store = await api.projects.setActive(id);
  historyCache = {};
  // Gehört der offene Chat nicht zum gewählten Projekt: den dort zuletzt geöffneten (sonst zuletzt aktiven) Chat öffnen,
  // sonst die leere Startansicht zeigen
  const t = currentTab();
  if (open && (!t || !tabInProject(t, id))) {
    const last = tabs.find(x => x.id === lastOpened[id] && tabInProject(x, id));
    const next = last || tabs.filter(x => tabInProject(x, id)).sort((a, b) => (b.updated || 0) - (a.updated || 0))[0];
    if (next) return openTab(next.id);
    activeTabId = null; saveTabs(); renderChat();
  }
  renderRail(); renderList();
}

// Chat auf ein Projekt ziehen = verschieben; Projekt auf Projekt ziehen = Reihenfolge ändern
// Projekt-Ordner: auf-/zuklappen (nur Ansicht, je Gerät), Projekte hinein- bzw. herausschieben
const LS_GROUPS = 'swapline.railGroups.v1';
const collapsedGroups = new Set((() => { try { return JSON.parse(localStorage.getItem(LS_GROUPS)) || []; } catch { return []; } })());
function toggleGroup(id) {
  collapsedGroups.has(id) ? collapsedGroups.delete(id) : collapsedGroups.add(id);
  try { localStorage.setItem(LS_GROUPS, JSON.stringify([...collapsedGroups])); } catch {}
  renderRail();
}
async function moveProjectToGroup(projectId, groupId) {
  const r = await api.projects.update(projectId, { groupId: groupId || null });
  if (r?.rejected) return toast(r.rejected);
  store = r;
  if (groupId) collapsedGroups.delete(groupId);
  renderRail();
}
function openGroupForm(g = {}) {
  let color = g.color || '#64748B';
  const name = el('input', { type: 'text', value: g.name || '', placeholder: _('z. B. Kunden, Privat, Archiv') });
  const colors = el('div', { class: 'colors' });
  const drawColors = () => colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; drawColors(); } })));
  drawColors();
  const save = async () => {
    if (!name.value.trim()) return name.focus();
    const r = g.id ? await api.projects.groupUpdate(g.id, { name: name.value.trim(), color }) : await api.projects.groupAdd({ name: name.value.trim(), color });
    if (r?.rejected) return toast(r.rejected);
    store = r; m.close(); renderRail();
  };
  const n = (store.projects || []).filter(p => p.groupId === g.id).length;
  const m = modal('project', g.id ? _('Gruppe bearbeiten') : _('Neue Gruppe'),
    el('p', { class: 'hint' }, _('Eine Gruppe fasst Projekte zusammen. Projekte per Ziehen auf die Gruppe oder im Projekt unter „Gruppe“ zuordnen.')),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    el('div', { class: 'row', style: 'margin-top:16px' },
      el('button', { class: 'primary', onclick: save }, g.id ? _('Speichern') : _('Gruppe anlegen')),
      g.id ? el('button', { class: 'ghost danger', style: 'margin-left:auto', onclick: async () => {
        if (!(await ask(_('Gruppe „{name}“ löschen?', { name: g.name }) + (n ? '\n\n' + _('Die Projekte darin bleiben erhalten und stehen danach unter „Ohne Gruppe“.') : ''), _('Löschen')))) return;
        const r = await api.projects.groupRemove(g.id);
        if (r?.rejected) return toast(r.rejected);
        store = r; m.close(); renderRail();
      } }, _('Gruppe löschen')) : null));
  name.focus();
  name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
}
// Gekoppelte Haupt-PCs in der Leiste – wie Projekte: ein Klick zeigt deren Chats, die eigenen bleiben offen
// Haupt-PCs/Server in der Leiste mit ihren Projekten und Ordnern – auf- und zuklappbar wie eigene Ordner.
// Klick auf den Haupt-PC: öffnen und aufklappen; erneuter Klick (wenn schon offen): zuklappen.
const LS_HOSTS_OPEN = 'swapline.railHostsOpen.v1';
const openHosts = new Set((() => { try { return JSON.parse(localStorage.getItem(LS_HOSTS_OPEN)) || []; } catch { return []; } })());
const saveOpenHosts = () => { try { localStorage.setItem(LS_HOSTS_OPEN, JSON.stringify([...openHosts])); } catch {} };
function clickHost(id) {
  const view = 'host:' + id;
  if (activeProjectId() === view && !hostProjectFilter[id] && openHosts.has(id)) { openHosts.delete(id); saveOpenHosts(); return renderRail(); }
  openHosts.add(id); saveOpenHosts();
  delete hostProjectFilter[id]; historyCache = {};
  if (activeProjectId() === view) { renderList(); renderRail(); renderProjectHead(); } else switchProject(view, false);
  if (page !== 'home') setPage('home');
}
function pickHostProject(host, projectId) {
  hostProjectFilter[host] = projectId; historyCache = {};
  if (activeProjectId() === 'host:' + host) { renderList(); renderRail(); renderProjectHead(); } else switchProject('host:' + host, false);
  if (page !== 'home' || !$('#projects-pop').hidden) setPage('home');
}
function renderRailHosts() {
  const hosts = remoteState?.hosts || [], pid = activeProjectId();
  $('#rail-hosts-sep').hidden = !hosts.length;
  $('#rail-hosts').replaceChildren(...hosts.map(h => {
    const hs = hostStores[h.id], open = openHosts.has(h.id) && !!hs?.projects?.length;
    const inView = pid === 'host:' + h.id, filter = hostProjectFilter[h.id];
    const busyIn = cwd => tabs.some(t => t.host === h.id && (t.running || t.unread) && (!cwd || within(t.cwd, cwd)));
    const projBtn = p => el('button', {
      class: 'rail-profile' + (inView && filter === p.id ? ' active' : ''),
      title: p.name + (p.cwd ? '\n' + p.cwd : '') + '\n' + hostName(h.id) + (hs.canEditProjects ? '\n' + _('Rechtsklick: bearbeiten') : ''),
      onclick: () => pickHostProject(h.id, p.id),
      oncontextmenu: e => { e.preventDefault(); if (hs.canEditProjects) openHostProjectForm(h.id, p); },
    }, avatar(p), el('span', { class: 'rl' }, p.name), p.cwd && busyIn(p.cwd) ? el('span', { class: 'badge on' }) : null);
    const groups = hs?.projectGroups || [], projects = hs?.projects || [];
    const groupNodes = groups.filter(g => projects.some(p => p.groupId === g.id)).map(g => {
      const key = 'host:' + h.id + ':' + g.id, gOpen = !collapsedGroups.has(key), kids = projects.filter(p => p.groupId === g.id);
      return el('div', { class: 'rail-group-wrap' + (gOpen ? ' open' : '') },
        el('button', { class: 'rail-profile rail-group' + (gOpen ? ' open' : '') + (!gOpen && inView && kids.some(p => p.id === filter) ? ' active' : ''), title: g.name, onclick: () => toggleGroup(key) },
          el('div', { class: 'avatar group', style: `background:${g.color}` }, icon(ICONS.folder)), el('span', { class: 'rl' }, g.name), !gOpen ? el('span', { class: 'count' }, String(kids.length)) : null),
        gOpen ? el('div', { class: 'rail-group-kids' }, ...kids.map(projBtn)) : null);
    });
    return el('div', { class: 'rail-host-wrap' + (open ? ' open' : '') },
      el('button', {
        class: 'rail-profile' + (inView && !filter ? ' active' : ''),
        title: (h.kind === 'ssh' ? _('Server: {name}', { name: h.name }) : _('Haupt-PC: {name}', { name: h.name })) + '\n' + h.address + ':' + h.port + '\n' + (h.state === 'connected' ? _('verbunden') : h.error || _('nicht verbunden'))
          + (hs?.projects?.length ? '\n' + _('Klicken: öffnen · erneut klicken: Projekte zuklappen') : ''),
        onclick: () => clickHost(h.id),
        oncontextmenu: e => { e.preventDefault(); openHostForm(h); },
      }, hostAvatar(h), el('span', { class: 'rl' }, h.name),
        el('span', { class: 'badge ' + (h.state === 'connected' ? (busyIn() ? 'on busy' : 'on') : 'off') }),
        !open && hs?.projects?.length ? el('span', { class: 'count' }, String(hs.projects.length)) : null),
      open ? el('div', { class: 'rail-group-kids' }, ...groupNodes, ...projects.filter(p => !groups.some(g => g.id === p.groupId)).map(projBtn)) : null);
  }));
}

function openHostForm(h) {
  let color = h.color || '#475569', img = h.icon || null;
  const name = el('input', { type: 'text', value: h.name });
  const colors = el('div', { class: 'colors' });
  const preview = el('div', { class: 'folder-row' });
  const draw = () => {
    colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; draw(); } })));
    fill(preview, hostAvatar({ name: name.value || h.name, color, icon: img }, 'lg'),
      el('span', { class: 'hint', style: 'flex:1' }, img ? _('eigenes Bild') : _('Initialen auf Farbe')),
      el('button', { class: 'ghost', onclick: async () => { const r = await api.projects.pickIcon(); if (r?.error) return toast(r.error); if (r?.icon) { img = r.icon; draw(); } } }, _('Bild wählen …')),
      img ? el('button', { class: 'ghost', onclick: () => { img = null; draw(); } }, _('Entfernen')) : null);
  };
  draw();
  name.addEventListener('input', draw);
  const save = async () => {
    remoteState = h.kind === 'ssh' ? await api.remote.ssh.update({ id: h.id.slice(4), name: name.value.trim() || h.name, color }) : await api.remote.hostUpdate({ id: h.id, name: name.value.trim() || h.name, color, icon: img });
    m.close(); renderRail(); renderList();
  };
  const m = modal('project', _('Haupt-PC anpassen'),
    el('p', { class: 'hint' }, _('Name, Farbe und Bild gelten nur für die Anzeige auf diesem PC.')),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    h.kind === 'ssh' ? null : el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Bild (optional)')), preview),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    el('div', { class: 'row', style: 'margin-top:16px' }, el('button', { class: 'primary', onclick: save }, _('Speichern'))));
}

function renderHostProjects(host) {
  const box = $('#host-projects'), hs = hostStores[host];
  const projects = hs?.projects || [], groups = hs?.projectGroups || [];
  box.hidden = !projects.length && !hs?.canEditProjects;
  if (box.hidden) return;
  const cur = hostProjectFilter[host] || null;
  const pick = id => pickHostProject(host, id);
  const chip = p => el('button', { class: 'hp-chip' + (cur === p.id ? ' sel' : ''), title: p.cwd || '', onclick: () => pick(cur === p.id ? null : p.id),
    oncontextmenu: e => { e.preventDefault(); if (hs.canEditProjects) openHostProjectForm(host, p); } }, avatar(p, 'sm'), el('span', {}, p.name));
  const inGroup = p => groups.some(g => g.id === p.groupId);
  fill(box,
    el('button', { class: 'hp-chip plain' + (!cur ? ' sel' : ''), onclick: () => pick(null) }, _('Alle')),
    ...projects.filter(p => !inGroup(p)).map(chip),
    ...groups.filter(g => projects.some(p => p.groupId === g.id)).flatMap(g => [el('div', { class: 'hp-group' }, g.name), ...projects.filter(p => p.groupId === g.id).map(chip)]),
    hs.canEditProjects ? el('button', { class: 'hp-chip plain hp-add', onclick: () => openHostProjectForm(host) }, _('+ Projekt')) : null,
    hs.canEditProjects ? el('button', { class: 'hp-chip plain hp-add', onclick: () => openHostGroupForm(host) }, _('+ Gruppe')) : null);
}
// Projekt auf dem Haupt-PC anlegen/ändern (nur mit Gerätefreigabe; Ordner nur aus den freigegebenen)
function openHostProjectForm(host, pr = {}) {
  const hs = hostStores[host];
  let color = pr.color || COLORS[(hs.projects || []).length % COLORS.length];
  const name = el('input', { type: 'text', value: pr.name || '', placeholder: _('z. B. Glassbed, Website, Verein') });
  const colors = el('div', { class: 'colors' });
  const drawColors = () => colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; drawColors(); } })));
  drawColors();
  const isServer = hostInfo(host)?.kind === 'ssh';
  // Server: Pfad frei eingeben (Vorschläge aus den bekannten Ordnern), Haupt-PC: nur freigegebene Ordner
  const folder = isServer
    ? el('input', { type: 'text', value: pr.cwd || '', placeholder: _('/home/ich/projekt'), list: 'srv-folders' })
    : el('select', {}, hs.scope.limited ? null : el('option', { value: '' }, _('kein Ordner – wird pro Chat gewählt')),
      ...(hs.allowedFolders || []).map(f => el('option', { value: f, selected: f === pr.cwd }, f)));
  const folderList = isServer ? el('datalist', { id: 'srv-folders' }, ...(hs.allowedFolders || []).map(f => el('option', { value: f }))) : null;
  const mkdir = el('input', { type: 'checkbox' });
  const group = el('select', {}, el('option', { value: '' }, _('Keine Gruppe')), ...(hs.projectGroups || []).map(g => el('option', { value: g.id, selected: g.id === pr.groupId }, g.name)));
  const save = async () => {
    if (!name.value.trim()) return name.focus();
    const data = { name: name.value.trim(), color, cwd: folder.value.trim(), groupId: group.value || null, ...(isServer && mkdir.checked ? { mkdir: true } : {}) };
    const r = await api.remote.call(host, pr.id ? 'projects:update' : 'projects:add', [pr.id ? { id: pr.id, patch: data } : data]);
    if (r?.error) return toast(r.error);
    if (!r) return toast(isServer ? _('Ordner ungültig – bitte als /absoluter/pfad angeben') : _('Am Haupt-PC nicht erlaubt – Freigabe „Projekte anlegen“ fehlt oder Ordner nicht freigegeben'));
    hostStores[host] = r; m.close(); renderProjectHead(); renderList();
  };
  const m = modal('project', pr.id ? _('Projekt auf „{name}“ bearbeiten', { name: hostName(host) }) : _('Neues Projekt auf „{name}“', { name: hostName(host) }),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    el('label', { class: 'field' }, el('span', {}, isServer ? _('Projektordner auf dem Server') : _('Projektordner auf dem Haupt-PC')), folder, folderList),
    isServer ? el('label', { class: 'row', style: 'gap:8px' }, mkdir, _('Ordner auf dem Server anlegen, falls er fehlt')) : null,
    (hs.projectGroups || []).length ? el('label', { class: 'field' }, el('span', {}, _('Gruppe')), group) : null,
    el('div', { class: 'row', style: 'margin-top:16px' }, el('button', { class: 'primary', onclick: save }, pr.id ? _('Speichern') : _('Projekt anlegen')),
      pr.id && hs.canRemoveProjects ? el('button', { class: 'ghost danger', style: 'margin-left:auto', onclick: async () => {
        if (!(await ask(_('Projekt „{name}“ aus der Liste entfernen? Der Ordner auf dem Server bleibt erhalten.', { name: pr.name }), _('Entfernen')))) return;
        const r = await api.remote.call(host, 'projects:remove', [{ id: pr.id }]);
        if (r && !r.error) { hostStores[host] = r; if (hostProjectFilter[host] === pr.id) delete hostProjectFilter[host]; m.close(); renderProjectHead(); renderList(); }
      } }, _('Projekt entfernen')) : null));
  name.focus();
}
function openHostGroupForm(host) {
  let color = '#64748B';
  const name = el('input', { type: 'text', placeholder: _('z. B. Kunden, Privat, Archiv') });
  const colors = el('div', { class: 'colors' });
  const drawColors = () => colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; drawColors(); } })));
  drawColors();
  const m = modal('project', _('Neue Gruppe auf „{name}“', { name: hostName(host) }),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    el('div', { class: 'row', style: 'margin-top:16px' }, el('button', { class: 'primary', onclick: async () => {
      if (!name.value.trim()) return name.focus();
      const r = await api.remote.call(host, 'projects:groupAdd', [{ name: name.value.trim(), color }]);
      if (!r || r.error) return toast(_('Am Haupt-PC nicht erlaubt – Freigabe „Projekte anlegen“ fehlt'));
      hostStores[host] = r; m.close(); renderProjectHead();
    } }, _('Gruppe anlegen'))));
  name.focus();
}

async function onRailDrop(e, targetId) {
  const chatId = e.dataTransfer.getData('text/chat');
  if (chatId) return moveChatToProject(chatId, targetId);
  const pid = e.dataTransfer.getData('text/project');
  if (pid && pid !== targetId) {
    // auf ein Projekt gezogen: in dessen Ordner (bzw. aus dem Ordner heraus) und davor einreihen
    const target = project(targetId), moved = project(pid);
    if (target && moved && (target.groupId || null) !== (moved.groupId || null)) { const r = await api.projects.update(pid, { groupId: target.groupId || null }); if (r?.rejected) return toast(r.rejected); store = r; }
    const ids = store.projects.map(x => x.id).filter(x => x !== pid);
    ids.splice(ids.indexOf(targetId), 0, pid);
    store = await api.projects.reorder(ids);
    renderRail();
  }
}
const LS_MIRROR_PROJECTS = 'swapline.mirrorProjects.v1';
const mirrorProjects = (() => { try { return JSON.parse(localStorage.getItem(LS_MIRROR_PROJECTS)) || {}; } catch { return {}; } })();
function moveChatToProject(chatId, projectId) {
  const t = tabs.find(x => x.id === chatId);
  if (!t) return;
  t.projectId = projectId === 'all' ? null : projectId;
  if (t.mirror) { // gespiegelte Chats werden nicht gespeichert – ihre Projekt-Zuordnung schon
    if (t.projectId) mirrorProjects[t.host + '|' + t.hostTab] = t.projectId; else delete mirrorProjects[t.host + '|' + t.hostTab];
    try { localStorage.setItem(LS_MIRROR_PROJECTS, JSON.stringify(mirrorProjects)); } catch {}
  }
  saveTabs(); renderRail(); renderList();
  toast(projectId === 'all' ? _('Chat ist jetzt ohne Projekt') : _('Chat verschoben nach „{name}“', { name: project(projectId).name }));
}

function openProjectForm(pr = {}, done = null) { // done(id): nach dem Speichern
  let color = pr.color || COLORS[(store.projects || []).length % COLORS.length];
  let cwd = pr.cwd || '';
  const name = el('input', { type: 'text', value: pr.name || '', placeholder: _('z. B. Glassbed, Website, Verein') });
  const groupSel = el('select', {}, el('option', { value: '' }, _('Keine Gruppe')), ...(store.projectGroups || []).map(g => el('option', { value: g.id, selected: g.id === pr.groupId }, g.name)));
  const colors = el('div', { class: 'colors' });
  const drawColors = () => colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; drawColors(); } })));
  drawColors();
  const folder = el('div', { class: 'folder-row' });
  const drawFolder = () => fill(folder,
    el('span', { class: 'mono ' + (cwd ? '' : 'muted') }, cwd || _('kein Ordner – wird pro Chat gewählt')),
    el('button', { class: 'ghost', onclick: async () => { const d = await api.pickFolder(); if (d) { cwd = d; if (!name.value.trim()) name.value = baseName(d); drawFolder(); } } }, _('Wählen …')),
    cwd ? el('button', { class: 'ghost', onclick: () => { cwd = ''; drawFolder(); } }, _('Entfernen')) : null);
  drawFolder();
  // Projektbild (SVG, PNG, JPG, WebP, GIF, ICO bis 512 KB) – gewählt über den Datei-Dialog des Hauptprozesses
  let icon = pr.icon || null;
  const iconRow = el('div', { class: 'folder-row' });
  const symRow = el('div', { class: 'syms' });
  const drawIcon = () => {
    const sym = symbolOf(icon);
    if (sym) icon = symbolIcon(sym, color); // Farbe des Projekts übernehmen
    fill(symRow, Object.keys(SYMBOLS).map(k => el('button', { type: 'button', 'aria-label': _('Symbol {name}', { name: k }), 'aria-pressed': String(sym === k), html: `<svg viewBox="0 0 24 24">${SYMBOLS[k]}</svg>`, onclick: () => { icon = symbolIcon(k, color); drawIcon(); } })));
    fill(iconRow,
    avatar({ name: name.value || pr.name || '?', color, icon }, 'lg'),
    el('span', { class: 'hint', style: 'flex:1' }, sym ? _('Symbol') : icon ? _('eigenes Bild') : _('Initialen auf Farbe')),
    el('button', { class: 'ghost', onclick: async () => {
      const r = await api.projects.pickIcon();
      if (r?.error) return toast(r.error);
      if (r?.icon) { icon = r.icon; drawIcon(); }
    } }, _('Bild wählen …')),
    icon ? el('button', { class: 'ghost', onclick: () => { icon = null; drawIcon(); } }, _('Initialen')) : null);
  };
  drawIcon();
  const pinBox = el('input', { type: 'checkbox', class: 'tog', checked: pr.id ? isPinned(pr.id) : false });
  name.addEventListener('input', () => { if (!icon) drawIcon(); });
  colors.addEventListener('click', () => { if (!icon || symbolOf(icon)) setTimeout(drawIcon); });
  const save = async () => {
    if (!name.value.trim()) return name.focus();
    const data = { name: name.value.trim(), color, cwd, icon, groupId: groupSel.value || null };
    const before = new Set((store.projects || []).map(p => p.id));
    store = pr.id ? await api.projects.update(pr.id, data) : await api.projects.add(data);
    const id = pr.id || store.projects.find(p => !before.has(p.id))?.id;
    if (id && pinBox.checked !== isPinned(id)) setPinned(id, pinBox.checked);
    m.close(); renderRail(); renderList();
    if (id) done?.(id);
  };
  const m = modal('project', pr.id ? _('Projekt bearbeiten') : _('Neues Projekt'),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Bild oder Symbol')), iconRow, symRow),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Projektordner (neue Chats starten hier)')), folder),
    (store.projectGroups || []).length ? el('label', { class: 'field' }, el('span', {}, _('Gruppe')), groupSel) : null,
    el('label', { class: 'row' }, pinBox, _('Oben in der Leiste anheften')),
    el('div', { class: 'row', style: 'margin-top:16px' },
      el('button', { class: 'primary', onclick: save }, pr.id ? _('Speichern') : _('Projekt anlegen')),
      pr.id ? el('button', { class: 'ghost danger', style: 'margin-left:auto', onclick: async () => {
        const n = tabs.filter(t => t.projectId === pr.id).length;
        const kept = n === 1 ? _('Der Chat bleibt erhalten und landet unter „Allgemein“.') : _('Die {n} Chats bleiben erhalten und landen unter „Allgemein“.', { n });
        if (!(await ask(_('Projekt „{name}“ löschen?', { name: pr.name }) + (n ? '\n\n' + kept : ''), _('Löschen')))) return;
        tabs.forEach(t => { if (t.projectId === pr.id) t.projectId = null; });
        saveTabs();
        store = await api.projects.remove(pr.id); m.close(); renderRail(); renderList();
      } }, _('Projekt löschen')) : null));
  name.focus();
  name.addEventListener('keydown', e => { if (e.key === 'Enter') save(); });
}

function closeMenus() { document.querySelectorAll('.popmenu').forEach(x => x.remove()); }
document.addEventListener('mousedown', e => { if (!e.target.closest('.popmenu') && !e.target.closest('#btn-account') && !e.target.closest('#btn-menu') && !e.target.closest('#btn-add-project') && !e.target.closest('#ch-settings') && !e.target.closest('#bgbar')) closeMenus();
  if (!e.target.closest('#projects-pop') && !e.target.closest('#btn-projects') && !e.target.closest('.popmenu')) $('#projects-pop').hidden = true; });

// Menü eines Chats (⋯ in der Liste und im Chat, Rechtsklick): umbenennen, verschieben, schließen …
function openChatMenu(e, t) {
  e.preventDefault(); e.stopPropagation(); closeMenus();
  const items = [
    el('button', { class: 'pm-item', onclick: () => { closeMenus(); renameChat(t); } }, el('span', { class: 'pm-ic' }, '✎'), _('Umbenennen …')),
    el('button', { class: 'pm-item', onclick: () => { closeMenus(); openMoveChat(t); } }, el('span', { class: 'pm-ic' }, '📁'), _('In Projekt verschieben …')),
  ];
  items.push(el('div', { class: 'pm-sep' }), el('button', { class: 'pm-item', onclick: () => { closeMenus(); openBeside(t.id); } }, el('span', { class: 'pm-ic' }, '◫'), _('Daneben öffnen')));
  if (!t.host && t.sessionId && remoteState?.host?.devices.length) items.push(el('button', { class: 'pm-item', onclick: () => { closeMenus(); openShareChat(t); } }, el('span', { class: 'pm-ic' }, '🖥'), _('Für Gerät freigeben …')));
  items.push(el('button', { class: 'pm-item', onclick: () => { closeMenus(); pickChatIcon(t); } }, el('span', { class: 'pm-ic' }, '🖼'), _('Bild für den Chat wählen …')));
  if (chatIcon(t)) items.push(el('button', { class: 'pm-item', onclick: () => { closeMenus(); removeChatIcon(t); } }, el('span', { class: 'pm-ic' }, '⌫'), _('Bild entfernen')));
  items.push(el('button', { class: 'pm-item danger', onclick: () => { closeMenus(); closeTab(t.id); } }, el('span', { class: 'pm-ic' }, '×'), _('Chat schließen')));
  const b = e.type === 'click' ? e.currentTarget.getBoundingClientRect() : null; // Knopf ⋯ (auch per Tastatur) oder Mauszeiger
  const menu = el('div', { class: 'popmenu chat-actions' }, ...items);
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(b ? b.right - r.width : e.clientX, window.innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(b ? b.bottom + 4 : e.clientY, window.innerHeight - r.height - 8)) + 'px';
}
// Chat in ein anderes Projekt legen: Projekte nach Gruppen, mit Suche
function openMoveChat(t) {
  const q = el('input', { type: 'search', placeholder: _('Projekt oder Gruppe') }), box = el('div', { class: 'move-list' });
  const go = id => { m.close(); moveChatToProject(t.id, id); if (page === 'chat') renderTop(); };
  const row = (id, av, name) => { const on = (t.projectId || 'all') === id; return el('button', { class: 'pm-item' + (on ? ' sel' : ''), 'aria-pressed': String(on), onclick: () => go(id) }, el('span', { class: 'pm-av' }, av), el('span', { class: 'grow' }, name), on ? el('span', { class: 'pm-check' }, '✓') : null); };
  const draw = () => {
    const s = q.value.trim().toLowerCase(), hit = (store.projects || []).filter(p => (p.name + ' ' + groupName(p)).toLowerCase().includes(s));
    const known = new Set((store.projectGroups || []).map(g => g.id)), loose = hit.filter(p => !known.has(p.groupId));
    fill(box, !s ? row('all', el('div', { class: 'avatar sm globe' }, icon(GLOBE)), _('Allgemein (ohne Projekt)')) : null,
      (store.projectGroups || []).flatMap(g => { const ps = hit.filter(p => p.groupId === g.id); return ps.length ? [el('div', { class: 'pm-title' }, g.name), ...ps.map(p => row(p.id, avatar(p, 'sm'), p.name))] : []; }),
      loose.length && loose.length < hit.length ? el('div', { class: 'pm-title' }, _('Ohne Gruppe')) : null, loose.map(p => row(p.id, avatar(p, 'sm'), p.name)),
      !hit.length ? el('p', { class: 'hint' }, _('Kein Projekt gefunden')) : null);
  };
  q.oninput = draw;
  q.onkeydown = e => { if (e.key === 'Enter' && q.value.trim()) { const b = box.querySelector('.pm-item'); if (b) b.click(); } };
  const m = modal('move-chat', _('„{name}“ verschieben', { name: t.title || _('Neuer Chat') }), el('label', { class: 'field' }, q), box,
    el('div', { class: 'row', style: 'margin-top:12px' }, el('button', { class: 'ghost', onclick: () => openProjectForm({}, go) }, _('Neues Projekt …'))));
  draw(); q.focus();
}

// Statuszeile eines Kontos – unterscheidet „Claude Code fehlt“ von „nicht angemeldet“
function stateText(st, long = false) {
  if (!st) return _('wird geprüft …');
  if (st.claudeMissing) return _('Claude Code nicht gefunden');
  if (st.ollama) return !st.ollama.running ? _('Ollama läuft nicht') : !st.ollama.models ? _('Kein passendes Modell in Ollama') : st.ollama.models === 1 ? _('Bereit · 1 Modell') : _('Bereit · {n} Modelle', { n: st.ollama.models });
  if (st.loggedIn) return [st.email, planLabel(st), long ? st.orgName : null].filter(Boolean).join(' · ');
  return _('Nicht angemeldet');
}
const badgeClass = st => 'badge ' + (st ? (st.loggedIn ? 'on' : 'off') : '');
function planLabel(st) {
  const map = { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' };
  return st.subscriptionType ? (map[st.subscriptionType] || st.subscriptionType) : (st.authMethod === 'console' ? 'API' : '');
}

async function refreshStatus(id) {
  const ids = id ? [id] : store.profiles.map(p => p.id);
  await Promise.all(ids.map(async pid => { status[pid] = await api.profiles.status(pid); }));
  if (Object.values(status).some(s => s?.claudeMissing)) toast(_('Claude Code nicht gefunden – siehe Einstellungen'));
  renderRail();
  if ($('.modal.accounts')) renderAccountsList();
}

// Konto links wählen: wird aktives Konto UND der offene Chat schreibt ab jetzt über dieses Konto weiter
async function switchProfile(id) {
  store = await api.profiles.setActive(id);
  historyCache = {};
  const st = status[id];
  const t = currentTab();
  if (t && !t.host && t.profileId !== id && (t.sessionId || t.running) && otherProvider(t, id)) { // der Chat bleibt beim bisherigen Konto
    setPage('home');
    toast(_('Konto: {name}', { name: profile(id).name }) + ' – ' + _('bitte einen neuen Chat öffnen'));
  } else if (t && !t.host && t.profileId !== id) {
    // Übertragung abgelehnt -> aktives Konto bleibt das des Chats
    if ((await moveTabToProfile(t, id)) === false) store = await api.profiles.setActive(t.profileId);
  } else if (st && !st.loggedIn) toast(st.claudeMissing || st.ollama ? stateText(st) : _('„{name}“ ist nicht angemeldet', { name: profile(id).name }));
  else toast(_('Konto: {name}', { name: profile(id).name }));
  renderRail(); renderList(); renderUsage();
}

// Chat auf ein anderes Konto umziehen (Verlauf wird mitgenommen und mit --resume fortgesetzt)
async function moveTabToProfile(t, to) {
  if (t.profileId === to) return;
  if (t.mirror || (t.host && t.sessionId)) { toast(_('Bei Chats eines Haupt-PCs lässt sich das Konto nur vor der ersten Nachricht wechseln')); return false; }
  const other = otherProvider(t, to);
  if (other && (t.sessionId || t.running)) { toast(_('Chats lassen sich nicht zwischen Claude und Ollama übertragen – bitte einen neuen Chat öffnen')); return false; }
  if (t.running) {
    t.pendingProfile = to;
    toast(_('Wechsel zu „{name}“ nach dieser Antwort', { name: profile(to).name }));
    rerenderTab(t);
    return;
  }
  t.pendingProfile = null;
  if (t.sessionId) {
    if (!(await ask(_('Chat in Konto „{name}“ übertragen?', { name: profile(to).name }) + '\n\n' + _('Der gesamte Verlauf inkl. Dateiinhalten und Befehlsausgaben wird in Konto „{name}“ kopiert. Im bisherigen Konto bleibt eine Sicherung, die nicht mehr im Verlauf erscheint.', { name: profile(to).name })
      + '\n\n' + _('Nicht zwischen Firmen- und Privatkonten übertragen.'), _('Übertragen'), false))) { toast(_('Übertragung abgebrochen – der Chat bleibt im bisherigen Konto')); rerenderTab(t); return false; }
    if (t.running) return moveTabToProfile(t, to); // inzwischen läuft eine Antwort: danach wechseln
    const r = await api.session.moveProfile({ tabId: t.id, sessionId: t.sessionId, cwd: t.cwd, fromProfileId: t.profileId, toProfileId: to });
    if (r?.conflict || r?.error) { // nichts überschrieben: der Chat bleibt, wo er ist
      toast(r.conflict ? _('Im Konto „{name}“ liegt schon ein anderer Stand dieses Chats. Nichts wurde überschrieben, der Chat bleibt im bisherigen Konto.', { name: profile(to).name }) : _('Übertragung fehlgeschlagen – der Chat bleibt im bisherigen Konto'), null, 8000);
      rerenderTab(t); return false;
    }
    if (r?.newer) { t.items = []; t.loaded = false; } // dort lag schon ein neuerer Stand: den anzeigen
    if (!r?.ok) { toast(_('Verlauf konnte nicht übernommen werden – der Chat startet neu')); t.sessionId = null; }
  }
  const st = status[pkey(t.host, to)];
  await changeTab({ profileId: to, ...(other ? { model: '', effort: '' } : {}) }, _('Weiter mit Konto „{name}“', { name: hostProfiles(t.host).find(p => p.id === to)?.name || '?' }) + (st?.email ? ' (' + st.email + ')' : '') + (st && !st.loggedIn ? ' – ' + (st.ollama ? stateText(st) : _('nicht angemeldet!')) : ''), t);
  historyCache = {};
  if (!t.loaded && t.id === activeTabId) await openTab(t.id, false);
}

// ---------- Modelle & Aufwand ----------
const modelInfo = {}; // profileId -> { models, effortLevel, ... }
const EFFORT_LABEL = { low: N_('Niedrig'), medium: N_('Mittel'), high: N_('Hoch'), xhigh: N_('Sehr hoch'), max: N_('Maximum') };
const effortName = l => (EFFORT_LABEL[l] ? _(EFFORT_LABEL[l]) : l);
async function loadModels(pid, refresh = false, host = null) {
  const k = pkey(host, pid);
  if (modelInfo[k] && !refresh && !isOllama(hostProfiles(host).find(p => p.id === pid))) return modelInfo[k]; // Ollama: Modelle immer frisch
  const info = await tapi(host).profiles.models(pid, refresh);
  if (info?.models?.length) modelInfo[k] = info; // leere Antwort nicht merken
  return info;
}
function modelEntry(pid, value) {
  const list = modelInfo[pid]?.models || [];
  return list.find(m => m.value === (value || 'default'));
}
// Neuere Claude-Code-Versionen beschreiben den Standard als „Use the default model (currently Opus 5.6)“
const shortModel = m => (/\(currently ([^()]+)\)/.exec(m?.description || '')?.[1] || m?.description?.split('·')[0] || m?.displayName || '').trim();
function defaultModelName(pid) {
  const d = modelEntry(pid, 'default');
  const settingsModel = modelInfo[pid]?.settingsModel;
  if (settingsModel) return modelEntry(pid, settingsModel)?.displayName || settingsModel;
  return d ? shortModel(d) : '';
}
function effortLevelsFor(pid, model) {
  const m = modelEntry(pid, model);
  if (!m) return ['low', 'medium', 'high', 'xhigh', 'max'];
  return m.supportsEffort ? (m.supportedEffortLevels || []) : [];
}
// ---------- Chat-Einstellungen: ein Knopf oben rechts, Menü wie beim Konto ----------
const MODES = [
  { value: 'default', label: N_('Nachfragen'), desc: N_('Claude fragt vor Befehlen und Änderungen') },
  { value: 'acceptEdits', label: N_('Änderungen erlauben'), desc: N_('Dateien ändern ohne Rückfrage, Befehle mit') },
  { value: 'plan', label: N_('Nur planen'), desc: N_('Claude liest und plant, ändert nichts') },
  { value: 'bypassPermissions', label: N_('⚠ Alles erlauben'), desc: N_('keine Rückfragen (--dangerously-skip-permissions)') },
];
function modelLabel(t) {
  const m = t.model && modelEntry(tk(t), t.model);
  if (!t.model || (!m && isOllama(profileOf(t)) && modelInfo[tk(t)])) return defaultModelName(tk(t)) || _('Standard'); // in Ollama gelöscht: es antwortet der Standard
  return m?.displayName || t.model;
}
function effortLabel(t) {
  if (isOllama(profileOf(t))) return '';
  if (!effortLevelsFor(tk(t), t.model).length) return '';
  if (t.effort) return effortName(t.effort);
  const d = modelInfo[tk(t)]?.effortLevel;
  return d ? effortName(d) : 'Auto';
}
function renderChatChip(t) {
  const p = profileOf(t);
  const bypass = t.permissionMode === 'bypassPermissions';
  const eff = effortLabel(t);
  const chip = $('#ch-settings');
  chip.classList.toggle('risk', bypass);
  chip.replaceChildren(
    avatar(p, 'sm'),
    el('span', { class: 'cc-text' },
      el('b', {}, p?.name || '?'), el('span', { class: 'cc-sep' }, '·'), modelLabel(t),
      eff ? [el('span', { class: 'cc-sep' }, '·'), eff] : null,
      bypass ? [el('span', { class: 'cc-sep' }, '·'), el('span', { class: 'cc-warn' }, _('⚠ Alles erlaubt'))] : null),
    icon('<path d="m6 9 6 6 6-6"/>'));
  const mode = MODES.find(m => m.value === (t.permissionMode || 'default'));
  const email = status[tk(t)]?.email;
  const std = ' (' + _('Standard') + ')';
  chip.title = [
    _('Konto: {name}', { name: p?.name || '?' }) + (email ? ' (' + email + ')' : ''),
    _('Modell: {m}', { m: modelLabel(t) }) + (t.model ? '' : std),
    _('Aufwand: {e}', { e: eff || '–' }) + (t.effort ? '' : std),
    _('Berechtigungen: {m}', { m: mode ? _(mode.label) : '' }),
  ].join('\n');
}

let showAllModels = false;
function openChatSettingsMenu() {
  const t = currentTab(); if (!t) return;
  closeMenus();
  const chip = $('#ch-settings');
  const r = chip.getBoundingClientRect();
  const done = () => closeMenus();
  const check = on => (on ? el('span', { class: 'pm-check' }, '✓') : null);

  // Konto
  const items = [el('div', { class: 'pm-title' }, _('Konto für diesen Chat'))];
  for (const p of hostProfiles(t.host)) {
    const st = status[pkey(t.host, p.id)];
    items.push(el('button', { class: 'pm-item' + (p.id === t.profileId ? ' sel' : ''), onclick: async () => {
      done();
      await moveTabToProfile(t, p.id);
      if (!t.host) store = await api.profiles.setActive(t.profileId);
      renderRail(); renderList(); renderUsage();
    } },
      el('span', { class: 'pm-av' }, avatar(p, 'sm'), el('span', { class: 'badge ' + (st ? (st.loggedIn ? 'on' : 'off') : '') })),
      el('span', { class: 'pm-text' }, el('b', {}, p.name), el('small', {}, stateText(st))),
      check(p.id === t.profileId)));
  }

  // Modell (die wichtigsten zuerst, ältere hinter "Weitere")
  items.push(el('div', { class: 'pm-sep' }), el('div', { class: 'pm-title' }, _('Modell')));
  const known = (modelInfo[tk(t)]?.models || []).filter(m => m.value !== 'default');
  const ollama = isOllama(profileOf(t));
  const list = known.length || ollama ? known : FALLBACK_MODELS.map(([value, displayName]) => ({ value, displayName }));
  const def = modelEntry(tk(t), 'default');
  const setModel = (value, label) => {
    done();
    const patch = { model: value };
    if (t.effort && !effortLevelsFor(tk(t), value).includes(t.effort)) patch.effort = '';
    if (ollama && !t.host) localStorage.setItem(LS_OLLAMA_MODEL, value);
    changeTab(patch, _('Modell: {m}', { m: label }));
  };
  items.push(el('button', { class: 'pm-item' + (!t.model ? ' sel' : ''), onclick: () => setModel('', _('Standard') + ' · ' + (defaultModelName(tk(t)) || '')) },
    el('span', { class: 'pm-text' }, el('b', {}, _('Standard') + ' · ' + (defaultModelName(tk(t)) || _('laut Konto'))), el('small', {}, def?.description || _('Empfehlung von Claude für dieses Konto'))),
    check(!t.model)));
  const main = list.slice(0, 4), more = list.slice(4);
  const modelItem = m => el('button', { class: 'pm-item' + (t.model === m.value ? ' sel' : ''), onclick: () => setModel(m.value, m.displayName) },
    el('span', { class: 'pm-text' }, el('b', {}, m.displayName), m.description ? el('small', {}, m.description) : null), check(t.model === m.value));
  main.forEach(m => items.push(modelItem(m)));
  if (more.length) {
    if (showAllModels || more.some(m => m.value === t.model)) more.forEach(m => items.push(modelItem(m)));
    else items.push(el('button', { class: 'pm-more', onclick: e => { e.stopPropagation(); showAllModels = true; openChatSettingsMenu(); } }, _('Weitere Modelle ({n}) …', { n: more.length })));
  }
  const st0 = status[tk(t)];
  if (!known.length) items.push(el('div', { class: 'pm-note' }, ollama && st0 && !st0.loggedIn ? stateText(st0) : _('Modelle werden geladen …')));

  // Aufwand als Segment-Leiste
  const levels = ollama ? [] : effortLevelsFor(tk(t), t.model);
  const defEff = modelInfo[tk(t)]?.effortLevel;
  const defEffName = defEff ? effortName(defEff) : _('automatisch');
  items.push(el('div', { class: 'pm-sep' }), el('div', { class: 'pm-title' }, _('Aufwand')));
  if (levels.length) {
    const seg = el('div', { class: 'pm-seg' },
      el('button', { class: !t.effort ? 'sel' : '', title: _('Standard: {e}', { e: defEffName }), onclick: () => { done(); changeTab({ effort: '' }, _('Aufwand: Standard ({e})', { e: defEffName })); } }, _('Standard')),
      ...levels.map(l => el('button', { class: t.effort === l ? 'sel' : '', onclick: () => { done(); changeTab({ effort: l }, _('Aufwand: {e}', { e: effortName(l) })); } }, effortName(l))));
    items.push(seg, el('div', { class: 'pm-note' }, _('Standard für dieses Konto: {e}', { e: defEff ? effortName(defEff) : _('automatisch (Claude entscheidet)') })));
  } else items.push(el('div', { class: 'pm-note' }, _('Dieses Modell hat keine Aufwandsstufen.')));

  // Berechtigungen
  items.push(el('div', { class: 'pm-sep' }), el('div', { class: 'pm-title' }, _('Berechtigungen')));
  for (const m of MODES) {
    const on = (t.permissionMode || 'default') === m.value;
    items.push(el('button', { class: 'pm-item' + (on ? ' sel' : '') + (m.value === 'bypassPermissions' ? ' risk' : ''), onclick: async () => {
      done();
      if (on) return;
      // Warnung und Bestätigung kommen als nativer Dialog aus dem Hauptprozess
      if (m.value === 'bypassPermissions' && !(await tapi(t).session.confirmBypass(t.id))) return;
      changeTab({ permissionMode: m.value }, m.value === 'bypassPermissions' ? _('⚠ Alles erlauben: keine Rückfragen mehr (--dangerously-skip-permissions)') : _('Berechtigungen: {m}', { m: _(m.label) }));
    } }, el('span', { class: 'pm-text' }, el('b', {}, _(m.label)), el('small', {}, _(m.desc))), check(on)));
  }

  // Sonstiges
  if (!t.host) items.push(el('div', { class: 'pm-sep' }),
    el('button', { class: 'pm-item', onclick: () => { done(); api.profiles.openTerminal(t.profileId, t.cwd); } }, el('span', { class: 'pm-ic' }, '›_'), _('Im Terminal öffnen')),
    t.cwd ? el('button', { class: 'pm-item', onclick: () => { done(); api.openPath(t.cwd); } }, el('span', { class: 'pm-ic' }, '📁'), _('Ordner im Explorer öffnen')) : null);

  const menu = el('div', { class: 'popmenu chat-menu', id: 'chat-menu', style: `top:${r.bottom + 8}px; right:${Math.max(8, window.innerWidth - r.right)}px` }, ...items);
  document.body.append(menu);
  chip.classList.add('open');
  // Ollama: inzwischen geladene Modelle nachtragen
  if (ollama) { const was = JSON.stringify(known); loadModels(t.profileId, false, t.host).then(i => { if (document.body.contains(menu) && i?.models?.length && JSON.stringify(i.models.filter(m => m.value !== 'default')) !== was) openChatSettingsMenu(); }); }
  new MutationObserver((_, obs) => { if (!document.body.contains(menu)) { chip.classList.remove('open'); obs.disconnect(); } }).observe(document.body, { childList: true });
}

// ---------- Seitenleiste ----------
let searchState = { key: '', loading: false, results: [] };
// Suchbegriff im Ausschnitt hervorheben (als Text-Knoten, kein HTML)
function highlight(text, q) {
  const out = el('span');
  const lower = (text || '').toLowerCase();
  let i = 0, j;
  while ((j = lower.indexOf(q, i)) >= 0) { out.append(text.slice(i, j), el('mark', {}, text.slice(j, j + q.length))); i = j + q.length; }
  out.append(text.slice(i));
  return out;
}
let publishTimer = null, lastPublished = '';
function publishTabs() {
  clearTimeout(publishTimer);
  publishTimer = setTimeout(() => {
    const list = tabs.filter(t => !t.host && !t.deviceChat).map(t => ({ id: t.id, title: t.title, profileId: t.profileId, cwd: t.cwd, sessionId: t.sessionId, model: t.model, effort: t.effort, permissionMode: t.permissionMode, running: !!(t.running || bgRunning(t)), updated: t.updated, preview: t.preview, projectId: t.projectId || null }));
    const json = JSON.stringify(list);
    if (json === lastPublished) return;
    lastPublished = json;
    api.remote.publishTabs(list);
  }, 400);
}
let searchTimer = null;
// Chatliste: erst was wartet, dann was arbeitet, dann fertige Chats (ältere hinter „weitere anzeigen“)
let chatFilter = 'alle', looseOnly = false; // looseOnly: nur Chats ohne Projekt (Karte „Ohne Projekt“)
const DONE_STEP = 25;
let doneMax = DONE_STEP;
const listView = () => (uiGet('listView') === 'ordner' ? 'ordner' : 'liste');
const inList = t => tabInProject(t, activeProjectId()) && (!looseOnly || (!t.projectId && !t.host));
const CHAT_FILTERS = { alle: () => true, wartet: waits, arbeitet: t => works(t) && !waits(t), neu: t => !!t.unread };
function renderChips() {
  const all = tabs.filter(inList), names = { alle: _('Alle'), wartet: _('Wartet'), arbeitet: _('Arbeitet'), neu: _('Neu') };
  fill($('#chips'), Object.keys(CHAT_FILTERS).map(k => el('button', { 'aria-pressed': String(view === 'chats' && chatFilter === k), onclick: () => { view = 'chats'; chatFilter = k; doneMax = DONE_STEP; setSeg(); renderList(); } }, names[k], el('span', { class: 'n' }, String(all.filter(CHAT_FILTERS[k]).length)))));
}
const DOTS = '<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>';
function chatItem(t) {
  const p = profileOf(t), pr = project(t.projectId), hp = t.host ? hostStores[t.host]?.projects?.find(x => (t.hostProjectId ? t.hostProjectId === x.id : x.cwd && within(t.cwd, x.cwd))) : null;
  const inAll = activeProjectId() === 'all';
  const where = [t.host ? el('span', { class: 'host-tag' }, '🖥 ' + hostName(t.host)) : t.deviceChat ? el('span', { class: 'host-tag' }, '📱 ' + t.deviceChat) : null,
    hp ? hp.name : pr && inAll ? pr.name + (groupName(pr) ? ', ' + groupName(pr) : '') : !pr && !t.host && !t.deviceChat ? baseName(t.cwd) : null].filter(Boolean);
  return el('div', { class: 'item chat' + (page === 'chat' && t.id === activeTabId ? ' active' : t.id === activeTabId ? ' active last' : shownInPane(t.id) ? ' active-other' : '') + (t.unread ? ' fresh' : ''), role: 'button', tabindex: '0', onclick: () => openTab(t.id),
    onkeydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) openTab(t.id); },
    oncontextmenu: e => openChatMenu(e, t), draggable: 'true', ondragstart: e => e.dataTransfer.setData('text/chat', t.id),
    title: (t.preview ? t.preview.slice(0, 200) + '\n\n' : '') + _('Konto: {name}', { name: p?.name || '?' }) + (pr ? '\n' + _('Projekt: {name}', { name: pr.name }) : '') + '\n' + _('⋯ oder auf ein Projekt ziehen zum Verschieben') },
  tabAvatar(t),
  el('span', { class: 'title' }, t.title || _('Neuer Chat')),
  el('span', { class: 'where' }, where.flatMap((w, i) => (i ? [' · ', w] : [w]))),
  el('span', { class: 'end' }, t.running && !waits(t) ? el('span', { class: 'busy', title: _('arbeitet …') }) : bgRunning(t) ? el('span', { class: 'busy bg', title: _('Hintergrund-Aufgabe läuft …') }) : t.unread ? el('span', { class: 'unread' }, _('Neu')) : null,
    el('span', { class: 'time' }, fmtTime(t.updated))),
  el('button', { class: 'dots', title: _('Umbenennen, verschieben …'), 'aria-label': _('Umbenennen, verschieben …'), onclick: e => openChatMenu(e, t) }, icon(DOTS)),
  el('button', { class: 'close', title: _('Chat schließen'), onclick: e => { e.stopPropagation(); closeTab(t.id); } }, icon(ICONS.x)));
}
// Ordneransicht: eine Karte je Projekt bzw. Gerät
function folderNodes(items) {
  const cards = [], add = (key, av, name, sub, open, ts) => { if (ts.length) cards.push({ av, name, sub, open, ts, w: ts.filter(waits).length, a: ts.filter(t => works(t) && !waits(t)).length, n: ts.filter(t => t.unread).length }); };
  for (const p of store.projects || []) add(p.id, avatar(p), p.name, groupName(p), () => showProject(p.id), items.filter(t => t.projectId === p.id));
  for (const h of new Set(items.filter(t => t.host && !t.projectId).map(t => t.host))) add(h, hostAvatar(hostInfo(h) || { name: hostName(h) }), hostName(h), '', () => showHost(h), items.filter(t => t.host === h && !t.projectId));
  add('', el('div', { class: 'avatar loose' }, icon(ICONS.chat)), _('Ohne Projekt'), '', () => { looseOnly = true; renderList(); }, items.filter(t => !t.projectId && !t.host));
  cards.sort((x, y) => (y.w > 0) - (x.w > 0) || (y.a > 0) - (x.a > 0) || (y.n > 0) - (x.n > 0) || Math.max(...y.ts.map(t => t.updated || 0)) - Math.max(...x.ts.map(t => t.updated || 0)));
  return el('div', { class: 'fos' }, cards.map(c => el('button', { class: 'fo', onclick: c.open }, el('span', { class: 'ft' }, c.av, c.a ? el('span', { class: 'spinner sm' }) : null), el('b', {}, c.name), el('small', {}, c.sub),
    el('small', { class: c.w ? 'warn' : c.n && !c.a ? 'new' : '' }, c.w ? _('{n} wartet', { n: c.w }) : c.a ? _('{n} arbeitet', { n: c.a }) : c.n ? _('{n} neu', { n: c.n }) : c.ts.length === 1 ? _('1 Chat') : _('{n} Chats', { n: c.ts.length })))));
}
function chatNodes(q, match) {
  const pid = activeProjectId();
  // Suche: Titel, Projekt, Gruppe, Ordner, Vorschau und der Text der Nachrichten offener Chats
  const inMessages = t => q && t.items.some(it => (it.kind === 'me' || it.kind === 'ai') && (it.text || '').toLowerCase().includes(q));
  const items = tabs.filter(t => inList(t) && CHAT_FILTERS[chatFilter](t) && (match(t.title, t.cwd, t.preview, project(t.projectId)?.name, groupName(project(t.projectId))) || inMessages(t))).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  let nodes = [];
  if (!items.length) nodes = [el('div', { class: 'list-empty' }, q ? _('Keine Treffer in offenen Chats.') : chatFilter !== 'alle' ? _('Hier ist gerade nichts.') : pid === 'all' ? _('Noch keine Chats. Starte oben rechts einen neuen Chat.') : _('Noch keine Chats in diesem Projekt.'))];
  else if (pid === 'all' && !looseOnly && listView() === 'ordner') nodes = [folderNodes(items)];
  else {
    const w = items.filter(waits), a = items.filter(t => works(t) && !waits(t)), done = items.filter(t => !works(t) && !waits(t));
    const part = (title, list, cls = '') => (list.length ? [el('div', { class: 'list-section ' + cls }, title), el('div', { class: 'box' }, list.map(chatItem))] : []);
    nodes = [...part(_('Wartet auf dich'), w, 'warn'), ...part(_('Arbeitet'), a), ...(w.length || a.length ? part(_('Fertig'), done.slice(0, doneMax)) : [el('div', { class: 'box' }, done.slice(0, doneMax).map(chatItem))])];
    if (done.length > doneMax) nodes.push(el('button', { class: 'more', onclick: () => { doneMax += 100; renderList(); } }, _('{n} weitere anzeigen', { n: done.length - doneMax })));
  }
  if (q.length >= 2) nodes.push(el('button', { class: 'search-all', onclick: () => { view = 'history'; setSeg(); renderList(); } }, '🔎 ' + _('„{q}“ in allen Sitzungen suchen', { q })));
  return nodes;
}
function renderList() {
  publishTabs();
  const q = $('#search').value.trim().toLowerCase();
  const list = $('#list');
  const match = (...s) => !q || s.some(x => (x || '').toLowerCase().includes(q));
  let nodes = [];

  if (view === 'chats') nodes = chatNodes(q, match);
  renderChips();

  if (view === 'favorites') {
    nodes = store.favorites.filter(f => match(f.name, f.path)).map(f =>
      el('div', { class: 'item', onclick: () => newChat(f.path), title: _('Neuen Chat in diesem Ordner starten') },
        el('div', { class: 'folder-ic' }, icon(ICONS.folder)),
        el('div', { class: 'meta' }, el('div', { class: 'title' }, f.name), el('div', { class: 'sub mono' }, f.path)),
        el('button', { class: 'close', title: _('Favorit entfernen'), onclick: async e => { e.stopPropagation(); store = await api.favorites.remove(f.path); renderList(); } }, icon(ICONS.x))));
    nodes.push(el('div', { style: 'padding:10px' }, el('button', { class: 'ghost', style: 'width:100%', onclick: async () => { store = await api.favorites.add(); renderList(); } }, _('+ Ordner hinzufügen'))));
  }

  if (view === 'history') {
    const hv = hostOfView(activeProjectId());
    const pid = hv ? 'host:' + hv : store.activeProfileId; // Cache-Schlüssel; beim Haupt-PC: Verlauf aller freigegebenen Konten
    const pr = project(activeProjectId());
    const inProject = h => (hv ? inHostProject(hv, h.cwd) : !pr?.cwd || (h.cwd || '').toLowerCase().startsWith(pr.cwd.toLowerCase()));
    // Volltextsuche (ab 2 Zeichen): durchsucht die Nachrichten aller Sitzungen des Kontos im Hauptprozess
    if (q.length >= 2) {
      const key = pid + '|' + q;
      if (searchState.key !== key) {
        searchState = { key, loading: true, results: [] };
        const s0 = searchState;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(async () => { const r = hv ? await hostHistory(hv, 'search', q) : await api.history.search(pid, q); if (searchState === s0) { s0.results = r; s0.loading = false; if (view === 'history') renderList(); } }, 250);
      }
      if (searchState.loading) { list.replaceChildren(el('div', { class: 'list-empty' }, _('Durchsuche alle Sitzungen …'))); return; }
      const hits = searchState.results.filter(inProject);
      nodes = hits.map(h => el('div', { class: 'item search-hit', onclick: () => resumeFromHistory(h), title: h.cwd },
        el('div', { class: 'folder-ic' }, icon(ICONS.clock)),
        el('div', { class: 'meta' },
          el('div', { class: 'row1' }, el('span', { class: 'title' }, sessionTitle(h)), el('span', { class: 'time' }, fmtTime(h.when || h.mtime))),
          el('div', { class: 'snippet' }, highlight(h.snippet, q)),
          el('div', { class: 'sub mono' }, (h.hits === 1 ? _('1 Treffer') : _('{n} Treffer', { n: h.hits })) + ' · ' + baseName(h.cwd)))));
      if (!nodes.length) nodes = [el('div', { class: 'list-empty' }, _('Keine Nachricht mit „{q}“ gefunden.', { q }))];
      list.replaceChildren(...nodes);
      renderRail();
      return;
    }
    if (!historyCache[pid]) {
      list.replaceChildren(el('div', { class: 'list-empty' }, _('Verlauf wird geladen …')));
      (hv ? hostHistory(hv, 'list') : api.history.list(pid)).then(h => { historyCache[pid] = h; if (view === 'history') renderList(); });
      return;
    }
    const items = historyCache[pid].filter(h => inProject(h) && match(sessionTitle(h), h.title, h.cwd));
    let lastGroup = '';
    for (const h of items) {
      const g = groupLabel(h.mtime);
      if (g !== lastGroup) { nodes.push(el('div', { class: 'list-section' }, g)); lastGroup = g; }
      nodes.push(el('div', { class: 'item', onclick: () => resumeFromHistory(h), title: h.cwd },
        el('div', { class: 'folder-ic' }, icon(ICONS.clock)),
        el('div', { class: 'meta' },
          el('div', { class: 'row1' }, el('span', { class: 'title' }, sessionTitle(h)), el('span', { class: 'time' }, fmtTime(h.mtime))),
          el('div', { class: 'sub mono' }, isLive(h) ? el('span', { class: 'live' }, '● ' + _('läuft gerade') + ' · ') : '', baseName(h.cwd)))));
    }
    if (!items.length) nodes = [el('div', { class: 'list-empty' }, q ? _('Keine Treffer.') : _('Für dieses Konto gibt es noch keinen Verlauf.'))];
  }
  list.replaceChildren(...nodes);
  renderRail();
}
// Verlauf eines Haupt-PCs: alle freigegebenen Konten zusammen, neueste zuerst
async function hostHistory(host, kind, q) {
  if (!hostConnected(host) || !hostStores[host]) return [];
  const lists = await Promise.all(hostStores[host].profiles.map(async p =>
    (await (kind === 'search' ? tapi(host).history.search(p.id, q) : tapi(host).history.list(p.id))).map(h => ({ ...h, host, profileId: p.id }))));
  return lists.flat().sort((a, b) => (b.when || b.mtime) - (a.when || a.mtime));
}
// Sitzung wurde in den letzten 2 Minuten geschrieben und ist in der App nicht offen -> läuft vermutlich im Terminal
const isLive = h => Date.now() - h.mtime < 120000 && !tabs.some(t => t.sessionId === h.sessionId && t.running);
function groupLabel(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return _('Heute');
  const days = Math.floor((now - d) / 864e5);
  if (days < 7) return _('Diese Woche');
  if (days < 31) return _('Diesen Monat');
  return d.toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
}

function resetIn(sec) {
  const m = Math.max(0, Math.round((sec * 1000 - Date.now()) / 60000));
  if (m < 60) return _('in {m} Min', { m });
  const h = Math.floor(m / 60);
  return h < 48 ? _('in {h} Std {m} Min', { h, m: m % 60 }) : _('in {d} T', { d: Math.round(h / 24) });
}

// ---------- Chats ----------
function makeTab(o) {
  const t = {
    id: uid(), title: '', profileId: store.activeProfileId, projectId: project(activeProjectId()) ? activeProjectId() : null, cwd: '', sessionId: null,
    model: store.settings.model || '', effort: store.settings.effort || '', permissionMode: store.settings.permissionMode || 'default',
    items: [], running: false, unread: false, updated: Date.now(), preview: '', loaded: true, ...o,
  };
  // Ollama: die Vorgaben für Claude (Modell, Aufwand) passen dort nicht
  if (!t.host && isOllama(profile(t.profileId))) { if (!('model' in o)) t.model = localStorage.getItem(LS_OLLAMA_MODEL) || ''; if (!('effort' in o)) t.effort = ''; }
  return t;
}

async function newChat(cwd) {
  const host = cwd === undefined ? hostOfView(activeProjectId()) : null;
  if (host) {
    const hs = hostStores[host];
    if (!hostConnected(host) || !hs) return toast(_('Haupt-PC „{name}“ ist nicht verbunden', { name: hostName(host) }));
    if (!hs.scope.newChats) return toast(_('Neue Chats sind für dieses Gerät nicht freigegeben – nur die geteilten Chats im Verlauf.'));
  }
  let profileId = host ? hostStores[host].activeProfileId || hostStores[host].profiles[0]?.id : store.activeProfileId, projectId = null;
  if (cwd === undefined) { const picked = await pickFolderModal(host); if (picked === null) return; ({ cwd, profileId, projectId } = picked); }
  const t = makeTab(host ? { cwd, profileId, host, projectId: null, hostProjectId: hostProjectFilter[host] || null, model: hostStores[host].settings.model, effort: hostStores[host].settings.effort, permissionMode: hostStores[host].settings.permissionMode } : { cwd, profileId, ...(projectId ? { projectId } : {}) });
  tabs.push(t);
  view = 'chats'; setSeg();
  openTab(t.id);
  saveTabs();
}

async function resumeFromHistory(h) {
  const profileId = h.profileId || store.activeProfileId; // dieselbe Sitzung kann in mehreren Konten liegen
  const existing = tabs.find(t => t.sessionId === h.sessionId && (t.host || null) === (h.host || null) && t.profileId === profileId);
  if (existing) { view = 'chats'; setSeg(); return openTab(existing.id); }
  const t = makeTab({ title: sessionTitle(h), named: sessionTitle(h) !== h.title, cwd: h.cwd, sessionId: h.sessionId, updated: h.mtime, loaded: false, ...(h.host ? { host: h.host, profileId: h.profileId, projectId: null } : {}) });
  if (isLive(h)) t.items.push({ kind: 'sys', error: true, text: _('Achtung: Diese Sitzung wird gerade woanders benutzt (z. B. im Terminal).\nBitte dort zuerst beenden, bevor du hier weiterschreibst – sonst arbeiten zwei Claude-Prozesse gleichzeitig an derselben Sitzung.') });
  tabs.push(t);
  view = 'chats'; setSeg();
  openTab(t.id);
  saveTabs();
}

function closeTab(id, sure = false) {
  const at = tabs.findIndex(x => x.id === id), t = tabs[at], shown = page === 'chat' && panes.some((p, j) => paneTabId(p, j) === id);
  if (!sure && t?.running && !t.mirror && !t.deviceChat) { ask(_('Claude arbeitet noch in diesem Chat. Trotzdem schließen?'), _('Trotzdem schließen')).then(ok => { if (ok) closeTab(id, true); }); return; }
  if (t?.deviceChat) dismissedDeviceChats.add(id); // Chat des Geräts läuft weiter – hier nur ausblenden
  else tapi(t).session.close(id);
  if (t?.named) rememberTitle(t); // vor der ersten Nachricht umbenannt: Sitzung war da noch unbekannt
  if (t?.mirror) dismissedMirrors.add(t.host + '|' + t.hostTab);
  tabs = tabs.filter(x => x.id !== id);
  if (activeTabId === id) activeTabId = null;
  panes.forEach((p, j) => { if (j !== focusedPane && p.tabId === id) { p.tabId = null; withPane(p, renderChat); } });
  saveTabs(); renderList(); renderChat();
  if (page === 'chat' && !panes.some((p, j) => paneTabId(p, j))) setPage('home');
  if (t) toast(_('Chat geschlossen'), { label: _('Rückgängig'), run: () => reopenTab(t, at, shown) }, 8000);
}
// „Rückgängig“ nach dem Schließen: derselbe Chat an derselben Stelle, im selben Konto; Claude setzt ihn bei der nächsten Nachricht fort
function reopenTab(t, at, show) {
  if (t.mirror) dismissedMirrors.delete(t.host + '|' + t.hostTab);
  if (t.deviceChat) dismissedDeviceChats.delete(t.id);
  const again = tabs.find(x => x.id === t.id || (t.sessionId && x.sessionId === t.sessionId && x.profileId === t.profileId && (x.host || null) === (t.host || null)));
  if (again) t = again; // inzwischen schon wieder da (z. B. über den Verlauf)
  else {
    if (t.mirror || t.deviceChat) { t.attached = false; if (t.sessionId) { t.items = []; t.loaded = false; } } // lief anderswo weiter: neu laden
    else { t.running = false; t.items = t.items.filter(x => !x.requestId || x.answered); }
    tabs.splice(Math.min(at, tabs.length), 0, t);
  }
  if (show) openTab(t.id); else renderList();
  saveTabs();
}

const HISTORY_TURNS = 3, OLDER_TURNS = 5;
// Chats dieses PCs: vom Ende der Sitzungsdatei her, ungekürzt; die eines Haupt-PCs gekürzt (über Fernzugriff dauerte der ganze
// Verlauf großer Chats sonst Minuten). Ältere Nachrichten kommen beim Hochscrollen
const pageArgs = (t, older) => ({ profileId: t.profileId, sessionId: (older && t.olderSid) || t.sessionId, cwd: t.cwd, ...(t.host ? { turns: older ? OLDER_TURNS : HISTORY_TURNS } : { turns: older ? 20 : 10, tail: true }), ...(older ? { before: t.olderFrom } : {}) });
// Verlauf in einen Chat einlesen; bereits angezeigte Nachrichten bleiben dahinter stehen
function ingestPage(t, r) {
  const shown = t.items, last = t.lastUuid;
  t.items = []; t.lastUuid = r.anchor || null; // Nachricht vor dieser Seite: dort setzt „Bearbeiten“ an
  for (const m of r.msgs) ingest(t, m, true);
  if (last) t.lastUuid = last;
  t.olderFrom = r.start > 0 ? r.start : null;
  return shown;
}
// Der Chat ist schon offen und zeigt „Verlauf wird geladen“
const loadHistory = t => (t.histBusy ||= readHistory(t).finally(() => { t.histBusy = null; })); // zweimal geöffnet: nur einmal laden
async function readHistory(t) {
  await attachMirror(t);
  if (!t.loading) return;
  t.histNote = null;
  if (!t.sessionId) { t.loading = false; rerenderTab(t); return; } // neuer Chat ohne Sitzung: noch kein Verlauf
  const sid = t.sessionId, load = () => tapi(t).history.loadSession(pageArgs(t)).catch(() => null);
  let res = await load();
  if (res?.missing && await fromBackup(t)) res = await load();
  t.loading = false;
  if (!res || res.error) { // erneutes Öffnen versucht es wieder
    t.loaded = false;
    t.histNote = _('Verlauf konnte nicht geladen werden') + (res?.error ? ': ' + res.error : '') + '. ' + _('Öffne den Chat erneut, um es noch einmal zu versuchen.');
    if (t.items.length) toast(t.histNote);
    rerenderTab(t); return;
  }
  const r = Array.isArray(res) ? { msgs: res, start: 0 } : { ...res, msgs: Array.isArray(res.msgs) ? res.msgs : [] };
  const live = ingestPage(t, r);
  if (r.missing && !t.running && t.sessionId === sid) lostHistory(t);
  else if (t.host && !r.msgs.length && !live.length && !t.running) t.histNote = _('Auf dem anderen Gerät gibt es zu diesem Chat keinen Verlauf mehr. Claude Code löscht Verläufe, die lange nicht benutzt wurden.');
  t.olderSid = sid;
  if (r.msgs.length) t.items.push({ kind: 'sys', text: _('Bisheriger Verlauf – ab hier geht es weiter') });
  t.items.push(...live);
  if (tabs.includes(t)) { renderList(); rerenderTab(t); }
  if (t.olderFrom != null && !t.host) loadOldArtifacts(t);
}
// Fehlenden Verlauf aus der Sicherung zurückholen (true = wieder da)
async function fromBackup(t) {
  if (!api.backup || t.host || !(await api.backup.restore({ profileId: t.profileId, sessionId: t.sessionId }).catch(() => null))?.ok) return false;
  historyCache = {};
  toast(_('Verlauf aus der Sicherung zurückgeholt'));
  return true;
}
// Claude Code löscht Verläufe, die lange (Standard: 30 Tage) nicht benutzt wurden. Fortsetzen geht dann nicht mehr: der Chat
// bleibt stehen und beginnt mit der nächsten Nachricht eine neue Unterhaltung
function lostHistory(t) {
  t.sessionId = null; t.lastUuid = null; delete t.resumeAt; saveTabs();
  t.items.push({ kind: 'sys', text: _('Der alte Verlauf dieses Chats ist nicht mehr auf diesem PC. Claude Code löscht Verläufe, die lange nicht benutzt wurden. Mit deiner nächsten Nachricht beginnt hier eine neue Unterhaltung, Claude kennt das Frühere dann nicht mehr.') });
}
// Artefakte aus dem noch nicht geladenen Teil des Verlaufs (nur die Schreib-Aufrufe)
async function loadOldArtifacts(t) {
  const list = await api.history.loadSession({ ...pageArgs(t, true), artifacts: true }).catch(() => null);
  if (!Array.isArray(list) || !list.length || !tabs.includes(t)) return;
  t.artOld = list.map(x => ({ kind: 'tool', id: x.id, name: x.name, input: x.input, result: '' }));
  if (shownInPane(t.id)) rerenderTab(t);
}
// Ältere Nachrichten eines Haupt-PC-Chats vor die angezeigten setzen; die Ansicht bleibt an derselben Stelle
async function loadOlder(t) {
  if (t.olderFrom == null || t.loadingOlder) return;
  t.loadingOlder = true; renderMessages(null);
  const r = await tapi(t).history.loadSession(pageArgs(t, true)).catch(() => null);
  t.loadingOlder = false;
  if (!r || !Array.isArray(r.msgs)) { toast(_('Ältere Nachrichten konnten nicht geladen werden')); renderMessages(null); return; }
  const box = $('#messages'), fromBottom = box.scrollHeight - box.scrollTop;
  const shown = ingestPage(t, r); t.items.push(...shown);
  if (t.id === activeTabId) renderMessages(fromBottom);
}

async function openTab(id, show = true) {
  if (show && page !== 'chat') setPage('chat');
  const other = panes.findIndex((p, j) => j !== focusedPane && p.tabId === id);
  if (other >= 0) { focusPane(other); const o = currentTab(); if (o?.unread && show) { o.unread = false; renderList(); } return; }
  if (activeTabId !== id) stopSpeech(); // anderer Chat: Vorlesen beenden
  activeTabId = id;
  const t = currentTab();
  if (t) { lastOpened.all = t.id; if (t.projectId) lastOpened[t.projectId] = t.id; }
  if (t && show) t.unread = false;
  if (t && !t.loaded && (!t.host || hostConnected(t.host))) { t.loaded = true; t.loading = !!t.sessionId || !!t.host; }
  // zuerst zeigen, dann laden
  saveTabs(); renderList(); renderChat();
  if (show) $('#input').focus({ preventScroll: true });
  // Die Kontoleiste zeigt immer das Konto des offenen Chats
  if (t && !t.host && t.profileId !== store.activeProfileId && profileOf(t)) {
    store = await api.profiles.setActive(t.profileId);
    historyCache = {};
    renderRail(); renderUsage();
  }
  if (t) await loadHistory(t);
}

function setSeg() { document.querySelectorAll('#seg button').forEach(b => b.classList.toggle('active', b.dataset.view === view)); }

// ---------- Chatfenster ----------
function renderChat() {
  const t = currentTab();
  renderEditBar(); // Bearbeiten-Leiste gehört zum jeweiligen Chat
  updateSpeechButtons();
  $('#empty').hidden = !!t;
  $('#chat-view').hidden = !t;
  $('#bgbar').hidden = true;
  if (!t) return;
  renderBgBar(t);
  const p = profileOf(t);
  const chAv = chatAvatar(t); chAv.id = 'ch-avatar'; chAv.dataset.pid = 'ch-avatar';
  $('#ch-avatar').replaceWith(chAv);
  $('#ch-title').textContent = t.title || _('Neuer Chat');
  $('#ch-cwd').textContent = t.cwd || _('~ (Benutzerordner)');
  $('#ch-cwd').title = t.cwd ? _('Ordner im Explorer öffnen') : '';
  renderChatChip(t);
  if (!modelInfo[tk(t)] && (!t.host || hostConnected(t.host))) loadModels(t.profileId, false, t.host).then(() => { if (currentTab() === t) renderChatChip(t); });
  renderMessages();
  updateComposer();
  syncArtifact();
}

function updateComposer() {
  const t = currentTab(); if (!t) return;
  $('#btn-stop').hidden = !t.running;
}

// Werkzeug-Aufrufe im Chat: alle zeigen, kompakt (aufeinanderfolgende Aufrufe als eine aufklappbare Zeile)
// oder ausblenden. Rückfragen, Fragen und Fehlermeldungen sind keine Werkzeug-Aufrufe und bleiben immer sichtbar.
const toolView = () => store.settings.toolView || 'all';
function makeToolGroup() {
  return el('details', { class: 'tool-group' },
    el('summary', {}, el('span', { class: 'tg-state' }), el('span', { class: 'tg-count' }), el('span', { class: 'tg-names' })),
    el('div', { class: 'tg-body' }));
}
function updateToolGroup(g) {
  if (!g) return;
  const tools = [...g.querySelectorAll('.tg-body > .tool')];
  const names = [...new Set(tools.map(x => x.dataset.label))];
  const running = tools.some(x => x.querySelector('.t-state.run')), failed = tools.some(x => x.querySelector('.t-state.err'));
  g.querySelector('.tg-state').className = 'tg-state ' + (running ? 'run' : failed ? 'err' : 'ok');
  g.querySelector('.tg-state').textContent = running ? '' : failed ? '✕' : '⚙';
  g.querySelector('.tg-count').textContent = tools.length === 1 ? _('1 Schritt') : _('{n} Schritte', { n: tools.length });
  g.querySelector('.tg-names').textContent = names.slice(0, 4).join(', ') + (names.length > 4 ? ' …' : '');
}
// Element eines Werkzeug-Aufrufs vor `anchor` einsetzen – im Kompaktmodus in die laufende Gruppe
function placeTool(el0, anchor, parent) {
  const prev = anchor ? anchor.previousElementSibling : parent.lastElementChild;
  let g = prev?.classList.contains('tool-group') ? prev : null;
  if (!g) { g = makeToolGroup(); anchor ? anchor.before(g) : parent.append(g); }
  g.querySelector('.tg-body').append(el0);
  updateToolGroup(g);
}
// keepFromBottom: Abstand zum Ende beibehalten (nach dem Nachladen älterer Nachrichten), null = Stelle nicht ändern
function renderMessages(keepFromBottom) {
  const t = currentTab(); if (!t) return;
  const box = $('#messages');
  const keepTop = keepFromBottom === null ? box.scrollTop : null;
  const wrap = el('div', { class: 'msg-wrap' });
  if (t.olderFrom != null) wrap.append(el('div', { class: 'older' }, el('button', { class: 'ghost', disabled: !!t.loadingOlder, onclick: () => loadOlder(t) },
    t.loadingOlder ? _('Lade …') : '↑ ' + _('Ältere Nachrichten laden'))));
  if (t.histNote && !t.items.length) wrap.append(el('div', { class: 'hist-load', role: 'status' }, t.histNote));
  if (t.loading) wrap.append(el('div', { class: 'hist-load', role: 'status' }, el('span', { class: 'spinner' }), _('Verlauf wird geladen …')));
  const mode = toolView();
  for (const it of t.items) {
    if (it.kind === 'tool' && mode === 'hidden' && !showsArt(t, it)) { it.el = null; continue; }
    it.el = renderItem(t, it);
    if (!it.el) continue;
    if (it.kind === 'tool' && mode === 'compact' && !showsArt(t, it)) placeTool(it.el, null, wrap); else wrap.append(it.el);
  }
  t.typingEl = el('div', { class: 'typing', hidden: !(t.running && !t.streamItem) }, el('i'), el('i'), el('i'), el('span', { class: 'step' }));
  wrap.append(t.typingEl); showStep(t);
  box.replaceChildren(wrap);
  renderQuestions(t);
  if (keepTop != null) { box.scrollTop = keepTop; return; }
  if (typeof keepFromBottom === 'number') { const set = () => (box.scrollTop = box.scrollHeight - keepFromBottom); set(); requestAnimationFrame(set); return; }
  // nach dem Layout (Schriften, Markdown) noch einmal ganz nach unten
  box.scrollTop = box.scrollHeight;
  requestAnimationFrame(() => { box.scrollTop = box.scrollHeight; setTimeout(() => (box.scrollTop = box.scrollHeight), 120); });
}

function appendItem(t, it) {
  t.items.push(it);
  if (t.id !== activeTabId) { const p = paneOf(t); if (p) withPane(p, () => appendItem(t, it)); return; }
  const box = $('#messages');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  if (it.kind === 'tool' && toolView() === 'hidden' && !showsArt(t, it)) { it.el = null; return; }
  it.el = renderItem(t, it);
  if (it.el && it.kind === 'tool' && toolView() === 'compact' && !showsArt(t, it)) placeTool(it.el, t.typingEl);
  else if (it.el) { it.el.classList.add('enter'); t.typingEl.before(it.el); }
  if (it.kind === 'me') renderQuestions(t);
  if (nearBottom || it.kind === 'me' || it.kind === 'perm' || it.kind === 'question') box.scrollTop = box.scrollHeight;
}
function refreshItem(t, it) {
  if (t.id !== activeTabId) { const p = paneOf(t); if (p) withPane(p, () => refreshItem(t, it)); return; }
  if (artTool(it)) artChanged(t, it);
  if (!it.el) return;
  const box = $('#messages');
  const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 160;
  if (it.kind === 'ai') updateAiBubble(it); // Blase bleibt stehen, nur der Inhalt wechselt
  else { const n = renderItem(t, it); it.el.replaceWith(n); it.el = n; updateToolGroup(n.closest('.tool-group')); }
  if (nearBottom) box.scrollTop = box.scrollHeight;
}
// Während des Schreibens: offene Codeblöcke vorläufig schließen, damit das Layout nicht springt
function streamingMarkdown(text) {
  const fences = (text.match(/^\s*(```|~~~)/gm) || []).length;
  return fences % 2 ? text + '\n```' : text;
}
function updateAiBubble(it) {
  const b = it.el?.querySelector('.bubble');
  if (!b) return;
  b.innerHTML = md(it.streaming ? streamingMarkdown(it.text) : it.text);
  b.classList.toggle('streaming', !!it.streaming);
  if (!it.streaming) { enhanceCode(b); const t = tabs.find(x => x.items.includes(it)); if (t) hydrateImages(t, b); }
}
// Bilder in Antworten: Dateien (absolut oder relativ zum Ordner des Chats) gleich laden, Internet-Bilder erst auf Klick
// (sonst erfährt eine fremde Seite, wann der Chat geöffnet wird). Geladen wird immer über den Haupt-PC (geprüft).
const imageCache = new Map();
function hydrateImages(t, root) {
  for (const img of root.querySelectorAll('img[data-src]')) {
    // marked kodiert Pfade (z. B. \ → %5C, Leerzeichen → %20) – für die Prüfung im Hauptprozess zurückwandeln
    let src = img.dataset.src; if (/%[0-9a-f]{2}/i.test(src)) try { src = decodeURI(src); } catch {}
    const alt = img.getAttribute('alt') || '';
    const key = (t.host || '') + '|' + (t.cwd || '') + '|' + src;
    const show = url => { img.src = url; img.classList.add('md-img'); img.onclick = () => showImage(url, alt); };
    const fail = why => img.replaceWith(el('span', { class: 'img-missing' }, '🖼 ' + (alt || src.split(/[\\/]/).pop()) + ' – ' + why));
    const load = async web => {
      const r = await (web ? tapi(t).images.web(src) : tapi(t).images.file(t.cwd || '', src)).catch(() => null);
      if (!r?.data || !IMG_TYPES.includes(r.media)) return fail(r?.error ? _('nicht anzeigbar ({e})', { e: r.error }) : _('nicht anzeigbar'));
      const url = `data:${r.media};base64,${r.data}`;
      imageCache.set(key, url); if (imageCache.size > 60) imageCache.delete(imageCache.keys().next().value);
      show(url);
    };
    if (imageCache.has(key)) { show(imageCache.get(key)); continue; }
    if (/^https:\/\//i.test(src)) {
      let host = ''; try { host = new URL(src).hostname; } catch {}
      const btn = el('button', { class: 'ghost img-load', title: src }, '🖼 ' + _('Bild von {host} laden', { host }));
      btn.onclick = () => { btn.replaceWith(img); load(true); };
      img.replaceWith(btn);
    } else if (/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^[a-z]:[\\/]/i.test(src) && !/^file:/i.test(src)) img.remove(); // http:, ftp: … nie
    else load(false);
  }
}
// ---------- Dateien aus Antworten direkt zeigen ----------
// Bezüge in einer Antwort: Links auf Dateien (data-file), Pfade in `Code` und ausgeschriebene absolute Pfade (C:\…, /home/…,
// ~/…). Bilder, Videos, Ton, Markdown und PDF erscheinen unter der Antwort; Texte (.txt, .json …) nur, wenn verlinkt. Geladen
// wird über den Hauptprozess (files:media) – nur aus freigegebenen Ordnern, Inhalt passend zur Endung, höchstens 25 MB.
const MEDIA_ONLY = new RegExp(`\\.(${EMBED_MEDIA})$`, 'i');
const ABS_PATH = new RegExp(`(?<=^|[\\s"'(\`])(?:[A-Za-z]:[\\\\/]|~/|/)[^\\s"'\`<>|*?()\\[\\]]+\\.(?:${EMBED_MEDIA})(?!\\w)(?!\\.\\w)`, 'gim'); // Punkt am Satzende gehört nicht zum Pfad
const mediaCache = new Map(); // host|cwd|Pfad -> Promise<Antwort von files:media>
const blobUrls = new Map();   // host|cwd|Pfad -> blob:-URL (Video, Ton)
function fileRefs(bubble, text) {
  const refs = [];
  const add = r => { r = String(r || '').trim(); if (r && r.length <= 1000 && !refs.some(x => x.toLowerCase() === r.toLowerCase())) refs.push(r); };
  const dec = s => { if (/%[0-9a-f]{2}/i.test(s)) try { return decodeURI(s); } catch {} return s; };
  for (const a of bubble.querySelectorAll('[data-file]')) add(dec(a.dataset.file.replace(/^file:\/\/\/?/i, '')));
  for (const c of bubble.querySelectorAll('code')) if (!c.closest('pre') && !c.textContent.includes('\n') && MEDIA_ONLY.test(c.textContent.trim())) add(c.textContent);
  for (const m of String(text || '').matchAll(ABS_PATH)) add(m[0]);
  const shown = new Set([...bubble.querySelectorAll('img[data-src], img.md-img')].map(i => dec(i.dataset.src || '').toLowerCase()));
  return refs.filter(r => !shown.has(r.toLowerCase())).slice(0, 8);
}
function b64Blob(b64, type) {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type });
}
const fmtSize = n => (n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
function embedFiles(t, bubble, box, text) {
  for (const ref of fileRefs(bubble, text)) {
    const key = (t.host || '') + '|' + (t.cwd || '') + '|' + ref;
    const card = el('div', { class: 'embed loading' }, el('div', { class: 'embed-head' }, el('span', { class: 'embed-name', title: ref }, ref.split(/[\\/]/).pop())));
    box.append(card);
    if (!mediaCache.has(key)) {
      const api2 = tapi(t);
      mediaCache.set(key, (api2.files?.media ? api2.files.media(t.cwd || '', ref) : Promise.resolve(null)).catch(() => null));
      if (mediaCache.size > 80) mediaCache.delete(mediaCache.keys().next().value);
    }
    mediaCache.get(key).then(r => fillEmbed(t, card, ref, key, r));
  }
}
function fillEmbed(t, card, ref, key, r) {
  // nicht vorhanden, nicht freigegeben oder unbekannte Art: nichts zeigen (die Antwort nennt den Pfad ja schon)
  if (!r || (r.error && !r.kind)) return card.remove();
  card.classList.remove('loading');
  const head = card.querySelector('.embed-head');
  const icon = { image: '🖼', video: '🎬', audio: '🎵', markdown: '📄', text: '📄', pdf: '📕' }[r.kind] || '📄';
  head.querySelector('.embed-name').textContent = icon + ' ' + (r.name || ref.split(/[\\/]/).pop());
  if (r.size) head.append(el('span', { class: 'muted' }, fmtSize(r.size)));
  head.append(el('span', { class: 'grow' }));
  if (!t.host) { // am eigenen PC: mit dem Standardprogramm öffnen bzw. im Explorer zeigen
    const open = async reveal => { const x = await api.files.open(t.cwd || '', ref, reveal); if (x?.error) toast(x.error); };
    head.append(el('button', { class: 'ghost small', onclick: () => open(false) }, _('Öffnen')), el('button', { class: 'ghost small', onclick: () => open(true) }, _('Im Ordner zeigen')));
  }
  if (r.error) return card.append(el('div', { class: 'embed-note' }, r.error === 'zu groß' ? _('Zu groß für die Vorschau (höchstens 25 MB)') : r.error));
  const blobUrl = () => { if (!blobUrls.has(key)) blobUrls.set(key, URL.createObjectURL(b64Blob(r.data, r.media))); return blobUrls.get(key); };
  if (r.kind === 'image' && r.data && IMG_TYPES.includes(r.media)) {
    const url = `data:${r.media};base64,${r.data}`;
    card.append(el('img', { class: 'embed-img', src: url, alt: r.name || '', onclick: () => showImage(url, r.name) }));
  } else if (r.kind === 'video' && r.data) card.append(el('video', { class: 'embed-video', controls: true, preload: 'metadata', src: blobUrl() }));
  else if (r.kind === 'audio' && r.data) card.append(el('audio', { class: 'embed-audio', controls: true, preload: 'metadata', src: blobUrl() }));
  else if (r.kind === 'markdown' && typeof r.text === 'string') {
    const body = el('div', { class: 'embed-body md', html: md(r.text.length > PREVIEW_MAX ? r.text.slice(0, PREVIEW_MAX) : r.text) });
    enhanceCode(body);
    card.append(el('details', { open: r.text.length < 3000 }, el('summary', {}, _('Inhalt')), body));
  } else if (r.kind === 'text' && typeof r.text === 'string') card.append(el('details', {}, el('summary', {}, _('Inhalt')), el('pre', { class: 'embed-body' }, truncate(r.text, 20000))));
  else if (r.kind === 'pdf') card.append(el('div', { class: 'embed-note' }, t.host ? _('PDF – öffnen am Haupt-PC') : _('PDF – „Öffnen“ zeigt sie im Standardprogramm')));
}
// Bild groß anzeigen
function showImage(url, alt) {
  const img = el('img', { src: url, alt: alt || '', draggable: 'false' }), pct = el('span', { class: 'iv-pct' });
  const stage = el('div', { class: 'iv-stage', tabindex: '0' }, img);
  let s = 1, x = 0, y = 0, drag = null;
  const w = () => img.naturalWidth || 300, h = () => img.naturalHeight || 300;
  const fit = () => Math.min(1, stage.clientWidth / w(), stage.clientHeight / h());
  const draw = () => {
    const mx = Math.max(0, (w() * s - stage.clientWidth) / 2), my = Math.max(0, (h() * s - stage.clientHeight) / 2);
    x = Math.max(-mx, Math.min(mx, x)); y = Math.max(-my, Math.min(my, y));
    img.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px) scale(${s})`;
    pct.textContent = Math.round(s * 100) + ' %';
    stage.classList.toggle('pan', mx > 0 || my > 0);
  };
  // cx/cy: Punkt ab Bildmitte, der beim Zoomen stehen bleibt (Mauszeiger)
  const zoom = (to, cx = 0, cy = 0) => { const n = Math.max(fit(), Math.min(8, to)); x = cx - (cx - x) * n / s; y = cy - (cy - y) * n / s; s = n; draw(); };
  const reset = () => { x = y = 0; s = fit(); draw(); };
  const at = e => { const r = stage.getBoundingClientRect(); return [e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2]; };
  stage.addEventListener('wheel', e => { e.preventDefault(); zoom(s * Math.exp(-Math.max(-100, Math.min(100, e.deltaY)) / 400), ...at(e)); }, { passive: false });
  stage.ondblclick = e => (s > fit() * 1.01 ? reset() : zoom(Math.max(1, fit() * 2.5), ...at(e)));
  stage.onpointerdown = e => { if (e.button) return; drag = [e.clientX - x, e.clientY - y]; stage.setPointerCapture(e.pointerId); };
  stage.onpointermove = e => { if (drag) { x = e.clientX - drag[0]; y = e.clientY - drag[1]; draw(); } };
  stage.onpointerup = stage.onpointercancel = () => { drag = null; };
  stage.onkeydown = e => { const f = { '+': () => zoom(s * 1.25), '-': () => zoom(s / 1.25), 0: reset }[e.key]; if (f) { e.preventDefault(); e.stopPropagation(); f(); } };
  img.onload = reset;
  modal('image-view', alt || _('Bild'), stage, el('div', { class: 'iv-bar' },
    el('button', { class: 'ghost', title: _('Verkleinern'), 'aria-label': _('Verkleinern'), onclick: () => zoom(s / 1.25) }, '−'), pct,
    el('button', { class: 'ghost', title: _('Vergrößern'), 'aria-label': _('Vergrößern'), onclick: () => zoom(s * 1.25) }, '+'),
    el('button', { class: 'ghost', onclick: reset }, _('Einpassen')), el('span', { class: 'muted' }, _('Mausrad zum Zoomen, Ziehen zum Verschieben'))));
  new ResizeObserver(() => { if (img.complete) (s <= fit() * 1.01 ? reset : draw)(); }).observe(stage);
  stage.focus();
}
function setTyping(t) {
  if (t.typingEl && shownInPane(t.id)) t.typingEl.hidden = !(t.running && !t.streamItem);
  showStep(t);
}
// Neben den Punkten: was Claude gerade tut und seit wann (Nachdenken kann minutenlang dauern und sah sonst wie Stillstand aus)
function stepOf(t) {
  for (let i = t.items.length - 1; i >= Math.max(0, t.items.length - 60); i--) {
    const it = t.items[i];
    if (it.kind === 'result') break;
    if (['perm', 'question', 'plan'].includes(it.kind) && !it.answered) return ['ask' + it.requestId, _('Wartet auf deine Antwort')];
    if (it.kind === 'tool' && it.result == null) return ['tool' + it.id, [toolLabel(it.name), String(toolSummary(it.name, it.input) || '').replace(/\s+/g, ' ').slice(0, 90)].filter(Boolean).join(': ')];
  }
  if (t.block?.type === 'thinking') return ['think' + t.block.n, _('Denkt nach')];
  if (t.block?.type === 'tool_use') return ['prep' + t.block.n, _('Bereitet vor: {tool}', { tool: toolLabel(t.block.name) })];
  return ['work', _('Claude arbeitet')];
}
function showStep(t) {
  if (!t.running) { t.step = t.block = null; return; }
  const [key, text] = stepOf(t);
  if (t.step?.key !== key) t.step = { key, since: Date.now() };
  const s = t.typingEl?.querySelector('.step');
  if (!s || t.typingEl.hidden) return;
  const sec = Math.floor((Date.now() - t.step.since) / 1000);
  const line = text + (sec >= 3 ? ` · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}` : '');
  if (s.textContent !== line) s.textContent = line;
}
setInterval(() => { if (!document.hidden) for (const t of tabs) if (t.running && t.typingEl?.isConnected) showStep(t); }, 1000);

function renderItem(t, it) {
  switch (it.kind) {
    case 'me': return el('div', { class: 'me-wrap' }, el('div', { class: 'msg me' }, el('div', { class: 'bubble' },
      it.images?.length ? el('div', { class: 'bubble-imgs' }, it.images.map(src => el('img', { src, alt: _('Bild'), title: _('Vergrößern'), onclick: () => showImage(src) }))) : null,
      it.files?.length ? el('div', { class: 'bubble-files' }, it.files.map(n => el('span', {}, '📄 ' + n))) : null,
      emojiOn() ? emojify(it.text) : it.text)),
      it.time || canEdit(t, it) ? el('div', { class: 'msg-time' }, it.time ? msgTime(it.time) + (it.from ? ' · ' + _('von {name}', { name: it.from }) : '') : '',
        canEdit(t, it) ? el('button', { class: 'edit-msg', title: _('Bearbeiten und ab hier neu weitermachen'), onclick: () => startEdit(t, it) }, '✎ ' + _('Bearbeiten')) : null) : null,
      it.queued ? el('div', { class: 'queued' }, el('span', {}, _('Claude liest das nach dem laufenden Schritt.')),
        el('button', { class: 'ghost small', title: _('Bricht den laufenden Schritt ab. Was Claude dafür schon überlegt hat, geht verloren.'), onclick: e => { e.currentTarget.disabled = true; tapi(t).session.interrupt(t.id); } }, _('Abbrechen und jetzt antworten'))) : null);
    case 'ai': {
      const b = el('div', { class: 'bubble md' + (it.streaming ? ' streaming' : ''), html: md(it.streaming ? streamingMarkdown(it.text) : it.text) });
      const embeds = el('div', { class: 'file-embeds' });
      if (!it.streaming) { enhanceCode(b); hydrateImages(t, b); embedFiles(t, b, embeds, it.text); }
      // Fußzeile: Uhrzeit + Kopieren (kopiert den Text der Antwort als Markdown)
      return el('div', { class: 'ai-block' }, el('div', { class: 'msg ai' }, b), embeds,
        el('div', { class: 'ai-foot' },
          it.time ? el('span', { class: 'msg-time left' }, msgTime(it.time)) : null,
          el('button', { class: 'copy-answer', title: _('Antwort kopieren (Markdown)'), onclick: e => copyText(it.text, e.currentTarget) }, _('Kopieren'))));
    }
    case 'tool': {
      const extra = artTool(it) && !(it.name === 'Write' && artKind(it.input.file_path) === 'md') ? artCard(t, it) : it.name === 'Write' && typeof it.input?.content === 'string' && it.input.file_path ? renderFilePreview(t, it) : null;
      if (!extra) return renderTool(it);
      return artTool(it) && toolView() !== 'all' ? extra : el('div', {}, renderTool(it), extra); // Artefakte sind Ergebnisse: auch ohne Werkzeug-Aufrufe sichtbar
    }
    case 'bash': return renderBash(t, it);
    case 'perm': return renderPerm(t, it);
    case 'question': return renderQuestion(t, it);
    case 'plan': return renderPlan(t, it);
    case 'recap': return el('div', { class: 'recap' }, el('div', { class: 'recap-head' }, '※ Recap', it.time ? el('span', { class: 'muted' }, ' · ' + msgTime(it.time)) : null), el('div', { class: 'recap-body' }, it.text));
    case 'sys': return el('div', { class: 'sys' + (it.error ? ' err' : '') }, el('span', {}, it.text));
    case 'result': return el('div', { class: 'result-line' }, it.text);
  }
  return null;
}

// Text in die Zwischenablage, mit kurzer Bestätigung am Knopf
async function copyText(text, btn) {
  if (!(await api.copyText(text || ''))) return toast(_('Kopieren nicht möglich'));
  if (btn) { const old = btn.textContent; btn.textContent = _('✓ Kopiert'); btn.classList.add('done'); setTimeout(() => { btn.textContent = old; btn.classList.remove('done'); }, 1400); }
}
function enhanceCode(root) {
  root.querySelectorAll('pre').forEach(pre => {
    const btn = el('button', { class: 'copy', onclick: () => copyText(pre.querySelector('code')?.innerText || pre.innerText, btn) }, _('Kopieren'));
    pre.append(btn);
    const show = artSnippet(pre); if (show) pre.append(show);
  });
}

function toolSummary(name, input = {}) {
  const short = p => (p || '').replace(/^.*[\\/](?=[^\\/]+[\\/][^\\/]+$)/, '…/');
  switch (name) {
    case 'Bash': case 'PowerShell': return input.description || input.command;
    case 'Read': case 'Write': case 'Edit': case 'NotebookEdit': return short(input.file_path || input.notebook_path);
    case 'Glob': return input.pattern;
    case 'Grep': return `${input.pattern}${input.path ? '  in ' + short(input.path) : ''}`;
    case 'WebFetch': return input.url;
    case 'WebSearch': return input.query;
    case 'Task': case 'Agent': return input.description;
    case 'TodoWrite': return _('{done}/{total} erledigt', { done: (input.todos || []).filter(x => x.status === 'completed').length, total: (input.todos || []).length });
    default: { const v = Object.values(input).find(x => typeof x === 'string'); return v || ''; }
  }
}
const TOOL_LABEL = { Bash: N_('Befehl'), PowerShell: 'PowerShell', Read: N_('Liest'), Write: N_('Schreibt'), Edit: N_('Bearbeitet'), Glob: N_('Sucht Dateien'), Grep: N_('Durchsucht'), WebFetch: N_('Webseite'), WebSearch: N_('Websuche'), Task: N_('Agent'), Agent: N_('Agent'), TodoWrite: N_('Aufgaben') };
const toolLabel = name => (TOOL_LABEL[name] ? _(TOOL_LABEL[name]) : name);

function renderTool(it) {
  const state = it.result == null ? 'run' : it.isError ? 'err' : 'ok';
  const d = el('details', { class: 'tool', 'data-label': toolLabel(it.name) },
    el('summary', {},
      el('span', { class: 't-state ' + state }, state === 'ok' ? '✓' : state === 'err' ? '✕' : ''),
      el('span', { class: 't-name' }, toolLabel(it.name)),
      el('span', { class: 't-sum' }, toolSummary(it.name, it.input)),
      it.images?.length ? el('span', { class: 't-thumbs' }, it.images.map(u => el('img', { src: u, alt: '', onclick: e => { e.preventDefault(); e.stopPropagation(); showImage(u); } }))) : null));
  if (it.name === 'TodoWrite' && Array.isArray(it.input?.todos)) {
    d.open = true;
    d.append(el('ul', { class: 'todo-list' }, it.input.todos.map(x =>
      el('li', { class: x.status === 'completed' ? 'done' : x.status === 'in_progress' ? 'doing' : '' },
        (x.status === 'completed' ? '☑ ' : x.status === 'in_progress' ? '▸ ' : '☐ ') + (x.content || x.activeForm || '')))));
    return d;
  }
  d.addEventListener('toggle', () => {
    if (!d.open || d.querySelector('.t-body')) return;
    const body = el('div', { class: 't-body' });
    if (it.name === 'Edit' && it.input) {
      body.append(el('div', { class: 't-label' }, _('Vorher')), el('pre', {}, it.input.old_string || ''), el('div', { class: 't-label' }, _('Nachher')), el('pre', {}, it.input.new_string || ''));
    } else {
      body.append(el('div', { class: 't-label' }, _('Eingabe')), el('pre', {}, (it.name === 'Bash' || it.name === 'PowerShell') ? it.input?.command : JSON.stringify(it.input, null, 2)));
    }
    if (it.result != null) body.append(el('div', { class: 't-label' }, it.isError ? _('Fehler') : _('Ergebnis')), el('pre', {}, truncate(it.result, 20000)));
    d.append(body);
  });
  return d;
}
// Von Claude geschriebene Datei direkt im Chat: Markdown gerendert, sonst als Text (HTML/SVG nie ausgeführt). Der Inhalt
// kommt aus dem Werkzeug-Aufruf selbst – auch bei Chats auf einem Haupt-PC oder Server. Öffnen/Explorer nur bei Chats auf
// diesem PC; der Hauptprozess prüft Ordner und Dateityp.
const PREVIEW_MAX = 20000;
function renderFilePreview(t, it) {
  const file = String(it.input.file_path), name = file.split(/[\\/]/).pop() || file;
  const text = it.input.content, lines = text ? text.split('\n').length : 0;
  const isMd = /\.(md|markdown)$/i.test(name);
  const body = el('div', { class: 'fp-body' });
  let full = false;
  const fill = () => {
    const shown = full || text.length <= PREVIEW_MAX ? text : text.slice(0, PREVIEW_MAX);
    if (isMd) { body.className = 'fp-body md'; body.innerHTML = md(shown); enhanceCode(body); hydrateImages(t, body); }
    else body.replaceChildren(el('pre', {}, shown));
    if (!full && text.length > PREVIEW_MAX) body.append(el('button', { class: 'ghost small', onclick: () => { full = true; fill(); } }, _('Alles anzeigen ({n} Zeichen)', { n: text.length })));
  };
  const done = it.result != null && !it.isError;
  const card = el('div', { class: 'file-preview' + (done ? '' : ' pending') },
    el('div', { class: 'fp-head' },
      el('span', { class: 'fp-name', title: file }, '📄 ' + name),
      el('span', { class: 'muted' }, lines === 1 ? _('1 Zeile') : _('{n} Zeilen', { n: lines })),
      el('span', { class: 'grow' }),
      isArtWrite(it) && it.result != null && !it.isError ? el('button', { class: 'ghost small', title: _('Neben dem Chat ansehen'), onclick: () => openArtifact(t, { key: artKey(file) }) }, _('Ansehen')) : null,
      el('button', { class: 'ghost small', title: _('Inhalt kopieren'), onclick: e => copyText(text, e.currentTarget) }, _('Kopieren'))),
    body);
  fill();
  // Öffnen / im Explorer zeigen: nur lokal und erst, wenn die Datei geschrieben ist
  if (done && !t?.host) {
    const head = card.querySelector('.fp-head');
    const open = async reveal => { const r = await api.files.open(t.cwd || '', file, reveal); if (r?.error) toast(r.error); };
    api.files.info(t.cwd || '', file).then(info => {
      if (!info?.ok) return;
      if (info.canOpen) head.append(el('button', { class: 'ghost small', onclick: () => open(false) }, _('Öffnen')));
      head.append(el('button', { class: 'ghost small', onclick: () => open(true) }, _('Im Ordner zeigen')));
    }).catch(() => {});
  }
  return card;
}

// „!“-Befehl: Karte mit Befehl, Status und Ausgabe (offen, solange er läuft)
function renderBash(t, it) {
  const state = it.state !== 'done' ? 'run' : Number(it.code) ? 'err' : 'ok';
  const d = el('details', { class: 'tool bash', open: true },
    el('summary', {},
      el('span', { class: 't-state ' + state }, state === 'ok' ? '✓' : state === 'err' ? '✕' : ''),
      el('span', { class: 't-name' }, '!'),
      el('span', { class: 't-sum' }, it.command),
      state === 'run' ? el('button', { class: 'ghost small', onclick: e => { e.preventDefault(); tapi(t).session.bashStop(t.id); } }, _('Stopp')) : null),
    el('div', { class: 't-body' },
      state === 'run' ? el('div', { class: 't-label' }, _('läuft …')) : null,
      it.output ? el('pre', {}, truncate(it.output, 20000)) : state === 'run' ? null : el('div', { class: 't-label' }, _('(keine Ausgabe)')),
      state !== 'run' ? el('div', { class: 't-label' }, (Number(it.code) ? _('Beendet mit Code {n}', { n: it.code }) + ' · ' : '') + _('Claude sieht die Ausgabe mit deiner nächsten Nachricht') + (it.from ? ' · ' + _('von {name}', { name: it.from }) : '')) : null));
  return d;
}
const truncate = (s, n) => (s && s.length > n ? s.slice(0, n) + '\n' + _('… ({n} Zeichen gekürzt)', { n: s.length - n }) : s);

// Einstufung der Rückfrage (src/renderer/risk.js): Text zum Grund
const RISK_REASON = {
  delete: [N_('löscht rekursiv oder erzwungen'), N_('löscht Dateien')],
  git: [N_('überschreibt den Git-Verlauf oder verwirft Änderungen'), N_('ändert den Git-Verlauf oder das Repository auf dem Server')],
  script: [N_('lädt ein Skript aus dem Netz und führt es aus')], system: [N_('greift ins System ein (Admin-Rechte, Datenträger, Neustart)')],
  database: [N_('löscht Datenbank-Inhalte')], publish: [N_('veröffentlicht etwas (z. B. npm publish)')], secret: [N_('betrifft Zugangsdaten oder Systemdateien')],
  install: [null, N_('installiert Pakete')], network: [null, N_('greift aufs Netz zu')], process: [null, N_('beendet Prozesse oder Dienste')],
  permissions: [null, N_('ändert Dateirechte')], config: [null, N_('ändert Projekt- oder Werkzeug-Einstellungen')],
};
function riskBadge(risk) {
  if (risk.level === 'normal') return null;
  const r = RISK_REASON[risk.reason] || [];
  const why = (risk.level === 'critical' ? r[0] : r[1]) || r[0] || r[1];
  return el('div', { class: 'risk-badge ' + risk.level }, (risk.level === 'critical' ? _('⚠ Kritisch') : _('Vorsicht')) + (why ? ' – ' + _(why) : ''));
}
function renderPerm(t, it) {
  const risk = permRisk(it.toolName, it.input);
  const card = el('div', { class: 'card' + (it.answered ? ' done' : '') + (risk.level !== 'normal' ? ' risk-' + risk.level : '') },
    it.answered ? null : riskBadge(risk),
    el('h4', {}, TOOL_LABEL[it.toolName] ? _('Darf Claude „{tool}“ ausführen?', { tool: toolLabel(it.toolName) }) : _('Darf Claude {tool} ausführen?', { tool: it.toolName })),
    it.description ? el('div', { class: 'muted' }, it.description) : null,
    el('pre', {}, (it.toolName === 'Bash' || it.toolName === 'PowerShell') ? it.input?.command : it.input?.file_path ? it.input.file_path + (it.input.new_string != null ? '\n\n− ' + (it.input.old_string || '') + '\n+ ' + it.input.new_string : '') : JSON.stringify(it.input, null, 2)));
  if (it.answered) card.append(el('div', { class: 'muted' }, it.answered));
  else card.append(el('div', { class: 'actions' },
    el('button', { class: 'primary', onclick: () => answerPerm(t, it, 'allow') }, _('Erlauben')),
    it.suggestions?.length && !it.suggestions.some(x => x?.type === 'setMode') ? el('button', { class: 'ghost', onclick: () => answerPerm(t, it, 'always'), title: _('Regel in den Projekteinstellungen speichern') }, _('Immer erlauben')) : null,
    el('button', { class: 'ghost danger', onclick: () => answerPerm(t, it, 'deny') }, _('Ablehnen'))));
  return card;
}
// Antworten und Nachrichten an Claude laufen über diese beiden Funktionen (Tests können sie abfangen)
function claudeRespond(t, requestId, resp) { return tapi(t).session.respond(t.id, requestId, resp); }
function claudeSend(t, content) { return tapi(t).session.send(plainTab(t), content); }
function answerPerm(t, it, how) {
  if (how === 'deny') {
    claudeRespond(t, it.requestId, { behavior: 'deny', message: CLAUDE_TEXT.denied });
    it.answered = _('✕ Abgelehnt');
  } else {
    const resp = { behavior: 'allow', updatedInput: it.input };
    if (how === 'always' && it.suggestions) resp.updatedPermissions = it.suggestions;
    claudeRespond(t, it.requestId, resp);
    it.answered = how === 'always' ? _('✓ Immer erlaubt') : _('✓ Erlaubt');
  }
  refreshItem(t, it);
}

// Plan-Karte (Modus „Nur planen“): Plan als Markdown, annehmen / überarbeiten lassen / ablehnen.
// Annehmen beendet in Claude Code den Plan-Modus; Swapline stellt den Chat dann auf „Nachfragen“.
function renderPlan(t, it) {
  const card = el('div', { class: 'card plan' + (it.answered ? ' done' : '') }, el('h4', {}, _('📋 Plan von Claude')));
  const body = el('div', { class: 'md plan-body', html: md(it.input?.plan || '') });
  card.append(body);
  if (it.answered) { card.append(el('div', { class: 'muted', style: 'margin-top:8px' }, it.answered)); return card; }
  const feedback = el('textarea', { class: 'plan-feedback', rows: '2', placeholder: _('Optional: Was soll Claude am Plan ändern?') });
  const answer = (resp, label, mode) => {
    claudeRespond(t, it.requestId, resp);
    it.answered = label;
    if (mode) { t.permissionMode = mode; saveTabs(); renderChatChip(t); }
    refreshItem(t, it);
  };
  card.append(feedback, el('div', { class: 'actions', style: 'margin-top:10px' },
    el('button', { class: 'primary', onclick: () => answer({ behavior: 'allow', updatedInput: it.input }, _('✓ Plan angenommen – Claude setzt ihn um (Berechtigungen: Nachfragen)'), 'default') }, _('Plan annehmen')),
    el('button', { class: 'ghost', onclick: () => { if (!feedback.value.trim()) return feedback.focus(); answer({ behavior: 'deny', message: CLAUDE_TEXT.planRevise + feedback.value.trim() }, _('✎ Überarbeitung gewünscht: {text}', { text: feedback.value.trim() })); } }, _('Überarbeiten lassen')),
    el('button', { class: 'ghost danger', onclick: () => answer({ behavior: 'deny', message: CLAUDE_TEXT.planRejected }, _('✕ Plan abgelehnt')) }, _('Ablehnen'))));
  return card;
}
function renderQuestion(t, it) {
  const card = el('div', { class: 'card' + (it.answered ? ' done' : '') }, el('h4', {}, _('Claude hat eine Frage')));
  if (it.answered) { card.append(el('div', { class: 'muted' }, it.answered)); return card; }
  const answers = it.answers ||= {};
  for (const q of it.input.questions || []) {
    card.append(el('div', { class: 'q' }, q.question));
    for (const o of q.options || []) {
      const chosen = q.multiSelect ? (answers[q.question] || []).includes(o.label) : answers[q.question] === o.label;
      card.append(el('button', { class: 'opt' + (chosen ? ' sel' : ''), onclick: () => {
        if (q.multiSelect) { const a = new Set(answers[q.question] || []); a.has(o.label) ? a.delete(o.label) : a.add(o.label); answers[q.question] = [...a]; }
        else answers[q.question] = o.label;
        refreshItem(t, it);
      } }, o.label, o.description ? el('small', {}, o.description) : null));
    }
    const other = el('input', { class: 'other', type: 'text', placeholder: _('Andere Antwort …'), value: typeof answers[q.question] === 'string' && !(q.options || []).some(o => o.label === answers[q.question]) ? answers[q.question] : '' });
    other.addEventListener('input', () => { answers[q.question] = other.value; });
    card.append(other);
  }
  card.append(el('div', { class: 'actions', style: 'margin-top:10px' },
    el('button', { class: 'primary', onclick: () => {
      const out = {};
      for (const [k, v] of Object.entries(answers)) out[k] = Array.isArray(v) ? v.join(', ') : v;
      claudeRespond(t, it.requestId, { behavior: 'allow', updatedInput: { ...it.input, answers: out } });
      it.answered = Object.entries(out).map(([k, v]) => `${k} → ${v}`).join('\n');
      refreshItem(t, it);
    } }, _('Antworten')),
    el('button', { class: 'ghost danger', onclick: () => {
      claudeRespond(t, it.requestId, { behavior: 'deny', message: CLAUDE_TEXT.questionSkipped });
      it.answered = _('✕ Übersprungen'); refreshItem(t, it);
    } }, _('Überspringen'))));
  return card;
}

// ---------- Nachrichten von Claude verarbeiten ----------
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(c => c.type === 'text' ? c.text : c.type === 'image' ? _('[Bild]') : '').join('\n');
  return '';
}
// Feste Texte, die Claude liest (Antworten auf Rückfragen, Platzhalter bei Anhängen): immer Englisch,
// unabhängig von der Sprache der Oberfläche – die Oberfläche zeigt ihre eigenen, übersetzten Texte.
const CLAUDE_TEXT = {
  summary: 'Summarize this conversation so far for me, in the language I have been writing in. Use Markdown with these sections: '
    + 'Goal; What was done (key steps and decisions); Changed files (paths); Commands and tests run, with results; Open points and next steps. '
    + 'Be concise. Do not use any tools and do not change anything for this.',
  denied: 'The user declined this action.',
  planRevise: 'Please revise the plan: ',
  planRejected: 'The user rejected the plan.',
  questionSkipped: 'The user does not want to answer the question.',
  seeImage: 'See attached image.',
  seeFile: 'See attached file.',
  attachedFiles: 'Attached files:',
};
const hiddenUserText = s => !s || /^\s*<(command-|local-command|system-reminder|bash-|user-memory|task-notification)/.test(s) || s.startsWith('[Request interrupted');

// „!“-Befehle im Verlauf (von Swapline oder der Claude CLI): <bash-input>…</bash-input> und <bash-stdout>…</bash-stdout>
// am Anfang des Textes werden zu Befehls-Karten; zurück kommt der übrige Text
const unescTag = s => s.replace(/<\\\/(bash-[a-z]+)>/g, '</$1>');
function takeBash(t, text, add, time) {
  let rest = String(text || '');
  const re = /^\s*(?:<bash-input>([\s\S]*?)<\/bash-input>)?\s*(?:<bash-stdout>([\s\S]*?)<\/bash-stdout>)?\s*(?:<bash-stderr>([\s\S]*?)<\/bash-stderr>)?/;
  for (let i = 0; i < 20; i++) {
    const m = re.exec(rest);
    if (!m || !m[0].trim()) break;
    const out = [m[2], m[3]].filter(x => x && x.trim()).map(unescTag).join('\n');
    const last = t.items[t.items.length - 1];
    if (m[1] == null && last?.kind === 'bash' && !last.output) last.output = out; // CLI: Ausgabe als eigene Nachricht
    else add({ kind: 'bash', id: 'h' + i + (time || ''), time, command: unescTag(m[1] || ''), state: 'done', output: out, code: /exit code (\d+)/.exec(m[3] || '')?.[1] || 0 });
    rest = rest.slice(m[0].length);
  }
  return rest;
}

// Nachrichten, die während der Arbeit geschickt wurden, sind angekommen: Hinweis und Knopf weg
function clearQueued(t) {
  t.sawResult = false;
  let n = 0;
  for (const it of t.items) if (it.queued) { it.queued = false; n++; refreshItem(t, it); }
  return n;
}
function ingest(t, m, fromHistory = false) {
  if (!fromHistory && !m.parent_tool_use_id) {
    clearTimeout(t.queueTimer);
    // Claude Code hängt wartende Nachrichten an das nächste Werkzeug-Ergebnis; danach hat Claude sie gelesen
    if (m.type === 'user' && t.items.some(it => it.queued) && Array.isArray(m.message?.content) && m.message.content.some(b => b.type === 'tool_result')) t.sawResult = true;
    else if (m.type === 'assistant' && t.sawResult) clearQueued(t);
  }
  const add = it => (fromHistory ? t.items.push(it) : appendItem(t, it));
  switch (m.type) {
    // Fernzugriff: Nachricht wurde auf dem anderen PC geschrieben (gleicher Chat, gleicher Claude-Prozess)
    case 'swapline_user': {
      const text = String(m.content?.text || '') || (m.content?.images ? _('[Bild]') : '');
      add({ kind: 'me', text, time: Date.now(), from: String(m.from || '').slice(0, 40), images: [] });
      t.running = true; t.updated = Date.now(); t.preview = text.replace(/\s+/g, ' ').slice(0, 90);
      if (!t.title) t.title = text.replace(/\s+/g, ' ').slice(0, 60);
      setTyping(t); updateComposer(); renderList();
      return;
    }
    case 'swapline_bash': {
      const it = t.items.find(x => x.kind === 'bash' && x.id === m.id);
      const data = { command: String(m.command || ''), state: m.state === 'done' ? 'done' : 'running', code: m.code, output: typeof m.output === 'string' ? m.output : '', from: String(m.from || '').slice(0, 40) };
      if (it) { Object.assign(it, data); refreshItem(t, it); }
      else add({ kind: 'bash', id: String(m.id || ''), time: Date.now(), ...data });
      t.updated = Date.now();
      return;
    }
    case 'swapline_answered': {
      const it = t.items.find(x => x.requestId === m.requestId && !x.answered);
      if (it) { it.answered = m.behavior === 'deny' ? _('✕ Abgelehnt auf {name}', { name: m.from }) : _('✓ Beantwortet auf {name}', { name: m.from }); refreshItem(t, it); }
      return;
    }
    case 'system':
      if (m.subtype === 'init') {
        const changed = t.sessionId !== m.session_id;
        t.sessionId = m.session_id;
        t.modelName = m.model;
        if (changed) saveTabs();
      } else if (m.subtype === 'compact_boundary') add({ kind: 'sys', text: _('Unterhaltung wurde zusammengefasst') });
      else if (['task_started', 'task_updated', 'task_notification', 'background_tasks_changed'].includes(m.subtype)) trackTask(t, m);
      else if (m.subtype === 'away_summary' && m.content) add({ kind: 'recap', text: m.content, time: Date.parse(m.timestamp) || Date.now() });
      break;

    case 'stream_event': {
      const ev = m.event;
      if (m.parent_tool_use_id) break; // Text von Unter-Agenten nicht in den Hauptchat
      if (ev?.type === 'content_block_start') { t.block = { type: String(ev.content_block?.type || '').replace('redacted_', ''), name: String(ev.content_block?.name || ''), n: (t.blockNo = (t.blockNo || 0) + 1) }; showStep(t); }
      else if (ev?.type === 'content_block_stop' || ev?.type === 'message_stop') { t.block = null; showStep(t); }
      if (ev?.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
        if (!t.streamItem) { t.streamItem = { kind: 'ai', text: '', streaming: true, time: Date.now() }; appendItem(t, t.streamItem); setTyping(t); }
        t.streamItem.text += ev.delta.text;
        scheduleStreamRender(t);
        feedSpeech(t, t.streamItem, false);
      }
      break;
    }

    case 'assistant': {
      if (m.parent_tool_use_id) break;
      if (m.uuid) t.lastUuid = m.uuid;
      for (const block of m.message?.content || []) {
        if (block.type === 'text' && block.text?.trim()) {
          if (t.streamItem) { const si = t.streamItem; si.text = block.text; si.streaming = false; refreshItem(t, si); t.streamItem = null; feedSpeech(t, si, true); }
          else { const it = { kind: 'ai', text: block.text, time: fromHistory ? Date.parse(m.timestamp) || null : Date.now() }; add(it); if (!fromHistory) feedSpeech(t, it, true); }
          t.preview = block.text.replace(/\s+/g, ' ').slice(0, 90);
        } else if (block.type === 'tool_use') {
          if (block.name === 'AskUserQuestion') continue; // erscheint als Frage-Karte
          add({ kind: 'tool', id: block.id, name: block.name, input: block.input, result: fromHistory ? '' : null });
        }
      }
      if (!fromHistory) setTyping(t);
      break;
    }

    case 'user': {
      const c = m.message?.content;
      if (typeof c === 'string') {
        const rest = takeBash(t, c, add, Date.parse(m.timestamp) || null);
        // anchor: letzte Nachricht davor – dort setzt „Bearbeiten“ wieder an
        if (!hiddenUserText(rest)) add({ kind: 'me', text: rest, time: Date.parse(m.timestamp) || null, anchor: t.lastUuid || null });
        if (m.uuid && !m.parent_tool_use_id) t.lastUuid = m.uuid;
        break;
      }
      if (m.uuid && !m.parent_tool_use_id) t.lastUuid = m.uuid;
      if (!Array.isArray(c)) break;
      for (const block of c) {
        if (block.type === 'tool_result') {
          // Hintergrund-Befehl: Pfad der Ausgabedatei steht im Ergebnis des Aufrufs
          const outFile = /Output is being written to: (.+?\.output)/.exec(textOf(block.content))?.[1];
          const task = outFile && Object.values(t.tasks || {}).find(x => x.toolUseId === block.tool_use_id);
          if (task) { task.output = outFile; renderBgBar(t); }
          const tool = [...t.items].reverse().find(x => x.kind === 'tool' && x.id === block.tool_use_id);
          if (tool) {
            tool.result = textOf(block.content) || _('(keine Ausgabe)');
            if (Array.isArray(block.content)) tool.images = block.content.filter(x => x?.type === 'image' && x.source?.type === 'base64' && x.source.data && IMG_TYPES.includes(x.source.media_type))
              .slice(0, 4).map(x => `data:${x.source.media_type};base64,${x.source.data}`);
            tool.isError = !!block.is_error;
            if (!fromHistory) refreshItem(t, tool);
          }
        } else if (block.type === 'text' && fromHistory) {
          const rest = takeBash(t, block.text, add, Date.parse(m.timestamp) || null);
          if (hiddenUserText(rest)) continue;
          // Bilder derselben Nachricht (aus dem Verlauf) mit anzeigen
          const images = c.filter(b => b.type === 'image' && b.source?.type === 'base64' && b.source.data && IMG_TYPES.includes(b.source.media_type)).map(b => `data:${b.source.media_type};base64,${b.source.data}`);
          add({ kind: 'me', text: rest, time: Date.parse(m.timestamp) || null, images });
        }
      }
      break;
    }

    case 'control_request': {
      const r = m.request;
      if (r?.subtype !== 'can_use_tool') break;
      if (r.tool_name === 'AskUserQuestion') add({ kind: 'question', requestId: m.request_id, input: r.input });
      else if (r.tool_name === 'ExitPlanMode') add({ kind: 'plan', requestId: m.request_id, input: r.input });
      else add({ kind: 'perm', requestId: m.request_id, toolName: r.tool_name, input: r.input, description: r.description, suggestions: r.permission_suggestions });
      notifyIfHidden(t, r.tool_name === 'AskUserQuestion' ? _('Claude hat eine Frage') : r.tool_name === 'ExitPlanMode' ? _('Claude hat einen Plan vorgelegt') : _('Claude braucht deine Erlaubnis'));
      break;
    }

    case 'result': {
      t.running = false;
      if (t.streamItem) { t.streamItem.streaming = false; t.streamItem = null; }
      if (!fromHistory && t === currentTab() && !speech.pending) talkAfterSpeech(); // Gesprächsmodus: wieder zuhören
      const secs = ((m.duration_ms || 0) / 1000).toFixed(1);
      // Kosten dieser Antwort (Zuwachs, vom Hauptprozess berechnet) – total_cost_usd ist der Stand der ganzen Sitzung
      const c1 = typeof m.swapline_cost_delta === 'number' ? m.swapline_cost_delta : null;
      const cost = c1 != null ? ` · $${c1.toFixed(3)}` : '';
      const waiting = !fromHistory && t.items.some(it => it.queued); // bewusst abgebrochen für „Jetzt antworten“: keine Fehlermeldung
      if (!fromHistory && !t.host && !t.mirror && !t.deviceChat && (m.startup_failure_reason === 'resume_target_not_found' || (m.errors || []).some(e => /^No conversation found with session ID/.test(e)))) {
        clearQueued(t); setTyping(t); updateComposer(); renderList();
        fromBackup(t).then(ok => {
          if (!ok) lostHistory(t);
          t.items.push({ kind: 'sys', error: true, text: _('Deine letzte Nachricht kam nicht an. Bitte schick sie noch einmal.') });
          rerenderTab(t);
        });
        notifyIfHidden(t, _('Deine letzte Nachricht kam nicht an. Bitte schick sie noch einmal.'));
        break;
      }
      if (!waiting && (m.is_error || (m.subtype && m.subtype !== 'success'))) {
        add({ kind: 'sys', error: true, text: m.result || errorLabel(m.subtype) });
      }
      add({ kind: 'result', text: `${m.is_error ? '✕' : '✓'} ${secs} s${cost}${t.modelName ? ' · ' + t.modelName : ''}` });
      t.updated = Date.now();
      // Alle offenen Werkzeuge als erledigt markieren
      t.items.forEach(x => { if (x.kind === 'tool' && x.result == null) { x.result = ''; refreshItem(t, x); } });
      // Wartete noch eine Nachricht (z. B. nach „Jetzt antworten“), beginnt Claude gleich damit: Chat arbeitet weiter
      if (!fromHistory && clearQueued(t)) {
        t.running = true;
        t.queueTimer = setTimeout(() => { t.running = false; setTyping(t); updateComposer(); renderList(); }, 15000); // nur falls doch nichts mehr kommt
        setTyping(t); updateComposer(); saveTabs(); renderList();
        break;
      }
      setTyping(t); updateComposer(); saveTabs(); renderList();
      notifyIfHidden(t, m.is_error ? _('Fehler: {e}', { e: String(m.result || errorLabel(m.subtype)).slice(0, 120) }) : (t.preview || _('Antwort ist fertig')));
      if (t.pendingProfile) moveTabToProfile(t, t.pendingProfile);
      break;
    }

    case 'app_error':
      t.running = false; clearQueued(t);
      add({ kind: 'sys', error: true, text: m.message });
      setTyping(t); updateComposer(); renderList();
      break;

    case 'app_exit':
      if (t.running) {
        t.running = false;
        const tail = (m.stderr || '').trim().split('\n').slice(-6).join('\n');
        add({ kind: 'sys', error: true, text: _('Claude wurde beendet (Code {code}).', { code: m.code }) + (tail ? '\n' + tail : '') + (/login|auth|401/i.test(tail) ? '\n' + _('Bitte das Konto unter „Konten verwalten“ anmelden.') : '') });
        setTyping(t); updateComposer(); renderList();
      }
      break;
  }
}
// ---------- Hintergrund-Aufgaben (z. B. Befehle mit run_in_background, Agenten im Hintergrund) ----------
// Claude Code meldet task_started / task_updated / task_notification / background_tasks_changed.
const TASK_TYPES = { local_bash: N_('Befehl'), local_agent: N_('Agent'), remote_agent: N_('Agent (Cloud)') };
// Chat gilt auch nach dem Ende der Antwort als aktiv, solange eine Hintergrund-Aufgabe läuft
const bgRunning = t => Object.values(t.tasks || {}).some(x => x.status === 'running');
let bgDoneHideMs = 4000; // so lange bleibt eine erfolgreich beendete Hintergrund-Aufgabe sichtbar
function trackTask(t, m) {
  t.tasks ||= {};
  if (m.subtype === 'background_tasks_changed') {
    // Liste der laufenden Aufgaben: alles, was nicht mehr drin ist, gilt als beendet
    const running = new Set((m.tasks || []).map(x => x.task_id));
    for (const x of m.tasks || []) t.tasks[x.task_id] ||= { id: x.task_id, desc: x.description, type: x.task_type, status: 'running', start: Date.now() };
    for (const task of Object.values(t.tasks)) if (task.status === 'running' && !running.has(task.id)) task.status = 'completed';
  } else {
    const task = (t.tasks[m.task_id] ||= { id: m.task_id, status: 'running', start: Date.now() });
    if (m.description) task.desc = m.description;
    if (m.task_type) task.type = m.task_type;
    if (m.tool_use_id) task.toolUseId = m.tool_use_id;
    if (m.subtype === 'task_updated' && m.patch?.status) { task.status = m.patch.status; if (m.patch.end_time) task.end = m.patch.end_time; }
    if (m.subtype === 'task_notification') { task.status = m.status || task.status; task.summary = m.summary; if (m.output_file) task.output = m.output_file; task.end ||= Date.now(); }
  }
  // erfolgreich beendete Aufgaben nach kurzer Zeit aus der Leiste nehmen – fehlgeschlagene bleiben, bis man sie entfernt
  for (const task of Object.values(t.tasks)) {
    if (task.status !== 'completed' || task.hideTimer) continue;
    task.hideTimer = setTimeout(() => {
      if (t.tasks?.[task.id]?.status !== 'completed') return;
      delete t.tasks[task.id];
      renderBgBar(t);
    }, bgDoneHideMs);
  }
  renderBgBar(t);
  renderList(); renderRail();
}
const taskIcon = s => (s === 'running' ? el('span', { class: 'spinner sm' }) : el('span', { class: 'bg-ic ' + (s === 'completed' ? 'ok' : 'err') }, s === 'completed' ? '✓' : '✕'));
function taskDuration(task) {
  const s = Math.round(((task.end || Date.now()) - task.start) / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
}
function renderBgBar(t) {
  if (t.id !== activeTabId) { const p = paneOf(t); if (p) withPane(p, () => renderBgBar(t)); return; }
  const bar = $('#bgbar');
  const list = Object.values(t.tasks || {});
  bar.hidden = !list.length;
  if (!list.length) return;
  const running = list.filter(x => x.status === 'running').length, done = list.length - running;
  const failed = list.filter(x => x.status !== 'running' && x.status !== 'completed').length;
  fill(bar, el('button', { class: 'bg-chip' + (running ? ' running' : ''), onclick: () => ($('#bg-menu') ? closeMenus() : openBgMenu(t)) },
    running ? el('span', { class: 'spinner sm' }) : el('span', { class: 'bg-ic ' + (failed ? 'err' : 'ok') }, failed ? '✕' : '✓'),
    running ? (running === 1 ? _('1 Hintergrund-Aufgabe läuft') : _('{n} Hintergrund-Aufgaben laufen', { n: running })) : '',
    running && done ? ' · ' : '',
    done ? _('{n} beendet', { n: done }) : '',
    el('span', { class: 'bg-hint' }, ' – ' + _('anzeigen'))));
}
function openBgMenu(t) {
  closeMenus();
  const r = $('#bgbar').getBoundingClientRect();
  const list = Object.values(t.tasks || {}).sort((a, b) => b.start - a.start);
  const items = [el('div', { class: 'pm-title' }, _('Hintergrund-Aufgaben'))];
  for (const task of list) {
    items.push(el('div', { class: 'bg-item' },
      taskIcon(task.status),
      el('div', { class: 'pm-text' },
        el('b', {}, task.desc || task.id),
        el('small', {}, [TASK_TYPES[task.type] ? _(TASK_TYPES[task.type]) : task.type || _('Aufgabe'), task.status === 'running' ? _('läuft seit {d}', { d: taskDuration(task) }) : (task.summary || task.status) + ' · ' + taskDuration(task)].join(' · '))),
      task.output ? el('button', { class: 'ghost', onclick: () => { closeMenus(); showTaskOutput(task, t); } }, _('Ausgabe')) : null));
  }
  if (list.some(x => x.status !== 'running')) items.push(el('div', { class: 'pm-sep' }), el('button', { class: 'pm-item', onclick: () => {
    for (const [id, x] of Object.entries(t.tasks)) if (x.status !== 'running') delete t.tasks[id];
    closeMenus(); renderBgBar(t);
  } }, el('span', { class: 'pm-ic' }, '🧹'), _('Beendete entfernen')));
  const menu = el('div', { class: 'popmenu bg-menu', id: 'bg-menu', style: `left:${r.left}px; bottom:${window.innerHeight - r.top + 6}px` }, ...items);
  document.body.append(menu);
}
async function showTaskOutput(task, t) {
  const pre = el('pre', { class: 'task-output' }, _('Wird geladen …'));
  const info = el('div', { class: 'hint' });
  const load = async () => {
    const r = await tapi(t).readTaskOutput(task.output);
    pre.textContent = r.error ? r.error : (r.text || _('(noch keine Ausgabe)'));
    const kb = Math.round((r.size || 0) / 1024 * 10) / 10;
    info.textContent = r.error ? '' : (r.truncated ? _('Letzte 64 KB von {kb} KB', { kb }) : kb + ' KB') + ' · ' + (task.status === 'running' ? _('läuft noch') : _('beendet'));
    pre.scrollTop = pre.scrollHeight;
  };
  modal('task-out', task.desc || _('Ausgabe'), info, pre,
    el('div', { class: 'row', style: 'margin-top:10px' }, el('button', { class: 'ghost', onclick: load }, _('Aktualisieren')), el('button', { class: 'ghost', onclick: e => copyText(pre.textContent, e.currentTarget) }, _('Kopieren'))));
  load();
}
function errorLabel(sub) {
  return { error_max_turns: _('Maximale Anzahl an Schritten erreicht.'), error_during_execution: _('Fehler während der Ausführung (oder abgebrochen).') }[sub] || _('Fehler: {e}', { e: sub });
}

function scheduleStreamRender(t) {
  if (t._raf) return;
  // höchstens ~15× pro Sekunde neu zeichnen
  t._raf = setTimeout(() => { t._raf = null; if (t.streamItem) refreshItem(t, t.streamItem); }, 66);
}
// Windows-Benachrichtigung (fertige Antwort, Rückfrage) – je nach Einstellung immer, nur wenn der Chat
// nicht im Blick ist, oder nie; optional mit eigenem Ton. Klick holt Swapline nach vorne und öffnet den Chat.
function notifyIfHidden(t, text) {
  if (!inSight(t.id)) { t.unread = true; renderList(); }
  if (t.deviceChat) return; // Chat eines Geräts: dort wird benachrichtigt, hier nur als ungelesen markiert
  const mode = store.settings.notify || 'background';
  const inView = document.hasFocus() && inSight(t.id);
  if (!document.hasFocus()) api.attention(); // Taskleiste blinkt
  if (mode === 'off' || (mode === 'background' && inView)) return;
  // Benachrichtigung über den Hauptprozess (bleibt je nach Einstellung bis zum Klick stehen)
  api.notify({ title: t.title || 'Swapline', body: text, tabId: t.id, silent: soundSetting() !== 'system' });
  playSound(); // Windows-Standard kommt über die Benachrichtigung selbst (silent: false)
}
// Kurzer Hinweiston (zwei weiche Töne), erzeugt per Web Audio – keine Tondatei nötig
// Hinweistöne, erzeugt per Web Audio (keine Tondateien). Je Ton: Liste von Noten
// { f: Frequenz, to: Ziel-Frequenz (Gleiten), at: Start (s), d: Dauer (s), v: Lautstärke, w: Wellenform }
const SOUNDS = {
  chime: { label: N_('Glocke'), notes: [{ f: 880, at: 0, d: 0.45 }, { f: 1318.5, at: 0.14, d: 0.45 }] },
  ping: { label: 'Ping', notes: [{ f: 1568, at: 0, d: 0.28, w: 'triangle', v: 0.22 }] },
  drop: { label: N_('Tropfen'), notes: [{ f: 1250, to: 420, at: 0, d: 0.22, v: 0.22 }] },
  rise: { label: N_('Aufsteigend'), notes: [{ f: 1046.5, at: 0, d: 0.3 }, { f: 1318.5, at: 0.1, d: 0.3 }, { f: 1568, at: 0.2, d: 0.45 }] },
  soft: { label: N_('Dezent'), notes: [{ f: 523.25, at: 0, d: 0.9, v: 0.1 }, { f: 784, at: 0.05, d: 0.9, v: 0.05 }] },
};
const soundSetting = () => ({ on: 'chime' })[store.settings.sound] || store.settings.sound || 'off'; // „on“ aus 0.2–0.4 = Glocke
let audioCtx;
function playSound(name = soundSetting()) {
  const s = SOUNDS[name]; if (!s) return;
  try {
    audioCtx ||= new AudioContext();
    const now = audioCtx.currentTime;
    for (const n of s.notes) {
      const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
      osc.type = n.w || 'sine';
      osc.frequency.setValueAtTime(n.f, now + n.at);
      if (n.to) osc.frequency.exponentialRampToValueAtTime(n.to, now + n.at + n.d);
      gain.gain.setValueAtTime(0, now + n.at);
      gain.gain.linearRampToValueAtTime(n.v ?? 0.18, now + n.at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + n.at + n.d);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + n.at); osc.stop(now + n.at + n.d + 0.05);
    }
  } catch {}
}

api.onEvent(({ tabId, msg }) => {
  const t = tabs.find(x => x.id === tabId);
  if (t) ingest(t, msg);
});
// Chats, die ein gekoppeltes Gerät (z. B. das Handy) auf diesem PC führt: erscheinen hier live und lassen sich mitlesen,
// beantworten und weiterschreiben. Schließen blendet sie nur aus; Einstellungen und Beenden bleiben beim Gerät.
const dismissedDeviceChats = new Set();
function addDeviceChat(m) {
  if (!m || typeof m.id !== 'string' || dismissedDeviceChats.has(m.id)) return;
  const t = tabs.find(x => x.id === m.id);
  if (t) { if (!t.sessionId && m.sessionId) t.sessionId = m.sessionId; return; }
  tabs.push(makeTab({ id: m.id, deviceChat: String(m.from || '?').slice(0, 40), projectId: null, title: '', profileId: m.profileId, cwd: m.cwd || '', sessionId: m.sessionId || null,
    model: m.model || '', effort: m.effort || '', permissionMode: m.permissionMode || 'default', loaded: !m.sessionId }));
  renderList();
}
api.onDeviceChat(addDeviceChat);
api.onDeviceChatClosed(({ id } = {}) => {
  const t = tabs.find(x => x.id === id && x.deviceChat);
  if (!t) return;
  tabs = tabs.filter(x => x !== t);
  if (activeTabId === id) activeTabId = null;
  panes.forEach((p, j) => { if (j !== focusedPane && p.tabId === id) { p.tabId = null; withPane(p, renderChat); } });
  renderList(); renderChat();
});
api.deviceChats().then(list => (list || []).forEach(addDeviceChat)).catch(() => {});
// Klick auf eine Windows-Benachrichtigung: passenden Chat öffnen
// ---------- Vorlesen (Windows-Stimmen, offline) und Gesprächsmodus ----------
// Antworten des gerade angezeigten Chats werden satzweise vorgelesen, sobald ein Satz fertig gestreamt ist. Code-Blöcke
// werden nicht vorgelesen. Gesprächsmodus: nach dem Vorlesen startet die Windows-Spracheingabe; nach einer Sprechpause
// wird automatisch gesendet. Alles im Fenster – keine Daten verlassen den PC für Sprache.
const speakOn = () => store.settings.speak === true;
const speech = { item: null, spoken: 0, pending: 0 };
const talk = { on: false, timer: null, armed: false };
function speechVoice() {
  const vs = speechSynthesis.getVoices();
  const want = (typeof LANG === 'string' ? LANG : 'de').slice(0, 2); // Sprache der Oberfläche
  return vs.find(v => v.name === store.settings.voice) || vs.find(v => v.lang.toLowerCase().startsWith(want)) || vs[0] || null;
}
function speechText(s) {
  return String(s)
    .replace(/```[\s\S]*?```/g, ' ' + _('(Code-Block)') + ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, _('Link'))
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~|#]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
}
function speakChunk(text) {
  const u = new SpeechSynthesisUtterance(text);
  const v = speechVoice(); if (v) { u.voice = v; u.lang = v.lang; }
  u.rate = store.settings.speakRate || 1;
  speech.pending++;
  u.onend = u.onerror = () => { speech.pending = Math.max(0, speech.pending - 1); if (!speech.pending) talkAfterSpeech(); };
  speechSynthesis.speak(u);
}
// it: Antwort (wächst beim Streamen); final: Antwort komplett → Rest vorlesen
function feedSpeech(t, it, final) {
  if (!speakOn() || !it || t !== currentTab()) return;
  if (speech.item !== it) { speech.item = it; speech.spoken = 0; }
  const text = it.text || '';
  let upto = text.length;
  if (!final) {
    let last = -1; const re = /[.!?…:](?=\s)|\n/g; let m;
    while ((m = re.exec(text))) last = m.index + 1;
    upto = last;
  }
  // nie mitten in einem offenen Code-Block abschneiden
  const fences = [...text.slice(0, Math.max(0, upto)).matchAll(/```/g)];
  if (fences.length % 2 === 1) upto = fences[fences.length - 1].index;
  if (upto > speech.spoken) {
    const chunk = speechText(text.slice(speech.spoken, upto));
    speech.spoken = upto;
    if (chunk) speakChunk(chunk);
  }
  if (final && !speech.pending) talkAfterSpeech();
}
function stopSpeech() { speech.item = null; speech.spoken = 0; speech.pending = 0; try { speechSynthesis.cancel(); } catch {} }
function updateSpeechButtons() {
  document.querySelectorAll('.speak-btn').forEach(b => { b.classList.toggle('on', speakOn()); b.textContent = speakOn() ? '🔊' : '🔈'; });
  document.querySelectorAll('.talk-btn').forEach(b => b.classList.toggle('on', talk.on));
}
function setTalk(on) {
  talk.on = !!on; clearTimeout(talk.timer); talk.armed = false;
  if (talk.on && !speakOn()) api.setSettings({ speak: true }).then(r => { store = r; updateSpeechButtons(); });
  if (talk.on) { toast(_('Gesprächsmodus an – sprich nach dem Signal; nach einer kurzen Pause wird gesendet')); startListening(); }
  updateSpeechButtons();
}
async function startListening() {
  const t = currentTab();
  if (!talk.on || !t || t.running) return;
  const input = $('#input'); input.focus();
  talk.armed = true;
  if (!(await api.dictate())) { toast(_('Spracheingabe konnte nicht gestartet werden – alternativ Windows + H drücken.')); }
}
// Nach dem Vorlesen der fertigen Antwort wieder zuhören
function talkAfterSpeech() { const t = currentTab(); if (talk.on && t && !t.running) setTimeout(startListening, 400); }
// Diktierter Text: nach 2,5 s ohne Änderung automatisch senden
function talkInput() {
  if (!talk.on || !talk.armed) return;
  clearTimeout(talk.timer);
  talk.timer = setTimeout(() => { if (talk.on && $('#input').value.trim()) { talk.armed = false; sendMessage(); } }, 2500);
}
// ---------- Updates ----------
// Hinweis unten links, sobald eine neue Version verfügbar (bzw. im Modus „Automatisch“ geladen) ist;
// Details und Schalter in den Einstellungen
let updateInfo = { status: 'idle' }, updateDismissed = '';
function updateText(st = updateInfo) {
  if (!st.supported) return _('Automatische Updates gibt es nur in der installierten App (Swapline-Setup-<Version>.exe).');
  return {
    idle: _('Noch nicht geprüft.'), checking: _('Suche nach Updates …'),
    downloading: _('Lade Version {v} … {p} %', { v: st.version || '', p: st.percent || 0 }),
    available: _('Version {v} ist verfügbar.', { v: st.version }),
    ready: _('Version {v} ist bereit – wird beim Neustart installiert.', { v: st.version }),
    latest: _('Swapline ist aktuell ({v}).', { v: VERSION }),
    error: _('Update-Prüfung fehlgeschlagen: {e}', { e: st.error || _('unbekannter Fehler') }),
  }[st.status] || '';
}
function showUpdate(st) {
  updateInfo = st;
  const info = $('#update-info'); if (info) info.textContent = updateText(st);
  const ready = st.status === 'ready', avail = st.status === 'available';
  const btn = $('#update-restart'); if (btn) { btn.hidden = !(ready || avail); btn.textContent = ready ? _('Jetzt neu starten') : _('Herunterladen'); }
  $('#update-banner')?.remove();
  if (!(ready || avail) || updateDismissed === st.version) return;
  document.body.append(el('div', { id: 'update-banner' },
    el('span', {}, avail ? _('Version {v} verfügbar', { v: st.version }) : el('span', {}, el('b', {}, `Swapline ${st.version}`), ' ' + _('ist geladen – jetzt neu starten?'))),
    el('button', { class: 'primary', onclick: installUpdate }, ready ? _('Jetzt neu starten') : _('Herunterladen')),
    ready ? el('button', { class: 'ghost', title: _('Später – wird beim nächsten Beenden installiert'), onclick: () => { updateDismissed = st.version; $('#update-banner')?.remove(); toast(_('Das Update wird beim nächsten Beenden installiert')); } }, _('Später'))
      : el('button', { class: 'ghost', title: _('Später'), onclick: () => { updateDismissed = st.version; $('#update-banner')?.remove(); } }, icon(ICONS.x))));
}
// „Herunterladen“ lädt nur; neu gestartet wird erst nach Klick auf „Jetzt neu starten“
async function installUpdate() {
  if (updateInfo.status === 'available') {
    if (await api.update.download()) toast(_('Update wird geladen – danach kannst du neu starten'));
    else toast(_('Update ist nicht mehr verfügbar'));
    return;
  }
  if (tabs.some(t => t.running || bgRunning(t)) && !(await ask(_('Claude arbeitet noch. Trotzdem neu starten und das Update installieren?'), _('Jetzt neu starten')))) return;
  if (!(await api.update.install())) toast(_('Update ist nicht mehr verfügbar'));
}
{ // Klassen am body für das Aussehen (siehe styles.css)
  const mark = new MutationObserver(() => { const c = document.body.classList; c.toggle('has-update', !!$('#update-banner')); c.toggle('modal-full', !!$('#modal-root > .modal-bg.full')); });
  mark.observe(document.body, { childList: true }); mark.observe($('#modal-root'), { childList: true });
}
api.update.onStatus(showUpdate);
api.update.state().then(showUpdate);

// Updates für Claude Code: neue Versionen bringen neue Modelle und Befehle. Installiert Claude Code selbst, nur auf Klick.
let ccInfo = { status: 'idle' };
const ccDismissed = () => localStorage.getItem('swapline.ccDismissed') || '';
function ccText(st = ccInfo) {
  return {
    idle: _('Noch nicht geprüft.'), checking: _('Suche nach Updates …'),
    available: _('Claude Code {v} ist verfügbar (installiert: {c}).', { v: st.version, c: st.current }),
    installing: _('Claude Code {v} wird installiert …', { v: st.version }),
    updated: _('Claude Code ist jetzt {v} – gilt für neu gestartete Chats.', { v: st.current }),
    latest: _('Claude Code ist aktuell ({v}).', { v: st.current }),
    error: _('Claude-Code-Update fehlgeschlagen: {e}', { e: st.error || _('unbekannter Fehler') }),
  }[st.status] || '';
}
function showClaudeUpdate(st) {
  const before = ccInfo.status;
  ccInfo = st;
  const info = $('#cc-info'); if (info) info.textContent = ccText(st);
  const btn = $('#cc-install'); if (btn) btn.hidden = st.status !== 'available';
  const chk = $('#cc-check'); if (chk) chk.disabled = ['checking', 'installing'].includes(st.status);
  $('#cc-banner')?.remove();
  if (before === 'installing' && st.status === 'updated') {
    toast(ccText(st));
    for (const p of store.profiles) loadModels(p.id, true).then(() => { const t = currentTab(); if (t && !t.host && t.profileId === p.id) renderChatChip(t); });
  }
  if (before === 'installing' && st.status === 'error') toast(ccText(st));
  if (st.status !== 'installing' && (st.status !== 'available' || ccDismissed() === st.version)) return;
  document.body.append(el('div', { id: 'cc-banner' },
    el('span', { title: ccText(st) }, st.status === 'installing' ? ccText(st) : _('Claude Code {v} verfügbar', { v: st.version })),
    st.status === 'available' ? el('button', { class: 'primary', title: CC_HINT(), onclick: installClaudeUpdate }, _('Aktualisieren')) : null,
    st.status === 'available' ? el('button', { class: 'ghost', title: _('Später'), onclick: () => { localStorage.setItem('swapline.ccDismissed', st.version); $('#cc-banner')?.remove(); } }, icon(ICONS.x)) : null));
}
const CC_HINT = () => _('Installiert die neueste Version über Claude Code selbst und stellt es auf den Kanal „latest“ (immer die neueste Version).');
async function installClaudeUpdate() { if (!(await api.claudeUpdate.install())) toast(_('Update ist nicht mehr verfügbar')); }
if (api.claudeUpdate) { api.claudeUpdate.onStatus(showClaudeUpdate); api.claudeUpdate.state().then(showClaudeUpdate); }

api.onNotifyClick(tabId => { if (tabs.some(x => x.id === tabId)) { view = 'chats'; setSeg(); openTab(tabId); } });
api.onUsage(u => { store.usage = u; renderUsage(); });

// ---------- Senden ----------
// ---------- Eingabefeld: /-Befehle, Eingabe-Verlauf, Anhänge ----------
// Befehle, die im Chat-Modus von Claude Code nicht laufen (sie brauchen das Terminal), führt Swapline selbst aus.
const LOCAL_COMMANDS = [
  { name: 'clear', description: N_('Neuen Chat beginnen'), run: () => newChat() },
  { name: 'new', description: N_('Neuen Chat beginnen'), run: () => newChat() },
  { name: 'model', description: N_('Modell, Aufwand und Berechtigungen wählen'), run: () => openChatSettingsMenu() },
  { name: 'rename', description: N_('Chat umbenennen'), run: () => renameChat() },
  { name: 'login', description: N_('Konten verwalten und anmelden'), run: () => openAccounts() },
  { name: 'config', description: N_('Einstellungen von Swapline'), run: () => openSettings() },
  { name: 'settings', description: N_('Einstellungen von Swapline'), run: () => openSettings() },
  { name: 'plugins', description: N_('Erweiterungen: Plugins installieren und verwalten'), run: () => openExtensions('installed') },
  { name: 'skills', description: N_('Skills und Befehle dieses Kontos anzeigen'), run: () => openExtensions('skills') },
  { name: 'resume', description: N_('Frühere Sitzung fortsetzen (Verlauf)'), run: () => { openHistory(); $('#search').focus(); } },
  { name: 'export', description: N_('Chat als Markdown-Datei speichern – mit allen Details'), run: () => exportChat() },
  { name: 'summary', description: N_('Claude fasst den Chat zusammen (Ziel, Ergebnisse, Dateien, offene Punkte)'), run: () => summaryChat() },
];
function commandList() {
  const t = currentTab();
  const cli = (modelInfo[t?.profileId]?.commands || []).filter(c => !LOCAL_COMMANDS.some(l => l.name === c.name));
  return [...LOCAL_COMMANDS.map(c => ({ ...c, description: _(c.description), local: true })), ...cli];
}
let cmdState = { open: false, items: [], index: 0 };
function updateCommandPopup() {
  const input = $('#input');
  const v = input.value, caret = input.selectionStart;
  const m = /^\/(\S*)$/.exec(v.slice(0, caret));
  if (!m || v.slice(0, caret).includes('\n')) return closeCommandPopup();
  const q = m[1].toLowerCase();
  const all = commandList();
  const items = all.filter(c => c.name.toLowerCase().startsWith(q))
    .concat(all.filter(c => !c.name.toLowerCase().startsWith(q) && (c.name + ' ' + c.description).toLowerCase().includes(q))).slice(0, 9);
  if (!items.length) return closeCommandPopup();
  cmdState = { open: true, items, index: Math.min(cmdState.index, items.length - 1) };
  let pop = $('#cmd-popup');
  if (!pop) { pop = el('div', { class: 'popmenu cmd-popup', id: 'cmd-popup' }); document.body.append(pop); }
  const r = input.getBoundingClientRect();
  pop.style.left = r.left + 'px'; pop.style.bottom = (window.innerHeight - r.top + 8) + 'px'; pop.style.width = Math.min(560, r.width) + 'px';
  fill(pop, el('div', { class: 'pm-title' }, _('Befehle · ↑↓ wählen · Enter/Tab übernehmen · Esc schließen')),
    items.map((c, i) => el('button', { class: 'pm-item' + (i === cmdState.index ? ' sel' : ''), onmousedown: e => { e.preventDefault(); applyCommand(c); } },
      el('span', { class: 'cmd-name' }, '/' + c.name, c.argumentHint ? el('span', { class: 'muted' }, ' ' + c.argumentHint) : null),
      el('span', { class: 'cmd-desc' }, c.description || ''),
      c.local ? el('span', { class: 'cmd-badge' }, 'Swapline') : null)));
}
function closeCommandPopup() { cmdState.open = false; $('#cmd-popup')?.remove(); }
function applyCommand(c) {
  const input = $('#input');
  closeCommandPopup();
  if (c.local) { input.value = ''; autosize(); return c.run(); }
  input.value = '/' + c.name + ' ';
  input.focus(); input.setSelectionRange(input.value.length, input.value.length); autosize();
}
// Eingabe-Verlauf: ↑/↓ blättert durch die letzten eigenen Nachrichten (gespeichert, höchstens 100)
const LS_HISTORY = 'swapline.inputHistory';
let inputHistory = (() => { try { return JSON.parse(localStorage.getItem(LS_HISTORY)) || []; } catch { return []; } })();
let historyPos = -1, historyDraft = '';
function rememberInput(text) {
  inputHistory = [text, ...inputHistory.filter(x => x !== text)].slice(0, 100);
  historyPos = -1;
  try { localStorage.setItem(LS_HISTORY, JSON.stringify(inputHistory)); } catch {}
}
function browseHistory(dir) {
  const input = $('#input');
  if (historyPos === -1) historyDraft = input.value;
  const next = historyPos + dir;
  if (next < -1 || next >= inputHistory.length) return false;
  historyPos = next;
  input.value = historyPos === -1 ? historyDraft : inputHistory[historyPos];
  autosize(); input.setSelectionRange(input.value.length, input.value.length);
  return true;
}
// Anhänge: Bilder (png/jpg/gif/webp bis 5 MB) gehen als Bild an Claude, andere Dateien als Pfad
let attachments = [];
const IMG_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
// Aktuelle Claude-Modelle als Ersatz, falls Claude Code keine Liste liefert (älteres Claude Code, Abfrage fehlgeschlagen).
// Normalerweise kommt die Liste von Claude Code selbst – dann stehen dort auch neue Modelle, sobald Claude Code sie kennt.
const FALLBACK_MODELS = [['claude-opus-5-6', 'Opus 5.6'], ['claude-fable-5-2', 'Fable 5.2'], ['claude-sonnet-5-6', 'Sonnet 5.6'], ['claude-haiku-5-5', 'Haiku 5.5']];
function renderAttachments() {
  const bar = $('#attachbar');
  bar.hidden = !attachments.length;
  fill(bar, attachments.map((a, i) => el('div', { class: 'att-chip', title: a.path || a.name },
    a.kind === 'image' ? el('img', { src: `data:${a.media};base64,${a.data}`, alt: '', title: _('Vergrößern'), onclick: () => showImage(`data:${a.media};base64,${a.data}`, a.name) }) : el('span', { class: 'att-file' }, '📄'),
    el('span', { class: 'att-name' }, a.name),
    el('button', { class: 'att-x', title: _('Entfernen'), onclick: () => { attachments.splice(i, 1); renderAttachments(); } }, '×'))));
}
function readImageFile(file) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => res({ kind: 'image', name: file.name || _('Bild') + '.png', media: file.type, data: String(fr.result).split(',')[1] });
    fr.onerror = () => res(null);
    fr.readAsDataURL(file);
  });
}
async function addFiles(fileList) {
  for (const f of [...fileList].slice(0, 10)) {
    if (IMG_TYPES.includes(f.type) && f.size <= 5 * 1024 * 1024) { const a = await readImageFile(f); if (a) attachments.push(a); continue; }
    const p = api.pathForFile(f);
    if (p) attachments.push({ kind: 'file', name: f.name, path: p, size: f.size });
    else if (IMG_TYPES.includes(f.type)) toast(_('Bild ist größer als 5 MB'));
  }
  renderAttachments();
}

async function sendMessage() {
  const t = currentTab(); if (!t) return;
  stopSpeech();
  const input = $('#input');
  let text = input.value.trim();
  // Swapline-eigene Befehle (/clear, /model …) direkt ausführen
  const local = /^\/(\S+)\s*$/.exec(text) && LOCAL_COMMANDS.find(c => c.name === text.slice(1).trim());
  if (local && !attachments.length) { input.value = ''; autosize(); closeCommandPopup(); return local.run(); }
  if (!text && !attachments.length) return;
  // „!befehl“: direkt im Ordner des Chats ausführen (wie in der Claude CLI); die Ausgabe bekommt Claude mit der nächsten Nachricht
  if (text.startsWith('!') && !attachments.length) return runBang(t, text);
  if (emojiOn()) text = emojify(text);
  let st = status[tk(t)];
  if (st?.ollama && !st.loggedIn) { // inzwischen gestartet?
    if (t.checking) return;
    t.checking = true;
    try { st = status[tk(t)] = await tapi(t).profiles.status(t.profileId); } finally { delete t.checking; }
    renderUsage();
    if (st.ollama && !st.loggedIn) return toast(stateText(st) + ' – ' + (st.ollama.running ? _('bitte ein Modell laden, das Werkzeuge („tools“) unterstützt') : _('bitte Ollama starten')));
  }
  if (st && !st.loggedIn) {
    if (st.claudeMissing) { toast(_('Claude Code nicht gefunden – bitte installieren oder Pfad in den Einstellungen angeben')); return openSettings(); }
    toast(_('Dieses Konto ist nicht angemeldet'));
    return openAccounts();
  }
  closeCommandPopup();
  if (text) rememberInput(text);
  // Anhänge: Bilder als Bild-Blöcke, Dateien als Pfadliste im Text (Claude liest sie selbst)
  const imgs = attachments.filter(a => a.kind === 'image'), files = t.host ? [] : attachments.filter(a => a.kind === 'file');
  if (t.host && attachments.some(a => a.kind === 'file')) toast(_('Dateien dieses PCs gehen nicht an einen Haupt-PC – nur Bilder werden mitgeschickt'));
  attachments = []; renderAttachments();
  // ohne eigenen Text: Claude bekommt einen englischen Platzhalter, die Sprechblase zeigt ihn übersetzt
  const sent = text || (imgs.length ? CLAUDE_TEXT.seeImage : CLAUDE_TEXT.seeFile);
  if (!text) text = imgs.length ? _('Siehe angehängtes Bild.') : _('Siehe angehängte Datei.');
  const fullText = files.length ? sent + '\n\n' + CLAUDE_TEXT.attachedFiles + '\n' + files.map(f => '- ' + f.path).join('\n') : sent;
  const content = imgs.length ? [...imgs.map(a => ({ type: 'image', source: { type: 'base64', media_type: a.media, data: a.data } })), { type: 'text', text: fullText }] : fullText;
  input.value = ''; autosize();
  if (!t.title) t.title = text.replace(/\s+/g, ' ').slice(0, 60);
  t.preview = text.replace(/\s+/g, ' ').slice(0, 90);
  t.updated = Date.now();
  // Nachricht bearbeiten: Chat ab der alten Stelle neu weiter (eigener Zweig, spätere Nachrichten verworfen)
  const edit = t.editFrom;
  if (edit) {
    t.editFrom = null; renderEditBar();
    const idx = t.items.indexOf(edit);
    if (idx >= 0) t.items = t.items.slice(0, idx);
    await tapi(t).session.restart(t.id);
    if (edit.anchor && t.sessionId) t.resumeAt = edit.anchor; else t.sessionId = null; // erste Nachricht: ganz neu
    t.lastUuid = edit.anchor || null;
    rerenderTab(t);
  }
  const queued = !!t.running; // Claude arbeitet noch: liest die Nachricht erst nach dem laufenden Schritt
  appendItem(t, { kind: 'me', queued, text, time: Date.now(), images: imgs.map(a => `data:${a.media};base64,${a.data}`), files: files.map(f => f.name), anchor: t.lastUuid || null });
  t.running = true; setTyping(t); updateComposer();
  saveTabs(); renderList();
  $('#ch-title').textContent = t.title;
  await claudeSend(t, content);
  if (t.resumeAt) { delete t.resumeAt; saveTabs(); } // gilt nur für den Start dieses Zweigs
}
// „Bearbeiten“ an einer eigenen Nachricht: Text ins Eingabefeld, beim Senden geht der Chat ab dieser Stelle neu weiter
const canEdit = (t, it) => it.kind === 'me' && it.anchor !== undefined && !t.host && !t.mirror && !t.deviceChat;
function startEdit(t, it) {
  if (t.running) return toast(_('Bitte warten, bis Claude fertig ist'));
  t.editFrom = it;
  const input = $('#input');
  input.value = it.text || ''; autosize(); input.focus();
  renderEditBar();
}
function renderEditBar() {
  const t = currentTab();
  let bar = $('#edit-bar');
  if (!t?.editFrom) { bar?.remove(); return; }
  if (!bar) { bar = el('div', { id: 'edit-bar', class: 'edit-bar' }); $('#composer').before(bar); }
  fill(bar, el('span', {}, '✎ ' + _('Nachricht bearbeiten – beim Senden geht der Chat ab hier neu weiter (spätere Nachrichten fallen weg, Dateiänderungen von Claude bleiben).')),
    el('button', { class: 'ghost small', onclick: () => { t.editFrom = null; $('#input').value = ''; autosize(); renderEditBar(); } }, _('Abbrechen')));
}
async function runBang(t, text) {
  const command = text.slice(1).trim();
  if (!command) return;
  if (String(t.host || '').startsWith('ssh:')) return toast(_('„!“-Befehle gehen nur auf PCs, nicht auf SSH-Servern'));
  closeCommandPopup();
  rememberInput(text);
  const input = $('#input');
  input.value = ''; autosize(); updateBashMode();
  if (!t.title) t.title = text.replace(/\s+/g, ' ').slice(0, 60);
  t.updated = Date.now(); saveTabs(); renderList();
  const r = await tapi(t).session.bash(plainTab(t), command).catch(e => ({ error: e.message }));
  if (r?.error) toast(r.error);
  else if (r !== true) toast(_('Befehl nicht ausgeführt'));
}
// Eingabe beginnt mit „!“: Feld als Befehlszeile markieren
function updateBashMode() {
  const input = $('#input');
  input?.closest('footer')?.classList.toggle('bash-mode', input.value.startsWith('!'));
}
// Smileys → Emojis (src/renderer/emoji.js), abschaltbar in den Einstellungen
const emojiOn = () => store?.settings?.emoji !== false;
let lastEmoji = null; // letzte Umwandlung beim Tippen (Rücktaste macht sie rückgängig)
// /export: ganzer Chat als Markdown (Nachrichten, Werkzeuge mit Eingabe und Ergebnis, Rückfragen, „!“-Befehle, Zeiten, Kosten)
const fence = s => { const t = String(s ?? ''); const n = Math.max(3, ...(t.match(/`+/g) || []).map(x => x.length + 1)); return '`'.repeat(n) + '\n' + t + '\n' + '`'.repeat(n); };
const stamp = ms => (ms ? new Date(ms).toLocaleString(locale()) : '');
function chatMarkdown(t) {
  const p = profileOf(t), out = [];
  out.push('# ' + (t.title || _('Neuer Chat')), '');
  out.push(`- ${_('Konto')}: ${p?.name || t.profileId || '–'}`, `- ${_('Ordner')}: ${t.cwd || '~'}`, `- ${_('Modell')}: ${t.modelName || t.model || _('Standard')}`,
    `- ${_('Sitzung')}: ${t.sessionId || '–'}`, `- ${_('Exportiert')}: ${stamp(Date.now())} · Swapline ${VERSION}`, '', '---', '');
  for (const it of t.items) {
    switch (it.kind) {
      case 'me': out.push(`### ${_('Du')}${it.from ? ' (' + it.from + ')' : ''}${it.time ? ' · ' + stamp(it.time) : ''}`, '', it.text || '', ''); break;
      case 'ai': out.push(`### Claude${it.time ? ' · ' + stamp(it.time) : ''}`, '', it.text || '', ''); break;
      case 'tool': {
        const input = (it.name === 'Bash' || it.name === 'PowerShell') ? it.input?.command : JSON.stringify(it.input, null, 2);
        out.push(`<details><summary>🔧 ${toolLabel(it.name)}: ${String(toolSummary(it.name, it.input) || '').replace(/[<>]/g, '')}</summary>`, '', fence(input));
        if (it.result) out.push('', it.isError ? _('Fehler') + ':' : _('Ergebnis') + ':', '', fence(it.result));
        out.push('', '</details>', '');
        break;
      }
      case 'bash': out.push(`**! ${it.command}**${Number(it.code) ? ' (' + _('Beendet mit Code {n}', { n: it.code }) + ')' : ''}`, '', fence(it.output || ''), ''); break;
      case 'perm': out.push(`> ❓ ${_('Darf Claude {tool} ausführen?', { tool: it.toolName })}`, '>', ...fence((it.toolName === 'Bash' || it.toolName === 'PowerShell') ? it.input?.command : JSON.stringify(it.input, null, 2)).split('\n').map(l => '> ' + l), `> ${it.answered || _('(offen)')}`, ''); break;
      case 'question': out.push(`> ❓ ${(it.input?.questions || []).map(q => q.question).join(' · ')}`, `> ${it.answered || _('(offen)')}`, ''); break;
      case 'plan': out.push(`> 📋 ${_('Plan')}`, '>', ...String(it.input?.plan || '').split('\n').map(l => '> ' + l), `> ${it.answered || _('(offen)')}`, ''); break;
      case 'recap': out.push(`> ※ Recap: ${it.text}`, ''); break;
      case 'sys': out.push(`*${it.text}*`, ''); break;
      case 'result': out.push(`<sub>${it.text}</sub>`, ''); break;
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}
// Kopie des Chats mit dem ganzen Verlauf (null = nicht lesbar)
async function wholeChat(t) {
  if (t.loading) await loadHistory(t);
  // Chats eines Haupt-PCs: erst den ganzen Verlauf holen
  if (t.olderFrom != null && !t.host) { // alles auf einmal, ohne es anzuzeigen
    const { turns, ...rest } = pageArgs(t, true), r = await api.history.loadSession(rest).catch(() => null);
    if (!r) return null;
    const all = { ...t, id: uid(), items: [], tasks: {} };
    for (const m of r.msgs) ingest(all, m, true);
    return { ...t, items: [...all.items, ...t.items], olderFrom: null };
  }
  for (let i = 0; i < 200 && t.olderFrom != null; i++) { const before = t.olderFrom; await loadOlder(t); if (t.olderFrom === before) break; }
  return t;
}
async function exportChat(t = currentTab()) {
  if (!t) return;
  t = await wholeChat(t);
  if (!t) return toast(_('Ältere Nachrichten konnten nicht geladen werden'));
  const r = await api.exportChat({ name: t.title || 'Chat', content: chatMarkdown(t) });
  if (r?.ok) toast(_('Gespeichert: {p}', { p: r.path })); else if (r?.error) toast(r.error);
}
// /summary: Claude fasst zusammen (fester englischer Auftrag; die Sprechblase zeigt nur „/summary“)
async function summaryChat(t = currentTab()) {
  if (!t) return;
  if (!t.sessionId && !t.items.some(x => x.kind === 'me')) return toast(_('Noch nichts zum Zusammenfassen'));
  if (t.running) return toast(_('Bitte warten, bis Claude fertig ist'));
  appendItem(t, { kind: 'me', text: '/summary', time: Date.now() });
  t.running = true; t.updated = Date.now(); setTyping(t); updateComposer(); saveTabs(); renderList();
  await claudeSend(t, CLAUDE_TEXT.summary);
}
const plainTab = t => ({ id: t.id, hostTab: t.hostTab, profileId: t.profileId, cwd: t.cwd, sessionId: t.sessionId, model: t.model, effort: t.effort, permissionMode: t.permissionMode, ...(t.resumeAt ? { resumeAt: t.resumeAt } : {}) });

function autosize() { const i = $('#input'); i.style.height = 'auto'; i.style.height = Math.min(220, i.scrollHeight) + 'px'; }

// Einstellungen eines Chats ändern -> Prozess neu starten (setzt mit --resume fort)
async function changeTab(patch, note, t = currentTab()) {
  if (!t) return;
  if (t.mirror) { toast(_('Einstellungen dieses Chats ändert der Haupt-PC')); renderChat(); return; }
  if (t.deviceChat) { toast(_('Einstellungen dieses Chats ändert das Gerät')); renderChat(); return; }
  if (t.running) { toast(_('Bitte warten, bis Claude fertig ist')); renderChat(); return; }
  Object.assign(t, patch);
  await tapi(t).session.restart(t.id);
  if (note) appendItem(t, { kind: 'sys', text: note });
  saveTabs(); renderList();
  rerenderTab(t);
}

// ---------- Modals ----------
function modal(cls, title, ...body) {
  const full = FULL_PAGES.includes(cls);
  if (full) { closeMenus(); $('#projects-pop').hidden = true; }
  const close = () => root.replaceChildren();
  const root = $('#modal-root');
  const bg = el('div', { class: 'modal-bg' + (full ? ' full' : ''), onmousedown: e => { if (e.target === bg && !full) close(); } },
    el('div', { class: 'modal ' + cls }, full ? pageTabs(cls) : null, el('h2', {}, title, el('button', { class: 'x', onclick: close, title: _('Schließen') }, '×')), ...body));
  root.replaceChildren(bg);
  return { close, root: bg.firstChild };
}

function pickFolderModal(host = null) {
  const hs = host ? hostStores[host] : null;
  const favorites = hs ? hs.favorites : store.favorites;
  return new Promise(resolve => {
    let done = false;
    let profileId = hs ? hs.activeProfileId || hs.profiles[0]?.id : store.activeProfileId;
    const finish = cwd => { if (done) return; done = true; m.close(); resolve({ cwd, profileId, projectId }); };
    // Aus „Alle Chats“: Projekt gleich mitwählen; hat es einen festen Ordner, startet der Chat sofort dort
    let projectId = null;
    const projs = !host && activeProjectId() === 'all' ? store.projects || [] : [];
    const pq = el('input', { type: 'text', class: 'np-filter', placeholder: _('Projekt oder Gruppe') }), pBox = el('div', { class: 'np' });
    const drawProjs = () => { const q = pq.value.trim().toLowerCase(); fill(pBox, projs.filter(p => (p.name + ' ' + groupName(p)).toLowerCase().includes(q)).map(p => el('button', { class: 'np-p' + (projectId === p.id ? ' sel' : ''), title: p.cwd || _('ohne festen Ordner'), onclick: () => { projectId = projectId === p.id ? null : p.id; if (projectId && p.cwd) return finish(p.cwd); drawProjs(); } }, avatar(p, 'xs'), el('span', {}, p.name), el('small', {}, groupName(p))))); };
    pq.oninput = drawProjs; drawProjs();
    const chips = el('div', { class: 'acc-chips' });
    const drawChips = () => chips.replaceChildren(...hostProfiles(host).map(x => el('button', {
      class: 'acc-chip' + (x.id === profileId ? ' sel' : ''), title: status[pkey(host, x.id)]?.email || '',
      onclick: () => { profileId = x.id; drawChips(); },
    }, avatar(x, 'sm'), x.name, status[pkey(host, x.id)] && !status[pkey(host, x.id)].loggedIn ? el('span', { class: 'muted' }, ' (' + (status[pkey(host, x.id)].ollama ? stateText(status[pkey(host, x.id)]) : _('abgemeldet')) + ')') : '')));
    drawChips();
    const m = modal('pickfolder', host ? _('Neuer Chat auf „{name}“', { name: hostName(host) }) : _('Neuer Chat'),
      el('div', { class: 'hint' }, _('Mit welchem Konto?')), chips,
      projs.length ? el('div', { class: 'hint' }, _('In welchem Projekt? (optional)')) : null, projs.length > 8 ? pq : null, projs.length ? pBox : null,
      el('div', { class: 'hint' }, !host && project(activeProjectId()) ? _('Projekt: {name} – in welchem Ordner soll Claude arbeiten?', { name: project(activeProjectId()).name }) : _('In welchem Ordner soll Claude arbeiten?')),
      el('div', { class: 'pick' },
        host && hostProjectFilter[host] && hs.projects?.find(x => x.id === hostProjectFilter[host])?.cwd ? (() => { const hp = hs.projects.find(x => x.id === hostProjectFilter[host]); return el('button', { class: 'proj-folder', onclick: () => finish(hp.cwd) }, avatar(hp, 'sm'), el('div', {}, _('Projektordner'), el('small', {}, hp.cwd))); })() : null,
        !host && project(activeProjectId())?.cwd ? el('button', { class: 'proj-folder', onclick: () => finish(project(activeProjectId()).cwd) }, avatar(project(activeProjectId()), 'sm'), el('div', {}, _('Projektordner'), el('small', {}, project(activeProjectId()).cwd))) : null,
        ...favorites.map(f => el('button', { onclick: () => finish(f.path) }, el('div', { class: 'folder-ic' }, icon(ICONS.star)), el('div', {}, f.name, el('small', {}, f.path)))),
        // Fernzugriff: Ordner des Haupt-PCs zur Auswahl (ein Datei-Dialog dort ginge ins Leere)
        ...(hs ? (hs.allowedFolders || []).filter(p => !favorites.some(f => f.path === p)).slice(0, 40).map(p => el('button', { onclick: () => finish(p) }, el('div', { class: 'folder-ic' }, icon(ICONS.folder)), el('div', {}, baseName(p), el('small', {}, p))))
          : [el('button', { onclick: async () => { const d = await api.pickFolder(); if (d) finish(d); } }, el('div', { class: 'folder-ic' }, icon(ICONS.folder)), el('div', {}, _('Ordner auswählen …'), el('small', {}, _('beliebiges Projekt'))))]),
        hs?.scope.limited ? null : el('button', { onclick: () => finish('') }, el('div', { class: 'folder-ic' }, '~'), el('div', {}, _('Ohne festen Ordner'), el('small', {}, _('im Benutzerordner'))))));
    // Schließen über × oder Hintergrund = abbrechen
    new MutationObserver((_, obs) => { if (!$('.modal.pickfolder')) { obs.disconnect(); if (!done) { done = true; resolve(null); } } }).observe($('#modal-root'), { childList: true });
  });
}

function openAccounts() {
  modal('accounts', _('Konten'),
    el('div', { class: 'hint' }, _('Jedes Konto hat einen eigenen Konfigurationsordner. Du meldest dich einmal an und kannst danach unten links mit einem Klick wechseln.')),
    el('div', { id: 'acc-list' }),
    el('div', { class: 'row', style: 'margin-top:14px' },
      el('button', { class: 'primary', onclick: openAddProfile }, _('+ Konto hinzufügen')),
      store.profiles.some(isOllama) ? null : el('button', { class: 'ghost add-ollama', title: _('Antworten kommen von einem Modell auf diesem PC, ohne Claude-Konto und ohne Limits'), onclick: addOllama }, _('+ Ollama (lokal) hinzufügen')),
      el('button', { class: 'ghost', onclick: () => refreshStatus() }, _('Status aktualisieren'))));
  renderAccountsList();
}
function renderAccountsList() {
  const box = $('#acc-list'); if (!box) return;
  box.replaceChildren(...store.profiles.map(p => {
    const st = status[p.id];
    const name = el('div', { class: 'name' }, p.name, p.id === store.activeProfileId ? el('span', { class: 'muted', style: 'font-weight:400' }, '  · ' + _('aktiv')) : '');
    return el('div', { class: 'acc' },
      avatar(p),
      el('div', { class: 'meta' },
        name,
        el('div', { class: 'info' + (st?.claudeMissing ? ' warn' : '') }, stateText(st, true)),
        st?.envToken ? el('div', { class: 'info' }, _('angemeldet über Umgebungsvariable CLAUDE_CODE_OAUTH_TOKEN')) : null,
        isOllama(p) ? el('div', { class: 'info' }, _('Antworten kommen von einem Modell auf diesem PC, ohne Claude-Konto und ohne Limits')) : null,
        st?.ollama?.smallContext ? el('div', { class: 'info warn' }, _('Ollama nutzt nur {n} Tokens Kontext, das ist für Claude Code zu wenig. In den Ollama-Einstellungen mindestens 64k wählen.', { n: st.ollama.smallContext })) : null,
        el('div', { class: 'info mono', title: p.configDir }, p.configDir)),
      el('div', { class: 'btns' },
        st?.envToken || isOllama(p) ? null : st?.loggedIn
          ? el('button', { class: 'ghost', onclick: async () => { if (!(await ask(_('Konto „{name}“ abmelden?', { name: p.name }), _('Abmelden')))) return; await api.profiles.logout(p.id); refreshStatus(p.id); } }, _('Abmelden'))
          : el('button', { class: 'primary', onclick: () => startLogin(p) }, _('Anmelden')),
        isOllama(p) ? el('button', { class: 'primary', onclick: openOllamaModels }, _('Modelle')) : null,
        el('button', { class: 'ghost', title: _('Name und Farbe ändern'), onclick: () => openEditProfile(p) }, _('Bearbeiten')),
        p.isDefault ? null : el('button', { class: 'ghost danger', onclick: async () => {
          if (!(await ask(_('Konto „{name}“ aus der App entfernen?\n\nDer Ordner {dir} bleibt erhalten.', { name: p.name, dir: p.configDir }), _('Entfernen')))) return;
          store = await api.profiles.remove(p.id); renderRail(); renderAccountsList(); renderList(); renderUsage();
        } }, _('Entfernen'))));
  }));
}
// Ollama: keine Anmeldung, nur ein eigenes Konto mit eigenem Verlauf
async function addOllama() {
  store = await api.profiles.add({ name: 'Ollama (lokal)', color: '#64748B', provider: 'ollama' });
  const p = store.profiles[store.profiles.length - 1];
  openAccounts(); // Knopf verschwindet, das Konto steht in der Liste
  await refreshStatus(p.id);
  loadModels(p.id);
}
// Modelle in Ollama laden und löschen. Der Download läuft weiter, auch wenn das Fenster zu ist.
let ollamaPull = null; // { name, done, total }
const gb = n => n < 1e9 ? Math.round(n / 1e6) + ' MB' : (n / 1e9).toLocaleString(locale(), { maximumFractionDigits: 1 }) + ' GB';
async function openOllamaModels() {
  const name = el('input', { type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: _('z. B. mimo-v2.6:9b'), style: 'flex:1' });
  const load = async () => {
    const n = name.value.trim().replace(/^ollama\s+(pull|run)\s+/, ''); // ganzer Befehl von der Webseite kopiert
    if (!n) return name.focus();
    const was = ollamaPull;
    if (!was) { ollamaPull = { name: n, done: 0, total: 0 }; drawPull(); } // vorher setzen: Meldungen kommen schon während des Aufrufs
    const r = await api.ollama.pull(n);
    if (r?.error) { if (!was) { ollamaPull = null; drawPull(); } return toast(r.error, null, 8000); }
    name.value = '';
  };
  name.addEventListener('keydown', e => { if (e.key === 'Enter') load(); });
  modal('ollama-models', _('Modelle in Ollama'),
    el('label', { class: 'field' }, el('span', {}, _('Neues Modell laden')), el('div', { class: 'row' }, name, el('button', { class: 'primary load', onclick: load }, _('Laden')))),
    el('p', { class: 'hint' }, _('Name von der Ollama-Webseite eintragen. Das Modell braucht „tools“ und sollte mit etwas Reserve in den Speicher der Grafikkarte passen.'), ' ', el('a', { href: 'https://ollama.com/search?c=tools', target: '_blank' }, _('Modelle suchen'))),
    el('div', { id: 'ollama-pull' }), el('div', { id: 'ollama-list' }));
  name.focus();
  await drawOllamaList();
}
function drawPull() {
  const box = $('#ollama-pull'); if (!box) return;
  const p = ollamaPull, pct = p?.total ? Math.floor(p.done / p.total * 100) : 0;
  fill(box, p ? el('div', { class: 'acc' }, el('div', { class: 'meta' },
    el('div', { class: 'name' }, p.name),
    el('div', { class: 'info' }, !p.total ? _('Download startet …') : p.done >= p.total ? _('Wird geprüft …') : _('{n} % von {size}', { n: pct, size: gb(p.total) })),
    el('div', { class: 'meter' }, el('i', { style: `width:${pct}%` }))),
  el('div', { class: 'btns' }, el('button', { class: 'ghost danger', onclick: () => api.ollama.cancel() }, _('Abbrechen')))) : null);
}
async function drawOllamaList() {
  const r = await api.ollama.list().catch(() => null), box = $('#ollama-list'); if (!box) return;
  if (r?.pulling && !ollamaPull) ollamaPull = { name: r.pulling, done: 0, total: 0 };
  drawPull();
  fill(box, !r?.running ? el('p', { class: 'hint' }, _('Ollama läuft nicht')) : !r.models.length ? el('p', { class: 'hint' }, _('Noch keine Modelle geladen')) : r.models.map(m => el('div', { class: 'acc' },
    el('div', { class: 'meta' }, el('div', { class: 'name' }, m.name), el('div', { class: 'info' }, [m.size > 1e6 ? gb(m.size) : '', m.usable ? '' : _('ohne „tools“, in Swapline nicht nutzbar')].filter(Boolean).join(' · '))),
    el('div', { class: 'btns' }, el('button', { class: 'ghost danger', onclick: async () => {
      if (!(await ask(_('Modell „{name}“ von diesem PC löschen?', { name: m.name }) + '\n\n' + _('Es lässt sich später wieder laden.'), _('Löschen')))) return;
      const d = await api.ollama.remove(m.name);
      if (d?.error) return toast(d.error);
      if (localStorage.getItem(LS_OLLAMA_MODEL) === m.name) localStorage.removeItem(LS_OLLAMA_MODEL);
      toast(_('Modell gelöscht')); ollamaChanged();
    } }, _('Löschen'))))));
}
function ollamaChanged() {
  drawOllamaList();
  for (const p of store.profiles.filter(isOllama)) { refreshStatus(p.id); loadModels(p.id).then(() => { const t = currentTab(); if (t && !t.host && t.profileId === p.id) renderChatChip(t); }); }
}
api.onOllamaPull?.(d => {
  if (d.state === 'loading') { ollamaPull = d; return drawPull(); }
  ollamaPull = null; drawPull();
  if (d.state === 'done') toast(_('✓ Modell „{name}“ geladen', { name: d.name }), null, 8000);
  else toast(d.state === 'cancelled' ? _('Download abgebrochen') : _('Modell „{name}“ ließ sich nicht laden: {e}', { name: d.name, e: d.error }), null, 10000);
  ollamaChanged();
});
// Anmeldung: `claude auth login` öffnet den System-Browser (Anthropics eigener Ablauf).
// Die App zeigt nur den Stand an und fragt danach `claude auth status` ab.
const loginState = {}; // profileId -> letzter Stand
function startLogin(p) {
  loginState[p.id] = { state: 'waiting' };
  api.profiles.login(p.id);
  openLoginModal(p);
}
function openLoginModal(p) {
  modal('login', _('Anmeldung'), el('div', { id: 'login-body', 'data-id': p.id }));
  renderLoginModal();
}
function renderLoginModal() {
  const box = $('#login-body'); if (!box) return;
  const p = profile(box.dataset.id); if (!p) return;
  const ls = loginState[p.id] || {};
  const parts = [el('div', { class: 'row' }, avatar(p), el('div', {}, el('b', {}, p.name), el('div', { class: 'hint' }, p.configDir)))];
  if (ls.state === 'waiting') {
    parts.push(
      el('div', { class: 'login-state' }, el('span', { class: 'spinner' }), _('Bitte im Browser anmelden …')),
      el('p', { class: 'hint' }, _('Claude Code hat deinen Standard-Browser mit der Anmeldeseite von Anthropic geöffnet. Melde dich dort mit dem gewünschten Konto an – danach geht es hier automatisch weiter. Die App sieht und speichert dabei keine Zugangsdaten.')),
      el('p', { class: 'hint' }, _('Tipp: Ist im Browser schon ein anderes Claude-Konto angemeldet, nutze ein privates Fenster oder melde dich dort vorher ab.')),
      el('div', { class: 'row', style: 'margin-top:14px' },
        el('button', { class: 'ghost', title: _('Öffnet ein Konsolenfenster mit „claude auth login“ – dort den Code selbst eingeben'), onclick: () => { api.profiles.loginConsole(p.id); loginState[p.id] = { state: 'console' }; renderLoginModal(); } }, _('Code verlangt? Im Konsolenfenster anmelden')),
        el('button', { class: 'ghost', title: _('Ein Jahr gültiger Token über „claude setup-token“ – Swapline schreibt ihn nur in die Windows-Variable dieses Kontos'), onclick: () => { api.profiles.loginCancel(p.id); loginState[p.id] = { state: 'token' }; renderLoginModal(); } }, _('Mit Token anmelden (ein Jahr gültig)')),
        el('button', { class: 'ghost danger', onclick: () => cancelLoginUI(p.id) }, _('Abbrechen'))));
  }
  if (ls.state === 'token') {
    const tin = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: _('Token einfügen (sk-ant-…)'), style: 'flex:1' });
    const apply = async () => {
      const v = tin.value; tin.value = '';
      const r = await api.profiles.tokenSet(p.id, v);
      if (r?.error) { loginState[p.id] = { state: 'token', error: r.error }; return renderLoginModal(); }
      const st = await api.profiles.status(p.id);
      status[p.id] = st;
      loginState[p.id] = st.loggedIn ? { state: 'done', status: st } : { state: 'token', error: _('Token gesetzt, aber Claude Code meldet noch keine Anmeldung – Token prüfen.') };
      renderRail(); renderAccountsList(); renderLoginModal();
    };
    tin.addEventListener('keydown', e => { if (e.key === 'Enter') apply(); });
    parts.push(
      el('div', { class: 'login-state' }, _('Anmeldung mit Token (ein Jahr gültig)')),
      el('p', { class: 'hint' }, _('1. „Token erzeugen …“ öffnet ein Fenster mit „claude setup-token“ – dort im Browser anmelden, dann zeigt das Fenster den Token. 2. Token kopieren, hier einfügen und „Übernehmen“.')),
      el('div', { class: 'row' }, el('button', { class: 'ghost', onclick: async () => { if (!(await api.profiles.tokenCreate(p.id))) toast(_('Claude Code nicht gefunden – siehe Einstellungen')); } }, _('Token erzeugen …'))),
      el('div', { class: 'row', style: 'margin-top:8px' }, tin, el('button', { class: 'primary', onclick: apply }, _('Übernehmen'))),
      ls.error ? el('p', { class: 'hint', style: 'color:var(--danger)' }, ls.error) : null,
      el('p', { class: 'hint' }, _('Swapline schreibt den Token nur in die Windows-Umgebungsvariable dieses Kontos und speichert ihn nicht. Jedes Konto hat seine eigene Variable. Nur an diesem PC – gekoppelte Geräte sehen ihn nicht.')),
      el('div', { class: 'row', style: 'margin-top:10px' }, el('button', { class: 'ghost', onclick: () => startLogin(p) }, _('Doch normal im Browser anmelden')), el('button', { class: 'ghost', onclick: openAccounts }, _('Zurück'))));
    setTimeout(() => tin.focus(), 0);
  }
  if (ls.state === 'console') {
    parts.push(
      el('div', { class: 'login-state' }, _('Anmeldung läuft im Konsolenfenster')),
      el('p', { class: 'hint' }, _('Folge den Anweisungen im Konsolenfenster von Claude Code und gib den Code dort ein. Danach hier auf „Status prüfen“ klicken.')),
      el('div', { class: 'row', style: 'margin-top:14px' },
        el('button', { class: 'primary', onclick: async () => {
          const st = await api.profiles.status(p.id);
          status[p.id] = st;
          loginState[p.id] = st.loggedIn ? { state: 'done', status: st } : { state: 'console', notYet: true };
          renderRail(); renderAccountsList(); renderLoginModal();
        } }, _('Status prüfen')),
        el('button', { class: 'ghost', onclick: openAccounts }, _('Zurück'))),
      ls.notYet ? el('p', { class: 'hint', style: 'color:var(--danger)' }, _('Noch nicht angemeldet.')) : null);
  }
  if (ls.state === 'done') {
    parts.push(el('div', { class: 'login-state ok' }, _('✓ Angemeldet'), ls.status?.email ? el('span', { class: 'muted' }, ' ' + _('als {email}', { email: ls.status.email })) : ''),
      el('div', { class: 'hint' }, [planLabel(ls.status || {}), ls.status?.orgName].filter(Boolean).join(' · ')),
      el('div', { class: 'row', style: 'margin-top:14px' },
        el('button', { class: 'primary', onclick: async () => { $('#modal-root').replaceChildren(); await switchProfile(p.id); } }, _('Zu diesem Konto wechseln')),
        el('button', { class: 'ghost', onclick: openAccounts }, _('Zur Kontenübersicht'))));
  }
  if (ls.state === 'error' || ls.state === 'cancelled') {
    parts.push(el('div', { class: 'login-state err' }, ls.state === 'cancelled' ? _('Anmeldung abgebrochen.') : _('Anmeldung fehlgeschlagen.')),
      ls.error ? el('p', { class: 'hint' }, ls.error) : null,
      el('div', { class: 'row', style: 'margin-top:14px' },
        el('button', { class: 'primary', onclick: () => startLogin(p) }, _('Erneut versuchen')),
        el('button', { class: 'ghost', onclick: () => { api.profiles.loginConsole(p.id); loginState[p.id] = { state: 'console' }; renderLoginModal(); } }, _('Im Konsolenfenster anmelden')),
        el('button', { class: 'ghost', title: _('Ein Jahr gültiger Token über „claude setup-token“ – Swapline schreibt ihn nur in die Windows-Variable dieses Kontos'), onclick: () => { api.profiles.loginCancel(p.id); loginState[p.id] = { state: 'token' }; renderLoginModal(); } }, _('Mit Token anmelden (ein Jahr gültig)')),
        el('button', { class: 'ghost', onclick: openAccounts }, _('Zurück'))));
  }
  fill(box, parts);
}
function cancelLoginUI(id) { api.profiles.loginCancel(id); loginState[id] = { state: 'cancelled' }; renderLoginModal(); }
// Dialog geschlossen (×, Hintergrund, Esc) -> laufende Anmeldung abbrechen
new MutationObserver(() => {
  const open = $('#login-body')?.dataset.id;
  for (const [id, ls] of Object.entries(loginState)) {
    if (ls.state === 'waiting' && id !== open) { api.profiles.loginCancel(id); loginState[id] = { state: 'cancelled' }; }
  }
}).observe($('#modal-root'), { childList: true, subtree: true });

api.onLogin(d => {
  const prev = loginState[d.id] || {};
  if (prev.state === 'cancelled' && d.state === 'error') return;
  loginState[d.id] = { ...prev, ...d };
  if (d.state === 'done') { status[d.id] = d.status; renderRail(); renderAccountsList(); toast(_('✓ {name} angemeldet', { name: profile(d.id)?.name || '' })); }
  renderLoginModal();
});

function profileForm(initial, onSave, saveLabel) {
  let color = initial.color || COLORS[store.profiles.length % COLORS.length];
  const name = el('input', { type: 'text', value: initial.name || '', placeholder: _('z. B. Privat, Arbeit, Kunde X') });
  const colors = el('div', { class: 'colors' });
  const drawColors = () => colors.replaceChildren(...COLORS.map(c => el('button', { class: c === color ? 'sel' : '', style: `background:${c}`, onclick: () => { color = c; drawColors(); } })));
  drawColors();
  // Anmeldung mit Token (claude setup-token): nur beim Bearbeiten. Swapline schreibt den Token in die Windows-Variable des
  // Kontos und behält ihn nicht – das Feld wird sofort geleert.
  const st0 = initial.id ? status[initial.id] : null;
  const envBox = st0?.envTokenAvailable ? el('input', { type: 'checkbox', checked: typeof initial.envToken === 'boolean' ? initial.envToken : true }) : null;
  const tokenIn = el('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: _('Token einfügen (sk-ant-…)'), style: 'flex:1' });
  const tokenBox = initial.id && !isOllama(initial) ? el('div', { class: 'field', style: 'margin-top:10px' },
    el('span', {}, _('Anmeldung mit Token (ein Jahr gültig)')),
    el('p', { class: 'hint' }, st0?.envTokenAvailable ? _('Token ist gesetzt (Windows-Variable {name}).', { name: st0.tokenVar }) : _('Kein Token gesetzt – das Konto nutzt die normale Anmeldung.')),
    el('div', { class: 'row' },
      el('button', { class: 'ghost', title: _('Öffnet ein Fenster mit „claude setup-token“ – dort anmelden und den Token kopieren'), onclick: async () => { if (await api.profiles.tokenCreate(initial.id)) toast(_('Token im neuen Fenster kopieren und hier einfügen')); } }, _('Token erzeugen …')),
      tokenIn,
      el('button', { class: 'primary', onclick: async () => {
        const v = tokenIn.value; tokenIn.value = '';
        const r = await api.profiles.tokenSet(initial.id, v);
        if (r?.error) return toast(r.error);
        toast(_('Token gesetzt – gilt für neu gestartete Chats')); m.close(); await refreshStatus(initial.id); openEditProfile(profile(initial.id));
      } }, _('Übernehmen')),
      st0?.envTokenAvailable ? el('button', { class: 'ghost danger', onclick: async () => {
        if (!(await ask(_('Token dieses Kontos aus Windows entfernen?'), _('Entfernen')))) return;
        await api.profiles.tokenClear(initial.id); toast(_('Token entfernt')); m.close(); await refreshStatus(initial.id); openEditProfile(profile(initial.id));
      } }, _('Entfernen')) : null),
    envBox ? el('label', { class: 'row', style: 'margin-top:6px' }, envBox, _('Token für dieses Konto verwenden')) : null,
    el('p', { class: 'hint' }, _('Swapline schreibt den Token nur in die Windows-Umgebungsvariable dieses Kontos und speichert ihn nicht. Jedes Konto hat seine eigene Variable. Nur an diesem PC – gekoppelte Geräte sehen ihn nicht.'))) : null;
  const m = modal('profile', initial.id ? _('Konto bearbeiten') : _('Neues Konto'),
    el('label', { class: 'field' }, el('span', {}, _('Name')), name),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Farbe')), colors),
    initial.id ? null : el('div', { class: 'hint' }, _('Danach öffnet Claude Code deinen Browser mit der Anmeldeseite von Anthropic. Ist dort schon ein anderes Claude-Konto angemeldet, nutze ein privates Fenster.')),
    tokenBox,
    el('div', { class: 'row', style: 'margin-top:16px' },
      el('button', { class: 'primary save', onclick: async () => { if (!name.value.trim()) return name.focus(); await onSave({ name: name.value.trim(), color, ...(envBox ? { envToken: envBox.checked } : {}) }); m.close(); } }, saveLabel)));
  name.focus();
  name.addEventListener('keydown', e => { if (e.key === 'Enter') m.root.querySelector('.save').click(); });
}
function openAddProfile() {
  profileForm({}, async data => {
    store = await api.profiles.add(data);
    const p = store.profiles[store.profiles.length - 1];
    status[p.id] = { loggedIn: false };
    renderRail();
    startLogin(p);
  }, _('Anlegen und anmelden'));
}
function openEditProfile(p) {
  profileForm(p, async data => { store = await api.profiles.update(p.id, data); refreshStatus(p.id); renderRail(); renderList(); renderChat(); openAccounts(); }, _('Speichern'));
}

// Ton-Auswahl: Vorschau beim Wechseln; „on“ aus älteren Versionen wird als Glocke angezeigt
// ---------- Erweiterungen: Plugins (installiert / verfügbar) und Skills & Befehle des aktiven Kontos ----------
let extState = { tab: 'installed', data: null, q: '', busy: '' };
async function openExtensions(tab) {
  if (tab) extState.tab = tab;
  const pid = store.activeProfileId;
  const p = profile(pid);
  const body = el('div', { class: 'ext-body' });
  const head = el('div', { class: 'ext-head' });
  modal('extensions', _('Erweiterungen'), el('div', { class: 'hint' }, _('Konto: {name} – Plugins und Skills gelten pro Konto. Änderungen wirken in neuen bzw. neu gestarteten Chats.', { name: p.name })), head, body);
  const search = el('input', { type: 'search', class: 'ext-search', placeholder: _('Suchen …'), value: extState.q });
  search.addEventListener('input', () => { extState.q = search.value; draw(); });
  const tabsEl = el('div', { class: 'seg ext-seg' });
  const drawTabs = () => fill(tabsEl, [['installed', _('Installiert')], ['available', _('Verfügbar')], ['skills', _('Skills & Befehle')]].map(([k, l]) =>
    el('button', { class: extState.tab === k ? 'active' : '', onclick: () => {
      extState.tab = k; drawTabs(); draw();
      // Befehlsliste nachladen und danach neu zeichnen, falls sie noch fehlt
      if (k === 'skills' && !modelInfo[pid]?.commands) loadModels(pid).then(() => { if (extState.tab === 'skills' && $('.modal.extensions')) draw(); });
    } }, l)));
  drawTabs();
  fill(head, tabsEl, search);
  const match = (...s) => !extState.q || s.some(x => (x || '').toLowerCase().includes(extState.q.toLowerCase()));
  const act = async (action, id) => {
    extState.busy = id; draw();
    const r = await api.extensions.action(pid, action, id);
    extState.busy = '';
    if (r.cancelled) return draw();
    toast(r.ok ? '✓ ' + id + ': ' + { install: _('installiert'), uninstall: _('entfernt'), enable: _('aktiviert'), disable: _('deaktiviert') }[action] : _('Fehler: {e}', { e: r.error }));
    extState.data = null; delete modelInfo[pid]; loadModels(pid);
    load();
  };
  function draw() {
    const d = extState.data;
    if (extState.tab === 'skills') {
      const cmds = (modelInfo[pid]?.commands || []).filter(c => match(c.name, c.description));
      const plugin = cmds.filter(c => c.name.includes(':')), own = cmds.filter(c => !c.name.includes(':'));
      const row = c => el('div', { class: 'ext-row' }, el('div', { class: 'ext-text' }, el('b', { class: 'mono' }, '/' + c.name), el('small', {}, c.description || '–')),
        el('button', { class: 'ghost', title: _('Im Eingabefeld einfügen'), onclick: () => { $('#modal-root').replaceChildren(); const i = $('#input'); if (i) { i.value = '/' + c.name + ' '; i.focus(); autosize(); } } }, _('Verwenden')));
      return fill(body, !modelInfo[pid] ? el('div', { class: 'list-empty' }, _('Wird geladen …')) : [
        el('div', { class: 'list-section' }, _('Aus Plugins ({n})', { n: plugin.length })), plugin.map(row),
        el('div', { class: 'list-section' }, _('Eingebaut und eigene Skills ({n})', { n: own.length })), own.map(row)]);
    }
    if (!d) return fill(body, el('div', { class: 'list-empty' }, _('Lade Plugins über Claude Code …')));
    if (d.error) return fill(body, el('div', { class: 'list-empty' }, _('Fehler: {e}', { e: d.error })));
    if (extState.tab === 'installed') {
      const list = d.installed.filter(x => match(x.id));
      return fill(body, list.length ? list.map(x => el('div', { class: 'ext-row' + (x.enabled ? '' : ' off') },
        el('div', { class: 'ext-text' }, el('b', {}, x.id.split('@')[0]),
          el('small', {}, [x.id.split('@')[1], x.version && x.version !== 'unknown' ? 'v' + x.version : null, x.scope === 'project' ? _('Projekt') : null, x.mcp.length ? 'MCP: ' + x.mcp.join(', ') : null, x.enabled ? _('aktiv') : _('deaktiviert')].filter(Boolean).join(' · '))),
        extState.busy === x.id ? el('span', { class: 'spinner' }) : [
          el('button', { class: 'ghost', onclick: () => act(x.enabled ? 'disable' : 'enable', x.id) }, x.enabled ? _('Deaktivieren') : _('Aktivieren')),
          el('button', { class: 'ghost danger', onclick: () => act('uninstall', x.id) }, _('Entfernen'))])) : el('div', { class: 'list-empty' }, _('Keine Plugins installiert.')));
    }
    const inst = new Set(d.installed.map(x => x.id));
    const list = d.available.filter(x => match(x.id, x.name, x.description)).slice(0, 150);
    fill(body, el('div', { class: 'hint' }, _('{n} Plugins aus den Marktplätzen von Claude Code', { n: d.available.length }) + (list.length === 150 ? ' – ' + _('zeige die ersten 150, Suche grenzt ein') : '')),
      list.map(x => el('div', { class: 'ext-row' }, el('div', { class: 'ext-text' }, el('b', {}, x.name || x.id), el('small', {}, x.description || x.id)),
        inst.has(x.id) ? el('span', { class: 'ext-badge' }, _('✓ installiert'))
          : extState.busy === x.id ? el('span', { class: 'spinner' }) : el('button', { class: 'ghost', onclick: () => act('install', x.id) }, _('Installieren')))));
  }
  async function load() {
    draw();
    if (!modelInfo[pid]) loadModels(pid).then(() => { if (extState.tab === 'skills') draw(); });
    if (!extState.data) { const d = await api.extensions.list(pid); extState.data = d; }
    if ($('.modal.extensions')) draw();
  }
  load();
}
function soundSelect() {
  const opts = [['off', _('Kein Ton')], ...Object.entries(SOUNDS).map(([k, s]) => [k, _(s.label)]), ['system', _('Windows-Standard')]];
  const e = el('select', {}, opts.map(([v, l]) => el('option', { value: v, selected: soundSetting() === v }, l)));
  e.addEventListener('change', async () => {
    const r = await api.setSettings({ sound: e.value });
    if (r.rejected) { e.value = soundSetting(); return toast(_('Nicht übernommen')); }
    store = r; playSound(e.value);
  });
  return e;
}
// Einstellungen → „Chats sichern“
function backupRow() {
  const box = el('div', {});
  const act = async (e, f) => { const b = e.currentTarget; b.disabled = true; const r = await f().catch(() => null); if (r?.error) toast(r.error, null, 8000); draw(r || await api.backup.info()); return r; };
  const draw = i => {
    const cb = el('input', { type: 'checkbox', checked: i.on, onchange: e => act(e, () => api.backup.set(cb.checked)) });
    const lost = el('button', { class: 'ghost', hidden: true, onclick: openLostChats });
    fill(box, el('label', { class: 'row', style: 'margin:6px 0 2px' }, cb, _('Chats automatisch sichern')),
      el('p', { class: 'hint' }, _('Kopiert die Verläufe aller Konten beim Start und alle 30 Minuten in diesen Ordner. Claude Code löscht Verläufe normalerweise nach 30 Tagen ohne Nutzung, die Sicherung bleibt. Sie ist nicht verschlüsselt und enthält keine Anmeldedaten.')),
      el('div', { class: 'folder-row' }, el('span', { class: 'mono', title: i.dir }, i.dir),
        el('button', { class: 'ghost', onclick: e => act(e, api.backup.pick) }, _('Wählen …')),
        el('button', { class: 'ghost', disabled: !i.count, onclick: () => api.openPath(i.dir) }, _('Öffnen'))),
      el('div', { class: 'row', style: 'margin-top:8px' },
        el('span', { class: 'hint backup-state', style: 'flex:1' }, i.errors ? _('Beim letzten Sichern gab es Fehler. Ist der Ordner erreichbar und genug Platz frei?') : i.at ? _('Zuletzt gesichert: {t} · {n} Chats, {s}', { t: stamp(i.at), n: i.count, s: fmtSize(i.size) }) : _('Noch nichts gesichert')),
        lost, el('button', { class: 'ghost', onclick: e => act(e, api.backup.run) }, _('Jetzt sichern'))));
    if (i.count) api.backup.lost().then(l => { if (l.length) { lost.textContent = _('Zurückholen ({n})', { n: l.length }); lost.hidden = false; } }).catch(() => {});
  };
  api.backup.info().then(draw).catch(() => {});
  return box;
}
// Gesicherte Chats, die Claude Code nicht mehr hat
async function openLostChats() {
  const list = await api.backup.lost().catch(() => []);
  const rows = list.slice(0, 300).map(h => el('div', { class: 'row lost-chat' },
    el('div', { style: 'flex:1;min-width:0' }, el('b', {}, sessionTitle(h)), el('div', { class: 'hint' }, [h.profile, h.cwd, stamp(h.mtime)].filter(Boolean).join(' · '))),
    el('button', { class: 'ghost', onclick: async e => {
      const b = e.currentTarget; b.disabled = true;
      if (!(await api.backup.restore({ profileId: h.profileId, sessionId: h.sessionId }).catch(() => null))?.ok) { b.disabled = false; return toast(_('Der Chat ließ sich nicht zurückholen')); }
      historyCache = {}; m.close(); toast(_('Verlauf aus der Sicherung zurückgeholt')); resumeFromHistory(h);
    } }, _('Zurückholen'))));
  const m = modal('lost-chats', _('Chats aus der Sicherung'), el('p', { class: 'hint' }, _('Diese Chats sind gesichert, bei Claude Code aber nicht mehr vorhanden.')), ...(rows.length ? rows : [el('p', {}, _('Keine Chats zum Zurückholen'))]));
}
function openSettings() {
  const s = store.settings;
  const pid = (isOllama(activeProfile()) && store.profiles.find(p => !isOllama(p)) || activeProfile()).id; // Vorgaben gelten für Claude-Konten
  const defEff = modelInfo[pid]?.effortLevel;
  // Standard zuerst, dann die gemeldeten Modelle
  const modelOptions = () => {
    const defName = defaultModelName(pid);
    const modelOpts = (modelInfo[pid]?.models || []).filter(m => m.value !== 'default').map(m => [m.value, m.displayName]);
    // Ersatzliste, falls Claude Code (noch) keine Modelle gemeldet hat – sonst kommt die Liste immer von Claude Code selbst
    if (!modelOpts.length) modelOpts.push(...FALLBACK_MODELS);
    return [['', _('Standard') + (defName ? ' · ' + defName : ' ' + _('(laut Konto)'))], ...modelOpts];
  };
  const sel = (key, opts) => {
    const e = el('select', {}, opts.map(([v, l]) => el('option', { value: v, selected: (s[key] || '') === v }, l)));
    e.addEventListener('change', async () => {
      const r = await api.setSettings({ [key]: e.value }); // „Alles erlauben“ bestätigt der Hauptprozess per Dialog
      store = r;
      if (r.rejected) { e.value = s[key] || ''; toast(_('Nicht übernommen')); return; }
      if (key === 'theme') applyTheme();
      if (key === 'toolView') renderMessages();
    });
    return e;
  };
  // Beim Öffnen frisch abfragen: nach einem Update von Claude Code oder am Konto ändern sich Standard und Liste
  const modelSel = sel('model', modelOptions());
  loadModels(pid, true).then(info => {
    if (!info?.models?.length || !modelSel.isConnected) return;
    const cur = modelSel.value;
    fill(modelSel, modelOptions().map(([v, l]) => el('option', { value: v, selected: cur === v }, l)));
    const t = currentTab(); if (t && !t.host && t.profileId === pid) renderChatChip(t);
  });
  // Sprache der Oberfläche: wird beim Neuladen übernommen (sofort, wenn gerade kein Chat arbeitet)
  const langSel = el('select', {}, [['auto', _('Wie System')], ['de', 'Deutsch'], ['en', 'English'], ['tr', 'Türkçe']].map(([v, l]) => el('option', { value: v, selected: (s.language || 'auto') === v }, l)));
  langSel.addEventListener('change', async () => {
    const r = await api.setSettings({ language: langSel.value });
    if (r.rejected) { langSel.value = s.language || 'auto'; return toast(_('Nicht übernommen')); }
    store = r;
    if (!tabs.some(t => t.running || bgRunning(t))) location.reload();
    else toast(_('Sprache wird beim nächsten Start übernommen'));
  });
  // Pfad zu claude.exe nur per Datei-Dialog (der Hauptprozess prüft den Dateinamen)
  const path = el('div', { class: 'folder-row' });
  const drawPath = () => fill(path,
    el('span', { class: 'mono ' + (store.settings.claudePath ? '' : 'muted') }, store.settings.claudePath || _('automatisch (~/.local/bin/claude.exe oder PATH)')),
    el('button', { class: 'ghost', onclick: async () => { const r = await api.pickClaude(); store = r; if (r.rejected) toast(r.rejected); drawPath(); } }, _('Wählen …')),
    store.settings.claudePath ? el('button', { class: 'ghost', onclick: async () => { store = await api.setSettings({ claudePath: '' }); drawPath(); } }, _('Automatisch')) : null);
  drawPath();
  // Trennlinie als Klasse: „.box > * + *“ ließ den Browser bei jeder neuen Nachricht den ganzen Chat neu berechnen
  const sect = (title, ...rows) => { const b = el('div', { class: 'box' }, rows); [...b.children].slice(1).forEach(x => x.classList.add('sep')); return [el('h3', {}, title), b]; };
  const accents = { blau: _('Blau'), gruen: _('Grün'), violett: _('Violett'), grau: _('Grau') };
  const accentRow = el('div', { class: 'accs' }, ACCENTS.map(k => el('button', { style: `background:var(--a-${k})`, title: accents[k], 'aria-label': accents[k], 'aria-pressed': String(accent() === k), onclick: e => { uiSet('accent', k); applyAccent(); accentRow.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === e.currentTarget))); } })));
  modal('settings', _('Einstellungen'),
    ...sect(_('Aussehen'),
    el('label', { class: 'field' }, el('span', {}, _('Sprache')), langSel),
    el('label', { class: 'field' }, el('span', {}, _('Darstellung')), sel('theme', [['system', _('Wie System')], ['light', _('Hell')], ['dark', _('Dunkel')]])),
    (() => { const z = el('select', {}, ZOOMS.map(v => el('option', { value: String(v), selected: zoomPref() === v }, v === 'auto' ? _('Automatisch (nach Fenstergröße)') : Math.round(v * 100) + ' %')));
      z.onchange = () => { uiSet('zoom', z.value === 'auto' ? 'auto' : Number(z.value)); applyZoom(); };
      return el('label', { class: 'field' }, el('span', {}, _('Größe der Oberfläche'), el('small', { class: 'hint' }, _('Auch mit Strg + Plus, Minus und 0'))), z); })(),
    el('div', { class: 'field' }, el('span', {}, _('Akzentfarbe')), accentRow),
    ...xmasRows()),
    ...sect(_('Neue Chats'),
    el('label', { class: 'field' }, el('span', {}, _('Modell für neue Chats')), modelSel),
    el('label', { class: 'field' }, el('span', {}, _('Aufwand für neue Chats')), sel('effort', [['', _('Standard') + (defEff ? ' · ' + effortName(defEff) : ' ' + _('(laut Konto)'))], ...Object.keys(EFFORT_LABEL).map(k => [k, effortName(k)])])),
    el('p', { class: 'hint' }, _('„Standard“ richtet sich nach dem Konto: Modell laut Claude-Empfehlung, Aufwand laut effortLevel in den Claude-Einstellungen des Kontos.')),
    (() => { const cb = el('input', { type: 'checkbox', checked: store.settings.helpers === true }); cb.onchange = async () => { store = await api.setSettings({ helpers: cb.checked }); toast(_('Gilt für neu gestartete Chats')); };
      return el('div', {}, el('label', { class: 'row', style: 'margin:6px 0 2px' }, cb, _('Kleine Aufgaben an günstigere Modelle abgeben')),
        el('p', { class: 'hint' }, _('Claude gibt leichte Aufgaben (Tests laufen lassen, suchen, Logs zusammenfassen) an Haiku und mittlere (kleine Änderungen, einfache Tests) an Sonnet ab – das spart Nutzung des großen Modells. Gleiches Konto und gleiche Rückfragen wie im Chat.'))); })(),
    (() => { const cb = el('input', { type: 'checkbox', checked: store.settings.artifacts !== false }); cb.onchange = async () => { store = await api.setSettings({ artifacts: cb.checked }); toast(_('Gilt für neu gestartete Chats')); };
      return el('div', {}, el('label', { class: 'row', style: 'margin:6px 0 2px' }, cb, _('Artefakte')),
        el('p', { class: 'hint' }, _('Claude legt Seiten, Diagramme und Berichte, um die du bittest, als Datei im Ordner „artifacts“ an. Swapline zeigt sie neben dem Chat.'))); })(),
    el('label', { class: 'field' }, el('span', {}, _('Berechtigungen für neue Chats')), sel('permissionMode', [['default', _('Nachfragen')], ['acceptEdits', _('Änderungen erlauben')], ['plan', _('Nur planen')], ['bypassPermissions', _('Alles erlauben (--dangerously-skip-permissions)')]])),
    store.bypassAcknowledged ? el('div', { class: 'row' },
      el('span', { class: 'hint', style: 'flex:1' }, _('Die Warnung zu „Alles erlauben“ wurde bestätigt und erscheint nicht mehr.')),
      el('button', { class: 'ghost', onclick: async e => { store = await api.resetBypassWarning(); e.target.closest('.row').remove(); toast(_('Warnung erscheint beim nächsten Mal wieder')); } }, _('Wieder anzeigen'))) : null),
    ...sect(_('Chat'),
    (() => { const cb = el('input', { type: 'checkbox', checked: emojiOn() }); cb.onchange = async () => { store = await api.setSettings({ emoji: cb.checked }); renderMessages(); };
      return el('label', { class: 'row', style: 'margin:6px 0 10px' }, cb, _('Smileys in Emojis umwandeln (:D → 😄, ;) → 😉, <3 → ❤️)')); })(),
    el('label', { class: 'field' }, el('span', {}, _('Werkzeug-Aufrufe im Chat (Befehle, Lesen, Bearbeiten …)')), sel('toolView', [['all', _('Alle anzeigen')], ['compact', _('Kompakt – zu einer Zeile zusammengefasst')], ['hidden', _('Ausblenden – nur Nachrichten und Antworten')]]))),
    ...(api.backup ? sect(_('Chats sichern'), backupRow()) : []),
    ...sect(_('Vorlesen'),
    (() => {
      const vs = speechSynthesis.getVoices();
      const voice = el('select', {}, el('option', { value: '' }, _('Automatisch (Sprache der Oberfläche)')), ...vs.map(v => el('option', { value: v.name, selected: store.settings.voice === v.name }, `${v.name} (${v.lang})`)));
      voice.onchange = async () => { store = await api.setSettings({ voice: voice.value }); };
      const rate = el('input', { type: 'range', min: '0.5', max: '2', step: '0.1', value: String(store.settings.speakRate || 1), style: 'flex:1' });
      rate.onchange = async () => { store = await api.setSettings({ speakRate: Number(rate.value) }); };
      const sp = el('input', { type: 'checkbox', checked: speakOn() }); sp.onchange = async () => { store = await api.setSettings({ speak: sp.checked }); if (!sp.checked) stopSpeech(); updateSpeechButtons(); };
      const test = el('button', { class: 'ghost', onclick: () => { stopSpeech(); speakChunk(_('So klingt Swapline, wenn es Antworten vorliest.')); } }, _('Probehören'));
      return el('div', {}, el('label', { class: 'row', style: 'margin:6px 0 2px' }, sp, _('Antworten vorlesen (🔊 auch oben im Chat)')),
        el('div', { class: 'row' }, el('span', { class: 'hint', style: 'width:70px' }, _('Stimme')), voice, test),
        el('div', { class: 'row' }, el('span', { class: 'hint', style: 'width:70px' }, _('Tempo')), rate),
        el('p', { class: 'hint' }, _('Windows-Stimmen, offline. Weitere Stimmen: Windows-Einstellungen → Zeit und Sprache → Sprache → Sprachpaket mit „Sprachausgabe“. 🎙 oben im Chat startet den Gesprächsmodus.')));
    })()),
    ...sect(_('Benachrichtigungen'),
    el('label', { class: 'field' }, el('span', {}, _('Benachrichtigung bei fertiger Antwort')), sel('notify', [['background', _('Wenn der Chat nicht im Blick ist (Standard)')], ['always', _('Immer')], ['off', _('Aus')]])),
    el('div', { class: 'row' },
      el('label', { class: 'field', style: 'flex:1;margin:0' }, el('span', {}, _('Ton')), soundSelect()),
      el('label', { class: 'field', style: 'flex:1;margin:0' }, el('span', {}, _('Anzeige')), sel('notifyStay', [['sticky', _('Bleibt, bis ich klicke')], ['auto', _('Verschwindet von selbst')]])),
      el('button', { class: 'ghost', style: 'align-self:flex-end', title: _('Benachrichtigung und Ton jetzt ausprobieren'), onclick: () => {
        api.notify({ title: 'Swapline', body: _('So sieht eine Benachrichtigung aus.'), silent: soundSetting() !== 'system' });
        playSound();
      } }, _('Testen')))),
    ...sect(_('Updates'),
    el('div', { class: 'field' }, el('span', { class: 'hint' }, _('Pfad zu Claude Code (claude.exe)')), path),
    el('div', { class: 'row' },
      el('label', { class: 'field', style: 'flex:1;margin:0' }, el('span', {}, _('Updates')), (() => {
        const mode = s.updateMode || 'notify';
        const e = el('select', { disabled: !updateInfo.supported }, [['notify', _('Nur benachrichtigen (Standard)')], ['auto', _('Automatisch laden und beim Neustart installieren')], ['off', _('Aus')]].map(([v, l]) => el('option', { value: v, selected: mode === v }, l)));
        e.addEventListener('change', async () => { store = await api.setSettings({ updateMode: e.value }); });
        return e;
      })()),
      el('button', { class: 'ghost', style: 'align-self:flex-end', disabled: !updateInfo.supported, onclick: () => api.update.check() }, _('Jetzt prüfen')),
      el('button', { id: 'update-restart', class: 'primary', style: 'align-self:flex-end', hidden: !['ready', 'available'].includes(updateInfo.status), onclick: installUpdate }, updateInfo.status === 'ready' ? _('Jetzt neu starten') : _('Herunterladen'))),
    el('p', { class: 'hint', id: 'update-info' }, updateText()),
    el('p', { class: 'hint' }, _('Swapline fragt dazu nur bei GitHub (github.com/ARFEP-IT-Service/Swapline) nach neuen Versionen – ohne Konto- oder Nutzungsdaten.')),
    api.claudeUpdate ? el('div', { class: 'row' },
      el('p', { class: 'hint', id: 'cc-info', style: 'flex:1;margin:0' }, ccText()),
      el('button', { id: 'cc-check', class: 'ghost', disabled: ['checking', 'installing'].includes(ccInfo.status), onclick: () => api.claudeUpdate.check() }, _('Claude Code prüfen')),
      el('button', { id: 'cc-install', class: 'primary', title: CC_HINT(), hidden: ccInfo.status !== 'available', onclick: installClaudeUpdate }, _('Aktualisieren'))) : null,
    api.claudeUpdate ? el('p', { class: 'hint' }, _('Für Claude Code fragt Swapline bei Anthropic (downloads.claude.ai) nur die neueste Versionsnummer ab.') + ' ' + CC_HINT()) : null),
    ...sect(_('Über Swapline'), el('div', { class: 'about' },
      el('img', { src: BRAND.logo(isDark()), alt: 'ARFEP' }),
      el('div', {},
        el('p', {}, el('b', {}, `Swapline ${VERSION}`), ' – Open Source (MIT)'),
        el('p', { class: 'muted' }, `by ${BRAND.company}, ${BRAND.city}`),
        el('p', {}, el('a', { href: BRAND.website, style: 'color:var(--accent)' }, 'arfep.de'), ' · ',
          el('a', { href: BRAND.contact, style: 'color:var(--accent)' }, _('IT-Hilfe anfragen')), ' · ',
          el('a', { href: BRAND.repo, style: 'color:var(--accent)' }, 'GitHub')))),
    el('p', { class: 'hint' }, _('Inoffizielles Projekt, nicht mit Anthropic verbunden. „Claude“ ist eine Marke von Anthropic.'))));
}

// ---------- Fernzugriff ----------
// Dieser PC als Haupt-PC (andere Geräte verbinden sich) bzw. Verbindung zu einem Haupt-PC. Im Fernzugriff
// zeigt Swapline Chats und Konten des Haupt-PCs; Claude läuft dort.
let remoteState = null, pairCode = null, remoteTimer = null;
let pairQrUrl = null; // QR-Code (SVG vom Hauptprozess) für die Swapline-App auf dem Handy
let pairLinkText = null; // Kopplungslink (wie im QR-Code) für einen anderen PC
async function openRemote() {
  remoteState = await api.remote.info();
  modal('remote', _('Fernzugriff'), el('div', { id: 'remote-body' }));
  drawRemote();
  clearInterval(remoteTimer);
  // Countdown des Kopplungscodes; endet, sobald das Fenster zu ist
  remoteTimer = setInterval(() => { if (!$('.modal.remote')) { clearInterval(remoteTimer); if (pairCode) api.remote.pairCancel(); pairCode = null; return; } if (pairCode) drawRemote(); }, 1000);
}
// Freigabe je Gerät: Konten, Projekte, einzelne Chats (durchgesetzt vom Haupt-PC bei jeder Anfrage)
function scopeText(sc) {
  if (!sc || (sc.profiles === null && sc.projects === null)) return _('alles');
  const parts = [];
  if (sc.profiles !== null) parts.push(sc.profiles.length === 1 ? _('1 Konto') : _('{n} Konten', { n: sc.profiles.length }));
  if (sc.projects !== null) {
    parts.push(sc.projects.length === 1 ? _('1 Projekt') : _('{n} Projekte', { n: sc.projects.length }));
    parts.push(sc.chats.length === 1 ? _('1 Chat') : _('{n} Chats', { n: sc.chats.length }));
  }
  return parts.join(', ');
}
// Verlauf aller Konten dieses PCs (für die Chat-Auswahl): sessionId -> { title, profile, cwd }
async function allHistory() {
  const map = new Map();
  for (const p of store.profiles) for (const h of await api.history.list(p.id)) map.set(h.sessionId, { ...h, profile: p });
  return map;
}
async function openScopeEditor(d) {
  const sc = { profiles: d.scope.profiles === null ? null : [...d.scope.profiles], projects: d.scope.projects === null ? null : [...d.scope.projects], chats: [...d.scope.chats] };
  const hist = await allHistory();
  const box = el('div', {});
  const radio = (name, checked, label, onpick) => { const r = el('input', { type: 'radio', name, checked }); r.onchange = () => { onpick(); draw(); }; return el('label', { class: 'row' }, r, label); };
  const check = (checked, label, onchange, disabled = false) => { const c = el('input', { type: 'checkbox', checked, disabled }); c.onchange = () => onchange(c.checked); return el('label', { class: 'row' + (disabled ? ' muted' : '') }, c, label); };
  const toggleIn = (list, id, on) => (on ? [...new Set([...list, id])] : list.filter(x => x !== id));
  let query = '';
  function draw() {
    const picks = [...hist.values()].filter(h => !sc.chats.includes(h.sessionId) && (!query || (h.title + ' ' + h.cwd).toLowerCase().includes(query))).slice(0, 12);
    const search = el('input', { type: 'text', placeholder: _('Chat suchen …'), value: query });
    search.oninput = () => { query = search.value.trim().toLowerCase(); const pos = search.selectionStart; draw(); const s2 = box.querySelector('input[type=text]'); s2.focus(); s2.setSelectionRange(pos, pos); };
    fill(box,
      el('h3', {}, _('Konten')),
      radio('sc-acc', sc.profiles === null, _('Alle Konten'), () => { sc.profiles = null; }),
      radio('sc-acc', sc.profiles !== null, _('Nur ausgewählte Konten'), () => { sc.profiles ??= store.profiles.map(p => p.id); }),
      sc.profiles !== null ? el('div', { class: 'scope-list' }, ...store.profiles.map(p => check(sc.profiles.includes(p.id), [avatar(p, 'sm'), p.name], on => { sc.profiles = toggleIn(sc.profiles, p.id, on); }))) : null,
      el('h3', { style: 'margin-top:14px' }, _('Projekte und Chats')),
      radio('sc-cont', sc.projects === null, _('Alle Projekte und Chats'), () => { sc.projects = null; }),
      radio('sc-cont', sc.projects !== null, _('Nur ausgewählte Projekte und Chats'), () => { sc.projects ??= []; }),
      sc.projects !== null ? el('div', { class: 'scope-list' },
        el('p', { class: 'hint' }, _('Projekte: alle Chats in ihrem Ordner, neue Chats nur dort. Chats: nur diese einzelnen Chats fortsetzen.')),
        ...(store.projects.length ? store.projects.map(pr => check(sc.projects.includes(pr.id), [avatar(pr, 'sm'), pr.name, el('small', { class: 'muted' }, ' ' + (pr.cwd || _('(ohne Ordner – nicht freigebbar)')))], on => { sc.projects = toggleIn(sc.projects, pr.id, on); }, !pr.cwd)) : [el('p', { class: 'hint' }, _('Noch keine Projekte.'))]),
        el('div', { class: 'hint', style: 'margin-top:8px' }, _('Einzelne Chats:')),
        ...sc.chats.map(id => { const h = hist.get(id); return el('div', { class: 'dev-row' }, el('div', { class: 'grow' }, el('b', {}, h?.title || id.slice(0, 8)), el('small', {}, h ? h.profile.name + ' · ' + baseName(h.cwd) : _('nicht mehr im Verlauf'))), el('button', { class: 'ghost', onclick: () => { sc.chats = sc.chats.filter(x => x !== id); draw(); } }, '×')); }),
        search,
        ...picks.map(h => el('button', { class: 'pick-chat', onclick: () => { sc.chats = [...sc.chats, h.sessionId]; draw(); } }, '+ ', el('b', {}, h.title), el('small', { class: 'muted' }, ' · ' + h.profile.name + ' · ' + baseName(h.cwd))))) : null,
      el('div', { class: 'row', style: 'margin-top:14px;justify-content:flex-end' },
        el('button', { class: 'ghost', onclick: () => openRemote() }, _('Abbrechen')),
        el('button', { class: 'primary', onclick: async () => {
          const res = await api.remote.deviceSet({ id: d.id, scope: sc });
          if (res.error) return toast(res.error);
          remoteState = res; toast(_('Freigabe gespeichert')); openRemote();
        } }, _('Speichern'))));
  }
  modal('remote scope', _('Freigabe für „{name}“', { name: d.name }), box);
  draw();
}
// Rechtsklick auf einen Chat: einzeln für ein Gerät freigeben
async function openShareChat(t) {
  remoteState = await api.remote.info();
  const box = el('div', {});
  const draw = () => fill(box, ...remoteState.host.devices.map(d => {
    const sc = d.scope, all = sc.projects === null && (sc.profiles === null || sc.profiles.includes(t.profileId));
    const viaProject = !all && sc.projects !== null && store.projects.some(p => p.cwd && sc.projects.includes(p.id) && (t.cwd || '').toLowerCase().startsWith(p.cwd.toLowerCase()));
    const accountOk = sc.profiles === null || sc.profiles.includes(t.profileId);
    const c = el('input', { type: 'checkbox', checked: all || viaProject || sc.chats.includes(t.sessionId), disabled: all || viaProject || !accountOk || sc.projects === null });
    c.onchange = async () => {
      const chats = c.checked ? [...new Set([...sc.chats, t.sessionId])] : sc.chats.filter(x => x !== t.sessionId);
      const res = await api.remote.deviceSet({ id: d.id, scope: { ...sc, chats } });
      if (res.error) toast(res.error); else remoteState = res;
      draw();
    };
    return el('label', { class: 'dev-row' }, c, el('div', { class: 'grow' }, el('b', {}, d.name),
      el('small', {}, all ? _('hat Zugriff auf alles') : !accountOk ? _('Konto dieses Chats nicht freigegeben') : viaProject ? _('freigegeben über das Projekt') : _('Freigabe: {s}', { s: scopeText(sc) }))));
  }));
  modal('remote', _('Chat „{name}“ freigeben', { name: t.title || _('Neuer Chat') }), el('p', { class: 'hint' }, _('Gekoppelte Geräte, die nur ausgewählte Inhalte sehen, können diesen Chat dann fortsetzen.')), box);
  draw();
}
// Vermittler: Erreichbarkeit von unterwegs ohne Portfreigabe (eigener Server mit relay/relay.js)
function relaySection(h) {
  const r = h.relay || {};
  const on = el('input', { type: 'checkbox', checked: !!r.enabled });
  const addr = el('input', { type: 'text', placeholder: _('Adresse des Vermittlers (IP oder Name)'), value: r.address || '', style: 'flex:1' });
  const port = el('input', { type: 'number', min: '1', max: '65535', value: String(r.port || 47821), style: 'width:100px' });
  const state = r.state === 'connected' ? _('verbunden') : r.state === 'connecting' ? _('verbinde …') : r.state === 'pending' ? _('wartet auf „Erlauben“ in Swapline Relay') : r.state === 'error' ? (r.detail || _('Fehler')) : _('aus');
  const save = async () => {
    remoteState = await api.remote.relaySet({ enabled: on.checked, address: addr.value, port: Number(port.value) });
    if (remoteState.error) toast(remoteState.error);
    drawRemote();
  };
  on.onchange = save;
  const code = el('input', { type: 'text', placeholder: _('Einrichtungscode aus „Swapline Relay“ einfügen'), style: 'flex:1', autocomplete: 'off' });
  const useCode = async () => {
    remoteState = await api.remote.relayCode(code.value);
    code.value = '';
    toast(remoteState.error || _('Vermittler eingerichtet'));
    drawRemote();
  };
  return el('div', { class: 'relay-box' },
    el('div', { class: 'row' }, el('label', { class: 'row' }, on, _('Über Vermittler erreichbar (ohne Portfreigabe)')),
      el('span', { class: 'hint', style: r.state === 'error' ? 'color:var(--danger)' : r.state === 'pending' ? 'color:var(--warn, #D97706)' : '' }, r.enabled ? state : '')),
    el('p', { class: 'hint' }, _('Eigener Server mit der App „Swapline Relay“. Die Verbindung bleibt Ende-zu-Ende verschlüsselt; der Vermittler sieht keine Inhalte.')),
    r.legacy ? el('p', { class: 'hint', style: 'color:var(--danger)' }, _('Der alte Einrichtungscode gilt nicht mehr. In Swapline Relay (ab 0.3.0) unter „Haupt-PCs“ einen Code für diesen PC erzeugen, hier einfügen und dort „Erlauben“ klicken.')) : null,
    el('div', { class: 'row' }, code, el('button', { class: 'primary', onclick: useCode }, _('Übernehmen'))),
    r.hasKey ? el('div', {}, el('p', { class: 'hint' }, _('Adresse ändern (z. B. anderer DNS-Name):')),
      el('div', { class: 'row' }, addr, port, el('button', { class: 'ghost', onclick: save }, _('Speichern')))) : null);
}
function drawRemote() {
  const box = $('#remote-body'); if (!box || !remoteState) return;
  const r = remoteState, h = r.host;
  if (!r.available) return fill(box, el('p', { class: 'hint' }, _('Fernzugriff braucht den verschlüsselten Windows-Speicher – er ist auf diesem PC nicht verfügbar.')));
  if (!h.pairingExpires) { pairCode = null; pairQrUrl = null; pairLinkText = null; }
  const portIn = el('input', { type: 'number', min: '1024', max: '65535', value: String(h.port), style: 'width:100px' });
  const setHost = async enabled => { remoteState = await api.remote.hostSet({ enabled, port: Number(portIn.value) }); if (remoteState.error) toast(remoteState.error); drawRemote(); };
  const toggle = el('input', { type: 'checkbox', checked: h.enabled });
  toggle.onchange = () => setHost(toggle.checked);
  portIn.onchange = () => { if (h.enabled) setHost(true); };
  const left = h.pairingExpires ? Math.max(0, Math.round((h.pairingExpires - Date.now()) / 1000)) : 0;
  const relayOk = h.running && h.relay?.enabled && h.relay.state === 'connected';
  const host = [
    el('h3', {}, _('Dieser PC als Haupt-PC')),
    el('p', { class: 'hint' }, _('Andere eigene Geräte mit Swapline können sich verbinden und alle Chats und Konten dieses PCs nutzen; Claude läuft dabei hier. Die Verbindung ist verschlüsselt, jedes Gerät wird einmal mit einem Code gekoppelt.')),
    el('div', { class: 'row' }, el('label', { class: 'row' }, toggle, _('Fernzugriff erlauben')), el('span', { class: 'hint' }, _('Port')), portIn,
      h.enabled && !h.running ? el('span', { class: 'hint', style: 'color:var(--danger)' }, _('nicht gestartet')) : null),
    h.enabled ? null : el('p', { class: 'hint' }, _('Für den Zugriff von anderen Geräten – auch von unterwegs über einen Vermittler – zuerst „Fernzugriff erlauben“. Am Router muss dafür nichts geöffnet werden.')),
    h.running ? el('p', { class: 'hint' }, _('Erreichbar unter: {list} · Port {port}', { list: h.addresses.map(a => a.address + (a.tailscale ? ' (Tailscale)' : '')).join(', ') || '–', port: h.listenPort })) : null,
    relayOk ? el('p', { class: 'hint', style: 'color:var(--ok)' }, _('Von unterwegs: über Vermittler ✓ – keine Portfreigabe nötig')) : null,
    h.running && h.publicAddress && !relayOk ? el('p', { class: 'hint' }, h.publicAddress.address
      ? _('Internet: {ip} – von unterwegs nur mit Portfreigabe {port} (TCP) am Router auf diesen PC.', { ip: h.publicAddress.address, port: h.listenPort })
      : h.publicAddress.found ? _('Internet: Der Anschluss hat keine eigene öffentliche IPv4-Adresse (z. B. DS-Lite) – von unterwegs nur per VPN (z. B. Tailscale).')
        : _('Internet: Öffentliche Adresse nicht ermittelt (Router ohne UPnP-Statusinformationen).')) : null,
    h.running ? relaySection(h) : null,
    h.running && !relayOk ? el('p', { class: 'hint' }, _('Übers Internet: am besten mit Tailscale (beide PCs im selben Tailnet, Adresse 100.x.x.x). Alternativ am Router den Port weiterleiten und die öffentliche Adresse oder einen DynDNS-Namen verwenden.')) : null,
    h.running ? (pairCode && left > 0
      ? el('div', {}, el('p', { class: 'hint' }, _('Auf dem anderen Gerät unter „Mit einem Haupt-PC verbinden“ eingeben (noch {s} s gültig, nur einmal):', { s: left })),
        el('div', { class: 'row' }, el('div', { class: 'pair-code' }, pairCode), el('button', { class: 'ghost', onclick: () => { api.copyText(pairCode); toast(_('Code kopiert')); } }, _('Kopieren')),
          pairLinkText ? el('button', { class: 'ghost', title: _('Enthält Adressen und Vermittler – am anderen PC unter „Mit einem Haupt-PC verbinden“ einfügen'), onclick: () => { api.copyText(pairLinkText); toast(_('Kopplungslink kopiert')); } }, _('Kopplungslink kopieren')) : null,
          el('button', { class: 'ghost', onclick: async () => { await api.remote.pairCancel(); pairCode = null; pairQrUrl = null; remoteState = await api.remote.info(); drawRemote(); } }, _('Abbrechen'))),
        pairQrUrl ? el('div', { class: 'pair-qr' }, el('img', { src: pairQrUrl, alt: _('QR-Code zum Koppeln') }), el('p', { class: 'hint' }, _('Oder mit der Swapline-App auf dem Handy scannen (Haupt-PC koppeln → QR-Code scannen).'))) : null)
      : el('button', { class: 'primary', onclick: async () => { const p = await api.remote.pairStart(); if (p.error) return toast(p.error); pairCode = p.code; pairLinkText = typeof p.link === 'string' && p.link.startsWith('swapline://pair?') ? p.link : null; pairQrUrl = typeof p.qr === 'string' && p.qr.startsWith('data:image/svg+xml;base64,') ? p.qr : null; remoteState = await api.remote.info(); drawRemote(); } }, _('Gerät koppeln …'))) : null,
    ...h.devices.map(d => {
      const bypass = el('input', { type: 'checkbox', checked: d.allowBypass });
      bypass.onchange = async () => { remoteState = await api.remote.deviceSet({ id: d.id, allowBypass: bypass.checked }); drawRemote(); };
      const bang = el('input', { type: 'checkbox', checked: d.allowBang });
      bang.onchange = async () => { remoteState = await api.remote.deviceSet({ id: d.id, allowBang: bang.checked }); drawRemote(); };
      const projAllow = el('input', { type: 'checkbox', checked: d.allowProjects });
      projAllow.onchange = async () => { remoteState = await api.remote.deviceSet({ id: d.id, allowProjects: projAllow.checked }); drawRemote(); };
      const srvAllow = el('input', { type: 'checkbox', checked: d.allowServers });
      srvAllow.onchange = async () => { remoteState = await api.remote.deviceSet({ id: d.id, allowServers: srvAllow.checked }); drawRemote(); };
      return el('div', { class: 'dev-row' }, el('span', { class: 'dot' + (d.connected ? ' on' : '') }),
        el('div', { class: 'grow' }, el('b', {}, d.name), el('small', {}, d.connected ? _('verbunden') : d.lastSeen ? _('zuletzt {t}', { t: new Date(d.lastSeen).toLocaleString(locale()) }) : _('noch nie verbunden'), d.lastAddress ? ' · ' + d.lastAddress : ''),
          el('small', {}, _('Freigabe: {s}', { s: scopeText(d.scope) }))),
        el('button', { class: 'ghost', onclick: () => openScopeEditor(d) }, _('Freigabe …')),
        el('label', { class: 'row risk-right', title: _('Darf Chats mit „Alles erlauben“ (--dangerously-skip-permissions) starten') }, bypass, _('„Alles erlauben“')),
        el('label', { class: 'row risk-right', title: _('Darf „!“-Befehle direkt auf diesem PC ausführen (ohne Claude, ohne Rückfrage)') }, bang, _('„!“-Befehle')),
        el('label', { class: 'row', title: _('Darf auf diesem PC Projekte und Ordner anlegen und umbenennen (nicht löschen)') }, projAllow, _('Projekte anlegen')),
        el('label', { class: 'row', title: _('Darf die SSH-Server dieses PCs nutzen (Chats laufen über diesen PC, der PC muss an sein)') }, srvAllow, _('SSH-Server')),
        el('button', { class: 'ghost danger', onclick: async () => { if (!(await ask(_('Gerät „{name}“ entfernen? Es kann sich danach nicht mehr verbinden.', { name: d.name }), _('Entfernen')))) return; remoteState = await api.remote.deviceRemove(d.id); drawRemote(); } }, _('Entfernen')));
    }),
  ];
  const addr = el('input', { type: 'text', placeholder: _('Adresse (IP oder Name)'), style: 'flex:1' });
  const port = el('input', { type: 'number', min: '1024', max: '65535', value: '47820', style: 'width:100px' });
  const code = el('input', { type: 'text', placeholder: _('Kopplungscode oder Kopplungslink'), style: 'flex:1;font-family:ui-monospace,Consolas,monospace', autocomplete: 'off' });
  // Kopplungslink enthält Adressen, Port und Vermittler – dann braucht es keine Adresse
  code.oninput = () => { const link = code.value.trim().startsWith('swapline://'); addr.disabled = link; port.disabled = link; };
  const pairBtn = el('button', { class: 'primary', onclick: async () => {
    pairBtn.disabled = true; pairBtn.textContent = _('Warte auf Bestätigung am Haupt-PC …');
    const v = code.value.trim();
    const res = await api.remote.pair(v.startsWith('swapline://') ? { link: v } : { address: addr.value, port: Number(port.value), code: v });
    remoteState = res;
    if (res.error) { toast(res.error); drawRemote(); return; }
    toast(_('Gekoppelt'));
    drawRemote();
  } }, _('Koppeln'));
  const client = [
    el('h3', { style: 'margin-top:16px' }, _('Mit einem Haupt-PC verbinden')),
    ...r.hosts.filter(x => x.kind !== 'ssh').map(x => el('div', { class: 'dev-row' }, el('span', { class: 'dot' + (x.state === 'connected' ? ' on' : '') }),
      el('div', { class: 'grow' }, el('b', {}, x.name), el('small', {}, `${x.address}:${x.port}` + (x.relay ? ' · ' + _('Vermittler') : '') + ' · ' + (x.state === 'connected' ? (x.via === 'relay' ? _('verbunden über Vermittler') : _('verbunden')) : x.state === 'connecting' || x.state === 'reconnecting' ? _('verbinde …') : _('nicht verbunden')))),
      el('button', { class: 'primary', onclick: () => { $('#modal-root').replaceChildren(); showHost(x.id); } }, _('Chats zeigen')),
      el('button', { class: 'ghost danger', onclick: async () => {
        if (!(await ask(_('Haupt-PC „{name}“ entfernen?', { name: x.name }), _('Entfernen')))) return;
        remoteState = await api.remote.hostRemove(x.id);
        delete hostStores[x.id];
        if (activeProjectId() === 'host:' + x.id) await switchProject('all');
        drawRemote(); renderRail();
      } }, _('Entfernen')))),
    el('p', { class: 'hint' }, _('Am Haupt-PC unter Fernzugriff „Gerät koppeln …“ wählen. Im selben Netz: Adresse und Code eingeben. Von unterwegs: dort „Kopplungslink kopieren“ und den Link hier einfügen – er enthält Adressen und Vermittler.')),
    el('div', { class: 'row' }, addr, port), el('div', { class: 'row', style: 'margin-top:6px' }, code, pairBtn),
  ];
  fill(box, ...host, ...client, ...sshSection(r));
}
// Server per SSH (z. B. VPS mit Ubuntu): Claude Code läuft dort, Swapline verbindet sich mit dem SSH-Schlüssel
function sshSection(r) {
  const servers = r.hosts.filter(x => x.kind === 'ssh');
  const name = el('input', { type: 'text', placeholder: _('Name (z. B. VPS)'), style: 'flex:1' });
  const user = el('input', { type: 'text', placeholder: _('Benutzer'), style: 'width:120px' });
  const addr = el('input', { type: 'text', placeholder: _('Adresse (IP oder Name)'), style: 'flex:1' });
  const port = el('input', { type: 'number', min: '1', max: '65535', value: '22', style: 'width:80px' });
  const folders = el('textarea', { rows: '2', placeholder: _('Ordner auf dem Server, je Zeile einer (z. B. /home/ich/projekt)'), style: 'width:100%' });
  const lines = v => v.split('\n').map(x => x.trim()).filter(Boolean);
  const stateText = x => (x.state === 'connected' ? _('verbunden') : x.state === 'checking' ? _('prüfe …') : x.error || _('nicht verbunden'));
  return [
    el('h3', { style: 'margin-top:16px' }, _('Server per SSH (z. B. VPS)')),
    el('p', { class: 'hint' }, _('Claude Code läuft auf dem Server; Swapline verbindet sich mit deinem SSH-Schlüssel (keine Passwörter, nichts wird gespeichert). Auf dem Server einmal „Claude anmelden“ wählen und im Terminal anmelden.')),
    r.sshAvailable ? null : el('p', { class: 'hint', style: 'color:var(--danger)' }, _('Der SSH-Client von Windows fehlt: Einstellungen → System → Optionale Features → „OpenSSH-Client“ hinzufügen.')),
    ...servers.map(x => {
      const ed = el('textarea', { rows: '2', style: 'width:100%' }); ed.value = (x.folders || []).join('\n');
      return el('div', { class: 'dev-row', style: 'flex-wrap:wrap' }, el('span', { class: 'dot' + (x.state === 'connected' ? ' on' : '') }),
        el('div', { class: 'grow' }, el('b', {}, x.name), el('small', {}, `${x.address}:${x.port} · ` + stateText(x))),
        el('button', { class: 'primary', onclick: () => { $('#modal-root').replaceChildren(); showHost(x.id); } }, _('Chats zeigen')),
        el('button', { class: 'ghost', onclick: async () => { await api.remote.ssh.test(x.id.slice(4)); } }, _('Prüfen')),
        el('button', { class: 'ghost', title: _('Öffnet ein Terminal-Fenster mit „claude auth login“ auf dem Server'), onclick: () => api.remote.ssh.terminal(x.id.slice(4), true) }, _('Claude anmelden')),
        el('button', { class: 'ghost', onclick: () => api.remote.ssh.terminal(x.id.slice(4), false) }, _('Terminal öffnen')),
        el('button', { class: 'ghost danger', onclick: async () => {
          if (!(await ask(_('Server „{name}“ entfernen? Laufende Chats dort werden beendet.', { name: x.name }), _('Entfernen')))) return;
          remoteState = await api.remote.ssh.remove(x.id.slice(4)); delete hostStores[x.id];
          if (activeProjectId() === 'host:' + x.id) await switchProject('all');
          drawRemote(); renderRail();
        } }, _('Entfernen')),
        el('div', { style: 'flex-basis:100%' }, el('div', { class: 'hint' }, _('Ordner auf dem Server, je Zeile einer:')), ed,
          el('button', { class: 'ghost', onclick: async () => { const res = await api.remote.ssh.update({ id: x.id.slice(4), folders: lines(ed.value) }); if (res.error) return toast(res.error); remoteState = res; delete hostStores[x.id]; refreshHost(x.id); toast(_('Gespeichert')); } }, _('Ordner speichern'))));
    }),
    el('div', { class: 'row', style: 'margin-top:8px' }, name, user),
    el('div', { class: 'row', style: 'margin-top:6px' }, addr, port),
    el('div', { style: 'margin-top:6px' }, folders),
    el('div', { class: 'row', style: 'margin-top:6px;justify-content:flex-end' }, el('button', { class: 'primary', disabled: !r.sshAvailable, onclick: async () => {
      const res = await api.remote.ssh.add({ name: name.value, user: user.value.trim(), host: addr.value.trim(), port: Number(port.value), folders: lines(folders.value) });
      if (res.error) return toast(res.error);
      remoteState = res; toast(_('Server hinzugefügt – Verbindung wird geprüft')); drawRemote(); renderRail();
    } }, _('Server hinzufügen'))),
  ];
}
api.remote.onStatus(info => {
  const before = remoteState;
  remoteState = info;
  // Haupt-PC (wieder) verbunden: dessen Konten, Ordner und Freigabe neu laden
  for (const h of info.hosts) if (h.state === 'connected' && before?.hosts?.find(x => x.id === h.id)?.state !== 'connected') refreshHost(h.id);
  renderRail(); renderList();
  if ($('.modal.remote')) drawRemote();
});

// Knopf „Ganz nach unten“: erscheint, sobald man ein Stück nach oben gescrollt hat
const scrollToBottom = (smooth = true) => { const box = $('#messages'); box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }); };
function updateBottomBtn() { const box = $('#messages'); $('#btn-bottom').hidden = box.scrollHeight - box.scrollTop - box.clientHeight < 300; }
document.addEventListener('keydown', e => { if (e.ctrlKey && e.key === 'End' && !$('#chat-view').hidden) { e.preventDefault(); scrollToBottom(); } });

// ---------- Ereignisse ----------
// Ereignisse je Chat-Hälfte; Klick oder Fokus in eine Hälfte macht sie zur aktiven
const paneByRoot = root => panes.find(p => p.root === root);
function bindPane(root) {
  const q = id => root.querySelector(`[data-pid="${id}"]`);
  root.addEventListener('mousedown', () => focusPane(panes.indexOf(paneByRoot(root))), true);
  root.addEventListener('focusin', () => focusPane(panes.indexOf(paneByRoot(root))), true);
  q('messages').addEventListener('scroll', () => withPane(paneByRoot(root), updateBottomBtn), { passive: true });
  // ganz oben angekommen: ältere Nachrichten eines Haupt-PC-Chats nachladen
  q('messages').addEventListener('scroll', () => withPane(paneByRoot(root), () => { const t = currentTab(); if (t?.olderFrom != null && $('#messages').scrollTop < 60) loadOlder(t); }), { passive: true });
  let qFrame = 0;
  q('messages').addEventListener('scroll', () => { qFrame ||= requestAnimationFrame(() => { qFrame = 0; const p = paneByRoot(root); if (p) withPane(p, markQuestion); }); }, { passive: true });
  q('btn-bottom').onclick = () => scrollToBottom();
  q('btn-empty-new').onclick = () => newChat();
  q('btn-send').onclick = sendMessage;
  q('btn-stop').onclick = () => { const t = currentTab(); if (t) tapi(t).session.interrupt(t.id); };
  q('input').addEventListener('input', autosize);
  q('input').addEventListener('input', updateBashMode);
  q('input').addEventListener('input', e => {
    const input = e.target;
    if (!emojiOn() || input.value.startsWith('!') || !/^insert/.test(e.inputType || '')) return;
    const r = emojifyAtCursor(input.value, input.selectionStart);
    if (!r) return;
    input.value = r.text; input.setSelectionRange(r.cursor, r.cursor);
    lastEmoji = { ...r.undo, text: r.text, cursor: r.cursor };
  });
  q('input').addEventListener('keydown', e => {
    const input = e.target, u = lastEmoji;
    if (e.key !== 'Backspace' || !u || input.value !== u.text || input.selectionStart !== u.cursor || input.selectionEnd !== u.cursor) { if (e.key.length === 1 || e.key === 'Backspace') lastEmoji = null; return; }
    e.preventDefault();
    input.value = u.text.slice(0, u.start) + u.original + u.text.slice(u.start + u.emoji.length);
    const c = u.start + u.original.length + 1;
    input.setSelectionRange(c, c);
    lastEmoji = null;
  });
  q('input').addEventListener('input', () => { cmdState.index = cmdState.open ? cmdState.index : 0; updateCommandPopup(); });
  q('input').addEventListener('blur', () => setTimeout(closeCommandPopup, 150));
  // Diktieren: Eingabefeld fokussieren, dann startet Windows die Spracheingabe (wie Windows + H) – der Text erscheint
  // live im Feld und wird nicht automatisch gesendet
  q('btn-mic').onclick = async () => {
    q('input').focus();
    if (!(await api.dictate())) toast(_('Spracheingabe konnte nicht gestartet werden – alternativ Windows + H drücken.'));
  };
  // Vorlesen und Gesprächsmodus (Knöpfe in der Kopfzeile des Chats)
  const ctl = q('ch-settings').parentElement;
  const speakBtn = el('button', { class: 'icon-btn speak-btn', title: _('Antworten vorlesen (an/aus)'), onclick: async () => { store = await api.setSettings({ speak: !speakOn() }); if (!speakOn()) { stopSpeech(); setTalk(false); } updateSpeechButtons(); } }, '🔊');
  const talkBtn = el('button', { class: 'icon-btn talk-btn', title: _('Gesprächsmodus: Antworten werden vorgelesen, danach hört Swapline wieder zu (Windows-Spracheingabe) und sendet nach einer Sprechpause'), onclick: () => setTalk(!talk.on) }, '🎙');
  ctl.insertBefore(talkBtn, q('ch-settings')); ctl.insertBefore(speakBtn, talkBtn);
  q('input').addEventListener('input', () => talkInput());
  q('btn-attach').onclick = async () => { const r = await api.pickAttachments(); if (r?.length) { attachments.push(...r); renderAttachments(); } };
  q('chat-view').addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); focusPane(panes.indexOf(paneByRoot(root))); $('#chat-view').classList.add('dropping'); } });
  q('chat-view').addEventListener('dragleave', e => { if (e.target === q('chat-view') || !e.relatedTarget) q('chat-view').classList.remove('dropping'); });
  q('chat-view').addEventListener('drop', e => { focusPane(panes.indexOf(paneByRoot(root))); q('chat-view').classList.remove('dropping'); if (e.dataTransfer.files.length) { e.preventDefault(); addFiles(e.dataTransfer.files); } });
  q('ch-art').onclick = () => { const t = currentTab(); if (!t) return; if (artOpen.has(t.id)) closeArtifact(); else openArtifact(t, { key: artifactsOf(t)[0]?.key }); };
  q('ch-more').onclick = e => { const t = currentTab(); if (t) openChatMenu(e, t); };
  q('ch-title').ondblclick = () => renameChat(); // Hinweis „Doppelklick zum Umbenennen“ steht als title in index.html
  q('ch-cwd').onclick = () => { const t = currentTab(); if (t?.cwd) api.openPath(t.cwd); };
  q('ch-settings').onclick = () => ($('#chat-menu') ? closeMenus() : openChatSettingsMenu());
  q('input').addEventListener('keydown', e => {
    const input = e.currentTarget;
    if (cmdState.open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cmdState.index = (cmdState.index + (e.key === 'ArrowDown' ? 1 : -1) + cmdState.items.length) % cmdState.items.length; return updateCommandPopup(); }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); return applyCommand(cmdState.items[cmdState.index]); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return closeCommandPopup(); }
    }
    // ↑ am Anfang des Feldes (bzw. leeres Feld) = vorherige Nachricht, ↓ am Ende = nächste
    // beim Blättern (Feld zeigt noch einen Verlaufseintrag) blättern ↑/↓ unabhängig von der Cursorposition weiter
    const browsing = historyPos >= 0 && input.value === inputHistory[historyPos];
    if (e.key === 'ArrowUp' && !e.shiftKey && (browsing || (input.selectionStart === 0 && input.selectionEnd === 0)) && browseHistory(1)) { e.preventDefault(); return; }
    if (e.key === 'ArrowUp' && !input.value && browseHistory(1)) { e.preventDefault(); return; }
    if (e.key === 'ArrowDown' && historyPos >= 0 && (browsing || input.selectionStart === input.value.length) && browseHistory(-1)) { e.preventDefault(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
  });
  q('input').addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });
}
function openBeside(id) {
  if (panes.length < 2) return openSplit(id);
  const other = focusedPane === 0 ? 1 : 0;
  focusPane(other);
  openTab(id);
}
$('#btn-new-chat').onclick = () => newChat();
$('#btn-projects').onclick = () => toggleProjectsPop();
$('#btn-projects').ondragenter = e => { if ([...e.dataTransfer.types].includes('text/chat')) toggleProjectsPop(true); }; // Chat auf ein Projekt ziehen
$('#projects-filter').oninput = renderRail;
$('#projects-search').oninput = renderProjectsPage;
$('#btn-all-projects').onclick = () => setPage('projects');
$('#btn-new-group').onclick = () => openGroupForm();
$('#btn-new-project').onclick = () => openProjectForm();
$('#btn-search').onclick = openPalette;
$('#btn-top-new').onclick = () => newChat();
$('#btn-menu').onclick = openMainMenu;
$('#btn-back').onclick = () => showProject('all');
document.querySelectorAll('#list-view button').forEach(b => b.onclick = () => { uiSet('listView', b.dataset.lv); renderList(); });
$('#btn-add-project').onclick = () => {
  if ($('#add-menu')) return closeMenus();
  const hv = hostOfView(activeProjectId());
  closeMenus();
  const r = $('#btn-add-project').getBoundingClientRect();
  document.body.append(el('div', { class: 'popmenu', id: 'add-menu', style: `left:${r.right + 10}px; top:${r.top}px` },
    el('button', { class: 'pm-item', onclick: () => { closeMenus(); openProjectForm(); } }, el('span', { class: 'pm-ic' }, '+'), _('Neues Projekt …')),
    el('button', { class: 'pm-item', onclick: () => { closeMenus(); openGroupForm(); } }, el('span', { class: 'pm-ic' }, icon(ICONS.folder)), _('Neue Gruppe …')),
    ...(hv && hostStores[hv]?.canEditProjects ? [el('div', { class: 'pm-sep' }),
      el('button', { class: 'pm-item', onclick: () => { closeMenus(); openHostProjectForm(hv); } }, el('span', { class: 'pm-ic' }, '🖥'), _('Neues Projekt auf „{name}“ …', { name: hostName(hv) })),
      el('button', { class: 'pm-item', onclick: () => { closeMenus(); openHostGroupForm(hv); } }, el('span', { class: 'pm-ic' }, '🖥'), _('Neue Gruppe auf „{name}“ …', { name: hostName(hv) }))] : [])));
};
$('#rail-all').onclick = () => showProject('all');
$('#rail-all').ondragover = e => { if ([...e.dataTransfer.types].includes('text/chat')) { e.preventDefault(); e.currentTarget.classList.add('drop'); } };
$('#rail-all').ondragleave = e => e.currentTarget.classList.remove('drop');
$('#rail-all').ondrop = e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); const id = e.dataTransfer.getData('text/chat'); if (id) moveChatToProject(id, 'all'); };
$('#btn-account').onclick = () => ($('#account-menu') ? closeMenus() : openAccountMenu());
$('#btn-project-edit').onclick = () => { const pr = project(activeProjectId()); if (pr) openProjectForm(pr); };
$('#search').oninput = () => { doneMax = DONE_STEP; renderList(); };
document.querySelectorAll('#seg button').forEach(b => b.onclick = () => { view = b.dataset.view; setSeg(); renderList(); });
// Anhänge: Knopf, Einfügen (Strg+V mit Bild) und Ziehen ins Fenster
// Chat umbenennen (eigener Dialog: laufende Antworten zeichnen den Kopf neu und würden ein Feld im Titel wegnehmen).
// Gilt in Swapline; die Sitzungsdateien von Claude Code bleiben unverändert.
function renameChat(t = currentTab()) {
  if (!t) return;
  const input = el('input', { type: 'text', value: t.title || '', maxlength: '80', placeholder: _('Name des Chats') });
  const save = () => {
    const v = input.value.replace(/\s+/g, ' ').trim();
    if (!v) return input.focus();
    m.close();
    if (v === t.title) return;
    t.title = v; t.named = true; rememberTitle(t);
    saveTabs(); renderList();
    panes.forEach((p, j) => { if (paneTabId(p, j) === t.id) p.root.querySelector('[data-pid="ch-title"]').textContent = v; });
    toast(_('Chat umbenannt'));
  };
  input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save(); } };
  const m = modal('rename', _('Chat umbenennen'), el('label', { class: 'field' }, input), el('div', { class: 'row', style: 'margin-top:16px' }, el('button', { class: 'primary', onclick: save }, _('Speichern'))));
  input.focus(); input.select();
}
document.addEventListener('keydown', e => {
  if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newChat(); }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') {
    if ($('.popmenu')) return closeMenus();
    if (artMax && !$('#modal-root').children.length) { artMax = false; return syncArtifact(); }
    if (!$('#projects-pop').hidden) { $('#projects-pop').hidden = true; return; }
    if ($('#modal-root').children.length) return $('#modal-root').replaceChildren();
    const t = currentTab(); if (page === 'chat' && t?.running) tapi(t).session.interrupt(t.id);
  }
  if (e.ctrlKey && /^[1-9]$/.test(e.key)) { const p = store.profiles[+e.key - 1]; if (p) switchProfile(p.id); }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', renderUsage);

// ---------- Start ----------
{
  const root = $('#chat .pane');
  paneTemplate = root.cloneNode(true);
  for (const e of paneTemplate.querySelectorAll('[data-pid]')) e.removeAttribute('id');
  paneTemplate.classList.remove('focused');
  panes = [{ root, tabId: null, attachments: [] }];
  bindPane(root);
  renderPaneButtons();
}
document.addEventListener('keydown', e => {
  if (e.ctrlKey && (e.key === '#' || e.code === 'Backslash')) { e.preventDefault(); panes.length > 1 ? closePane(focusedPane) : openSplit(); }
});
(async function init() {
  store = await api.getStore();
  VERSION = store.appVersion || '';
  // Sprache vor dem ersten Zeichnen festlegen und die festen Texte aus index.html übersetzen
  setLang(store.settings.language || 'auto');
  translateStatic();
  applyTheme();
  const saved = loadTabs();
  tabs = (saved.tabs || []).map(t => makeTab({ ...t, loaded: !t.sessionId }));
  activeTabId = tabs.some(t => t.id === saved.activeTabId) ? saved.activeTabId : null;
  lastOpened = saved.lastOpened || {};
  applyZoom();
  renderRail(); renderList(); renderUsage();
  api.remote.info().then(r => { remoteState = r; renderRail(); for (const h of r.hosts) if (h.state === 'connected') refreshHost(h.id); });
  if (activeTabId) openTab(activeTabId); else { renderChat(); setPage('home'); }
  refreshStatus();
  startXmas();
  setTimeout(() => refreshLimits(true), 5000);
  for (const p of store.profiles) loadModels(p.id).then(() => { const t = currentTab(); if (t?.profileId === p.id) renderChatChip(t); });
  if (Notification.permission === 'default') Notification.requestPermission().catch(() => {});
})();
