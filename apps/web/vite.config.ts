import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://localhost:3400';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      // The built package is CommonJS. From the source, Vite can drop what we do not use.
      '@haulboard/contracts': fileURLToPath(
        new URL('../../packages/contracts/src/index.ts', import.meta.url),
      ),
    },
  },
  server: {
    // The API only accepts writes from this origin, so do not fall back to another port.
    port: 5400,
    strictPort: true,
    // Keep the closing slash: without it, a page like /webhooks-help would go to the API.
    // apps/web/nginx.conf has the same list.
    proxy: { '/api/': api, '/public/': api, '/webhooks/': api },
  },
});
