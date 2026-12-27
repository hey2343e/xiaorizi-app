/**
 * 节日装扮：顶上挂一串、标题上戴一个，再加上会动的效果（飘、烟花、堆）。由设计窗口维护，请不要修改数值。
 *
 * 换和加都不用动这个文件：
 * - 换图案、加节日：kits.ts，一个节日一套；图案在 art.ts、figures.ts。
 * - 换效果、加效果：一种效果一个文件（drift、release、fireworks、pile），约定在 effect.ts。
 * 平常日子不要加载这个文件夹。
 *
 * 每个位置给一个空元素，都要写 aria-hidden="true"。返回的函数负责清理，调用后元素恢复成空的。
 * 动的只有 transform 和 opacity，切到后台浏览器会自己停；「减少动态效果」时全部停住。
 */
import './holiday.css'
import { calm, clock, frontLayer, node, onWidth } from './effect'
import type { EffectKind, Running } from './effect'
import type { HolidayKit } from './kits'

export type HolidayPart = 'line' | 'air' | 'hat'
/** 设置里的几项，不写的就按默认（都开、速度正常） */
export interface HolidayOptions {
  /** 关掉哪些会动的；sway 是顶上那一串的晃动和闪灯 */
  off?: readonly (EffectKind | 'sway')[]
  /** 堆积的快慢，1 是正常，见 PILE_SPEED */
  speed?: number
  /** 飘的多少，1 是正好 */
  amount?: number
  /** true = 飘在卡片前面；不写就飘在卡片后面 */
  over?: boolean
}
/** 设置里「堆积」的几档；「不堆」是在 off 里写 pile */
export const PILE_SPEED = { slow: 0.4, normal: 1, fast: 3 } as const

export interface HolidayPiece {
  /** 跨年零点那一下：旗子翻过去；飘的、烟花各来一阵，最后写出 greeting */
  celebrate: () => void
  destroy: () => void
}
interface Part { celebrate?: () => void; destroy?: () => void }

export function attachHoliday(el: HTMLElement, part: HolidayPart, kit: HolidayKit, options: HolidayOptions = {}): HolidayPiece {
  const cls = ['hd-fest', `hd-fest-${part}`]
  el.classList.add(...cls)
  const stop = part === 'line' ? line(el, kit) : part === 'air' ? air(el, kit, options) : hat(el, kit)
  if (part === 'line') el.toggleAttribute('data-still', options.off?.includes('sway') ?? false)
  return {
    celebrate: () => stop.celebrate?.(),
    destroy: () => {
      stop.destroy?.()
      el.replaceChildren()
      el.removeAttribute('data-still')
      el.classList.remove(...cls)
    },
  }
}

function line(el: HTMLElement, kit: HolidayKit): Part {
  const { gap, middle, more, arcs: per, sag } = kit.line
  let turned = false
  const off = onWidth(el, (w) => {
    const box = document.createElement('div')
    const arcs = Math.max(per, Math.round((w / 390) * per)), arc = w / arcs
    const y = (x: number): number => { const t = (x % arc) / arc; return 2 + sag * 4 * t * (1 - t) }
    let d = 'M-4 1'
    for (let i = 0; i < arcs; i++) d += `Q${((i + 0.49) * arc).toFixed(1)} ${2 + sag * 2} ${((i + 1) * arc).toFixed(1)} 2`
    box.innerHTML = `<svg width="${w}" height="${sag + 8}" viewBox="0 0 ${w} ${sag + 8}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="${d}"/></svg>`
    // 从正中间往两边排；窄屏从两头少挂，宽屏在两头补
    let n = Math.floor((w - 8) / gap)
    if (n % 2 !== middle.length % 2) n--
    const skip = (middle.length - n) / 2
    for (let i = 0; i < n; i++) {
      const at = i + skip
      const item = middle[at] ?? more[((at % more.length) + more.length) % more.length]
      if (!item) continue
      const x = w / 2 + (i - (n - 1) / 2) * gap, a = item.art
      if (kit.hat && x - a.w / 2 < 37) continue // 左上角留给戴的那个
      const hang = node('hd-fest-hang', { left: `${(x - a.w / 2).toFixed(1)}px`, top: `${(y(x) - 3).toFixed(1)}px`, width: `${a.w}px`, height: `${a.h}px`, '--a': `${item.lit ? 3 : 2.5 + ((i * 7) % 4)}deg`, '--t': `${2.4 + ((i * 5) % 7) / 5}s`, '--d': `${-((i * 7.3) % 25).toFixed(1)}s` }, item.back ? '' : a.svg)
      if (item.lit) hang.append(node('hd-fest-lit', { '--d': `${-(((i % 4) * 0.9) + (i % 3) * 3.6).toFixed(1)}s` }, item.lit.svg))
      if (item.back) {
        const turn = node('hd-fest-turn')
        turn.append(node('', {}, a.svg), node('', {}, item.back.svg))
        turn.toggleAttribute('data-turned', turned)
        hang.append(turn)
      }
      box.append(hang)
    }
    el.replaceChildren(box)
  })
  return { destroy: off, celebrate: () => { turned = true; for (const t of el.querySelectorAll('.hd-fest-turn')) t.setAttribute('data-turned', '') } }
}

function hat(el: HTMLElement, kit: HolidayKit): Part {
  const a = kit.hat
  if (!a) return {}
  el.style.cssText = `left:${-a.w * 0.44}px;top:${-a.h * 0.74}px;transform:rotate(-20deg)`
  el.innerHTML = a.svg
  return { destroy: () => el.removeAttribute('style') }
}

function air(el: HTMLElement, kit: HolidayKit, { off = [], speed = 1, amount = 1, over = false }: HolidayOptions): Part {
  const still = calm(), page = el.parentElement, { later, clear } = clock()
  const setHeight = (): void => el.style.setProperty('--fest-h', `${el.clientHeight + 10}px`)
  setHeight()
  addEventListener('resize', setHeight)
  el.toggleAttribute('data-over', over)
  const running: Running[] = kit.effects.filter((e) => !off.includes(e.kind)).map((e) => e.start({ sky: el, page, amount, speed, still }))
  let top: HTMLElement | null = null
  return {
    celebrate: () => {
      // 这一阵画在最前面，几秒就散
      top?.remove()
      const layer = (top = frontLayer(el))
      const wait = Math.max(500, ...running.map((r) => r.celebrate?.({ top: layer, later }) ?? 0))
      const greet = (): void => { if (kit.greeting) layer.append(node('hd-fest-greeting', {}, kit.greeting)) }
      if (still) greet()
      else later(wait, greet)
      later(still ? 4000 : wait + 6700, () => layer.remove())
    },
    destroy: () => {
      for (const r of running) r.destroy()
      clear()
      top?.remove()
      removeEventListener('resize', setHeight)
      el.removeAttribute('data-over')
      el.style.removeProperty('--fest-h')
    },
  }
}
