import { exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import app from './index.ts'

describe('GET /api/health', () => {
  it('无需凭证，数据库正常时返回 200、{ ok: true, db: "ok" }', async () => {
    const response = await exports.default.fetch(
      'http://example.com/api/health',
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    await expect(response.json()).resolves.toEqual({ ok: true, db: 'ok' })
  })

  it('数据库不可用时返回 503 和 { ok: false }，不输出错误细节', async () => {
    const brokenDb = {
      prepare() {
        throw new Error('secret database failure detail')
      },
    }
    const response = await app.request(
      'http://example.com/api/health',
      undefined,
      { DB: brokenDb } as unknown as Env,
    )
    expect(response.status).toBe(503)
    const body = await response.text()
    expect(body).not.toContain('secret')
    expect(JSON.parse(body)).toEqual({ ok: false })
  })
})
