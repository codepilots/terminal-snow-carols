import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Deployed to GitHub Pages as a project site, so assets live under /<repo>/.
// https://vite.dev/config/
export default defineConfig({
  base: '/terminal-snow-carols/',
  plugins: [react()],
});
