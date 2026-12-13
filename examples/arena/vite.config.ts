import { defineConfig } from 'vite';

// VITE_BASE is set per environment by the deploy workflow (/tickback/dev/, /tickback/hml/, /tickback/).
export default defineConfig({
  base: process.env.VITE_BASE ?? '/',
  build: { target: 'es2022' },
});
