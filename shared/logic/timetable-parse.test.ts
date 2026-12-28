import { describe, expect, it } from 'vitest'
import { parseTimetable } from './timetable-parse'
import { parseWeeks, weeksBeyond } from './weeks'

const range = (from: number, to: number): number[] => {
  const result: number[] = []
  for (let value = from; value <= to; value += 1) result.push(value)
  return result
}

const FORMAT_LINE = '#课表格式 v1'

describe('课表解析（07 第 6 节整行表）', () => {
  it('`课程|高等数学|周一|1-2|A301|张老师|1-16` → 星期 1，节次 1–2，周次 1~16', () => {
    const parsed = parseTimetable(
      '课程|高等数学|周一|1-2|A301|张老师|1-16',
    )
    expect(parsed.courses).toHaveLength(1)
    const course = parsed.courses[0]
    expect(course.problems).toEqual([])
    expect(course.name).toBe('高等数学')
    expect(course.weekday).toBe(1)
    expect(course.slotStart).toBe(1)
    expect(course.slotEnd).toBe(2)
    expect(course.location).toBe('A301')
    expect(course.teacher).toBe('张老师')
    expect(course.weeks).toEqual(range(1, 16))
    expect(course.lineNo).toBe(1)
  })

  it('`课程｜大学英语｜星期三｜第3-4节｜B205｜｜1-8` → 全角分隔符、星期三、第3-4节均识别；老师为空', () => {
    const parsed = parseTimetable(
      '课程｜大学英语｜星期三｜第3-4节｜B205｜｜1-8',
    )
    const course = parsed.courses[0]
    expect(course.problems).toEqual([])
    expect(course.name).toBe('大学英语')
    expect(course.weekday).toBe(3)
    expect(course.slotStart).toBe(3)
    expect(course.slotEnd).toBe(4)
    expect(course.location).toBe('B205')
    expect(course.teacher).toBe('')
    expect(course.weeks).toEqual(range(1, 8))
  })

  it('`课程 | 体育 | 3 | 5-6 | 操场 |  | 1-15单` → 多余空格忽略；星期 3', () => {
    const parsed = parseTimetable(
      '课程 | 体育 | 3 | 5-6 | 操场 |  | 1-15单',
    )
    const course = parsed.courses[0]
    expect(course.problems).toEqual([])
    expect(course.name).toBe('体育')
    expect(course.weekday).toBe(3)
    expect(course.slotStart).toBe(5)
    expect(course.slotEnd).toBe(6)
    expect(course.location).toBe('操场')
    expect(course.teacher).toBe('')
    expect(course.weeks).toEqual([1, 3, 5, 7, 9, 11, 13, 15])
  })

  it('`课程|线代|周八|1-2|A101||1-16` → 错误：「星期「周八」无法识别」', () => {
    const parsed = parseTimetable('课程|线代|周八|1-2|A101||1-16')
    const course = parsed.courses[0]
    expect(course.problems).toContainEqual({
      field: 'weekday',
      message: '星期「周八」无法识别',
    })
    expect(course.problems).toHaveLength(1)
    expect(course.name).toBe('线代')
    expect(course.weekday).toBeNull()
    expect(course.slotStart).toBe(1)
    expect(course.slotEnd).toBe(2)
    expect(course.location).toBe('A101')
    expect(course.weeks).toEqual(range(1, 16))
  })

  it('`课程|?|周二|3-4|C303||1-16` → 课程名无法识别，预览标红', () => {
    const parsed = parseTimetable('课程|?|周二|3-4|C303||1-16')
    const course = parsed.courses[0]
    expect(course.problems).toHaveLength(1)
    expect(course.problems[0]?.field).toBe('name')
    expect(course.problems[0]?.message).toContain('无法识别')
    expect(course.name).toBe('')
    expect(course.weekday).toBe(2)
    expect(course.slotStart).toBe(3)
    expect(course.slotEnd).toBe(4)
    expect(course.location).toBe('C303')
    expect(course.weeks).toEqual(range(1, 16))
  })

  it('`作息|1|08:00|08:45` → 第 1 节 08:00–08:45', () => {
    const parsed = parseTimetable('作息|1|08:00|08:45')
    expect(parsed.slots).toHaveLength(1)
    const slot = parsed.slots[0]
    expect(slot.problems).toEqual([])
    expect(slot.slotNo).toBe(1)
    expect(slot.start).toBe('08:00')
    expect(slot.end).toBe('08:45')
  })

  it('`备注|体育课地点待定` → 列入备注区', () => {
    const parsed = parseTimetable('备注|体育课地点待定')
    expect(parsed.notes).toHaveLength(1)
    expect(parsed.notes[0]).toEqual({ lineNo: 1, text: '体育课地点待定' })
    expect(parsed.unknown).toEqual([])
  })

  it('空行、`#课表格式 v1` → 忽略', () => {
    const parsed = parseTimetable('\n\n#课表格式 v1\n\n')
    expect(parsed.versionFound).toBe(true)
    expect(parsed.courses).toEqual([])
    expect(parsed.slots).toEqual([])
    expect(parsed.notes).toEqual([])
    expect(parsed.unknown).toEqual([])
    expect(parsed.semester).toBeNull()
    expect(parsed.warnings).toEqual([])
  })

  it('缺少 `#课表格式 v1` 的整段文字 → 仍然尝试解析，并提示「未检测到格式版本」', () => {
    const parsed = parseTimetable(
      '课程|高等数学|周一|1-2|A301|张老师|1-16',
    )
    expect(parsed.versionFound).toBe(false)
    expect(parsed.warnings).toContain('未检测到格式版本')
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.problems).toEqual([])
  })
})

