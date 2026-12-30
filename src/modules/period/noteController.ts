// 备注输入框的小状态机：
// - 停下来 600 毫秒或离开输入框才告诉外面；
// - 外面的值变了要跟着换，但正在打字（有没交出去的字）时不能被盖掉；
// - 卸载时把没交出去的字交出去。

import { clampChars, normalizeNote } from './logLogic'
import { NOTE_MAX_CHARS } from './logTypes'

export interface NoteControllerOptions {
  value: string | null
  onChange: (value: string | null) => void
  debounceMs?: number
}

export interface NoteController {
  getDraft: () => string
  subscribe: (listener: () => void) => () => void
  focus: () => void
  blur: () => void
  input: (raw: string) => void
  syncValue: (value: string | null) => void
  flush: () => void
  destroy: () => void
  isFocused: () => boolean
  isDirty: () => boolean
}

const toText = (value: string | null): string => value ?? ''

export function createNoteController(
  options: NoteControllerOptions,
): NoteController {
  const debounceMs = options.debounceMs ?? 600
  const onChange = options.onChange
  let committed = toText(options.value)
  let draft = committed
  let focused = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const listeners = new Set<() => void>()

  const emit = (): void => {
    for (const listener of [...listeners]) listener()
  }
  const cancelTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }
  const isDirty = (): boolean => draft !== committed
  const deliver = (): void => {
    committed = draft
    onChange(normalizeNote(draft))
  }
  const commit = (): void => {
    cancelTimer()
    if (!isDirty()) return
    deliver()
  }
  const schedule = (): void => {
    cancelTimer()
    timer = setTimeout(() => {
      timer = null
      commit()
    }, debounceMs)
  }

  return {
    getDraft: () => draft,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    focus: () => {
      focused = true
    },
    blur: () => {
      focused = false
      commit()
    },
    input: (raw) => {
      const next = clampChars(raw, NOTE_MAX_CHARS)
      if (next === draft) return
      draft = next
      emit()
      if (draft === committed) cancelTimer()
      else schedule()
    },
    syncValue: (value) => {
      const next = toText(value)
      if (next === committed) return
      const wasDirty = isDirty()
      committed = next
      if (focused && wasDirty) return
      if (draft !== next) {
        draft = next
        emit()
      }
    },
    flush: commit,
    destroy: () => {
      commit()
    },
    isFocused: () => focused,
    isDirty,
  }
}
