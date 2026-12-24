// Swapline – Weihnachtsdeko: Schnee, Lichterkette, Schlitten, Baum, Schneemann, Zuckerstangen, Adventskalender, Feuerwerk.
// Nur vom 1. Dezember bis 6. Januar, in den Einstellungen ganz oder einzeln abschaltbar. Reine Anzeige, ohne Netz.
// Pausiert bei verstecktem Fenster; bei „Animationen aus“ in Windows ohne Schnee, Schlitten und Feuerwerk.
'use strict';

const XMAS_PARTS = ['schnee', 'lichter', 'schlitten', 'deko', 'mann', 'zucker', 'feuer'];
let xmasToday = () => new Date(); // Tests setzen ein festes Datum
const xmasSeason = () => { const d = xmasToday(), m = d.getMonth(), day = d.getDate(); return m === 11 || (m === 0 && day <= 6); };
const xmasSet = () => ({ on: true, ...Object.fromEntries(XMAS_PARTS.map(k => [k, true])), ...uiGet('xmas', {}) });
const xmasOn = () => xmasSeason() && xmasSet().on;
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
function applyXmas() {
  const s = xmasSet(), on = xmasOn(), root = document.documentElement;
  for (const k of XMAS_PARTS) root.toggleAttribute('data-x-' + k, on && !!s[k]);
  if (on && !$('#xmas')) buildXmas();
  if (!on) { $('#xmas')?.remove(); $('.modal.advent')?.closest('.modal-bg').remove(); }
  scheduleSnow();
}
function setXmas(patch) { uiSet('xmas', { ...xmasSet(), ...patch }); applyXmas(); }

