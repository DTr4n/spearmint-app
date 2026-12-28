import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // `npm run dev:ui` reloads the screens as you edit, using the server from `npm run dev`.
  server: { proxy: { '/api': 'http://localhost:8787' } },
});
