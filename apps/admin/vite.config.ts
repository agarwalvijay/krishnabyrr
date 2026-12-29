import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// One id per deploy: the commit in CI, a timestamp elsewhere. Open admin tabs
// compare it with /version.json to tell when a newer build is live
// (src/lib/version-watch.ts).
const BUILD_ID = (process.env.GITHUB_SHA || '').slice(0, 12) || `local-${Date.now()}`;

/** Writes dist/version.json: the build now live. */
function versionFile(): Plugin {
  return {
    name: 'kb-version-file',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: BUILD_ID }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