describe('prompts/课表识别.md 示例', () => {
  it('末尾示例整段解析，一处错误都没有', () => {
    const text = [
      '#课表格式 v1',
      '作息|1|08:00|08:45',
      '作息|2|08:55|09:40',
      '课程|高等数学|周一|1-2|A301|张老师|1-16',
      '课程|高等数学|周三|1-2|A301|张老师|1-16',
      '课程|体育|周四|5-6|操场||1-15单',
      '备注|英语课第10周调到周五',
    ].join('\n')
    const parsed = parseTimetable(text)
    expect(parsed.versionFound).toBe(true)
    expect(parsed.warnings).toEqual([])
    expect(parsed.semester).toBeNull()
    expect(parsed.slots).toHaveLength(2)
    expect(parsed.courses).toHaveLength(3)
    expect(parsed.notes).toEqual([
      { lineNo: 7, text: '英语课第10周调到周五' },
    ])
    expect(parsed.unknown).toEqual([])
    for (const slot of parsed.slots) expect(slot.problems).toEqual([])
    for (const course of parsed.courses) expect(course.problems).toEqual([])
    expect(parsed.courses[2]?.weeks).toEqual([
      1, 3, 5, 7, 9, 11, 13, 15,
    ])
  })
})

describe('课表解析：格式行、换行、BOM、代码块', () => {
  it('去掉开头 BOM；识别全角＃、大小写 V1、有无空格', () => {
    for (const formatLine of [
      '#课表格式 v1',
      '#课表格式 V1',
      '＃课表格式v1',
      '# 课表格式 v1',
      '   # 课表格式  V1   ',
    ]) {
      const parsed = parseTimetable(
        `\uFEFF${formatLine}\n课程|数学|周一|1-2|A101||1-4`,
      )
      expect(parsed.versionFound).toBe(true)
      expect(parsed.warnings).toEqual([])
      expect(parsed.courses).toHaveLength(1)
      expect(parsed.courses[0]?.lineNo).toBe(2)
    }
  })

  it('版本不是 1：照样解析，提示格式版本是 v2', () => {
    const parsed = parseTimetable(
      '#课表格式 v2\n课程|数学|周一|1-2|A101||1-4',
    )
    expect(parsed.versionFound).toBe(true)
    expect(parsed.warnings).toEqual(['格式版本是 v2，可能读不全'])
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.problems).toEqual([])
  })

  it('换行认 \\n、\\r\\n、\\r；空行也算行号', () => {
    const parsedLf = parseTimetable(
      `${FORMAT_LINE}\n\n课程|A|周一|1|A||1\n\n课程|B|周二|2|B||2`,
    )
    expect(parsedLf.courses.map((course) => course.lineNo)).toEqual([3, 5])
    const parsedCrlf = parseTimetable(
      `${FORMAT_LINE}\r\n\r\n课程|A|周一|1|A||1\r\n课程|B|周二|2|B||2`,
    )
    expect(parsedCrlf.courses.map((course) => course.lineNo)).toEqual([3, 4])
    const parsedCr = parseTimetable(
      `${FORMAT_LINE}\r\r课程|A|周一|1|A||1\r课程|B|周二|2|B||2`,
    )
    expect(parsedCr.courses.map((course) => course.lineNo)).toEqual([3, 4])
  })

  it('raw 保留那一行原文', () => {
    const line = '  课程 | 语文 | 周一 | 1-2 | 教室 |  | 1-4  '
    const parsed = parseTimetable(`${FORMAT_LINE}\n${line}`)
    expect(parsed.courses[0]?.raw).toBe(line)
    expect(parsed.courses[0]?.lineNo).toBe(2)
  })

  it('代码块符号那几行忽略（后面可能跟语言名）', () => {
    const parsed = parseTimetable(
      [
        '```markdown',
        FORMAT_LINE,
        '课程|数学|周一|1-2|A101||1-4',
        '```',
      ].join('\n'),
    )
    expect(parsed.versionFound).toBe(true)
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.lineNo).toBe(3)
    expect(parsed.unknown).toEqual([])
  })

  it('整段什么都没有时各数组都是空的，不报错', () => {
    const parsed = parseTimetable('')
    expect(parsed.versionFound).toBe(false)
    expect(parsed.semester).toBeNull()
    expect(parsed.slots).toEqual([])
    expect(parsed.courses).toEqual([])
    expect(parsed.notes).toEqual([])
    expect(parsed.unknown).toEqual([])
    expect(parsed.warnings).toContain('未检测到格式版本')
  })
})

describe('课表解析：看不懂的行与备注', () => {
  it('第一栏不是学期、作息、课程、备注时放进 unknown，field 是 line', () => {
    const parsed = parseTimetable('随便一行\nfoo|bar\n课程|数学|周一|1-2|A101||1-4')
    expect(parsed.unknown.map((row) => row.lineNo)).toEqual([1, 2])
    for (const row of parsed.unknown) {
      expect(row.problems).toHaveLength(1)
      expect(row.problems[0]?.field).toBe('line')
    }
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.lineNo).toBe(3)
  })

  it('备注保留第一个分隔符后面的全部原文，含里面的 |', () => {
    const parsed = parseTimetable(
      '备注|第一段 | 第二段\n备注｜ 全角 | 也保留  \n备注|   \n备注|',
    )
    expect(parsed.notes).toEqual([
      { lineNo: 1, text: '第一段 | 第二段' },
      { lineNo: 2, text: '全角 | 也保留' },
    ])
  })
})

