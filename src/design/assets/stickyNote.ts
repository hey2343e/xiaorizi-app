/**
 * 设置便利贴（docs/02 §8.2），由设计窗口维护，请不要修改数值。
 * 右下角卷起，能拉、能拨，松手弹回；拨够次数后，便利贴荡一下掉下来。
 * 卷角按「纸绕在一根圆柱上」算出来：接触线外的纸先沿圆柱弯上去，再平着翻回来，所以边是弯的，没有折痕。
 * 卷角、阴影、胶带和拨动的按钮都由这里加进 .hd-note，React 不用管；返回值就是清理函数。
 * 写了 data-flat 就是粘住：角平贴，贴一段胶带，不能拨。
 */
export interface StickyNoteOptions {
  /** 拨动按钮的读屏文字 */
  label?: string;
  /** 掉下来以后调用一次，参数是便利贴的高度（px），露出来的那一块要一样高 */
  onFall: (height: number) => void;
}

const SVG = 'http://www.w3.org/2000/svg';
const TIMES = 5; // 拨几次掉下来
type P = [number, number]
const REST: P = [40, 46]
const f = (n: number) => n.toFixed(1)
const line = (a: P[]) => a.map((p) => `L${f(p[0])} ${f(p[1])}`).join('')

let made = 0

export function attachStickyNote(note: HTMLElement, o: StickyNoteOptions): () => void {
  const body = note.querySelector<HTMLElement>('.hd-note__body')
  if (!body) return () => undefined
  const id = `hd-note-${++made}`
  const svg = <K extends keyof SVGElementTagNameMap>(tag: K, into: Element, set: Record<string, string | number> = {}) => {
    const e = document.createElementNS(SVG, tag)
    for (const [k, value] of Object.entries(set)) e.setAttribute(k, String(value))
    into.append(e)
    return e
  }
  // 垫在便利贴下面的一层：影子、卷角底下的暗处
  const low = svg('svg', note, { 'aria-hidden': 'true' })
  const shade = [15, 12, 9, 6, 3].map((w) => svg('path', low, { class: 'hd-note__shade', 'stroke-width': w }))
  const under = svg('path', low, { class: 'hd-note__under', fill: `url(#${id}-under)` })
  note.prepend(low)
  // 盖在便利贴上面的一层：明暗、边线、翻过来的背面
  const high = svg('svg', note, { 'aria-hidden': 'true' })
  const defs = svg('defs', high)
  const gradient = (name: string, stops: string[]) => {
    const g = svg('linearGradient', defs, { id: `${id}-${name}`, gradientUnits: 'userSpaceOnUse' })
    for (const stop of stops) svg('stop', g, { offset: stop.slice(0, stop.indexOf(' ')) }).style.cssText = stop.slice(stop.indexOf(' ') + 1)
    return g
  }
  const bendLight = gradient('bend', ['0 stop-color:#fff;stop-opacity:0', '.45 stop-color:#fff;stop-opacity:var(--hd-note-gloss)', '1 stop-color:#1F1D1A;stop-opacity:.2'])
  const flapLight = gradient('flap', ['0 stop-color:var(--hd-note-deep)', '.55 stop-color:var(--hd-note-lit)', '1 stop-color:var(--hd-note-back)'])
  const underLight = gradient('under', ['0 stop-color:#1F1D1A;stop-opacity:.34', '1 stop-color:#1F1D1A;stop-opacity:.04'])
  const bend = svg('path', high, { class: 'hd-note__bend', fill: `url(#${id}-bend)` })
  const edge = svg('path', high, { class: 'hd-note__edge' })
  const cast = [14, 11, 8, 5, 2].map((w) => svg('path', high, { class: 'hd-note__cast', 'stroke-width': w }))
  const flap = svg('path', high, { class: 'hd-note__flap', fill: `url(#${id}-flap)` })
  const tape = document.createElement('span')
  tape.className = 'hd-note__tape'
  tape.setAttribute('aria-hidden', 'true')
  const grip = document.createElement('button')
  grip.type = 'button'
  grip.className = 'hd-note__grip'
  grip.setAttribute('aria-label', o.label ?? '拨一下便利贴的角')
  note.append(tape, grip)

  const still = matchMedia('(prefers-reduced-motion: reduce)')
  let W = 0, H = 0, raf = 0, last = 0, count = 0, far = 0, moved = false
  let p: P = [...REST], v: P = [0, 0], want: P | null = null // p：纸角离原位多远（往左、往上）
  let tilt = 0, vt = 0, fall: null | { free: boolean; x: number; y: number; vy: number; t: number } = null
  let from: { x: number; y: number; p: P } | null = null
  const loose = () => Math.min(1, count / TIMES)
  const flat = () => note.dataset.flat !== undefined // 粘住了：角平贴，不能拨
  const rest = (): P => { if (flat()) return [0, 0]; const k = 1 + loose() * .55; return [REST[0] * k, REST[1] * k] }

  const draw = () => {
    if (!W || !H) return
    const L = Math.max(.02, Math.hypot(p[0], p[1]))
    let a = Math.atan2(Math.max(p[1], .1), Math.max(p[0], .1))
    a = Math.min(1.33, Math.max(.24, a))
    const nx = Math.cos(a), ny = Math.sin(a), r = Math.min(24, 9 + L * .1), lim = Math.min(W * .88 * nx, H * .74 * ny)
    // s：接触线到纸角有多少纸。翻过去以后纸角退了 2s − πr
    let s = L > Math.PI * r ? (L + Math.PI * r) / 2 : 0
    if (!s) { s = r; for (let i = 0; i < 12; i++) s -= (s - r * Math.sin(s / r) - L) / Math.max(.15, 1 - Math.cos(s / r)); s = Math.min(Math.PI * r, Math.max(1, s)) }
    if (s > lim * .6) s = lim * .6 + lim * .4 * (1 - Math.exp(-(s - lim * .6) / (lim * .4)))
    const bendX = (u: number) => (u <= 0 ? u : u < Math.PI * r ? r * Math.sin(u / r) : Math.PI * r - u)
    // 纸上离纸角 (dx, dy) 的点，弯起来以后在哪里
    const at = (dx: number, dy: number): P => { const u = s - dx * nx - dy * ny, m = bendX(u) - u; return [W - dx + m * nx, H - dy + m * ny] }
    const half = Math.min(s, Math.PI * r / 2), A = s / nx, B = s / ny, N = 14
    const run = (len: number, bottom: boolean, u0: number, u1: number) => Array.from({ length: N + 1 }, (_, i): P => { const d = (s - (u0 + (u1 - u0) * i / N)) / s * len; return bottom ? at(d, 0) : at(0, d) })
    const r1 = run(B, false, 0, half), b1 = run(A, true, half, 0), top = r1[N]!, low = b1[0]!
    const bow = 3 + r * .12, mid: P = [(top[0] + low[0]) / 2 + nx * bow, (top[1] + low[1]) / 2 + ny * bow]
    const fold = `Q${f(mid[0])} ${f(mid[1])} ${f(low[0])} ${f(low[1])}`
    const front = `M2 3Q${f(W * .4)} 0 ${f(W - 2)} 2Q${f(W + 1)} ${f((H - B) * .5)} ${f(W)} ${f(H - B)}${line(r1)}${fold}${line(b1)}Q${f((W - A) * .45)} ${f(H + 1.5)} 3 ${f(H - 1)}Q0 ${f(H * .5)} 2 3Z`
    body.style.clipPath = `path('${front}')`
    edge.setAttribute('d', front); shade.forEach((e) => e.setAttribute('d', front))
    bend.setAttribute('d', `M${f(W)} ${f(H - B - 24)}${line(r1)}${fold}${line(b1)}L${f(W - A - 24)} ${f(H)}Z`)
    under.setAttribute('d', `M${f(W)} ${f(H - B)}L${f(W + 1)} ${f(H + 1)}L${f(W - A)} ${f(H)}Z`)
    const back = s > half + .5 ? `M${f(top[0])} ${f(top[1])}${line(run(B, false, half, s))}${line(run(A, true, s, half))}Q${f(mid[0])} ${f(mid[1])} ${f(top[0])} ${f(top[1])}Z` : ''
    flap.setAttribute('d', back); cast.forEach((e) => e.setAttribute('d', back))
    // 明暗都沿着卷的方向走：卷起的脊上亮，两边暗
    const c0: P = [W - s * nx, H - s * ny], g = (e: Element, x0: number, x1: number) => { e.setAttribute('x1', f(c0[0] + x0 * nx)); e.setAttribute('y1', f(c0[1] + x0 * ny)); e.setAttribute('x2', f(c0[0] + x1 * nx)); e.setAttribute('y2', f(c0[1] + x1 * ny)) }
    g(bendLight, -r * 1.2, r + 2); g(flapLight, r + 2, Math.min(r * .2, bendX(s))); g(underLight, r, r + Math.max(4, (s - r) * .8))
    const tip = at(0, 0)
    grip.style.transform = `translate(${f(Math.min(W - 60, Math.max(-10, tip[0] - 26)))}px,${f(Math.min(H - 60, tip[1] - 26))}px)`
    note.style.transform = `translate(${f(fall?.x ?? 0)}px,${f(fall?.y ?? 0)}px) rotate(${tilt.toFixed(2)}deg)`
  }

  const step = (now: number) => {
    const all = Math.min(.05, (now - last) / 1000 || .016); last = now
    let busy = false
    for (let i = 0; i < 4; i++) {
      const dt = all / 4, to = want ?? rest(), k = want ? 620 : 150, c = want ? 42 : flat() ? 21 : 7.5
      for (const j of [0, 1] as const) { v[j] += ((to[j] - p[j]) * k - v[j] * c) * dt; p[j] += v[j] * dt }
      if (fall) {
        fall.t += dt
        if (!fall.free) { vt += (190 * Math.cos(tilt * Math.PI / 180) - vt * 1.6) * dt; if (tilt > 30) { fall.free = true } }
        else { vt -= vt * 1.9 * dt; fall.vy += (900 - fall.vy * 1.15) * dt; fall.y += fall.vy * dt; fall.x += (90 + Math.cos(fall.t * 5) * 60) * dt }
        tilt += vt * dt; busy = true
      } else {
        const lean = loose() * 3.4 + (want ? Math.max(-1.4, Math.min(1.4, (p[1] - p[0] - 6) / W * 5)) : 0)
        vt += ((lean - tilt) * 110 - vt * 8) * dt; tilt += vt * dt
      }
    }
    const to = want ?? rest()
    busy ||= !!want || Math.hypot(v[0], v[1]) > 2 || Math.hypot(to[0] - p[0], to[1] - p[1]) > .3 || Math.abs(vt) > .05
    draw()
    if (fall && note.getBoundingClientRect().top > innerHeight - 84) { raf = 0; o.onFall(H); return }
    raf = busy ? requestAnimationFrame(step) : 0
  }
  const go = () => { if (still.matches) { v = [0, 0]; vt = 0; p = want ? [...want] : rest(); tilt = loose() * 3.4; draw(); return } if (!raf) { last = performance.now(); raf = requestAnimationFrame(step) } }

  const pulled = () => {
    count++
    try { navigator.vibrate?.(8) } catch { /* iPhone 没有震动 */ }
    if (count >= TIMES) { if (still.matches) { o.onFall(H); return } fall = { free: false, x: 0, y: 0, vy: 0, t: 0 }; note.dataset.falling = '' }
    go()
  }
  const flick = () => { if (fall) return; v = [v[0] + 760, v[1] + 900]; pulled() }
  const down = (e: PointerEvent) => { if (fall || from) return; grip.setPointerCapture(e.pointerId); from = { x: e.clientX, y: e.clientY, p: [...p] }; far = 0; moved = false; note.dataset.held = '' }
  const move = (e: PointerEvent) => {
    if (!from) return
    const dx = from.x - e.clientX, dy = from.y - e.clientY
    if (Math.hypot(dx, dy) > 6) moved = true
    if (!moved) return
    want = [Math.max(0, from.p[0] + dx), Math.max(0, from.p[1] + dy)]; far = Math.max(far, Math.hypot(dx, dy)); go()
  }
  const up = () => { if (!from) return; from = null; want = null; delete note.dataset.held; if (moved && far > 28) pulled(); else go() }
  const click = () => { if (moved) { moved = false; return } flick() }
  grip.addEventListener('pointerdown', down); grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up); grip.addEventListener('click', click)
  const stuck = new MutationObserver(() => { count = 0; from = want = null; go() })
  stuck.observe(note, { attributeFilter: ['data-flat'] })
  if (flat()) p = [0, 0]
  const size = new ResizeObserver(() => { W = note.offsetWidth; H = note.offsetHeight; draw() })
  size.observe(note)
  return () => {
    cancelAnimationFrame(raf); size.disconnect(); stuck.disconnect()
    low.remove(); high.remove(); tape.remove(); grip.remove()
    note.style.removeProperty('transform'); body.style.removeProperty('clip-path')
    delete note.dataset.falling; delete note.dataset.held
  }
}
