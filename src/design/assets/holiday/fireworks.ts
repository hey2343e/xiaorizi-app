/** 烟花：隔几秒背后放一朵，零点连放一阵。由设计窗口维护，请不要修改数值。约定见 effect.ts。 */
import { clock, node, pick, rand } from './effect'
import type { Effect } from './effect'

/** 一朵烟花：先窜上去，炸开成一圈手绘的线，外面一圈小点晚一点散开，往下沉着淡掉 */
function firework(layer: HTMLElement, color: string, x: number, y: number, size: number): void {
  const n = 12, ring = (from: number, to: number, w: number, dot: boolean): string => Array.from({ length: n }, (_, k) => {
    const a = ((k + (dot ? 0.5 : 0)) / n) * Math.PI * 2 + rand(-0.08, 0.08), r = to * rand(0.86, 1.06), c = Math.cos(a), s = Math.sin(a), bend = rand(-4, 4)
    return dot ? `<path d="M${(c * r).toFixed(1)} ${(s * r).toFixed(1)}h.1" stroke-width="${w}"/>`
      : `<path d="M${(c * from).toFixed(1)} ${(s * from).toFixed(1)}Q${((c * (from + r)) / 2 - s * bend).toFixed(1)} ${((s * (from + r)) / 2 + c * bend).toFixed(1)} ${(c * r).toFixed(1)} ${(s * r).toFixed(1)}" stroke-width="${w}"/>`
  }).join('')
  const make = (body: string): HTMLElement => {
    const el = node('', { left: `${x - size / 2}px`, top: `${y - size / 2}px`, opacity: '0' }, `<svg width="${size}" height="${size}" viewBox="-50 -50 100 100" fill="none" stroke="${color}" stroke-linecap="round">${body}</svg>`)
    layer.append(el)
    return el
  }
  const play = (el: HTMLElement, frames: Keyframe[], duration: number, delay: number, easing: string): void => {
    el.animate(frames, { duration, delay, easing, fill: 'backwards' }).onfinish = () => el.remove()
  }
  play(make('<path d="M0 -14C1 -4 -1 4 0 14" stroke-width="3.5"/>'), [{ opacity: 0, transform: 'translateY(130px)' }, { opacity: 1, offset: 0.3 }, { opacity: 0, transform: 'none' }], 620, 0, 'cubic-bezier(.2,.7,.4,1)')
  play(make(ring(13, 38, 3, false)), [{ opacity: 0, transform: 'scale(.12)' }, { opacity: 1, offset: 0.08 }, { opacity: 1, transform: 'scale(1)', offset: 0.5 }, { opacity: 0, transform: 'translateY(9px) scale(1.06)' }], 2100, 560, 'cubic-bezier(.1,.7,.3,1)')
  play(make(ring(0, 46, 4.6, true)), [{ opacity: 0, transform: 'scale(.2)' }, { opacity: 1, offset: 0.15 }, { opacity: 0.9, transform: 'scale(1)', offset: 0.55 }, { opacity: 0, transform: 'translateY(16px) scale(1.12)' }], 2500, 620, 'cubic-bezier(.1,.7,.3,1)')
}

export const fireworks = (colors: readonly string[]): Effect => ({
  kind: 'fireworks',
  start: ({ sky, amount, still }) => {
    const { later, clear } = clock(), color = (): string => pick(colors) ?? 'currentColor'
    const loop = (): void => {
      if (!document.hidden) firework(sky, color(), sky.clientWidth * rand(0.14, 0.86), sky.clientHeight * (Math.random() < 0.6 ? rand(0.12, 0.26) : rand(0.3, 0.75)), rand(80, 130))
      later(rand(2400, 4200) / Math.max(0.5, amount), loop)
    }
    if (!still) later(700, loop)
    return {
      celebrate: (party) => {
        if (still) return 0
        const w = sky.clientWidth, h = sky.clientHeight
        for (let i = 0; i < 11; i++) party.later(300 + i * rand(380, 460), () => firework(party.top, color(), w * rand(0.12, 0.88), h * rand(0.12, 0.62), rand(110, 190)))
        return 5900
      },
      destroy: clear,
    }
  },
})