describe('课表解析：课程栏数与 ?', () => {
  it('少了栏是一处 line 错误，写出应该 7 栏、现在几栏，能对上的照样读', () => {
    const parsed = parseTimetable('课程|高数|周一|1-2|A301|张老师')
    const course = parsed.courses[0]
    const lineProblems = course.problems.filter(
      (problem) => problem.field === 'line',
    )
    expect(lineProblems).toHaveLength(1)
    expect(lineProblems[0]?.message).toContain('7')
    expect(lineProblems[0]?.message).toContain('6')
    expect(course.problems).toHaveLength(1)
    expect(course.name).toBe('高数')
    expect(course.weekday).toBe(1)
    expect(course.slotStart).toBe(1)
    expect(course.slotEnd).toBe(2)
    expect(course.location).toBe('A301')
    expect(course.teacher).toBe('张老师')
    expect(course.weeks).toBeNull()
  })

  it('多了栏是一处 line 错误，写出应该 7 栏、现在几栏，前面对得上的照样读', () => {
    const parsed = parseTimetable(
      '课程|高数|周一|1-2|A301|张老师|1-16|多出来',
    )
    const course = parsed.courses[0]
    const lineProblems = course.problems.filter(
      (problem) => problem.field === 'line',
    )
    expect(lineProblems).toHaveLength(1)
    expect(lineProblems[0]?.message).toContain('7')
    expect(lineProblems[0]?.message).toContain('8')
    expect(course.name).toBe('高数')
    expect(course.weeks).toEqual(range(1, 16))
  })

  it('结尾多出来的空栏不算多', () => {
    const parsed = parseTimetable(
      '课程|高数|周一|1-2|A301|张老师|1-16|',
    )
    expect(parsed.courses[0]?.problems).toEqual([])
    expect(parsed.courses[0]?.weeks).toEqual(range(1, 16))
  })

  it('课程名必填', () => {
    const parsed = parseTimetable('课程||周一|1-2|A301||1-16')
    const course = parsed.courses[0]
    expect(course.problems).toContainEqual({
      field: 'name',
      message: '课程名不能为空',
    })
    expect(course.name).toBe('')
    expect(course.weekday).toBe(1)
    expect(course.weeks).toEqual(range(1, 16))
  })

  it('含 ? 或 ？ 的任何一栏各算一处错误，其他栏照样读', () => {
    const parsed = parseTimetable(
      '课程|?|？|1-?|A?|？老师|1-4?',
    )
    const course = parsed.courses[0]
    expect(course.problems.map((problem) => problem.field)).toEqual([
      'name',
      'weekday',
      'slots',
      'location',
      'teacher',
      'weeks',
    ])
    expect(course.name).toBe('')
    expect(course.weekday).toBeNull()
    expect(course.slotStart).toBeNull()
    expect(course.slotEnd).toBeNull()
    expect(course.location).toBe('')
    expect(course.teacher).toBe('')
    expect(course.weeksText).toBe('1-4?')
    expect(course.weeks).toBeNull()
  })
})

describe('课表解析：星期、节次、周次', () => {
  it('星期认周一到周日、周天、星期一到星期日、星期天、礼拜一到礼拜日、礼拜天、1 到 7、全角数字', () => {
    const cases: Array<[string, number]> = [
      ['周一', 1],
      ['周二', 2],
      ['周三', 3],
      ['周四', 4],
      ['周五', 5],
      ['周六', 6],
      ['周日', 7],
      ['周天', 7],
      ['星期一', 1],
      ['星期二', 2],
      ['星期三', 3],
      ['星期四', 4],
      ['星期五', 5],
      ['星期六', 6],
      ['星期日', 7],
      ['星期天', 7],
      ['礼拜一', 1],
      ['礼拜二', 2],
      ['礼拜三', 3],
      ['礼拜四', 4],
      ['礼拜五', 5],
      ['礼拜六', 6],
      ['礼拜日', 7],
      ['礼拜天', 7],
      ['1', 1],
      ['2', 2],
      ['3', 3],
      ['4', 4],
      ['5', 5],
      ['6', 6],
      ['7', 7],
      ['１', 1],
      ['７', 7],
    ]
    for (const [text, expected] of cases) {
      const parsed = parseTimetable(`课程|数学|${text}|1-2|A101||1-4`)
      expect(parsed.courses[0]?.weekday).toBe(expected)
      expect(parsed.courses[0]?.problems).toEqual([])
    }
  })

  it('认不出来的星期原样写进提示', () => {
    for (const raw of ['8', '0', '星期八', '礼拜八', '周八']) {
      const parsed = parseTimetable(`课程|数学|${raw}|1-2|A101||1-4`)
      expect(parsed.courses[0]?.problems).toContainEqual({
        field: 'weekday',
        message: `星期「${raw}」无法识别`,
      })
    }
  })

  it('节次认 1-2、第1-2节、第1节、3 和各种横线、空格、全角数字', () => {
    const cases: Array<[string, number, number]> = [
      ['1-2', 1, 2],
      ['第1-2节', 1, 2],
      ['第1节', 1, 1],
      ['3', 3, 3],
      ['1～2', 1, 2],
      ['第 1 - 2 节', 1, 2],
      ['２－３', 2, 3],
      ['1—2', 1, 2],
    ]
    for (const [text, start, end] of cases) {
      const parsed = parseTimetable(`课程|数学|周一|${text}|A101||1-4`)
      const course = parsed.courses[0]
      expect(course?.problems).toEqual([])
      expect(course?.slotStart).toBe(start)
      expect(course?.slotEnd).toBe(end)
    }
  })

  it('节次越界、倒着写、小数、无法识别都报错', () => {
    for (const raw of ['0', '31', '2-1', '1.5', 'abc', '?', '']) {
      const parsed = parseTimetable(`课程|数学|周一|${raw}|A101||1-4`)
      const course = parsed.courses[0]
      const slotProblems = course?.problems.filter(
        (problem) => problem.field === 'slots',
      )
      expect(slotProblems).toHaveLength(1)
      if (raw.includes('?')) {
        expect(course?.problems).toHaveLength(1)
      }
      expect(course?.slotStart).toBeNull()
      expect(course?.slotEnd).toBeNull()
    }
    const reversed = parseTimetable('课程|数学|周一|2-1|A101||1-4')
    expect(reversed.courses[0]?.problems[0]?.message).toContain('前后写反了')
  })

  it('周次用 parseWeeks，weeksText 留用户原文；超出学期周数不在这里报', () => {
    const parsed = parseTimetable(
      [
        '学期|2026秋|2026-09-07|18',
        '课程|数学|周一|1-2|A101||1-20',
      ].join('\n'),
    )
    const course = parsed.courses[0]
    expect(course?.problems).toEqual([])
    expect(course?.weeksText).toBe('1-20')
    expect(course?.weeks).toEqual(range(1, 20))
    expect(parsed.semester?.problems).toEqual([])
    if (course?.weeks && parsed.semester?.weeks) {
      expect(weeksBeyond(course.weeks, parsed.semester.weeks)).toEqual([
        19, 20,
      ])
    }
    const bad = parseTimetable('课程|数学|周一|1-2|A101||16-1')
    expect(bad.courses[0]?.problems).toEqual([
      { field: 'weeks', message: '周次「16-1」前后写反了' },
    ])
    expect(bad.courses[0]?.weeksText).toBe('16-1')
    expect(bad.courses[0]?.weeks).toBeNull()
  })

  it('一行有几处错就列几处', () => {
    const parsed = parseTimetable('课程|线代|周八|2-1|A101||16-1')
    const course = parsed.courses[0]
    expect(course.problems.map((problem) => problem.field)).toEqual([
      'weekday',
      'slots',
      'weeks',
    ])
    expect(course.name).toBe('线代')
    expect(course.location).toBe('A101')
  })
})

