/**
 * 节日装扮共用的手绘零件。由设计窗口维护，请不要修改数值。
 * 线条用 currentColor，颜色一律用 holiday.css 里的 --fest-*，浅色和夜间才会一起变。
 */
export interface Art {
  /** 显示的宽、高（px） */
  w: number
  h: number
  svg: string
  /** 往下堆的时候怎么落：heavy 沉的，越落越快、落地颠两下、坐得正；light 轻的，左右荡着落、平平躺下。不写就是匀速转着落 */
  fall?: 'heavy' | 'light'
}

export const art = (w: number, h: number, body: string, line = 1.6): Art => ({
  w,
  h,
  svg: `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" stroke="currentColor" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`,
})

export const RED = 'var(--fest-red)'
export const GREEN = 'var(--fest-green)'
export const GOLD = 'var(--fest-gold)'
export const BLUE = 'var(--fest-blue)'
export const PINK = 'var(--fest-pink)'
export const WHITE = 'var(--fest-white)'
export const BROWN = 'var(--fest-brown)'
export const ORANGE = 'var(--fest-orange)'
export const PURPLE = 'var(--fest-purple)'
export const NAVY = 'var(--fest-navy)'
export const DARK = 'var(--fest-dark)' // 压在彩色上面的字和线，两种底色都是深的
const SNOW = 'var(--fest-snow)'

/** 小彩灯。平时是淡的，亮的那一层盖在上面，用透明度一明一暗，旁边画几道短线，不发光 */
export function bulb(color: string): { off: Art; lit: Art } {
  const glass = 'M12 9.600c3.500 1 4.900 4.300 4.200 7.700-.6 3-2.300 5.700-4.200 6.300-2-.6-3.800-3.400-4.300-6.400C7.200 13.800 8.500 10.500 12 9.600Z'
  const cap = '<path d="M9.900 5.700 14 5.500l.2 4-4.300.2Z" fill="currentColor"/>'
  return {
    off: art(24, 30, `${cap}<path d="${glass}" fill="color-mix(in srgb, ${color} 26%, var(--paper))"/>`),
    lit: art(24, 30, `<path d="${glass}" fill="${color}"/><path d="M10.100 14.300c.1-1 .5-1.700 1.100-2.200" stroke="${WHITE}" stroke-width="1.400"/><path d="M4.500 13.500 2 12.300M4.300 19.500l-2.600 1M19.500 13.300l2.500-1.200M19.700 19.300l2.600 1M7 25.800l-1.300 2M17 25.700l1.400 2" stroke="${color}" stroke-width="1.700"/>`),
  }
}

export const flake = ((): Art => {
  const arm = '<path d="M12 12 12.1 2.400M9.700 4.500 12 6.800l2.400-2.200M10 8.200l2 1.900 2.100-1.800"/>'
  return art(24, 24, `<g stroke="${SNOW}">${[0, 60, 120, 180, 240, 300].map((a) => `<g transform="rotate(${a} 12 12)">${arm}</g>`).join('')}</g>`, 1.7)
})()
export const snowDot = art(10, 10, `<path d="M5 1.200c2.500 0 3.900 1.700 3.800 3.900C8.700 7.400 7 8.800 4.900 8.700 2.700 8.700 1.200 7 1.300 4.900 1.400 2.700 2.900 1.300 5 1.200Z" fill="${SNOW}" stroke="none"/>`)

/** 拐杖糖的一根：先描墨边，再填白，再画红条 */
const caneStroke = (d: string, w: number): string =>
  `<path d="${d}" stroke-width="${w + 3.2}"/><path d="${d}" stroke="${WHITE}" stroke-width="${w}"/><path d="${d}" stroke="${RED}" stroke-width="${w}" stroke-linecap="butt" stroke-dasharray="4.4 4.4"/>`
/** 挂着的：弯钩就搭在线上 */
export const cane = art(24, 36, caneStroke('M7 32 7.300 9.500C7.400 2.700 16.800 2.700 16.700 9.800', 4.4))
export const candy = art(24, 24, `<path d="M7.500 10 3 7.200l.7 4.800L3 16.600l4.700-2.500M16.400 9.900 21 7.300l-.7 4.700.8 4.700-4.600-2.600" fill="${GOLD}"/><path d="M12 6.800c3 0 5 2.200 4.900 5.200-.1 3-2.100 5.100-5 5-2.900 0-4.900-2.100-4.800-5.100.1-2.900 2-5 4.900-5.100Z" fill="${RED}"/><path d="M9.500 14.500c1.700-1 2.300-3 2.100-5.500M13 15c1.300-1.200 1.900-2.700 1.800-4.600" stroke="${WHITE}"/>`)

