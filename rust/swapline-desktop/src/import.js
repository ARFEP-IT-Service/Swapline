// Übernahme der Oberflächen-Daten (localStorage) aus der Electron-Version, eingefügt von migrate.rs vor app.js.
// d: Einträge aus Electron, stamp: Prüfsumme dieser Einträge. Übernommen wird, sobald sich der Electron-Stand seit der letzten
// Übernahme geändert hat – auch wenn hier schon Chats stehen (z. B. nach einer zwischenzeitlichen Rückkehr zu 0.25). Die
// Chatlisten werden dann je Chat zusammengeführt, der neuere Stand gewinnt; es geht nie ein Chat verloren.
// Bis 0.27.2 stand in der Marke nur „1“ und Vorhandenes blieb unangetastet: dann nur, wenn Electron zuletzt benutzt wurde.
function importElectron(ls, d, stamp) {
  const MARK = 'swapline.electronImported', TABS = 'swapline.tabs.v1';
  const mark = ls.getItem(MARK);
  if (mark === stamp) return 'schon übernommen';
  const parse = s => { try { const v = JSON.parse(s); return v && Array.isArray(v.tabs) ? v : null; } catch { return null; } };
  const newest = v => Math.max(0, ...v.tabs.map(t => Number(t.updated) || 0));
  const cur = parse(ls.getItem(TABS)) || { tabs: [] };
  // Konto „test“ gibt es nur in den Oberflächentests (echte Konten: „default“ oder mit Zufallsendung)
  const own = { ...cur, tabs: cur.tabs.filter(t => t && t.profileId !== 'test') };
  const old = parse(d[TABS]);
  if (mark === '1' && own.tabs.length && (!old || newest(old) <= newest(own))) {
    if (own.tabs.length !== cur.tabs.length) ls.setItem(TABS, JSON.stringify(own));
    ls.setItem(MARK, stamp);
    return 'hier neuer';
  }
  for (const [k, v] of Object.entries(d)) if (k !== TABS) ls.setItem(k, v);
  if (old) {
    const byId = new Map(old.tabs.map(t => [t.id, t]));
    for (const t of own.tabs) { const o = byId.get(t.id); if (!o || (Number(t.updated) || 0) > (Number(o.updated) || 0)) byId.set(t.id, t); }
    ls.setItem(TABS, JSON.stringify({ ...own, ...old, lastOpened: { ...own.lastOpened, ...old.lastOpened }, tabs: [...byId.values()] }));
  }
  ls.setItem(MARK, stamp); // zuletzt: bricht etwas ab, versucht es der nächste Start erneut
  return 'übernommen';
}
