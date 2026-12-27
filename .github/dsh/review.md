# 检查任务：今天页返工（1a-08 第 2 份）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 50 分钟。**先查最要紧的，38 分钟时开始写报告**，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看这次改动：`git diff 1f755f0 c35b692 -- src tests`。任务书是 `.github/dsh/task.md`，写代码的人的报告在本文件最后。其余的上次查过，不重查。

## 按这个顺序查（真浏览器里走，时间用 `page.clock` 固定，北京时间）

1. **写错话。** 现在「这次登录取过的月份」就当成取全了。找一找有没有月份记成取过、内容其实没有的：请求互相顶掉时、`verifyRanges` 和换月取数交错时、取到一半换页面时、取过以后退出再登录、换人登录。没有的却写「今天很轻松」「没有安排」，或者露出别人的安排，算必须修。
2. **每次进页面正好取一次。** 今天、日历、我的、设置之间来回切，快的、慢的（取数放慢 3 秒）、断网的、23:59 跨到第二天的、从今天页点「去看看」带着日期进日历的、从列表进的：数一数 `events` 和 `categories` 各发几次。别的手机加了一条，切回来能看到。
3. **闪不闪。** 逐帧看：从日历任何一个月、列表切回今天页，和从今天页切到日历、翻回看过的月份，骨架屏一次都不出现；从没取过的月份照旧有骨架屏，不能把空格子当成没有安排。
4. **农历没下载到。** 404、慢 5 秒、断网打开再恢复：今天的行照常能勾、能点开、能改、能加；没有提示条；恢复后小字自己出来。日历和列表里的文字（星期、截止、节日、节气、放假）和 1f755f0 一样，挑 12月24日、除夕、放假、调休各比一天。首页主包里没有农历代码，写出多大。
5. **旧测试。** `step6-feedback-examples.spec.ts` 第 502 行附近和 `auth-states.spec.ts` 第 210 行附近的改法有没有变弱；别的旧断言有没有被删、放宽、跳过；有没有改不许改的文件。
6. **改坏试验**：任务书第五节那 5 条，挑①③④自己做，看有没有抓到，再还原。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1200 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 6 各查了什么、结果；跑过的命令和结果。

## 写代码的人的报告

DSH 报告

已完成，已在当前分支提交（3 条 `[1a-08]` 提交，工作区干净）。

## 1. 改了哪些文件

- `src/modules/calendar/calendarPlainText.ts`（新建）：放不用农历的星期、放假文字、截止过期、钟点函数。
- `src/modules/calendar/calendarText.ts`：只留需要农历的文字函数；挪走不用农历的并重新导出；接收从 `agenda.ts` 分出来的列表日期小字与标题小字。
- `src/modules/calendar/agenda.ts`：去掉农历小字相关部分，变成纯列表计算。
- `src/modules/calendar/ItemRow.tsx`：行和共用行组件只引用 `calendarPlainText.ts`；接收从 `AgendaDay.tsx` 挪出的 `AgendaRows`、`LateRows`。
- `src/modules/calendar/useDeadlineClock.ts`：截止时钟只引用 `calendarPlainText.ts`。
- `src/modules/calendar/AgendaDay.tsx`：改用 `calendarText.ts` 的日期标题、`ItemRow.tsx` 的行组件。
- `src/modules/calendar/DayView.tsx`、`MonthPage.tsx`：更新星期等非农历文字的引用。
- `src/modules/today/TodayPage.tsx`：两块内容改为静态引入首页；进页面调用取数接口；日期小字异步加载，失败不提示并在联网/切回前台重试。
- `src/modules/today/TodaySchedule.tsx`：改从 `ItemRow.tsx` 引入共用行组件。
- `src/modules/today/todayNote.ts`：先单独动态加载农历叶子块，再加载含农历的小字算法，保证失败后重试能重新下载。
- `src/modules/calendar/calendarStore.ts`：按月份记录这次登录后成功取过的月份；新增进页面取数逻辑；换人/退出清空；清掉后旧请求不能记月份。
- `src/modules/calendar/calendarStoreTypes.ts`：只新增 `enterRanges` 接口。
- `src/modules/calendar/CalendarPage.tsx`：进页面首次设段走 `enterRanges`，去掉单独刷新分类。
- `src/modules/calendar/calendarStore.test.ts`、`calendarStoreAuth.test.ts`、`agenda.test.ts`：补按月份记录、进页面取数、换人清空与旧请求失效的单元测试，更新小字函数引用。
- `tests/e2e/today.spec.ts`：补进页面取数、不闪骨架屏、空状态、断网、换人、月底换月、农历失败与重试等测试。
- `tests/e2e/calendar.spec.ts`：更新农历那条并加列表翻回不闪、未取全仍骨架两条。
- `tests/e2e/step6-feedback-examples.spec.ts`：第 502 行改为先直接量今天页，再和离开展示页回今天页比较。
- `tests/e2e/auth-states.spec.ts`：第 210 行那条补日程/分类假接口。

