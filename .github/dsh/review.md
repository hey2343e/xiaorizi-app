# 检查任务：打卡的两张表和接口（只有后台）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。命令输出先截短再看，不要把整份日志、整个大文件读进来。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。
- 会丢记录、存错、看到或改到别人的、备份里少东西、清错东西、用不了的，算「必须修」；别的写进「可以以后修」。

看 `git diff c1eeeec b0b20c16027ae38410620d213bffc055b57e0b82`（不看 `.github/`）。要求全文在工作区的 `.github/dsh/task.md`。规矩在 `docs/04` 第 4、9 节、`docs/07` 第 4、8.5 节、`docs/01` 1b。

1. **数据库**：只多了 `habits`、`habit_checkins` 两张表，列和 `docs/04` 第 4 节一样，别的表、旧迁移一个字没动。自己造一份有数据的旧库跑新迁移，旧数据逐行比；再跑一遍完整迁移，和 `schema.ts` 对得上。迁移能不能原样贴进 Cloudflare 网页的数据库控制台跑（没有它不认的写法）。
2. **互相看不到**：两个用户，每个接口拿对方的 id 试一遍，回的和「没有这个」一样，库里一行没变。没登录都是 401。日志和报错里没有习惯的名字。
3. **上限和重名**：暂停的也算；并发加、并发改名、并发撤销删除、加和撤销同时到，都不超过 10 个、不重名。
4. **删除和撤销**：位置、状态、打卡记录一样不少；删除时、撤销时正好有打卡请求到，不丢不错。
5. **排序、暂停、继续**：对不上就一条不写；排序和新增、暂停同时到，不乱、不丢；继续的排到最后。
6. **打卡**：今天、昨天能打能取消，前天、明天不行；`today` 传假的（差两天、非日期、没传）被拒；世界时 12 小时到 14 小时的边界、跨年、闰日自己各算一组。同一天并发打 10 次一条；暂停、删除的不行。「哪几天能打」确实只在一处判断。
7. **连续天数**：接口给的 `dates` 喂 `computeStreak`，跑 S1 到 S5，另随机 200 组和自己写的笨办法比。
8. **备份和清理**：两张表备全，还原到空库再备一次一字不差；挂在没备到的习惯上的记录不备；29 天留、31 天清，记录一起清，没删除的一行不少；某一步出错时不会只清一半、不影响提醒。
9. **量一次**：10 个习惯各 3 年记录，`GET` 的程序用时、大小、查询条数；备份多花多少。写代码的人量到 `GET` 9 毫秒，免费版网页每次只有 10 毫秒算力：分清多少是等数据库、多少是真的算力，把拆日期、转 JSON 各花多少写出来。
10. `worker/` 里引用 `streak.ts` 的地方加了 `@ts-expect-error`：打包后的网页程序和定时程序真能加载、真能打卡吗（用打包出来的文件试，不只看测试）。
11. 挑三处改坏试测试管不管得住；改了期望的旧测试逐条看，有没有变松。

跑：`npm run check`、`npm run test:worker`、`npm run pack:pages`，前两个不要同时跑。不用跑 e2e（页面没动，确认 `src/` 没有改动就行）。红的先单独再跑 3 次，写明几次红。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告





【换了备用】

## 任务 1b-01 报告

**新迁移 `migrations/0003_habits.sql` 全文**
```sql
CREATE TABLE `habit_checkins` (
	`id` text PRIMARY KEY NOT NULL,
	`habit_id` text NOT NULL,
	`user_id` text NOT NULL,
	`date` text NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	FOREIGN KEY (`habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `habit_checkins_habit_id_date_unique` ON `habit_checkins` (`habit_id`,`date`);--> statement-breakpoint
CREATE INDEX `habit_checkins_user_id_idx` ON `habit_checkins` (`user_id`);--> statement-breakpoint
CREATE TABLE `habits` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`sort` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `habits_user_id_idx` ON `habits` (`user_id`);
```
（`migrations/meta` 同步生成）

**文件**：新 `shared/schemas/habit.ts`、`habit.test.ts`、`worker/services/habits.ts`、`worker/routes/habits.ts`、`worker/habits.test.ts`、`0003` 及 meta；改 `schema.ts`、`index.ts`、`schemas/index.ts`、`jobs/backup.ts`及测试、`platform` 迁移/约束/打包测试、`docs/04、05、06、07`。`src/`、`streak.ts`、依赖未动。

**命令**：`npm run check` 通过（63 文件 1142 测试）；`npm run test:worker` 通过（39 文件 709 测试）；`npm run pack:pages` 成功。

**测试位置**：迁移与约束、接口、权限、上限、重名、重发、排序、删除撤销、打卡、today、S1–S5、性能在 `worker/habits.test.ts`；schema 校验在 `shared/schemas/habit.test.ts`；备份还原与清理在 `worker/jobs/backup.test.ts`「习惯与打卡记录的备份和清理」。

**改坏试验**：①先查再写上限 → 并发 5 个全 201，测试失败；②打卡 SQL 去掉「是自己的」→ 越权打卡 200，测试失败；③重排去掉核对 → 少 id 时 500/顺序变，测试失败；④清理删掉打卡记录删除语句 → SQL 断言失败；均已还原。

**第 11 条数字**：10 个习惯、10790 条记录，`GET /api/habits` 耗时 9.0 ms，返回 141192 字节，数据库查询 2 条（认证 1 + 列表 1，prepare=2/exec=2）。

**自定与注意**：接口返回新建/改/撤销为 `{ habit }`，删除/排序为 `{ ok: true }`；重发新建返回 200、新建立即 201；12-14 因世界时 11:30 时 UTC-12 为 12-14 23:30 而允许；D1 外键始终开启，故清理测试额外断言明确删 `habit_checkins`；`streak.ts` 导入缺 `.ts` 且不能改，worker 引用处加 `@ts-expect-error`。


【用量】请求 71 次；输入 139,744，命中缓存 11,422,464，输出 92,337，合计 11,654,545 token


