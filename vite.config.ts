import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import type { VitePWAOptions } from 'vite-plugin-pwa'

const APP_ICON_DIR = 'src/design/assets/app-icon'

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
  ],
})
