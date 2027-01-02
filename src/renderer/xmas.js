// Swapline – Weihnachtsdeko: Schnee, Lichterkette, Schlitten, Baum, Schneemann, Zuckerstangen, Adventskalender, Feuerwerk.
// Weihnachtliches nur vom 1. bis 26. Dezember, leichter Schnee von Dezember bis Februar, Feuerwerk an Silvester und Neujahr.
// In den Einstellungen ganz oder einzeln abschaltbar. Reine Anzeige, ohne Netz.
// Pausiert bei verstecktem Fenster; bei „Animationen aus“ in Windows ohne Schnee, Schlitten und Feuerwerk.
'use strict';

const XMAS_PARTS = ['schnee', 'lichter', 'schlitten', 'deko', 'mann', 'huette', 'zucker', 'feuer'];
let xmasToday = () => new Date(); // Tests setzen ein festes Datum
const winterSeason = () => [11, 0, 1].includes(xmasToday().getMonth());
const xmasSeason = () => { const d = xmasToday(); return d.getMonth() === 11 && d.getDate() <= 26; };
const newYear = () => { const d = xmasToday(), m = d.getMonth(), day = d.getDate(); return (m === 11 && day === 31) || (m === 0 && day === 1); };
const xmasSet = () => ({ on: true, ...Object.fromEntries(XMAS_PARTS.map(k => [k, true])), ...uiGet('xmas', {}) });
const xmasOn = () => xmasSeason() && xmasSet().on;
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
function applyXmas() {
  const s = xmasSet(), on = winterSeason() && s.on, root = document.documentElement;
  for (const k of XMAS_PARTS) root.toggleAttribute('data-x-' + k, on && !!s[k] && (k === 'schnee' || xmasSeason()));
  if (on && !$('#xmas')) buildXmas();
  if (!on) $('#xmas')?.remove();
  if (!xmasOn()) $('.modal.advent')?.closest('.modal-bg').remove();
  scheduleSnow();
}
function setXmas(patch) { uiSet('xmas', { ...xmasSet(), ...patch }); applyXmas(); }

