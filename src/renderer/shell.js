// Swapline – Rahmen der Oberfläche (Design „Schwebend“): Seiten, Leisten oben und unten, Projektseite, Suche (Strg+K),
// Kontomenü mit Verbrauch, Projekt-Symbole, Akzentfarbe. Wird vor app.js geladen und nutzt dessen Hilfen erst beim Aufruf.
'use strict';

// Einstellungen, die nur die Anzeige auf diesem Gerät betreffen
const uiGet = (key, def) => { try { const v = JSON.parse(localStorage.getItem('swapline.ui.' + key)); return v == null ? def : v; } catch { return def; } };
const uiSet = (key, v) => { try { localStorage.setItem('swapline.ui.' + key, JSON.stringify(v)); } catch {} };

// ---------- Projekt-Symbole ----------
// Ein Symbol wird als SVG-Bild (data:-URL) wie ein eigenes Projektbild gespeichert – so erscheint es ohne Zutun auch auf
// Handy und anderen PCs. „data-sym“ im SVG sagt, welches Symbol es ist.
const SYMBOLS = {
  cart: '<circle cx="9" cy="20" r="1.3"/><circle cx="17" cy="20" r="1.3"/><path d="M3 4h2.500l2.300 11h9.700L20 8H6.500"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.600"/><path d="m5 18 5-5 3 3 3-3 4 4"/>',
  wrench: '<path d="M14.500 6.500a4 4 0 0 1 5-2l-2.500 2.500 1 2 2 .5 2-2a4.500 4.500 0 0 1-6 5L9 19.500a2.100 2.100 0 0 1-3-3L13 10a4.500 4.500 0 0 1 1.500-3.500z"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  car: '<path d="M4 16v-4l2-5h12l2 5v4zM4 12h16"/><circle cx="7.500" cy="17" r="1.700"/><circle cx="16.500" cy="17" r="1.700"/>',
  cup: '<path d="M5 8h12v6a5 5 0 0 1-5 5h-2a5 5 0 0 1-5-5zM17 9h2a2 2 0 0 1 0 5h-2M9 3v2M13 3v2"/>',
  leaf: '<path d="M5 19C4 9 10 4 20 4c0 10-5 15-13 13M5 21c1-5 4-8 9-10"/>',
  house: '<path d="m3 12 9-8 9 8M6 10v10h12V10M10 20v-5h4v5"/>',
  box: '<path d="m12 3 8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9"/>',
  tag: '<path d="M4 4h8l8 8-8 8-8-8z"/><circle cx="8.500" cy="8.500" r="1.200"/>',
  music: '<path d="M9 18V5l10-2v13"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="16.500" cy="16" r="2.500"/>',
  server: '<rect x="4" y="4" width="16" height="7" rx="1.500"/><rect x="4" y="13" width="16" height="7" rx="1.500"/><path d="M8 7.500h.1M8 16.500h.1"/>',
  truck: '<path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z"/><circle cx="7" cy="17.500" r="1.700"/><circle cx="17" cy="17.500" r="1.700"/>',
  code: '<path d="m8 7-5 5 5 5M16 7l5 5-5 5"/>',
};
const symbolIcon = (name, color) => 'data:image/svg+xml;base64,' + btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" data-sym="${name}"><rect width="40" height="40" fill="${color}"/><g transform="translate(8 8)" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${SYMBOLS[name]}</g></svg>`);
function symbolOf(icon) {
  if (typeof icon !== 'string' || !icon.startsWith('data:image/svg+xml;base64,')) return null;
  try { const n = /data-sym="([a-z]{1,12})"/.exec(atob(icon.slice(26)))?.[1]; return n && Object.hasOwn(SYMBOLS, n) ? n : null; } catch { return null; }
}

// ---------- Akzentfarbe ----------
const ACCENTS = ['blau', 'gruen', 'violett', 'grau'];
const accent = () => (ACCENTS.includes(uiGet('accent')) ? uiGet('accent') : 'blau');
function applyAccent() { document.documentElement.dataset.accent = accent(); }
applyAccent();