const BULBS = ['#E5484D', '#F0B94A', '#46A758', '#5BA6FF'];
function wireSvg(n) {
  let p = 'M0 2', b = '';
  for (let i = 0; i < n; i++) {
    const x = i * 60; p += ` Q${x + 30} 18 ${x + 60} 2`;
    [[12, 8], [30, 11], [48, 8]].forEach(([dx, y], k) => { const c = (i * 3 + k) % 4; b += `<g class="bu b${c}"><rect x="${x + dx - 1.5}" y="${y - 1}" width="3" height="3" fill="#5F646A" stroke="none"/><ellipse cx="${x + dx}" cy="${y + 5.5}" rx="2.8" ry="4" fill="${BULBS[c]}" stroke="none"/></g>`; });
  }
  return `<svg class="wire" width="${n * 60}" height="22" viewBox="0 0 ${n * 60} 22"><path d="${p}" stroke="#5F646A" stroke-width="1.2"/>${b}</svg>`;
}
const TREE_SVG = '<svg viewBox="0 0 90 116"><rect x="40" y="94" width="10" height="13" fill="#7A4F2E"/><path d="M45 16 67 46H57L75 70H63L82 96H8L27 70H15L33 46H23Z" fill="#2B8A4B"/><path d="M45 16 67 46H57L75 70H63L82 96H45Z" fill="#237540"/><path d="m45 3 3.4 7 7.6 1-5.600 5.300 1.400 7.600L45 20.200l-6.800 3.700 1.400-7.600L34 11l7.600-1Z" fill="#F5C542"/><path d="M29 49q16 9 31-1M21 74q24 11 46-1" fill="none" stroke="#F5C542" stroke-width="1.6"/><circle class="bu b0" cx="45" cy="36" r="3.6" fill="#E5484D"/><circle class="bu b1" cx="36" cy="60" r="3.6" fill="#F0B94A"/><circle class="bu b3" cx="55" cy="63" r="3.6" fill="#5BA6FF"/><circle class="bu b3" cx="27" cy="86" r="3.6" fill="#5BA6FF"/><circle class="bu b0" cx="45" cy="82" r="3.6" fill="#E5484D"/><circle class="bu b1" cx="64" cy="87" r="3.6" fill="#F0B94A"/><g><rect x="2" y="97" width="20" height="16" rx="2" fill="#E5484D"/><path d="M12 97v16M2 104h20" stroke="#FFF" stroke-width="2.500"/><path d="M12 97q-7-8-8-3t8 3q7-8 8-3t-8 3" fill="none" stroke="#E5484D" stroke-width="2"/><rect x="66" y="100" width="17" height="13" rx="2" fill="#5BA6FF"/><path d="M74.500 100v13M66 106h17" stroke="#FFF" stroke-width="2"/></g></svg>';
const MAN_SVG = '<svg viewBox="0 0 80 104"><ellipse cx="40" cy="99" rx="30" ry="4" fill="#000" opacity=".18"/><g class="arm"><path d="M58 56 74 40M69 45l1-8M70 44l7 0" stroke="#7A4F2E" stroke-width="2.600" fill="none" stroke-linecap="round"/></g><path d="M22 57 7 66M12 63l-5-3" stroke="#7A4F2E" stroke-width="2.600" fill="none" stroke-linecap="round"/><circle cx="40" cy="78" r="21" fill="#F4F8FC" stroke="#BFD0E2"/><circle cx="40" cy="53" r="16" fill="#F4F8FC" stroke="#BFD0E2"/><circle cx="40" cy="32" r="12.500" fill="#F4F8FC" stroke="#BFD0E2"/><path d="M28 41q12 7 24 0l1 5q-13 7-26 0Z" fill="#E5484D"/><path d="m46 45 6 13-6 2-4-13Z" fill="#C93A40"/><circle cx="36" cy="30" r="1.700" fill="#1C1D1F"/><circle cx="45" cy="30" r="1.700" fill="#1C1D1F"/><path d="m40 33-11 3 11 1.500Z" fill="#F08A35"/><path d="M36 38q5 3 9 0" stroke="#1C1D1F" fill="none" stroke-width="1.200"/><circle cx="40" cy="56" r="1.800" fill="#1C1D1F"/><circle cx="40" cy="63" r="1.800" fill="#1C1D1F"/><rect x="26" y="18" width="28" height="4" rx="2" fill="#30343A"/><rect x="31" y="3" width="18" height="16" rx="2" fill="#30343A"/><rect x="31" y="13" width="18" height="4" fill="#E5484D"/></svg>';
const HAT_SVG = '<svg class="hat" viewBox="0 0 27 21"><path d="M4 15Q7 2 17 3q6 1 7 8l-3 1q-1-3-3-3l2 6Z" fill="#E5484D"/><rect x="2" y="13.500" width="20" height="5" rx="2.500" fill="#FFF"/><circle cx="23" cy="12.500" r="2.800" fill="#FFF"/></svg>';
function buildXmas() {
  const say = el('span', { class: 'say', hidden: true });
  $('#app').append(el('div', { id: 'xmas' },
    el('canvas', { class: 'snow', 'aria-hidden': 'true' }), el('div', { class: 'wirebox', 'aria-hidden': 'true', html: wireSvg(48) }),
    el('div', { class: 'sleigh', 'aria-hidden': 'true' }, el('span', {}, '🦌'), el('span', {}, '🦌'), el('span', { class: 'sl' }, '🛷', el('i', {}, '🎅'))),
    el('button', { class: 'tree', title: _('Frohe Weihnachten!'), 'aria-label': _('Weihnachtsbaum'), onclick: e => xmasParty(e.currentTarget), html: TREE_SVG }),
    el('div', { class: 'man' }, say, el('button', { title: _('Hallo!'), 'aria-label': _('Schneemann'), onclick: () => snowmanTalk(), html: MAN_SVG }))));
  if (!$('.isl.tl .hat')) $('.isl.tl').insertAdjacentHTML('afterbegin', HAT_SVG);
  setTimeout(flySleigh, 4000);
}

