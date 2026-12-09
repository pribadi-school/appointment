/**
 * Builds the API server (server/main.ts) into ONE self-contained file,
 * dist-api/app.cjs, with mysql2 bundled in, because cPanel can't build or
 * install anything. Run by `npm run build`.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: false, // the site's static files belong to dist/, not the API
  build: {
    ssr: 'server/main.ts',
    outDir: 'dist-api',
    emptyOutDir: true,
    target: 'node18',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      output: { format: 'cjs', entryFileNames: 'app.cjs', codeSplitting: false },
    },
  },
  ssr: { noExternal: true, target: 'node' },
});
