import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// GitHub Pages project page: https://<user>.github.io/crypt-orchid/  (PRD §9 D-2)
export default defineConfig({
  base: '/crypt-orchid/',
  plugins: [react()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
