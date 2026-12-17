import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readPort } from './server/config.ts';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${readPort(process.env.PORT)}`,
      },
    },
  },
});
