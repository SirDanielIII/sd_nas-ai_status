import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { validateWebsiteConfig, websiteCss } from './src/config/website.ts'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
const websitePath = new URL('./src/config/website.json', import.meta.url)
const websiteModule = '\0virtual:website'

function readWebsite() {
  return validateWebsiteConfig(JSON.parse(readFileSync(websitePath, 'utf8')))
}
let website = readWebsite()

// https://vite.dev/config/
export default defineConfig({
  base: '/status/',
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react(), {
    name: 'website-theme',
    resolveId(id) {
      if (id === 'virtual:website') return websiteModule
    },
    load(id) {
      if (id !== websiteModule) return
      // Validation and palettes stay in the build. React only receives display content.
      const cards = Object.fromEntries(Object.entries(website.cards).map(([key, card]) => {
        const { title, subtitle, role, detailLabel, detail, description, lastCheckedLabel, notCheckedLabel, statusLabels, icon } = card
        return [key, { title, subtitle, role, detailLabel, detail, description, lastCheckedLabel, notCheckedLabel, statusLabels, icon }]
      }))
      const themes = Object.fromEntries(Object.entries(website.themes).map(([mode, palette]) => [mode, { background1: palette.background1 }]))
      this.addWatchFile(fileURLToPath(websitePath))
      return `export default ${JSON.stringify({ cards, themes })}`
    },
    transformIndexHtml() {
      return [{ tag: 'style', attrs: { id: 'website-theme' }, children: websiteCss(website), injectTo: 'head-prepend' }]
    },
    handleHotUpdate(context) {
      if (context.file.replaceAll('\\', '/').endsWith('/src/config/website.json')) {
        website = readWebsite()
        const module = context.server.moduleGraph.getModuleById(websiteModule)
        if (module) context.server.moduleGraph.invalidateModule(module)
        context.server.ws.send({ type: 'full-reload' })
        return []
      }
    },
  }],
  build: {
    outDir: 'dist/sd_nas-ai_status',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
    watch: { ignored: [fileURLToPath(new URL('./.local/**', import.meta.url)).replaceAll('\\', '/')] },
  },
  preview: { host: '127.0.0.1' },
})
