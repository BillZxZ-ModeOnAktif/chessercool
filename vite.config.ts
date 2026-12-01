import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The renderer is loaded from file:// in production, hence the relative base.
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [
    react(), tailwindcss(),
    // UI-test builds only: allow talking to the local engine bridge (scripts/uiBridge.ts). Production keeps `connect-src 'self'`.
    ...(mode === 'uitest' ? [{ name: 'uitest-csp', transformIndexHtml: (html: string) => html.replace("connect-src 'self'", "connect-src 'self' http://127.0.0.1:8766") }] : []),
  ],
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: true, target: 'chrome140' },
  server: { port: 5173, strictPort: true },
}));
