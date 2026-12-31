import react from '@vitejs/plugin-react'
import { releaseRevision, validateStageOrigin } from './server/release.ts'
import { defineConfig } from 'vitest/config'
import { VitePWA } from 'vite-plugin-pwa'

const basePath = process.env.VITE_BASE_PATH ?? '/'
if (process.env.BRUBAR_STAGE === 'staging') {
  validateStageOrigin(process.env.VITE_API_URL)
  if (!releaseRevision(process.env)) throw Error('Missing staging web revision.')
}

// https://vite.dev/config/
export default defineConfig({
  test: { exclude: ['**/node_modules/**', '**/dist/**', 'backup-*/**'] },
  build: {
    rolldownOptions: {
      plugins: [{
        name: 'brubar-revision',
        generateBundle() {
          this.emitFile({ type: 'asset', fileName: 'release.json', source: JSON.stringify({ service: 'brubar-web', revision: releaseRevision(process.env) }) })
        },
      }],
    },
  },
  base: basePath,
  define: {
    'import.meta.env.VITE_API_URL': JSON.stringify(process.env.VITE_API_URL ?? ''),
    'import.meta.env.VITE_SHARED_PROVISIONING': JSON.stringify(process.env.VITE_SHARED_PROVISIONING ?? 'false'),
  },
  plugins: [react(), VitePWA({ registerType: 'autoUpdate', includeAssets: ['brubaar.mp3'], manifest: { name: 'Brubar!', short_name: 'Brubar!', description: 'Atenda rápido. Feche fácil.', theme_color: '#161A1D', background_color: '#F7F8F7', display: 'standalone', start_url: basePath, scope: basePath, icons: [{ src: `${basePath}brubar.svg`, sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }] } })],
})