describe('课表解析：返工新增写法与空格', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }

  it('周次带周、第…周、单双周都能通过整行识别', () => {
    const odds = [1, 3, 5, 7, 9, 11, 13, 15]
    const cases: Array<[string, number[]]> = [
      ['1-16周(单)', odds],
      ['1-15周（单）', odds],
      ['1-15周单', odds],
      ['1-15周单周', odds],
      ['第1周-第16周', range(1, 16)],
      ['1周-16周', range(1, 16)],
    ]
    for (const [text, weeks] of cases) {
      const parsed = parseTimetable(`课程|数学|周一|1-2|A101||${text}`)
      expect(parsed.courses[0]?.problems).toEqual([])
      expect(parsed.courses[0]?.weeks).toEqual(weeks)
    }
  })

  it('节次认 第1节-第2节、逗号顿号连写、新横线', () => {
    const cases: Array<[string, number, number]> = [
      ['第1节-第2节', 1, 2],
      ['1、2节', 1, 2],
      ['1,2,3', 1, 3],
      ['1，2，3', 1, 3],
      ['1、2、3节', 1, 3],
      ['第1节\u2010第2节', 1, 2],
      ['1\u22122', 1, 2],
      ['1\u20112', 1, 2],
    ]
    for (const [text, start, end] of cases) {
      const parsed = parseTimetable(`课程|数学|周一|${text}|A101||1-4`)
      const course = parsed.courses[0]
      expect(course?.problems).toEqual([])
      expect(course?.slotStart).toBe(start)
      expect(course?.slotEnd).toBe(end)
    }
  })

  it('节次 1,3 不是连着的，报错并提示分成两行', () => {
    const parsed = parseTimetable('课程|数学|周一|1,3|A101||1-4')
    const course = parsed.courses[0]
    expect(course?.problems).toContainEqual({
      field: 'slots',
      message: '节次「1,3」不是连着的，请分成两行',
    })
    expect(course?.slotStart).toBeNull()
    expect(course?.slotEnd).toBeNull()
    for (const raw of ['1、3', '1,2,4', '2,1']) {
      const row = parseTimetable(`课程|数学|周一|${raw}|A101||1-4`)
      expect(row.courses[0]?.problems).toContainEqual({
        field: 'slots',
        message: `节次「${raw}」不是连着的，请分成两行`,
      })
      expect(row.courses[0]?.slotStart).toBeNull()
      expect(row.courses[0]?.slotEnd).toBeNull()
    }
  })

  it('隔着空格的数字不再拼成一个数：节次、作息节次、总周数、时间', () => {
    for (const gap of ['  ', ' ', '\t', '\u3000']) {
      const slot = parseTimetable(`课程|数学|周一|1${gap}2|A101||1-4`)
      expect(
        slot.courses[0]?.problems.some((p) => p.field === 'slots'),
      ).toBe(true)
      expect(slot.courses[0]?.slotStart).toBeNull()
      expect(slot.courses[0]?.slotEnd).toBeNull()

      const slotNo = parseTimetable(`作息|1${gap}2|08:00|08:45`)
      expect(
        slotNo.slots[0]?.problems.some((p) => p.field === 'slotNo'),
      ).toBe(true)
      expect(slotNo.slots[0]?.slotNo).toBeNull()

      const weekCount = parseTimetable(`学期|2026秋|2026-09-07|1${gap}8`)
      expect(
        weekCount.semester?.problems.some((p) => p.field === 'weekCount'),
      ).toBe(true)
      expect(weekCount.semester?.weeks).toBeNull()

      const time = parseTimetable(`作息|1|0${gap}8:00|08:45`)
      expect(
        time.slots[0]?.problems.some((p) => p.field === 'startTime'),
      ).toBe(true)
      expect(time.slots[0]?.start).toBeNull()
    }

    const weeks = parseTimetable('课程|数学|周一|1-2|A101||1   6-18')
    expect(weeks.courses[0]?.weeks).toBeNull()
    expect(
      weeks.courses[0]?.problems.some((p) => p.field === 'weeks'),
    ).toBe(true)
  })

  it('作息节次认 第1节、1节、第 1 节', () => {
    for (const raw of ['第1节', '1节', '第 1 节']) {
      const parsed = parseTimetable(`作息|${raw}|08:00|08:45`)
      expect(parsed.slots[0]?.problems).toEqual([])
      expect(parsed.slots[0]?.slotNo).toBe(1)
    }
  })

  it('整行两头带竖线的表格写法去掉最前面的竖线再读', () => {
    const parsed = parseTimetable(
      [
        '| 学期 | 2026秋 | 2026-09-07 | 18 |',
        '| 作息 | 第1节 | 08:00 | 08:45 |',
        '| 课程 | 体育 | 周三 | 1-2 | 操场 |  | 1-16 |',
        '| 备注 | 体育课地点待定 |',
      ].join('\n'),
    )
    expect(parsed.semester?.problems).toEqual([])
    expect(parsed.semester?.name).toBe('2026秋')
    expect(parsed.semester?.startDate).toBe('2026-09-07')
    expect(parsed.semester?.weeks).toBe(18)
    expect(parsed.slots).toHaveLength(1)
    expect(parsed.slots[0]?.problems).toEqual([])
    expect(parsed.slots[0]?.slotNo).toBe(1)
    expect(parsed.courses).toHaveLength(1)
    const course = parsed.courses[0]
    expect(course?.problems).toEqual([])
    expect(course?.name).toBe('体育')
    expect(course?.weekday).toBe(3)
    expect(course?.slotStart).toBe(1)
    expect(course?.slotEnd).toBe(2)
    expect(course?.location).toBe('操场')
    expect(course?.teacher).toBe('')
    expect(course?.weeks).toEqual(range(1, 16))
    expect(parsed.notes).toHaveLength(1)
    expect(parsed.notes[0]?.text).toContain('体育课地点待定')
    expect(parsed.unknown).toEqual([])

    const fullWidth = parseTimetable(
      '｜ 课程 ｜ 语文 ｜ 周一 ｜ 1-2 ｜ 教室 ｜  ｜ 1-4 ｜',
    )
    expect(fullWidth.courses[0]?.problems).toEqual([])
    expect(fullWidth.courses[0]?.name).toBe('语文')
  })
})