## 2. 每条命令的结果

| 命令 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| `npm run build` | 构建通过（无测试） | 0 | 0 |
| `npm run check` | 571 | 0 | 0 |
| `npm run test:worker`（按 AGENTS 补充） | 209 | 0 | 0 |
| `npm run e2e -- tests/e2e/today.spec.ts --repeat-each=2 --trace off` | 80 | 0 | 0 |
| 指定 10 个 e2e 文件那条命令 | 426 | 0 | 18（原有按浏览器跳过） |

## 3. 第四节每条怎么修的、由哪条测试管着

1. **再进页面一次都不取**
   - `calendarStore` 新增 `enterRanges`：同一段也开一批悄悄取数，分类放在同一批里（一次 `events` + 一次 `categories`，不再另发一次分类请求）；段变了按新段取一次。
   - `TodayPage` 用 ref 记住本次进入已处理的段键，`CalendarPage` 用 ref 记住首次设段；严格模式重复执行副作用也只触发一次。
   - 已有内容时先在界面上保留，响应回来再合并；失败安静。
   - 测试：`today.spec` 第 9、13 条（第 13 条检查今天→我的→今天、日历→外观→日历各正好一次、分类同批、慢请求时先显示已有再换新）；单元测试 `calendarStore.test.ts` 新增进页面同段取数与分类同批。

2. **从日历切回今天页闪骨架屏**
   - 仓库新增 `fetchedMonths`，按月份记成功取过的月份；一组的每个月都取过时，新范围初始即 `loaded`，先显示已有内容/直接「今天很轻松」，仍会悄悄刷新。没取全过仍 `loading` 显示骨架屏；取过但这次失败保持 `loaded`、不设 `loadFailed`。
   - 清空登录态时清 `fetchedMonths`；请求成功回调在现有 session/batch 过期判断之后才记月份，旧人晚到请求记不进去。
   - `setRanges` 也使用月份记录，所以日历翻回取过的月份不多闪；列表是否取全仍按当前所需段/月份判断，未取全仍骨架屏。
   - 测试：`today.spec` 第 13～19 条（含首次未取完切走再回、断网回、甲乙换人、月底零点新月份未取过、500 失败不提示）；`calendar.spec` 新增两条（翻回月份再回列表不闪、首次列表二月未取仍骨架）；单元测试 `calendarStore.test.ts`、`calendarStoreAuth.test.ts`。

3. **农历没下载到行出不来**
   - 非农历文字/截止/钟点移到 `calendarPlainText.ts`，`ItemRow.tsx` 和 `useDeadlineClock.ts` 只引用它；`agenda.ts` 的日期小字拆到 `calendarText.ts`；`TodaySchedule` 及两块内容静态进首页，主包不含农历。
   - 只有日期后面的小字通过 `todayNote.ts` 动态加载：先单独取 `lunar-javascript` 叶子块，再取 `calendarText`，失败只不写小字、不弹提示条；恢复联网/切回前台再试一次。
   - 市面文字结果不变，原有文字单元测试全部通过。
   - 测试：`today.spec` 第 20 条（拦截农历脚本时行照常显示、联网与切回前台重试；还验证了主包内容不再请求单独安排块），`calendar.spec` 农历测试（拦截农历时今天页空状态照常显示且无骨架屏）；构建大小检查见第 4 节。

