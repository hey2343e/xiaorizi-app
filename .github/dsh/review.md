# 检查任务：截止的「每天提醒，直到截止」

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 60 分钟，48 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境，不要连微信的真接口。报告会公开：不写真实姓名、网址、密钥。
- 会漏提醒、多发、发错、丢设置、存错、打不开、点不到的，算「必须修」；别的写进「可以以后修」。

看 `git diff 798c2e4 42bbc08`（不看 `.github/`；`worker/jobs/backup*`、`worker/cron.ts`、`worker/services/alerts.ts` 是别的功能，已经查过，只看第 8 条）。规矩在 `.github/dsh/task.md`（两份任务）和 `docs/02-设计规范.md` 第 9.4、8.2 节。

1. **发得对**：自己另写场景走真的定时程序，不用它的测试。从今天到截止逐分钟往前走，数每天发了几条、文字对不对。任务里那张表每行一次；再加：只给重复里某一次开、关；删掉最近一次；把最近一次挪早、挪晚、挪过了下一次；勾了再取消；当天发过又改钟点；截止改到更早、已经过去；洛杉矶夏令时；截止超过一年以后；钟点 00:00、23:55；闰日。
2. **不重复、不漏**：开了它的那一次，统一那次绝不发；没开的照发。同一分钟并发两次、发失败重试、晚到 5 分钟和 20 分钟、和汇总合成一条。
3. **没开的人**：发出来的和 `798c2e4` 一个字不差（随机比几百组）；日程的提醒不变；日程和截止互相单独改一次的，不认错。
4. **算力**（定时程序一次 10 毫秒）：写代码的人量到「20 人各 5 条每天提醒同一分钟」CPU 中位 17 毫秒。换成同样多的普通截止、普通日程再量一次，是每天提醒多花的，还是本来发这么多就要这么多；再量 3 个人、10 个人各 2 条，和一条都没开时。只有比普通的明显多才算必须修。
5. **存得住**：新加、改标题、改日期、长按拖动、只改这一次、这次和以后、全部、删了撤销、断网重发、两台手机先后改：每天提醒的钟点和开始那天都没丢、没串到日程上。老版本页面存过来的不报错。改日程以前设的提醒，来回切类型不丢。
6. **弹窗**：小字逐字和 9.4 对（关着、开着、只剩一条、重复的、全部提醒关着、发不了）；写的条数和真的发出去的条数一样（随机几百组对着算）；「微信里会看到」和真的发出去的一样，自己写过文字、带 `{备注}`、多行的也一样。「取消」、下滑、返回键不改。「改成每天提醒」。
7. **今天页**：从开始那天起出现，今天到期的只出现一次；勾、取消、改日期、删、撤销马上对；跨零点、换人登录；断网；这一个请求失败时今天的照样显示。首页多了几个请求。320 宽、125% 字号、夜间、读屏。
8. 合在一起以后：`worker/cron.ts` 里提醒、收消息、备份的先后没变。
9. 挑三处改坏试测试管不管得住；旧测试有没有变松（特别看 `calendar-edit.spec.ts` 第 29 条、`push.spec.ts`、`tops-pull.spec.ts` 改的地方，有没有把真毛病改没了：`tops-pull` 第 2 条在苹果上收完以后字还写「还有 4 条」）。

跑：`npm run check`、`npm run test:worker`（两个不要同时跑，抢处理器会误红）、`npm run e2e -- tests/e2e/deadline-daily.spec.ts tests/e2e/today.spec.ts tests/e2e/calendar-edit.spec.ts --trace off`。红的先单独再跑 3 次，写明几次红。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


改：`shared/schemas/event.ts`、`shared/logic/{dailyReminder(新),eventSeries,reminders}.ts`、`worker/{jobs/reminders,services/events,routes/events}.ts` 及其测试、`docs/01/04/07/11`；未动 `src/`、数据库和依赖；共 6 次 `[功能]` 提交。

`dailyReminder.ts`：`encodeDailyReminder(天数,HH:mm)`、`encodeDailyReminderFromMinutes`、`decodeDailyReminder`、`isValidDailyReminderValue`、`dailyReminderSchedule`（返回 `dates/firstDate/count/sendsToday/scheduledToday/sendsOnDeadlineDay`）、`pickDailyReminderOccurrence`、`dailyReminderWhenLabel`、`renderDailyReminderText`、`dailyReminderKey/parseDailyReminderKey`、`dailyReminderDueAt`。

测试：`shared/logic/dailyReminder.test.ts`、`shared/schemas/event.test.ts`、`shared/logic/{eventSeries,reminders}.test.ts`、`worker/jobs/reminders.daily.test.ts`、`worker/events.test.ts`、`worker/jobs/reminders.dailyPerf.test.ts`；原随机对照与性能门槛均通过。

命令：`check` 930 通过；`test:worker` 640 通过；`pack:pages` 通过（3 条原有 eslint 警告）。

算力 50 次：20×5 条 wall 67.5/91ms、CPU 17/30ms；20×500 夹 5 条 wall 135/169ms、CPU 16/22ms。

改坏试验：①忽略截止钟点、②发统一重复、③跳过已完成、④key 用 `deadline:` 均使测试失败，已还原。旧断言仅改 schema「截止提醒 null」及文案（15 仍拒）。自定：`daily=1` 限 367 天；历史按 `eventId` 比较同钟点不重发；其余无。


【用量】请求 135 次；输入 186,127，命中缓存 28,074,240，输出 122,105，合计 28,382,472 token

DSH 报告


改了：`deadlineDaily.ts`、`DailyReminderSheet.tsx`、`EventSheet*`、`RepeatSheet.tsx`、`eventForm.ts`、`agenda.ts`、`ItemRow.tsx`、`calendarApi.ts`、`calendarStore*.ts`、`types.ts`、`TodayPage.tsx`、`TodaySchedule.tsx`；新增 `deadlineDaily.test.ts`、`calendarStoreDaily.test.ts`、`deadline-daily.spec.ts`；更新 `eventForm/eventSave/calendarMove/agenda` 单测、`accounts.ts`、`e2e-server.mjs` 及 today/calendar-edit/push/tops-pull 的 e2e。

命令：`npm run check` 通过（958 单测）；`npm run test:worker` 通过（640）；双端 e2e 全部通过（新用例 16、today+calendar-edit 130、push+tops-pull 128、议程等 244、其余 300；agenda 14.7 安卓红 1 次，重跑双端通过，原因是并行时 10 秒等待内首段列表未呈现）。

首屏：入口 JS 878.84→890.35 kB（gzip 276.62→280.06），CSS 不变，precache 1591.67→1602.92 KiB。

改坏：①清空值、③取消也存，均让 `deadline-daily` 用例 1 安卓失败；②不去重让 `agenda.test.ts` 失败；均已还原。

自己定的：互切保留各自提醒，并按新要求把旧 e2e 29 的「清成不提醒」改成保留；今天页按配置的开始日 `startDate<=今天` 判定出现。第 1 份未发现错误。


【用量】请求 148 次；输入 315,418，命中缓存 41,687,040，输出 138,458，合计 42,140,916 token



