import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { SITE, SITE_PAGES } from './src/pages/marketing/pages'

/**
 * Video call backgrounds use MediaPipe. Its engine files (wasm) are served by PulseTrack
 * itself at /mediapipe/wasm/ (copied from the npm package at build time), so calls never
 * depend on an outside website.
 */
function mediapipeWasm(): Plugin {
  const dir = path.join(path.dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')), 'wasm')
  const type = (f: string) => (f.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
  return {
    name: 'pt-mediapipe-wasm',
    configureServer(server) {
      server.middlewares.use('/mediapipe/wasm', (req, res, next) => {
        const file = path.join(dir, path.basename((req.url ?? '').split('?')[0]))
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return next()
        res.setHeader('Content-Type', type(file))
        fs.createReadStream(file).pipe(res)
      })
    },
    generateBundle() {
      for (const f of fs.readdirSync(dir)) {
        if (!/\.(wasm|js)$/.test(f)) continue
        this.emitFile({ type: 'asset', fileName: `mediapipe/wasm/${f}`, source: fs.readFileSync(path.join(dir, f)) })
      }
    },
  }
}

/** /sitemap.xml: the pages of the website, for Google (public/robots.txt names it). */
function sitemap(): Plugin {
  return {
    name: 'metriq-sitemap',
    generateBundle() {
      const urls = SITE_PAGES.map((p) => `  <url><loc>${SITE}${p}</loc></url>`).join('\n')
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n` })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), mediapipeWasm(), sitemap()],
  build: {
    rollupOptions: {
      output: {
        // React and the router change rarely: keep them in their own file so a new release
        // only re-downloads our own code, not the libraries.
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
        },
      },
    },
  },
  // Dev only: find every library the app uses when the dev server starts. Otherwise Vite finds
  // some later, bundles them again while a tab is open, and that tab ends up with two copies of
  // React ("Cannot read properties of null (reading 'useState')") until it is reloaded.
  optimizeDeps: {
    entries: ['index.html', 'src/**/*.{ts,tsx}'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Dev: forward API calls to the Express server so the client can use
      // relative /api paths without CORS headaches.
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
      // How MCP apps find out how to sign in (server/src/routes/mcpAuth.ts); nginx does the same on the server.
      '/.well-known/oauth-': { target: 'http://localhost:4000', changeOrigin: true },
      '/.well-known/openid-configuration': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
})
