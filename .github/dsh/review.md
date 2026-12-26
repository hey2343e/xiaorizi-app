# 检查任务：存绑定、接口（0-12 第 2 份）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 60 分钟。**先查最要紧的，45 分钟时开始写报告**，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，**不要连微信、Server酱**，全部用假的 `fetch`。报告会公开：不写真实姓名、网址、密钥。

## 看什么

`git diff 6a317d8 f579a38`。任务书是 `.github/dsh/task.md`，写代码的人的报告在本文件最后。

## 按这个顺序查（真的本地数据库 + 假 `fetch`）

1. **迁移**：先建旧库，放进两个用户、每人一条 `serverchan`、几条 `push_log`、日程，再跑新迁移：一行不少、一个字不变，索引和检查都在，别的表没动；0000、0001 没改；`push_channels` 只多了四列。
2. **越权和泄漏**：甲的 `pending` 给乙用、过期的、改一个字的、拿第一步的去第三步；没登录；`userId` 有没有从请求里拿。抓所有接口返回、`console`、`push_log`、`last_error`，搜假令牌、会话标识、假 SendKey、朋友说的话、微信返回的原文。
3. **换绑**：扫到了、点过确认、还没说话时，原来的照样能发；说了话才换掉；换微信后旧的令牌、进度、会话标识一点不留；换其中一种不动另一种；同时 `hello` 两次只有一行。
4. **发送**：ClawBot 八种结果 × Server酱 六种结果 × 三种 `via`，列成表逐格跑，看发了几次、写了什么状态。同一个 `dedupeKey` 同时叫 10 次只发一次；`quota` 不能变成 `broken`；解密失败怎样。
5. **条数**：说话后发 8、9、10、11 条；中间有 `unconfirmed` 改用 Server酱 的；说话和发送同一秒；24 小时前后各 1 分钟；末尾提示的数字对不对，加上提示后会不会超长。
6. **收消息**：两个同时收，进度不倒退；一批里有坏的、有别人的、有 `null`；他说了话 `paused` 变回 `ok`；`broken` 的不会因为收消息变回 `ok`。
7. **没配 `ENCRYPTION_KEY`、配错长度**：每个接口都试，不能 500，别的功能照常。
8. **上一份的四处必须修**（任务书第 8 条），各自重新做出来看。
9. **改坏试验 5 条**：任务书第五节那 5 条，自己各做一遍，看有没有抓到，再还原。
10. 旧测试有没有被删断言、放宽、跳过；有没有改不许改的文件；一次请求在 Cloudflare 免费版的限制（10 毫秒计算、50 个对外请求）里够不够，量一下加密解密和查库的次数。

11. **规划看代码时怀疑的三处，请先做出来看**（都在 `service.ts`）：
   - `loadClawbotLogs` 每次把这个人从头到尾的发送记录全取出来再数。放 3000 条旧记录，看 `GET /api/push` 和一次发送读了多少行、花多久。应该只取最后说话以后的。
   - 解密失败会往库里写 `broken`，连 `GET` 也写。钥匙有一次配错（以后有两个程序各配一份），配回来以后，所有人是不是还得重新绑？应该只在这一次当作不能用，不写进库。
   - 发送的结果写回时没有核对是不是同一次绑定：用旧微信正在发、还没回来，他刚好换绑成功，旧的回来说 -14 或 `paused`，新的是不是被写成断开、停了？Server酱 换 SendKey 时回来 `badKey` 也一样。
   - 自动检查有两条时过时不过（`worker/push.test.ts`，都是 5 秒超时）：「没说话只更新进度；-14 变 broken…」和「两个请求同时用同一个 dedupeKey 只发一次」。我的判断：前一条开了假时钟，代码还在查库、解密，没走到设定时器，测试就把时间推过去了，于是一直等；超时后假时钟没收回，连累了后一条。请确认是测试的毛病，还是产品真的会一直等下去、真的会发两次。

