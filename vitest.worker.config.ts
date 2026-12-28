import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => {
  const migrations = await readD1Migrations({
    projectPath: '.',
    migrationsDir: 'migrations',
  })

  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          kvNamespaces: ['BACKUP'],
          bindings: {
            TEST_MIGRATIONS: migrations,
            // 假密钥，只供本地测试使用（不是任何真实环境的密钥）。
            ENCRYPTION_KEY: 'FAKEKEYFORENCRYPTIONTEST0000000000000000000=',
          },
        },
      }),
    ],
    test: {
      include: ['worker/**/*.test.ts'],
    },
  }
})
