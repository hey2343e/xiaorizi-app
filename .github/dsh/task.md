# 任务 0-12 第 2 份：存绑定、接口（没有页面）

你是执行工程师，一次做完这一个任务。计划已经批准，改表用户已经同意（只限下面写的），不用再等确认。全程用中文写注释和报告。

第 1 份已经写好加密、和微信通信、文字、「还能不能发」。这一份把它们接到数据库和接口上。页面、定时任务是后面的任务。

## 一、环境

- 你在一次性的云端机器上，依赖已经装好。不要部署，不要推送，**不要连 `*.weixin.qq.com`、`*.ftqq.com`**，测试全部用假的 `fetch`。
- 在当前分支上直接提交，提交说明写 `[0-12] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 90 分钟，80 分钟时停手写报告。不用跑 e2e。
- 仓库是公开的：不写任何真密钥、令牌、真实姓名。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/02-设计规范.md` 第 8.5 节（只看有哪些情况和文字）；`docs/04-数据设计.md` 的 push_channels、push_log 和第 1 节改表的规矩；`docs/05-技术架构.md` 第 5、6、8 节；`worker/services/push/`、`worker/platform/crypto.ts`、`schema.ts`、`migrations/`、`worker/routes/events.ts`（照它的写法）、`worker/services/prefs.ts` 里用一条 SQL 更新的写法。

## 三、只能改

- `worker/platform/schema.ts` 的 `pushChannels`，新迁移 `migrations/0002_…`（已有的 0000、0001 一个字不动）
- `worker/services/push/`、新建 `worker/routes/push.ts`、`worker/index.ts`（只加路由）、新建 `shared/schemas/push.ts`（加进 `index.ts`）
- 对应的测试，和写死了 `serverchan` 的旧测试

`src/`、`docs/`、`package.json`、别的表都不能动。不加依赖，不删文件。非动不可就停下，写进报告。

## 四、做什么

### 1. 表 `push_channels`（每人每种一行，不建新表）
- `provider` 放宽成 `serverchan`、`clawbot`。SQLite 要重建整张表：建新表、把旧行全部搬过去、删旧表、改名、重建索引，写在一个迁移里。
- 加四列，都可以空：`session_encrypted`（会话标识，加密）、`updates_cursor`（收消息进度）、`last_spoke_at`（最后一次说话）、`state`（`ok` / `paused` / `broken`，默认 `ok`，加检查）。**不能再多加。**
- `secret_encrypted`：ClawBot 存 `{ token, userId, botId, base }` 合成一段加密；Server酱 存 SendKey。用途分别是 `push:clawbot`、`push:serverchan`，会话标识是 `push:clawbot-session`。
- 迁移测试：旧表里有行时，搬过去一个字不变；空表也能跑；`npm run pack:sql` 之类现有的脚本照常。
- 说话以后发了几条，从 `push_log` 数，不加列、不改 `push_log` 表：`items` 存 `{ "keys": ["…"], "tried": [{ "via": "clawbot", "result": "unconfirmed" }, { "via": "serverchan", "result": "sent" }] }`。数的是 `created_at` 晚于最后说话时间、`tried` 里 ClawBot 是 `sent` 或 `unconfirmed` 的行，**后来改用 Server酱 发成的也要算**。旧的空数组 `[]` 要能读。
- `last_spoke_at` 存微信给的说话时间；比服务器现在还晚的，存成现在。

### 2. 绑 ClawBot（三步，中间的东西不进数据库）
中间状态由服务器加密后交给网页拿着，叫 `pending`：用途 `push:pending`，绑在这个用户上，写着哪一步、二维码编号、地址、什么时候过期；扫到以后还有令牌。别人拿去、过期、改过、步骤不对，都当作「过期了，重新来」。
- `POST /api/push/clawbot/qr` → `{ url, pending, expiresAt }`。
- `POST /api/push/clawbot/check` `{ pending, code? }`：查一次。返回 `{ status, pending? }`，`status` 是 `waiting`、`scanned`、`needCode`、`wrongCode`、`expired`、`hello`（微信点过确认了，还差一句话）、`failed`。换地址时把新地址放进新的 `pending`，返回 `waiting`。`pending` 二维码那一步 5 分钟过期，差一句话那一步 30 分钟过期。
- `POST /api/push/clawbot/hello` `{ pending }`：收一次消息。他还没说话：`{ status: 'waiting', pending }`（带新的进度）。说了：**这时才写进数据库，换掉原来那一行**（一条 SQL，`created_at` 是现在），返回 `{ status: 'bound', push }`。要重新扫码：`expired`。写进去以前，原来的绑定照常能用。
- 等的接口最多等 12 秒就回来，由网页再问。

