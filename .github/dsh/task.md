# 任务 1b-01、1e-01、1e-05 的计算部分：连续打卡、教学周和周次、课表文字解析

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，三个文件三个提交，提交说明写 `[1b-01] …`、`[1e-01] …`、`[1e-05] …`。**提交说明里不要写「[派发DSH]」。**
- 总时间 80 分钟。仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、学校、网址、密钥。测试里的老师只用 docs 里的「张老师」或明显是编的。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/07-测试标准答案.md` 第 4 节、第 6 节（**标准答案，结果以它为准，不能改这个文件**）；`docs/01-需求.md` 的「1b 打卡」「1e 课表」；`docs/04-数据设计.md` 第 4、6 节；`prompts/课表识别.md`；`shared/logic/dateTime.ts`（日期计算用它，别自己写一套）。

## 三、只能新建

`shared/logic/streak.ts`、`shared/logic/weeks.ts`、`shared/logic/timetable-parse.ts`，和各自的 `*.test.ts`。

**别的文件一个都不改**：不建表、不加接口、不做界面、不加依赖。只写纯函数：不读现在的时间，「今天」一律从参数传进来；传进来的数组、对象不能改。

先把 07 的用例原样写成测试，再写代码。

## 四、streak.ts

- `computeStreak({ dates, restDays, today })` 返回 `{ current, longest }`。
  - 日期是 `YYYY-MM-DD`，可能乱序、有重复；不是真实日期的、晚于今天的都忽略，不报错。
  - 从今天往回数：今天还没打不算断；休息日跳过，不计入也不中断；其余没打的日子就断。
  - 休息日当天也打了的，照样算 1 天。
  - 「最长」用同一套规则，跨休息日算连着；最长不会小于当前。
  - 只有休息日、一次没打：0 和 0。
  - 打了 20 年（约 7300 天）也要一下算完，不能每一天都把整个数组找一遍。
- `canCheckIn(date, today)`：今天和昨天返回 `{ ok: true }`；更早的 `{ ok: false, message: '只能补打前一天' }`；以后的 `{ ok: false, message: '还没到这一天' }`；日期不对的 `{ ok: false, message: '日期不对' }`。跨月、跨年、闰年 3 月 1 日都要测。

## 五、weeks.ts

- `teachingWeek(date, { startDate, weeks })`：返回第几周，不在学期内返回 `null`。
- `parseWeeks(text)`：返回 `{ ok: true, weeks: number[] }`（从小到大、不重复）或 `{ ok: false, message: string }`，**不抛错**。
  - 除了 07 的写法，还要认：`第3周`、`1-16周`、`1-15单周`、`1-15（单）`、逗号写成 `，` 或 `、`、横线写成 `－` `–` `—` `~` `～`、数字和符号前后有空格、全角数字。
  - 「单」「双」只管它自己那一段：`1-8,10-16双` 是 1 到 8 和 10、12、14、16。
  - 周次只能是 1 到 60 的整数。0、负数、小数、超过 60、倒着写（`16-1`）、空的、只有逗号、中间多了逗号、`?`、别的文字都是错误。不能先生成一个很大的数组再检查。
  - 选了单双周以后一周都不剩（`2单`）是错误。
  - 每种错误一句人话，写出原文，例如「周次「16-1」前后写反了」。
- `weeksBeyond(weeks, total)`：返回超出学期周数的那几周，没有就是空数组。`1-20` 在 18 周的学期里是 `[19, 20]`。

## 六、timetable-parse.ts

`parseTimetable(text)`，**任何文字都不能抛错**，返回：

```ts
export type TimetableField =
  | 'name' | 'weekday' | 'slots' | 'location' | 'teacher' | 'weeks'
  | 'startDate' | 'weekCount' | 'slotNo' | 'startTime' | 'endTime' | 'line'
