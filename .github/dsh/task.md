# 任务 1a-07 第 1 份：日视图、「外观 → 日视图换天」

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-07] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次。
- 总时间 100 分钟，88 分钟时停手写报告。**不要跑全套 e2e**。工具要直接调用，不要把调用写成文字。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。

## 二、先读
`AGENTS.md`（第 2、3 节不适用）；`docs/02-设计规范.md` 第 9.6、8.3、9 节；`src/design/assets/README.md`「今天的圈」「日视图、周视图」；`src/design/assets/dayTimeline.ts`、`todayCircle.ts`（已经写好，直接用，不改）；原型 `docs/原型/日视图和周视图/day.tsx.txt` 的 `entriesOf`、`lay`、`Block`、`DayTops`、`WeekRow`、`TimePage`、`TimeView`、`dayText`。

## 三、只能改
- 新建（`src/modules/calendar/`）：`TimeView.tsx`、`TimePage.tsx`、`WeekStrip.tsx`、`timeline.ts` 和 `timeline.test.ts`（切半夜、并排、标题文字这些纯计算）、`hourHeight.ts`（放大到哪一档，存在这台设备）
- 改：`CalendarPage.tsx`、`MonthView.tsx`、`calendarSession.ts`、`calendarView.ts`、`calendarMath.ts`、`calendarText.ts` 和测试；`SettingsCategoryPage.tsx`；`shared/schemas/effects.ts`、`worker/services/prefs.ts` 和测试；`src/design/showcase/CalendarSection.tsx`（只为类型能过）
- 测试：新建 `tests/e2e/day-view.spec.ts`，账号照 `tests/e2e/accounts.ts` 的规矩领，每条测试用自己的；`prefs.spec.ts` 见第四节第 9 条；别的只在必须时改，不能变弱

不能改 `src/design/assets/`、`docs/`、存日程的规则、数据库结构。不加依赖，不删文件。

## 四、做什么
0. **先修「日期在左」的两处**（单独提交；`agenda.ts`、`AgendaView.tsx`、`agenda.test.ts` 可以为这一条改）：
   - `agendaMonthStartDates` 只比了月份。`['2026-12-14','2026-12-20','2027-12-10']` 应当得到 `['2027-12-10']`，那一行写「2027年12月」。年份也要比，加单元测试。
   - `monthStarts` 每次都是新的 `Set`，勾一条就让所有 `AgendaDayChunk` 重算（62 次，原来 1 次）。内容没变时用同一个，加测试管着。
1. **今天的圈**：月和列表已经换好，`which` 在 `MonthView.tsx` 里共用；日视图接着用同一个，正在看的别的日子用 `viewingCircle`。
2. **日视图**：分段切换选「日」时显示。样子、文字、换天、停在哪、放大缩小、现在的时间、点空白加日程，全部照 02 第 9.6 节和 README。周视图还是「即将推出」。
3. **跨半夜**：头一天和第二天都画，勾、改、删的都是开始那天的那一次。
4. **并排**：同一时间的一组按原型 `lay`；只挨着、不重叠的（10:00 结束、10:00 开始）不算同时。
5. **取数据**：按整月取，正在看的那天、前后各一周所在的月份都要有。规则和列表视图一样：换视图时换范围，屏幕上已有的不能闪；没取到、断网的写法和月视图一样；没取到时不能写「还没有安排」。
6. **加、改、删**：用 `useCalendarEditing`。点空白加的，开始是那半个钟头，长 1 小时，23:30 的到第二天 00:30。存好以后换到那一天。
7. **设置**：`effects` 多一格 `dayTurn: 'button' | 'turn' | 'slide'`，默认 `button`，存服务器，旧数据读成默认。外观页加「日视图换天」；「换月效果」只改显示的名字叫「翻页效果」，键 `monthTurn` 不变，包括预览弹窗和读屏文字。
8. **时间**：「今天」「现在」都按手机当地时间，用 `useLocalToday`、`localClock`，不许写死北京时间；一天可能是 23 或 25 小时，画布还是照 0:00 到 24:00 画。`calendarSession.ts` 记住的视图里，日视图也要能回到原来那天，过了零点、那天太远都不能出错。
9. **顺手修一处测试**：`prefs.spec.ts` 里退出登录后直接等 `/login` 的几条，照 `festival.spec.ts` 的 `mockSetupNotNeeded` 挡住 `/api/setup/status`，断言不变；不和 `auth.spec.ts` 一起、单独跑这份文件也要全过。
10. **流畅**：放大缩小、拖画布时不重新渲染；勾一条只重新渲染那一条所在的那一页。

## 五、测试
期望值写死，不能用被测函数算出来。
- 纯计算：切半夜（正好 24:00、00:00 结束）、并排（3 条连环重叠、只挨着的、一条包住两条）、开始等于 23:59 的、标题每一种写法（跨年、放假、调休、节日、节气）。
- 两个浏览器，时间固定：三种换天各一遍；画布没到头时左右滑绝不换天；日期条点、滑；点空白冒框再点打开，开始时间对；跨半夜在第二天勾，看发出去的请求是昨天那一次；现在的线每分钟动、过零点换；「下面还有几个」；放大一档后重新打开还在；没取到、断网、空的一天；320 宽、125% 字号、浅色和夜间没有页面横向滚动；月视图、年历、返回键旧测试照过。
- 改坏试验 6 条：①第二天那段勾成今天；②挨着的当成重叠；③没到头也换天；④过零点不更新；⑤换视图不换范围；⑥旧数据没有 `dayTurn` 时出错。

## 六、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run e2e -- tests/e2e/day-view.spec.ts tests/e2e/calendar.spec.ts tests/e2e/agenda.spec.ts tests/e2e/list-style.spec.ts tests/e2e/back-key.spec.ts --trace off
npm run e2e -- tests/e2e/prefs.spec.ts tests/e2e/year-view.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/day-drag.spec.ts tests/e2e/calendar-switch-smooth.spec.ts --trace off
```

时过时不过的先查原因，不要只重跑，也不要加长等待。

## 七、报告（不超过 800 字）

1. 改了哪些文件；2. 每条命令过几个、不过几个、跳过几个；3. 第四节每条由哪条测试管着；4. 改坏试验；5. 旧测试改了哪里、为什么没有变弱；6. 首页那一包大了多少；7. 没做完、没把握的、自己定的，没有就写「无」。