### 3. 绑 Server酱
`PUT /api/push/serverchan` `{ sendKey }`：先查格式，错了返回 400 和 8.5 节那几句。再发一条测试。**只有 `badKey` 不给绑**，返回 400「这个 SendKey 不对，回去重新复制一遍」，原来的不动。其他结果都绑上，返回 `{ push, result }`。

### 4. 看、解除
- `GET /api/push` → `{ ready, clawbot: { state, boundAt, lastSpokeAt, remaining }, serverchan: { state, boundAt, last4 } }`。ClawBot 的 `state`：`none`、`ok`、`paused`（用第 1 份的规则算：条数用完、满 24 小时、上次发回来说不行）、`broken`。Server酱：`none`、`ok`、`broken`。`ready` 是服务器有没有配 `ENCRYPTION_KEY`。
- `DELETE /api/push/clawbot`、`DELETE /api/push/serverchan`：互不影响，没有也算成功。

### 5. 收一次消息 `pollClawbot(userId)`
已经绑好的，收一次：说话了 → 更新会话标识、进度、最后说话时间，`state` 从 `paused` 变回 `ok`，条数重新数。没说话 → 只更新进度。-14 → `broken`。超时算没说话。后面的定时任务会用。
- 网页和定时任务可能同时收：写回时带上「进度还是我拿到时的那个」，不是就不写，不能把新的盖成旧的。
- `POST /api/push/clawbot/poll`：网页在「停了」那一页等着的时候叫它，返回和 `GET /api/push` 一样。

### 6. 发 `deliver({ userId, title, lines, kind, dedupeKey, via })`
定时任务以后也用它。`via`：`auto`（先 ClawBot，不行再 Server酱）、`clawbot`、`serverchan`（只试那一种）。
- 发以前在 `push_log` 写 `pending`。同一个 `dedupeKey` 已经是 `pending`、`sent`、`skipped`，或者 `failed` 但里面有一种是 `unconfirmed`（可能送到了），就不发，返回 `duplicate`。确定没送到的 `failed`，再叫一次可以重来，用一条带条件的 UPDATE 抢，两个同时叫只有一个抢到（docs/04：failed 在补发窗口内可重试）。发完改成 `sent` 或 `failed`，写上试过哪种、结果怎样；`error` 只写自己定的短词，不写微信的原文。
- `auto`：ClawBot 没绑、停了、断开，直接用 Server酱，不去试。ClawBot 发不出去（`paused`、`failed`、`needRebind`、`unconfirmed`）马上改用 Server酱。`unconfirmed` 可能会收到两遍，但比漏掉好，就这么定。没有 Server酱 就是没发出去。
- 结果写回那一行：ClawBot `paused` → `state=paused`；`needRebind` → `broken`；Server酱 `badKey` → `broken`；**`quota`、`limited`、`failed` 都是临时的，不改 `state`**；发成功了更新 `last_success_at`、清掉 `last_error`。解密失败（钥匙换过）→ 当作 `broken`。
- `deliver` 自己不循环重发；要不要再叫一次，由以后的定时任务决定。Server酱 发过的，ClawBot 恢复后不补。
- 有拦词：不发，记 `failed`、`error` 写 `banned`。
- 剩 2 条以内时，在 ClawBot 那条末尾加一行「（还能再发 N 条，回我一个字就能接着收）」；最后一条写「（这是最后一条了，回我一个字就能接着收）」。