describe('课表解析：第 2 次返工（反引号、开始日期、看不见字符、更多写法）', () => {
  const range = (from: number, to: number): number[] => {
    const result: number[] = []
    for (let value = from; value <= to; value += 1) result.push(value)
    return result
  }
  const odds = [1, 3, 5, 7, 9, 11, 13, 15]

  it('行首三个反引号后面是课程内容时，去掉反引号照常读，raw 留原文', () => {
    const line = '```课程|甲课|周一|1-2|A101|张老师|1-16'
    const parsed = parseTimetable(line)
    expect(parsed.courses).toHaveLength(1)
    const course = parsed.courses[0]
    expect(course?.problems).toEqual([])
    expect(course?.name).toBe('甲课')
    expect(course?.weekday).toBe(1)
    expect(course?.slotStart).toBe(1)
    expect(course?.slotEnd).toBe(2)
    expect(course?.location).toBe('A101')
    expect(course?.teacher).toBe('张老师')
    expect(course?.weeks).toEqual(range(1, 16))
    expect(course?.raw).toBe(line)
    expect(parsed.unknown).toEqual([])
  })

  it('行尾粘着三个反引号也去掉再读，备注也一样', () => {
    const courseLine = '课程|乙课|周二|3-4|B202|李老师|1-16```'
    const noteLine = '备注|地点待定```'
    const parsed = parseTimetable(
      [FORMAT_LINE, courseLine, noteLine].join('\n'),
    )
    expect(parsed.courses).toHaveLength(1)
    const course = parsed.courses[0]
    expect(course?.problems).toEqual([])
    expect(course?.name).toBe('乙课')
    expect(course?.weekday).toBe(2)
    expect(course?.weeks).toEqual(range(1, 16))
    expect(course?.raw).toBe(courseLine)
    expect(parsed.notes).toEqual([{ lineNo: 3, text: '地点待定' }])

    const wrapped = parseTimetable(
      '```课程|丙课|周三|5-6|C303||1-8```',
    )
    expect(wrapped.courses[0]?.problems).toEqual([])
    expect(wrapped.courses[0]?.name).toBe('丙课')
    expect(wrapped.courses[0]?.weeks).toEqual(range(1, 8))
  })

  it('整行只有三个或更多反引号加可选语言名才忽略', () => {
    const parsed = parseTimetable(
      [
        '```',
        '````',
        '```markdown',
        '```c++',
        '```text_1',
        '```objective-c',
        '```课程|甲课|周一|1-2|A101|张老师|1-16',
        '```',
      ].join('\n'),
    )
    expect(parsed.versionFound).toBe(false)
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.lineNo).toBe(7)
    expect(parsed.courses[0]?.name).toBe('甲课')
    expect(parsed.courses[0]?.problems).toEqual([])
    expect(parsed.unknown).toEqual([])
  })

  it('开始日期认多种分隔符、中文年月日、全角数字，统一成 YYYY-MM-DD', () => {
    for (const raw of [
      '2026-9-7',
      '2026/09/07',
      '2026/9/7',
      '2026.9.7',
      '2026年9月7日',
      '２０２６－９－７',
      '２０２６／０９／０７',
      '２０２６年９月７日',
    ]) {
      const parsed = parseTimetable(`学期|2026秋|${raw}|18`)
      expect(parsed.semester?.problems).toEqual([])
      expect(parsed.semester?.startDate).toBe('2026-09-07')
      expect(parsed.semester?.weeks).toBe(18)
    }
  })

  it('开始日期格式认得但日子不存在：写「不是真实日期」', () => {
    for (const raw of ['2026-02-30', '2026/2/30', '2026年2月30日', '2026-13-01']) {
      const parsed = parseTimetable(`学期|2026秋|${raw}|18`)
      expect(parsed.semester?.problems).toEqual([
        {
          field: 'startDate',
          message: `开始日期「${raw}」不是真实日期`,
        },
      ])
      expect(parsed.semester?.startDate).toBeNull()
    }
  })

  it('开始日期格式认不得：写「看不懂，请写成 2026-09-07 这样」', () => {
    for (const raw of ['2026-09', 'abc', '2026年9月', '2026/09/07/1', '?']) {
      const parsed = parseTimetable(`学期|2026秋|${raw}|18`)
      expect(parsed.semester?.problems).toEqual([
        {
          field: 'startDate',
          message: `开始日期「${raw}」看不懂，请写成 2026-09-07 这样`,
        },
      ])
      expect(parsed.semester?.startDate).toBeNull()
    }
  })

  it('看不见的字符行首、行中都去掉，raw 留原文', () => {
    const line =
      '\uFEFF\u200B课程|数\u200C学|周\u200D一|1\u2060-2|A\u200B101|张\u200C老师|1-16'
    const parsed = parseTimetable([FORMAT_LINE, line].join('\n'))
    expect(parsed.versionFound).toBe(true)
    expect(parsed.warnings).toEqual([])
    expect(parsed.courses).toHaveLength(1)
    const course = parsed.courses[0]
    expect(course?.problems).toEqual([])
    expect(course?.name).toBe('数学')
    expect(course?.weekday).toBe(1)
    expect(course?.slotStart).toBe(1)
    expect(course?.slotEnd).toBe(2)
    expect(course?.location).toBe('A101')
    expect(course?.teacher).toBe('张老师')
    expect(course?.weeks).toEqual(range(1, 16))
    expect(course?.raw).toBe(line)

    const formatWithInvisible = parseTimetable(
      '\u200B#课表格式\u200C v1\n\u200B课程|数学|周一|1-2|A101||1-4',
    )
    expect(formatWithInvisible.versionFound).toBe(true)
    expect(formatWithInvisible.courses).toHaveLength(1)
    expect(formatWithInvisible.courses[0]?.problems).toEqual([])
  })

  it('星期认周1到周7、星期1、礼拜1', () => {
    const cases: Array<[string, number]> = [
      ['周1', 1],
      ['周2', 2],
      ['周3', 3],
      ['周4', 4],
      ['周5', 5],
      ['周6', 6],
      ['周7', 7],
      ['星期1', 1],
      ['星期7', 7],
      ['礼拜1', 1],
      ['礼拜7', 7],
      ['周１', 1],
    ]
    for (const [text, expected] of cases) {
      const parsed = parseTimetable(`课程|数学|${text}|1-2|A101||1-4`)
      expect(parsed.courses[0]?.problems).toEqual([])
      expect(parsed.courses[0]?.weekday).toBe(expected)
    }
  })

  it('总周数认 18周、共18周、全角数字', () => {
    const cases: Array<[string, number]> = [
      ['18周', 18],
      ['共18周', 18],
      ['共 18 周', 18],
      ['１８周', 18],
      ['共１８周', 18],
    ]
    for (const [text, expected] of cases) {
      const parsed = parseTimetable(`学期|2026秋|2026-09-07|${text}`)
      expect(parsed.semester?.problems).toEqual([])
      expect(parsed.semester?.weeks).toBe(expected)
    }
  })

  it('周次更多写法通过整行识别', () => {
    const cases: Array<[string, number[]]> = [
      ['(1-16周)', range(1, 16)],
      ['(1-16)', range(1, 16)],
      ['1-16（周）', range(1, 16)],
      ['1-15(单)周', odds],
      ['1——16', range(1, 16)],
      ['1至16周', range(1, 16)],
      ['1到16周', range(1, 16)],
    ]
    for (const [text, weeks] of cases) {
      const parsed = parseTimetable(`课程|数学|周一|1-2|A101||${text}`)
      expect(parsed.courses[0]?.problems).toEqual([])
      expect(parsed.courses[0]?.weeks).toEqual(weeks)
    }
  })

  it('周次 `1-16周.` 写无法识别；`1.5` 写不是整数', () => {
    const trailingDot = parseTimetable(
      '课程|数学|周一|1-2|A101||1-16周.',
    )
    expect(trailingDot.courses[0]?.problems).toEqual([
      { field: 'weeks', message: '周次「1-16周.」无法识别' },
    ])
    const decimal = parseTimetable('课程|数学|周一|1-2|A101||1.5')
    expect(decimal.courses[0]?.problems).toEqual([
      { field: 'weeks', message: '周次「1.5」不是整数' },
    ])
  })

  it('节次认 1-2小节、1至2节、1——2', () => {
    const cases: Array<[string, number, number]> = [
      ['1-2小节', 1, 2],
      ['第1-2小节', 1, 2],
      ['1至2节', 1, 2],
      ['1到2节', 1, 2],
      ['1——2', 1, 2],
    ]
    for (const [text, start, end] of cases) {
      const parsed = parseTimetable(`课程|数学|周一|${text}|A101||1-4`)
      const course = parsed.courses[0]
      expect(course?.problems).toEqual([])
      expect(course?.slotStart).toBe(start)
      expect(course?.slotEnd).toBe(end)
    }
  })

  it('第 2 次返工新增写法一行 10 万字也在 1 秒内', () => {
    const lines = [
      '`'.repeat(100000),
      `\`\`\`课程|${'甲'.repeat(99990)}|周一|1-2|A101||1-16`,
      `课程|数学|周一|1-2|A101||${'1至16周'.repeat(20000)}`,
      `课程|数学|周一|${'1——2'.repeat(30000)}|A101||1-16`,
      `学期|2026秋|${'2026年9月7日'.repeat(10000)}|18`,
      `课程|数学|周一|1-2|A101||${'1-16周.'.repeat(15000)}`,
      `\u200B课程|数学|周一|1-2|A101||${'1\u200B-16'.repeat(20000)}`,
    ]
    for (const line of lines) {
      const startedAt = Date.now()
      parseTimetable(line)
      expect(Date.now() - startedAt).toBeLessThan(1000)
    }
  }, 30000)
})

