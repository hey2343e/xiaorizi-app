# 检查任务：0-12 第 3 份返工（页面）和第 4 份（定时 Worker）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 60 分钟，48 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连微信、Server酱、线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

- 页面返工：`git diff 1795078 d8f4784 -- src tests`，任务书 `git show 5832b4c:.github/dsh/task.md`。
- 定时 Worker：`git diff d28c0d2 7781688`，任务书 `.github/dsh/task.md`，写代码的人的报告在本文件最后。

别的上几轮查过、都对，**不用重查**。

## 一、定时 Worker 和发送（先查）

1. **会不会弄坏绑定（最要紧）**：定时在收的时候，网页同时在收、他换绑、他解除、正在发一条、收到的消息跨了好几页；同一分钟定时被叫两次、上一次还没跑完下一次又来。进度不倒退，断开的不变好，新绑定不被写坏，说过的话不丢。
2. **钥匙不对**：定时 Worker 填了另一把合格的钥匙，跑 10 次，`push_channels` 一个字不变；换回来就能收。
3. **多带的那一行**：每种原因的文字对不对；正文刚好放下、差一个字、很长、标题太长、有要转义的字，都完整地在最后一行、总长不超过 1500。只绑 Server酱、单独测 Server酱 的不带。
4. **429**：3 分钟内不重发，过后能重发，中间不能算成发出去了；ClawBot 那次已经「分不清」的不能因此又发一遍。
5. **日志和打包**：所有出错的路都走一遍，日志里没有用户、令牌、消息、网址、钥匙；`npm run pack:pages` 以后 `定时.js` 用 Miniflare 或 wrangler 本地真的跑起来，`scheduled` 能连库、能收一次（假微信）；`site/` 和以前一样。
6. **算力**：20 个人时一次运行真正占用多少毫秒（不算等网络），哪一步最多。免费版上限是 10 毫秒，超了就写进「必须修」。

## 二、页面返工（两个浏览器，触摸）

1. 五种步骤各刷新一次、关掉再打开；存的东西坏了、过期、换人登录。
2. 解除以后按真的返回，两种各试 5 次；弹窗正在关时按返回。
3. 没绑直接打开那几个地址，按页面返回。
4. **自动检查里失败的一条**：`tests/e2e/push.spec.ts`「存的 pending 坏了、旧格式、已经过期都当成没有，从头要码」在 iphone-webkit 上，最后等不到用新码问 `check`（等了 5 秒）。用 `--project=iphone-webkit --repeat-each=15` 单独跑，再和整个文件一起跑两遍。查清楚是页面真的会停住不问了，还是测试写得不稳，写出是哪一步、哪一行。

## 三、改坏试验

去掉 `id` 核对、解不开写回库，两条自己做一遍，再还原。旧测试的断言、时间、`skip` 有没有动。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1200 字）

第一行写：页面 通过 / 不通过；定时 Worker 通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条各查了什么、结果；跑过的命令和结果。

---

写代码的人的报告（定时 Worker）：

DSH 报告

# 任务 0-12 第 4 份执行报告

## 1. 修改/新增的文件

- `worker/cron.ts`（新建）：定时 Worker 入口，默认导出 `scheduled` 和 `fetch`；`fetch` 对任何请求只回 404，不读数据库、不碰密钥，也不引入 Hono 的 `app`。
- `worker/jobs/pollClawbot.ts`（新建）：用一条 SQL 取出需要接收消息的 ClawBot 频道，按「停了的每分钟收、平常的每人每 5 分钟错开收、每次最多 20 人、随时轮换」挑人；最多 5 人同时收，每人最多等 4 秒，单个人出错不影响其他人，每次运行只写一行汇总日志。
- `wrangler.cron.jsonc`（新建）：`xiaorizi-cron`、每分钟一次、绑定同一个占位 `DB`、`compatibility_date` 与 `wrangler.jsonc` 相同、`workers_dev: false`、`upload_source_maps: false`、不放任何密钥。
- `worker/services/push/service.ts`：拆出内层 `pollClawbotOnce`（返回 `none/spoke/needRebind/failed/undecryptable`，不再查状态），外层 `pollClawbot` 行为不变；改用 Server酱 时按原因带提示并补上「状态正常但没有会话标识」的改用判定；实现 429 后 3 分钟内不再占位重发；发成功时只有状态是 `ok` 才清 `last_error`；把 `shared/schemas/index.ts` 改为直接引用 `shared/schemas/push.ts`，避免把 `rrule` 包进定时包。
- `shared/logic/pushText.ts`：只新增两种改用提示常量和 `buildPushPayloadWithHint`，原有函数和测试行为不变。
- `scripts/pack-pages.mjs`：用 `wrangler deploy --dry-run --outdir` 生成 `dist-pages/定时.js`，关闭 source map，`assertNoSecrets` 纳入 `定时.js`，检查不含 `lunar-javascript`/`rrule`，载入打包结果确认默认导出有 `scheduled` 且 `fetch` 回 404；`site/` 不放 `定时.js`。
- `worker/cron.test.ts`（新建）：入口导出、404、未配置、定时入口实际运行测试。
- `worker/jobs/pollClawbot.test.ts`（新建）：定时挑人、并发、超时、保护条件、日志、测量测试。
- `worker/push.test.ts`：新增改用提示、429 冷却、成功保留错误说明测试；只改了一条旧断言（见第 6 节）。
- `shared/logic/pushText.test.ts`：新增带提示正文的测试，旧测试未改。