export const gingerbread = art(30, 38, `<path d="M15 1v5"/><path d="M15 5.800c4 0 6.400 2.500 6.300 5.800 0 1.700-.7 3.100-1.900 4 2.800.5 5.600-.3 7.300.5 2 1 1.900 4.200-.3 4.800-1.900.5-3.800.4-5.600.8.4 3.400 3.400 7.600 3.200 11-.2 2.600-3.800 3.300-5.200 1.200-1.400-2-2.100-4.300-3.700-5.900-1.600 1.700-2.200 4-3.700 6-1.500 2-5 1.200-5.200-1.300-.2-3.400 2.700-7.500 3.200-11-1.900-.4-3.800-.3-5.700-.8-2.200-.7-2.200-3.900-.2-4.800 1.800-.8 4.500 0 7.300-.5-1.300-.9-2-2.300-2-4 0-3.300 2.200-5.800 6.200-5.800Z" fill="${BROWN}"/><path d="M12.700 10.800v.8M17.400 10.700v.8" stroke-width="2"/><path d="M12.600 14c1.500 1.200 3.300 1.200 4.800-.1"/><path d="M15 20.200v.1M15 24.200v.1" stroke="${RED}" stroke-width="3.200"/><path d="M4 17.300c.7 1 .5 1.800-.1 2.700M26.200 17.300c-.7 1-.5 1.800.1 2.700M8.300 31.300c1.200-.4 2 .2 3 .9M21.700 31.200c-1.200-.4-2 .2-3 .9" stroke="${WHITE}" stroke-width="1.700"/>`)
export const stocking = art(28, 38, `<path d="M17 1v5"/><path d="M9.700 12.500c4.800.6 9.600.5 14.300-.1.200 6 0 11.300-.2 16.400-.3 4.700-3 7.400-7.300 7.700-3.700.3-8.700.2-11.200-1.200-3.200-1.900-2.700-6.500.9-7.400 2.700-.7 4.300-1.700 4.200-4.600-.1-3.600-.4-7-.7-10.800Z" fill="${RED}"/><path d="M8.300 6.500c5.600-.6 11.500-.6 17.100 0 .4 2.200.4 4.200 0 6.300-5.700.6-11.400.6-17 0-.5-2.100-.5-4.200-.1-6.300Z" fill="${WHITE}"/><path d="M14 18.200l3.300 2.800M17.500 17.900 14 21.200M4.500 30.200c2.600.7 4.200 2.700 4.400 5.900" stroke="${WHITE}"/>`)
export const gift = art(30, 38, `<path d="M15 1v7"/><path d="M4.300 18.800c7.200-.5 14.400-.5 21.500 0 .3 5.800.2 11.500-.2 17-7 .5-14 .5-21 0-.5-5.600-.6-11.200-.3-17Z" fill="${GREEN}"/><path d="M2.700 14c8.200-.6 16.400-.6 24.500 0 .3 1.800.3 3.400 0 5-8.100.5-16.300.5-24.500 0-.3-1.700-.3-3.300 0-5Z" fill="${GREEN}"/><path d="M12.900 13.900l4.200-.1.200 22.300-4.300.1Z" fill="${GOLD}"/><path d="M15 13.800c-1.600-5-8.100-6.300-8.500-2.700-.2 2.600 4.900 2.900 8.500 2.700ZM15.100 13.800c1.400-5.200 7.800-6.600 8.500-3.100.4 2.500-4.700 3.200-8.500 3.100Z" fill="${GOLD}"/>`)

