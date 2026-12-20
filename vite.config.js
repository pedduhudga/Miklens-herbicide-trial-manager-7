import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const BUILD_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
const BUILD_DATE = new Date().toISOString().split('T')[0]
let BUILD_COMMIT = 'dev'
try {
  BUILD_COMMIT = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() || 'dev'
} catch {
  BUILD_COMMIT = 'dev'
}

function pwaAutoUpdatePlugin() {
  return {
    name: 'pwa-auto-update-manifest',
    apply: 'build',
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist')
      if (!fs.existsSync(distDir)) return

      // 1. Emit version.json with cache-busting buildId for installed PWAs & webapps
      fs.writeFileSync(
        path.join(distDir, 'version.json'),
        JSON.stringify({ buildId: BUILD_ID, builtAt: new Date().toISOString() }, null, 2),
        'utf8'
      )

      // 2. Stamp dist/sw.js with BUILD_ID so every deploy changes sw.js byte-for-byte
      const swPath = path.join(distDir, 'sw.js')
      if (fs.existsSync(swPath)) {
        const swContent = fs.readFileSync(swPath, 'utf8')
        if (!swContent.startsWith(`// build:${BUILD_ID}`)) {
          fs.writeFileSync(swPath, `// build:${BUILD_ID}\n${swContent}`, 'utf8')
        }
      }

      // 3. Auto-stamp dist/manifest.json & dist/index.html icon URLs with BUILD_ID
      // so Chrome/Android WebAPK & Desktop PWAs automatically detect icon changes
      const manifestPath = path.join(distDir, 'manifest.json')
      if (fs.existsSync(manifestPath)) {
        try {
          const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
          manifest.version = pkg.version
          const stampIconUrl = (u) => (typeof u === 'string' ? u.replace(/(\?v=[^"'&\s]+)?$/, `?v=${BUILD_ID}`) : u)
          if (Array.isArray(manifest.icons)) {
            manifest.icons = manifest.icons.map((ic) => ({ ...ic, src: stampIconUrl(ic.src) }))
          }
          if (Array.isArray(manifest.shortcuts)) {
            manifest.shortcuts = manifest.shortcuts.map((sc) => ({
              ...sc,
              icons: Array.isArray(sc.icons) ? sc.icons.map((ic) => ({ ...ic, src: stampIconUrl(ic.src) })) : sc.icons,
            }))
          }
          fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')
        } catch { /* ignore malformed manifest */ }
      }

      const indexPath = path.join(distDir, 'index.html')
      if (fs.existsSync(indexPath)) {
        let html = fs.readFileSync(indexPath, 'utf8')
        html = html.replace(/(\.\/manifest\.json|\.\/icons\/[^"'\s?]+)(\?v=[^"'\s]+)?/g, `$1?v=${BUILD_ID}`)
        fs.writeFileSync(indexPath, html, 'utf8')
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_BUILD_ID__: JSON.stringify(BUILD_ID),
    __APP_VERSION__: JSON.stringify(`v${pkg.version}`),
    __BUILD_COMMIT__: JSON.stringify(BUILD_COMMIT),
    __BUILD_DATE__: JSON.stringify(BUILD_DATE),
  },
  plugins: [
    react(), 
    tailwindcss(),
    pwaAutoUpdatePlugin(),
  ],
  // Use relative base path for GitHub Pages subdirectory and Capacitor file:// support
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1200,
    modulePreload: {
      polyfill: false
    },
    rollupOptions: {
      treeshake: {
        manualPureFunctions: ['console.log', 'console.debug'],
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            // Icons (check before generic 'react' match so lucide-react gets its own chunk)
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }

            // Core React ecosystem
            if (id.includes('react') || id.includes('react-dom') || id.includes('scheduler') || id.includes('react-router')) {
              return 'vendor-react';
            }

            // Firebase (large) 
            if (id.includes('firebase') || id.includes('@firebase')) {
              return 'vendor-firebase';
            }

            // Client-side Database & Storage
            if (id.includes('dexie')) {
              return 'vendor-storage';
            }

            // PDF generation (very large)
            if (id.includes('jspdf') || id.includes('html2canvas') || id.includes('pdfkit')) {
              return 'vendor-pdf';
            }

            // Office documents (split into isolated lazy chunks)
            if (id.includes('exceljs')) {
              return 'vendor-excel';
            }
            if (id.includes('pptxgenjs')) {
              return 'vendor-pptx';  
            }
            if (id.includes('docx')) {
              return 'vendor-docx';
            }

            // Charts & Graphs
            if (id.includes('chart.js')) {
              return 'vendor-charts';
            }

            // Maps
            if (id.includes('leaflet')) {
              return 'vendor-maps';
            }

            // AI libraries
            if (id.includes('@google') || id.includes('genai')) {
              return 'vendor-ai';
            }

            // QR codes
            if (id.includes('qrcode') || id.includes('jsqr')) {
              return 'vendor-qr';
            }

            // Utilities
            if (id.includes('file-saver') || id.includes('jszip')) {
              return 'vendor-utils';
            }

            // Capacitor (mobile)
            if (id.includes('@capacitor')) {
              return 'vendor-capacitor';
            }
          }
        },
      },
    },
  },
  optimizeDeps: {
    include: [
      'jstat',
      'qrcode', 
      'lucide-react',
      'react-router-dom',
      'file-saver',
      'html2canvas',
      'jspdf',
    ],
  },
})