// Lichterkette: hängt in Bögen zwischen den beiden Leisten oben (nicht über ihnen), jede Birne mit weichem Schein
const BULBS = ['#F2555A', '#FFC457', '#4FBF73', '#62A8FF', '#FF9A4D'];
let wireSize = '', wireW = 1;
function drawWire() {
  const box = $('#xmas .wirebox'), l = $('.isl.tl')?.getBoundingClientRect(), r = $('.isl.tr')?.getBoundingClientRect(); if (!box || !l || !r) return;
  const x0 = l.right / uiScale(box), w = Math.round(r.left / uiScale(box) - x0), size = Math.round(x0) + ' ' + w;
  if (sizing() && box.firstChild && !box.hidden && w >= 70) { box.style.left = x0 + 'px'; box.style.transform = `scaleX(${w / wireW})`; return; } // beim Ziehen nur strecken, danach neu zeichnen
  box.style.transform = '';
  if (size === wireSize && box.firstChild) return;
  wireSize = size; wireW = w; box.hidden = w < 70; box.style.left = x0 + 'px'; box.style.width = w + 'px';
  const n = Math.max(1, Math.round(w / 170)), step = w / n, rnd = i => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v); }; // feste „Zufalls“-Werte: gleiche Kette bei jedem Zeichnen
  let path = '', bulbs = '', k = 0;
  for (let i = 0; i < n; i++) {
    const a = [i * step, i ? 5 : 24], b = [(i + 1) * step, i === n - 1 ? 24 : 5], sag = Math.min(34, 14 + step * .11) * (.8 + rnd(i) * .35), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2 + sag * 1.5;
    path += `M${a} Q${cx} ${cy} ${b}`;
    const m = Math.max(2, Math.round(step / 34));
    for (let j = 0; j < m; j++, k++) {
      const t = (j + .5) / m, u = 1 - t, x = u * u * a[0] + 2 * u * t * cx + t * t * b[0], y = u * u * a[1] + 2 * u * t * cy + t * t * b[1], c = k % BULBS.length;
      const tilt = ((b[1] - a[1]) * .1 + (t - .5) * -26 + (rnd(k + 7) - .5) * 14).toFixed(1);
      bulbs += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${tilt})"><circle class="glow" style="animation-delay:-${(rnd(k + 3) * 6).toFixed(1)}s" cy="9" r="17" fill="url(#xg${c})"/><rect x="-2" y="-1" width="4" height="4.500" rx="1" fill="#3E4A44"/><path d="M-2.200 3.200C-5 6-4.600 11 0 15 4.600 11 5 6 2.200 3.200Z" fill="${BULBS[c]}"/><path d="M-2 6Q-2.900 8.500-1.500 10.800" stroke="#fff" stroke-opacity=".75" stroke-width="1.100" stroke-linecap="round" fill="none"/></g>`;
    }
  }
  const defs = BULBS.map((c, i) => `<radialGradient id="xg${i}"><stop offset="0" stop-color="${c}" stop-opacity=".62"/><stop offset=".45" stop-color="${c}" stop-opacity=".2"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('');
  box.innerHTML = `<svg class="wire" style="width:${w}px;height:80px" viewBox="0 0 ${w} 80"><defs>${defs}</defs><path d="${path}" fill="none" stroke="#3E4A44" stroke-width="1.500" stroke-linecap="round"/>${bulbs}</svg>`;
}
const uiScale = e => e.currentCSSZoom || 1;
const wireWatch = new ResizeObserver(() => { drawWire(); const x = $('#xmas'), h = $('#btn-account').offsetHeight + 'px'; if (x && x.style.getPropertyValue('--acc-h') !== h) x.style.setProperty('--acc-h', h); }); // die Hütte steht auf dem Kasten mit dem Konto
const TREE_SVG = '<svg viewBox="0 0 90 116"><rect x="40" y="94" width="10" height="13" fill="#7A4F2E"/><path d="M45 16 67 46H57L75 70H63L82 96H8L27 70H15L33 46H23Z" fill="#2B8A4B"/><path d="M45 16 67 46H57L75 70H63L82 96H45Z" fill="#237540"/><path d="m45 3 3.4 7 7.6 1-5.600 5.300 1.400 7.600L45 20.200l-6.800 3.700 1.400-7.600L34 11l7.600-1Z" fill="#F5C542"/><path d="M29 49q16 9 31-1M21 74q24 11 46-1" fill="none" stroke="#F5C542" stroke-width="1.6"/><circle class="bu b0" cx="45" cy="36" r="3.6" fill="#E5484D"/><circle class="bu b1" cx="36" cy="60" r="3.6" fill="#F0B94A"/><circle class="bu b3" cx="55" cy="63" r="3.6" fill="#5BA6FF"/><circle class="bu b3" cx="27" cy="86" r="3.6" fill="#5BA6FF"/><circle class="bu b0" cx="45" cy="82" r="3.6" fill="#E5484D"/><circle class="bu b1" cx="64" cy="87" r="3.6" fill="#F0B94A"/><g><rect x="2" y="97" width="20" height="16" rx="2" fill="#E5484D"/><path d="M12 97v16M2 104h20" stroke="#FFF" stroke-width="2.500"/><path d="M12 97q-7-8-8-3t8 3q7-8 8-3t-8 3" fill="none" stroke="#E5484D" stroke-width="2"/><rect x="66" y="100" width="17" height="13" rx="2" fill="#5BA6FF"/><path d="M74.500 100v13M66 106h17" stroke="#FFF" stroke-width="2"/></g></svg>';
const MAN_SVG = '<svg viewBox="0 0 80 104"><ellipse cx="40" cy="99" rx="30" ry="4" fill="#000" opacity=".18"/><g class="arm"><path d="M58 56 74 40M69 45l1-8M70 44l7 0" stroke="#7A4F2E" stroke-width="2.600" fill="none" stroke-linecap="round"/></g><path d="M22 57 7 66M12 63l-5-3" stroke="#7A4F2E" stroke-width="2.600" fill="none" stroke-linecap="round"/><circle cx="40" cy="78" r="21" fill="#F4F8FC" stroke="#BFD0E2"/><circle cx="40" cy="53" r="16" fill="#F4F8FC" stroke="#BFD0E2"/><circle cx="40" cy="32" r="12.500" fill="#F4F8FC" stroke="#BFD0E2"/><path d="M28 41q12 7 24 0l1 5q-13 7-26 0Z" fill="#E5484D"/><path d="m46 45 6 13-6 2-4-13Z" fill="#C93A40"/><circle cx="36" cy="30" r="1.700" fill="#1C1D1F"/><circle cx="45" cy="30" r="1.700" fill="#1C1D1F"/><path d="m40 33-11 3 11 1.500Z" fill="#F08A35"/><path d="M36 38q5 3 9 0" stroke="#1C1D1F" fill="none" stroke-width="1.200"/><circle cx="40" cy="56" r="1.800" fill="#1C1D1F"/><circle cx="40" cy="63" r="1.800" fill="#1C1D1F"/><rect x="26" y="18" width="28" height="4" rx="2" fill="#30343A"/><rect x="31" y="3" width="18" height="16" rx="2" fill="#30343A"/><rect x="31" y="13" width="18" height="4" fill="#E5484D"/></svg>';
const HAT_SVG = '<svg class="hat" viewBox="0 0 27 21"><path d="M4 15Q7 2 17 3q6 1 7 8l-3 1q-1-3-3-3l2 6Z" fill="#E5484D"/><rect x="2" y="13.500" width="20" height="5" rx="2.500" fill="#FFF"/><circle cx="23" cy="12.500" r="2.800" fill="#FFF"/></svg>';
// Schlitten, fliegt nach links
const SLEIGH_SVG = '<svg viewBox="0 0 290 92"><path d="M40 40Q110 54 182 44M108 42Q150 52 184 45" stroke="#C9A24A" stroke-width="1.300" fill="none"/><g transform="translate(4 8)"><g class="deer"><path d="M25 39 15 43l-4 8M29 41l-7 8-7 1M46 40l8 5 6-3M49 38l9 4 4 7" stroke="#6B4226" stroke-width="2.800" fill="none"/><path d="M52 30l5-4" stroke="#F3E6D3" stroke-width="3.500"/><ellipse cx="37" cy="34" rx="16.500" ry="8.500" fill="#8B5A34"/><path d="M27 40C20 34 17 28 11 22l7-6c5 6 12 10 20 11Z" fill="#8B5A34"/><path d="M29 41q9 3 18-1" stroke="#C49A6C" stroke-width="2.500" fill="none"/><ellipse cx="11" cy="18" rx="7.500" ry="4.800" transform="rotate(-18 11 18)" fill="#8B5A34"/><path d="m16 14 6-3-2 5Z" fill="#6B4226"/><path d="M14 13C15 8 12 5 14 0M14 8 9 4M14.500 5l5-4M16 12c4-4 3-7 7-10M20 7l5 0" stroke="#D9BE95" stroke-width="1.700" fill="none"/><circle cx="9.500" cy="16.500" r="1.100" fill="#1C1D1F"/><circle cx="4" cy="20" r="5" fill="#FF4B4B" opacity=".3"/><circle cx="4" cy="20" r="2.300" fill="#F0373D"/><path d="M20 33q5 0 8-7" stroke="#D93A40" stroke-width="3" fill="none"/><circle cx="21" cy="34.500" r="2" fill="#F5C542"/></g></g><g transform="translate(72 8)"><g class="deer d2"><path d="M25 39 15 43l-4 8M29 41l-7 8-7 1M46 40l8 5 6-3M49 38l9 4 4 7" stroke="#6B4226" stroke-width="2.800" fill="none"/><path d="M52 30l5-4" stroke="#F3E6D3" stroke-width="3.500"/><ellipse cx="37" cy="34" rx="16.500" ry="8.500" fill="#8B5A34"/><path d="M27 40C20 34 17 28 11 22l7-6c5 6 12 10 20 11Z" fill="#8B5A34"/><path d="M29 41q9 3 18-1" stroke="#C49A6C" stroke-width="2.500" fill="none"/><ellipse cx="11" cy="18" rx="7.500" ry="4.800" transform="rotate(-18 11 18)" fill="#8B5A34"/><path d="m16 14 6-3-2 5Z" fill="#6B4226"/><path d="M14 13C15 8 12 5 14 0M14 8 9 4M14.500 5l5-4M16 12c4-4 3-7 7-10M20 7l5 0" stroke="#D9BE95" stroke-width="1.700" fill="none"/><circle cx="9.500" cy="16.500" r="1.100" fill="#1C1D1F"/><circle cx="4.200" cy="20" r="1.600" fill="#3A2415"/><path d="M20 33q5 0 8-7" stroke="#D93A40" stroke-width="3" fill="none"/><circle cx="21" cy="34.500" r="2" fill="#F5C542"/></g></g><g class="sled"><path d="M224 48C216 26 228 16 243 18s18 16 12 32Z" fill="#8A5A33"/><path d="M233 20q9-6 16 1" stroke="#F5C542" stroke-width="2" fill="none"/><rect x="240" y="27" width="17" height="17" rx="2" fill="#2F8F5B" transform="rotate(9 248 35)"/><path d="m249 26-2 18M240 33l17 3" stroke="#F5C542" stroke-width="2"/><path d="M194 52C191 34 199 26 208 26s18 8 17 26Z" fill="#D93A40"/><path d="M204 38 188 44" stroke="#D93A40" stroke-width="7"/><circle cx="186" cy="45" r="3.500" fill="#F7F7F7"/><path d="M196 45h29" stroke="#2A2A2A" stroke-width="3"/><circle cx="205" cy="18" r="8" fill="#F3C6A5"/><path d="M197 18c-3 10 2 17 9 16s10-8 8-16c-4 3-12 4-17 0Z" fill="#FFF"/><circle cx="201" cy="16" r="1.100" fill="#1C1D1F"/><circle cx="197" cy="18.500" r="1.900" fill="#EBA184"/><path d="M196 13C198 3 208 0 216 5c5 3 8 7 9 11l-10-3Z" fill="#D93A40"/><path d="M195 13q10-5 20 0" stroke="#FFF" stroke-width="4"/><circle cx="226" cy="17" r="3" fill="#FFF"/><path d="M176 40c5-5 11-2 12 4 2 5 8 7 15 7h40c12 0 14-10 17-20 9-2 14 5 12 14-3 16-12 26-28 26h-38c-17 0-28-8-30-31Z" fill="#B92831"/><path d="M178 44c6 14 16 18 28 18h36c14 0 20-8 24-24" stroke="#F5C542" stroke-width="2" fill="none"/><path d="M196 71v9M238 71v9" stroke="#8C6A24" stroke-width="3"/><path d="M170 68c-3 8 2 12 11 12h75c10 0 15-3 17-9" stroke="#F5C542" stroke-width="3.200" fill="none"/></g></svg>';
const CLOUD_SVG = '<svg viewBox="0 0 200 84" preserveAspectRatio="none"><path d="M30 76C8 76 2 58 18 50 14 34 34 26 46 34 50 12 84 4 98 22 112 8 142 14 146 34 164 26 184 38 178 54 198 58 194 76 172 76Z"/></svg>';
const HUT_SVG = '<svg viewBox="0 0 236 170"><g transform="translate(40 152) scale(1.28)"><rect x="-4" y="-14" width="8" height="15" fill="#6B4528"/><path d="M0-100 21-68H12L31-40H20L38-10H-38L-20-40H-31L-12-68H-21Z" fill="#23704A"/><path d="M0-100 21-68H12L31-40H20L38-10H0Z" fill="#1B5A3B"/><path d="M0-102 21-69q-6 5-10 0-5 6-11 0-5 6-10 0-6 5-11 1ZM-31-40l18-24q6 7 13 1 7 6 13-1L31-40q-6 5-11 0-5 7-12 1-5 5-10 0-6 6-12 0-7 6-17 1ZM-38-10l17-26q7 7 14 1 7 7 14 0 6 5 13-2L38-10q-7 6-13 0-7 7-14 0-7 6-13 0-7 6-14 0-9 6-22 0Z" fill="#F4F8FD"/></g><g transform="translate(206 154) scale(1.0)"><rect x="-4" y="-14" width="8" height="15" fill="#6B4528"/><path d="M0-100 21-68H12L31-40H20L38-10H-38L-20-40H-31L-12-68H-21Z" fill="#23704A"/><path d="M0-100 21-68H12L31-40H20L38-10H0Z" fill="#1B5A3B"/><path d="M0-102 21-69q-6 5-10 0-5 6-11 0-5 6-10 0-6 5-11 1ZM-31-40l18-24q6 7 13 1 7 6 13-1L31-40q-6 5-11 0-5 7-12 1-5 5-10 0-6 6-12 0-7 6-17 1ZM-38-10l17-26q7 7 14 1 7 7 14 0 6 5 13-2L38-10q-7 6-13 0-7 7-14 0-7 6-13 0-7 6-14 0-9 6-22 0Z" fill="#F4F8FD"/></g><g class="smoke"><circle cx="150" cy="58" r="6"/><circle cx="150" cy="58" r="6"/><circle cx="150" cy="58" r="6"/></g><rect x="142" y="62" width="16" height="30" fill="#8E4B3A"/><path d="M139 64q11-9 22 0v4h-22Z" fill="#F4F8FD"/><rect x="82" y="102" width="92" height="52" fill="#83532F"/><path d="M82 112h92M82 122h92M82 132h92M82 142h92" stroke="#69401F" stroke-width="1.600"/><circle class="shine" cx="104" cy="126" r="34" fill="url(#hl)"/><circle class="shine" cx="158" cy="126" r="26" fill="url(#hl)"/><path d="M118 74 170 106H86Z" fill="#5B3820"/><g class="lamp"><rect x="93" y="115" width="23" height="21" rx="2" fill="#FFD36B"/><rect x="149" y="116" width="16" height="17" rx="2" fill="#FFD36B"/></g><path d="M104.500 115v21M93 125.500h23M157 116v17M149 124.500h16" stroke="#5B3820" stroke-width="2"/><rect x="92" y="114" width="25" height="23" rx="2" fill="none" stroke="#5B3820" stroke-width="2.500"/><path d="M90 139q14-5 29 0v3H90Z" fill="#F4F8FD"/><path d="M123 154v-24q8-9 17 0v24Z" fill="#A8323A"/><circle cx="137" cy="143" r="1.500" fill="#F5C542"/><circle cx="131.500" cy="135" r="4" fill="none" stroke="#2F8F5B" stroke-width="2.600"/><circle cx="131.500" cy="139" r="1.400" fill="#F0373D"/><path d="M126 58 188 104c3 6-4 9-8 5-3 5-9 5-12 0-4 6-10 5-12 0-5 6-12 6-15 0-5 7-12 6-15 0-5 6-11 6-14 0-5 6-11 5-14 0-4 5-10 5-12 0-5 3-12 0-9-5L122 58q2-2 4 0Z" fill="#F4F8FD"/><path d="M124 58 188 104c3 6-4 9-8 5l-56-43Z" fill="#DCE7F3"/><path d="M4 156Q30 140 66 150T132 151T196 149T232 157Q234 168 220 168H16Q2 168 4 156Z" fill="#F4F8FD"/><path d="M4 156Q30 160 66 159T132 162T232 157Q234 168 220 168H16Q2 168 4 156Z" fill="#D5E1EF"/><defs><radialGradient id="hl"><stop stop-color="#FFD36B" stop-opacity=".6"/><stop offset="1" stop-color="#FFD36B" stop-opacity="0"/></radialGradient></defs></svg>';
function buildXmas() {
  const say = el('span', { class: 'say', hidden: true });
  $('#app').append(el('div', { id: 'xmas' },
    el('canvas', { class: 'snow', 'aria-hidden': 'true' }), el('div', { class: 'wirebox', 'aria-hidden': 'true' }),
    el('div', { class: 'flight', 'aria-hidden': 'true' }),
    el('button', { class: 'hut', title: _('Licht an oder aus'), 'aria-label': _('Hütte'), onclick: e => e.currentTarget.classList.toggle('dark'), html: HUT_SVG }),
    el('button', { class: 'tree', title: _('Frohe Weihnachten!'), 'aria-label': _('Weihnachtsbaum'), onclick: e => xmasParty(e.currentTarget), html: TREE_SVG }),
    el('div', { class: 'man' }, say, el('button', { title: _('Hallo!'), 'aria-label': _('Schneemann'), onclick: () => snowmanTalk(), html: MAN_SVG }))));
  if (!$('.isl.tl .hat')) $('.isl.tl').insertAdjacentHTML('afterbegin', HAT_SVG);
  wireSize = ''; drawWire(); for (const e of ['.isl.tl', '.isl.tr', '#app', '#btn-account']) wireWatch.observe($(e));
  setTimeout(flySleigh, 4000);
}

// ---------- Schnee ----------
// Unregelmäßige Flocken in drei Tiefen (fern: klein und langsam, nah: groß, unscharf und schnell). Böen treiben sie schräg durchs
// Fenster, neue kommen von oben und von der Seite, aus der der Wind weht. Unten bleiben sie liegen: Schneewehen, in den Ecken
// höher, über die bei Böen Pulverschnee zieht.
let snowFrame = 0, snowLast = 0, flakes = [], powder = [], snowW = 0, snowH = 0, snowSprites = [], snowDark = null, drift = [], snowWind = 0;
const DRIFT = 6; // Breite einer Spalte der Schneedecke
const snowActive = () => document.documentElement.hasAttribute('data-x-schnee') && !calmMotion.matches && !document.hidden && !!$('#xmas .snow');
function scheduleSnow() { if (!snowFrame && snowActive()) snowFrame = requestAnimationFrame(drawSnow); }
function newFlake(x, y) {
  const k = Math.random(), z = k < .68 ? 0 : k < .97 ? 1 : 2, u = Math.random();
  return { x, y, z, r: [1.1 + u * 1.1, 2.4 + u * 1.7, 5 + u * 3.5][z], v: [26 + u * 14, 52 + u * 24, 92 + u * 40][z], a: [.45 + u * .3, .72 + u * .28, .5 + u * .25][z], p: Math.random() * 6.3, w: (Math.random() - .5) * 1.6, i: Math.floor(Math.random() * 6) % (z > 1 ? 3 : 6) + (z > 1 ? 6 : 0) };
}
// neue Flocke: von oben oder – je stärker der Wind, desto öfter – von der Seite, aus der er weht
function freshFlake() {
  const side = Math.abs(snowWind) / (Math.abs(snowWind) + 70);
  return Math.random() < side ? newFlake(snowWind > 0 ? -10 : snowW + 10, Math.random() * snowH * .9) : newFlake(Math.random() * snowW, -10);
}
const driftMax = x => { const e = Math.min(x, snowW - x); return Math.max(2, 5 + 9 * Math.exp(-e / 110) + 2 * Math.sin(x / 173 + 1) + 1.500 * Math.sin(x / 71)); };
const driftAt = x => drift[Math.max(0, Math.min(drift.length - 1, Math.round(x / DRIFT)))];
// Über Text schneit es nicht: in der mittleren Spalte (geteilt, mit Artefakt oder im schmalen Fenster: überall) blenden die Flocken
// unterhalb der Leisten aus. 1 = voll sichtbar, 0 = unsichtbar
const fade01 = v => Math.max(0, Math.min(1, v));
function snowSeen(x, y, all) { return Math.max(fade01((88 - y) / 36), all ? 0 : fade01((Math.abs(x - snowW / 2) - 424) / 56)); }
function snowSetup(cv, q) {
  const W0 = snowW, H0 = snowH, f0 = flakes, d0 = drift;
  snowW = cv.clientWidth; snowH = cv.clientHeight; cv.width = Math.round(snowW * q); cv.height = Math.round(snowH * q);
  flakes = Array.from({ length: Math.min(90, Math.round(snowW * snowH / 18000)) }, (_x, i) => (f0[i] && W0 && H0 ? Object.assign(f0[i], { x: f0[i].x * snowW / W0, y: f0[i].y * snowH / H0 }) : newFlake(Math.random() * snowW, Math.random() * snowH))); // andere Größe: Schnee bleibt, wie er ist
  drift = Array.from({ length: Math.ceil(snowW / DRIFT) + 2 }, (_x, i, n = Math.ceil(snowW / DRIFT) + 2) => (d0.length ? Math.min(d0[Math.round(i / n * (d0.length - 1))], driftMax(i * DRIFT)) : driftMax(i * DRIFT) * .62));
  powder = [];
}
// sechs verschiedene Flocken: mehrere weiche Kleckse, dadurch nie ganz rund
function snowColor() {
  snowDark = isDark(); const c = snowDark ? '240,245,252' : '150,178,211';
  snowSprites = Array.from({ length: 9 }, (_x, n) => {
    const s = document.createElement('canvas'); s.width = s.height = 48; const g = s.getContext('2d'), blur = n > 5; // 6–8: nahe Flocken, außerhalb der Schärfe
    for (let i = 0; i < (blur ? 3 : 6); i++) {
      const w = Math.random() * 6.3, d = i ? 3 + Math.random() * 4 : 0, r = blur ? (i ? 14 : 20) : i ? 7 + Math.random() * 6 : 14, x = 24 + Math.cos(w) * d, y = 24 + Math.sin(w) * d, gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${c},${blur ? .5 : .95})`); gr.addColorStop(.5, `rgba(${c},${blur ? .26 : .5})`); gr.addColorStop(1, `rgba(${c},0)`); g.fillStyle = gr; g.fillRect(0, 0, 48, 48);
    }
    return s;
  });
}
function drawSnow(t) {
  snowFrame = 0;
  if (!snowActive()) return;
  snowFrame = requestAnimationFrame(drawSnow);
  if (t - snowLast < 15) return; // höchstens rund 60 Bilder je Sekunde
  const dt = Math.min(.1, (t - snowLast) / 1000); snowLast = t;
  snowStep($('#xmas .snow'), t / 1000, dt);
}
function snowStep(cv, T, dt) {
  const g = cv.getContext('2d'), q = devicePixelRatio || 1;
  if (!(sizing() && snowW && cv.width > 1) && (snowW !== cv.clientWidth || snowH !== cv.clientHeight || cv.width !== Math.round(snowW * q))) snowSetup(cv, q);
  if (snowDark !== isDark()) snowColor();
  const gust = Math.max(0, Math.sin(T / 3.7) + .4 * Math.sin(T / 1.3)) ** 2; // Böen kommen und gehen
  snowWind = Math.sin(T / 21 + .9) * (16 + gust * 16) + 5 * Math.sin(T / 2.3);
  g.setTransform(q, 0, 0, q, 0, 0); g.clearRect(0, 0, snowW, snowH);
  const all = snowW < 1000 || (page === 'chat' && document.body.classList.contains('side'));
  for (let i = 0; i < flakes.length; i++) {
    const f = flakes[i], near = [.55, 1, 1.700][f.z];
    // Wirbel: benachbarte Flocken treiben gemeinsam, jede taumelt zusätzlich für sich
    const swirl = Math.sin(f.y / 130 + T * .8) * 15 + Math.sin(f.x / 170 - T * .6) * 9;
    f.p += dt * (1.2 + f.z * .5);
    f.x += ((snowWind + swirl) * near + Math.sin(f.p) * (7 + f.z * 6)) * dt;
    f.y += f.v * (1 + .22 * Math.sin(f.p * 1.700 + f.i)) * dt;
    if (f.y > snowH - driftAt(f.x) + f.r) { // gelandet: Wehe wächst
      const c = Math.round(f.x / DRIFT); if (drift[c] < driftMax(c * DRIFT)) drift[c] += .06 + f.r * .05;
      flakes[i] = freshFlake(); continue;
    }
    if (f.x < -14 || f.x > snowW + 14) { flakes[i] = freshFlake(); continue; }
    const seen = snowSeen(f.x, f.y, all); if (seen < .02) continue;
    g.globalAlpha = f.a * seen;
    const c = Math.cos(f.p * f.w) * q, n = Math.sin(f.p * f.w) * q; g.setTransform(c, n, -n, c, f.x * q, f.y * q);
    g.drawImage(snowSprites[f.i], -f.r * 1.700, -f.r * 1.500, f.r * 3.400, f.r * 3);
  }
  g.setTransform(q, 0, 0, q, 0, 0);
  for (let i = 1; i < drift.length - 1; i++) drift[i] += ((drift[i - 1] + drift[i + 1]) / 2 - drift[i]) * Math.min(1, dt * .7); // Schnee rutscht zur Seite
  // Pulverschnee über den Wehen
  if (powder.length < 12 && Math.random() < Math.abs(snowWind) / 600) for (let i = 0; i < 2; i++) powder.push({ x: Math.random() * snowW, h: Math.random() * 3, u: 10 + Math.random() * 26, l: 1, i: Math.floor(Math.random() * 6) });
  powder = powder.filter(o => (o.l -= dt * .8) > 0);
  for (const o of powder) { o.x += snowWind * 2.600 * dt; o.h += o.u * dt; g.globalAlpha = Math.sin(o.l * 3.14) * .5; g.drawImage(snowSprites[o.i], o.x - 5, snowH - driftAt(o.x) - o.h, 10, 3); }
  g.globalAlpha = 1;
  // Schneedecke: hintere Wehe leicht versetzt und dunkler, davor die vordere
  const dark = snowDark, layer = (off, k, lift, from, to) => {
    const h = i => drift[Math.max(0, Math.min(drift.length - 1, i))] * k + lift + 1.500 * Math.sin((i * DRIFT + off) / 83), gr = g.createLinearGradient(0, snowH - 64, 0, snowH);
    gr.addColorStop(0, from); gr.addColorStop(1, to); g.fillStyle = gr; g.beginPath(); g.moveTo(-DRIFT, snowH + 2); g.lineTo(-DRIFT, snowH - h(0));
    for (let i = 0; i < drift.length; i++) g.quadraticCurveTo(i * DRIFT, snowH - h(i), (i + .5) * DRIFT, snowH - (h(i) + h(i + 1)) / 2);
    g.lineTo(snowW + DRIFT * 2, snowH + 2); g.fill();
  };
  layer(260, 1.05, 2, dark ? '#A9BCD3' : '#CFDDEC', dark ? '#8CA2BD' : '#BACDE1');
  layer(0, 1, 0, dark ? '#F4F8FD' : '#EAF1F9', dark ? '#C3D2E4' : '#CCDBEB');
}
document.addEventListener('visibilitychange', scheduleSnow);

