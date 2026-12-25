/**
 * 积雪：雪粒落到卡片、导航的上沿，一点一点堆高，堆满就不再长。由设计窗口维护，请不要修改数值。
 *
 * 省电的做法：不逐帧算。雪粒往下落交给浏览器（只动 transform），落到的那一下才改一次那条边的形状，
 * 一秒一两次，只重画那一小条。切到后台就停。
 */
const STEP = 4 // 每隔几 px 记一个高度
const START = 0.25 // 一打开就有的厚度，不从光秃秃开始
const FULL_MS = 90_000 // 大约多久堆满

const rand = (a: number, b: number): number => a + Math.random() * (b - a)
/** 过了多久就该有多厚，换页面以后接着算，不会重新开始 */
let born = 0
const level = (): number => Math.min(1, START + ((1 - START) * (performance.now() - born)) / FULL_MS)

interface Ledge {
  host: HTMLElement
  el: HTMLElement
  width: number
  /** 每一格现在多厚、最多多厚、那条边本身低下去多少 */
  now: Float32Array
  max: Float32Array
  /** 往下耷拉多少，盖住一点边框 */
  hang: Float32Array
  base: Float32Array
}

/** 手绘框的上沿不是平的：左上角有一段很扁的弧，右上角收得很快 */
function edge(host: HTMLElement, w: number, n: number): Float32Array {
  const out = new Float32Array(n)
  if (!host.matches('.hd-card, .hd-alert')) return out
  const h = host.offsetHeight, f = Math.min(1, w / 270, h / 270)
  const [lx, ly, rx, ry] = [255 * f, 15 * f, 15 * f, 225 * f]
  for (let i = 0; i < n; i++) {
    const x = Math.min(i * STEP, w)
    if (x < lx) out[i] = ly * (1 - Math.sqrt(Math.max(0, 1 - ((lx - x) / lx) ** 2)))
    if (x > w - rx) out[i] = Math.min(9, ry * (1 - Math.sqrt(Math.max(0, 1 - ((x - w + rx) / rx) ** 2))))
  }
  return out
}

type Point = readonly [number, number]
/** 过每两点的中间，画成一圈圆润的线 */
function round(p: readonly Point[]): string {
  const n = p.length, mid = (i: number): string => {
    const [a, b] = [p[i % n]!, p[(i + 1) % n]!]
    return `${((a[0] + b[0]) / 2).toFixed(1)} ${((a[1] + b[1]) / 2).toFixed(1)}`
  }
  let d = `M${mid(n - 1)}`
  for (let i = 0; i < n; i++) d += `Q${p[i]![0].toFixed(1)} ${p[i]![1].toFixed(1)} ${mid(i)}`
  return `${d}Z`
}

/** 有雪的地方一堆一堆分开画，没积到的地方露出原来的边框 */
function draw(l: Ledge): void {
  const { now, base, hang, width } = l
  let body = '', shade = ''
  for (let i = 0; i < now.length; i++) {
    if ((now[i] ?? 0) < 0.8) continue
    const top: Point[] = [], low: Point[] = [], first = i
    for (; i < now.length && (now[i] ?? 0) >= 0.8; i++) {
      const x = Math.min(i * STEP, width), h = now[i] ?? 0, y = base[i] ?? 0
      top.push([x, y - h])
      low.push([x, y + 1 + Math.min(hang[i] ?? 0, h * 0.75)])
    }
    if (i - first < 3) continue
    body += round([...top, ...low.reverse()])
    shade += low.slice(1, -1).map(([x, y], k) => `${k ? 'L' : 'M'}${x.toFixed(1)} ${(y - 2.2).toFixed(1)}`).join('')
  }
  const [fill, dim, rim] = l.el.querySelectorAll('path')
  fill?.setAttribute('d', body)
  dim?.setAttribute('d', shade)
  rim?.setAttribute('d', body)
}

/** 大大小小的雪堆挨着，有的地方空着；下沿再垂几处圆圆的边 */
function shape(l: Ledge, tall: number, full: number): void {
  const n = l.now.length, w = l.width
  const dome = (x: number, at: number, r: number): number => Math.sqrt(Math.max(0, 1 - ((x - at) / r) ** 2))
  const heaps: { x: number; r: number; h: number }[] = [], drips: { x: number; r: number; h: number }[] = []
  for (let x = rand(4, 22); x < w - 14; ) {
    const r = rand(13, 40), h = rand(0.4, 0.75) + (r > 28 ? 0.25 : 0)
    heaps.push({ x: Math.min(x + r, w - r * 0.75), r, h })
    x += r * rand(1.1, 1.6) + (Math.random() < full ? 0 : rand(16, 44))
  }
  for (let x = rand(6, 20); x < w; x += rand(15, 40)) drips.push({ x, r: rand(6, 11), h: rand(2.5, 6) })
  const k = level()
  for (let i = 0; i < n; i++) {
    const x = Math.min(i * STEP, w)
    // 右上角收得很陡，雪挂不住
    l.max[i] = x > w - 12 && l.base[i] ? 0 : tall * heaps.reduce((m, p) => Math.max(m, p.h * dome(x, p.x, p.r)), 0)
    l.hang[i] = drips.reduce((m, p) => Math.max(m, p.h * dome(x, p.x, p.r)), 1)
    l.now[i] = Math.max(0, (l.max[i] ?? 0) - (1 - k) * tall * 0.55)
  }
}

