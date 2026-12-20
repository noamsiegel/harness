import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  plugins: [react(), tailwindcss(), viteSingleFile()],
  resolve: { dedupe: ['react', 'react-dom'], alias: {
    '@/components/ui/toggle': fileURLToPath(new URL('./src/components/ui/toggle.tsx', import.meta.url)),
    '@': fileURLToPath(new URL('../app/src', import.meta.url)),
    '@artifact-sdk': fileURLToPath(new URL('../app/sdk/document.ts', import.meta.url)),
  } },
  optimizeDeps: { include: ['react', 'react-dom', 'react/jsx-runtime'] },
  build: { assetsInlineLimit: Infinity, cssCodeSplit: false },
})
