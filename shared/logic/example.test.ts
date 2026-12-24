import { describe, expect, it } from 'vitest'
import { add } from './example'

describe('add', () => {
  it('1 + 2 = 3', () => {
    expect(add(1, 2)).toBe(3)
  })
})
