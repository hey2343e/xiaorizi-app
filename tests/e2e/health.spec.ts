import { expect, test } from '@playwright/test'

test('健康检查接口返回 ok', async ({ request }) => {
  const response = await request.get('/api/health')

  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ ok: true, db: 'ok' })
})