function build(host: HTMLElement, tall: number, full: number): Ledge | null {
  const width = host.offsetWidth
  if (width < 60) return null
  const el = document.createElement('i'), n = Math.ceil(width / STEP) + 1
  el.className = 'hd-fest hd-fest-pile'
  el.setAttribute('aria-hidden', 'true')
  el.innerHTML = `<svg width="${width}" height="1" fill="none" stroke-linecap="round" stroke-linejoin="round"><path fill="var(--fest-drift)"/><path stroke="var(--fest-shade)" stroke-width="2.4"/><path stroke="currentColor" stroke-width="1.6"/></svg>`
  const l: Ledge = { host, el, width, now: new Float32Array(n), max: new Float32Array(n), hang: new Float32Array(n), base: edge(host, width, n) }
  shape(l, tall, full)
  draw(l)
  host.append(el)
  return l
}

export interface SnowPile { destroy: () => void }
/**
 * sky 是飘雪的那一层，雪粒画在里面；find 找出现在页面上能积雪的边，后面两个数是最多积多厚（px）、铺得多满（0 到 1）。
 * grain 给一粒雪的样子。still = 减少动态效果：直接画好，不落雪粒。
 */
export function attachSnowPile(sky: HTMLElement, find: () => Iterable<readonly [HTMLElement, number, number]>, grain: string, still: boolean, amount: number): SnowPile {
  born ||= performance.now()
  const ledges = new Map<HTMLElement, Ledge>()
  /** 页面内容变了（多一张卡片、变宽了）就跟着增减 */
  const sync = (): void => {
    const seen = new Set<HTMLElement>()
    for (const [host, tall, full] of find()) {
      seen.add(host)
      const old = ledges.get(host)
      if (old && old.width === host.offsetWidth && old.el.isConnected) continue
      old?.el.remove()
      ledges.delete(host)
      const made = build(host, tall, full)
      if (made) ledges.set(host, made)
    }
    for (const [host, l] of ledges) if (!seen.has(host)) { l.el.remove(); ledges.delete(host) }
  }
  const land = (l: Ledge, i: number): void => {
    // 一粒摊开在旁边几格上，中间多、两边少，不超过这里最多的厚度；堆满了就不用重画
    let grew = false
    for (let k = -4; k <= 4; k++) {
      const j = i + k, max = l.max[j] ?? 0, old = l.now[j] ?? 0
      if (old >= max) continue
      l.now[j] = Math.min(max, old + 2 * Math.exp(-(k * k) / 5))
      grew = true
    }
    if (grew) draw(l)
  }
  const drop = (): void => {
    const box = sky.getBoundingClientRect()
    // 只往看得见的边上落，长的边机会多
    const open = [...ledges.values()].map((l) => ({ l, r: l.host.getBoundingClientRect() })).filter(({ r }) => r.top > box.top + 90 && r.top < box.bottom - 20)
    let left = Math.random() * open.reduce((sum, { r }) => sum + r.width, 0)
    const hit = open.find(({ r }) => (left -= r.width) < 0)
    if (!hit) return
    const { l, r } = hit, n = l.now.length
    // 试几个位置，挑还没堆满的
    let i = Math.floor(rand(3, n - 3))
    for (let t = 0; t < 4 && (l.now[i] ?? 0) >= (l.max[i] ?? 0) * 0.96; t++) i = Math.floor(rand(3, n - 3))
    const el = document.createElement('i'), size = rand(4, 7.5), x = r.left - box.left + i * STEP - size / 2, y = r.top - box.top + (l.base[i] ?? 0) - (l.now[i] ?? 0) - size * 0.6
    const from = Math.max(-10, y - rand(130, 260)), drift = rand(-16, 16)
    el.style.cssText = `left:0;top:0;width:${size.toFixed(1)}px;height:${size.toFixed(1)}px`
    el.innerHTML = grain
    sky.append(el)
    const at = (dx: number, p: number): string => `translate(${(x + dx).toFixed(1)}px,${(from + (y - from) * p).toFixed(1)}px)`
    const move = el.animate([{ transform: at(drift, 0), opacity: 0 }, { transform: at(drift * 0.1, 0.33), opacity: 1 }, { transform: at(drift * 0.45, 0.66), opacity: 1 }, { transform: at(0, 1), opacity: 1 }], { duration: (y - from) * 21, easing: 'linear' })
    const top = r.top
    move.onfinish = () => {
      el.remove()
      // 落的时候页面滚动了，就当它飘走了
      if (l.el.isConnected && Math.abs(l.host.getBoundingClientRect().top - top) < 3) land(l, i)
    }
  }
  sync()
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null
  if (sky.parentElement) resize?.observe(sky.parentElement)
  let timer = 0, turn = 0
  const loop = (): void => {
    if (!document.hidden) {
      if (turn++ % 4 === 0) sync()
      drop()
    }
    timer = window.setTimeout(loop, rand(330, 620) / Math.max(0.5, amount))
  }
  if (!still) timer = window.setTimeout(loop, 500)
  return {
    destroy: () => {
      clearTimeout(timer)
      resize?.disconnect()
      for (const l of ledges.values()) l.el.remove()
      ledges.clear()
    },
  }
}