describe('课表解析：作息', () => {
  it('时间认 8:00、08:00、全角冒号，统一成 08:00', () => {
    const parsed = parseTimetable(
      [
        '作息|1|8:00|8:45',
        '作息|2|08:00|08:45',
        '作息|3|０８：００|０８：４５',
      ].join('\n'),
    )
    expect(parsed.slots).toHaveLength(3)
    expect(parsed.slots[0]).toMatchObject({
      slotNo: 1,
      start: '08:00',
      end: '08:45',
      problems: [],
    })
    expect(parsed.slots[1]).toMatchObject({
      slotNo: 2,
      start: '08:00',
      end: '08:45',
      problems: [],
    })
    expect(parsed.slots[2]).toMatchObject({
      slotNo: 3,
      start: '08:00',
      end: '08:45',
      problems: [],
    })
  })

  it('节次只能是 1 到 30', () => {
    for (const raw of ['0', '31', 'abc', '1.5', '?', '']) {
      const parsed = parseTimetable(`作息|${raw}|08:00|08:45`)
      const slot = parsed.slots[0]
      expect(slot?.problems.filter((p) => p.field === 'slotNo')).toHaveLength(1)
      expect(slot?.slotNo).toBeNull()
      expect(slot?.start).toBe('08:00')
      expect(slot?.end).toBe('08:45')
    }
  })

  it('结束要晚于开始；时间不合法报错', () => {
    for (const [start, end] of [
      ['08:45', '08:45'],
      ['09:00', '08:45'],
    ]) {
      const parsed = parseTimetable(`作息|1|${start}|${end}`)
      const slot = parsed.slots[0]
      expect(slot?.problems).toContainEqual({
        field: 'endTime',
        message: '结束时间要晚于开始时间',
      })
      expect(slot?.start).toBe(start)
      expect(slot?.end).toBe(end)
    }
    const bad = parseTimetable('作息|1|25:00|08:99')
    expect(bad.slots[0]?.start).toBeNull()
    expect(bad.slots[0]?.end).toBeNull()
    expect(bad.slots[0]?.problems.map((p) => p.field)).toEqual([
      'startTime',
      'endTime',
    ])
  })

  it('同一节写了两次，后面那行报错', () => {
    const parsed = parseTimetable(
      '作息|1|08:00|08:45\n作息|1|09:00|09:45',
    )
    expect(parsed.slots).toHaveLength(2)
    expect(parsed.slots[0]?.problems).toEqual([])
    expect(parsed.slots[1]?.problems).toHaveLength(1)
    expect(parsed.slots[1]?.problems[0]?.field).toBe('slotNo')
    expect(parsed.slots[1]?.slotNo).toBe(1)
  })
})

