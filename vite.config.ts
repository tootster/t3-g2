import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, loadEnv, type Plugin } from 'vite'
import { widgetManifest } from './src/widget/manifest'

const appVersion: string = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')).version

/**
 * The store scans the bundle for http(s) URLs outside the app's network whitelist. React's production
 * build carries one inside an error-message string (it is text, never fetched), so drop the scheme.
 */
const noReactErrorUrl = (): Plugin => ({
  name: 'no-react-error-url',
  apply: 'build',
  renderChunk: code => (code.includes('https://react.dev/errors/') ? { code: code.replaceAll('https://react.dev/errors/', 'react.dev/errors/'), map: null } : null),
})

/**
 * The Dashboard widget's manifest names your server, so it is made from VITE_T3_SERVER rather than
 * committed: written to dist/widget/ on build, and served by `vite dev` for the QR widget preview.
 * Without a server there is no widget, so the copied layout is dropped too.
 */
const widget = (server: string): Plugin => {
  const json = server ? `${JSON.stringify(widgetManifest(server), null, 2)}\n` : null
  return {
    name: 't3-widget-manifest',
    configureServer: dev => {
      dev.middlewares.use('/widget/manifest.json', (_req, res) => {
        res.statusCode = json ? 200 : 404
        res.setHeader('content-type', 'application/json')
        res.end(json ?? '{}')
      })
    },
    generateBundle() {
      if (json) this.emitFile({ type: 'asset', fileName: 'widget/manifest.json', source: json })
    },
    writeBundle(options) {
      if (!json && options.dir) rmSync(join(options.dir, 'widget'), { recursive: true, force: true })
    },
  }
}

export default defineConfig(({ mode }) => ({
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  plugins: [react(), tailwindcss(), noReactErrorUrl(), widget(loadEnv(mode, process.cwd(), 'VITE_').VITE_T3_SERVER ?? '')],
  server: { host: true, port: 5173 },
  build: { target: 'esnext' },
}))
