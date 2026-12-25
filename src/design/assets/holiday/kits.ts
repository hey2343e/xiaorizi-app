/**
 * 每个节日一套，互不相干：换样子只改那一套，加节日就照着加一套，别处不用动。
 * 由设计窗口维护，请不要修改数值。哪天用哪一套由程序决定，见 README。
 */
import type { Art } from './art'
import { BLUE, GOLD, GREEN, ORANGE, PINK, RED, WHITE, art, bulb, candy, cane, flag, flake, fu, gift, gingerbread, happyYear, lantern, osmanthus, paper, plum, ribbon, scatter, snowDot, speck, star, stocking } from './art'

/** 挂在线上的一件：lit 是一明一暗的那一层，back 是翻过来的那一面 */
export interface Hang { art: Art; lit?: Art; back?: Art }
export interface HolidayKit {
  /** 顶上一串：middle 从正中间往两边排，屏幕宽就在两头补 more */
  line: { gap: number; middle: readonly Hang[]; more: readonly Hang[]; arcs: number; sag: number }
  /** 飘的：arts 里重复写就是多一些，size 是图案放大几倍。tumble 是像纸片那样翻 */
  air: { arts: readonly Art[]; count: number; size: readonly [number, number]; seconds: readonly [number, number]; tumble?: boolean }
  /** 放烟花的颜色；不写就不放 */
  fireworks?: readonly string[]
  /** 零点那一下最后写出来的字 */
  greeting?: string
  /** 戴在大标题左上角的 */
  hat?: Art
  /** 底部导航上沿，w 是导航的宽 */
  ground?: (w: number) => string
}

const plain = (a: Art): Hang => ({ art: a })
const light = (color: string): Hang => { const b = bulb(color); return { art: b.off, lit: b.lit } }

/* ---------- 圣诞 ---------- */
const [r, g, y, b] = [light(RED), light(GREEN), light(GOLD), light(BLUE)]
const santaHat = art(40, 32, `<path d="M6.500 24.500C8 14.500 13.500 6 21 4.200c6.500-1.300 11.500 2.500 13.700 9.300-2.800-.9-5.200-1.100-7.300-.4 2.700 3.300 4.500 6.600 5.300 10.200-8.700-1.200-17.400-.8-26.200 1.200Z" fill="${RED}"/><path d="M4.600 23.300c9.400-2.600 19.200-3.100 29.200-1.500 2.300.5 2.700 5.500.1 6.100-9.600-1.300-18.900-.8-28.300 1.400-2.900.4-3.600-5-1-6Z" fill="${WHITE}"/><path d="M35 11.500c2.400 0 3.900 1.600 3.800 3.700-.1 2.200-1.700 3.600-3.900 3.500-2.200 0-3.600-1.600-3.500-3.600.1-2.100 1.500-3.500 3.600-3.600Z" fill="${WHITE}"/>`)
/** 积在导航上沿的雪：上边是墨线，代替原来的分割线 */
function drift(w: number): string {
  const hills = [9, 5, 11, 6, 8, 4, 10, 6]
  const n = Math.max(4, Math.round(w / 56)), step = w / n
  let top = 'M0 10'
  for (let i = 0; i < n; i++) top += `Q${((i + 0.5) * step).toFixed(1)} ${10 - (hills[i % hills.length] ?? 6)} ${((i + 1) * step).toFixed(1)} ${10 + ((i * 7) % 3) - 1}`
  let low = `L${w} 15`
  for (let i = n; i > 0; i--) low += `Q${((i - 0.5) * step).toFixed(1)} ${17 + ((i * 5) % 4)} ${((i - 1) * step).toFixed(1)} 14`
  return `<svg class="hd-fest-drift" width="${w}" height="22" viewBox="0 0 ${w} 22" fill="none"><path d="${top}${low}Z" fill="var(--fest-drift)"/><path d="${top}" stroke="currentColor" stroke-width="1.600"/></svg>`
}
export const christmas: HolidayKit = {
  line: { gap: 28.5, arcs: 2, sag: 13, middle: [r, y, g, plain(cane), b, r, plain(star(GOLD)), g, plain(gingerbread), b, plain(stocking), y, plain(gift)], more: [g, b, r, y] },
  air: { arts: [flake, snowDot, flake, snowDot, snowDot, flake, candy], count: 20, size: [.5, .95], seconds: [15, 28] },
  hat: santaHat,
  ground: drift,
}

