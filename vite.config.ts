import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import type { VitePWAOptions } from 'vite-plugin-pwa'

const APP_ICON_DIR = 'src/design/assets/app-icon'
const PREV_ASSET_CACHE = 'xiaorizi-prev-assets'

interface AppIconAsset {
  file: string
  fileName: string
  size: string
  purpose: 'any' | 'maskable'
  includeInManifest: boolean
}

// 图标只从 src/design/assets/app-icon 读。构建时按内容哈希改名，
// 以后换图、文件名不变时，manifest 和 index.html 里的地址也会跟着变。
const APP_ICON_FILES: readonly AppIconAsset[] = [
  { file: 'icon-192.png', fileName: 'icon-192.png', size: '192x192', purpose: 'any', includeInManifest: true },
  { file: 'icon-512.png', fileName: 'icon-512.png', size: '512x512', purpose: 'any', includeInManifest: true },
  { file: 'maskable-192.png', fileName: 'maskable-192.png', size: '192x192', purpose: 'maskable', includeInManifest: true },
  { file: 'maskable-512.png', fileName: 'maskable-512.png', size: '512x512', purpose: 'maskable', includeInManifest: true },
  { file: 'apple-touch-icon.png', fileName: 'apple-touch-icon.png', size: '180x180', purpose: 'any', includeInManifest: false },
  { file: 'favicon-48.png', fileName: 'favicon-48.png', size: '48x48', purpose: 'any', includeInManifest: false },
]

function hashedName(file: string, content: Buffer): string {
  const ext = file.slice(file.lastIndexOf('.'))
  const base = file.slice(0, file.length - ext.length)
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10)
  return `${base}-${hash}${ext}`
}

function createManifestJson(
  icons: ReadonlyMap<string, { fileName: string; size: string; purpose: 'any' | 'maskable' }>,
  dev: boolean,
): string {
  const iconUrl = (file: string): string => {
    const icon = icons.get(file)
    if (!icon) throw new Error(`缺少桌面图标：${file}`)
    return dev
      ? `/${APP_ICON_DIR}/${file}`
      : `/app-icon/${icon.fileName}`
  }
  const manifest = {
    id: '/',
    name: '小日子',
    short_name: '小日子',
    lang: 'zh-CN',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#F4F0E6',
    theme_color: '#F4F0E6',
    icons: APP_ICON_FILES.filter((icon) => icon.includeInManifest).map(
      (icon) => ({
        src: iconUrl(icon.file),
        sizes: icon.size,
        type: 'image/png',
        purpose: icon.purpose,
      }),
    ),
  }
  return `${JSON.stringify(manifest, null, 2)}\n`
}

function appIconsAndManifestPlugin(): Plugin {
  let root = process.cwd()
  let isBuild = false
  let assets = new Map<string, { fileName: string; source: Buffer; size: string; purpose: 'any' | 'maskable' }>()
  let manifestText = ''

  const load = (): void => {
    assets = new Map()
    for (const icon of APP_ICON_FILES) {
      const filePath = resolve(root, APP_ICON_DIR, icon.file)
      const source = readFileSync(filePath)
      assets.set(icon.file, {
        fileName: hashedName(icon.file, source),
        source,
        size: icon.size,
        purpose: icon.purpose,
      })
    }
    manifestText = createManifestJson(assets, !isBuild)
  }

  const iconUrl = (file: string): string => {
    const asset = assets.get(file)
    if (!asset) throw new Error(`缺少桌面图标：${file}`)
    return isBuild ? `/app-icon/${asset.fileName}` : `/${APP_ICON_DIR}/${file}`
  }

  return {
    name: 'xiaorizi-app-icons',
    applyToEnvironment: (env) => env.name === 'client',
    configResolved(config) {
      root = config.root
      isBuild = config.command === 'build'
      load()
    },
    transformIndexHtml(html) {
      return html
        .replaceAll('__PWA_ICON_FAVICON__', iconUrl('favicon-48.png'))
        .replaceAll('__PWA_ICON_APPLE_TOUCH__', iconUrl('apple-touch-icon.png'))
    },
    generateBundle() {
      if (!isBuild) return
      for (const [file, asset] of assets) {
        this.emitFile({
          type: 'asset',
          fileName: `app-icon/${asset.fileName}`,
          source: readFileSync(resolve(root, APP_ICON_DIR, file)),
        })
      }
      this.emitFile({
        type: 'asset',
        fileName: 'manifest.webmanifest',
        source: manifestText,
      })
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = new URL(request.url ?? '/', 'http://localhost').pathname
        if (pathname !== '/manifest.webmanifest') {
          next()
          return
        }
        response.statusCode = 200
        response.setHeader('Content-Type', 'application/manifest+json')
        response.end(manifestText)
      })
    },
  }
}

