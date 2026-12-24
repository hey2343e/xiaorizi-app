# 任务 1a-01 + 1a-03：分类、日程、单次改动三张表，和存取日程的接口

你是执行工程师，一次做完这一个任务。计划已经批准，**用户已同意新加这三张表**，不用再等确认。没有界面。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-03] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次，别等到最后。
- 总时间 110 分钟。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。测试里的名字用「小满」「爱丽丝」这类假名。
- **另一个人正在同时写日历界面**（`src/`、`tests/e2e/`、`shared/data/`、`shared/logic/holidays.ts`）。这些你都不要碰，免得合不到一起。

## 二、先读

1. `AGENTS.md`（全部遵守。第 2、3 节的派子代理和等用户确认，这次不适用）
2. `docs/04-数据设计.md` 第 1 节全部、categories、events、event_overrides；`docs/01-需求.md` 的「日程」「重复规则」「分类」；`docs/02-设计规范.md` 第 2.5、9.4、9.5 节；`docs/05-技术架构.md` 第 6 节；`docs/11-待解决问题.md` A17
3. `docs/07-测试标准答案.md` 第 2 节，特别是 **2.1**：先照它写测试，再写实现
4. 现有代码：`shared/logic/{recurrence,dateTime}.ts`、`shared/schemas/`、`worker/{index,errors,middleware}.ts`、`worker/{routes,services}/prefs.ts`、`worker/platform/` 全部、`worker/prefs.test.ts`、`scripts/{merge-migrations,pack-pages}.mjs`

## 三、不能改

- `docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`、`src/`、`tests/`
- `migrations/0000_init.sql` 和它的快照：线上已经用了，一个字都不能动。只能新增
- 现有的表、现有的接口、登录相关的一切；`recurrence.ts` 里已有函数的行为（可以多导出，不能改结果）
- 不加依赖，不删文件
- 不做：界面、发提醒、农历重复、四象限和共享这些预留功能

## 四、三张表

写进 `schema.ts`，用 `npm run db:generate` 生成**一份**新迁移（0001），看一遍生成的 SQL：只能有 `CREATE TABLE` 和 `CREATE INDEX`，不能出现 `DROP`、`ALTER`，不能碰已有的表。

- 列照 docs/04，一个不多一个不少，预留的几列（`parent_id`、`polarity`、`deviation_factor`、`quadrant`、`visibility`）也要建，这次不读不写，用默认值。
- 主键 UUIDv7；`user_id` 级联删除；`events.category_id` 可以为空，`ON DELETE SET NULL`；`event_overrides.event_id` 级联删除；`tz` 默认 `Asia/Shanghai`。
- 约束：`(event_id, occurrence_date)` 唯一；每人只能有一个 `is_default = 1` 的分类（部分唯一索引）。取值范围**不写进 CHECK**（以后会变，改约束要重建整张表），由 Zod 管；只有布尔列可以照现有写法加 0/1 的 CHECK。
- 索引：`events(user_id, date)`、`events(category_id)`、`event_overrides(user_id)`、`categories(user_id)`。

## 五、共用的纯函数（`shared/`）