### 7. 发一条测试
`POST /api/push/test` `{ via }` → `{ result, via, fellBack, push }`。`result`：`sent`、`failed`、`quota`；`via` 是真的用了哪种；`fellBack` 是 ClawBot 没发出去改用了 Server酱。内容「【小日子】这是一条测试，看到就说明能收到提醒」。同一个人 5 秒内只能点一次，10 分钟最多 10 次，超了返回 429。

### 8. 顺手修第 1 份
`clawbotWindow.ts`：上次发送返回 `paused` 以后，他 5 分钟内就说了话，现在会一直停着。改成：只要 `lastSpokeAt` 晚于 `lastSendAt` 就算说过，这里不加容差（真的停了，下次发会再变回 `paused`）。更可靠的是第 5 条：收到新消息就把 `state` 改回 `ok`，以它为准。

检查第 1 份时还查出这几条，一起修，每条都要有测试：
- **getUpdates 被 `null` 卡死**（`clawbot.ts`）：消息的时间、会话标识、内容列表，甚至整条消息是 `null`，现在整批都算失败，进度不往前走，下次还是同一批，永远收不到。改成：坏的那一条跳过，或者缺的那一格当成没有；同一批里其他消息和新的进度照常用。不是本人的消息先跳过，不检查它的内容。
- **旧的会话标识盖掉新的**（`clawbot.ts`）：一批里有好几条时，没有时间的那条不能盖掉有时间的。
- **Server酱 的 `info`**（`serverchan.ts`）：错误说明有时在 `message`，有时在 `info`，两个都要看。`code` 是 40001、文字里说「次数」「上限」的是 `quota`，不是 `badKey`。
- **长度**（`pushText.ts`）：现在按「看得见的字」数，表情会超很多。标题 32、正文 1500 都改成按 `string.length` 数，照样不能把一个表情切成两半。标题里的 U+2028、U+2029 也要清掉。
- **没有真的送到却算 `sent`**（`clawbot.ts`）：`message_id` 是 0、负数、只有空格，算 `unconfirmed`。
- **超时**（`http.ts`）：对方不理会取消信号、或者内容一直不给完时，也要到点就返回超时；到点以后才来的回应不算数。

### 9. 安全
- 都要登录，只能动自己的。没配 `ENCRYPTION_KEY`：`GET` 返回 `ready: false`，别的返回 503「服务器还没配好微信推送」，不能报 500。
- 令牌、会话标识、SendKey（最后 4 位除外）、朋友说的话、微信返回的原文，不能出现在接口返回、错误、日志、`push_log`、`last_error` 里。`pending` 是密文，也不写日志。

## 五、测试

真的本地数据库 + 假的 `fetch`。第四节每一条、每一种状态都要有，另外：
- 换绑：新的扫到了但没说话，旧的照样能发；说了话才换掉。甲的 `pending` 给乙用。
- 两个请求同时：同一个 `dedupeKey` 只发一次；同时收消息，进度不倒退；同时 `hello` 只留一行。
- 一条绑好的人从头走到尾：扫码 → 换地址 → 填数字填错一次 → 确认 → 说话 → 发 8 条、第 9 条带提示、第 10 条是最后一条、第 11 条改用 Server酱 → 说话 → 换回 ClawBot，Server酱 发过的不再补。
- 全程抓接口返回和 `console`，搜假令牌、假 SendKey，一个都没有。
- 旧测试的断言不删、不放宽、不加 `skip`。
- 改坏试验，逐条改坏、确认有测试失败、再还原：①`hello` 以前就写数据库；②`pending` 不绑用户；③`quota` 也改成 `broken`；④同一个 `dedupeKey` 发两次；⑤收消息时直接覆盖进度。

## 六、完成后运行

```
npm run build
npm run check
npm run test:worker
```

## 七、报告格式

1. 新建、改了哪些文件，各一句话；迁移做了什么
2. 每个接口：路径、收什么、返回什么、会出哪些错（下一份页面要照着写）
3. 每条命令的结果：通过、失败、跳过各几个
4. 第四节每条由哪些测试管着
5. 改坏试验 5 条，各自是哪条测试抓到的
6. 旧测试改了哪里，为什么没有变弱
7. 没做完、没把握的；规则里没写清、你自己定的。没有就写「无」
