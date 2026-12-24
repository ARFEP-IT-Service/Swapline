// Kern von Swapline am PC (src/main.js): Nachrichten und Antworten an Claude prüfen, Startparameter der CLI,
// Sitzungsdateien lesen, Verlauf in Seiten. Nur Node, keine Electron-Abhängigkeiten. Swapline Server (ab 0.5.0 in Rust,
// rust/swapline-server/src/core.rs) macht dasselbe – Änderungen an den Prüfungen in beiden nachziehen.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Startparameter für einen Chat (stream-json, Rückfragen über stdio)
// Hilfsagenten (Einstellung „Kleine Aufgaben an günstigere Modelle“): Claude gibt leichte Aufgaben an Haiku und mittlere
// an Sonnet ab – spart Nutzung des großen Modells. Sie laufen im selben Claude Code mit demselben Konto (Anthropic:
// zählt zu denselben Limits, kleinere Modelle verbrauchen weniger). Rückfragen und Berechtigungen gelten wie im Chat.
// Beschreibungen auf Englisch: Claude entscheidet danach, wann es abgibt.
const HELPER_AGENTS = {
  'swapline-light': {
    description: 'Use proactively for small, mechanical tasks that need no deep reasoning: running tests, linters or builds and reporting the result, searching files or code, reading and summarizing logs or command output, checking whether something exists or how it is configured, listing files. Returns a short factual summary.',
    prompt: 'You are a fast helper for small, mechanical tasks. Do exactly what was asked, nothing more. Do not change files unless the task explicitly says so. Report the result briefly and factually (what you ran or read, what came out, any errors with the relevant lines).',
    tools: ['Read', 'Grep', 'Glob', 'Bash', 'PowerShell'],
    model: 'haiku',
  },
  'swapline-medium': {
    description: 'Use for moderately complex but well-defined tasks that do not need the main model: small focused code changes in one or two files, writing straightforward tests, routine refactors, reviewing a diff for obvious bugs. Not for architecture decisions, security-sensitive changes or unclear requirements.',
    prompt: 'You are a careful helper for well-defined, moderately complex tasks. Stay within the scope you were given, follow the existing code style, and report briefly what you changed (files and why) and anything you were unsure about.',
    model: 'sonnet',
  },
};

const ARTIFACT_HINT = 'Swapline, the chat window the user is working in, shows HTML, SVG, Markdown and Mermaid files you write next to the chat as artifacts. When the user asks for a self-contained result to look at or use (a page, mockup, diagram, chart, report or small interactive tool) and names no location, write it with the Write tool as one file named artifacts/<short-name>.html, .svg, .md or .mmd in the working directory, and change it there with Edit. HTML artifacts must be self-contained: inline CSS and JavaScript, no external files, no network access. Do not do this for project code, short answers or snippets.';
function claudeArgs(tab, { helpers = false, artifacts = false } = {}) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--permission-prompt-tool', 'stdio', '--include-partial-messages'];
  if (tab.sessionId) args.push('--resume', tab.sessionId);
  // Nachricht bearbeiten: ab einer früheren Stelle neu weiter – als eigener Zweig (neue Sitzung), der alte Verlauf bleibt
  if (tab.sessionId && tab.resumeAt) args.push('--resume-session-at', tab.resumeAt, '--fork-session');
  if (tab.model) args.push('--model', tab.model);
  // "Alles erlauben" = --dangerously-skip-permissions (keine Rückfragen, wie im Terminal)
  if (tab.permissionMode === 'bypassPermissions') args.push('--dangerously-skip-permissions');
  else if (tab.permissionMode && tab.permissionMode !== 'default') args.push('--permission-mode', tab.permissionMode);
  if (tab.effort) args.push('--effort', tab.effort);
  if (helpers) args.push('--agents', JSON.stringify(HELPER_AGENTS));
  if (artifacts) args.push('--append-system-prompt', ARTIFACT_HINT);
  return args;
}

