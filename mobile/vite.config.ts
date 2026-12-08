import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  // Don't pick up the Next.js app's postcss.config.mjs from the repo root.
  css: { postcss: {} },
})