1. `shared/schemas/category.ts`：12 种颜色名 `blue sky teal green lime amber orange red pink purple indigo gray`；名字去首尾空白后 1 到 10 个字、不能换行；8 个预设，顺序和颜色：学习 blue、课程 green、作业考试 orange、生活 amber、运动 teal、娱乐 pink、社交 purple、其他 gray。
2. `shared/schemas/event.ts`：接口收发的类型和校验，前端以后也用。
   - 一份「表单内容」`EventInput`：`kind, title, note, date, allDay, startTime, endTime, categoryId, remindMinutes, repeat`，`.strict()`。
   - 标题去首尾空白后 1 到 100 字，不能换行；备注最多 500 字，可以换行。长度都按 JavaScript 的 `length`。
   - 日期必须真的存在，1900 到 2100 年。时间 `HH:mm`。
   - 日程：全天时两个时间都是 `null`；不全天时两个都要有，不能一样；`endTime` 比 `startTime` 早表示第二天。
   - 截止：`allDay` 是 `false`，只有 `startTime`（几点截止），`endTime` 是 `null`，`remindMinutes` 是 `null`。
   - 提醒：不提醒是 `null`；有时间的只能是 0、5、15、30、60、1440；全天的是 −1439 到 1440 的整数（1 到 1440 是前一天，0 到 −1439 是当天，见 docs/04）。配两个互相转换的函数：（前一天 / 当天，HH:mm）↔ 分钟。
   - `repeat`：`RecurrenceOption` 的校验，多余字段拒绝，次数 1 到 999，间隔 1 到 99。
   - 出错的提示用用户能看懂的中文，尽量用 02 第 9.4 节的原话：「写个标题吧」「开始和结束是同一个时间，改一下」「这样一次都轮不到，换个星期或者晚一点结束」。
3. `shared/logic/calendarItems.ts`：`expandCalendar(events, overrides, from, to)` → 这些日子里的每一次，手机和以后的提醒都用它：
   - 每一条有 `eventId, originalDate, date, kind, title, note, categoryId, allDay, startTime, endTime, remindMinutes, completed, recurring`。单次改动已经合进去。
   - 不重复的日程不看单次改动，完成看 `completedAt`。
   - **一条坏的规则或坏的单次改动只影响它自己**：坏的改动当作没有；坏的规则当作不重复，在首次日期显示。别的日程照常，不能抛错。
   - 排序：日期 → 全天在前 → 开始时间 → 标题 → `eventId`，每次都一样。
   - 跨半夜的只算在开始那天。
4. `shared/logic/eventSeries.ts`：算「改重复的日程」会变成什么，不碰数据库。规则：
   - 先算出**用户点开时看到的内容**（日程 + 这一次的单次改动），和表单比，得出真的改了哪几组：标题、备注、分类、日期、提醒、时间组（kind + allDay + startTime + endTime）、重复。**没改的不写。** 时间组改了，提醒也一起当作改了。
   - **只这一次**：只写进这一次的 patch，和原日程一样的内容不放；`repeat` 忽略；已有的完成记录留着。
   - **全部**：改了的内容写进日程，并从所有单次改动的 patch 里去掉这几组（E11）；没改的组留着。
   - **这次和以后**：用 `splitRecurrence` 拆成两段，改了的内容写进新的一段，那一天起的单次改动搬到新的一段，同样去掉改了的组。点开的是第一次就等于「全部」。
   - 只改日期、没改重复（全部）：天和周，首次日期挪同样的天数（目标日期减这一次的 `occurrenceDate`）；月和年，几号换成新的那天，从新日期往回退同样的月数或年数（E2、E6）。自己选了星期几的，星期几不变。（这次和以后）从新日期开始，剩下的次数和结束日期照旧。
   - 改了重复（全部）：点开的那天要还在。从表单的日期按新的间隔往回退，退到不早于原来首次日期的最早一天，作为新的首次日期（E3、E4）。按周选了好几天的，按「周」对齐，原来首次日期那一周对得上就从原来的首次日期开始，对不上就从后面第一个对得上的周一开始。表单日期比原来的首次日期还早，就从表单日期开始。（这次和以后）直接从表单日期开始。
   - 日期或重复改了以后，单次改动和完成记录跟着挪到新的日子（E10）；挪过去以后不是真会发生的日子的，去掉。
   - 改成不重复：只剩表单日期那一次，这一次的完成状态带过去，单次改动去掉。不重复的改成重复：完成状态记到表单日期那一次上，那天不会发生就去掉。
   - 每月、每年的 `repeat` 给前端时**总是带上 `monthday`**，这样在 2 月 28 日点开「每月 31 日」也能显示对。收到没带 `monthday` 的，表示跟着表单日期走：日期没改而几号和原来不一样，算改了重复；日期改了，算没改重复。
   - 改完一次都不会发生，报「这样一次都轮不到，换个星期或者晚一点结束」。

