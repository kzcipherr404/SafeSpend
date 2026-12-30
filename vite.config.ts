import { defineConfig, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const environment = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
const repositoryName = environment.GITHUB_REPOSITORY?.split('/')[1]
const isUserSite = repositoryName?.endsWith('.github.io') ?? false
const base = environment.GITHUB_ACTIONS && repositoryName && !isUserSite ? `/${repositoryName}/` : '/'

const config: UserConfig & { test: { environment: string; setupFiles: string[]; css: boolean } } = {
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'app-icon-192.svg', 'app-icon-512.svg', 'app-icon-maskable.svg'],
      manifest: {
        name: 'Budget Tracker Zambia',
        short_name: 'Budget',
        description: 'A private, offline-first budget tracker for Zambia.',
        theme_color: '#f7f8f5',
        background_color: '#f7f8f5',
        display: 'standalone',
        start_url: base,
        icons: [
          { src: 'app-icon-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: 'app-icon-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any' },
          { src: 'app-icon-maskable.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
}

export default defineConfig(config)