// Antwort auf eine Rückfrage der CLI: die Eingabe des Werkzeugs darf nicht verändert werden (Ausnahme: Antworten auf eine
// Frage), Regeln nur exakt so, wie die CLI sie vorgeschlagen hat, und nie ein Moduswechsel. → { out } oder { error }
function checkResponse(req, response) {
  if (!response || !['allow', 'deny'].includes(response.behavior)) return { error: 'ungültige Antwort' };
  if (response.behavior === 'deny') {
    // Claude liest den Text: Standard immer Englisch
    return { out: { behavior: 'deny', message: String(response.message || 'Declined.').slice(0, 500) } };
  }
  let input = req.input;
  if (req.toolName === 'AskUserQuestion') {
    const { answers, ...rest } = response.updatedInput || {};
    if (!same(rest, req.input)) return { error: 'Eingabe verändert' };
    const clean = {};
    for (const [k, v] of Object.entries(answers || {})) if (typeof v === 'string') clean[String(k).slice(0, 500)] = v.slice(0, 2000);
    input = { ...req.input, answers: clean };
  } else if (!same(response.updatedInput, req.input)) return { error: 'Eingabe verändert' };
  const out = { behavior: 'allow', updatedInput: input };
  if (response.updatedPermissions != null) {
    const perms = response.updatedPermissions;
    if (!req.suggestions || !same(perms, req.suggestions) || perms.some(x => x?.type === 'setMode')) return { error: 'Regeln nicht wie vorgeschlagen' };
    out.updatedPermissions = req.suggestions;
  }
  return { out };
}

// ---------- Verlauf aus <configDir>/projects lesen ----------
function encodeCwd(cwd) { return cwd.replace(/[^a-zA-Z0-9]/g, '-'); }

function readHead(file, bytes = 65536) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const n = fs.readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString('utf8');
  } finally { fs.closeSync(fd); }
}

function readTail(file, bytes = 65536) {
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    return buf.toString('utf8');
  } finally { fs.closeSync(fd); }
}

function listSessions(root, untitled, limit = 200) {
  const items = [];
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return []; }
  for (const d of dirs) {
    let files = [];
    try { files = fs.readdirSync(path.join(root, d)).filter(f => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const full = path.join(root, d, f);
      try { items.push({ file: full, mtime: fs.statSync(full).mtimeMs, sessionId: f.slice(0, -6) }); } catch {}
    }
  }
  items.sort((a, b) => b.mtime - a.mtime);
  return items.slice(0, limit).map(it => {
    let text = '';
    try { text = readHead(it.file) + '\n' + readTail(it.file, 32768); } catch {}
    const { title, cwd, firstPrompt } = parseSessionHead(text);
    return { sessionId: it.sessionId, file: it.file, mtime: it.mtime, cwd, title: title || firstPrompt.slice(0, 80) || untitled };
  }).filter(h => h.cwd || h.title !== untitled);
}
function parseSessionHead(text) {
  let title = '', cwd = '', firstPrompt = '';
  {
    {
      for (const line of text.split('\n')) {
        if (!line.startsWith('{')) continue;
        if (line.includes('"ai-title"') || line.includes('"custom-title"')) {
          try { const o = JSON.parse(line); title = o.customTitle || o.aiTitle || title; } catch {}
        } else if (!cwd && line.includes('"cwd"')) {
          try { const o = JSON.parse(line); if (o.cwd) cwd = o.cwd; } catch {}
        }
        if (!firstPrompt && line.includes('"type":"user"')) {
          try {
            const o = JSON.parse(line);
            const c = o.message?.content;
            if (typeof c === 'string' && !c.startsWith('<')) firstPrompt = c;
          } catch {}
        }
      }
    }
  }
  return { title, cwd, firstPrompt };
}

function loadTranscript(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return transcriptFromText(text);
}

function transcriptFromText(text) {
  const out = [];
  for (const line of text.split('\n')) {
    if (!line.startsWith('{')) continue;
    let o; try { o = JSON.parse(line); } catch { continue; }
    if ((o.type === 'user' || o.type === 'assistant') && o.message && !o.isSidechain && !o.isMeta) {
      out.push({ type: o.type, message: o.message, timestamp: o.timestamp, uuid: typeof o.uuid === 'string' ? o.uuid : undefined, fromHistory: true });
    } else if (o.type === 'system' && o.subtype === 'away_summary' && typeof o.content === 'string') {
      out.push({ type: 'system', subtype: 'away_summary', content: o.content, timestamp: o.timestamp, fromHistory: true });
    }
  }
  return out;
}