export interface TimetableProblem { field: TimetableField; message: string }
export interface ParsedRow { lineNo: number; raw: string; problems: TimetableProblem[] }
export interface ParsedCourse extends ParsedRow {
  name: string; weekday: number | null; slotStart: number | null; slotEnd: number | null
  location: string; teacher: string; weeksText: string; weeks: number[] | null
}
export interface ParsedSlot extends ParsedRow { slotNo: number | null; start: string | null; end: string | null }
export interface ParsedSemester extends ParsedRow { name: string; startDate: string | null; weeks: number | null }
export interface ParsedNote { lineNo: number; text: string }
export interface ParsedTimetable {
  versionFound: boolean
  semester: ParsedSemester | null
  slots: ParsedSlot[]
  courses: ParsedCourse[]
  notes: ParsedNote[]
  unknown: ParsedRow[]   // 看不懂的行
  warnings: string[]     // 整段的提示
}
```

- `problems` 空的才算能导入。**一行有几处错就列几处**，认得出来的栏照样填上，认不出来的是 `null`。`lineNo` 从 1 数，按用户贴进来的原文数，空行也算。`raw` 是那一行的原文。
- 分隔符 `|` 和 `｜` 都认，每一栏去掉前后空格（含全角空格）。换行认 `\n`、`\r\n`、`\r`，开头的 BOM 去掉。
- 忽略：空行、`#课表格式 v1`（`#` 可以是全角 `＃`，中间有没有空格都行，`V1` 也行）、代码块符号那几行（三个反引号开头，后面可能跟语言名）。
- 没有格式行：照样解析，`warnings` 加「未检测到格式版本」。版本不是 1：照样解析，`warnings` 加「格式版本是 v2，可能读不全」（数字照实写），`versionFound` 是 `true`。
- 第一栏决定这一行是什么：学期、作息、课程、备注。都不是的放进 `unknown`，`field` 是 `line`。整段什么都没有时，各数组都是空的，不报错。
- **课程**：7 栏（含第一栏）。少了或多了都是一处 `line` 错误，写出应该有几栏、现在几栏，能对上的栏照样读；结尾多出来的空栏不算多。
  - 课程名必填。含 `?` 或 `？` 的任何一栏都算无法识别，那一栏一处错误。老师、地点可以空着。
  - 星期认：周一到周日、周天、星期一到星期日、星期天、1 到 7，全角数字也认。认不出来的写「星期「周八」无法识别」（一字不差，把原文放进「」里）。
  - 节次认：`1-2`、`第1-2节`、`第1节`、`3`（只有一节，开始结束相同），横线的写法和周次一样。1 到 30 的整数，倒着写是错误。
  - 周次用 `parseWeeks`。`weeksText` 留用户写的那一栏。超出学期周数**不在这里报**，由导入页用 `weeksBeyond` 提示，因为学期可能是网页里已经建好的。
- **作息**：节次 1 到 30；时间认 `8:00`、`08:00`、全角冒号，统一成 `08:00`；结束要晚于开始；同一节写了两次，后面那行报错。
- **学期**：名称必填；开始日期要是真实日期、而且是周一，不是周一就写明那天是周几；总周数 1 到 60。`学期` 写了两次，用第一次的，后面的放进 `unknown` 并写明原因。开始日期不对时 `startDate` 是 `null`；是真实日期但不是周一时，日期照样填上，同时有一处错误。
- **备注**：第一个分隔符后面的全部原文都要（里面有 `|` 也留着），去掉前后空格；空的忽略。
- 错误说明都是给用户看的中文短句，不出现英文字段名。
- 1 万行、或者一行 10 万个字也要很快返回（测试里放一条，时间给宽一点，避免偶尔失败）。写正则时注意不能有会变得特别慢的写法。

## 七、测试和改坏试验

07 第 4 节、第 6 节的每一行都要有一条测试，名字里写编号或原文。`prompts/课表识别.md` 末尾那段示例整段解析，一处错误都没有。再加一条随机测试：随机拼各种字符 5000 段（固定随机种子），`parseWeeks` 和 `parseTimetable` 都不抛错，`ok` 的周次都在 1 到 60、从小到大、不重复。

`computeStreak` 用另一种写法（一天一天走）随机对照 5000 组（固定随机种子），结果要一样。

逐条改坏、确认有测试失败、再还原：①今天没打就算断；②休息日计入天数；③「单」管到整串；④`16-1` 当成 1 到 16；⑤全角 `｜` 不认；⑥一行只报第一处错。

## 八、完成后运行

`npm run build`、`npm run check`。不用跑 e2e 和 test:worker。

## 九、报告格式

1. 新建了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个
3. 改坏试验 6 条，各自是哪条测试抓到的
4. 07 的用例和代码对不上的地方；文档没写清、你自己定的地方；没把握的。没有就写「无」
