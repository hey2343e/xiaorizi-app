# 检查任务：1a-14（全部按手机当地的时间走）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 40 分钟，32 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff 9ce06f3 65699df`，不看 `.github/`、`tests/e2e/csp.spec.ts`、`self-only.spec.ts`、`calendar-edit.spec.ts`。任务书是 `git show e71356e:.github/dsh/task.md`，规矩是它的第三节；期望值是 `docs/07-测试标准答案.md` 第 5、5.6 节。

## 按这个顺序查

1. **在国内一点都没变（最要紧）**：时区是北京时，今天、过零点、过期、节日、烟花、新建默认的日期钟点、提醒几点发，和改之前一样。自己写个小脚本，拿改之前和之后的 `shared/logic/reminders.ts` 用几百组随机日程、随机时刻对着跑，结果必须一样。
2. **日程上写的几点有没有被改动**：在洛杉矶、东京、北京之间换时区，打开、编辑、只改标题存一次、长按拖动、勾选、删除撤销，发出去的 `date`、`startTime`、`endTime`、`occurrenceDate` 都还是原来那几个字，没有被换算。
3. **夏令时的提醒**：「提前 N 分钟」应该是真的提前 N 分钟。洛杉矶 2027-03-14 有个 03:05 的日程提前 15 分钟，应该在 03:05 之前 15 分钟发，不能在开始以后才发；2027-11-07 01:30、02:10 的日程提前 15、60 分钟各试一次。全天的「前一天 20:00」按当地钟点。算出来的时刻一条条写进报告。
4. **开着页面换了时区**：不重新打开，切后台再回来、只是重新得到焦点，今天页、日历三种视图、列表、节日装扮、过期的红字、昨晚跨到今天的那条，是不是一起换过来，有没有一处还停在旧时区（注意 `useDeadlineClock.ts`、`AgendaView.tsx`、`TodaySchedule.tsx` 里时区是画的时候读的，定时器是不是也跟着换了）。日期没变、只有时区变了的情况也试。往西飞、今天往回退一天时，不能白屏，不能丢正在填的表单。
5. **默认值会不会藏住漏改**：`nextTailEnd`、`nextDeadlineUpdate`、`defaultEventTimes`、`blankEventForm`、`eventFormFromDto` 的时区参数不传就当北京。把产品代码里每个调用的地方找出来，看有没有漏传的。还有没有别的地方用 `new Date()` 的本地日期、`getTimezoneOffset`、或者写死 8 小时。
6. **偏门时区**：`Asia/Kolkata`（半小时）、`Pacific/Kiritimati`（+14）、`Pacific/Pago_Pago`（-11），以及半夜零点那一刻不存在的（`America/Santiago`、`Africa/Cairo` 夏令时那天）：下一个零点算得对不对，会不会算成过去的时刻、一秒一次地转个不停。
7. **旧测试**：改过的旧测试（`datetime-pickers`、`festival`、`layout`、`step0-06-supplement`）断言有没有变松；ESLint 新规则改坏一次确实报错，放行的文件多不多余。
8. 报告里的 4 个改坏试验，挑 2 个自己再做一次。

不用跑：全套 e2e、`npm run check`。可以跑 `tests/e2e/local-time.spec.ts`。

## 报告（不超过 700 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


任务完成，已在 `feat/1a-14-local-time` 上提交 3 次，提交说明均以 `[1a-14]` 开头，没有推送。

## 1. 修改的文件

**共享逻辑与检查（`b673e70`）**
- `shared/logic/dateTime.ts`
- `shared/logic/dateTime.test.ts`
- `shared/logic/reminders.ts`
- `shared/logic/reminders.test.ts`
- `shared/logic/festival.ts`（只改注释：输入是手机当地日期）
- `eslint.config.js`（新增时区边界规则）

