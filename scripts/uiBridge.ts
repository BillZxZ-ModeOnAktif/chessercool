/**
 * DEV/TEST TOOL — not part of the app. Lets the UI-test build (`npm run ui:mock`, plain browser) talk to the REAL bundled
 * Stockfish through the same EngineManager the app uses, so Train/Review can be exercised end to end without Electron.
 * Requests are validated with the app's own zod schema. Usage: `npx tsx scripts/uiBridge.ts [port]` (default 8766).
 */
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { EngineManager } from '../electron/engine/EngineManager';
import { resolveLaunchCandidates } from '../electron/engine/locate';
import { processTransportFactory } from '../electron/engine/transport';
import { analysisRequestSchema } from '../shared/ipc';

const port = Number(process.argv[2] ?? 8766);
const engineDir = join(__dirname, '..', 'resources', 'engine');
const manager = new EngineManager({ factory: processTransportFactory });
const clients = new Set<ServerResponse>();
const send = (event: string, data: unknown) => { for (const c of clients) c.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
manager.on('status', (s) => send('status', s));
manager.on('update', (u) => send('update', u));
manager.on('result', (r) => send('result', r));

async function main() {
  const { candidates } = await resolveLaunchCandidates({ engineDir, nodeExecutable: process.execPath, preferLite: true });
  const st = await manager.start(candidates[0]);
  console.log('engine:', st.state, st.name);
  createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    if (req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      clients.add(res); res.write(`event: status\ndata: ${JSON.stringify(manager.status())}\n\n`);
      req.on('close', () => clients.delete(res)); return;
    }
    if (req.url === '/status') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(manager.status())); return; }
    if (req.method === 'POST' && (req.url === '/analyze' || req.url === '/stop')) {
      let body = ''; req.on('data', (c) => { body += c; });
      req.on('end', () => {
        try {
          if (req.url === '/stop') { manager.stop(); res.writeHead(200).end('{}'); return; }
          const parsed = analysisRequestSchema.parse(JSON.parse(body));
          res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id: manager.analyze(parsed) }));
        } catch (e) { res.writeHead(400).end(JSON.stringify({ error: (e as Error).message })); }
      });
      return;
    }
    res.writeHead(404).end();
  }).listen(port, '127.0.0.1', () => console.log('bridge on', port));
}
void main();
