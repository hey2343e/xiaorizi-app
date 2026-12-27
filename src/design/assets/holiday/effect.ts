/**
 * 「一种效果」的约定：飘、烟花、堆、放飞都照这个写，各占一个文件，互不相干。
 * 换效果：改那一个文件。加效果：照着写一个新文件，在 kits.ts 里放进要用它的节日，别处不用动。
 * 由设计窗口维护，请不要修改数值。
 */

/** 设置里能一个一个关的。新效果归到其中一类，就自动跟着那个开关走 */
export type EffectKind = 'drift' | 'fireworks' | 'pile'

export interface Stage {
  /** 背后那一层，在卡片后面 */
  sky: HTMLElement
  /** 这一页，.hd-paper */
  page: HTMLElement | null
  /** 多少，1 是正好 */
  amount: number
  /** 快慢，1 是正常。只有堆积用 */
  speed: number
  /** 减少动态效果：画好就停住，不要动 */
  still: boolean
}
/** 零点那一阵：top 是盖在最前面的一层，几秒后整层拿掉；later 是过多少毫秒再做 */
export interface Party { top: HTMLElement; later: (ms: number, run: () => void) => void }
export interface Running {
  /** 不写就是零点没有特别的。返回这一阵要多久（毫秒），字等它快完了再写 */
  celebrate?: (party: Party) => number
  destroy: () => void
}
export interface Effect { kind: EffectKind; start: (stage: Stage) => Running }

export const calm = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
export const rand = (a: number, b: number): number => a + Math.random() * (b - a)
export const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(Math.random() * list.length)]
export const node = (cls: string, vars: Record<string, string> = {}, html = ''): HTMLElement => {
  const el = document.createElement('i')
  el.className = cls
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v)
  el.innerHTML = html
  return el
}
/** 盖在卡片前面的一层，不挡点按 */
export function frontLayer(sky: HTMLElement): HTMLElement {
  const el = document.createElement('div')
  el.className = 'hd-fest hd-fest-air'
  el.dataset.front = ''
  el.setAttribute('aria-hidden', 'true')
  el.style.setProperty('--fest-h', `${sky.clientHeight + 10}px`)
  sky.after(el)
  return el
}
/** 定时器放在一起，走的时候一次清掉 */
export function clock(): { later: (ms: number, run: () => void) => void; clear: () => void } {
  const timers = new Set<number>()
  return {
    later: (ms, run) => { const t = window.setTimeout(() => { timers.delete(t); run() }, ms); timers.add(t) },
    clear: () => { for (const t of timers) clearTimeout(t); timers.clear() },
  }
}

/** 宽度变了就重画 */
export function onWidth(el: HTMLElement, draw: (w: number) => void): () => void {
  let last = 0
  const run = (): void => {
    const w = el.clientWidth
    if (w && w !== last) draw((last = w))
  }
  run()
  if (typeof ResizeObserver !== 'function') return () => {}
  const ro = new ResizeObserver(run)
  ro.observe(el)
  return () => ro.disconnect()
}