/** 三角彩旗，上面可以写一个数字 */
const DIGIT = [
  'M11.700 1.500C6.500 1.200 4 5 4.100 9.700c.1 5 2.600 8.800 7.200 8.700 4.700-.1 6.800-4 6.700-8.800C17.900 4.900 15.700 1.700 11.700 1.500Z',
  'M6.500 5.500c2.300-1.100 3.900-2.400 5.300-4.100.2 5.700.2 11.400 0 17',
  'M5 6C5.600 2.800 8.200 1.300 11.200 1.500c3.400.2 5.600 2.500 5.200 5.300-.6 4-6.900 7.300-11.600 11.300 4.300-.4 8.700-.5 13-.2',
  'M5.300 3.500C9.500.300 16.300 1.200 16.200 5.300c-.1 2.900-3 4-6 4.100 3.700 0 7.100 1.300 7 4.600-.2 4.700-8 5.700-12.500 2.500',
  'M13.900 18.400c.2-5.700.2-11.300-.1-17C10.900 5.500 7.700 9.600 4.200 13.300c4.700-.4 9.400-.4 14-.1',
  'M16.500 1.700c-3.200.2-6.300.2-9.400 0-.5 2.300-.9 4.500-1.200 6.900 4.500-2 11-1 11 4.200 0 5.300-7.500 6.900-12.200 4',
  'M15.300 1.800C9.500 2.900 4.800 7.600 4.700 12.600c-.1 3.600 2.700 5.900 6.200 5.800 3.700-.1 6.200-2.500 6.100-5.600-.1-3.200-2.700-5-5.900-4.900-3.100.1-5.700 1.900-6.300 4.400',
  'M4.500 2.300c4.500-.4 9-.4 13.400-.2-3.900 4.900-6.700 10.300-8.100 16.300',
  'M11 9.200C7.500 8.200 5.600 6.700 5.900 4.600 6.300 2.500 8.400 1.400 11 1.500c2.700.1 4.800 1.300 5 3.300.1 2.200-2 3.500-5 4.400-3.700 1.100-6 2.500-5.900 5 .2 2.700 2.700 4.200 6 4.200 3.400 0 5.900-1.600 5.900-4.300-.1-2.500-2.500-3.900-6-4.900Z',
  'M17.200 7.200c-.6 2.500-3.200 4.300-6.200 4.300-3.300 0-5.900-1.800-5.900-4.900C5 3.500 7.600 1.400 11.200 1.400c3.500 0 6.300 2.300 6.100 5.900-.2 5-4.800 9.800-10.500 11',
]
export function flag(color: string, digit?: number): Art {
  const face = digit === undefined ? `<path d="M17 9.500 18.300 13l3.800.3-3 2.300 1 3.700-3.100-2.100-3.200 2 1.100-3.600-2.900-2.400 3.700-.2Z" fill="${WHITE}" stroke="none"/>`
    : `<g transform="translate(6.300 6.600)" stroke="${DARK}" stroke-width="2.900"><path d="${DIGIT[digit] ?? ''}"/></g>`
  return art(34, 42, `<path d="M2 3.200c10 .9 20 .8 30-.1.3 8.300.3 16.300-.1 24.500-4.700 4-9.700 7.700-14.900 11.200C11.700 35.500 6.700 31.800 2 27.800c-.4-8.200-.4-16.400 0-24.600Z" fill="${color}"/>${face}`)
}

export const paper = (color: string): Art => art(12, 14, `<path d="M2.200 2.500 9.800 1.700l.4 10.200-7.300.7Z" fill="${color}" stroke="none"/>`)
export const ribbon = (color: string): Art => art(16, 24, `<path d="M4 2.500c6 .8 7.500 3.600 4 6S7 14 11 14s4.500 3 1.500 7" stroke="${color}" stroke-width="2.600"/>`)
export const speck = (color: string): Art => art(9, 9, `<path d="M4.500 1c2.200 0 3.500 1.500 3.400 3.500C7.800 6.600 6.300 7.900 4.400 7.800 2.400 7.800 1 6.300 1.100 4.400 1.200 2.400 2.600 1.100 4.500 1Z" fill="${color}" stroke="none"/>`)

