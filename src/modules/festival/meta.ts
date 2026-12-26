/**
 * 界面用的节日名称和选项：不能从 shared/logic/festival.ts 里拿，
 * 因为那个文件带着农历库；放进主包会让平常日子也下载农历代码。
 * 测试里会和 shared/logic/festival.ts 的清单对照。
 */
import type { FestivalId } from '../../../shared/logic/festival'
import { parseDateParts } from '../../../shared/logic/dateTime'

/** 11 个节日，顺序和原型里的 LIFE 一致。 */
export const FESTIVAL_LABELS: Record<FestivalId, string> = {
  christmas: '圣诞节',
  newyear: '元旦',
  spring: '春节',
  lantern: '元宵节',
  love: '情人节',
  kids: '儿童节',
  boat: '端午节',
  qixi: '七夕',
  moon: '中秋节',
  nation: '国庆节',
  ween: '万圣节',
}

export const FESTIVAL_OPTIONS: readonly {
  value: FestivalId
  label: string
}[] = (
  [
    'christmas',
    'newyear',
    'spring',
    'lantern',
    'love',
    'kids',
    'boat',
    'qixi',
    'moon',
    'nation',
    'ween',
  ] as const
).map((value) => ({ value, label: FESTIVAL_LABELS[value] }))

/** 设置页副标题里用的短名字；跨年那天写「跨年」，元旦那几天写「元旦」。 */
export function festivalDisplayName(id: FestivalId, date?: string): string {
  const short: Record<FestivalId, string> = {
    christmas: '圣诞',
    newyear: '元旦',
    spring: '春节',
    lantern: '元宵',
    love: '情人节',
    kids: '儿童节',
    boat: '端午',
    qixi: '七夕',
    moon: '中秋',
    nation: '国庆',
    ween: '万圣夜',
  }
  if (id === 'newyear' && date) {
    const parts = parseDateParts(date)
    if (parts && parts.month === 12) return '跨年'
  }
  return short[id]
}
