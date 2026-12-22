import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = 'http://localhost:3000';
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': api, '/ws': { target: api, ws: true } } },
});
