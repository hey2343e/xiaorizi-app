/**
 * lunar-javascript 1.7.9 没有自带类型声明。
 * 这里只声明本项目实际用到的类和方法，返回类型按库的实际返回写清楚，不使用 any。
 */
declare module 'lunar-javascript' {
  export class Solar {
    static fromYmd(year: number, month: number, day: number): Solar
    getJulianDay(): number
    toYmd(): string
  }

  export class Lunar {
    static fromYmd(year: number, month: number, day: number): Lunar
    getJieQiTable(): Record<string, Solar>
  }

  export class LunarMonth {
    getMonth(): number
    getDayCount(): number
    getFirstJulianDay(): number
  }

  export class LunarYear {
    static fromYear(year: number): LunarYear
    getMonths(): LunarMonth[]
  }
}