**前端页面（`dd02306`）**
- `src/lib/useLocalToday.ts`（新增，按手机当地时区算今天和下一个零点）
- `src/lib/useShanghaiToday.ts`（改为兼容导出）
- `src/modules/today/TodayPage.tsx`
- `src/modules/today/TodaySchedule.tsx`
- `src/modules/calendar/CalendarPage.tsx`
- `src/modules/calendar/AgendaView.tsx`
- `src/modules/calendar/useDeadlineClock.ts`
- `src/modules/calendar/calendarPlainText.ts`
- `src/modules/calendar/agenda.ts`
- `src/modules/calendar/eventForm.ts`
- `src/modules/calendar/EventSheet.tsx`
- `src/modules/festival/FestivalProvider.tsx`
- `src/modules/festival/FestivalSettingsPage.tsx`
- `src/modules/settings/MonthSample.tsx`
- `src/modules/push/pushLogic.ts`
- `src/modules/push/pushLogic.test.ts`

**测试与配置（`a0ea3bf`）**
- `playwright.config.ts`
- `tests/e2e/local-time.spec.ts`（新增）
- `tests/e2e/datetime-pickers.spec.ts`
- `tests/e2e/festival.spec.ts`
- `tests/e2e/layout.spec.ts`
- `tests/e2e/step0-06-supplement.spec.ts`

未改 `shared/logic/timezone.ts`（直接复用现成换算）、`shared/schemas/notify.ts`（0-12 已有时区字段）、`worker/services/prefs.ts` / `worker/routes/prefs.ts`（0-12 第 6 份已满足）。

## 2. 命令结果

| 命令 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| `npm run build` | 通过（构建成功） | 0 | 0 |
| `npm run check` | 通过：46 个测试文件、761 个测试；类型检查、ESLint、CDN、Schema 漂移检查均通过 | 0 | 0 |
| `npm run test:worker` | 通过：26 个测试文件、431 个测试 | 0 | 0 |
| `npm run e2e -- today calendar agenda festival prefs local-time --trace off` | 通过：272 个测试（Chromium + WebKit） | 0 | 0 |

ESLint 只有 2 条原有的 `self-only.spec.ts` unused eslint-disable warning，0 error。

## 3. 第三节每条由哪条测试管着

1. **手机在哪就按哪，切回来/重新得到焦点跟着换**
   - `tests/e2e/local-time.spec.ts`：「当地 23:59 到 0:00，今天页跟着换天」「…日历页跟着换天」「手机换时区后切回来跟着变」「当地早上 8 点…都不换」
   - `shared/logic/dateTime.test.ts`：「按手机当地时区换算和下一个零点」
   - `shared/logic/timezone.test.ts`：时区合法性、拿不到/不认识时的默认值基础
2. **写的几点不变，`events.tz` 照旧写默认值、读时不看**
   - `tests/e2e/local-time.spec.ts`：「手机换时区后切回来跟着变，日程上写的几点不变」「新建日程默认当地的今天和当地钟点」（并检查 POST 的 `date/startTime/endTime`）
   - `worker/events.test.ts` 原有墙上时间用例继续通过
3. **按当地时间判断的各项**
   - 今天页/日历的「今天」、过零点：`local-time.spec.ts` 的 4 条换天/不换天用例；旧 `today.spec.ts`、`calendar.spec.ts` 在北京时间默认时区下继续通过
   - 截止过期：`local-time.spec.ts`「截止按当地 9:00 判断过期」；旧 `calendar.spec.ts` / `today.spec.ts` 过期用例
   - 昨晚跨到今天的：旧 `today.spec.ts` 第 2 条、`agenda.spec.ts`、`src/modules/calendar/agenda.test.ts`（现在 `nextTailEnd` 接收时区，页面传手机时区）
   - 昨天勾掉归哪天：旧 `today.spec.ts` 第 2 条（勾选提交 `occurrenceDate` 为昨天）
   - 新建默认日期和钟点：`local-time.spec.ts`「新建日程默认当地的今天和当地钟点」
   - 节日装扮哪几天：`local-time.spec.ts` 两条圣诞节当地日期边界；旧 `festival.spec.ts` 继续通过
   - 跨年零点烟花：`local-time.spec.ts`「当地 12-31 早上 8 点不放」「当地 12-31 23:59 到 0:00 放一阵并记下年份」
   - 提醒和每日汇总几点发：`shared/logic/reminders.test.ts` N1–N17（北京）+ Z1–Z7（洛杉矶、夏令时）
   - 微信「几号绑的」：`src/modules/push/pushLogic.test.ts`「绑定日期按北京时间」「按手机当地日期算」
