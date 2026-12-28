# 任务：截止的「每天提醒，直到截止」，第 2 份：加日程弹窗、重复截止、今天页

你是执行工程师，一次做完这一个任务。样子和文字用户 2026-12-28 都定稿了，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连微信的真接口。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 95 分钟，85 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。
- 先读：`docs/02-设计规范.md` 第 9.4 节「每天提醒，直到截止」「截止的重复」、8.2 节那一条；`src/design/assets/README.md`「每天提醒，直到截止」；`docs/原型/每天提醒/`（样子、文字、类名照它）；`shared/logic/dailyReminder.ts`（第 1 份写好的算法，**直接用，不要另算一遍**）；`src/modules/calendar/eventForm.ts`、`EventSheet.tsx`、`EventSheetFields.tsx`、`EventSheetSubSheets.tsx`、`RepeatSheet.tsx`、`src/modules/today/TodaySchedule.tsx`、`calendarStore.ts`。

## 二、只能改
上面 `src/modules/` 里的文件和必须跟着动的（`saveReplay.ts`、`calendarMove.ts`、`calendarEdit.ts`、`agenda.ts`、`ItemRow.tsx`、`calendarApi.ts`、今天页），新的弹窗组件，它们的测试和 e2e。`src/design/assets/`、`shared/`、`worker/` 不动；发现第 1 份有错，写进报告。不改数据库结构，不加依赖。旧测试不能变弱。

## 三、要做的
1. **加日程弹窗，选「截止」时**：「几点截止」下面一张卡片，「每天提醒，直到截止」开关，默认关，不收进更多选项；开了多出第二行「每天 20:00」。各种小字照 9.4 逐字写：关着时（照「消息提醒」里现在的天数和时间写；那边关了的写法）、开着时共几条、只剩一条、重复的、「全部提醒」关着、一条都发不了。拿掉「截止提醒在「消息提醒」里统一设」。更多选项下面的小字按截止、日程分开写。
2. **「每天提醒」弹窗**：几点（默认 20:00）、从哪天开始（四选一）、下面一行小字、「微信里会看到」（写第一条真的会发的文字，用他自己写过的文字）、最后一句。点「确定」才改，「取消」和下滑不改。
3. 关了再开，刚才选的都还在；改截止的日期、几点、重复，小字跟着变；日程和截止来回切，两边的提醒不能串，切回来各是各的；只开了每天提醒的，再打开时不用展开更多选项。
4. **存和改**：新加、改、只改这一次、这次和以后、全部，断网重发、撤销、长按拖日期，每天提醒都留得住；没动过它的，别把它清掉。
5. **重复截止**：标题、那一行都写「重复截止」；选了不重复和自定义以外的写那行小字；选了每天或自定义按天的，多一张卡片，点「改成每天提醒」：重复变回不重复、打开每天提醒、关掉这个弹窗，还要点「保存」才存。日程的重复弹窗一个字不变。
6. **今天页**：开了每天提醒的截止，从开始提醒那天起，排在今天的后面，照 8.2 写。用第 1 份给的 `daily=1` 取，**首页只多一个请求**，拿不到时今天的照样显示。今天到期的不能出现两次。勾了留在原处划掉，离开或点刷新才收走；取消勾选、改日期、删除、撤销都马上对。断网打开时，上次看过的照现在的办法处理。过了零点、换时区要重算。
7. 每个弹窗都要：320 宽、125% 字号、夜间、键盘弹出时按钮够得到；读屏名、焦点、返回键照现有弹窗。

## 四、测试
- 单测：小字的每一种；切换不串；改重复的三种改法；今天页的先后和去重。
- e2e（安卓、苹果）：从加一条截止、开每天提醒、改几点和开始那天、保存、再打开、关掉；「改成每天提醒」；今天页出现、勾、刷新收走；重复截止只改这一次；断网。
- 顺手修两条不稳的测试（查清原因再改，不加长时间、不加重跑、不放宽）：`tests/e2e/push.spec.ts:4778` 苹果和安卓都红过「Cannot fast-forward to the past」（`tests/e2e/accounts.ts` 里有修过同类毛病的办法）；`tests/e2e/tops-pull.spec.ts:272` 苹果红过一次「文字不对」。

改坏试验：① 截止打开时把值清空；② 今天页不去重；③「取消」也存；各要有测试失败，再还原。

## 五、最后跑
```
npm run check
npm run e2e -- <改到的和碰到加日程弹窗、今天页的 e2e 文件> --trace off
```
安卓、苹果都跑。红的只重跑红的，写明红了几次和原因。

## 六、报告（不超过 400 字）
改了哪些文件；命令结果；每条测试在哪；首屏大小前后；改坏试验；没把握的、自己定的，没有就写「无」。

---
第 1 份写代码的人的报告（函数名照它）：

`dailyReminder.ts`：`encodeDailyReminder(天数,HH:mm)`、`encodeDailyReminderFromMinutes`、`decodeDailyReminder`、`isValidDailyReminderValue`、`dailyReminderSchedule`（返回 `dates/firstDate/count/sendsToday/scheduledToday/sendsOnDeadlineDay`）、`pickDailyReminderOccurrence`、`dailyReminderWhenLabel`、`renderDailyReminderText`、`dailyReminderKey/parseDailyReminderKey`、`dailyReminderDueAt`。

测试：`shared/logic/dailyReminder.test.ts`、`shared/schemas/event.test.ts`、`shared/logic/{eventSeries,reminders}.test.ts`、`worker/jobs/reminders.daily.test.ts`、`worker/events.test.ts`、`worker/jobs/reminders.dailyPerf.test.ts`；原随机对照与性能门槛均通过。