// ---------- Schnee ----------
let snowFrame = 0, snowLast = 0, flakes = [], snowW = 0, snowH = 0;
const snowActive = () => document.documentElement.hasAttribute('data-x-schnee') && !calmMotion.matches && !document.hidden && !!$('#xmas .snow');
function scheduleSnow() { if (!snowFrame && snowActive()) snowFrame = requestAnimationFrame(drawSnow); }
function newFlake(y) { const z = Math.random(); return { x: Math.random() * snowW, y, z, r: 1 + z * 2.4, v: 14 + z * 30, p: Math.random() * 6.3, star: z > .86 }; }
function drawSnow(t) {
  snowFrame = 0;
  if (!snowActive()) return;
  snowFrame = requestAnimationFrame(drawSnow);
  if (t - snowLast < 32) return; // höchstens 30 Bilder je Sekunde
  const dt = Math.min(.1, (t - snowLast) / 1000); snowLast = t;
  const cv = $('#xmas .snow'), g = cv.getContext('2d'), q = devicePixelRatio || 1;
  if (snowW !== cv.clientWidth || snowH !== cv.clientHeight || cv.width !== Math.round(snowW * q)) {
    snowW = cv.clientWidth; snowH = cv.clientHeight; cv.width = Math.round(snowW * q); cv.height = Math.round(snowH * q);
    flakes = Array.from({ length: Math.min(110, Math.round(snowW * snowH / 10000)) }, () => newFlake(Math.random() * snowH));
  }
  g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, snowW, snowH);
  g.fillStyle = g.strokeStyle = isDark() ? 'rgb(225,236,250)' : 'rgb(120,160,205)'; g.lineWidth = 1;
  flakes.forEach((f, i) => {
    f.y += f.v * dt; f.p += dt; f.x += Math.sin(f.p) * 9 * dt;
    if (f.y > snowH + 8) flakes[i] = newFlake(-8);
    g.globalAlpha = .3 + f.z * .45; g.beginPath();
    if (f.star) { for (let a = 0; a < 3; a++) { const w = f.p * .3 + a * Math.PI / 3, x = Math.cos(w) * 5, y = Math.sin(w) * 5; g.moveTo(f.x - x, f.y - y); g.lineTo(f.x + x, f.y + y); } g.stroke(); }
    else { g.arc(f.x, f.y, f.r, 0, 6.3); g.fill(); }
  });
}
document.addEventListener('visibilitychange', scheduleSnow);

