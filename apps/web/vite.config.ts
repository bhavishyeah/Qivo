import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// When the API lives on another origin (VITE_API_URL, e.g. Railway), open the
// connection while the JS is still downloading. Same-origin builds add nothing.
function apiPreconnect(apiUrl: string | undefined): Plugin {
  return {
    name: 'qivo-api-preconnect',
    transformIndexHtml() {
      if (!apiUrl) return
      let origin: string
      try {
        origin = new URL(apiUrl).origin
      } catch {
        return
      }
      return [
        { tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head-prepend' },
      ]
    },
  }
}

// Replaces the __SITE_URL__ token in index.html (absolute og:image/canonical URLs).
function siteUrl(url: string | undefined): Plugin {
  const base = (url || 'https://qivo-web-dusky.vercel.app').replace(/\/+$/, '')
  return {
    name: 'qivo-site-url',
    transformIndexHtml: (html) => html.replaceAll('__SITE_URL__', base),
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    plugins: [react(), apiPreconnect(env.VITE_API_URL), siteUrl(env.VITE_SITE_URL)],
    server: {
      port: 5173,
    },
    build: {
      target: 'es2020',
      rolldownOptions: {
        output: {
          // The landing page loads gsap and anime.js after first paint (dynamic imports); naming them keeps each
          // in its own lazy chunk. three.js is not grouped: a group also captures shared deps (React's jsx
          // runtime), which turned the three chunk into an entry preload. It already sits in the lazy scene chunk.
          codeSplitting: {
            groups: [
              { name: 'gsap', test: /[\\/]node_modules[\\/]gsap[\\/]/ },
              { name: 'anime', test: /[\\/]node_modules[\\/]animejs[\\/]/ },
            ],
          },
        },
      },
    },
  }
})
