# 检查任务：补打卡的后台（一张新表）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。命令输出先截短再看，不要把整份日志、整个大文件读进来。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。
- 会多发卡、少发卡、丢卡、丢打卡记录、存错、看到或用到别人的、没开补打卡的人行为变了、用不了的，算「必须修」；别的写进「可以以后修」。

看 `git diff f8627d9cbda665b729084fef66d811c2ab16807d 7cf693295d748fce0a86d2713551706bb0e2e972`（不看 `.github/`）。要求全文在工作区的 `.github/dsh/task.md`（重点第三、四、五节），规矩在 `docs/02` 第 9.10 节「补打卡」、`docs/04` 第 4、9 节、`docs/07` 第 4 节 C1 到 C15。

1. **没开的人一点没变**：同一批随机操作（打、取消、昨天、前天、暂停、删除、撤销、重发，至少 300 组），在 `f8627d9cbda665b729084fef66d811c2ab16807d` 和现在各跑一遍，回答和库里（除了多出来的 `recent`、`cards`）完全一样。旧手机页面不认识新字段，存别的设置时不会把 `makeup` 冲掉。
2. **自己写一个笨办法的模拟**（每人一堆卡和记录，照任务第四节一条条做），随机 500 组、每组几十步（开关、换设置、打、取消、补、领、换日子、暂停、删除、撤销），和真接口每一步比：剩几张、哪天打过、`awarded`、报错文字。对不上的逐个说清谁错。
3. **一起成功或一起不成功**：在用卡、写记录、还卡、送卡、收卡每一步让数据库出错，看有没有只成一半。送卡和打卡不在同一次写里的，断在中间再点一次能不能补上，会不会多给。
4. **并发**：最后一张同时补两天、同一天同时补和取消、同一天同时打和取消、同时领、补打时习惯被删或暂停；最后张数和记录对得上，不会变负、不会一张用两处、不会用了卡却没记录。
5. **取消**：用卡补的、没开时补的、当天打的，各自取消；关掉补打卡以后取消昨天用卡补的；换成 7 天以后取消 20 天前补的，应该怎样、实际怎样。
6. **日子**：`today` 传假的不能多领、多送、补到范围外；跨年、闰日、世界时 12 小时到 14 小时的边界；东边西边飞一趟（`today` 退回一天）会不会多领，最多多几张。
7. **设置**：`makeup` 每一项的坏值、缺项、两样都没有；两台手机同时改别的设置和补打卡设置都留下；老用户读出来是没开；只改一项别的设置时没有被顺手写上默认值而出错。
8. **数据库**：0004 在有数据的 0003 库上跑，旧数据逐行一样；整份能原样贴进 Cloudflare 网页的数据库控制台；0003 加 0004 接在一起贴也行；习惯彻底清掉以后，用过的卡还是用过的，没用的还算数。备份全列、还原一字不差，指着没备到的习惯的写空。
9. **互相看不到**；日志、报错里没有习惯和那件事的名字。
10. **算力**：10 个习惯各 3 年记录，打卡那次分清等数据库和真的算力各多少；`GET` 比原来多多少。
11. 挑三处改坏试测试管不管得住；改了期望的旧测试逐条看，有没有变松。

跑：`npm run check`（只许图标清单那条红）、`npm run test:worker`、`npm run pack:pages`，前两个不要同时跑。`push.test.ts` 超时和 `backup.perf` 差一点点是已知的，单独重跑过了就行。不用跑 e2e。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告





【换了备用】

## 任务 1b-05 完成报告

已提交：`7cf6932 [功能] 补打卡后台与补打卡卡表`

**新迁移 `migrations/0004_makeup_cards.sql` 全文**
```sql
CREATE TABLE `makeup_cards` (
`id` text PRIMARY KEY NOT NULL,
`user_id` text NOT NULL,
`source` text NOT NULL,
`earned_date` text NOT NULL,
`earned_habit_id` text,
`used_habit_id` text,
`used_date` text,
`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
FOREIGN KEY (`earned_habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE set null,
FOREIGN KEY (`used_habit_id`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE INDEX `makeup_cards_user_id_idx` ON `makeup_cards` (`user_id`);
CREATE UNIQUE INDEX `makeup_cards_task_once_unique` ON `makeup_cards` (`user_id`,`earned_date`) WHERE source = 'task';
CREATE UNIQUE INDEX `makeup_cards_streak_once_unique` ON `makeup_cards` (`earned_habit_id`,`earned_date`) WHERE source = 'streak';
CREATE UNIQUE INDEX `makeup_cards_used_once_unique` ON `makeup_cards` (`used_habit_id`,`used_date`) WHERE used_date is not null;
```

**改动文件**：新增迁移及 meta、`shared/schemas/makeup.ts` 及测试、`worker/services/makeup.ts`、`worker/makeup.test.ts`；改 `streak.ts`/测试、`effects.ts`/`habit.ts`/`index.ts`、`worker/platform/schema.ts`、`habits.ts`、`routes/habits.ts`、`index.ts`、`prefs.ts`、`backup.ts`、相关 worker 测试与表清单测试、docs 01/04/06/07。

**命令结果**：`npm run check` 仅 `Icon.test.ts` 图标清单 1 个失败（预期），其余 tsc/eslint/1151 测试通过；CDN 与 schema 漂移检查通过；`npm run test:worker` 40 文件 737 个全过；`npm run pack:pages` 成功。

**C1–C15 测试**：`worker/makeup.test.ts`（C1–C15，C2/C3 合并、C15 重发与并发各一个）；补 `canCheckIn` 测试在 `shared/logic/streak.test.ts`，设置校验在 `shared/schemas/makeup.test.ts`；备份还原、30 天清理在 `worker/jobs/backup.test.ts`；0003→0004 在 `worker/makeup.test.ts`。

**改坏试验**：①拆两次写→原子性测试 500 失败；②没用过看 `used_habit_id`→清理测试 left 变 2 失败；③补打也送→C10 失败；④收回不看 `used_date`→C9 失败；均已还原。

**数字**：10 个习惯各 3 年记录打卡：改前 prepare2/exec1/batch1/bind2，改后 prepare5/exec4/batch1/bind5，即多 3 条查询、batch 不变；耗时约 6ms（改前 3ms，多用约 3ms，单次有波动）。

**自己定的**：未指定的报错文案用「那件事最多 10 个字」「那件事不能换行」「这一天不是用卡补的」；32 天按世界时含今天往前 31 天；一次没打过补更早回「第一次打卡以前的不能补」；领卡回 `{ cards }`。其余无。


【用量】请求 110 次；输入 226,967，命中缓存 26,902,528，输出 127,795，合计 27,257,290 token