/* ---------- 跨年、元旦：旗子上写年份 ---------- */
const partyHat = art(34, 38, `<path d="M4.500 31.500C9 23 13 15 16.700 7.500c4 7.300 8.200 15 12.800 23-8.300 3.300-16.600 3.700-25 1Z" fill="${RED}"/><path d="M12.200 16.700c3 1.600 6 1.700 9 .2M8.300 24.300c5.700 2.500 11.400 2.400 17.100-.4" stroke="${GOLD}" stroke-width="2.800"/><path d="M16.700 7.500 13 3.300M16.700 7.500V1.500M16.700 7.500l4-4M16.700 7.500l5.500-.6M16.700 7.500l-5.600-.4" stroke="${GOLD}" stroke-width="2.200"/>`)
const bits = [paper(RED), paper(GOLD), ribbon(BLUE), speck(PINK), paper(PINK), ribbon(RED), speck(GOLD), paper(GREEN)]
/** from 是现在旗子上的年份；to 写了，过零点时就翻成 to */
export function newYear(from: number, to = from): HolidayKit {
  const next = String(to), colors = [GOLD, PINK, GOLD, PINK]
  const digits = [...String(from)].map((d, i): Hang => ({ art: flag(colors[i] ?? GOLD, Number(d)), ...(next[i] === d ? {} : { back: flag(RED, Number(next[i])) }) }))
  const side = [plain(flag(BLUE)), plain(flag(RED)), plain(flag(GREEN))]
  return {
    line: { gap: 40, arcs: 1, sag: 9, middle: [...side, ...digits, ...side].slice(1, -1), more: side },
    air: { arts: bits, count: 20, size: [.7, 1.1], seconds: [12, 22], tumble: true },
    fireworks: [RED, GOLD, BLUE, PINK],
    greeting: happyYear(to),
    hat: partyHat,
    ground: (w) => scatter(w, 26, bits),
  }
}

/* ---------- 春节 ---------- */
export const springFestival: HolidayKit = {
  line: { gap: 52, arcs: 2, sag: 7, middle: [plain(lantern(RED)), plain(fu), plain(lantern(RED)), plain(lantern(RED)), plain(lantern(RED)), plain(fu), plain(lantern(RED))], more: [plain(lantern(RED))] },
  air: { arts: [plum, speck(GOLD), plum, paper(RED), plum, paper(GOLD)], count: 18, size: [.5, .9], seconds: [14, 25] },
  fireworks: [RED, GOLD],
  ground: (w) => scatter(w, 34, [plum, speck(GOLD), plum]),
}

/* ---------- 中秋 ---------- */
const rabbit = art(40, 36, `<path d="M25 3c8.500 0 14.300 5.800 14.200 14-.1 8.400-6 14.300-14.500 14.200C16.500 31.100 10.800 25.200 10.900 17 11 8.800 16.700 3.100 25 3Z" fill="${GOLD}"/><path d="M11.200 17.500C8.500 13.500 7.900 8 10 7.400c2-.3 3.700 4 4 8.800M14.600 16.300c.2-4.800 2.200-9 4.100-8.400 2 .8.900 6-1.800 9.800" fill="${WHITE}"/><path d="M14 16c4.200-.1 7 2.300 6.900 5.300 0 1.500-.7 2.700-1.800 3.600 2.500 1.400 3.900 3.900 3.900 7.400l-17.300.2c-.1-3.700 1.300-6.300 3.700-7.700-1.200-.9-1.900-2.100-1.900-3.600 0-3 2.600-5.100 6.500-5.200Z" fill="${WHITE}"/><path d="M11.700 20.500v.8M16.500 20.500v.8" stroke-width="2"/>`)
export const midAutumn: HolidayKit = {
  line: { gap: 48, arcs: 2, sag: 8, middle: [plain(star(GOLD)), plain(lantern(ORANGE)), plain(star(WHITE)), plain(star(GOLD)), plain(star(WHITE)), plain(lantern(ORANGE)), plain(star(GOLD))], more: [plain(star(WHITE))] },
  air: { arts: [osmanthus], count: 18, size: [.5, .85], seconds: [16, 28] },
  hat: rabbit,
  ground: (w) => scatter(w, 34, [osmanthus]),
}