// ---------- Schlitten, Schneemann, Baum ----------
// Der Schlitten fliegt auf mittlerer Höhe von rechts nach links hinter der mittleren Spalte durch (.flight ist dort durchsichtig),
// an ihren Rändern stehen Wolken, hinter ihm bleibt eine Wolkenspur
let flying = false;
function flySleigh() {
  const box = $('#xmas .flight'); if (!box || flying || document.hidden || calmMotion.matches || !box.clientWidth || !document.documentElement.hasAttribute('data-x-schlitten')) return;
  flying = true;
  const W = box.clientWidth, H = box.clientHeight, y = H * (.3 + Math.random() * .16), s = el('div', { class: 'sleigh', html: SLEIGH_SVG }), ms = 9000 + W * 5, puff = (x, py, r, life, dx) => {
    const p = el('i', { class: 'puff', style: `left:${x - r}px;top:${py - r * .62}px;width:${r * 2}px;height:${r * 1.240}px` }); box.append(p);
    p.animate([{ opacity: 0, transform: 'scale(.35)' }, { opacity: .85, transform: 'scale(.8)', offset: .18 }, { opacity: 0, transform: `translate(${dx}px,${-6 - Math.random() * 12}px) scale(1.700)` }], { duration: life, easing: 'ease-out' }).onfinish = () => p.remove();
  };
  for (const side of [-1, 1]) for (const [dx, dy, w, o] of [[500, 34, 210, .95], [560, 78, 150, .6], [470, -14, 130, .5]]) { // Wolken an den Rändern der Spalte
    const h = w * .42, c = el('i', { class: 'cloud', style: `left:${W / 2 + side * dx - w / 2}px;top:${y + dy - h / 2}px;width:${w}px;height:${h}px`, html: CLOUD_SVG }); box.append(c);
    const at = (d, k) => ({ transform: `translateX(${d}px) scaleX(${side * k})` });
    c.animate([{ opacity: 0, ...at(30, .9) }, { opacity: o, offset: .16 }, { opacity: o, offset: .84 }, { opacity: 0, ...at(-30, 1.05) }], { duration: ms }).onfinish = () => c.remove();
  }
  box.append(s);
  const at = k => [W + 30 - k * (W + 260), y - 26 * Math.sin(k * 3.14) + 9 * Math.sin(k * 17)], n = 40;
  const a = s.animate(Array.from({ length: n + 1 }, (_x, i) => { const [x, yy] = at(i / n); return { transform: `translate(${x}px,${yy}px) rotate(${(Math.cos(i / n * 17) * -2.500).toFixed(2)}deg)` }; }), { duration: ms });
  const trail = setInterval(() => { const k = (a.currentTime || 0) / ms, [x, yy] = at(k); if (!document.hidden) puff(x + 196 + Math.random() * 14, yy + 50 + Math.random() * 10, 9 + Math.random() * 13, 2600 + Math.random() * 1600, 14 + Math.random() * 20); }, 110);
  a.onfinish = a.oncancel = () => { clearInterval(trail); s.remove(); flying = false; };
}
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
  if (xmasSet().on && xmasSet().feuer && newYear()) setTimeout(fireworks, 1500);
  setInterval(applyXmas, 3600e3); // App läuft oft tagelang: Beginn und Ende von Weihnachtszeit und Winter mitbekommen
}
// Einstellungen: Zeilen im Abschnitt „Aussehen“ (in der Weihnachtszeit alles, im übrigen Winter nur der Schnee)
function xmasRows() {
  if (!winterSeason()) return [];
  if (!xmasSeason()) {
    const snow = el('input', { type: 'checkbox', class: 'tog', 'data-x': 'schnee', checked: xmasSet().on && xmasSet().schnee });
    snow.onchange = () => setXmas({ on: xmasSet().on || snow.checked, schnee: snow.checked });
    return [el('label', { class: 'field sw' }, el('span', {}, _('Leichter Schneefall'), el('small', {}, _('Erscheint jedes Jahr von Dezember bis Februar'))), snow)];
  }
  const names = { schnee: _('Schnee'), lichter: _('Lichter'), schlitten: _('Schlitten'), deko: _('Baum und Mütze'), mann: _('Schneemann'), huette: _('Hütte'), zucker: _('Zuckerstangen'), feuer: _('Feuerwerk') };
  const main = el('input', { type: 'checkbox', class: 'tog', checked: xmasSet().on });
  const parts = el('div', { class: 'multi' });
  const draw = () => { parts.classList.toggle('off', !xmasSet().on); fill(parts, XMAS_PARTS.map(k => el('button', { 'data-x': k, 'aria-pressed': String(!!xmasSet()[k]), onclick: () => { setXmas({ [k]: !xmasSet()[k] }); draw(); if (k === 'schlitten' && xmasSet()[k]) flySleigh(); } }, names[k]))); };
  main.onchange = () => { setXmas({ on: main.checked }); draw(); };
  draw();
  return [el('label', { class: 'field sw' }, el('span', {}, _('Weihnachtsdeko'), el('small', {}, _('Erscheint jedes Jahr vom 1. bis 26. Dezember'))), main),
    el('div', { class: 'field stack' }, el('span', {}, _('Was zu sehen ist'), el('small', {}, _('Das Feuerwerk startet an Silvester und Neujahr.'))), el('div', { class: 'multi-row' }, parts, el('button', { class: 'ghost', onclick: fireworks }, _('Feuerwerk ansehen'))))];
}
