// E2E 专用 Vite 配置：由 scripts/e2e-server.mjs 通过环境变量指定
// 一次性数据目录和测试密钥文件，不碰 .wrangler/state 和 .dev.vars。
import { readFileSync } from 'node:fs'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const envFile = process.env.E2E_ENV_FILE
const stateDir = process.env.E2E_STATE_DIR
if (!envFile || !stateDir) {
  throw new Error('vite.e2e.config.ts 需要 E2E_ENV_FILE 和 E2E_STATE_DIR 环境变量')
}

const e2eEnv = JSON.parse(readFileSync(envFile, 'utf8')) as {
  pepper: string
  setupToken: string
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    cloudflare({
      viteEnvironment: { name: 'worker' },
      persistState: { path: stateDir },
      config: {
        vars: {
          SESSION_PEPPER: e2eEnv.pepper,
          SETUP_TOKEN: e2eEnv.setupToken,
        },
      },
    }),
  ],
})