// ---------- Verlauf in Seiten (für Geräte über Fernzugriff) ----------
const PAGE_HIDDEN = /^\s*<(command-|local-command|system-reminder|user-memory|task-notification)/;
function isPrompt(m) {
  if (m?.type !== 'user') return false;
  const c = m.message?.content;
  if (typeof c === 'string') return !!c.trim() && !PAGE_HIDDEN.test(c) && !c.startsWith('[Request interrupted');
  return Array.isArray(c) && c.some(b => b?.type === 'text' && typeof b.text === 'string' && b.text.trim() && !PAGE_HIDDEN.test(b.text));
}
const PAGE_CUT = 4000, PAGE_MAX_MSGS = 600;
const cutText = s => (typeof s === 'string' && s.length > PAGE_CUT ? s.slice(0, PAGE_CUT) + `\n… [${s.length - PAGE_CUT} more characters]` : s);
// Für die Anzeige auf dem Gerät verkleinern: Bilder ohne Daten, lange Ergebnisse und Eingaben gekürzt, Denkblöcke weg
function slimMessage(m) {
  const c = m.message?.content;
  if (!Array.isArray(c)) return m;
  const content = c.filter(b => b && b.type !== 'thinking' && b.type !== 'redacted_thinking').map(b => {
    if (b.type === 'image') return { type: 'image', source: { type: 'base64', media_type: b.source?.media_type || 'image/png', data: '' }, omitted: true };
    if (b.type === 'tool_result') {
      const r = Array.isArray(b.content) ? b.content.filter(x => x?.type === 'text').map(x => x.text).join('\n') : b.content;
      return { ...b, content: cutText(typeof r === 'string' ? r : '') };
    }
    if (b.type === 'tool_use' && b.input && typeof b.input === 'object') {
      return { ...b, input: Object.fromEntries(Object.entries(b.input).map(([k, v]) => [k, typeof v === 'string' ? cutText(v) : v])) };
    }
    return b;
  });
  return { ...m, message: { ...m.message, content } };
}
// Wie tail_transcript/tail_artifacts in rust/swapline-desktop/src/core.rs (dort auch die Beschreibung); Electron liest die ganze Datei
function tailTranscript(file, turns, before) {
  let buf; try { buf = fs.readFileSync(file); } catch { return { msgs: [], start: 0 }; }
  const end = Number.isInteger(before) && before >= 0 ? Math.min(before, buf.length) : buf.length, msgs = [];
  let stop = end, n = 0, start = null;
  while (stop > 0) {
    const from = stop < 2 ? 0 : buf.lastIndexOf(10, stop - 2) + 1, [m] = transcriptFromText(buf.toString('utf8', from, stop).trimEnd());
    stop = from;
    if (!m) continue;
    if (start !== null) { if (m.uuid) return { msgs: msgs.reverse(), start, anchor: m.uuid }; continue; }
    const prompt = isPrompt(m);
    if (Array.isArray(m.message?.content)) m.message.content = m.message.content.filter(b => b?.type !== 'thinking' && b?.type !== 'redacted_thinking');
    msgs.push(m); if (prompt) n++;
    if (turns && ((prompt && (n >= turns || msgs.length >= 300 || end - from >= 6 << 20)) || msgs.length >= 1200 || end - from >= 48 << 20)) start = from;
  }
  return { msgs: msgs.reverse(), start: 0 };
}
function tailArtifacts(file, before) {
  const tools = [], failed = new Set();
  for (const m of tailTranscript(file, 0, before).msgs) for (const b of Array.isArray(m.message?.content) ? m.message.content : []) {
    if (b?.type === 'tool_result' && b.is_error) failed.add(b.tool_use_id);
    else if (b?.type === 'tool_use' && ['Write', 'Edit', 'MultiEdit'].includes(b.name) && /\.(html|htm|svg|md|markdown|mmd|mermaid)$/i.test(b.input?.file_path || '')) tools.push({ id: b.id, name: b.name, input: b.input });
  }
  return tools.filter(t => !failed.has(t.id));
}
function pageTranscript(all, turns, before) {
  const end = Number.isInteger(before) && before >= 0 && before <= all.length ? before : all.length;
  let start = end, n = 0;
  while (start > 0) {
    start--;
    if (isPrompt(all[start]) && ++n >= turns) break;
  }
  if (end - start > PAGE_MAX_MSGS) start = end - PAGE_MAX_MSGS; // ein Abschnitt mit sehr vielen Schritten: nur dessen Ende
  return { msgs: all.slice(start, end).map(slimMessage), start, total: all.length };
}

