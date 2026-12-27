/**
 * 堆在卡片、便利贴、导航上沿的东西：落一个多一个，堆满就不再落；手指划过会拨飞，过一会儿再落回来。
 * 由设计窗口维护，请不要修改数值。圣诞是连成片的雪，别的节日是一个一个的小东西，见 kits.ts 的 pile。
 *
 * 省电的做法：不逐帧算。往下落、拨飞都交给浏览器（只动 transform 和 opacity），落到、拨到的那一下才改一次，
 * 只重画那一小条。切到后台就停，回来接着落。
 * 切走就清空，切回来、多出一张卡片，都从光秃秃开始一个一个落，不会突然冒出一堆。
 * 不挡操作：堆着的东西点不到，只是听着手指经过哪里，点按、滑动、翻页都照常
 * （日历页例外：从导航上沿那一窄条横着划，只拨东西、不翻月，见 holiday.css）。
 */
import type { Art } from './art'
import { snowChip } from './figures'
import { frontLayer, rand } from './effect'
import type { Effect } from './effect'

/** snow 是连成片的雪，card、nav 是最多多厚（px）；bits 是一个一个的小东西，size 是放大几倍 */
export type PileKind = { snow: Art; card: number; nav: number } | { bits: readonly Art[]; size: number }

const STEP = 4 // 雪每隔几 px 记一个高度
const STILL = 0.25 // 减少动态效果时不落，直接画好这么多；平时从 0 开始
const REACH = 17 // 手指一下能碰到多宽（px，半径）
const BITS_TALL = { card: 21, nav: 27 } // 小东西最多堆多高（px）

/** 上沿紧挨着的小标题占了哪几段（从左边算的 px），东西别压在字上 */
function words(host: HTMLElement): [number, number][] {
  // 卡片外面可能还包着一层，往外找
  let at: Element | null = host
  while (at && !at.previousElementSibling && !at.matches('main')) at = at.parentElement
  const before = at?.matches('main') ? null : at?.previousElementSibling, box = host.getBoundingClientRect(), out: [number, number][] = []
  if (!before) return out
  const texts = document.createTreeWalker(before, NodeFilter.SHOW_TEXT), range = document.createRange()
  while (texts.nextNode()) {
    range.selectNode(texts.currentNode)
    for (const r of range.getClientRects()) if (r.width && box.top - r.bottom < 14) out.push([r.left - box.left, r.right - box.left])
  }
  return out
}