## 报告（不超过 1500 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 10 各查了什么、结果；改坏试验；跑过的命令和结果。

## 写代码的人的报告

1. 新建、修改了哪些文件，迁移做了什么

- 新建 `migrations/0002_push_channels_v2.sql`：重建 `push_channels`，provider 放宽为 `serverchan`/`clawbot`，新增 `session_encrypted`、`updates_cursor`、`last_spoke_at`、`state`（默认 `ok`，带 CHECK）；旧行只搬旧列，新列取默认值，重建两个索引。同步更新 `migrations/meta/0002_snapshot.json`、`_journal.json`，保证 Drizzle 快照一致。
- 修改 `worker/platform/schema.ts`：`pushChannels` 增加上面四列、provider/state 检查。
- 新建 `shared/schemas/push.ts`，并在 `shared/schemas/index.ts` 导出：接口入参、状态类型、`items` 形状、固定文案和短错误词。
- 新建 `worker/services/push/service.ts`：绑定、状态、收消息、发送、测试和计数。
- 新建 `worker/routes/push.ts`，并在 `worker/index.ts` 只加推送路由。
- 修改 `worker/services/push/clawbot.ts`：`getUpdates` 坏消息/坏字段跳过、非本人消息先跳过、没时间的会话标识不盖掉有时间的；`message_id` 为 0/负数/空白算 `unconfirmed`。
- 修改 `worker/services/push/serverchan.ts`：错误说明同时看 `message` 和 `info`，`40001` 但文字含次数/上限算 `quota`。
- 修改 `worker/services/push/http.ts`：硬超时，忽略取消信号、正文不给完、迟到回应都算超时。
- 修改 `worker/services/push/clawbotWindow.ts`：上次 paused 后，只要 `lastSpokeAt > lastSendAt` 就算再说过话，不加钟差容差。
- 修改 `shared/logic/pushText.ts`（第 8 节要求，虽不在“只能改”清单里）：标题/正文按 `string.length` 截断且不切坏表情，标题清掉 U+2028/U+2029。
- 测试：新建 `worker/push.test.ts`、`worker/services/push/http.test.ts`、`worker/platform/push-migration.test.ts`；修改 `worker/platform/migrations.test.ts`、`pack-sql.test.ts`、`clawbot.test.ts`、`clawbotWindow.test.ts`、`serverchan.test.ts`、`shared/logic/pushText.test.ts`。
- `src/`、`docs/`、`package.json`、其他表未动。

2. 每个接口：路径、收什么、返回什么、会出哪些错

所有接口都要登录（未登录 401），只能操作会话用户自己的数据。未配 `ENCRYPTION_KEY` 时，除 GET 外都返回 503 `{error:{code:'NOT_CONFIGURED',message:'服务器还没配好微信推送'}}`，不报 500。

- `GET /api/push`
  - 收：无。
  - 返回：`{ ready, clawbot:{ state:'none'|'ok'|'paused'|'broken', boundAt, lastSpokeAt, remaining }, serverchan:{ state:'none'|'ok'|'broken', boundAt, last4 } }`；没配密钥时 `ready:false`，状态为 none，200。
- `POST /api/push/clawbot/qr`
  - 收：无（或空 JSON）。
  - 返回：`{ url, pending, expiresAt }`，`pending` 是密文，`expiresAt` 是 ISO 字符串（5 分钟）。
  - 错：503 未配密钥；502 `{code:'UPSTREAM_FAILED',message:'微信没有给二维码，过一会儿再试'}`。
- `POST /api/push/clawbot/check`
  - 收：`{ pending, code? }`（`code` 字符串，1–8 位数字由业务判断）。
  - 返回：`{ status:'waiting'|'scanned'|'needCode'|'wrongCode'|'expired'|'hello'|'failed', pending? }`；换地址时 `waiting` 带新 `pending`，确认后 `hello` 带新的 hello 步骤 `pending`（30 分钟）。
  - 错：400 请求体不对/缺 `pending`；503 未配密钥。