// ---------- Größe der Oberfläche ----------
// 'auto': in großen Fenstern wächst alles mit (halb so stark wie das Fenster), sonst fester Wert. Strg + / − / 0 ändern ihn.
const ZOOMS = ['auto', 0.9, 1, 1.1, 1.25, 1.5];
const zoomPref = () => (ZOOMS.includes(uiGet('zoom')) ? uiGet('zoom') : 'auto');
let zoomNow = 1;
const autoZoom = (w, h) => Math.round(Math.min(1.6, 1 + Math.max(0, Math.min(w / 1280, h / 800) - 1) / 2) * 20) / 20;
function applyZoom() {
  const z = zoomPref() === 'auto' ? autoZoom(innerWidth * zoomNow, innerHeight * zoomNow) : zoomPref();
  if (z === zoomNow || !innerWidth) return;
  zoomNow = z;
  api.setZoom(z);
}
function stepZoom(d) { // 0 = zurück auf automatisch
  const f = ZOOMS.slice(1), next = d > 0 ? f.find(z => z > zoomNow + .001) : f.findLast(z => z < zoomNow - .001);
  if (d && !next) return;
  uiSet('zoom', d ? next : 'auto'); applyZoom();
  toast(d ? _('Größe: {n} %', { n: Math.round(next * 100) }) : _('Größe: automatisch'));
}
// Größe ändert sich gerade (Fenster oder Artefakt wird gezogen): teure Arbeit erst danach
let sizeTimer = null, sizeKeep = [];
const sizing = () => document.body.classList.contains('sizing');
function markSizing() {
  if (!sizing()) {
    sizeKeep = [...document.querySelectorAll('[data-pid="messages"]')].filter(b => b.scrollHeight - b.scrollTop - b.clientHeight < 60); // stand am Ende: dort bleiben
    document.body.classList.add('sizing');
  }
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(() => {
    document.body.classList.remove('sizing');
    for (const b of sizeKeep) b.scrollTop = b.scrollHeight;
    drawWire();
  }, 180);
}
window.addEventListener('resize', markSizing);
function syncSide() { const c = $('#chat').classList; document.body.classList.toggle('side', c.contains('split') || c.contains('art')); }
let zoomTimer = null;
window.addEventListener('resize', () => { clearTimeout(zoomTimer); zoomTimer = setTimeout(applyZoom, 200); });

// ---------- Zurück / Vorwärts ----------
// Seitentasten der Maus und Alt + ←/→ wie im Browser: Seite, Projekt und offener Chat
const nav = { stack: [], at: -1, busy: false, timer: null };
const navState = () => ({ page, pid: page === 'home' ? activeProjectId() : null, loose: page === 'home' && looseOnly, tab: page === 'chat' ? activeTabId : null });
const sameNav = (a, b) => !!a && a.page === b.page && a.pid === b.pid && a.loose === b.loose && a.tab === b.tab;
function noteNav() { // Zwischenstände (Projekt wechselt, dann die Seite) erst sammeln
  clearTimeout(nav.timer);
  nav.timer = setTimeout(() => {
    if (nav.busy || !store) return;
    const s = navState();
    if (sameNav(nav.stack[nav.at], s) || (s.page === 'chat' && !s.tab)) return;
    nav.stack = [...nav.stack.slice(0, nav.at + 1), s].slice(-60); nav.at = nav.stack.length - 1;
  }, 60);
}
async function goNav(d) {
  if (nav.busy || $('#ask')) return;
  closeMenus();
  if ($('#modal-root').children.length) { if (d < 0) $('#modal-root').replaceChildren(); return; } // erst Dialog oder Einstellungen schließen
  const ok = s => (s.page === 'chat' ? tabs.some(t => t.id === s.tab) : s.page !== 'home' || s.pid === 'all' || !!project(s.pid) || String(s.pid).startsWith('host:'));
  let i = nav.at + d;
  while (nav.stack[i] && (!ok(nav.stack[i]) || sameNav(nav.stack[i], navState()))) i += d; // geschlossene Chats überspringen
  const s = nav.stack[i];
  if (!s) return;
  nav.busy = true; clearTimeout(nav.timer);
  try {
    if (s.page === 'chat') await openTab(s.tab);
    else if (s.page === 'home') { await showProject(s.pid); if (s.loose) { looseOnly = true; renderList(); } }
    else setPage(s.page);
    nav.at = i;
  } finally { clearTimeout(nav.timer); nav.busy = false; }
}
for (const ev of ['mousedown', 'mouseup']) window.addEventListener(ev, e => {
  if (e.button !== 3 && e.button !== 4) return;
  e.preventDefault(); e.stopPropagation();
  if (ev === 'mouseup') goNav(e.button === 3 ? -1 : 1);
}, true);
document.addEventListener('keydown', e => {
  if (e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); goNav(e.key === 'ArrowLeft' ? -1 : 1); }
  if (e.ctrlKey && !e.altKey && ['+', '=', '-', '0'].includes(e.key)) { e.preventDefault(); stepZoom(e.key === '0' ? 0 : e.key === '-' ? -1 : 1); }
});