describe('课表解析：学期', () => {
  it('名称必填；开始日期是周一；总周数 1 到 60', () => {
    const parsed = parseTimetable('学期|2026秋|2026-09-07|18')
    expect(parsed.semester).toMatchObject({
      name: '2026秋',
      startDate: '2026-09-07',
      weeks: 18,
      problems: [],
    })
  })

  it('名称空、开始日期无效、总周数越界分别报错，认不出的为空', () => {
    const parsed = parseTimetable('学期||2026-02-30|0')
    const semester = parsed.semester
    expect(semester?.problems.map((p) => p.field)).toEqual([
      'name',
      'startDate',
      'weekCount',
    ])
    expect(semester?.name).toBe('')
    expect(semester?.startDate).toBeNull()
    expect(semester?.weeks).toBeNull()
    for (const raw of ['61', '1.5', '?', '']) {
      const row = parseTimetable(`学期|2026秋|2026-09-07|${raw}`)
      expect(row.semester?.weeks).toBeNull()
      expect(
        row.semester?.problems.filter((p) => p.field === 'weekCount'),
      ).toHaveLength(1)
    }
  })

  it('开始日期是真实日期但不是周一：填上日期，同时写明那天是周几', () => {
    const parsed = parseTimetable('学期|2026秋|2026-09-08|18')
    const semester = parsed.semester
    expect(semester?.startDate).toBe('2026-09-08')
    expect(semester?.weeks).toBe(18)
    expect(semester?.problems).toHaveLength(1)
    expect(semester?.problems[0]?.field).toBe('startDate')
    expect(semester?.problems[0]?.message).toContain('周二')
  })

  it('学期写了两次：用第一次的，后面的放进 unknown 并写明原因', () => {
    const parsed = parseTimetable(
      [
        '学期|2026秋|2026-09-07|18',
        '学期|2027春|2026-02-23|20',
      ].join('\n'),
    )
    expect(parsed.semester?.name).toBe('2026秋')
    expect(parsed.unknown).toHaveLength(1)
    expect(parsed.unknown[0]?.lineNo).toBe(2)
    expect(parsed.unknown[0]?.raw).toBe('学期|2027春|2026-02-23|20')
    expect(parsed.unknown[0]?.problems).toHaveLength(1)
    expect(parsed.unknown[0]?.problems[0]?.field).toBe('line')
    expect(parsed.unknown[0]?.problems[0]?.message).toContain('学期')
  })

  it('学期栏数不对时报 line 错误', () => {
    const parsed = parseTimetable('学期|2026秋|2026-09-07')
    const lineProblems = parsed.semester?.problems.filter(
      (p) => p.field === 'line',
    )
    expect(lineProblems).toHaveLength(1)
    expect(parsed.semester?.name).toBe('2026秋')
    expect(parsed.semester?.startDate).toBe('2026-09-07')
    expect(parsed.semester?.weeks).toBeNull()
    expect(parsed.semester?.problems).toHaveLength(1)
  })
})

