/**
 * 每个节日一套，互不相干：换样子只改那一套，加节日就照着加一套，别处不用动。
 * 图案和效果随便搭：同一种效果换几个图案，就是新的样子。
 * 由设计窗口维护，请不要修改数值。哪天用哪一套由程序决定，见 README。
 */
import type { Art } from './art'
import { BLUE, DARK, GOLD, GREEN, ORANGE, PINK, PURPLE, RED, WHITE, art, bulb, candy, cane, flag, flake, fu, gift, gingerbread, happyNewYear, lantern, osmanthus, paper, plum, ribbon, snowDot, speck, star, stocking } from './art'
import { ball, bambooLeaf, bat, block, bow, bubble, cornCandy, crumb, egg, envelope, fishLamp, ghost, heart, heartHang, ingot, kite, lollipop, loveLetter, magpie, magpieHang, maple, moon, mooncake, pennant, peony, pinwheel, plane, propellerCap, pumpkin, pumpkinBit, rabbitLamp, rosette, sachet, skyLantern, tinyStar, witchHat, wormwood, zongzi, zongziHang } from './figures'
import { drift } from './drift'
import type { Effect } from './effect'
import { fireworks } from './fireworks'
import { pile } from './pile'
import { release } from './release'

/** 挂在线上的一件：lit 是一明一暗的那一层，back 是翻过来的那一面 */
export interface Hang { art: Art; lit?: Art; back?: Art }
export interface HolidayKit {
  /** 顶上一串：middle 从正中间往两边排，屏幕宽就在两头补 more */
  line: { gap: number; middle: readonly Hang[]; more: readonly Hang[]; arcs: number; sag: number }
  /** 会动的效果，写几种就有几种：drift 飘、release 点一下放飞、fireworks 烟花、pile 堆。新效果的写法见 effect.ts */
  effects: readonly Effect[]
  /** 零点那一下最后写出来的字 */
  greeting?: string
  /** 戴在大标题左上角的 */
  hat?: Art
}

const plain = (a: Art): Hang => ({ art: a })
/** 左右对称地挂：写出从中间到右边的，左边自动照着来 */
const mirror = (center: Art, ...right: readonly Art[]): Hang[] => [...[...right].reverse(), center, ...right].map(plain)
const light = (color: string): Hang => { const b = bulb(color); return { art: b.off, lit: b.lit } }

/* ---------- 圣诞 ---------- */
const [r, g, y, b] = [light(RED), light(GREEN), light(GOLD), light(BLUE)]
const santaHat = art(40, 32, `<path d="M6.500 24.500C8 14.500 13.500 6 21 4.200c6.500-1.300 11.500 2.500 13.700 9.300-2.800-.9-5.200-1.100-7.300-.4 2.700 3.300 4.500 6.600 5.300 10.200-8.700-1.200-17.400-.8-26.200 1.200Z" fill="${RED}"/><path d="M4.600 23.300c9.400-2.600 19.200-3.100 29.200-1.500 2.300.5 2.700 5.500.1 6.100-9.600-1.300-18.900-.8-28.300 1.400-2.900.4-3.600-5-1-6Z" fill="${WHITE}"/><path d="M35 11.500c2.400 0 3.900 1.600 3.800 3.700-.1 2.200-1.700 3.600-3.900 3.500-2.200 0-3.600-1.600-3.500-3.600.1-2.100 1.500-3.500 3.600-3.600Z" fill="${WHITE}"/>`)
export const christmas: HolidayKit = {
  line: { gap: 28.5, arcs: 2, sag: 13, middle: [r, y, g, plain(cane), b, r, plain(star(GOLD)), g, plain(gingerbread), b, plain(stocking), y, plain(gift)], more: [g, b, r, y] },
  effects: [
    drift({ arts: [flake, snowDot, flake, snowDot, snowDot, flake, candy], count: 20, size: [.5, .95], seconds: [15, 28] }),
    pile({ snow: snowDot, card: 13, nav: 18 }),
  ],
  hat: santaHat,
}

