/* global console */
// 用现有 shared/logic/lunar.ts 生成 2026 到 2040 年每天有哪些节日。
// 只由脚本生成，不手写日期；重新生成：
//   node shared/data/generate-festival-dates.mjs
// 表用完的年份（2041 起）定时程序当作没有节日。
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { addDays } from '../logic/dateTime.ts'
import { getFestivals } from '../logic/lunar.ts'

const START_DATE = '2026-01-01'
const END_DATE = '2040-12-31'
const START_YEAR = Number(START_DATE.slice(0, 4))
const END_YEAR = Number(END_DATE.slice(0, 4))
const outputPath = join(
  dirname(fileURLToPath(import.meta.url)),
  'festival-dates.json',
)

const dates = {}
for (let date = START_DATE; date <= END_DATE; date = addDays(date, 1)) {
  const festivals = getFestivals(date)
  if (festivals.length === 0) continue
  dates[date] = festivals.map((festival) => ({
    name: festival.name,
    kind: festival.kind,
  }))
}

const json = `${JSON.stringify(
  { startYear: START_YEAR, endYear: END_YEAR, dates },
  null,
  2,
)}\n`
writeFileSync(outputPath, json, 'utf8')
console.log(
  `已生成 ${outputPath}：${START_YEAR}–${END_YEAR}，${Object.keys(dates).length} 个节日日期`,
)