// ---------- Nachrichteninhalt: Text oder Liste aus Text- und Bild-Blöcken (Bilder als base64, je max. 5 MB) ----------
const IMAGE_MEDIA = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
function validContent(c) {
  if (typeof c === 'string') return c.length <= 2e6;
  if (!Array.isArray(c) || !c.length || c.length > 20) return false;
  return c.every(b => (b?.type === 'text' && typeof b.text === 'string' && b.text.length <= 2e6)
    || (b?.type === 'image' && b.source?.type === 'base64' && IMAGE_MEDIA.includes(b.source.media_type)
      && typeof b.source.data === 'string' && b.source.data.length <= 7e6 && /^[A-Za-z0-9+/]+=*$/.test(b.source.data)));
}

// ---------- Bilder in Antworten von Claude anzeigen ----------
const IMAGE_EXT = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
const IMAGE_MAX = 10 * 1024 * 1024;
// Pfad aus der Antwort (absolut oder relativ zum Ordner des Chats) → { media, data } – nur Bilddateien (Endung und Inhalt)
// bis 10 MB, deren echter Pfad (ohne Verknüpfungen) in einem der erlaubten Ordner liegt. Sonst { error }.
function readImage(file, cwd, roots) {
  if (typeof file !== 'string' || !file.trim() || file.length > 1000 || file.includes('\0')) return { error: 'ungültig' };
  let f = file.trim().replace(/^file:\/\/\/?/i, '');
  try { f = decodeURIComponent(f); } catch {}
  if (/^(\\\\|\/\/)/.test(f)) return { error: 'Netzwerkpfad' }; // UNC würde eine Anmeldung am fremden Rechner auslösen
  const media = IMAGE_EXT[path.extname(f).toLowerCase()];
  if (!media) return { error: 'kein Bild' };
  const base = typeof cwd === 'string' && cwd && path.isAbsolute(cwd) ? cwd : null;
  if (!path.isAbsolute(f) && !base) return { error: 'kein Ordner' };
  let real;
  try { real = fs.realpathSync(path.resolve(base || '', f)); } catch { return { error: 'nicht gefunden' }; }
  const inside = r => { try { const b = fs.realpathSync(r); const rel = path.relative(b, real); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); } catch { return false; } };
  if (!(roots || []).some(r => typeof r === 'string' && r && inside(r))) return { error: 'nicht freigegeben' };
  let st; try { st = fs.statSync(real); } catch { return { error: 'nicht gefunden' }; }
  if (!st.isFile() || st.size > IMAGE_MAX) return { error: 'zu groß' };
  const buf = fs.readFileSync(real);
  if (sniffImage(buf) !== media && !(media === 'image/jpeg' && sniffImage(buf) === 'image/jpeg')) return { error: 'kein Bild' };
  return { media, data: buf.toString('base64') };
}
// Dateien aus Antworten direkt im Chat zeigen (wie read_media in rust/swapline-desktop/src/core.rs): Bild, Video, Ton,
// Markdown, Text, PDF – Endung und Inhalt müssen passen, höchstens 25 MB (Texte 2 MB), nur aus erlaubten Ordnern
const MEDIA_KINDS = { png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'], webp: ['image', 'image/webp'],
  mp4: ['video', 'video/mp4'], m4v: ['video', 'video/mp4'], webm: ['video', 'video/webm'], mov: ['video', 'video/quicktime'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], ogg: ['audio', 'audio/ogg'], oga: ['audio', 'audio/ogg'], m4a: ['audio', 'audio/mp4'], flac: ['audio', 'audio/flac'],
  md: ['markdown', 'text/markdown'], markdown: ['markdown', 'text/markdown'], pdf: ['pdf', 'application/pdf'],
  ...Object.fromEntries(['txt', 'log', 'csv', 'tsv', 'json', 'yml', 'yaml', 'xml', 'toml', 'ini'].map(e => [e, ['text', 'text/plain']])) };
