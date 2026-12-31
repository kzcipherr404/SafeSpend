import { defineConfig, loadEnv, type UserConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig(({ mode }) => {
  const processEnv = (globalThis as typeof globalThis & { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {}
  const environment = { ...processEnv, ...loadEnv(mode, '.', 'VITE_') }
  const isDesktopBuild = environment.VITE_DESKTOP_BUILD === 'true'
  const repositoryName = environment.GITHUB_REPOSITORY?.split('/')[1]
  const isUserSite = repositoryName?.endsWith('.github.io') ?? false
  const base = environment.GITHUB_ACTIONS && repositoryName && !isUserSite ? `/${repositoryName}/` : '/'
  let supabaseOrigin = ''
  try { supabaseOrigin = (environment.VITE_SUPABASE_URL ?? '').match(/^https:\/\/[^/]+/i)?.[0] ?? '' } catch { /* Supabase stays disabled until configured. */ }
  const contentSecurityPolicy = `default-src 'self'; base-uri 'self'; object-src 'none'; script-src 'self'; script-src-attr 'none'; style-src 'self'; style-src-attr 'none'; img-src 'self'; font-src 'self'; connect-src 'self'${supabaseOrigin ? ` ${supabaseOrigin}` : ''}; worker-src '${isDesktopBuild ? 'none' : 'self'}'; manifest-src '${isDesktopBuild ? 'none' : 'self'}'; form-action 'self'; frame-ancestors 'none'`

  const config: UserConfig & { test: { environment: string; setupFiles: string[]; css: boolean } } = {
    base,
  resolve: isDesktopBuild ? { alias: { 'virtual:pwa-register/react': './src/pwa-register-desktop.ts' } } : undefined,
  plugins: [
    react(),
    {
      name: 'budgetwise-production-csp',
      apply: 'build',
      transformIndexHtml(html) {
        return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${contentSecurityPolicy.replace('; frame-ancestors \'none\'', '')}" />`)
      },
    },
    VitePWA({
      disable: isDesktopBuild,
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'app-icon-192.svg', 'app-icon-512.svg', 'app-icon-maskable.svg'],
      manifest: {
        name: 'Budgetwise',
        short_name: 'Budgetwise',
        description: 'A private, offline-first money budget app for Zambia.',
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
  preview: { headers: { 'Content-Security-Policy': contentSecurityPolicy, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: true,
  },
  }
  return config
})
