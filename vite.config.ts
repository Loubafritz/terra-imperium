import { defineConfig } from 'vitest/config';

// `base: './'` : le même build fonctionne sur GitHub Pages (sous-dossier)
// et dans l'application Electron (protocole app://).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 1500,
  },
  server: {
    host: true,
    port: 5173,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
