/**
 * 节日装扮：顶上挂一串、背后慢慢飘、标题上戴一个，卡片和导航上沿慢慢堆起来、手指能拨飞。由设计窗口维护，请不要修改数值。
 * 图案在 kits.ts。平常日子不要加载这个文件夹。
 *
 * 每个位置给一个空元素，都要写 aria-hidden="true"。返回的函数负责清理，调用后元素恢复成空的。
 * 动的只有 transform 和 opacity，切到后台浏览器会自己停；「减少动态效果」时全部停住。
 */
import './holiday.css'
import type { Art } from './art'
import type { HolidayKit } from './kits'
import { attachPile } from './pile'

export type HolidayPart = 'line' | 'air' | 'hat'
export interface HolidayOptions {
  /** 飘的多少，1 是正好 */
  amount?: number
  /** true = 飘在卡片前面；不写就飘在卡片后面 */
  over?: boolean
}
export interface HolidayPiece {
  /** 跨年零点那一下：旗子翻过去；飘的那一层再放一阵烟花和彩纸，最后写出 greeting */
  celebrate: () => void
  destroy: () => void
}

const calm = (): boolean => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const rand = (a: number, b: number): number => a + Math.random() * (b - a)
const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(Math.random() * list.length)]
const node = (cls: string, vars: Record<string, string> = {}, html = ''): HTMLElement => {
  const el = document.createElement('i')
  el.className = cls
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v)
  el.innerHTML = html
  return el
}

export function attachHoliday(el: HTMLElement, part: HolidayPart, kit: HolidayKit, options: HolidayOptions = {}): HolidayPiece {
  const cls = ['hd-fest', `hd-fest-${part}`]
  el.classList.add(...cls)
  const stop = part === 'line' ? line(el, kit) : part === 'air' ? air(el, kit, options.amount ?? 1, options.over ?? false) : hat(el, kit)
  return {
    celebrate: () => stop.celebrate?.(),
    destroy: () => {
      stop.destroy?.()
      el.replaceChildren()
      el.classList.remove(...cls)
    },
  }
}

interface Part { celebrate?: () => void; destroy?: () => void }

