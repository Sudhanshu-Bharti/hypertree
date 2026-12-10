import { defineConfig } from 'vite';

export default defineConfig({
  // Core resolves its .wasm via import.meta.url; pre-bundling would move the module away from the file.
  optimizeDeps: { exclude: ['@quantum-sign/core'] },
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
