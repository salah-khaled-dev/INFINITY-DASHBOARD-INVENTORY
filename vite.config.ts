import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    // The PDF libraries are imported lazily (only when exporting). Pre-bundling
    // them at dev-server start avoids Vite re-optimising mid-session, which
    // breaks the dynamic import with "Failed to fetch dynamically imported module".
    include: ['jspdf', 'html2canvas-pro'],
  },
});