function pwaOptions(): Partial<VitePWAOptions> {
  return {
    strategies: 'generateSW',
    registerType: 'prompt',
    injectRegister: false,
    manifest: false,
    filename: 'sw.js',
    workbox: {
      globPatterns: [
        '**/*.{html,js,css,webmanifest,woff,woff2,ttf,otf}',
        'app-icon/*.png',
      ],
      // /design 页的代码块不预先存；图片一律用到时再存。
      globIgnores: ['**/DesignPage-*.js'],
      navigateFallback: 'index.html',
      // 页面跳转断网时给 index.html，/api/ 除外。
      navigateFallbackDenylist: [/^\/api(?:\/|$)/],
      cleanupOutdatedCaches: true,
      skipWaiting: false,
      clientsClaim: true,
      inlineWorkboxRuntime: true,
      runtimeCaching: [
        {
          // /api/ 不放任何路由，浏览器直接走网络，任何方法都不缓存、不拿旧的顶。
          // 带哈希的图片（花、看图教程等）用到时再存，有数量上限。
          urlPattern: /\/assets\/.*\.(?:png|jpe?g|gif|webp|svg|avif)$/i,
          handler: 'CacheFirst' as const,
          options: {
            cacheName: 'xiaorizi-images',
            expiration: { maxEntries: 40 },
            cacheableResponse: { statuses: [0, 200] },
          },
        },
      ],
    },
    integration: {
      configureOptions(viteOptions, options) {
        // 只作用于 client 环境，这里的 build.outDir 已经是前端输出目录；
        // 测试会改 build.outDir，所以必须从解析后的配置里取。
        const clientOutDir = resolve(viteOptions.root, viteOptions.build.outDir)
        options.outDir = clientOutDir
        const workbox = options.workbox ?? {}
        workbox.globDirectory = clientOutDir
        workbox.manifestTransforms = [
          (entries) => ({
            manifest: entries.map((entry) => {
              const content = readFileSync(resolve(clientOutDir, entry.url))
              const digest = createHash('sha384').update(content).digest('base64')
              return { ...entry, integrity: `sha384-${digest}` }
            }),
            warnings: [],
          }),
        ]
        options.workbox = workbox
      },
    },
  }
}

/**
 * 在生成好的 sw.js 后面补一段逻辑：
 * 1. 新版本接管后，旧标签页请求不在新版预存里的 /assets/ JS、CSS 时，
 *    先去上一版专用缓存找，再没有才上网；
 * 2. 上网拿到的是 HTML（单页回落）时不当成脚本交给页面，也不存起来；
 * 3. /api/ 完全不碰。
 */
function prevAssetsServiceWorkerPlugin(): Plugin {
  let outDir = ''
  return {
    name: 'xiaorizi-sw-prev-assets',
    applyToEnvironment: (env) => env.name === 'client',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const swPath = resolve(outDir, 'sw.js')
        if (!existsSync(swPath)) return
        const sw = readFileSync(swPath, 'utf8')
        // 当前版本预存清单里的地址交给 Workbox 自己的预存路由处理。
        const precachePaths = [
          ...new Set(
            [...sw.matchAll(/\{url:"([^"]+)"/g)].map(
              (match) => `/${match[1]}`,
            ),
          ),
        ]
        const extra = `
// 上一版预存资源：旧标签页还没加载到的页面从这里取。
;(() => {
  const PREV_CACHE = ${JSON.stringify(PREV_ASSET_CACHE)};
  const PRECACHE_PATHS = new Set(${JSON.stringify(precachePaths)});
  const ASSET_PATTERN = /^\\/assets\\/.*\\.(?:js|css)$/i;
  const isHtml = (response) => {
    const type = (response.headers.get('content-type') || '').toLowerCase();
    return type.includes('text/html') || type.includes('application/xhtml+xml');
  };
  self.addEventListener('fetch', (event) => {
    const request = event.request;
    if (request.method !== 'GET') return;
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return;
    }
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname === '/api') return;
    if (!ASSET_PATTERN.test(url.pathname)) return;
    if (PRECACHE_PATHS.has(url.pathname)) return;
    event.respondWith(
      (async () => {
        const backup = await caches.open(PREV_CACHE);
        const key = new URL(url.pathname, self.location.origin).href;
        const cached = await backup.match(key);
        if (cached) return cached;
        const response = await fetch(request);
        if (!response.ok || isHtml(response)) {
          throw new TypeError('asset unavailable: ' + url.pathname);
        }
        return response;
      })(),
    );
  });
})();
`
        writeFileSync(swPath, `${sw}\n${extra}`)
      },
    },
  }
}

const onlyClientEnvironment = <T extends { name?: string }>(plugin: T): T => ({
  ...plugin,
  applyToEnvironment: (env: { name: string }) => env.name === 'client',
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cloudflare({ viteEnvironment: { name: 'worker' } }),
    appIconsAndManifestPlugin(),
    ...VitePWA(pwaOptions()).map((plugin) => onlyClientEnvironment(plugin)),
    prevAssetsServiceWorkerPlugin(),
  ],
})
