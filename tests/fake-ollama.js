// Nachgebautes Ollama für den Testlauf: node fake-ollama.js <Ordner>. Schreibt den Port nach <Ordner>/port;
// liegt dort eine Datei „aus“, antwortet es wie ein gestopptes Ollama. Beendet sich selbst nach 4 Minuten.
'use strict';
const fs = require('fs');
const path = require('path');
const dir = process.argv[2];
const models = [
  { name: 'lokal-klein:9b', size: 6550811033, details: { parameter_size: '9.0B' }, capabilities: ['completion', 'tools'] },
  { name: 'hf.co/jemand/Lokal_Gross:Q4_K_M', size: 19e9, details: { parameter_size: '26B' }, capabilities: ['completion', 'tools'] },
  { name: 'nur-einbettung:latest', size: 1e9, capabilities: ['embedding'] },
  { name: 'fern:cloud', size: 1, remote_host: 'https://ollama.com', capabilities: ['completion', 'tools'] },
];
// Laden: „langsam“ bleibt bei 40 % stehen (zum Abbrechen), „gibtsnicht“ meldet einen Fehler
function pull(name, res) {
  const say = o => res.write(JSON.stringify(o) + '\n');
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
  say({ status: 'pulling manifest' });
  if (name.startsWith('gibtsnicht')) { say({ error: 'pull model manifest: file does not exist' }); return res.end(); }
  say({ status: 'pulling abc', digest: 'sha256:abc', total: 5e9, completed: 2e9 });
  if (name.startsWith('langsam')) return;
  setTimeout(() => { models.unshift({ name, size: 5e9, details: {}, capabilities: ['tools'] }); say({ status: 'success' }); res.end(); }, 600);
}
const server = require('http').createServer((req, res) => {
  if (req.method !== 'GET') {
    let b = '';
    req.on('data', d => { b += d; }).on('end', () => {
      const { model } = JSON.parse(b);
      if (req.url === '/api/pull') return pull(model, res);
      const i = models.findIndex(m => m.name === model);
      if (i >= 0) models.splice(i, 1);
      res.writeHead(i >= 0 ? 200 : 404); res.end();
    });
    return;
  }
  const off = fs.existsSync(path.join(dir, 'aus'));
  const body = off ? null : req.url === '/api/tags' ? { models } : req.url === '/api/ps' ? { models: [{ name: models[0].name, context_length: 4096 }] } : null;
  res.writeHead(body ? 200 : 503, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body || {}));
});
server.listen(0, '127.0.0.1', () => fs.writeFileSync(path.join(dir, 'port'), String(server.address().port)));
setTimeout(() => process.exit(0), 240e3);
