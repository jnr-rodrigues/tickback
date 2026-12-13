import { defineConfig } from 'vite';

/** Bundles the replay verifier as one Node module for the matchmaker (`VERIFIER_MODULE`). */
export default defineConfig({
  build: {
    ssr: 'src/verify.ts',
    outDir: 'dist-verify',
    emptyOutDir: true,
    target: 'node22',
    rollupOptions: { output: { entryFileNames: 'verify.js' } },
  },
  ssr: { noExternal: true },
});