4. **不变的**
   - 备份/软删除清理按北京时间 03:00、03:10：本分支目前没有备份/清理定时任务代码，本次未改，ESLint 为将来 `*backup*` 文件留了例外
   - 农历、放假、节气、重复规则只看日期：`lunar.test.ts`、`holidays.test.ts`、`festival.test.ts`、`recurrence.test.ts`、`eventSeries.test.ts` 等全部通过
   - 计时、登录、发送记录存 UTC：`worker/auth.test.ts`、`worker/push.test.ts`、`worker/pushCare.test.ts` 等全部通过
5. **服务器怎么知道时区**
   - `worker/prefs.test.ts`「省条数和时区」4 条：默认值、只改时区、并发不丢、坏时区 400、旧数据缺 `tz` 回默认
   - `tests/e2e/prefs.spec.ts`「时区悄悄存…」与 `local-time.spec.ts`「时区悄悄存：只发一次请求、别的设置不变、断网不发」
   - `reminders.test.ts` 默认设置（无 `tz`）的 N1–N17 走默认 `Asia/Shanghai`
6. **夏令时**
   - `reminders.test.ts` Z5（02:30 跳到 03:30 发）、Z6（01:30 两遍只发第一遍）
   - `dateTime.test.ts` 下一个零点：夏令时开始那天 23 小时、结束那天 25 小时
   - `timezone.test.ts` 原有夏令时/时区换算用例
7. **换时区不重发 / 往东飞超过 10 分钟不补发**
   - `reminders.test.ts` Z7（换北京后只发 12-16，不再发 12-15）
   - `reminders.test.ts`「边界：正好晚 10 分钟补发，超过 1 毫秒就 skipped」及 Z2、Z6

## 4. 全仓库剩下的 `Asia/Shanghai` 及保留原因

**产品代码**
- `shared/logic/timezone.ts:5`：唯一时区换算源里的 `DEFAULT_TIME_ZONE`，ESLint 唯一核心放行文件。
- `worker/platform/schema.ts:324`：`events.tz` 的 Drizzle 默认值。任务要求 `events.tz` 照旧写默认值，且数据库结构/迁移不在本次可改范围，ESLint 放行。
- `worker/services/events.ts:47`：写入 `events.tz` 的默认值。不在本次允许修改的文件清单内，ESLint 放行。
- `migrations/0001_calendar_tables.sql:45`（以及 `migrations/meta/*_snapshot.json`）：初始迁移里的 `events.tz` 默认值，`migrations/` 禁止修改。
- `eslint.config.js:55`：只是报错提示文字里提到 `'Asia/Shanghai'`，不是时区换算。

**测试代码（ESLint 规则不检查测试文件，旧断言保留）**
- `shared/logic/dateTime.test.ts`、`timezone.test.ts`、`reminders.test.ts`、`clawbotNudge.test.ts`
- `shared/schemas/schemas.test.ts`
- `src/modules/calendar/calendarStoreTestUtils.ts`、`eventForm.test.ts`、`eventSave.test.ts`、`saveReplay.test.ts`
- `src/modules/prefs/prefsStore.test.ts`
- `src/modules/push/pushLogic.test.ts`
- `tests/e2e/agenda.spec.ts`、`auth-states.spec.ts`、`calendar.spec.ts`、`helpers.ts`、`layout.spec.ts`、`local-time.spec.ts`、`prefs.spec.ts`
- `worker/platform/constraints.test.ts`、`worker/platform/migrations.test.ts`、`worker/prefs.test.ts`、`worker/pushCare.test.ts`

**文档/任务说明（不可改或不属于代码）**
- `AGENTS.md`、`docs/04-数据设计.md`、`docs/05-技术架构.md`、`docs/07-测试标准答案.md`、`.github/dsh/task.md`

## 5. 改坏试验（均已改坏验证失败，再还原，最后重新跑通）

1. **「今天」用回北京时间**：把 `currentTimeZone()` 临时改成返回 `DEFAULT_TIME_ZONE`。  
   `local-time.spec.ts`「当地 23:59 到 0:00，今天页跟着换天」失败：期望「12月23日 周三」，实际「12月24日 周四 · 平安夜」。已还原。