/** 一个小东西：中心在哪（从这条边的左上角算）、多大、歪多少度 */
interface Bit { art: Art; x: number; y: number; w: number; h: number; turn: number }
/** 能堆东西的一条边 */
interface Ledge {
  host: HTMLElement
  el: HTMLElement
  width: number
  tall: number
  /** 还差多少才满，0 是满了 */
  lack: () => number
  /** 下一个落在哪；land 是落到以后叫的 */
  next: () => (Bit & { land: () => void }) | null
  /** 手指经过 x，dir 是往哪边（-1、0、1）；返回被拨飞的 */
  sweep: (x: number, dir: number) => Bit[]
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

interface Snow {
  el: HTMLElement
  width: number
  /** 每一格现在多厚、最多多厚 */
  now: Float32Array
  max: Float32Array
  /** 往下耷拉多少，盖住一点边框 */
  hang: Float32Array
  /** 那条边本身低下去多少 */
  base: Float32Array
}

/** 有雪的地方一堆一堆分开画，没积到的地方露出原来的边框 */
function draw(l: Snow): void {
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
function shape(l: Snow, tall: number, full: number, begin: number): void {
  const n = l.now.length, w = l.width
  const dome = (x: number, at: number, r: number): number => Math.sqrt(Math.max(0, 1 - ((x - at) / r) ** 2))
  const heaps: { x: number; r: number; h: number }[] = [], drips: { x: number; r: number; h: number }[] = []
  for (let x = rand(4, 22); x < w - 14; ) {
    const r = rand(13, 40), h = rand(0.4, 0.75) + (r > 28 ? 0.25 : 0)
    heaps.push({ x: Math.min(x + r, w - r * 0.75), r, h })
    x += r * rand(1.1, 1.6) + (Math.random() < full ? 0 : rand(16, 44))
  }
  for (let x = rand(6, 20); x < w; x += rand(15, 40)) drips.push({ x, r: rand(6, 11), h: rand(2.5, 6) })
  for (let i = 0; i < n; i++) {
    const x = Math.min(i * STEP, w)
    // 右上角收得很陡，雪挂不住
    l.max[i] = x > w - 12 && l.base[i] ? 0 : tall * heaps.reduce((m, p) => Math.max(m, p.h * dome(x, p.x, p.r)), 0)
    l.hang[i] = drips.reduce((m, p) => Math.max(m, p.h * dome(x, p.x, p.r)), 1)
    l.now[i] = begin ? Math.max(0, (l.max[i] ?? 0) - (1 - begin) * tall * 0.55) : 0
  }
}

function snowLedge(host: HTMLElement, el: HTMLElement, width: number, tall: number, full: number, begin: number, grain: Art): Ledge {
  const n = Math.ceil(width / STEP) + 1
  el.innerHTML = `<svg width="${width}" height="1" fill="none" stroke-linecap="round" stroke-linejoin="round"><path fill="var(--fest-drift)"/><path stroke="var(--fest-shade)" stroke-width="2.4"/><path stroke="currentColor" stroke-width="1.6"/></svg>`
  const l: Snow = { el, width, now: new Float32Array(n), max: new Float32Array(n), hang: new Float32Array(n), base: edge(host, width, n) }
  shape(l, tall, full, begin)
  // 小标题下面的雪薄一点
  for (const [a, b] of words(host)) for (let i = Math.max(0, Math.floor(a / STEP)); i <= b / STEP; i++) { l.max[i] = Math.min(l.max[i] ?? 0, 7); l.now[i] = Math.min(l.now[i] ?? 0, 7) }
  draw(l)
  const at = (list: Float32Array, i: number): number => list[i] ?? 0
  const lack = (): number => l.max.reduce((sum, m, i) => sum + Math.max(0, m - at(l.now, i) - 0.5), 0)
  return {
    host, el, width, tall, lack,
    next: () => {
      // 越缺的地方越容易落
      let left = Math.random() * lack(), i = 0
      while (i < n - 1 && (left -= Math.max(0, at(l.max, i) - at(l.now, i) - 0.5)) > 0) i++
      const size = rand(4, 7.5)
      return {
        art: grain, x: i * STEP, y: at(l.base, i) - at(l.now, i) - size * 0.1, w: size, h: size, turn: 0,
        land: () => {
          // 一粒摊开在旁边几格上，中间多、两边少，不超过这里最多的厚度
          for (let k = -4; k <= 4; k++) {
            const j = i + k
            if (at(l.now, j) < at(l.max, j)) l.now[j] = Math.min(at(l.max, j), at(l.now, j) + 2 * Math.exp(-(k * k) / 5))
          }
          draw(l)
        },
      }
    },
    sweep: (x, dir) => {
      const out: Bit[] = []
      let gone = 0
      for (let i = Math.max(0, Math.ceil((x - REACH) / STEP)); i < n && i * STEP <= x + REACH; i++) {
        const h = at(l.now, i), keep = h * Math.min(1, (Math.abs(i * STEP - x) / REACH) ** 3)
        if (h - keep < 0.6) continue
        gone += h - keep
        l.now[i] = keep
        if (Math.random() < (h - keep) / 9) { const s = rand(4.5, 10); out.push({ art: snowChip, x: i * STEP, y: at(l.base, i) - h * rand(0.3, 1), w: s, h: s, turn: rand(-90, 90) }) }
      }
      if (!gone) return out
      // 有一小半被推到前面，堆成一小撮
      for (let k = 0; dir && k < 5; k++) {
        const j = Math.round((x + dir * REACH) / STEP) + dir * k
        if (at(l.max, j)) l.now[j] = Math.min(tall * 1.25, at(l.now, j) + (gone * 0.35 * Math.sin(((k + 1) / 6) * Math.PI)) / 3.7)
      }
      draw(l)
      return out
    },
  }
}

/** 一个一个的小东西：挨着排成几小堆，上面再叠一两层 */
function bitsLedge(host: HTMLElement, el: HTMLElement, width: number, tall: number, full: number, begin: number, kind: { bits: readonly Art[]; size: number }): Ledge {
  const base = edge(host, width, Math.ceil(width / STEP) + 1), low = (x: number): number => base[Math.round(x / STEP)] ?? 0
  type Slot = Bit & { row: number; under: Slot[]; node: HTMLElement | null; coming: boolean }
  const slots: Slot[] = [], text = words(host)
  let last: Art | undefined
  const add = (x: number, under: Slot[]): Slot | null => {
    let art = kind.bits[Math.floor(Math.random() * kind.bits.length)]!
    if (art === last) art = kind.bits[Math.floor(Math.random() * kind.bits.length)]! // 少一些连着一样的
    last = art
    const s = kind.size * rand(0.88, 1.1), w = art.w * s, h = art.h * s
    const foot = under.length ? Math.max(...under.map((u) => u.y - u.h * 0.16)) : low(x) + 2.5
    if (under.length && h - foot > tall) return null
    const lean = art.fall === 'heavy' ? 7 : art.fall === 'light' ? 13 : 24
    const slot: Slot = { art, x, y: foot - h / 2, w, h, turn: rand(-lean, lean), row: under.length ? (under[0]?.row ?? 0) + 1 : 0, under, node: null, coming: false }
    slots.push(slot)
    return slot
  }
  for (let x = rand(12, 26); x < width - 18; ) {
    const hit = text.find(([a, b]) => x > a - 14 && x < b + 12)
    if (hit) { x = hit[1] + 12; continue }
    let row: Slot[] = []
    for (let left = Math.round(rand(2, 5) + (full > 0.7 ? 3 : 0)); left > 0 && x < width - 18 && !text.some(([a, b]) => x > a - 14 && x < b + 12); left--) {
      const s = add(x, [])
      if (s) { row.push(s); x += s.w * rand(0.82, 0.98) }
    }
    while (row.length > 1) {
      const above: Slot[] = []
      for (let i = 1; i < row.length; i++) {
        const [a, b] = [row[i - 1]!, row[i]!], s = Math.random() < 0.72 ? add((a.x + b.x) / 2, [a, b]) : null
        if (s) above.push(s)
      }
      row = above.filter((s, i) => !i || s.x - above[i - 1]!.x < s.w * 1.3)
      if (row.length !== above.length) break
    }
    x += rand(12, 30) + (Math.random() < full ? 0 : rand(20, 56))
  }
  const show = (s: Slot): void => {
    s.coming = false
    if (s.node) return
    s.node = document.createElement('i')
    place(s.node, s)
    s.node.style.transform = put(s.x - s.w / 2, s.y - s.h / 2, s.turn)
    el.append(s.node)
  }
  const ready = (s: Slot): boolean => !s.node && !s.coming && s.under.every((u) => u.node)
  // 先有下面的，再有上面的
  for (const s of [...slots].sort((a, b) => a.row - b.row || Math.random() - 0.5).slice(0, Math.round(begin * slots.length))) if (ready(s)) show(s)
  return {
    host, el, width, tall,
    lack: () => slots.filter(ready).length * 40,
    next: () => {
      const open = slots.filter(ready), s = open[Math.floor(Math.random() * open.length)]
      if (!s) return null
      s.coming = true
      return { ...s, land: () => { if (s.under.every((u) => u.node)) show(s); else s.coming = false } }
    },
    sweep: (x) => {
      const out: Bit[] = []
      for (const s of slots) {
        // 下面的没了，上面的也跟着飞
        if (!s.node || (Math.abs(s.x - x) > REACH * 0.8 + s.w * 0.2 && s.under.every((u) => u.node))) continue
        s.node.remove()
        s.node = null
        out.push(s)
      }
      return out
    },
  }
}

const put = (x: number, y: number, turn: number): string => `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${turn.toFixed(0)}deg)`
/** 落下来的两种样子，见 art.ts 的 fall。x、y 是最后停的地方，from 是从多高开始 */
const FALL: Record<NonNullable<Art['fall']>, (x: number, from: number, y: number, turn: number) => { frames: Keyframe[]; ms: number }> = {
  heavy: (x, from, y, turn) => {
    const tip = Math.random() < 0.5 ? 9 : -9, hop = rand(4, 6.5)
    return {
      ms: 520 + (y - from) * 2.2,
      frames: [
        { transform: put(x, from, turn - tip), opacity: 0, easing: 'cubic-bezier(.45, 0, .9, .6)' },
        { transform: put(x, from + (y - from) * 0.12, turn - tip), opacity: 1, offset: 0.2, easing: 'cubic-bezier(.5, .25, .9, .75)' },
        { transform: put(x, y, turn), offset: 0.62, easing: 'cubic-bezier(.2, .6, .5, 1)' },
        { transform: put(x, y - hop, turn + tip), offset: 0.74, easing: 'cubic-bezier(.5, 0, .8, .4)' },
        { transform: put(x, y, turn - tip * 0.3), offset: 0.86, easing: 'ease-out' },
        { transform: put(x, y - hop * 0.25, turn - tip * 0.3), offset: 0.92, easing: 'ease-in' },
        { transform: put(x, y, turn), opacity: 1 },
      ],
    }
  },
  light: (x, from, y, turn) => {
    // 像荡秋千：到两头慢下来、翘起来，中间快、往下沉
    const half = Math.round((y - from) / 55) + 1, wide = rand(13, 20) * (Math.random() < 0.5 ? 1 : -1), steps = half * 4
    return {
      ms: half * rand(620, 760),
      frames: Array.from({ length: steps + 1 }, (_, i): Keyframe => {
        const p = i / steps, a = Math.PI * half * p, calm = 1 - p ** 3, side = Math.cos(a)
        return { transform: put(x + wide * side * calm, y - (y - from) * (1 - p) - Math.abs(side) * 5 * calm, turn * p - Math.sign(wide) * side * 26 * calm), opacity: Math.min(1, p * 6) }
      }),
    }
  },
}
function place(el: HTMLElement, b: Bit): void {
  el.style.cssText = `left:0;top:0;width:${b.w.toFixed(1)}px;height:${b.h.toFixed(1)}px`
  el.innerHTML = b.art.svg
}

function build(host: HTMLElement, where: 'card' | 'nav', kind: PileKind, begin: number): Ledge | null {
  const width = host.offsetWidth
  if (width < 60) return null
  const el = document.createElement('i'), full = where === 'nav' ? 0.85 : 0.5
  el.className = 'hd-fest hd-fest-pile'
  el.setAttribute('aria-hidden', 'true')
  const l = 'snow' in kind ? snowLedge(host, el, width, kind[where], full, begin, kind.snow) : bitsLedge(host, el, width, BITS_TALL[where], full, begin, kind)
  host.append(el)
  return l
}

export const pile = (kind: PileKind): Effect => ({
  kind: 'pile',
  start: ({ sky, page, speed, still }) => ({ destroy: attachPile(sky, page, kind, speed, still) }),
})

/** 能堆东西的边：这一页的卡片、便利贴，还有底部导航 */
function* find(page: HTMLElement | null): Generator<readonly [HTMLElement, 'card' | 'nav']> {
  for (const c of page?.querySelectorAll<HTMLElement>(':scope > main :is(.hd-card, .hd-alert, .hd-note):not(.hd-dayview)') ?? []) yield [c, 'card']
  const nav = document.querySelector<HTMLElement>('.hd-nav')
  if (nav) yield [nav, 'nav']
}

/** sky 是飘东西的那一层，往下落的画在里面。still = 减少动态效果：直接画好，不落、也不能拨。返回清理的函数 */
function attachPile(sky: HTMLElement, page: HTMLElement | null, kind: PileKind, speed: number, still: boolean): () => void {
  const ledges = new Map<HTMLElement, Ledge>()
  /** 正在往下落的 */
  const falling = new Set<HTMLElement>()
  const clear = (): void => {
    for (const l of ledges.values()) l.el.remove()
    ledges.clear()
    for (const el of falling) el.remove()
    falling.clear()
  }
  let shown = location.pathname
  /** 页面内容变了（多一张卡片、变宽了）就跟着增减 */
  const sync = (): void => {
    // 底部导航切页面时外框不重新挂，这里自己认：换了一页就全部清空
    if (shown !== location.pathname) { shown = location.pathname; clear() }
    const seen = new Set<HTMLElement>()
    for (const [host, where] of find(page)) {
      seen.add(host)
      const old = ledges.get(host)
      if (old && old.width === host.offsetWidth && old.el.isConnected) continue
      old?.el.remove()
      ledges.delete(host)
      const made = build(host, where, kind, still ? STILL : 0)
      if (made) ledges.set(host, made)
    }
    for (const [host, l] of ledges) if (!seen.has(host)) { l.el.remove(); ledges.delete(host) }
  }

  /* ---------- 落 ---------- */
  const drop = (): void => {
    const box = sky.getBoundingClientRect()
    // 只往看得见的边上落，缺得多的先落
    const open = [...ledges.values()].map((l) => ({ l, r: l.host.getBoundingClientRect(), lack: l.lack() })).filter(({ r, lack }) => lack > 0 && r.top > box.top + 90 && r.top < box.bottom - 20)
    let left = Math.random() * open.reduce((sum, { lack }) => sum + lack, 0)
    const hit = open.find(({ lack }) => (left -= lack) < 0), b = hit?.l.next()
    if (!hit || !b) return
    const { r } = hit, x = r.left - box.left + b.x - b.w / 2, y = r.top - box.top + b.y - b.h / 2
    const from = Math.max(-20, y - rand(130, 260)), drift = rand(-16, 16), spin = b.turn && rand(-90, 90)
    const el = document.createElement('i')
    el.className = 'hd-fest hd-fest-loose'
    place(el, b)
    sky.append(el)
    falling.add(el)
    const at = (dx: number, p: number): string => put(x + dx, from + (y - from) * p, b.turn + spin * (1 - p))
    const { frames, ms } = b.art.fall ? FALL[b.art.fall](x, from, y, b.turn) : { frames: [{ transform: at(drift, 0), opacity: 0 }, { transform: at(drift * 0.1, 0.33), opacity: 1 }, { transform: at(drift * 0.45, 0.66), opacity: 1 }, { transform: at(0, 1), opacity: 1 }], ms: (y - from) * (b.turn ? 11 : 21) }
    const move = el.animate(frames, { duration: ms, easing: 'linear' })
    move.onfinish = () => { if (!falling.delete(el)) return; el.remove(); b.land() }
  }

  /* ---------- 拨 ---------- */
  const front = still ? null : frontLayer(sky)
  /** 顺着手指的方向抛出去，再落下来 */
  const fly = (b: Bit, x: number, y: number, push: number): void => {
    if (!front || front.childElementCount > 60) return
    const el = document.createElement('i')
    el.className = 'hd-fest-loose'
    place(el, b)
    front.append(el)
    const vx = push * rand(0.5, 1.1) + rand(-70, 70), vy = -rand(130, 300), spin = b.turn && rand(-260, 260), time = rand(0.75, 1.05)
    const frames = Array.from({ length: 9 }, (_, k): Keyframe => { const t = (k / 8) * time; return { transform: put(x + vx * t, y + vy * t + 480 * t * t, b.turn + spin * t), opacity: k < 6 ? 1 : (8 - k) / 3 } })
    el.animate(frames, { duration: time * 1000, easing: 'linear', fill: 'forwards' }).onfinish = () => el.remove()
  }
  let path: { x: number; y: number }[] = [], last: { x: number; y: number; at: number } | null = null, frame = 0
  const brush = (): void => {
    frame = 0
    const points = path, box = sky.getBoundingClientRect()
    path = []
    const near = [...ledges.values()].map((l) => ({ l, r: l.host.getBoundingClientRect() }))
    let prev = points[0]
    for (const p of points) {
      // 划得快的时候，中间漏掉的也补上
      const dx = p.x - prev!.x, dy = p.y - prev!.y, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8)), dir = Math.abs(dx) < 1 ? 0 : Math.sign(dx), push = Math.max(-260, Math.min(260, dx * 14))
      for (let k = 1; k <= n; k++) {
        const x = prev!.x + (dx * k) / n, y = prev!.y + (dy * k) / n
        for (const { l, r } of near) {
          if (y < r.top - l.tall - 8 || y > r.top + 11 || x < r.left - REACH || x > r.right + REACH) continue
          for (const b of l.sweep(x - r.left, dir)) fly(b, r.left - box.left + b.x - b.w / 2, r.top - box.top + b.y - b.h / 2, push)
        }
      }
      prev = p
    }
  }
  const touch = (target: EventTarget | null, x: number, y: number, fresh: boolean): void => {
    // 弹窗盖着的时候，下面的不动
    if (!(target instanceof Element) || !(page?.contains(target) || target.closest('.hd-nav'))) { last = null; return }
    const at = performance.now()
    if (!path.length) path.push(last && !fresh && at - last.at < 150 ? { x: last.x, y: last.y } : { x, y })
    path.push({ x, y })
    last = { x, y, at }
    frame ||= requestAnimationFrame(brush)
  }
  const finger = (e: TouchEvent): void => { const t = e.changedTouches[0]; if (t) touch(t.target, t.clientX, t.clientY, e.type === 'touchstart') }
  const mouse = (e: PointerEvent): void => { if (e.pointerType === 'mouse') touch(e.target, e.clientX, e.clientY, false) }

