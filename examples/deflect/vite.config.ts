import { defineConfig } from 'vite';

// Published inside the arena demo's folder, at <demo>/deflect/, so it ships
// and is tested with it. Build the arena first: its build empties that folder.
export default defineConfig({
  base: `${process.env.VITE_BASE ?? '/'}deflect/`,
  build: { target: 'es2022', outDir: '../arena/dist/deflect', emptyOutDir: true },
});