## 六、接口（`worker/`）

业务逻辑放 `worker/services/{categories,events}.ts`，路由放 `worker/routes/`，沿用现有中间件和错误格式。**所有读写都带当前登录用户的 id**，请求里不接受任何用户标识；别人的 id 和不存在的 id 返回一样的 404。

**分类**

- `GET /api/categories` → `{ categories: [{ id, name, color, isDefault, eventCount }] }`，没删除的，新建的排在后面，「其他」永远最后。`eventCount` 是没删除的日程条数，重复的只算 1 个；分类已删除或为空的日程算进「其他」；一条 SQL 查完，不要每个分类查一次。这个人一条分类都没有时（删掉的也算有），先建 8 个预设。两个请求同时到也只能有 8 个：用**一条** `INSERT … SELECT … WHERE NOT EXISTS` 写完。
- `POST` 新增（最多 30 个没删除的，「其他」也算）、`PATCH /:id` 改名改颜色、`DELETE /:id` 软删除。和自己没删除的分类重名（去掉前后空格再比）不行，返回「已经有「运动」了，换一个」；改成自己原来的名字可以。两个一样的新增同时到，也只能成一个。颜色可以重复。
- 「其他」不能删，可以改名、改颜色。**认它只看 `is_default`，不看名字**：改名以后照样不能删、照样排最后、照样接住没有分类的日程；改名后可以另建一个叫「其他」的普通分类。
- 删分类**不改日程**（docs/04）：读的时候，`categoryId` 不在没删除的分类里，就当作「其他」。所以只写一处，不会出现改了一半的情况。

**日程**

- `GET /api/events?from=&to=` → `{ events, overrides }`，范围最多 400 天。`events` 是不重复且日期在范围里的，加上所有 `date <= to` 的重复日程；`overrides` 只给这些重复日程的、`occurrence_date` 在范围里**或** patch 里的日期在范围里的。没删除的才给。返回的字段用小驼峰，带 `repeat`（按第五节第 4 条的规则）和给 `expandCalendar` 用的规则；预留的几列不返回。库里 JSON 坏了不报错。**服务器不展开**（docs/05 第 6 节）。
- `POST /api/events`：表单内容 + 前端生成的 `id`（UUIDv7）→ 201。**同一个 id 再来一次**（上次其实存上了，手机没收到回应）：是自己的就按新内容更新，不多出一条；是别人的就 409，不透露更多。`categoryId` 不带就用「其他」；带了必须是自己的、没删除的。但是改日程时，原来的分类已经删除而用户没换分类，不能因此存不上。
- `PATCH /api/events/:id`：`{ scope: 'one' | 'after' | 'all', occurrenceDate, input, newId? }`。`scope` 是 `after` 时必须带 `newId`，就是新那一段的 id。同一个 `newId` 再来一次，等于对新那一段做一次「全部」，不会拆两次；两个一样的请求同时到也只拆一次。不重复的日程只能用 `all`。`occurrenceDate` 不是真会发生的、或那一次已经删了 → 409「这条安排已经变了，刷新一下再改」。
- `DELETE /api/events/:id?scope=&occurrenceDate=`：`all` 软删除；`one` 写 `cancel`，原来的 patch 和完成时间留着；`after` 把结束日期改成前一天，返回里带 `previousRrule`；从第一次起删等于 `all`，返回里写明实际做的是哪一种。
- `POST /api/events/:id/restore`：`{ scope: 'all' }`、`{ scope: 'one', occurrenceDate }`、`{ scope: 'after', rrule }`，撤销上面三种，撤销后和删除前完全一样（包括完成、单独改过的内容）。`rrule` 要通过 `parseRule` 校验。
- `PUT /api/events/:id/completion`：`{ occurrenceDate, completed }`，日程和截止都能勾，不管过没过时间。重复的只记这一次。重复发同样的请求结果一样，已经完成的不改完成时间。
- 一次操作要写好几处的，放进同一个 `batchRaw`，要么全成要么全不成。读完到写之间日程被另一个请求改过的，不能把别人的改动盖掉（写的时候比对 `updated_at`，对不上就 409）。D1 一条语句最多 100 个参数，单次改动多的时候用 `json_each(?)` 一次写。
- 免费版每个请求只有约 10 毫秒计算时间：写接口里不要为每条单次改动各展开一遍规则，一次展开成集合再比。
- 日志不输出标题、备注等内容。