const MEDIA_MAX = 25 * 1024 * 1024, TEXT_MAX = 2 * 1024 * 1024;
function mediaSniff(kind, media, b) {
  if (kind === 'image') return sniffImage(b) === media;
  if (kind === 'pdf') return b.toString('latin1', 0, 4) === '%PDF';
  if (kind === 'markdown' || kind === 'text') { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } }
  if (['video/mp4', 'video/quicktime', 'audio/mp4'].includes(media)) return b.length > 12 && b.toString('latin1', 4, 8) === 'ftyp';
  if (media === 'video/webm') return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
  if (media === 'audio/mpeg') return b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  if (media === 'audio/wav') return b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE';
  if (media === 'audio/ogg') return b.toString('latin1', 0, 4) === 'OggS';
  if (media === 'audio/flac') return b.toString('latin1', 0, 4) === 'fLaC';
  return false;
}
function readMedia(file, cwd, roots) {
  if (typeof file !== 'string' || !file.trim() || file.length > 1000 || file.includes('\0')) return { error: 'ungültig' };
  let f = file.trim().replace(/^file:\/\/\/?/i, '');
  try { f = decodeURIComponent(f); } catch {}
  if (/^(\\\\|\/\/)/.test(f)) return { error: 'Netzwerkpfad' };
  const km = MEDIA_KINDS[path.extname(f).slice(1).toLowerCase()];
  if (!km) return { error: 'Dateityp nicht unterstützt' };
  const [kind, media] = km;
  const base = typeof cwd === 'string' && cwd && path.isAbsolute(cwd) ? cwd : null;
  if (!path.isAbsolute(f) && !base) return { error: 'kein Ordner' };
  let real;
  try { real = fs.realpathSync(path.resolve(base || '', f)); } catch { return { error: 'nicht gefunden' }; }
  const inside = r => { try { const rel = path.relative(fs.realpathSync(r), real); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); } catch { return false; } };
  if (!(roots || []).some(r => typeof r === 'string' && r && inside(r))) return { error: 'nicht freigegeben' };
  let st; try { st = fs.statSync(real); } catch { return { error: 'nicht gefunden' }; }
  if (!st.isFile()) return { error: 'nicht gefunden' };
  const name = path.basename(real);
  if (st.size > (kind === 'markdown' || kind === 'text' ? TEXT_MAX : MEDIA_MAX)) return { error: 'zu groß', kind, name, size: st.size };
  const buf = fs.readFileSync(real);
  if (!mediaSniff(kind, media, buf)) return { error: 'Inhalt passt nicht zur Endung' };
  if (kind === 'markdown' || kind === 'text') return { kind, media, name, size: st.size, text: buf.toString('utf8') };
  return { kind, media, name, size: st.size, data: buf.toString('base64') };
}
// Bildtyp am Inhalt erkennen (Endung allein reicht nicht)
function sniffImage(b) {
  if (b.length > 8 && b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 6 && b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.length > 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

// Bild auf einem SSH-Server: Shell-Skript für den Server – prüft dort den echten Pfad (realpath) gegen die Server-Ordner
// und das Home-Verzeichnis und gibt „D:<base64>“ oder „E:<Grund>“ aus. Die Prüfung des Inhalts folgt beim Empfänger.
const shq = v => "'" + String(v).replace(/'/g, "'\\''") + "'";
function serverImageScript(folders, cwd, file) {
  const target = file.startsWith('~/') ? '"$HOME"/' + shq(file.slice(2)) : shq(file);
  return 'cd ' + (cwd ? shq(cwd) : '"$HOME"') + ' 2>/dev/null || cd; f=$(realpath -e -- ' + target + ' 2>/dev/null) || { echo E:nicht gefunden; exit 0; }; ok=; '
    + 'for r in ' + folders.map(shq).join(' ') + ' "$HOME"; do r=$(realpath -e -- "$r" 2>/dev/null) || continue; case "$f/" in "$r"/*) ok=1;; esac; done; '
    + '[ -n "$ok" ] || { echo E:nicht freigegeben; exit 0; }; [ -f "$f" ] || { echo E:nicht gefunden; exit 0; }; '
    + '[ "$(stat -c %s -- "$f")" -le ' + IMAGE_MAX + ' ] || { echo E:zu groß; exit 0; }; printf D:; base64 -w0 -- "$f"';
}
// Antwort des Skripts → { media, data } oder { error }
function serverImageResult(out, file) {
  const media = IMAGE_EXT[path.posix.extname(file).toLowerCase()];
  const o = String(out || '').trim();
  if (o.startsWith('E:')) return { error: o.slice(2) };
  if (!o.startsWith('D:')) return { error: 'keine Antwort' };
  const data = o.slice(2);
  if (!media || !/^[A-Za-z0-9+/]*=*$/.test(data) || sniffImage(Buffer.from(data, 'base64')) !== media) return { error: 'kein Bild' };
  return { media, data };
}

// Öffentliche Adresse? Bilder aus dem Internet holt der Haupt-PC nie aus dem eigenen Netz (Router, NAS …)
function publicIp(ip) {
  const net = require('node:net');
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224);
  }
  if (net.isIPv6(ip)) {
    const x = ip.toLowerCase();
    if (x.startsWith('::ffff:')) return publicIp(x.slice(7));
    return !(x === '::' || x === '::1' || /^f[cd]/.test(x) || /^fe[89ab]/.test(x) || x.startsWith('ff'));
  }
  return false;
}
// Bild aus dem Internet (nur auf Klick): nur https, nur öffentliche Adressen (auch nach Umleitungen), ohne Cookies,
// höchstens 10 MB und nur echte Bilder → { media, data } oder { error }
function fetchWebImage(url, redirects = 3) {
  const https = require('node:https');
  const dns = require('node:dns');
  return new Promise(resolve => {
    let u;
    try { u = new URL(url); } catch { return resolve({ error: 'ungültige Adresse' }); }
    if (u.protocol !== 'https:' || u.username || u.password) return resolve({ error: 'nur https' });
    dns.lookup(u.hostname, { all: true }, (err, addrs) => {
      if (err || !addrs?.length) return resolve({ error: 'Adresse nicht gefunden' });
      if (!addrs.every(a => publicIp(a.address))) return resolve({ error: 'keine öffentliche Adresse' });
      const req = https.get(u, { headers: { 'User-Agent': 'Swapline (+https://github.com/ARFEP-IT-Service/Swapline)', Accept: 'image/*' }, timeout: 15000, lookup: (h, o, cb) => (o?.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family)) }, res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects > 0) {
          res.resume();
          return resolve(fetchWebImage(new URL(res.headers.location, u).href, redirects - 1));
        }
        if (res.statusCode !== 200) { res.resume(); return resolve({ error: 'HTTP ' + res.statusCode }); }
        const chunks = []; let n = 0;
        res.on('data', c => { n += c.length; if (n > IMAGE_MAX) req.destroy(); else chunks.push(c); });
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const media = sniffImage(buf);
          resolve(media && n <= IMAGE_MAX ? { media, data: buf.toString('base64') } : { error: 'kein Bild' });
        });
        res.on('error', () => resolve({ error: 'abgebrochen' }));
      });
      req.on('timeout', () => req.destroy());
      req.on('error', () => resolve({ error: 'nicht erreichbar' }));
    });
  });
}

