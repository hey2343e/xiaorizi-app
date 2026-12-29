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
      // 备份算力测试单开一组先跑完，别和别的测试文件抢 CPU；其余测试照旧并行。
      projects: [
        {
          extends: true,
          test: {
            name: 'worker-perf',
            include: ['worker/jobs/backup.perf.test.ts'],
            sequence: { groupOrder: 0 },
          },
        },
        {
          extends: true,
          test: {
            name: 'worker-main',
            include: ['worker/**/*.test.ts'],
            exclude: ['worker/jobs/backup.perf.test.ts'],
            sequence: { groupOrder: 1 },
          },
        },
      ],
    },
  }
})
