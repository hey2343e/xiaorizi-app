import { describe, expect, it } from 'vitest'
import {
  UPDATE_CHECK_INTERVAL_MS,
  isUpdatePromptBlocked,
  shouldCheckForUpdate,
} from './update.ts'

describe('新版本提示规则', () => {
  it('离上次检查满 30 分钟才再查', () => {
    expect(UPDATE_CHECK_INTERVAL_MS).toBe(30 * 60 * 1000)
    const last = 1_700_000_000_000
    expect(shouldCheckForUpdate(last, last)).toBe(false)
    expect(shouldCheckForUpdate(last, last + 29 * 60 * 1000)).toBe(false)
    expect(shouldCheckForUpdate(last, last + 30 * 60 * 1000 - 1)).toBe(false)
    expect(shouldCheckForUpdate(last, last + 30 * 60 * 1000)).toBe(true)
    expect(shouldCheckForUpdate(last, last + 31 * 60 * 1000)).toBe(true)
  })

  it('弹窗、正在填写、正在拖动、正在翻页、撤销提示任意一个在，就先不出', () => {
    const clear = {
      dialogOpen: false,
      editableFocused: false,
      dragging: false,
      moving: false,
      otherToastVisible: false,
    }
    expect(isUpdatePromptBlocked(clear)).toBe(false)
    expect(isUpdatePromptBlocked({ ...clear, dialogOpen: true })).toBe(true)
    expect(isUpdatePromptBlocked({ ...clear, editableFocused: true })).toBe(
      true,
    )
    expect(isUpdatePromptBlocked({ ...clear, dragging: true })).toBe(true)
    expect(isUpdatePromptBlocked({ ...clear, moving: true })).toBe(true)
    expect(isUpdatePromptBlocked({ ...clear, otherToastVisible: true })).toBe(
      true,
    )
  })
})