export const lantern = (color: string): Art => art(32, 46, `<path d="M16 1v5.500"/><path d="M16 8.200c8.600-.2 13.500 4.100 13.400 9.700-.1 5.900-5.100 9.900-13.500 9.800-8.700 0-13.600-4.300-13.500-9.900 0-5.600 5-9.500 13.600-9.600Z" fill="${color}"/><path d="M16 8.400c-4.100 5.400-4.200 13.700-.1 19.100M16 8.400c4.100 5.400 4.300 13.600 0 19.100" stroke-width="1.200"/><path d="m10.800 6 10.500-.1.100 3.100-10.500.1ZM10.900 27l10.400-.1v3.100l-10.400.1Z" fill="${GOLD}"/><path d="M12.800 31.500l-.7 9.500M16 31.300l.1 12M19.200 31.500l.8 9.500" stroke="${GOLD}" stroke-width="2.100"/>`)
/** 「福」字用系统字体，倒着贴 */
export const fu = art(34, 44, `<path d="M17 1v6"/><path d="M17.100 6.300 31.500 21.500 17.300 37 2.700 21.700Z" fill="${RED}"/><path d="M17.100 10.500 27.600 21.500 17.200 32.700 6.700 21.700Z" stroke="${GOLD}" stroke-width="1.300"/><text x="17" y="26.800" text-anchor="middle" font-size="14.500" font-weight="800" fill="${DARK}" stroke="none" transform="rotate(180 17 21.600)">福</text>`)
export const plum = art(24, 24, `<g fill="${PINK}" stroke="none">${[0, 72, 144, 216, 288].map((a) => `<path transform="rotate(${a} 12 12)" d="M12 11.500C8.600 9.700 8.500 4.200 12 3.500c3.600.7 3.400 6.200 0 8Z"/>`).join('')}</g><circle cx="12" cy="12" r="2" fill="${GOLD}" stroke="none"/>`)
export const osmanthus = art(20, 20, `<g fill="${GOLD}" stroke="none">${[0, 90, 180, 270].map((a) => `<path transform="rotate(${a + 20} 10 10)" d="M10 10C6.700 8.500 7 4 10 3.500c3.100.5 3.300 5 0 6.500Z"/>`).join('')}</g><circle cx="10" cy="10" r="1.500" fill="${WHITE}" stroke="none"/>`)
export const star = (color: string): Art => art(24, 32, `<path d="M12 1v8"/><path d="m12 8.300 3 6 6.500.9-4.700 4.600 1.200 6.600-5.900-3.200-5.800 3.200 1.100-6.600-4.800-4.600 6.500-.9Z" fill="${color}"/>`)

/** 手写的「Happy New Year」：每一笔是 [颜色, 笔画]，按顺序一笔一笔写出来 */
const HAPPY: readonly (readonly [string, readonly string[]])[] = [
  [RED, ['M6 4C7 22 6 42 5 60', 'M38 2C37 22 38 42 39 60', 'M5 33C16 30 28 30 39 31']],
  [GOLD, ['M82 34C76 24 56 24 55 44 54 62 76 64 82 48L83 28C81 40 81 54 88 60']],
  [BLUE, ['M100 28C101 46 100 66 99 84', 'M100 40C106 24 128 24 128 44 128 62 106 66 100 52']],
  [PINK, ['M139 28C140 46 139 66 138 84', 'M139 40C145 24 167 24 167 44 167 62 145 66 139 52']],
  [GREEN, ['M177 28C179 42 184 52 192 57', 'M208 27C204 46 198 70 179 85']],
]
const NEW_YEAR: readonly (readonly [string, readonly string[]])[] = [
  [GOLD, ['M6 60C7 42 7 22 6 4C16 22 28 42 40 59C39 40 39 22 41 3']],
  [GREEN, ['M55 44C66 45 78 43 84 39C82 27 58 23 55 42C54 60 74 65 86 54']],
  [RED, ['M96 29C98 41 102 51 107 59C112 51 115 44 117 36C120 45 124 53 129 59C134 49 137 39 138 28']],
  [BLUE, ['M168 3C172 15 178 25 187 32', 'M208 2C203 16 192 30 187 36C186 44 186 52 187 60']],
  [PINK, ['M212 44C223 45 235 43 241 39C239 27 215 23 212 42C211 60 231 65 243 54']],
  [GOLD, ['M281 34C275 24 255 24 254 44 253 62 275 64 281 48L282 28C280 40 280 54 287 60']],
  [RED, ['M299 28C300 40 300 50 299 60', 'M300 42C304 31 312 26 322 29']],
]
export function happyNewYear(): string {
  const strokes: { d: string; color: string; at: string }[] = []
  for (const [word, at] of [[HAPPY, 'translate(68 12)'], [NEW_YEAR, 'translate(14 108)']] as const)
    for (const [color, list] of word) for (const d of list) strokes.push({ d, color, at })
  // 三层：最外面一圈纸色（像剪下来的贴纸，压在什么上都看得清），墨边，颜色
  const layer = (w: number, paint?: string): string => `<g>${strokes.map((s, i) => `<path pathLength="1" style="--i:${i}" transform="${s.at}" d="${s.d}" stroke="${paint ?? s.color}" stroke-width="${w}"/>`).join('')}</g>`
  return `<svg viewBox="0 0 350 186" fill="none" stroke-linecap="round" stroke-linejoin="round">${layer(25, 'var(--paper)')}${layer(13, 'var(--ink)')}${layer(8)}</svg>`
}