4. **两条旧测试 + 排查其他旧测试**
   - `step6-feedback-examples.spec.ts` 第 502 行：先直接打开今天页量出联网/断网监听数，再进展示页（仍断言 1/1），离开展示页后与今天页基准比较，不是简单把数字改大。
   - `auth-states.spec.ts` 第 210 行：确认是创建账号后进今天页去问真日程/分类接口得到 401 被退回登录页；在测试里补 `mockCalendarApi`，原断言不变。
   - 全仓库排查了手写登录态/设置流程且会进今天页的旧测试：其他都经 `mockPrefsApi`（已带空日程/分类假接口）或真实服务器预置账号，只有这一条漏了。

## 4. 首页主包与农历下载时机

- 首页主包：`index-BQj2X03j.js`，gzip **252.18 kB**（原 248.37 kB，增加 **3.81 kB**，未超过 15 kB 上限）。
- 主包内没有农历代码。今天页首帧先直接渲染两块内容和日期；日期后小字在挂载后动态加载 `todayNote` → 农历叶子块 `lunar-javascript`（gzip 101.26 kB）和 `calendarText`；失败时联网/切回前台重试。日历页本身仍按原样懒加载日历代码及农历。

## 5. 改坏试验 5 条各自抓到的测试

| 改坏内容 | 抓到的测试结果 |
|---|---|
| ① 进页面不取（同段不再刷新） | `today.spec` 第 13 条，两浏览器都失败：期望 1 次，实得 0 次 |
| ② 进页面取两次（去掉严格模式防重） | `today.spec` 第 13 条，两浏览器都失败：期望 1 次，实得 2 次 |
| ③ 没取全也当成取过 | `today.spec` 第 19 条，两浏览器都失败：月底换月后没出现骨架屏 |
| ④ 换人登录不清「取过的月份」 | `today.spec` 第 18 条，两浏览器都失败：乙登录没先看到骨架屏 |
| ⑤ 行又引用回带农历的文件 | `today.spec` 第 20 条，两浏览器都失败：农历被拦时今天页都出不来 |

五条均已还原，最终工作区干净。

## 6. 旧测试改了哪里，为什么没有变弱

- `step6-feedback-examples.spec.ts` 第 502 行：增加了「直接打开今天页先量一次」的基准断言，展示页仍断言 `{ online: 1, offline: 1 }`，回到今天页要求与基准完全一致；原来写死 1/1 反而抓不到多出来的监听，现在断言更强也更准。
- `auth-states.spec.ts` 第 210 行：只补了假日程/分类接口，没有任何断言删除、放宽、跳过或加时。
- `calendar.spec.ts` 农历那条：保留原有首页主包无农历、先日期后补小字的断言，另加了「农历被卡时今天页空状态和行照常显示、无骨架屏」的断言，属于加强。
- 其他旧测试文件没有改动旧断言；新增测试中没有使用 skip 或放宽期望。`calendarText.test.ts`、`agenda.test.ts` 的原有文字结果断言全部保留。

## 7. 没做完、没把握的；规则没写清、自己定的

- **自己定的实现细节**：
  - 为了只新建一个文件，把 `AgendaRows` / `LateRows` 从 `AgendaDay.tsx` 挪到 `ItemRow.tsx`，今天页直接从 `ItemRow.tsx` 引用；这样今天页的导入链不经过 `AgendaDay.tsx` 和含农历的 `calendarText.ts`。
  - `calendarText.ts` 保留了从 `calendarPlainText.ts` 重新导出非农历函数，兼容原有测试/引用；行和截止时钟本身已直接引用新文件。
  - 为兼容 WebKit 对「依赖失败的模块图」不重试的行为，`todayNote.ts` 改为先单独动态导入 `lunar-javascript` 叶子块，再导入小字算法；该问题在改坏试验和重试测试中已用两个浏览器验证。
  - 月份记录除了进页面接口，也用于 `setRanges` 切回取过的月份；对已有且所需月份都取过的范围，`setRanges` 也用安静方式刷新，避免翻回旧月份时闪骨架屏或弹错；旧仓库测试全部保持通过。
- 没做完或没把握的：无。


