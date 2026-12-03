import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; homepage: string };
const ENGINE_FILES = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm', 'COPYING-STOCKFISH.txt', 'NOTICE.txt'];

/** Website build only: ship the small single-thread Stockfish (WASM, ~1.8 MB) next to the page so a Web Worker can load it. */
function webEngine(): Plugin {
  const copy = (outDir: string) => {
    const dest = join(outDir, 'engine'); mkdirSync(dest, { recursive: true });
    for (const f of ENGINE_FILES) copyFileSync(resolve('resources/engine', f), join(dest, f));
  };
  return {
    name: 'web-engine',
    closeBundle() { copy(resolve('dist-web')); },
    configureServer(server) {
      server.middlewares.use('/engine', (req, res, next) => {
        const f = (req.url ?? '').split('?')[0]!.replace(/^\//, '');
        if (!ENGINE_FILES.includes(f)) return next();
        res.setHeader('Content-Type', f.endsWith('.wasm') ? 'application/wasm' : f.endsWith('.js') ? 'text/javascript' : 'text/plain');
        res.end(readFileSync(resolve('resources/engine', f)));
      });
    },
  };
}

// The desktop renderer is loaded from file:// in production, hence the relative base. The website (mode `web`) is served from /.
export default defineConfig(({ mode }) => ({
  base: mode === 'web' ? (process.env.WEB_BASE ?? '/') : './',
  plugins: [
    react(), tailwindcss(),
    ...(mode === 'web' ? [webEngine(), { name: 'web-csp', transformIndexHtml: (html: string) => html.replace("script-src 'self';", "script-src 'self' 'wasm-unsafe-eval';").replace("worker-src 'self' blob:;", "worker-src 'self' blob:; media-src 'self' blob:;") }] : []),
    // UI-test builds only: allow talking to the local engine bridge (scripts/uiBridge.ts). Production keeps `connect-src 'self'`.
    ...(mode === 'uitest' ? [{ name: 'uitest-csp', transformIndexHtml: (html: string) => html.replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:8766") }] : []),
  ],
  resolve: mode === 'web' ? { alias: { 'node:events': 'events' } } : undefined,
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __REPO_URL__: JSON.stringify(pkg.homepage) },
  build: { outDir: mode === 'web' ? 'dist-web' : 'dist', emptyOutDir: true, sourcemap: true, target: 'chrome140' },
  server: { port: 5173, strictPort: true },
}));
