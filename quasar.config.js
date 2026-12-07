// https://v2.quasar.dev/quasar-cli-vite/quasar-config-file
import { defineConfig } from '#q-app'

export default defineConfig(() => {
  return {
    boot: [],
    css: ['app.css'],
    extras: ['roboto-font', 'material-icons'],

    build: {
      // hash mode: works on GitHub Pages / any static host without rewrite rules
      vueRouterMode: 'hash',
      // e.g. /mlt-inverter-app/ for a GitHub Pages project site; '/' for a custom domain
      publicPath: process.env.PUBLIC_PATH || '/',
      env: { clientPrefix: 'VITE_' },
    },

    devServer: { open: false },

    framework: {
      config: {
        dark: true,
        brand: {
          primary: '#e53935',
          secondary: '#9e9e9e',
          accent: '#ff5252',
          dark: '#121212',
          'dark-page': '#000000',
          positive: '#43a047',
          negative: '#e53935',
          info: '#90caf9',
          warning: '#ffb300',
        },
        notify: { position: 'top', timeout: 4000 },
      },
      plugins: ['Notify', 'Dialog'],
    },

    animations: [],

    pwa: {
      workboxMode: 'GenerateSW',
      injectPWAMetaTags: true,
      extendPWAGenerateSWOptions(cfg) {
        // never cache inverter data in the service worker; the app shell only
        cfg.skipWaiting = true
        cfg.clientsClaim = true
        cfg.runtimeCaching = [
          { urlPattern: /\/functions\/v1\//, handler: 'NetworkOnly' },
        ]
      },
    },
  }
})