未改 `migrations/`、表结构、`worker/index.ts`、`worker/routes/`、`wrangler.jsonc`、`src/`、`docs/`、`.github/`、`package.json`；未加依赖，未删仓库文件。

## 2. 命令结果与 10 次连跑

- `npm run check`：通过。tsc、ESLint、CDN 检查、Schema 漂移检查通过；Vitest **39 个测试文件，584 个通过，0 失败，0 跳过**。
- `npm run test:worker`：通过。**23 个测试文件，367 个通过，0 失败，0 跳过**。
- `npm run pack:pages`：通过。生成 `dist-pages/site`、`建表.sql`、`升级.sql`、`定时.js`，并实际载入 `定时.js` 自检通过。
- 新的定时测试（`worker/cron.test.ts`、`worker/jobs/pollClawbot.test.ts`）加 `worker/push.test.ts` 连跑 10 次：**10 次通过，0 次不通过**；每次 3 个文件、78 个测试通过，无跳过。

## 3. 第四、五、六节规则与测试对应

### 第四节 定时 Worker

- 入口导出、`fetch` 404、不读库不碰密钥：`worker/cron.test.ts`「默认导出有 scheduled 和 fetch；fetch 任何请求回 404 且不读库、不碰密钥」；打包自检也实际调用 `fetch` 验证 404。
- 配置 `wrangler.cron.jsonc`：`pack:pages` 实际读取该配置做 dry-run 打包；字段按要求写入。
- 收谁：
  - 正常 5 分钟错开、10 分钟每人 2 次：`pollClawbot.test.ts`「平常的 5 分钟里正好收一次…」
  - 停了的每分钟都收（含 24 小时没说话）：`pollClawbot.test.ts`「停了的每分钟都收…」
  - 断开/停用/只绑 Server酱 不收：`pollClawbot.test.ts`「断开的、停用的、只绑 Server酱 的不收」
  - 45 人每次不超过 20、多轮都收到：`pollClawbot.test.ts`「45 个人时每次不超过 20…」
  - 停了的超 20 人轮换且先收：`pollClawbot.test.ts`「停了的超过 20 个时也轮得到…」「选人纯函数：停了的先收…」
- 怎么收：
  - 说话后从停恢复、会话标识和时间换新：`pollClawbot.test.ts`「说了话的…」
  - `-14` 写断开：`pollClawbot.test.ts`「-14 写成断开」
  - 解不开/断网/挂 4 秒/抛错不影响别人：`pollClawbot.test.ts`「一个人解不开、断网、挂住 4 秒…」「一个人写库抛错…」「断开的不会因为收到消息变好…」
  - 同时在等不超过 5：`pollClawbot.test.ts`「同时在等的从不超过 5 个」
  - 网页同时在收进度不倒退：`pollClawbot.test.ts`「网页同时在收，进度不会被盖回旧的」
  - 换绑后旧请求不写坏新绑定：`pollClawbot.test.ts` 两条「收到一半他换绑了…」（说话 / -14）
  - 断开的不会变好、解不开不改库：`pollClawbot.test.ts`「断开的不会因为收到消息变好，解不开的库一个字不改」
- 日志：
  - 单行格式且不含用户/令牌/会话/正文/钥匙：`pollClawbot.test.ts`「一次运行只写一行…」
  - 未配置、查库失败两条错误路：`pollClawbot.test.ts`「没配钥匙只写 cron not configured…」「查库失败只写 cron db error…」；`cron.test.ts`「没配钥匙写 cron not configured…」
- 额度：20 人假 fetch 测量测试「20 个人一次运行：量耗时和查库次数」；并发上限测试「同时在等的从不超过 5 个」；打包自检检查不含 `lunar-javascript` 和 `rrule`。
- 打包：`pack-pages.mjs` 的 `buildCronBundle` 自检（单文件、无 source map 引用、禁依赖、载入后检查导出和 404）；`assertNoSecrets` 覆盖 `定时.js` 已用临时假 `.dev.vars` 实测会拦下。

### 第五节 改用 Server酱 多带一句