2. **下一个零点写死 24 小时**：把 `nextLocalMidnight()` 临时改成 `timestamp + 24 * 60 * 60 * 1000`。  
   `dateTime.test.ts` 两条夏令时零点用例失败（23 小时/25 小时期望值不符）。已还原。
3. **存时区时把别的提醒设置盖掉**：在 `cleanNotifyPatch()` 里临时让带 `tz` 的 PATCH 直接返回默认通知 + 新 `tz`。  
   `worker/prefs.test.ts`「省条数和时区」3 条失败（汇总时间从 09:00 变成 07:30、clawbot 设置被清回默认等）。已还原。
4. **夏令时重复的钟点发两遍**：把补发窗口 `GRACE_MS` 临时从 10 分钟放宽到 2 小时，让第二遍 01:30 也满足应发窗口。  
   `reminders.test.ts` Z6 失败：第二遍 `due` 多出了 `summary:2027-11-07`，期望为空。已还原。

## 6. 旧测试改了哪里

没有删除、放宽、加 `skip` 或加时间；只做了下面这些适配：

- `shared/logic/reminders.test.ts`：按任务说明给 `makeNotify` 补上 `clawbot`、`tz` 默认值；另新增 Z1–Z7。
- `shared/logic/dateTime.test.ts`：旧断言不变，调用从 `shanghaiClock/todayShanghai/currentHourTimeShanghai` 改为显式传 `'Asia/Shanghai'` 的 `localClock/localToday/currentHourTime`；另加手机当地时区和夏令时零点用例。
- `shared/logic/festival.ts`：只改顶部注释。
- `src/modules/push/pushLogic.test.ts`：旧 `formatBoundDate` 用例补传 `'Asia/Shanghai'`，期望值不变；另加一条洛杉矶当地日期用例。
- e2e 中显式设成洛杉矶时区的旧文件：
  - `datetime-pickers.spec.ts`：固定时钟的墙上时间从 `+08:00` 改为洛杉矶 `-08:00`（10 月用 `-07:00`），断言日期不变；标题「上海当前整点」改为「当地当前整点」。
  - `step0-06-supplement.spec.ts`：所有固定时钟时间由 `+08:00` 改为 `-08:00`，断言不变。
  - `festival.spec.ts`：所有固定时钟时间由 `+08:00` 改为 `-08:00`，相关注释改为洛杉矶/当地，断言不变。
  - `layout.spec.ts`：洛杉矶那条 describe 的时钟改当地 `-08:00`，标题/注释改当地零点，断言不变。
- `playwright.config.ts`：加默认 `timezoneId`（引用 `DEFAULT_TIME_ZONE`，值即 `Asia/Shanghai`），旧测试默认仍按北京时间跑。

## 7. 没把握的、自己定的

- **兼容别名**：`todayShanghai`、`currentHourTimeShanghai`、`useShanghaiToday` 仍保留，但内部已改为按手机当地时区，且只做转发、不再自己换算。原因是 `src/design/` 不可修改，且 `src/components/ui/DateField.tsx`、`TimeField.tsx` 不在这次允许修改的路径清单里。换算实现仍只有 `shared/logic/timezone.ts` 一份。
- **ESLint 例外范围**：除 `shared/logic/timezone.ts` 和将来的 `worker/(jobs|services)/*backup*` 外，规则还对 `worker/platform/schema.ts`、`worker/services/events.ts` 和测试文件放行。前两个是因为不在允许修改清单、且只是 `events.tz` 的数据库/写入默认值；测试文件放行是因为旧断言必须保留字面时区值。若审查要求更严格，需要允许修改 `events.ts` 或补充例外说明。
- **`playwright.config.ts` 写法**：为了不违反新 ESLint 规则，默认时区写成 `timezoneId: DEFAULT_TIME_ZONE`（从 `shared/logic/timezone.ts` 引入），实际值仍是 `Asia/Shanghai`。
- **防止随机测试变慢**：`reminders.ts` 里给当地日期和「当地某天某点 → 时刻」加了有上限的缓存（各 20000 条），结果与不缓存一致，随机 1000 组测试从超时降到约 4 秒。
- **备份/清理**：当前分支没有备份和软删除清理的定时任务实现，所以这部分只保留了「照旧按北京时间」的边界说明，没有可改代码。