// ---------- Schlitten, Schneemann, Baum ----------
function flySleigh() { const s = $('#xmas .sleigh'); if (!s || document.hidden || calmMotion.matches) return; s.classList.remove('fly'); void s.offsetWidth; s.classList.add('fly'); }
setInterval(flySleigh, 45000);
let sayIndex = 0, sayTimer = null;
function snowmanTalk() {
  const s = $('#xmas .say'); if (!s) return;
  const n = tabs.filter(waits).length;
  const lines = [_('Frohe Weihnachten!'), n === 1 ? _('1 Chat wartet auf dich') : n ? _('{n} Chats warten auf dich', { n }) : _('Kein Chat wartet auf dich'), _('Mir ist gar nicht kalt'), _('Hast du schon ein Türchen geöffnet?'), _('Claude backt gerade Code'), _('Bitte nicht die Heizung aufdrehen')];
  s.textContent = lines[sayIndex++ % lines.length]; s.hidden = false;
  clearTimeout(sayTimer); sayTimer = setTimeout(() => { s.hidden = true; }, 4500);
}
function xmasParty(from) {
  if (calmMotion.matches) return;
  const a = from.getBoundingClientRect();
  for (let i = 0; i < 16; i++) {
    const e = el('span', { class: 'conf', style: `left:${a.left + 30}px;top:${a.top + 20}px` }, ['🎁', '⭐', '❄️', '🍪', '🔔'][i % 5]);
    document.body.append(e);
    const x = -40 - Math.random() * 230, y = -60 - Math.random() * 190;
    e.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${x * .7}px,${y}px) rotate(${x}deg)`, opacity: 1, offset: .45 }, { transform: `translate(${x}px,60px) rotate(${x * 2}deg)`, opacity: 0 }], { duration: 1500 + Math.random() * 700, easing: 'ease-out' }).onfinish = () => e.remove();
  }
}

// ---------- Adventskalender ----------
const ADVENT = [['⭐', N_('Strg+K sucht in Chats, Projekten und Seiten.')], ['🍪', N_('Projekte, die du oft brauchst, heftest du oben an.')], ['🔔', N_('Gelb umrandete Chats unten warten auf deine Antwort.')], ['🕯️', N_('Zwei Chats passen nebeneinander: Strg+#.')], ['🧦', N_('Die Ordneransicht zeigt deine Chats nach Projekt.')], ['🎅', N_('Nikolaus! Heute ist eine Pause erlaubt.')],
  ['📱', N_('Mit dem Handy antwortest du Claude auch vom Sofa.')], ['❄️', N_('Gruppen halten viele Projekte übersichtlich.')], ['🍊', N_('Ein Klick auf den Verbrauch zeigt alle deine Konten.')], ['🎶', N_('Nachrichten kannst du auch diktieren.')], ['🌟', N_('Jedes Projekt bekommt sein eigenes Bild oder Symbol.')], ['🥨', N_('Halbzeit! Noch zwölf Türchen.')],
  ['🦌', N_('Im Verlauf findest du alte Sitzungen wieder.')], ['🍫', N_('Kleine Aufgaben laufen auf Wunsch mit kleineren Modellen.')], ['🎁', N_('Dateien ziehst du einfach in den Chat.')], ['⛄', N_('Klick mal auf den Schneemann.')], ['🎄', N_('Klick mal auf den Baum.')], ['🕊️', N_('Ein neuer Chat für ein neues Thema spart Verbrauch.')],
  ['🧣', N_('Hell oder dunkel stellst du unter „Aussehen“ um.')], ['☕', N_('Lange Aufgabe gestartet? Zeit für einen Tee.')], ['🌙', N_('Heute ist fast die längste Nacht des Jahres.')], ['🧤', N_('Neue Versionen von Claude Code meldet dir Swapline.')], ['🎀', N_('Noch einmal schlafen!')], ['🎆', N_('Frohe Weihnachten! Danke, dass du Swapline nutzt.')]];
const ADVENT_ORDER = [7, 18, 3, 12, 22, 9, 15, 1, 20, 5, 11, 24, 2, 16, 8, 19, 13, 4, 23, 10, 6, 17, 21, 14];
const adventDay = () => { const d = xmasToday(); return d.getMonth() === 11 ? Math.min(24, d.getDate()) : 24; };
// geöffnete Türchen je Winter (Januar gehört zum Vorjahr)
const adventYear = () => { const d = xmasToday(); return String(d.getMonth() === 11 ? d.getFullYear() : d.getFullYear() - 1); };
const adventOpened = () => { const o = uiGet('advent', {}); return Array.isArray(o[adventYear()]) ? o[adventYear()] : []; };
function openAdvent() {
  const grid = el('div', { class: 'adv' }), text = el('div', { class: 'advt', 'aria-live': 'polite' }), count = el('small', { class: 'muted' });
  modal('advent', _('Adventskalender'), count, text, grid);
  const draw = n => {
    const today = adventDay(), op = adventOpened();
    count.textContent = _('{n} von 24 geöffnet', { n: op.length });
    fill(text, !n ? _('Heute ist Türchen {n} dran.', { n: today }) : n > today ? _('Türchen {n} geht erst am {n}. Dezember auf.', { n }) : [el('b', {}, ADVENT[n - 1][0] + ' ' + n), ' ' + _(ADVENT[n - 1][1])]);
    fill(grid, ADVENT_ORDER.map(i => el('button', { class: 'door' + (op.includes(i) ? ' auf' : i > today ? ' zu' : i === today ? ' jetzt' : ''), 'aria-label': _('Türchen {n}', { n: i }), onclick: () => open(i) }, op.includes(i) ? ADVENT[i - 1][0] : String(i))));
  };
  const open = n => {
    if (n <= adventDay() && !adventOpened().includes(n)) { uiSet('advent', { [adventYear()]: [...adventOpened(), n] }); if (n === 24) fireworks(); }
    draw(n);
  };
  draw();
}

// ---------- Feuerwerk (Silvester und Neujahr, einmal je Start) ----------
function fireworks() {
  if (calmMotion.matches || $('.fw')) return;
  const cv = el('canvas', { class: 'fw', 'aria-hidden': 'true' }); document.body.append(cv);
  const g = cv.getContext('2d'), W = cv.clientWidth, H = cv.clientHeight, q = devicePixelRatio || 1;
  cv.width = W * q; cv.height = H * q; g.scale(q, q);
  const colors = ['#FF6B6B', '#FFD166', '#5BE38A', '#6FB6FF', '#D79BFF'];
  let parts = [], last = performance.now(), next = 0; const start = last;
  const step = t => {
    const dt = Math.max(0, Math.min(.05, (t - last) / 1000)), e = t - start; last = t;
    if (e > 7000) return cv.remove();
    if (e > next && e < 5200) {
      next = e + 330 + Math.random() * 260;
      const x = W * (.12 + Math.random() * .76), y = H * (.12 + Math.random() * .38), c = colors[Math.floor(Math.random() * 5)], n = 58;
      for (let i = 0; i < n; i++) { const a = i / n * 6.283, v = (i % 2 ? 1 : .6) * (90 + Math.random() * 60); parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1.5, c: i % 5 ? c : '#FFFFFF' }); }
    }
    g.clearRect(0, 0, W, H); g.lineWidth = 2.2; g.lineCap = 'round';
    parts = parts.filter(p => (p.l -= dt) > 0);
    for (const p of parts) { p.vx *= 1 - dt * 1.3; p.vy = p.vy * (1 - dt * 1.3) + 46 * dt; p.x += p.vx * dt; p.y += p.vy * dt; g.globalAlpha = Math.min(1, p.l); g.strokeStyle = p.c; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x - p.vx * .07, p.y - p.vy * .07); g.stroke(); }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  setTimeout(() => cv.remove(), 9000); // falls das Fenster dabei verdeckt wird
}
function startXmas() {
  applyXmas();
  const d = xmasToday(), ny = (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() === 1);
  if (xmasOn() && xmasSet().feuer && ny) setTimeout(fireworks, 1500);
  setInterval(applyXmas, 3600e3); // App läuft oft tagelang: Beginn und Ende der Weihnachtszeit mitbekommen
}
// Einstellungen: Zeilen im Abschnitt „Aussehen“ (nur in der Weihnachtszeit)
function xmasRows() {
  if (!xmasSeason()) return [];
  const names = { schnee: _('Schnee'), lichter: _('Lichter'), schlitten: _('Schlitten'), deko: _('Baum und Mütze'), mann: _('Schneemann'), zucker: _('Zuckerstangen'), feuer: _('Feuerwerk') };
  const main = el('input', { type: 'checkbox', class: 'tog', checked: xmasSet().on });
  const parts = el('div', { class: 'multi' });
  const draw = () => { parts.classList.toggle('off', !xmasSet().on); fill(parts, XMAS_PARTS.map(k => el('button', { 'data-x': k, 'aria-pressed': String(!!xmasSet()[k]), onclick: () => { setXmas({ [k]: !xmasSet()[k] }); draw(); if (k === 'schlitten' && xmasSet()[k]) flySleigh(); } }, names[k]))); };
  main.onchange = () => { setXmas({ on: main.checked }); draw(); };
  draw();
  return [el('label', { class: 'field sw' }, el('span', {}, _('Weihnachtsdeko'), el('small', {}, _('Erscheint jedes Jahr vom 1. Dezember bis 6. Januar'))), main),
    el('div', { class: 'field stack' }, el('span', {}, _('Was zu sehen ist'), el('small', {}, _('Das Feuerwerk startet an Silvester und Neujahr.'))), el('div', { class: 'multi-row' }, parts, el('button', { class: 'ghost', onclick: fireworks }, _('Feuerwerk ansehen'))))];
}