// Einträge eines Verlaufs: Nachrichten nach uuid; Zeilen ohne uuid (Titel, letzte Eingabe …) zählen nicht
function entryIds(file) {
  const ids = new Set();
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (typeof o.uuid === 'string') ids.add(o.uuid); else if (o.message) ids.add(line); } catch { ids.add(line); }
  }
  return ids;
}
const within = (a, b) => [...a].every(x => b.has(x));
// Verlauf in ein anderes Konto übertragen, ohne etwas zu verlieren: eine vorhandene Datei wird nur ersetzt, wenn alle ihre
// Nachrichten auch in der neuen stehen. Die alte Datei heißt danach „….jsonl.moved“ und erscheint nicht mehr im Verlauf.
function transferSession(src, dst) {
  const a = entryIds(src), b = fs.existsSync(dst) ? entryIds(dst) : null;
  const older = !b || within(b, a);
  if (!older && !within(a, b)) return { ok: false, conflict: true };
  if (older) {
    const tmp = dst + '.tmp';
    fs.copyFileSync(src, tmp); fs.renameSync(tmp, dst);
  }
  let parked = src + '.moved';
  if (fs.existsSync(parked) && !within(entryIds(parked), a)) parked = src + '.' + Date.now() + '.moved';
  try { fs.renameSync(src, parked); } catch {} // gesperrt: Übertragung gilt trotzdem
  return { ok: true, newer: !older };
}

module.exports = { tailTranscript, tailArtifacts, transferSession, HELPER_AGENTS, same, claudeArgs, checkResponse, encodeCwd, readHead, readTail, listSessions, parseSessionHead, loadTranscript, transcriptFromText,
  isPrompt, slimMessage, pageTranscript, IMAGE_MEDIA, validContent, readImage, readMedia, sniffImage, publicIp, fetchWebImage, IMAGE_EXT, IMAGE_MAX, serverImageScript, serverImageResult };