/* ---------- 跨年、元旦：旗子上写年份 ---------- */
const partyHat = art(34, 38, `<path d="M4.500 31.500C9 23 13 15 16.700 7.500c4 7.300 8.200 15 12.800 23-8.300 3.300-16.600 3.700-25 1Z" fill="${RED}"/><path d="M12.200 16.700c3 1.600 6 1.700 9 .2M8.300 24.300c5.700 2.500 11.400 2.400 17.100-.4" stroke="${GOLD}" stroke-width="2.800"/><path d="M16.700 7.500 13 3.300M16.700 7.500V1.500M16.700 7.500l4-4M16.700 7.500l5.500-.6M16.700 7.500l-5.600-.4" stroke="${GOLD}" stroke-width="2.200"/>`)
const confetti = [paper(RED), paper(GOLD), ribbon(BLUE), speck(PINK), paper(PINK), ribbon(RED), speck(GOLD), paper(GREEN)]
/** from 是现在旗子上的年份；to 写了，过零点时就翻成 to */
export function newYear(from: number, to = from): HolidayKit {
  const next = String(to), colors = [GOLD, PINK, GOLD, PINK]
  const digits = [...String(from)].map((d, i): Hang => ({ art: flag(colors[i] ?? GOLD, Number(d)), ...(next[i] === d ? {} : { back: flag(RED, Number(next[i])) }) }))
  const side = [plain(flag(BLUE)), plain(flag(RED)), plain(flag(GREEN))]
  return {
    line: { gap: 40, arcs: 1, sag: 9, middle: [...side, ...digits, ...side].slice(1, -1), more: side },
    effects: [
      drift({ arts: confetti, count: 20, size: [.7, 1.1], seconds: [12, 22], way: 'tumble' }),
      fireworks([RED, GOLD, BLUE, PINK]),
      pile({ bits: confetti, size: 1 }),
    ],
    greeting: happyNewYear(),
    hat: partyHat,
  }
}

/* ---------- 春节 ---------- */
export const springFestival: HolidayKit = {
  line: { gap: 52, arcs: 2, sag: 7, middle: mirror(lantern(RED), lantern(RED), fu, lantern(RED)), more: [plain(lantern(RED))] },
  effects: [
    drift({ arts: [plum, speck(GOLD), plum, paper(RED), plum, paper(GOLD)], count: 18, size: [.5, .9], seconds: [14, 25] }),
    fireworks([RED, GOLD]),
    pile({ bits: [plum, plum, ingot, plum, speck(GOLD)], size: .78 }),
  ],
  hat: envelope,
}

/* ---------- 元宵 ---------- */
export const lanternFestival: HolidayKit = {
  line: { gap: 54, arcs: 2, sag: 7, middle: [plain(lantern(GOLD)), plain(rabbitLamp), plain(lantern(PINK)), plain(lantern(RED)), plain(fishLamp), plain(lantern(BLUE)), plain(rabbitLamp)], more: [plain(lantern(RED))] },
  effects: [
    drift({ arts: [skyLantern(ORANGE), skyLantern(RED), speck(GOLD), skyLantern(GOLD)], count: 16, size: [.5, 1.15], seconds: [18, 32], way: 'rise' }),
    release([skyLantern(ORANGE), skyLantern(RED), skyLantern(GOLD)]),
  ],
  hat: skyLantern(RED),
}

/* ---------- 情人节 ---------- */
export const valentine: HolidayKit = {
  line: { gap: 36, arcs: 2, sag: 11, middle: mirror(loveLetter, heartHang(RED), heartHang(PINK), heartHang(RED), heartHang(PINK)), more: [plain(heartHang(RED)), plain(heartHang(PINK))] },
  effects: [
    drift({ arts: [heart(PINK), heart(RED), heart(PINK)], count: 16, size: [.35, .75], seconds: [15, 26] }),
    pile({ bits: [heart(RED), heart(PINK), heart(PINK)], size: .6 }),
  ],
  hat: bow,
}

/* ---------- 七夕 ---------- */
export const qixi: HolidayKit = {
  line: { gap: 42, arcs: 1, sag: 13, middle: [plain(star(GOLD)), plain(magpieHang), plain(star(WHITE)), plain(moon), plain(magpieHang), plain(star(GOLD)), plain(magpieHang), plain(star(WHITE))], more: [plain(star(GOLD))] },
  effects: [
    drift({ arts: [tinyStar(GOLD), speck(BLUE), tinyStar(WHITE), speck(GOLD)], count: 18, size: [.35, .75], seconds: [18, 30] }),
    pile({ bits: [tinyStar(GOLD), tinyStar(WHITE), tinyStar(BLUE)], size: .66 }),
  ],
  hat: magpie,
}

