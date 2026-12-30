# 任务 1d-01：月经记录的三张表、接口、设置（只做后台）

你是执行工程师，一次做完这一个任务。计划已经批准（用户 2026-12-30 同意加 `period_cycles`、`daily_logs`、`custom_symptoms` 三张新表，规则也定稿了），不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连线上环境。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 90 分钟，80 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥；测试里的日期、备注都编，别写成像真人的记录。
- 先读：`AGENTS.md`、`docs/01-需求.md`「1d 月经」、`docs/04-数据设计.md` 第 1、5、9 节、`docs/02` 第 10.1 节、`shared/logic/period.ts` 开头的类型、`worker/services/habits.ts` 和 `worker/services/makeup.ts` 连同路由和测试（这次照它们的写法来）、`shared/schemas/period-items.ts`、`shared/schemas/calendar.ts`、`worker/services/prefs.ts`、`worker/jobs/backup.ts`、`worker/platform/` 里管迁移的几个测试。

## 二、只能改
- 新文件：`migrations/0005_*.sql`（用 drizzle-kit 生成，连同 `meta`）、`shared/schemas/period.ts` 和它的测试、`worker/services/period.ts`、`worker/routes/period.ts`、`worker/period.test.ts`。
- 可以改：`worker/platform/schema.ts`（只加三张表）、`worker/index.ts`（只加路由）、`shared/schemas/index.ts`（只加导出）、`worker/errors.ts`（非加不可才加）、`shared/schemas/period-items.ts`、`shared/schemas/calendar.ts`（非改不可才改）、`worker/services/prefs.ts`、上面这些已有的测试、`worker/jobs/backup.ts` 和它的测试、`worker/platform/` 里因为多了一份迁移必须跟着改的测试；`docs/04` 第 2 节 `period_items` 那一行和第 5、9 节、`docs/05` 列接口和清理的地方、`docs/06` 1d-01 那一行（写「表和接口写完，等检查」）。
- **一个字不动**：`src/`、`shared/logic/period.ts`、`docs/07`、`docs/01`、`docs/02`、旧迁移。计算和测试标准答案另派，你觉得要改就写进报告。
- 不做：页面、「特殊日子」提醒、共享。不加依赖。
- **只加这三张表，别的表一列不加；这三张表也不多加 `docs/04` 第 5 节以外的列。**

## 三、表
照 `docs/04` 第 5 节，写法跟 `habits` 一样。补几处文档没写的：
- 归谁的那列级联删除。`updated_by` 可以空，指向 `users`，那个人的账号没了就变空，不能挡住删账号，也不能连带删掉记录。
- `daily_logs` 唯一 (owner_user_id, date)。`period_cycles` 给 (owner_user_id, start_date) 建普通索引。`custom_symptoms` 给 user_id 建索引，「没删除的不重名」用带条件的唯一索引。
- 取值范围不写 CHECK，由 Zod 管。

## 四、最容易错的
1. **`end_date` 可以不止一条是空的，不要限制每人只能有一条空的。** 最近一次（没删除的里面开始最晚的）空着 =「还没走」；更早的空着 =「没记哪天走的」，点「又来了」时就会这样，不替用户填，也不改那一条。
2. **「没记」和「无」是两回事**：没记存空，「无」存 `none`。
3. 服务器不替手机问话。「不到 10 天又来了」「超过 10 天走了没」都由手机问，服务器照收，不拒绝。

## 五、规矩
1. **归谁和谁在改分开传**：`worker/services/period.ts` 的函数都收「归谁的」和「谁在改」两个 id，这次路由里两个都传会话里的用户。以后共享只在路由那里换，服务里不许自己假定两个一样。
2. **日期**：要真的存在。`today` 由手机传，用 `assertTodayOnEarth` 核对。开始、结束、每日记录都不能晚于 `today`，回 400「还没到的日子不能记」。最早到哪天照日程的规定，日程没规定就从 2000-01-01 起。
3. **周期不能打架**，在写入的那一条 SQL 里判断，两个请求同时到也不能写出打架的两条：
   - 结束不早于开始，回 400「走的那天不能早于来的那天」。
   - 同一天不能有两次开始；新的开始不能落在别的一次的开始到结束之间（头尾都算）；有结束的，结束必须早于下一次的开始。违反回 409「和另一次记录的日子重叠了」。
   - 前一次没有结束日的，只要开始更早就不算重叠。
4. **接口**（都要登录；别人的、删掉的、没有的一律 404，不透露有没有）：

| 接口 | 做什么 |
|---|---|
| `GET /api/period` | `{ cycles: [{ id, startDate, endDate }], symptoms: [{ id, name, deleted }] }`。周期是没删除的全部，从早到晚。症状带上删掉的，旧记录要显示名字 |
| `POST /api/period/cycles` | `{ id, startDate, endDate, today }`，`endDate` 可以是空。`id` 由手机生成，重发同一个 `id` 不会多出一条，做法照习惯新建 |
| `PATCH /api/period/cycles/:id` | `{ startDate?, endDate?, today }`，前两样至少一样。`endDate` 传空就是「还没走」或「没记」 |
| `DELETE /api/period/cycles/:id` | 软删除。每日记录一条不动 |
| `POST /api/period/cycles/:id/restore` | 撤销删除。没在删除状态的再撤一次照样成功；撤销会和现有的重叠就回上面那句 409，什么都不写 |
| `GET /api/period/logs?from=&to=` | `{ logs: [{ date, flow, mood, symptoms, discharge, intimacy, protection, note }] }`，没记的是空，`symptoms`、`protection` 没有就是空数组。头尾都算，最多 400 天，超过回 400 |
| `PATCH /api/period/logs/:date` | 只带改了的那几样加 `today`，没带的一个不动；某样传空就是变回没记。回这一天最新的全部。做成一条 SQL，两台手机同时改不同的两样，两样都要留住 |
| `POST /api/period/symptoms` | `{ id, name }`，重发同一个 `id` 不多一条。已经有同名没删的，就回已有的那个，不报错 |
| `DELETE /api/period/symptoms/:id`、`POST …/restore` | 只写或清 `deleted_at`，以前的记录不动。撤销时已经有了同名的，回 409「已经有「…」了」 |

