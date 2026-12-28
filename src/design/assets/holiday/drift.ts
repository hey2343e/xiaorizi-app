/** 飘：落下来的、升上去的、像纸片那样翻的。由设计窗口维护，请不要修改数值。约定见 effect.ts。 */
import type { Art } from './art'
import { node, onWidth, pick, rand } from './effect'
import type { Effect } from './effect'

export interface DriftOptions {
  /** 重复写就是多一些 */
  arts: readonly Art[]
  count: number
  /** 图案放大几倍，从最小到最大 */
  size: readonly [number, number]
  /** 走完一屏要几秒，从最快到最慢 */
  seconds: readonly [number, number]
  /** fall 落下来，tumble 边落边翻，flutter 像叶子左右荡着落，rise 从下往上升 */
  way?: 'fall' | 'tumble' | 'flutter' | 'rise'
}

export const drift = ({ arts, count, size, seconds, way = 'fall' }: DriftOptions): Effect => ({
  kind: 'drift',
  start: ({ sky, amount, still }) => {
    const bit = (a: Art, x: number, once: boolean): HTMLElement => {
      // 小的飘得慢、晃得小，看着远一些
      const k = Math.random(), s = size[0] + (size[1] - size[0]) * k, t = once ? rand(3.6, 6.4) : seconds[1] - (seconds[1] - seconds[0]) * (k * 0.7 + Math.random() * 0.3)
      const box = { width: `${(s * a.w).toFixed(1)}px`, height: `${(s * a.h).toFixed(1)}px` }
      const out = node('hd-fest-bit', { ...box, '--x': `${x.toFixed(0)}px`, '--t': `${t.toFixed(1)}s`, '--d': once ? `${rand(0, 2.6).toFixed(1)}s` : `${(-Math.random() * t).toFixed(1)}s` })
      out.dataset.way = way
      out.append(node('', { ...box, '--w': `${rand(5, 9 + k * 13).toFixed(0)}px`, '--r': `${(way === 'rise' ? rand(3, 8) : way === 'flutter' ? rand(18, 34) : rand(20, 90)).toFixed(0)}deg`, '--u': `${rand(2.8, 5.2).toFixed(1)}s`, '--v': `${rand(2.2, 4.4).toFixed(1)}s` }, a.svg))
      return out
    }
    let bits: HTMLElement[] = []
    const off = onWidth(sky, (w) => {
      const n = Math.round(count * amount * Math.min(1.6, w / 390))
      for (const b of bits) b.remove()
      // 横着分成几格，每格一个，不会挤在一起
      bits = Array.from({ length: n }, (_, i) => bit(arts[i % arts.length] ?? arts[0]!, ((((i * 7) % n) + Math.random()) / n) * w - 8, false))
      sky.append(...bits)
    })
    return {
      celebrate: ({ top }) => {
        if (still) return 0
        const w = sky.clientWidth, n = Math.round(w / 9)
        for (let i = 0; i < n; i++) { const b = bit(pick(arts) ?? arts[0]!, ((i + Math.random()) / n) * w - 8, true); b.style.animationIterationCount = '1'; b.style.animationFillMode = 'both'; top.append(b) }
        return 1200
      },
      destroy: () => { off(); for (const b of bits) b.remove() },
    }
  },
})