## 七、给用户升级线上数据库的 SQL

`npm run pack:pages` 现在生成的 `建表.sql` 只能用在空数据库。再加一份 `dist-pages/升级.sql`：只含 0000 以后的迁移（去掉 `statement-breakpoint`）和往 `d1_migrations` 写迁移名的语句，每一份新迁移都按顺序包括。函数放 `merge-migrations.mjs`，保持纯函数。测试：空库执行 0000（含 `d1_migrations`）→ 放几条旧数据 → 执行升级，结果和正常迁移完全一样，旧数据一行不少；不能包含 0000 的任何语句。

## 八、测试

- **先写** `shared/logic/eventSeries.test.ts`，docs/07 第 2.1 节 E1 到 E14 一条不少，期望值写死，不能用被测的函数算期望值。
- `calendarItems`：R1、R2、R8 走一遍；坏规则、坏改动只影响自己；挪到范围内外的单次改动；排序；完成。
- 校验：每条规则的边界（100 和 101 字、500 和 501、相同时间、第二天结束、2 月 30 日、截止带提醒、−1439、−1440、1440、1441、次数 0 和 1000）。
- 接口（`worker/categories.test.ts`、`worker/events.test.ts`）：
  - 没登录 401；`Origin` 不对 403；多余字段 400
  - **甲看不到、改不了、删不了、勾不了、撤销不了乙的任何东西**，每个接口都试；乙的分类 id 不能用
  - 预设分类两个请求同时到只有 8 个；删了几个以后不会再补
  - 删分类：里面的日程一条不少，算进「其他」的 `eventCount`；单次改动里用了这个分类的也不报错；「其他」改名后再试一遍上面这些
  - 三种范围的改、删、撤销，查完再用 `expandCalendar` 展开对日期；E7、E10、E11、E13 从接口走一遍
  - 同一个 `id`、同一个 `newId` 重发，先后到和同时到都不多出一条
  - 中途失败时一处都没写进去
  - 200 条单次改动时能改「全部」
- 迁移测试、约束测试、`test-utils.ts` 的清空顺序和级联测试补上三张新表。**旧断言不能删、不能放宽**，表的数量从 10 改成 13。
- **改坏试验**，逐条改坏、确认有测试失败、再还原，结果写进报告：①查询漏了 `user_id`；②改「全部」时没动的内容也写进去；③「这次和以后」不搬单次改动；④重发 `newId` 又拆一次；⑤删「只这一次」时清掉 patch；⑥坏规则让整个展开抛错；⑦E4 直接从原来的首次日期开始；⑧预设分类改成先查再插；⑨不比对 `updated_at`；⑩分类删除时把日程改到「其他」。哪条改坏了测试还通过，就补测试。
- 量一下 `expandCalendar`：100 条重复日程、42 天，在 Node 里跑 20 次取中位数，写进报告，不作为测试。

## 九、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run pack:pages
```

看一遍 `dist-pages/升级.sql` 的内容，贴进报告。同一个问题改 2 轮还不行，停下来写进报告。

## 十、报告格式

1. 改了和新建了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个，失败的贴摘要
3. 改坏试验 10 条，各自是哪条测试抓到的
4. 每个接口的请求和返回各一个例子（给写界面的人看）
5. `升级.sql` 全文；`expandCalendar` 的耗时
6. 文档没写清、你自己定的地方
7. 没做完、没把握的。没有就写「无」
