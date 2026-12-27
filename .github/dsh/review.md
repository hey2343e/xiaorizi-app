# 检查任务：列表的「日期在左」（1a-08 第 3 份），和夏令时提醒的返工（1a-14 返工 1）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 40 分钟，32 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

- 日期在左：`git diff 0f151ea 2d87f7e`，不看 `.github/`。任务书是 `git show 0f151ea:.github/dsh/task.md`；样子是 `docs/02-设计规范.md` 第 8.3、9.8 节，`src/design/assets/README.md`「列表视图」「今天的圈」，原型 `docs/原型/列表和今天页/list.tsx.txt`。
- 返工：`git show eb78bce`（只看 `shared/logic/reminders.ts`、`eventForm.ts`、`eslint.config.js`）。

## 按这个顺序查

1. **两种样子来回换，会不会丢东西（最要紧）**：卡片里有的（全天、跨半夜、昨天跨到今天、截止、过期、以前没做完的、放假和调休的字、节气），「日期在左」一条不少、意思一样。勾、取消、点开改、左滑编辑删除、撤销、「还有 N 个」、加长天数、存好以后滑过去，两种样子都试。
2. **记住看到哪了**：这次加了 `calendarSession.ts`，离开日历再回来会回到上次的视图和那一天。试：从外观回来；从今天页、我的页点导航栏回来；从今天页「去看看」进来（要听「去看看」的，不能被记住的盖住）；添加日程存好跳过来；过了零点、手机换时区以后回来（记住的那天已经不在列表里）；那天的安排被删光了；换人登录；退出登录再登录。不能白屏、不能滚个不停、不能停在错的月份标题上。系统返回键照旧，不多出一次。
3. **换月那一行**：`agendaMonthStartDates` 只比月份、不比年份，2026年12月 后面直接是 2027年12月 时会不会漏写。列表第一天、加长天数以后、今年和明年的写法。
4. **今天的圈**：月、列表共用一个，切换视图、点「今天」时换，翻月、勾选、滚动时不换；过零点以后圈跟着换日子。月视图里圈的位置、大小、颜色和换之前一样，夜间也看得清。选日期的面板、年视图、外观小样没有被换掉。
5. **设置**：旧数据、不认识的值、断网改、存失败退回、换设备；预览里能勾，不发请求、不能点开、不能左滑。以前别的设置（节日装扮、便利贴）没被 `parseEffects` 改掉。
6. **不变慢**：切换月和列表、滚动、勾一条时重新渲染了多少，和 `0f151ea` 比；没有多发请求；农历库没进首页那一包。
7. 320 宽、125% 字号、浅色夜间截图看一遍：字不重叠、不出框，左边日期和右边第一行对齐。
8. **夏令时返工**：洛杉矶 2027-03-14、2027-11-07 按任务书的表自己算一遍；「1 天前」是前一天同一个钟点；北京时间随机 300 组和改之前完全一样。
9. 报告里的 3 个改坏试验挑 1 个自己再做一次。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 700 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


任务 1a-08 第 3 份已完成，提交两次：`8dfe76a`、`2d87f7e`。

**改动文件**：`shared/schemas/effects.ts`、`worker/services/prefs.ts`；`src/modules/prefs/prefsStore.ts`；`src/modules/calendar/{agenda,calendarView,CalendarPage,MonthView,MonthPage,AgendaView,AgendaDay,ItemRow,calendarSession}.ts(x)`；`src/modules/settings/{SettingsCategoryPage,ListSample}.tsx`；测试 `shared/schemas/schemas.test.ts`、`worker/prefs.test.ts`、`src/modules/prefs/prefsStore.test.ts`、`src/modules/calendar/agenda.test.ts`、`tests/e2e/{accounts,calendar-edit-helpers}.ts`、`agenda.spec.ts`、新增 `list-style.spec.ts`。

**测试对应**：列表样式的解析、旧数据、未知值和持久化由 schemas、worker prefs、prefsStore 以及 `list-style.spec.ts` 第 1、2、3 条测试负责；日期在左的纯逻辑由 `agenda.test.ts` 负责，交互和换月由 `agenda.spec.ts` 第 19 条负责，320 宽、125% 字号、浅色夜间及两种样式由第 20 条负责；换样式后停同一天、展开不收起、不多取数由 `list-style.spec.ts` 第 4 条负责；旧外观相关测试由 `prefs.spec.ts` 负责；性能、分批和墨块由 `calendar-switch-smooth.spec.ts` 负责。

**命令结果**：`npm run build` 通过；`npm run check` 46 文件、774 测试全过（0 失败、0 跳过），类型检查、lint、CDN 和 schema 检查均通过；`npm run test:worker` 26 文件、432 测试全过；最终 e2e 206 个全过、0 失败、0 跳过。

**改坏试验**：① 解除旧数据回退后，`schemas.test` 列表样式用例失败；② 不恢复列表日期后，`list-style` 第 4 条双浏览器失败；③ 预览勾选发请求后，`list-style` 第 1 条双浏览器失败；均已还原。

**旧测试改动**：默认 effects 期望补 `listStyle: 'card'`；worker 旧数据期望补该格并加新用例；`accounts.ts` 登记新用例账号；无删改、放宽、跳过或加时间。

**首页包**：入口 JS 从 830.31 kB（gzip 258.08）到 836.97 kB（gzip 260.47），增加 6.66 kB（gzip +2.39 kB）；农历库仍在懒加载块，未进首页。

**自己定的**：从外观回来自动恢复列表视图、顶部日期和「以前没做完的」展开状态（按账号记在内存，刷新即清，沿用 goTo 8px 偏移）；客户端读偏好也容错旧 `listStyle`。没把握：无。