- `POST /api/push/clawbot/hello`
  - 收：`{ pending }`。
  - 返回：`{ status:'waiting', pending }`（带新进度）、`{ status:'bound', push }`、`{ status:'expired' }`、`{ status:'failed' }`。最多等 12 秒。
  - 错：400 请求体不对；503 未配密钥。
- `POST /api/push/clawbot/poll`
  - 收：无。
  - 返回：与 `GET /api/push` 相同；最长等 12 秒。
  - 错：503 未配密钥。
- `PUT /api/push/serverchan`
  - 收：`{ sendKey }`。
  - 返回：`{ push, result:'sent'|'failed'|'quota' }`；除 `badKey` 外都绑定。
  - 错：400 `INVALID_INPUT`，文字为 8.5 节三种格式错误之一；`badKey` 返回 400「这个 SendKey 不对，回去重新复制一遍」；503 未配密钥。
- `DELETE /api/push/clawbot`、`DELETE /api/push/serverchan`
  - 收：无。
  - 返回：`{ push }`，互不影响，没有也算成功。
  - 错：503 未配密钥。
- `POST /api/push/test`
  - 收：`{ via:'auto'|'clawbot'|'serverchan' }`。
  - 返回：`{ result:'sent'|'failed'|'quota', via:'clawbot'|'serverchan'|null, fellBack, push }`；内容固定为「【小日子】这是一条测试，看到就说明能收到提醒」。
  - 错：400 入参不对；429 `{code:'RATE_LIMITED'}`（5 秒一次、10 分钟最多 10 次）；503 未配密钥。

3. 每条命令的结果

- `npm run build`：通过。
- `npm run check`：通过；38 个测试文件、569 个测试全部通过，0 失败，0 跳过；lint、CDN 检查、Schema 漂移检查均通过。
- `npm run test:worker`：通过；21 个测试文件、328 个测试全部通过，0 失败，0 跳过。
- 按要求未跑 e2e；未连接 `*.weixin.qq.com` / `*.ftqq.com`，测试全部注入假 `fetch`。

4. 第四节每条由哪些测试管着

- 表与迁移：`worker/platform/push-migration.test.ts`、`worker/platform/migrations.test.ts`、`worker/platform/pack-sql.test.ts`、`worker/push.test.ts`（迁移约束/未配密钥/空绑定）。
- 绑 ClawBot 三步、pending 过期/换用户/篡改/步骤不对、换绑、并发 hello：`worker/push.test.ts` 的「绑 ClawBot：二维码、pending、三步」「补充边界」。
- 绑 Server酱（格式、badKey、其他结果绑定、换绑、密文存储）：`worker/push.test.ts` 的「绑 Server酱」「补充边界」及 `serverchan.test.ts` 的 info/quota 测试。
- 看、解除、状态枚举、解密失败 broken：`worker/push.test.ts` 的「GET 状态、收一次消息 pollClawbot」「Server酱 状态」「补充边界」。
- `pollClawbot` 说话/没说话/超时/-14/并发进度不倒退：`worker/push.test.ts` 的「GET 状态、收一次消息 pollClawbot」。
- `deliver` pending/去重/重试/并发/auto 备用/状态写回/拦词/条数提示：`worker/push.test.ts` 的「deliver 发送、去重、自动改用 Server酱、写回状态」和「整条路走一遍」。
- 发测试、内容、via/fellBack、429 限流：`worker/push.test.ts` 的「发一条测试 POST /api/push/test」「补充边界」。
- 第 1 份修复：`clawbotWindow.test.ts`、`clawbot.test.ts`、`serverchan.test.ts`、`pushText.test.ts`、`http.test.ts`。
- 安全与全程防泄漏：`worker/push.test.ts` 的「整条路走一遍 + 全称防泄漏」及原有 `leak.test.ts`。

5. 改坏试验 5 条，各自是哪条测试抓到的