// ---------- Eigene Fragen am rechten Rand ----------
// Linie mit einem Punkt je Frage; Klick springt dorthin. Breite Fenster zeigen die ersten Wörter, schmale erst beim Zeigen.
const shortQuestion = s => { const w = String(s || '').replace(/[#*_`>]+/g, ' ').trim().split(/\s+/); return w.slice(0, 6).join(' ').slice(0, 48) + (w.length > 6 ? ' …' : ''); };
function renderQuestions(t = currentTab()) {
  const box = $('#qrail'); if (!box) return;
  const qs = (t?.items || []).filter(it => it.kind === 'me' && it.el);
  box.hidden = qs.length < 2;
  if (box.hidden) return box.replaceChildren();
  fill(box, el('div', { class: 'qs' }, qs.map(it => el('button', { title: String(it.text || '').slice(0, 300), onclick: () => {
    $('#messages').scrollBy({ top: it.el.getBoundingClientRect().top - $('#messages').getBoundingClientRect().top - 14, behavior: calmMotion.matches ? 'auto' : 'smooth' });
  } }, el('span', {}, shortQuestion(it.text)), el('i')))));
  markQuestion();
}
function markQuestion() {
  const box = $('#qrail'), t = currentTab(); if (!box || box.hidden || !t) return;
  const m = $('#messages'), top = m.getBoundingClientRect().top + 90, qs = t.items.filter(it => it.kind === 'me' && it.el), btns = [...box.querySelectorAll('button')];
  let on = qs.findLastIndex(it => it.el.getBoundingClientRect().top <= top);
  if (m.scrollHeight - m.scrollTop - m.clientHeight < 4) on = qs.length - 1; // ganz unten: die letzte Frage
  on = Math.max(0, on);
  btns.forEach((b, i) => b.classList.toggle('on', i === on));
  const b = btns[on]; if (b && (b.offsetTop < box.scrollTop || b.offsetTop + b.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = b.offsetTop - box.clientHeight / 2;
}

// ---------- Seiten ----------
// home = Chatliste (alle, eines Projekts oder eines Geräts), projects = alle Projekte und Gruppen, chat = offener Chat
let page = 'home';
const inSight = id => page === 'chat' && !$('.modal-bg.full') && shownInPane(id);
function setPage(p) {
  page = p;
  document.body.dataset.page = p;
  if ($('.modal-bg.full')) $('#modal-root').replaceChildren();
  $('#projects-pop').hidden = true;
  if (p === 'projects') renderProjectsPage();
  if (p === 'chat') { const t = currentTab(); if (t?.unread) { t.unread = false; renderList(); } }
  renderTop(); syncArtifact();
}
// Ansicht wechseln und die Liste zeigen (ohne einen Chat zu öffnen)
async function showProject(id) {
  view = 'chats'; chatFilter = 'alle'; looseOnly = false; doneMax = DONE_STEP; setSeg();
  $('#search').value = '';
  await switchProject(id, false);
  setPage('home');
}

// ---------- Leiste oben ----------
const MAX_PINS = 6;
// Angeheftete Projekte; solange nichts angeheftet wurde: die drei mit den neuesten Chats
function pins() {
  const all = store.projects || [], saved = uiGet('pins', null);
  if (Array.isArray(saved)) return saved.map(id => all.find(p => p.id === id)).filter(Boolean).slice(0, MAX_PINS);
  const last = p => Math.max(0, ...tabs.filter(t => t.projectId === p.id).map(t => t.updated || 0));
  return [...all].sort((a, b) => last(b) - last(a)).slice(0, 3);
}
const isPinned = id => pins().some(p => p.id === id);
function setPinned(id, on) {
  const ids = pins().map(p => p.id).filter(x => x !== id);
  if (on && ids.length >= MAX_PINS) return toast(_('Höchstens {n} Projekte lassen sich anheften', { n: MAX_PINS }));
  uiSet('pins', on ? [...ids, id] : ids);
  renderTop(); renderProjectsPage();
}
const waits = t => t.running && t.items.some(it => (it.kind === 'perm' || it.kind === 'plan' || it.kind === 'question') && !it.answered);
const works = t => t.running || bgRunning(t);
const dropOn = (types, fn) => ({
  ondragover: e => { if ([...e.dataTransfer.types].some(x => types.includes(x))) { e.preventDefault(); e.currentTarget.classList.add('drop'); } },
  ondragleave: e => e.currentTarget.classList.remove('drop'),
  ondrop: e => { e.preventDefault(); e.currentTarget.classList.remove('drop'); fn(e); },
});
function renderTop() {
  if (!store) return;
  const pid = activeProjectId();
  const here = page === 'chat' ? currentTab()?.projectId || null : page === 'home' ? pid : null;
  $('#rail-all').classList.toggle('active', page === 'home' && pid === 'all');
  $('#btn-projects').classList.toggle('active', page === 'projects' || (page === 'home' && pid !== 'all' && !isPinned(pid)));
  fill($('#pins'), pins().map(pr => el('button', { class: 'pin' + (pr.id === here ? ' active' : ''), title: pr.name + (pr.cwd ? '\n' + pr.cwd : ''), onclick: () => showProject(pr.id),
    oncontextmenu: e => { e.preventDefault(); openProjectForm(pr); }, ...dropOn(['text/chat', 'text/project'], e => onRailDrop(e, pr.id)) },
  avatar(pr, 'xs'), el('span', {}, pr.name), tabs.some(t => t.projectId === pr.id && t.unread) ? el('i', { class: 'news' }) : null)));
  $('#top-sep').hidden = !$('#pins').children.length;
  noteNav();
  renderDock();
}
// Leiste unten: nur Chats, die warten oder arbeiten; der Rest steht in der Liste
const DOCK_MAX = 3;
function renderDock() {
  const other = tabs.filter(t => page !== 'chat' || !inSight(t.id)); // der offene Chat zeigt seinen Stand schon selbst
  const w = other.filter(waits), a = other.filter(t => works(t) && !w.includes(t));
  const all = [...w, ...a], shown = all.slice(0, DOCK_MAX), rest = all.length - shown.length;
  fill($('#dock'),
    shown.map(t => el('button', { class: 'dk' + (w.includes(t) ? ' wait' : '') + (inSight(t.id) ? ' active' : ''), title: (t.title || _('Neuer Chat')) + '\n' + (w.includes(t) ? _('wartet auf dich') : _('arbeitet …')), onclick: () => openTab(t.id) },
      tabAvatar(t, 'xs'), el('span', {}, t.title || _('Neuer Chat')), w.includes(t) ? null : el('span', { class: 'spinner sm' }))),
    rest > 0 ? el('button', { class: 'dk', onclick: async () => { const f = w.length > DOCK_MAX ? 'wartet' : 'arbeitet'; await showProject('all'); chatFilter = f; renderList(); } }, _('{n} weitere', { n: rest })) : null);
  $('#dock').hidden = !all.length;
  document.body.style.setProperty('--dock-h', all.length ? (shown.length + (rest > 0)) * 39 + 24 + 'px' : '0px'); // Platz für die Weihnachtsdeko darüber
}
let shellTimer = null; // Rückfragen und Antworten: Liste und Leisten gesammelt nachziehen
function refreshShell() { clearTimeout(shellTimer); shellTimer = setTimeout(() => { if (store) renderList(); }, 60); }

// Symbol eines Chats: eigenes Bild, sonst Projekt, sonst Gerät, sonst der Ordner
function tabAvatar(t, cls = '') {
  if (chatIcon(t)) return avatar({ icon: chatIcon(t) }, cls);
  const pr = project(t.projectId) || (t.host && hostStores[t.host]?.projects?.find(p => p.id === t.hostProjectId || (p.cwd && within(t.cwd, p.cwd))));
  if (pr) return avatar(pr, cls);
  if (t.host) return hostAvatar(hostInfo(t.host) || { name: hostName(t.host) }, cls);
  return el('div', { class: 'avatar loose ' + cls }, icon(ICONS.chat));
}
const groupName = pr => (store.projectGroups || []).find(g => g.id === pr?.groupId)?.name || '';

// ---------- Projektseite ----------
let projOnlyNews = false;
function renderProjectsPage() {
  const box = $('#projects-list'); if (!box || !store) return;
  const q = $('#projects-search').value.trim().toLowerCase();
  const all = store.projects || [], groups = store.projectGroups || [];
  const mine = p => tabs.filter(t => t.projectId === p.id);
  const news = p => mine(p).some(t => t.unread || works(t));
  const hit = (p, g) => (p.name + ' ' + (g?.name || '')).toLowerCase().includes(q) && (!projOnlyNews || news(p));
  fill($('#projects-chips'), [[false, _('Alle'), all.length], [true, _('Mit Neuigkeiten'), all.filter(news).length]].map(([v, l, n]) =>
    el('button', { 'aria-pressed': String(projOnlyNews === v), onclick: () => { projOnlyNews = v; renderProjectsPage(); } }, l, el('span', { class: 'n' }, String(n)))));
  const row = pr => {
    const ts = mine(pr), w = ts.filter(waits).length, on = isPinned(pr.id);
    return el('div', { class: 'pr', role: 'button', tabindex: '0', title: (pr.cwd ? pr.cwd + '\n' : '') + _('Rechtsklick: bearbeiten'), onclick: () => showProject(pr.id), onkeydown: e => { if (e.key === 'Enter' && e.target === e.currentTarget) showProject(pr.id); },
      oncontextmenu: e => { e.preventDefault(); openProjectForm(pr); }, draggable: 'true', ondragstart: e => e.dataTransfer.setData('text/project', pr.id), ...dropOn(['text/chat', 'text/project'], e => { e.stopPropagation(); onRailDrop(e, pr.id); }) },
    avatar(pr, 'xs'), el('b', {}, pr.name),
    w ? el('span', { class: 'w-badge', title: _('wartet auf dich') }, String(w)) : ts.some(works) ? el('span', { class: 'spinner sm' }) : ts.some(t => t.unread) ? el('i', { class: 'news' }) : null,
    el('button', { class: 'pinb' + (on ? ' on' : ''), title: on ? _('Oben lösen') : _('Oben anheften'), onclick: e => { e.stopPropagation(); setPinned(pr.id, !on); } }, icon(ICONS.pin)),
    el('small', { title: _('Chats') }, String(ts.length)));
  };
  const block = (g, kids) => el('div', { class: 'gp', ...(g ? dropOn(['text/project'], e => moveProjectToGroup(e.dataTransfer.getData('text/project'), g.id)) : {}) },
    el('div', { class: 'gh', style: g ? `--c:${g.color}` : '' }, icon(ICONS.folder), el('span', {}, g ? g.name : _('Ohne Gruppe')),
      g ? el('button', { class: 'ge', title: _('Gruppe bearbeiten'), onclick: () => openGroupForm(g) }, icon(ICONS.dots)) : null), kids.map(row));
  const nodes = groups.map(g => { const kids = all.filter(p => p.groupId === g.id && hit(p, g)); return kids.length || (!q && !projOnlyNews) ? block(g, kids) : null; }).filter(Boolean);
  const loose = all.filter(p => !groups.some(g => g.id === p.groupId) && hit(p));
  if (loose.length) nodes.push(block(null, loose));
  for (const h of remoteState?.hosts || []) { // Projekte anderer PCs und Server
    const kids = (hostStores[h.id]?.projects || []).filter(p => (p.name + ' ' + h.name).toLowerCase().includes(q));
    if (projOnlyNews || (q && !kids.length && !h.name.toLowerCase().includes(q))) continue;
    nodes.push(el('div', { class: 'gp' }, el('div', { class: 'gh' }, icon(h.kind === 'ssh' ? SERVER : MONITOR), el('button', { class: 'gl', onclick: () => showHost(h.id) }, h.name), el('i', { class: 'st' + (h.state === 'connected' ? ' on' : ''), title: h.state === 'connected' ? _('verbunden') : _('nicht verbunden') })),
      kids.map(p => el('div', { class: 'pr', role: 'button', tabindex: '0', title: p.cwd || '', onclick: () => showHost(h.id, p.id), onkeydown: e => { if (e.key === 'Enter') showHost(h.id, p.id); } }, avatar(p, 'xs'), el('b', {}, p.name), el('small', {}, String(tabs.filter(t => t.host === h.id && (t.hostProjectId ? t.hostProjectId === p.id : p.cwd && within(t.cwd, p.cwd))).length)))))); 
  }
  if (!nodes.length) nodes.push(el('div', { class: 'list-empty' }, all.length ? _('Kein Projekt passt dazu.') : _('Noch keine Projekte. Ein Projekt fasst Chats zusammen und startet neue Chats gleich im richtigen Ordner.')));
  fill(box, el('div', { class: 'cols' }, nodes)); // eigene Hülle: Spalten wachsen nach unten statt zur Seite
}
async function showHost(host, projectId = null) {
  if (projectId) hostProjectFilter[host] = projectId; else delete hostProjectFilter[host];
  await showProject('host:' + host);
}

// ---------- Projekte-Menü und Menü oben rechts ----------
function toggleProjectsPop(open = $('#projects-pop').hidden) {
  closeMenus();
  $('#projects-pop').hidden = !open;
  if (!open) return;
  const r = $('#btn-projects').getBoundingClientRect();
  $('#projects-pop').style.left = Math.max(12, r.left - 90) + 'px';
  $('#projects-filter').value = ''; renderRail(); $('#projects-filter').focus();
}
function openMainMenu() {
  if ($('#main-menu')) return closeMenus();
  closeMenus(); $('#projects-pop').hidden = true;
  const go = (label, ic, fn, extra) => el('button', { class: 'pm-item', onclick: () => { closeMenus(); fn(); } }, el('span', { class: 'pm-ic' }, typeof ic === 'string' && ic.startsWith('<') ? icon(ic) : ic), label, extra || null);
  document.body.append(el('div', { class: 'popmenu', id: 'main-menu', style: 'right:18px; top:68px' },
    xmasOn() ? go(_('Adventskalender'), '🎁', openAdvent) : null,
    go(_('Verlauf'), ICONS.clock, () => openHistory()),
    go(_('Favoriten'), ICONS.star, () => { view = 'favorites'; setSeg(); setPage('home'); renderList(); }),
    go(_('Konten'), ICONS.user, openAccounts), go(_('Fernzugriff'), MONITOR, openRemote), go(_('Erweiterungen'), ICONS.plug, () => openExtensions()),
    el('div', { class: 'pm-sep' }), go(_('Einstellungen'), ICONS.sliders, openSettings),
    el('div', { class: 'pm-brand' }, el('span', {}, `Swapline ${VERSION} · by`), el('img', { src: BRAND.logo(isDark()), alt: 'ARFEP' }))));
}
function openHistory(q = '') {
  view = 'history'; if (q) $('#search').value = q;
  setSeg(); setPage('home'); renderList();
}

// ---------- Seiten in den Einstellungen: Reiter ----------
const FULL_PAGES = ['settings', 'accounts', 'remote', 'extensions', 'advent'];
function pageTabs(cls) {
  if (cls === 'advent') return null;
  return el('div', { class: 'ptabs' }, [['settings', _('Allgemein'), ICONS.sliders, openSettings], ['accounts', _('Konten'), ICONS.user, openAccounts], ['remote', _('Fernzugriff'), MONITOR, openRemote], ['extensions', _('Erweiterungen'), ICONS.plug, () => openExtensions()]]
    .map(([k, l, ic, fn]) => el('button', { 'aria-pressed': String(k === cls), onclick: fn }, icon(ic), l)));
}

// ---------- Verbrauch und Konten (unten links) ----------
const pctOf = w => Math.round((w?.resetsAt && w.resetsAt * 1000 < Date.now() ? 0 : w?.utilization || 0) * 100); // Zeitraum abgelaufen: wieder 0 %
function usageRow(label, w, long) {
  const p = w ? pctOf(w) : null, over = w?.resetsAt && w.resetsAt * 1000 > Date.now();
  return el('span', { class: 'u', title: over ? _('Zurückgesetzt: {t}', { t: new Date(w.resetsAt * 1000).toLocaleString(locale()) }) : '' },
    el('span', {}, label), el('b', {}, p == null ? '–' : _('{n} %', { n: p })),
    el('span', { class: 'meter' }, el('i', { class: p >= 95 ? 'crit' : p >= 80 ? 'warn' : '', style: `width:${Math.min(100, p || 0)}%` })),
    long ? el('small', {}, over ? resetIn(w.resetsAt) : '') : null);
}
const usageRows = (pid, long) => { if (isOllama(profile(pid))) return [el('span', { class: 'u local' }, el('span', {}, _('Lokal, ohne Limits')))]; const w = store.usage?.[pid]?.limits?.unifiedWindows; return [usageRow(_('5 Std'), w?.five_hour, long), usageRow(_('Woche'), w?.seven_day, long)]; };
function renderUsage() {
  if (!store) return;
  const p = activeProfile(), st = status[p.id];
  fill($('#btn-account'), el('span', { class: 'who' }, avatar(p, 'xs'), el('b', {}, p.name), st && !st.loggedIn ? el('small', { class: 'off' }, st.claudeMissing || st.ollama ? stateText(st) : _('abgemeldet')) : null, icon('<path d="m7 14 5-5 5 5"/>')), usageRows(p.id));
  $('#btn-account').title = _('Konten und Verbrauch');
  const list = $('#acc-usage'); if (list) fill(list, accountEntries());
}
function accountEntries() {
  return store.profiles.map(p => {
    const st = status[p.id], on = p.id === store.activeProfileId, l = store.usage?.[p.id]?.limits;
    return el('button', { class: 'ac' + (on ? ' sel' : ''), title: [st?.email, l?.seenAt ? _('Stand: {t}', { t: new Date(l.seenAt).toLocaleString(locale()) }) : isOllama(p) ? '' : _('Noch keine Limits bekannt')].filter(Boolean).join('\n'), onclick: () => { closeMenus(); if (!on) switchProfile(p.id); } },
      el('span', { class: 'h' }, avatar(p, 'xs'), el('b', {}, p.name), el('small', { class: on ? 'on' : '' }, st && !st.loggedIn ? stateText(st) : on ? _('Aktiv') : _('Wechseln'))), usageRows(p.id, true));
  });
}
function openAccountMenu() {
  closeMenus();
  const r = $('#btn-account').getBoundingClientRect(), u = store.usage?.[store.activeProfileId] || {};
  const today = u.days?.[new Date().toISOString().slice(0, 10)] || 0;
  document.body.append(el('div', { class: 'popmenu', id: 'account-menu', style: `left:${r.left}px; bottom:${window.innerHeight - r.top + 10}px` },
    el('div', { id: 'acc-usage' }, accountEntries()),
    el('div', { class: 'pm-sep' }),
    isOllama(activeProfile()) ? null : el('div', { class: 'pm-note', title: _('Geschätzter API-Gegenwert laut Claude Code. Bei Abos zahlst du das nicht zusätzlich.') }, _('Gegenwert heute / gesamt') + `: $${today.toFixed(2)} / $${(u.costUsd || 0).toFixed(2)}`),
    el('div', { class: 'ft' }, el('button', { class: 'ghost', onclick: () => { closeMenus(); openAddProfile(); } }, _('+ Konto hinzufügen')), el('button', { class: 'ghost', onclick: () => { closeMenus(); openAccounts(); } }, _('Konten verwalten')))));
  refreshLimits();
  store.profiles.filter(isOllama).forEach(p => refreshStatus(p.id)); // läuft Ollama gerade?
}
// Limits ohne Nachricht an Claude auffrischen (Claude Code fragt selbst nach, kostet keine Tokens). Geht nur bei Konten, die
// normal angemeldet sind – mit Token aus `claude setup-token` meldet Claude Code keine Limits.
const LIMITS_EVERY = 5 * 60e3;
let limitsAt = 0;
function refreshLimits(force = false) {
  if (!api.usage?.refresh || (!force && Date.now() - limitsAt < 60e3)) return;
  limitsAt = Date.now();
  api.usage.refresh().catch(() => {});
}
setInterval(() => { if (store) { if (!document.hidden && Date.now() - limitsAt >= LIMITS_EVERY) refreshLimits(); renderUsage(); } }, 60e3);
document.addEventListener('visibilitychange', () => { if (store && !document.hidden) { renderUsage(); if (Date.now() - limitsAt >= LIMITS_EVERY) refreshLimits(); } });

// ---------- Suche (Strg+K) ----------
function openPalette() {
  closeMenus(); $('#projects-pop').hidden = true;
  if ($('#palette')) return $('#palette').remove();
  let hits = [], cur = 0;
  const input = el('input', { type: 'text', placeholder: _('Chat, Projekt oder Seite'), 'aria-label': _('Suchen') });
  const list = el('div', { class: 'pl' });
  const close = () => veil.remove();
  const veil = el('div', { id: 'palette', onmousedown: e => { if (e.target === veil) close(); } }, el('div', { class: 'pal' }, el('div', { class: 'pq' }, icon(ICONS.search), input), list));
  const PAGES = [[_('Neuer Chat'), 'Strg+N', '<path d="M12 5v14M5 12h14"/>', () => newChat()], [_('Alle Chats'), '', ICONS.chat, () => showProject('all')], [_('Projekte'), '', ICONS.grid, () => setPage('projects')], [_('Verlauf'), '', ICONS.clock, () => openHistory()],
    [_('Konten'), '', ICONS.user, openAccounts], [_('Fernzugriff'), '', MONITOR, openRemote], [_('Erweiterungen'), '', ICONS.plug, () => openExtensions()], [_('Einstellungen'), '', ICONS.sliders, openSettings]];
  const run = h => { close(); h.fn(); };
  const mark = () => [...list.querySelectorAll('.pm-item')].forEach((b, i) => { b.classList.toggle('sel', i === cur); if (i === cur) b.scrollIntoView({ block: 'nearest' }); });
  const draw = () => {
    const q = input.value.trim().toLowerCase(), has = (...s) => s.some(x => (x || '').toLowerCase().includes(q));
    const chats = tabs.filter(t => has(t.title, project(t.projectId)?.name)).sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, q ? 8 : 5)
      .map(t => ({ sec: _('Chats'), av: tabAvatar(t, 'xs'), name: t.title || _('Neuer Chat'), sub: project(t.projectId)?.name || (t.host ? hostName(t.host) : ''), fn: () => openTab(t.id) }));
    const projs = (store.projects || []).filter(p => has(p.name, groupName(p))).slice(0, q ? 6 : 4).map(p => ({ sec: _('Projekte'), av: avatar(p, 'xs'), name: p.name, sub: groupName(p), fn: () => showProject(p.id) }));
    const pages = PAGES.filter(x => has(x[0])).slice(0, q ? 8 : 4).map(([name, sub, ic, fn]) => ({ sec: _('Seiten'), av: el('span', { class: 'pi-ic' }, icon(ic)), name, sub, fn }));
    hits = [...chats, ...projs, ...pages];
    if (q.length >= 2) hits.push({ sec: _('Verlauf'), av: el('span', { class: 'pi-ic' }, icon(ICONS.clock)), name: _('„{q}“ in allen Sitzungen suchen', { q: input.value.trim() }), sub: '', fn: () => openHistory(input.value.trim()) });
    cur = 0;
    let sec = '';
    fill(list, hits.flatMap((h, i) => { const head = h.sec !== sec ? el('div', { class: 'pm-title' }, h.sec) : null; sec = h.sec;
      return [head, el('button', { class: 'pm-item', onmousemove: () => { if (cur !== i) { cur = i; mark(); } }, onclick: () => run(h) }, h.av, el('span', { class: 'pt' }, q ? highlight(h.name, q) : h.name), h.sub ? el('small', {}, h.sub) : null)]; }),
    hits.length ? null : el('div', { class: 'list-empty' }, _('Keine Treffer.')));
    mark();
  };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (hits.length) { cur = (cur + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; mark(); } }
    if (e.key === 'Enter') { e.preventDefault(); if (hits[cur]) run(hits[cur]); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
  });
  document.body.append(veil); draw(); input.focus();
}
