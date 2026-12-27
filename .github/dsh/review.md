# 检查任务：1a-07 第 1 份（日视图、「日视图换天」，加「日期在左」两处小修）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 50 分钟，40 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff 75b9701 09eccdf`，不看 `.github/`。任务书是 `git show 75b9701:.github/dsh/task.md`；样子以 `docs/02-设计规范.md` 第 9.6、8.3、9 节和 `src/design/assets/README.md`「今天的圈」「日视图、周视图」为准，原型在 `docs/原型/日视图和周视图/day.tsx.txt`。

## 按这个顺序查

1. **会不会改错日程（最要紧）**：跨半夜的在第二天勾、改、删，发出去的必须是开始那天的那一次；重复的只动那一次；点空白加的开始和结束对不对，23:30 的到第二天 00:30；存好以后换到那一天。
2. **时间**：全部按手机当地时间。换几个时区（北京、洛杉矶、伦敦）和夏令时那两天（一天 23 小时、25 小时）看日程位置、现在的线、「今天」对不对；过零点会不会换；记住的那一天太远、过了零点再回来对不对。有没有写死北京时间。
3. **画出来的**：切半夜（正好 24:00 结束、00:00 开始）；并排（连环重叠、只挨着的不算、一条包住两条）；很短的、23:59 开始的；全天的、截止、节日节气放假调休的位置和字；「下面还有几个」的数目。
4. **换天**：三种换法；画布没到头时左右滑绝不换天；日期条点、滑；连着快滑；返回键。
5. **取数据**：跨月、跨年时前后都取到；换视图不闪；没取到、断网、空的一天各写什么，没取到时不能写成「还没有安排」。
6. **设置**：`dayTurn` 旧数据没有时读成默认；存服务器；老版本的手机发来没有这一格的数据，会不会把它冲掉；「翻页效果」只改名字，键没变。
7. **流畅**：放大缩小、拖画布、每分钟动现在的线，有没有整页重新渲染；勾一条重新渲染了几块。
8. **「日期在左」两处小修**：`agendaMonthStartDates` 隔一年同一个月会写年月；勾一条不会让所有 `AgendaDayChunk` 重算。
9. **没弄坏别的**：月视图、年历、列表、长按拖动、返回键。旧测试有没有变松、加时间、加 `skip`；`prefs.spec.ts` 只该挡住 `/api/setup/status`。
10. 320 宽、125% 字号、浅色和夜间：没有页面横向滚动，按钮够大，读屏能念出每一条。截图看一遍，和原型对。
11. 报告说色块第三行「分类 · 备注」没做，因为 `CalendarItem` 里没有。照 `docs/02` 第 9.6 节看这一行该不该有；手机上已经取到的日程里有没有分类名和备注，不改存日程的规则能不能显示（列表、「改日程」是怎么拿到的）。能做就算「必须修」，写清从哪里拿。
12. 为了传开始时间改的 `EventSheet`、`eventForm`、`useCalendarEditing`：月视图、列表、今天页加日程的默认值有没有变。
13. 报告里的改坏试验挑 2 个自己再做一次。

e2e 只在要确认某一条时跑 `tests/e2e/day-view.spec.ts` 里的那几条，带 `--trace off`，不跑全套。

## 报告（不超过 700 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


1. 改了哪些文件：新建 `TimeView.tsx`、`TimePage.tsx`、`WeekStrip.tsx`、`timeline.ts`、`timeline.test.ts`、`hourHeight.ts`、`tests/e2e/day-view.spec.ts`。改：`CalendarPage.tsx`、`MonthView.tsx`、`calendarSession.ts`、`calendarView.ts`、`calendarMath.ts`、`calendarText.ts`、`SettingsCategoryPage.tsx`、`shared/schemas/effects.ts`、`worker/services/prefs.ts` 及测试，`CalendarSection.tsx`，另按第 0 条改 `agenda.ts`、`AgendaView.tsx`、`agenda.test.ts`；为传开始时间改 `EventSheet.tsx`、`eventForm.ts`、`useCalendarEditing.tsx`；为日视图账号池改 `tests/e2e/accounts.ts`、`scripts/e2e-server.mjs`；旧测试改 `calendar.spec.ts`、`list-style.spec.ts`、`year-view.spec.ts`、`prefs.spec.ts`。

2. 命令结果：`npm run build` 通过（0 失败 0 跳过）；`npm run check` 793 个通过，0 失败 0 跳过（47 文件）；`npm run test:worker` 433 个通过，0 失败 0 跳过（26 文件）；第一组 e2e 188 个通过，0 失败 0 跳过；第二组 e2e 324 个通过，0 失败 0 跳过；最后重跑日视图 34 个通过，0 失败 0 跳过。

3. 第四节对应测试：①今天的圈→day-view 1（同一圈、灰虚线圈、翻天后不变）及月/列表旧测试；②日视图→day-view 1–17，周仍「即将推出」→calendar.spec、year-view.spec；③跨半夜→timeline.test「跨半夜按天切开」、day-view 1、7；④并排→timeline.test「同一时间并排」、day-view 1；⑤取数→day-view 17（整月范围切换）、11（没取到/断网/空的一天）、timeline.test 范围；⑥加改删→day-view 5（半个钟头、23:30）、6（存好换天）、7（第二天勾选和点开发给开始那天）；⑦设置→day-view 13 及 schemas/worker/prefsStore 测试；⑧时间→day-view 8、14、15 及 timeline.test 日期标题/恢复；⑨prefs.spec 单独 Chromium 22 个全过（两浏览器含在第二组）；⑩流畅→day-view 16（勾选只动现在页、拖画布 0 变更）、10（放大档位持久化）。

4. 改坏试验：①尾段改用今天日期→day-view 7 失败（请求 occurrenceDate 变成 2026-12-25）；②`lay` 改成大于号→timeline.test「只挨着」失败；③去掉「到头」判断→day-view 3 失败（没到头就换天）；④去掉分钟更新→day-view 8 失败（线停在 23:58）；⑤日视图不设范围→day-view 17 失败；⑥缺 `dayTurn` 抛错→schemas.test 4 条失败。均已还原。

5. 旧测试改动：calendar.spec、year-view.spec 只把「日」从「即将推出」改为断言日视图标题和 `.hd-time`，周/课表仍断言即将推出；list-style.spec、prefs.spec 只把显示名「换月效果」改为「翻页效果」，prefs.spec 另在 3 处退出/401 用例按第 9 条加 `mockSetupNotNeeded`，断言未改；没有删弱断言。

6. 首页包：主包 `index` 从 836.97 kB 到 838.16 kB（+1.19 kB，gzip +0.38 kB）；日历页 `MonthView` 分块 60.76 kB 到 81.72 kB（gzip +6.52 kB）。

7. 自己定的/没把握的：周视图按任务仍「即将推出」；02 里色块第三行「分类 · 备注」未显示——现有 `CalendarItem` 只有分类颜色，没有分类名和备注字段，未改存日程规则；点空白传入开始时间必须小改 `EventSheet`/`eventForm`/`useCalendarEditing`；新增 `dayViewUsers` 账号池；本地档位键自定 `xiaorizi.dayHour`。