5. **每日记录**：
   - 症状：内置九种的英文名放 `shared/schemas/period.ts`，痛经是 `cramps`，中文名也放一起；自定义写 `custom:<id>`，必须是归这个人的。删掉的自定义症状不能新加到某天，但那天本来就有的，改别的症状时能留着。不许重复，存的顺序固定。
   - 保护措施：`condom`、`pill`、`other` 可多选，`none` 只能单独。房事不是「有」时，保护措施一律清空；同一次请求里房事不是「有」却带了保护措施，400。
   - 备注去首尾空格后最多 200 字，一个表情算一个字，可以换行；空的当没记。
   - 改完以后全都没记，就把那一行删掉，不留空行。
6. **自定义症状**：去首尾空格 1 到 8 个字，一个表情算一个字，不能换行；不能和内置九种的中文名一样，400「已经有「…」了」。没删除的最多 30 个，在写入那条 SQL 里判断，满了 400「自己加的症状最多 30 个」。
7. **设置**：
   - `period_items` 换成：`flow`、`mood`、`symptoms`、`discharge`、`intimacy`、`note`（开关，`intimacy` 默认关，其余开）、`flowHandle`（`bud` 默认 / `cloud`）、`enabled`（「用花期」，默认开）、`usualCycleDays`（15 到 60 的整数，或空 = 没填，默认空）、`usualPeriodDays`（1 到 10 的整数，或空，默认空）。去掉 `pain`、`moods`。库里旧的、坏的照旧逐项退回默认，不报错。
   - `GET /api/prefs` 多回 `period_items` 整组，和 `calendar.showPeriodDots`（「日历上标出经期」）。`PATCH /api/prefs` 收 `period_items` 里任意几样和 `calendar.showPeriodDots`，没带的一个不动。`period_items` 照 `effects` 用 SQL 合并，同时改两样不互相盖掉。
   - 先查 `src/` 读偏好的地方会不会因为多了字段报错。会的话停下这一条，写进报告，别改 `src/`。
8. **备份**：`BACKUP_COLUMNS` 加三张表，都备全列，软删除没清掉的也备；还原顺序要对得上外键。`schemaVersion` 不变。
9. **清理**：软删除满 30 天的周期照日程的条件清。自定义症状**永远不清**，旧记录要用它的名字。每日记录不清。
10. 服务器日志里不能有任何记录内容（日期、流量、心情、症状、备注都算）。报错里除了上面写明的提示语，也不能有。

## 六、测试（期望值写死；走真的 app 和真的 D1，照 `worker/habits.test.ts`）
1. 迁移：在有数据的旧库上（账号、日程、偏好、习惯、打卡、补打卡都有）跑 0005，旧表一行不少、一列不变；唯一约束、级联、`updated_by` 变空都管用。
2. 每个接口的正常情况；没登录 401；两个人互相看不到，改、删、撤销对方的都是 404，而且什么都没变；把对方的自定义症状写进自己的记录被拒。
3. 周期：上一次没走，又来一次，两条都在、上一条的结束还是空；再补上一条的结束，早于下一次开始能过，等于下一次开始不行；同一天两次、落在中间、结束跨过下一次，都 409 且没变；头天走、第二天又来能过；同时发 5 个同一天开始的，只多 1 条；删掉中间一次、在那里新加一次，再撤销旧的，409。
4. `today`：固定时钟，东 14 区已经是明天那一段、跨年那晚各一组；明天的不能记。
5. 每日记录：一样一样地改、清回没记、「无」和没记分得开；同时改流量和心情 10 次两样都在；全清空后行没了；房事从「有」改掉后保护措施清空；200 个字和 200 个表情能过，201 不行。
6. 自定义症状：同名返回已有的；和「头痛」同名被拒；8 个表情能过，9 个不行；满 30 个；删掉后旧记录还能改别的症状并留着它，别的日子加不上；删后重建同名再撤销旧的，409。
7. 设置：旧库里有 `pain`、`moods` 的能读；每个新键的边界（14、15、60、61、0、1、10、11、空）；只改一样别的不变；同时改两样都在；`customTimes` 和 `showPeriodDots` 互不影响。
8. 备份：三张表能备、能还原，再备一次一字不差；清理：29 天的留、31 天的清，删掉两年的自定义症状还在。
9. 量一次：20 年的周期（约 260 条）加 400 天的每日记录，两个 `GET` 的程序用时、返回多大、发了几条数据库查询，写进报告。

改坏试验：① 重叠判断改成先查再写；② 每日记录改成先读整行再写回；③ 把「上一次没走」当成重叠；④ 清理时顺手清了自定义症状；各要有测试失败，再还原。

## 七、最后跑
```
npm run check
npm run test:worker
npm run pack:pages
```
红的只重跑红的。

## 八、报告（不超过 500 字）
新迁移文件的全文；改了哪些文件；命令结果；每条测试在哪；改坏试验；第 9 条的数字；没把握的、自己定的，没有就写「无」。
