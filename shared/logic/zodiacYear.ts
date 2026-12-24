/**
 * 干支生肖：按公历年份计算，纯函数。
 * 例如 2026 年是「丙午马年」。更早或更晚的年份也会算出对应的干支，不会返回 undefined。
 */

const STEMS = '甲乙丙丁戊己庚辛壬癸'
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥'
const ANIMALS = '鼠牛虎兔龙蛇马羊猴鸡狗猪'

function positiveMod(value: number, radix: number): number {
  return ((value % radix) + radix) % radix
}

/** 公历年份对应的干支生肖，例如 2026 →「丙午马年」。 */
export function zodiacYear(year: number): string {
  const value = Number.isFinite(year) ? Math.trunc(year) : 0
  const offset = value - 4
  const stem = STEMS[positiveMod(offset, 10)]
  const branchIndex = positiveMod(offset, 12)
  return `${stem}${BRANCHES[branchIndex]}${ANIMALS[branchIndex]}年`
}
