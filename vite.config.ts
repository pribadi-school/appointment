import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // `npm run dev:api` serves the API on 3001; the browser calls /api like in production.
    proxy: { '/api': 'http://localhost:3001' },
  },
});