  sync()
  const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null
  if (page) resize?.observe(page)
  // 卡片一出来，赶在画到屏幕上之前就接上，不等下一轮
  let soon = 0
  const watch = new MutationObserver((list) => {
    if (list.some(({ target }) => !(target instanceof Element && target.closest('.hd-fest, .hd-leaf, .hd-pages[data-moving]')))) soon ||= requestAnimationFrame(() => { soon = 0; sync() })
  })
  if (page) watch.observe(page, { childList: true, subtree: true })
  let timer = 0, turn = 0
  const loop = (): void => {
    if (!document.hidden) {
      if (turn++ % 4 === 0) sync()
      drop()
    }
    timer = window.setTimeout(loop, rand(330, 620) / speed)
  }
  if (!still) {
    timer = window.setTimeout(loop, 500)
    document.addEventListener('touchstart', finger, { passive: true })
    document.addEventListener('touchmove', finger, { passive: true })
    document.addEventListener('pointermove', mouse, { passive: true })
  }
  return () => {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    cancelAnimationFrame(soon)
    watch.disconnect()
    document.removeEventListener('touchstart', finger)
    document.removeEventListener('touchmove', finger)
    document.removeEventListener('pointermove', mouse)
    resize?.disconnect()
    front?.remove()
    clear()
  }
}