/* ---------- 儿童节 ---------- */
export const childrensDay: HolidayKit = {
  line: { gap: 44, arcs: 2, sag: 8, middle: [plain(plane), plain(pinwheel), plain(lollipop), plain(kite), plain(pinwheel), plain(plane), plain(lollipop), plain(kite)], more: [plain(pinwheel)] },
  effects: [
    drift({ arts: [bubble], count: 16, size: [.45, 1.25], seconds: [16, 28] }),
    pile({ bits: [block(RED), candy, ball, block(GREEN), candy, block(GOLD)], size: .76 }),
  ],
  hat: propellerCap,
}

/* ---------- 端午 ---------- */
export const dragonBoat: HolidayKit = {
  line: { gap: 44, arcs: 2, sag: 8, middle: mirror(sachet, zongziHang, wormwood, zongziHang), more: [plain(sachet)] },
  effects: [
    drift({ arts: [bambooLeaf], count: 13, size: [.5, .85], seconds: [16, 27], way: 'flutter' }),
    pile({ bits: [zongzi, bambooLeaf, zongzi, bambooLeaf, zongzi, bambooLeaf, egg], size: .7 }),
  ],
  hat: zongzi,
}

/* ---------- 中秋 ---------- */
const rabbit = art(40, 36, `<path d="M25 3c8.500 0 14.300 5.800 14.200 14-.1 8.400-6 14.300-14.500 14.200C16.500 31.100 10.800 25.200 10.900 17 11 8.800 16.700 3.100 25 3Z" fill="${GOLD}"/><path d="M11.200 17.500C8.500 13.500 7.900 8 10 7.400c2-.3 3.700 4 4 8.800M14.600 16.300c.2-4.800 2.200-9 4.100-8.400 2 .8.900 6-1.800 9.800" fill="${WHITE}"/><path d="M14 16c4.200-.1 7 2.300 6.900 5.300 0 1.500-.7 2.700-1.800 3.600 2.500 1.400 3.900 3.900 3.900 7.400l-17.300.2c-.1-3.700 1.300-6.300 3.700-7.700-1.200-.9-1.900-2.100-1.900-3.600 0-3 2.600-5.100 6.500-5.200Z" fill="${WHITE}"/><path d="M11.700 20.500v.8M16.500 20.500v.8" stroke="${DARK}" stroke-width="2"/>`)
export const midAutumn: HolidayKit = {
  line: { gap: 48, arcs: 2, sag: 8, middle: mirror(star(GOLD), star(WHITE), lantern(ORANGE), star(GOLD)), more: [plain(star(WHITE))] },
  effects: [
    drift({ arts: [osmanthus], count: 18, size: [.5, .85], seconds: [16, 28] }),
    pile({ bits: [osmanthus, osmanthus, mooncake, osmanthus], size: .82 }),
  ],
  hat: rabbit,
}

/* ---------- 国庆 ---------- */
export const nationalDay: HolidayKit = {
  line: { gap: 41, arcs: 2, sag: 8, middle: mirror(peony, pennant(RED, GOLD), lantern(RED), pennant(GOLD, RED), lantern(RED)), more: [plain(pennant(RED, GOLD))] },
  effects: [
    drift({ arts: [paper(RED), speck(GOLD), ribbon(GOLD), paper(GOLD), ribbon(RED)], count: 18, size: [.7, 1.1], seconds: [12, 22], way: 'tumble' }),
    fireworks([RED, GOLD]),
    pile({ bits: [paper(RED), paper(GOLD), ribbon(RED), speck(GOLD)], size: 1 }),
  ],
  hat: rosette,
}

/* ---------- 万圣夜 ---------- */
export const halloween: HolidayKit = {
  line: { gap: 46, arcs: 2, sag: 9, middle: mirror(ghost, bat, pumpkin, ghost), more: [plain(pumpkin)] },
  effects: [
    drift({ arts: [maple(ORANGE), crumb(PURPLE), maple(RED), maple(GOLD)], count: 15, size: [.4, .8], seconds: [15, 26], way: 'tumble' }),
    pile({ bits: [pumpkinBit, candy, cornCandy, maple(ORANGE), cornCandy], size: .62 }),
  ],
  hat: witchHat,
}