describe('课表解析：性能', () => {
  it('1 万行能很快返回', () => {
    const lines = [FORMAT_LINE]
    for (let index = 0; index < 10000; index += 1) {
      lines.push(`课程|课程${index}|周一|1-2|A${index}||1-16`)
    }
    const startedAt = Date.now()
    const parsed = parseTimetable(lines.join('\n'))
    const elapsed = Date.now() - startedAt
    expect(parsed.courses).toHaveLength(10000)
    expect(parsed.courses[9999]?.problems).toEqual([])
    expect(elapsed).toBeLessThan(4000)
  }, 20000)

  it('一行 10 万个字也能很快返回', () => {
    const text = [
      FORMAT_LINE,
      `课程|${'长长长'.repeat(33334)}|周一|1-2|A101||1-16`,
      `备注|${'备注'.repeat(50000)}`,
    ].join('\n')
    const startedAt = Date.now()
    const parsed = parseTimetable(text)
    const elapsed = Date.now() - startedAt
    expect(parsed.courses).toHaveLength(1)
    expect(parsed.courses[0]?.problems).toEqual([])
    expect(parsed.notes[0]?.text.length).toBe(100000)
    expect(elapsed).toBeLessThan(2000)
  }, 20000)

  it('格式行 10 万个空格再加别的字、井号加空格都很快', () => {
    const lines = [
      `#课表格式${' '.repeat(100000)}1x`,
      `#${' '.repeat(100000)}`,
      `#${' '.repeat(100000)}x`,
    ]
    for (const line of lines) {
      const startedAt = Date.now()
      parseTimetable(line)
      expect(Date.now() - startedAt).toBeLessThan(1000)
    }
  }, 20000)

  it('数字、空格、横线、括号、逗号各重复 10 万次都很快', () => {
    for (const char of ['1', ' ', '-', '(', ',']) {
      const repeated = char.repeat(100000)
      const lines = [
        repeated,
        `课程|数学|周一|${repeated}|A101||1-4`,
        `课程|数学|周一|1-2|A101||${repeated}`,
      ]
      for (const line of lines) {
        const startedAt = Date.now()
        parseTimetable(line)
        expect(Date.now() - startedAt).toBeLessThan(1000)
      }
    }
  }, 30000)
})

describe('随机测试：不抛错，周次合法', () => {
  it('固定随机种子 5000 段乱拼字符，parseWeeks 和 parseTimetable 都不抛错', () => {
    let seed = 20261215
    const random = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296
      return seed / 4294967296
    }
    const alphabet = [
      '0', '1', '2', '3', '5', '6', '9', '１', '２', '０',
      '第', '周', '单', '双', '节', '课', '程', '作', '息', '学', '期', '备', '注',
      '-', '－', '–', '—', '~', '～', ',', '，', '、', '(', ')', '（', '）',
      '|', '｜', ':', '：', ' ', '\u3000', '\t', '\n', '\r', '?', '？',
      '#', '＃', '`', 'v', 'V', '1', '2', 'a', 'b', '周八', '16-1',
      '2026-09-07', '08:00', '08:45',
    ]
    const makeRandomText = () => {
      const length = Math.floor(random() * 80)
      let result = ''
      for (let index = 0; index < length; index += 1) {
        result += alphabet[Math.floor(random() * alphabet.length)]
      }
      return result
    }

    for (let index = 0; index < 5000; index += 1) {
      const text = makeRandomText()
      const weeksResult = parseWeeks(text)
      if (weeksResult.ok) {
        const weeks = weeksResult.weeks
        expect(weeks.length).toBeGreaterThan(0)
        for (const week of weeks) {
          expect(Number.isInteger(week)).toBe(true)
          expect(week).toBeGreaterThanOrEqual(1)
          expect(week).toBeLessThanOrEqual(60)
        }
        expect(new Set(weeks).size).toBe(weeks.length)
        expect(weeks).toEqual([...weeks].sort((a, b) => a - b))
      }

      const parsed = parseTimetable(text)
      for (const course of parsed.courses) {
        if (course.weeks !== null) {
          for (const week of course.weeks) {
            expect(Number.isInteger(week)).toBe(true)
            expect(week).toBeGreaterThanOrEqual(1)
            expect(week).toBeLessThanOrEqual(60)
          }
          expect(new Set(course.weeks).size).toBe(course.weeks.length)
          expect(course.weeks).toEqual(
            [...course.weeks].sort((a, b) => a - b),
          )
        }
      }
    }
  }, 20000)
})
