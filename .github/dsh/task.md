# 任务 1a-04 第 3 次返工：日程表加一格「存的编号」，由服务器认，不再比内容

你是执行工程师，一次做完这一个任务。计划已经批准（包括给还没上线的 `events` 表加一列），不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-04] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次：先服务器，再手机这边，再测试。
- 总时间 100 分钟。**不要跑全套 e2e**，只跑最后列出的。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/02-设计规范.md` 第 9.4 节「保存、关闭、删除」；`docs/04-数据设计.md` 的 events、event_overrides、「单次改动和完成记录怎么跟着走」；`worker/services/events.ts`；`src/modules/calendar/` 的 `EventSheet.tsx`、`eventSaveFlow.ts`、`eventSave.ts`、`saveReplay.ts`、`calendarStore.ts`、`calendarEdit.ts`、`calendarDelete.ts`、`calendarData.ts`、`calendarToggle.ts`。

## 三、只能改

- `worker/platform/schema.ts`、`migrations/`（只动 0001，见第五节）、`worker/services/events.ts`、`worker/routes/events.ts`、`worker/index.ts`（只加一条路由）、`worker/` 里对应的测试
- `src/modules/calendar/` 里：上面列出的文件、`calendarApi.ts`、`calendarStoreTypes.ts`、`calendarStoreTestUtils.ts`、`eventRepeat.ts`、`eventForm.ts` 和对应的 `*.test.ts`；可以新建 `saveReplay.sim.test.ts`
- `tests/e2e/` 里：`calendar-edit.spec.ts`、`calendar-edit-helpers.ts`、`calendar-data.spec.ts`、`calendar-data-helpers.ts`、`calendar-data-scenarios.ts`，`helpers.ts` 只许给假日程补新字段
- `docs/04-数据设计.md`：只在 events 表加一行 `save_id`，并把「改日程时要带上打开弹窗时看到的 `updatedAt`……」那一段换成第四节的规则

**不能改** `shared/`、`MonthView.tsx`、`MonthPage.tsx`、`DayView.tsx`、`YearView.tsx`、`CalendarPage.tsx`、`src/design/`、`src/lib/`、`docs/` 其他文件。不加依赖，不删文件（0001 按第五节重新生成除外）。觉得有错写进报告。

## 四、规则

以前靠「比内容」猜上次存好了没有，补了三次还漏。这次改成服务器记编号，**手机这边不再比内容**。

**编号怎么变**
- `events` 加一列 `save_id`：这条日程（连同它的单次改动）最后一次改内容的编号。
- 新建、修改：手机每次发出去都生成一个新的编号 `saveId`，存好时写进 `save_id`。「这次和以后」拆成两条的，两条都写这个编号。「只这一次」也写在原日程上。
- 删除、撤销删除：服务器自己生成一个新编号写进去。
- 勾完成、取消完成：**不动** `save_id`。

**服务器怎么收**
- 修改时带 `baseSaveId`（打开弹窗时看到的编号），不再带 `updatedAt`。现在的 `save_id` 和 `baseSaveId` 不一样：409「这条安排已经变了，刷新一下再改」，什么都不写。
- 编号一样、只是 `updated_at` 刚被勾完成改过，导致写不进去的：服务器自己重读、重算、再写，最多 3 次。`updated_at` 仍旧用来防两个请求同时写。
- 新建时这个 id 已经有了（不管内容一不一样、删没删）：409，**不覆盖、不恢复**。
- 「这次和以后」的 `newId` 已经有了：409。原来的 `alreadySaved` 整套删掉。
- 新接口 `GET /api/events/:id`：返回 `{ event, overrides, deleted }`，`overrides` 是这条日程的全部单次改动，不分日期。删掉的也返回，`deleted: true`；从来没有过、或是别人的，404。
- 每个返回日程的地方都带 `saveId`。删除和撤销的返回带 `previousSaveId`（改之前的）和 `saveId`（改之后的）。

**手机记什么**
- 打开弹窗时记下 `baseSaveId`，弹窗开着的时候**不换**，本地悄悄重取过也不换。`syncOwnUpdatedAt`、`eventContentKey` 换编号那一套删掉。
- 每次没得到明确结果的发送（断网、超时、5xx、409）都记下来：编号、发的是什么、发给哪条、范围、`occurrenceDate`、`newId`。

**点「保存」**
1. 还没有记下来的：直接发。
2. 有记下来的，或者这次发出去收到 409：先用 `GET /api/events/:id` 问服务器，再照下表办。取不到就算网络错误，「没存上」。一次点「保存」最多问两轮，两轮还是 409 就锁住。

改日程，E 是点开的那条，N 是「这次和以后」用的 `newId`。**先看 N，再看 E：**

| 服务器上 | 怎么办 |
|---|---|
| N 有，`deleted` | 「已经删掉了」 |
| N 有，编号是自己发过的某一个 | 那一次存好了，接着往下存（目标是 N） |
| N 有，编号不是自己的 | 锁住 |
| N 没有；E 404 或 `deleted` | 「已经删掉了」 |
| N 没有；E 的编号就是 `baseSaveId` | 都没存进去，照现在的表单正常发 |
| N 没有；E 的编号是自己发过的某一个 | 那一次存好了，接着往下存（目标是 E） |
| N 没有；E 是别的编号 | 锁住 |

新建：404 就照现在的表单新建；`deleted` 就「已经删掉了」；编号是自己的就接着往下存；别的编号就锁住。

**接着往下存**，顺序不能反：
1. 用户这次选的范围和存好的那一次不一样：锁住。
2. 表单和存好的那一次一样：当作存好，并把刚问到的日程和单次改动写进本地。
3. 表单又改过：用服务器现在的编号当 `baseSaveId`、新的 `saveId` 再发一次。目标、`occurrenceDate`、`repeat` 照现在 `resolveContinueTarget`、`locateOccurrence` 的规则，那几条没问题，保留。这一次又没结果，记进同一个列表，下次照同样的办法。

「锁住」就是提示「这条安排已经变了，刷新一下再改」，「保存」不能点，写的内容留着。

**自己刚做的删除不能把自己锁住**：在同一条重复日程上删掉或撤销「只这一次」，回应还没到就点开另一次来改。本地记下「自己把编号从 `previousSaveId` 换成了 `saveId`」，保存前顺着换到最新的那个（弹窗的 `baseSaveId` 正好等于 `previousSaveId` 才换）。「这次和以后」「全部」的删除不用管，锁住就行。

**本地拼起来的数据可能新旧不一**：月历一次取三个月，日程和单次改动可能来自不同的时候，例如有一个月没取到。仓库要记下「每个月取到时，这条日程是什么编号」。打开弹窗时，点开那次原来的日期、显示的日期这两个月的编号和日程本身的编号不全一样，就用旧的那个当 `baseSaveId`（这样会被服务器拒绝，不会盖掉别人的），并悄悄重取一次。自己存好、自己删除以后，把等于原编号的都换成新编号。

`saveReplay.ts` 里「算出应该是什么样再比」的函数（`expectedStateForAttempt`、`attemptMatchesExpected`、`completionSignature`、`serverMatchesBefore`、`analyzeReplay`、`replayExtraRanges`）用不到就删，不要两套并存。

## 五、数据库

- 列：`save_id text NOT NULL DEFAULT ''`。
- `events` 表还没上线、也没进 main，所以**不加 0002**，重新生成 0001：删掉 `0001_calendar_tables.sql`、它的 snapshot 和 `_journal.json` 里那一条，再 `npm run db:generate -- --name calendar_tables`。0000 一个字都不能动。生成后和旧的 0001 对比，除了多这一列，别的都要一样。
- `migrations.test.ts`、`migration-safety.test.ts` 不放宽。

## 六、必须修好的（审查在真弹窗里点出来的）

1. 每周二，A 点开 12-15 改标题 → 全部 → 回应丢了。B 把 12-22 那次的标题单独改掉。A 再改标题 → 全部：要锁住，12-22 还是 B 的。A 第一次根本没发到时也一样。
2. A 新建 12-15，回应丢了。B 挪到 2027-03-10、写了备注。A 再点保存：锁住，B 的都在。B 是删掉的：「已经删掉了」，不能弄回来。
3. A 点开 → B 写备注、改成 15:00 → A 的网断了又好、本地重取过 → A 改标题，第一次没发到，再点：锁住。第一次就发到的也锁住。
4. 重复日程，B 单独给这一次写了备注，A 的网断了又好，A 改标题：锁住，备注还在。
5. 每周二，点开 12-15 改标题 → 只这一次 → 存好了但回应丢了 → 再点保存选「全部」：锁住，不能说存好了。
6. A「这次和以后」没发到，B 改了标题，A 再存：「这条安排已经变了」，不是「已经删掉了」。
7. 新建超时后改了字再存，存好了；第一次的请求这时才到服务器：409，新字还在。修改也一样。
8. 单独挪过日子的那一次，点开关掉重复、存好了但回应丢了，再打开按月重复 → 每次都 400「几号和日期对不上」。服务器上已经是不重复的，按月、按年要按现在表单的日期算。先重现再修。

下面这些以前修好的不能坏：自己勾了完成再存，能存上；回应丢了原样再点，关弹窗、不多出一条、日期不挪两回；回应丢了改一下再点，能接着存；挪到别的月份回应丢了再点，能接着存；设了次数的不变多。

## 七、测试

**随机测试**（新建 `src/modules/calendar/saveReplay.sim.test.ts`，固定种子，至少 3000 组，90 秒内跑完）。**不要自己写假服务器**，用真的 `worker/services/events.ts`、真的日历仓库、真的 `runEventSave`，数据库用 `node:sqlite` 的内存库跑 `migrations/` 里的 SQL。`src` 的类型检查里没有 worker 和 node 的类型，用变量路径动态引入，我试过可以：

```ts
const load = (specifier: string) => import(/* @vite-ignore */ specifier) as Promise<Record<string, unknown>>
const events = await load(new URL('../../../worker/services/events.ts', import.meta.url).pathname)
const sqlite = await load('node:sqlite')
```

`db` 用一个小壳：`{ $client: { prepare(sql) → { bind(...args) → { all() } }, batch(list) } }`，`batch` 放在一个事务里，出错就回滚。

随机的内容：
- 不重复、每周、多选星期几、工作日、每月 31 日、每年、设了次数、设了到哪天；先带 0 到 2 个单次改动（挪过、改过标题、删掉、勾完成）
- A：三种范围，连着 1 到 4 次保存，中间随机改标题、备注、时间、日期、重复，**也随机换范围**；每次随机「正常」「没发到」「存好了但回应丢了」「回了 5xx 但其实存好了」「晚到：等 A 下一次存完才到服务器」
- B（另一台手机，走真接口）：随机改整条、**单独改点开的那次、单独改别的某一次**、挪到别的月份、删掉、勾完成
- **弹窗开着时本地随机悄悄重取**，有时其中一个月没取到
- 新建也要有，15% 左右

每组都查：
- B 改的内容，B 自己没再改过的，都还在。一次都不能丢
- 弹窗说存好了，服务器上就真的是表单里的样子，范围也对
- 没有 B、没换范围、最后一次是「正常」的，最后一定存得上（只有「那一次找不到地方」除外，单独数出来）
- 不会多出一条日程

**服务器测试**（worker）：`baseSaveId` 对不上 409 且什么都没写；同一个 id 再新建 409（内容一样、不一样、已删掉三种）；`newId` 已有 409；勾完成不变编号；删除、撤销变编号并返回前后两个；勾完成和修改同时到，修改仍然存上、完成记录也在；`GET /api/events/:id` 的四种情况，别人的日程 404。

**e2e**：第六节 1 到 6 条，每条从弹窗点到底，两个浏览器。

旧测试不能删断言，不能放宽，不能加 `skip`。直接测被删掉的函数或 `alreadySaved` 的旧测试，要换成测新规则的同一个场景，写进报告。

**改坏试验**，逐条改坏、确认有测试失败、再还原：①服务器不比 `baseSaveId`；②新建遇到同一个 id 照旧覆盖；③本地重取后换掉弹窗的 `baseSaveId`；④接着存时先看表单一不一样、后看范围；⑤勾完成也换编号；⑥「只这一次」不写编号；⑦打开弹窗时不管几个月的编号一不一样。

## 八、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/calendar-edit.spec.ts tests/e2e/calendar-data.spec.ts tests/e2e/calendar.spec.ts tests/e2e/categories.spec.ts --trace off
npm run e2e -- tests/e2e/calendar-edit.spec.ts --repeat-each=2 --trace off
```

`pack:pages` 以后打开 `dist-pages/升级.sql`，确认里面有 `save_id`。时过时不过的，先查原因，不要只重跑，也不要靠加长等待时间解决。

## 九、报告格式

1. 改了哪些文件，各一句话；删了哪些旧函数
2. 新旧 0001 的差别，逐行
3. 每条命令的结果：通过、失败、跳过各几个
4. 第六节 1 到 8 条，每条由哪条测试管着；第 8 条的原因
5. 随机测试：跑了几组、几秒，其中回应丢了、晚到、B 插进来、换范围、有一个月没取到各几组，锁住几组；一开始抓到过哪些错
6. 改坏试验 7 条，各自是哪条测试抓到的
7. 旧测试改了哪里，为什么没有变弱
8. 没做完、没把握的；规则里没写清、你自己定的。没有就写「无」