- 两种固定文字：`pushText.test.ts`「提示的两种固定文字和设计表一致」。
- 第一句各情况（停了 / 返回停了 / 没发成 / 分不清 / 没有会话标识）：`push.test.ts`「停了、没发成、分不清送到没有、没有会话标识都带第一句」。
- 第二句各情况（返回断开 / 本来就断开 / 解不开）：`push.test.ts`「发的时候断开、本来就是断开、解不开都带第二句」。
- 刚好放下、差一字、很长、标题太长挪正文、转义、拦词：`pushText.test.ts`「改用 Server酱 时多带一句提示」下 8 条用例；`push.test.ts`「改用时标题太长…」。
- 发测试也带：`push.test.ts` 旧测试「内容固定；两种都绑时……」（已更新断言带提示）。
- 不带的三种情况：`push.test.ts`「不带的三种情况：只绑 Server酱、点进 Server酱 单独测试、正常 ClawBot 发送」。

### 第六节 小修

- 429 后 3 分钟冷却、2 分 59 秒不重发、3 分钟可以、其他失败马上可以：`push.test.ts`「Server酱 返回 429：2 分 59 秒内不重发，3 分钟可以；别的失败马上可以」。
- 发成功只有状态 `ok` 才清 `last_error`，停/断开保留，`last_success_at` 照写（两种推送）：`push.test.ts`「发成功时只有状态 ok 才清 last_error…（两种推送）」。

## 4. 改坏试验结果

逐条改坏、运行相关测试、确认失败后都已还原，工作区干净：

1. 去掉 5 分钟错开：`pollClawbot.test.ts` 失败，`expected 10 to be 2`。
2. 去掉同时最多 5 个：`pollClawbot.test.ts` 失败，`expected 12 to be 5`。
3. 去掉单人出错隔离：`pollClawbot.test.ts` 失败，日志变成 `cron db error` 而不是 `cron poll picked=2…`。
4. 改用提示不留位置：`pushText.test.ts` 与 `push.test.ts` 的改用测试均失败（提示行丢失/不在最后）。
5. 去掉 429 三分钟冷却：`push.test.ts` 失败，2 分 59 秒时返回 `sent` 而应为 `duplicate`。
6. 去掉进度核对条件：`pollClawbot.test.ts` 失败（`cron-old-cursor` 覆盖了 `web-new-cursor`），旧网页测试也失败（`cursor-first-old` 覆盖 `cursor-second-new`）。

## 5. `定时.js` 大小与一次运行数据

- `dist-pages/定时.js`：**1,006,273 字节**（约 **982.69 KiB**，gzip 约 **163.54 KiB**），单文件，无 source map 引用，不含 `lunar-javascript`、`rrule`，也不在 `dist-pages/site/` 里。
- 20 个人、假 `fetch` 马上返回：一次运行耗时 **11 毫秒**（测试环境最终一次；多次测量在 8–14 毫秒之间）。
- 查库次数：**1 次 SELECT + 20 次 batch UPDATE，共 21 条 SQL**；包装计数器的计数为 `prepare=21、bind=21、exec=1、batch=20`。
- 对外请求：20 个（不超过 50），同时在等最多 5 个（不超过 6）。

## 6. 旧测试改动

只改了一处旧断言：`worker/push.test.ts` 里原「内容固定；两种都绑时外面的先用 ClawBot，失败改用 Server酱；via/fellBack/push 都对」测试中，ClawBot 停了改用 Server酱 时原来断言：

`expect(last.get('desp')).toBe(TEST_TEXT)`

这是按旧规则写的（改用时不带提醒），现在新规则要求改用（含发测试）正文最后必须带第一句，所以改为断言：

`expect(last.get('desp')).toBe(\`${TEST_TEXT}\n微信 ClawBot 发不出去了，去跟它说一句话就能恢复。\`)`

标题不变、`fellBack: true`、`via: 'serverchan'` 等原有断言都保留；没有删除、放宽任何断言，也没有加 `skip`。其余旧测试和 `shared/logic/pushText.test.ts` 旧用例均未改。

## 7. 自己定的地方 / 没把握的地方

- 挑人里的「算出来停了」按任务允许的方式只看最后说话是否满 24 小时；条数满的靠平常 5 分钟节奏收，没有在挑人时额外查 `push_log`。
- 分到 5 分钟哪一格用频道 `id` 做固定哈希取余；超过 20 人时按 `id` 排序、按轮次乘名额取模轮换，保证连续几轮覆盖到所有候选。
- 定时日志把超时算 `none`、解不开算 `badKey`、其他网络/接口/写库错误算 `failed`；条件写回 0 行（进度已前进或已换绑）按接口返回结果计数，但不改数据库。
- 429 的 3 分钟从 `push_log.created_at`（最后一次占位时间）算起。
- `wrangler.cron.jsonc` 除要求字段外加了 `upload_source_maps: false`，打包命令也同时传 `--upload-source-maps=false`，双保险避免 source map 引用。
- 为满足「`rrule` 不要打进这个 Worker」，把 `service.ts` 对共享 schemas 的引用从总入口改成直接引用 `shared/schemas/push.ts`，行为不变。
- 没有发现规则冲突或无法完成的事项；未部署、未推送、未连接任何真实微信/Server酱/线上环境。


