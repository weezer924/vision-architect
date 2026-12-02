import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  server: { port: 5173, proxy: { '/api/': 'http://127.0.0.1:8787' } },
  test: { root: '.', include: ['test/**/*.test.ts'] },
});
