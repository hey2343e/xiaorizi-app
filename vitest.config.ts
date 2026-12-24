import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'threads',
    include: ['shared/**/*.test.ts', 'src/**/*.test.ts'],
  },
})
