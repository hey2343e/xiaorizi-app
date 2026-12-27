import { defineConfig, devices } from '@playwright/test'
import { DEFAULT_TIME_ZONE } from './shared/logic/timezone.ts'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
  use: {
    timezoneId: DEFAULT_TIME_ZONE,
  },
  projects: [
    {
      name: 'android-chromium',
      testIgnore: '**/account-recovery-chromium.spec.ts',
      use: {
        ...devices['Pixel 7'],
        browserName: 'chromium',
        baseURL: 'http://127.0.0.1:5173',
      },
    },
    {
      name: 'iphone-webkit',
      testIgnore: '**/account-recovery-chromium.spec.ts',
      use: {
        ...devices['iPhone 15'],
        browserName: 'webkit',
        baseURL: 'http://127.0.0.1:5174',
      },
    },
    {
      name: 'recovery-chromium',
      testMatch: '**/account-recovery-chromium.spec.ts',
      use: {
        ...devices['Pixel 7'],
        browserName: 'chromium',
        baseURL: 'http://127.0.0.1:5175',
      },
    },
  ],
  webServer: [
    {
      command: 'node scripts/e2e-server.mjs chromium',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
    },
    {
      command: 'node scripts/e2e-server.mjs webkit',
      url: 'http://127.0.0.1:5174',
      reuseExistingServer: false,
    },
    {
      command: 'node scripts/e2e-server.mjs recovery-chromium',
      url: 'http://127.0.0.1:5175',
      reuseExistingServer: false,
    },
  ],
})
