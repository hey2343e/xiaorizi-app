# 检查任务：period.ts 的四条新规则（只有计算）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时脚本做完会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 25 分钟，20 分钟时开始写报告。没查完的写「没查」；没有实际跑过的，写明「只看了代码」。命令输出先截短再看。
- 不要部署，不要推送。报告会公开：不写真实姓名、网址，例子里的日期都编。
- 算错日子、该问没问、不该显示易孕期却显示，算「必须修」；别的写进「可以以后修」。

看 `git diff ea7c7e8 b727d85`（不看 `.github/`）。要求全文在 `.github/dsh/task.md`，标准答案在 `docs/07` 第 1 节，用户定的规则在 `docs/02` 第 10.2 节末尾。

1. P1 到 P19 每条**自己先用手算一遍**，再看代码算的、测试里写的，三边一致。`docs/07` 要是有哪条自己打架，也写出来。
2. 不看它的代码，照文字自己写一个笨办法，随机 3000 组对比：平均、最短最长、不规律、预测、状态、42 天涂色。要有跨年、闰日、没记结束的、隔 60 天和 61 天的、超过 6 段的、只填一样的。
3. 填的天数在任何情况下都不会让易孕期、排卵日出现；「先不预测」时日历上没有任何预计的标记。
4. 三个小函数的边界：第一次填算下来正好是今天；9 天和 10 天，前后都看；重叠的几种，和 `worker/services/period.ts` 的规则文字一致（那份代码在别的分支，只对文字：`docs/04` 第 5 节、任务第 6 条）。
5. 坏记录、空的、`today` 是坏的：不抛错、不改传进来的东西。
6. 只动了 `period.ts` 和它的测试；挑两处改坏试测试管不管得住；原来 P1 到 P7 的测试有没有变松。

跑：`npm run check`。

## 报告（不超过 400 字）

第一行写：通过 / 不通过。然后：必须修（怎么算会错 → 得到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告
【换了备用】
1d-01 已完成，提交为 `b727d85`，本次只修改了 `period.ts`、`period.test.ts`。
导出函数：
```ts
periodStats(cycles, today): PeriodStats
predictPeriod(cycles, today, prefs?): PeriodPrediction | null
periodStatus(cycles, today, prefs?): PeriodStatus
periodDayKinds(cycles, today, dates, prefs?): (PeriodDayKind | null)[]
periodDayKind(cycles, today, date, prefs?): PeriodDayKind | null
createFirstCycle(startDate, periodDays, today): PeriodCycle | null
isStartTooSoon(cycles, startDate, excludeIndex?): boolean
hasCycleOverlap(cycles, candidate, excludeIndex?): boolean
```
导出类型：
```ts
PeriodCycle { startDate, endDate }
PeriodPreferences { cycleDays, periodDays }
PeriodStats { cycleLengths, validCycleLengths, recentCycleCount, averageCycle, periodLengths, averagePeriod, shortest, longest, irregular }
FertileWindow { ovulation, from, to }
PredictionCycleSource = 'actual' | 'filled' | 'default'
PredictionPeriodSource = 'actual' | 'filled' | null
PeriodPrediction { nextStart, cycleDays, cycleSource, usingDefault, nextEnd, periodDays, periodSource, fertile }
PeriodStatus = none | during{day,expectedEnd,askEnded} | tooLong{lastStart} | before{days,nextStart} | late{days,nextStart}
PeriodDayKind = 'recorded' | 'predicted' | 'fertile' | 'ovulation'
```
常量也都导出了，例如 10 天和 60 天对应的常量。
命令结果：`npm run check` 通过，1251 个测试全部通过，另有 3 条此前已有的警告。
测试位置（`shared/logic/period.test.ts`）：P1–P7 第 23 行；P9–P19 第 162 行；边界第 516 行；三个函数第 1057 行；日历标记第 1218 行；随机 2000 组对照第 1715 行。
改坏试验：① 把 60 天条件写成 `>=`：P10、P17 失败；② 先取最近 6 段、再筛掉超过 60 天的：两处测试失败；③ 把用户填的天数算进易孕期：3 处测试失败；④ 未记结束的涂到第 11 天：P12、P18 失败。以上改动均已还原。
我自行确定的处理：用户填的天数只接受 1–3650 的整数，其余当作没有填；排除正在修改的那条记录时，用 `excludeIndex` 下标指定。其他无。
【用量】请求 33 次；输入 71,410，命中缓存 3,443,968，输出 73,825，合计 3,589,203 token

