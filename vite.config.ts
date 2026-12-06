import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

function excalidrawFonts(): Plugin {
  const fonts = fileURLToPath(new URL('./node_modules/@excalidraw/excalidraw/dist/prod/fonts/', import.meta.url))
  const files = new Map(readdirSync(fonts, { recursive: true })
    .map(file => String(file).replaceAll('\\', '/'))
    .filter(file => file.endsWith('.woff2'))
    .map(file => ['/excalidraw/fonts/' + file, join(fonts, file)]))
  return {
    name: 'spaceless-excalidraw-fonts',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.get(request.url?.split('?')[0] ?? '')
        if (!file) return next()
        response.setHeader('Content-Type', 'font/woff2')
        response.end(readFileSync(file))
      })
    },
    generateBundle() {
      for (const [url, file] of files) {
        this.emitFile({ type: 'asset', fileName: url.slice(1), source: readFileSync(file) })
      }
    },
  }
}

export default defineConfig({
  root: 'src',
  envDir: '..',
  publicDir: '../public',
  build: { outDir: '../dist', emptyOutDir: true },
  plugins: [react(), tailwindcss(), excalidrawFonts()],
  resolve: { preserveSymlinks: true, alias: [{ find: /^@\//, replacement: '/' }] },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**', '**/docs/qa/**'] },
  },
  clearScreen: false,
})