/** 宽度变了就重画 */
function onWidth(el: HTMLElement, draw: (w: number) => void): () => void {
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

function air(el: HTMLElement, kit: HolidayKit, amount: number, over: boolean): Part {
  const { arts, count, size, seconds, tumble, rise } = kit.air
  const timers = new Set<number>()
  const later = (ms: number, run: () => void): void => { const t = window.setTimeout(() => { timers.delete(t); run() }, ms); timers.add(t) }
  const still = calm()
  el.toggleAttribute('data-tumble', !!tumble)
  el.toggleAttribute('data-rise', !!rise)
  el.toggleAttribute('data-over', over)
  const bit = (a: Art, x: number, once: boolean): HTMLElement => {
    // 小的飘得慢、晃得小，看着远一些
    const k = Math.random(), s = size[0] + (size[1] - size[0]) * k /* 放大几倍 */, t = once ? rand(3.6, 6.4) : seconds[1] - (seconds[1] - seconds[0]) * (k * 0.7 + Math.random() * 0.3)
    const box = { width: `${(s * a.w).toFixed(1)}px`, height: `${(s * a.h).toFixed(1)}px` }
    const out = node('hd-fest-bit', { ...box, '--x': `${x.toFixed(0)}px`, '--t': `${t.toFixed(1)}s`, '--d': once ? `${rand(0, 2.6).toFixed(1)}s` : `${(-Math.random() * t).toFixed(1)}s` })
    out.append(node('', { ...box, '--w': `${rand(5, 9 + k * 13).toFixed(0)}px`, '--r': `${(rise ? rand(3, 8) : rand(20, 90)).toFixed(0)}deg`, '--u': `${rand(2.8, 5.2).toFixed(1)}s`, '--v': `${rand(2.2, 4.4).toFixed(1)}s` }, a.svg))
    return out
  }
  const setHeight = (): void => el.style.setProperty('--fest-h', `${el.clientHeight + 10}px`)
  const off = onWidth(el, (w) => {
    setHeight()
    const n = Math.round(count * amount * Math.min(1.6, w / 390))
    // 横着分成几格，每格一个，不会挤在一起
    for (const old of el.querySelectorAll('.hd-fest-bit')) old.remove()
    el.append(...Array.from({ length: n }, (_, i) => bit(arts[i % arts.length] ?? arts[0]!, ((((i * 7) % n) + Math.random()) / n) * w - 8, false)))
  })
  addEventListener('resize', setHeight)
  // 能堆东西的边：这一页的卡片、便利贴，还有底部导航
  const page = el.parentElement
  const find = function* (): Generator<readonly [HTMLElement, 'card' | 'nav']> {
    for (const c of page?.querySelectorAll<HTMLElement>(':scope > main :is(.hd-card, .hd-alert, .hd-note):not(.hd-dayview)') ?? []) yield [c, 'card']
    const nav = document.querySelector<HTMLElement>('.hd-nav')
    if (nav) yield [nav, 'nav']
  }
  const pile = kit.pile ? attachPile(el, find, kit.pile, still, amount) : null
  const colors = kit.fireworks ?? []
  const shoot = (x: number, y: number, s: number): void => { const c = pick(colors); if (c && !document.hidden) firework(el, c, x, y, s) }
  const loop = (): void => {
    shoot(el.clientWidth * rand(0.14, 0.86), el.clientHeight * (Math.random() < 0.6 ? rand(0.12, 0.26) : rand(0.3, 0.75)), rand(80, 130))
    later(rand(2400, 4200) / Math.max(0.5, amount), loop)
  }
  if (colors.length && !still) later(700, loop)
  // 往上升的：点一下空白处，从手指那里放飞一个。按到按钮、卡片不算，滑动也不算
  const sky = node('hd-fest hd-fest-air') // 放飞的画在卡片前面，看得见它飞走
  sky.dataset.front = ''
  sky.setAttribute('aria-hidden', 'true')
  let from: { x: number; y: number } | null = null
  const press = (e: PointerEvent): void => { from = { x: e.clientX, y: e.clientY } }
  const release = (e: PointerEvent): void => {
    const at = e.target, moved = !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8
    from = null
    if (moved || !(at instanceof Element) || !page?.contains(at) || at.closest('a, button, input, label, .hd-card, .hd-alert, .hd-note') || sky.childElementCount > 11) return
    const box = el.getBoundingClientRect(), a = pick(arts.filter((one) => one.w > 12)) ?? arts[0]!, s = rand(0.95, 1.25), w = a.w * s, h = a.h * s, x = e.clientX - box.left - w / 2, y = e.clientY - box.top - h * 0.8, far = y + h + 20, side = rand(-34, 34), sway = rand(5, 10)
    const one = node('hd-fest-loose', { left: '0', top: '0', width: `${w.toFixed(1)}px`, height: `${h.toFixed(1)}px` }, a.svg)
    sky.append(one)
    // 刚松手慢一点，再稳稳地升
    const frames = Array.from({ length: 13 }, (_, k): Keyframe => { const p = k / 12; return { transform: `translate(${(x + side * p + sway * Math.sin(p * 11)).toFixed(1)}px,${(y - far * p ** 1.3).toFixed(1)}px) rotate(${(5 * Math.cos(p * 11) * Math.min(1, p * 6)).toFixed(1)}deg)`, opacity: k ? 1 : 0.3 } })
    one.animate(frames, { duration: 2200 + far * 9, easing: 'linear' }).onfinish = () => one.remove()
  }
  if (rise && !still) {
    el.after(sky)
    document.addEventListener('pointerdown', press, { passive: true })
    document.addEventListener('pointerup', release, { passive: true })
  }
  let front: HTMLElement | null = null
  return {
    celebrate: () => {
      // 这一阵画在最前面，几秒就散，不挡点按
      front?.remove()
      const top = (front = document.createElement('div'))
      top.className = 'hd-fest hd-fest-air'
      top.dataset.front = ''
      top.toggleAttribute('data-tumble', !!tumble)
      top.setAttribute('aria-hidden', 'true')
      top.style.setProperty('--fest-h', `${el.clientHeight + 10}px`)
      el.after(top)
      const greet = (): void => { if (kit.greeting) top.append(node('hd-fest-greeting', {}, kit.greeting)) }
      if (still) { greet(); later(4000, () => top.remove()); return }
      const w = el.clientWidth, h = el.clientHeight, n = Math.round(w / 9)
      for (let i = 0; i < n; i++) { const b = bit(pick(arts) ?? arts[0]!, ((i + Math.random()) / n) * w - 8, true); b.style.animationIterationCount = '1'; b.style.animationFillMode = 'both'; top.append(b) }
      for (let i = 0; i < 11; i++) later(300 + i * rand(380, 460), () => firework(top, pick(colors) ?? 'currentColor', w * rand(0.12, 0.88), h * rand(0.12, 0.62), rand(110, 190)))
      later(5900, greet) // 最后一朵快散完时开始写
      later(12600, () => top.remove())
    },
    destroy: () => {
      pile?.destroy()
      off()
      removeEventListener('resize', setHeight)
      sky.remove()
      document.removeEventListener('pointerdown', press)
      document.removeEventListener('pointerup', release)
      for (const t of timers) clearTimeout(t)
      el.removeAttribute('data-tumble')
      el.removeAttribute('data-rise')
      el.removeAttribute('data-over')
      el.style.removeProperty('--fest-h')
      front?.remove()
    },
  }
}