- ① `hello` 以前就写数据库：临时在 waiting 分支写行，`worker/push.test.ts`「hello：没说话不写数据库，带新进度；说了才一条 SQL 换掉旧绑定」失败。
- ② `pending` 不绑用户：临时把 pending 的加密上下文改成固定用户，`worker/push.test.ts`「别人拿去、改过、步骤不对，都当作过期」等 3 条失败。
- ③ `quota` 也改成 `broken`：临时让 Server酱 quota 写 broken，`worker/push.test.ts`「Server酱 quota/limited/failed 临时的，不改 state；badKey 变 broken；成功清 last_error」失败。
- ④ 同一个 `dedupeKey` 发两次：临时绕过 dedupeKey 去重，`worker/push.test.ts`「同一个 dedupeKey：pending/sent/skipped 都是 duplicate；failed 里有 unconfirmed 也不重发」及「两个请求同时用同一个 dedupeKey 只发一次」等多条失败。
- ⑤ 收消息时直接覆盖进度：临时去掉进度乐观锁条件，`worker/push.test.ts`「同时收消息，进度不倒退：写回时带上拿到时的进度，条件不满足就不写」失败。
以上均改坏确认失败后已还原，当前工作区干净。

6. 旧测试改了哪里，为什么没有变弱

- `clawbotWindow.test.ts`：按第 8 节新规则，把“paused 后 1 分钟到 5 分钟不算说话”改成“只要晚于上次发送就算说话”；仍保留“同一时刻不算、没有上次发送时间宁可暂停”。
- `clawbot.test.ts`：把原先“坏消息/坏字段整批失败”的旧断言改成新规则测试——顶层坏结构仍失败，坏消息/坏字段跳过且同批其他消息和新进度保留；补了“非本人消息不检查内容”“没时间的会话标识不盖有时间的”。不是因为放松，而是规范明确改了行为，且新断言覆盖了坏消息被跳过的结果。
- `migrations.test.ts`：原“所有 0000 之后迁移都只有 CREATE/INDEX”的断言收窄到 0001；新增了 0002 的重建列、索引、CHECK 断言。`pack-sql.test.ts` 允许 0002 重建表时重新创建 `push_channels` 两个索引，但仍禁止 0000 的其他语句出现在升级 SQL，并新增旧 push_channels 行升级后数据不变的断言。
- `serverchan.test.ts`、`pushText.test.ts`：只补充新规则用例，并同步调整被规范改掉的旧期望（string.length、表情截断），未删断言、未加 skip。

7. 没做完、没把握的；规则里没写清、自己定的

- 未跑 e2e（任务要求不用跑）；定时任务和页面未做，留给后面。
- 规则未写清、我自行确定的：
  - `push_channels.state` 做成可空、默认 `'ok'`，所以老数据迁移后是 `ok`。
  - `PUT /api/push/serverchan` 和测试接口的 `result` 统一归为 `sent`/`failed`/`quota`；绑定时的 `limited`、`unconfirmed` 归到 `failed`。
  - DELETE 返回 `{ push }`；未绑定时 `last4` 为 `null`、`remaining` 为 `0`。
  - `failed` 重试被抢到时更新 `created_at` 为这次重新发送的时间，便于“说话以后发了几条”按 `created_at` 统计；成功/失败都只写自己定的短词到 `error`/`last_error`。
  - 测试内容对两种渠道都用标题/正文「【小日子】这是一条测试，看到就说明能收到提醒」；ClawBot 第 9 条提示写「还能再发 1 条」、第 10 条写「这是最后一条了」。
  - 无时间戳的说话消息，`last_spoke_at` 记为服务器当前时间；`hello` 收到说话但微信没给会话标识时返回 `failed`，不写库；`check` 的 `alreadyBound` 按 `expired` 处理。
  - 修改了 `shared/logic/pushText.ts`，它不在“只能改”清单但第 8 节明确要求修；同时更新了迁移元数据快照，用于 `schema-drift-check`。
