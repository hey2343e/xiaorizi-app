// 备注输入框的小状态机：
// - 停下来 600 毫秒或离开输入框才告诉外面；
// - 切到后台、关页面时马上交出去，只交一次；
// - 没存上时草稿留在框里，等联网后再存，外面的旧值不能盖掉它；
// - 卸载时把没交出去的字交出去。

import { clampNoteChars, normalizeNote } from './logLogic'
import { NOTE_MAX_CHARS } from './logTypes'

export type NoteChangeResult =
  | boolean
  | void
  | Promise<boolean | void>

export type NoteSaveStatus = 'idle' | 'saving' | 'error'

export interface NoteControllerOptions {
  value: string | null
  onChange: (value: string | null) => NoteChangeResult
  debounceMs?: number
}

export interface NoteController {
  getDraft: () => string
  getStatus: () => NoteSaveStatus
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
  // prop 是外面最近一次给的值；draft 是框里正在显示的字。
  let prop = toText(options.value)
  let draft = prop
  let focused = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let status: NoteSaveStatus = 'idle'
  let sendGeneration = 0
  let pendingText: string | null = null
  let deliveredText: string | null = null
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
  const draftText = (): string => toText(normalizeNote(draft))
  const isDirty = (): boolean => draftText() !== prop
  const fail = (generation: number): void => {
    if (generation !== sendGeneration) return
    pendingText = null
    status = 'error'
    emit()
  }
  const succeed = (generation: number): void => {
    if (generation !== sendGeneration) return
    if (pendingText !== null) deliveredText = pendingText
    pendingText = null
    status = 'idle'
    emit()
  }
  const commit = (): void => {
    cancelTimer()
    const text = draftText()
    if (status !== 'error' && text === prop) return
    if (status === 'saving' && pendingText === text) return
    if (status === 'idle' && deliveredText === text) return
    if (status === 'error' && text === prop) {
      status = 'idle'
      pendingText = null
      deliveredText = text
      emit()
      return
    }
    const generation = ++sendGeneration
    pendingText = text
    status = 'saving'
    emit()
    let result: NoteChangeResult
    try {
      result = onChange(normalizeNote(draft))
    } catch {
      fail(generation)
      return
    }
    if (result === false) {
      fail(generation)
      return
    }
    if (
      result !== null &&
      typeof result === 'object' &&
      typeof (result as Promise<boolean | void>).then === 'function'
    ) {
      ;(result as Promise<boolean | void>).then(
        (ok) => {
          if (ok === false) fail(generation)
          else succeed(generation)
        },
        () => fail(generation),
      )
    } else {
      succeed(generation)
    }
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
    getStatus: () => status,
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
      const next = clampNoteChars(raw, NOTE_MAX_CHARS)
      if (next === draft) return
      draft = next
      const text = draftText()
      if (status === 'error' && text === prop) {
        cancelTimer()
        status = 'idle'
        pendingText = null
        deliveredText = text
        emit()
        return
      }
      emit()
      if (text === prop && status === 'idle') {
        cancelTimer()
        deliveredText = text
      } else schedule()
    },
    syncValue: (value) => {
      const next = toText(value)
      if (next === prop) return
      const previousProp = prop
      prop = next
      const text = draftText()
      const dirty = text !== previousProp || status === 'error'
      // 正在打字、保存中或没存上时，外面的旧值不能盖掉草稿。
      if (status === 'saving' || status === 'error' || dirty) {
        if (status === 'error' && next === text) {
          status = 'idle'
          pendingText = null
          deliveredText = text
          emit()
        }
        return
      }
      if (draft !== next) {
        draft = next
        emit()
      }
    },
    flush: commit,
    destroy: () => {
      commit()
      cancelTimer()
    },
    isFocused: () => focused,
    isDirty,
  }
}

/** 切到后台或关页面时马上把没交出去的字交出去；只删监听用。 */
export interface NoteFlushSources {
  document: EventTarget & { visibilityState: string }
  window: EventTarget
}

export function bindNoteFlush(
  controller: NoteController,
  sources?: NoteFlushSources,
): () => void {
  const doc =
    sources?.document ??
    (document as unknown as NoteFlushSources['document'])
  const win = sources?.window ?? (window as unknown as EventTarget)
  const flush = (): void => controller.flush()
  const onVisibility = (): void => {
    if (doc.visibilityState === 'hidden') flush()
  }
  const onPageHide = (): void => flush()
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('pagehide', onPageHide)
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('pagehide', onPageHide)
  }
}
