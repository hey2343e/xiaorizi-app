import { describe, expect, it } from 'vitest'
import { isModuleLoadError } from './lazyError.ts'

describe('懒加载页面下载失败判断', () => {
  it('认得各浏览器下载模块失败的报错', () => {
    expect(
      isModuleLoadError(
        new TypeError(
          'Failed to fetch dynamically imported module: http://127.0.0.1/assets/x.js',
        ),
      ),
    ).toBe(true)
    expect(
      isModuleLoadError(
        new TypeError(
          'error loading dynamically imported module: http://127.0.0.1/assets/x.js',
        ),
      ),
    ).toBe(true)
    expect(
      isModuleLoadError(new TypeError('Importing a module script failed.')),
    ).toBe(true)
    expect(
      isModuleLoadError(
        new TypeError(
          'Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of "text/html".',
        ),
      ),
    ).toBe(true)
    expect(
      isModuleLoadError(new Error('Unable to preload CSS for /assets/x.css')),
    ).toBe(true)
    const chunk = new Error('加载块失败')
    chunk.name = 'ChunkLoadError'
    expect(isModuleLoadError(chunk)).toBe(true)
  })

  it('别的错误不拦，交给上层', () => {
    expect(isModuleLoadError(new Error('接口返回 500'))).toBe(false)
    expect(isModuleLoadError(new Error('Failed to fetch'))).toBe(false)
    expect(isModuleLoadError(new TypeError('Cannot read properties of null'))).toBe(
      false,
    )
    expect(isModuleLoadError('失败')).toBe(false)
    expect(isModuleLoadError(null)).toBe(false)
  })
})
