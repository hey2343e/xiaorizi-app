# 任务 0-12 第 1 份：加密、和微信通信（没有界面）

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

这一份只写「工具」：加密解密、和两种微信推送方式通信、判断还能不能发。**不接数据库、不加接口、不做页面、不改表、不连真的微信**，后面的任务再接。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖。不要部署，不要推送，**不要连 `*.weixin.qq.com`、`*.ftqq.com`**，测试全部用假的 `fetch`。
- 在当前分支上直接提交，提交说明写 `[0-12] …`。**提交说明里不要写「[派发DSH]」「[派发检查]」。** 每做完一块就提交一次。
- 总时间 70 分钟，60 分钟时停手写报告。不用跑 e2e。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址里的真密钥、令牌。测试里的假密钥要一眼看得出是假的（如 `SCTFAKEKEYFORTEST0000`）。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/02-设计规范.md` 第 8.5 节；`docs/05-技术架构.md` 第 6、8 节；`docs/07-测试标准答案.md` A16、第 5 节；`worker/platform/secrets.ts`、`clock.ts`、`eslint.config.js` 里的 platform-boundary；`worker/env.d.ts`；`shared/logic/notifyText.ts`。

## 三、只能改

- 新建：`worker/platform/crypto.ts`、`worker/services/push/` 整个目录、`shared/logic/pushText.ts`，和它们的测试
- `worker/platform/secrets.ts`（加读 `ENCRYPTION_KEY`）、`worker/env.d.ts`、`eslint.config.js`（只把 `ENCRYPTION_KEY` 加进原来那条「只能从 secrets.ts 读」的规则）、测试用的环境配置（只加假的 `ENCRYPTION_KEY`）

**别的都不能动**：`src/`、`tests/e2e/`、`docs/`、表结构和迁移、`worker/routes/`、`worker/index.ts`、`package.json`。不加依赖（加密用 Web Crypto）。非动不可就停下，写进报告。没有配 `ENCRYPTION_KEY` 时，现有功能照常，不能报错。

## 四、做什么

### 1. 加密 `worker/platform/crypto.ts`
- `ENCRYPTION_KEY`：base64 的 32 字节。没有、长度不对、不是 base64，`getEncryptionKey` 返回 `null`，不抛带内容的错。
- AES-256-GCM，每次随机 12 字节 IV。存成一段文字：`v1.<iv>.<密文>`（base64url）。
- 加密解密都要传「归谁用」（用户编号 + 用途，如 `push:clawbot`），放进附加数据：把甲的密文放到乙名下、换个用途，都解不开。
- 解不开（改过一个字节、换了钥匙、格式不对、版本不认识）返回 `null`，不抛错，不写日志。

### 2. ClawBot 通信 `worker/services/push/clawbot.ts`
所有函数都把 `fetch`、现在的时间、随机数当参数传进来，好测。每个请求都有超时。一次调用只发一个请求（绑定那步见下），不在里面循环等。

共用：
- 开头地址 `https://ilinkai.weixin.qq.com`。微信返回的新地址（`baseurl`、`redirect_host`）只认 `https`、主机名是 `*.weixin.qq.com`、没有端口、没有账号密码；`evil-weixin.qq.com.example`、`xweixin.qq.com`、`http:` 都要拒绝。只用它的 `origin`。不跟随跳转（`redirect: 'manual'`，3xx 当失败）。
- 请求头：`Content-Type: application/json`、`AuthorizationType: ilink_bot_token`、`X-WECHAT-UIN`（随机 32 位无符号整数转成十进制文字，再 base64）、`iLink-App-Id: bot`、`iLink-App-ClientVersion: 132106`、有令牌时 `Authorization: Bearer <令牌>`。请求体带 `base_info: { channel_version: '2.4.10', bot_agent: 'XiaoRiZi/1.0' }`。这几个数放一处，写清是哪个版本来的。
- 返回里的 `message_id`、`msg_id`、`svr_id` 超过 JS 能精确表示的范围，解析前先变成文字。
- 返回内容最多读 256KB，不是 JSON、字段类型不对都当失败，不抛出原文。

函数：
- `requestQr()`：POST `ilink/bot/get_bot_qrcode?bot_type=3`，体 `{ local_token_list: [] }`。返回 `{ qrcode, url }`；`url` 必须是 https 才收。
- `checkQr({ qrcode, base, verifyCode })`：GET `ilink/bot/get_qrcode_status?qrcode=…`（有数字时加 `&verify_code=…`，只收 1 到 8 位数字），超时 12 秒。把微信的状态变成自己的：
  - `wait`、超时、网络错误、5xx → `waiting`
  - `scaned` → `scanned`
  - `need_verifycode` → `needCode`（上次带了数字的，写明是「数字不对」）
  - `verify_code_blocked`、`expired` → `expired`（分开写原因）
  - `scaned_but_redirect` → `redirect`，带新的地址；地址不合格 → `failed`
  - `binded_redirect` → `alreadyBound`
  - `confirmed` → `confirmed`，带 `token`、`userId`、`botId`、`base`；缺 `bot_token` 或 `ilink_user_id` → `failed`
  - 不认识的状态 → `waiting`，并标明不认识
- `getUpdates({ token, base, cursor, timeoutMs })`：POST `ilink/bot/getupdates`，体 `{ get_updates_buf: cursor }`。微信返回 `{ ret, errcode, errmsg, msgs: [{ message_id, from_user_id, create_time_ms, context_token, item_list }], get_updates_buf }`，每一格都可能没有。返回：新的进度、**只留「有没有说话、最后一次的时间、最新的 `context_token`、是谁说的」**。只认 `from_user_id` 等于绑定的那个人的消息。**朋友说的内容一个字都不留**：不返回、不写日志。`errcode` 或 `ret` 是 -14 → `needRebind`。
- `sendText({ token, base, userId, contextToken, text, clientId })`：POST `ilink/bot/sendmessage`，体：
  `{ msg: { from_user_id: '', to_user_id, client_id, message_type: 2, message_state: 2, item_list: [{ type: 1, text_item: { text } }], context_token } }`。结果分成：
  - `sent`：`ret` 是 0 或没有，**并且**有 `message_id`
  - `paused`：`ret` 是 -2（条数用完或太久没说话，分不清，不能写死是哪种）
  - `needRebind`：-14
  - `unconfirmed`：`ret` 是 0 但没有 `message_id`；或者请求发出去以后超时、断线（可能已经送到，不能自动重发）
  - `failed`：其他，带错误号

### 3. Server酱 `worker/services/push/serverchan.ts`
- `checkSendKey(文字)`：先去掉前后空白和换行。没填、`sctp`/`scx-` 开头、不是 `SCT` 开头的一长串，三种错，文字照 `docs/02` 第 8.5 节的表。合格的只能有字母数字，长度 20 到 128。
- `sendServerchan({ sendKey, title, desp })`：POST `https://sctapi.ftqq.com/<SendKey>.send`，表单格式。不跟随跳转。结果：
  - `sent`：`code` 是 0
  - `badKey`：`code` 是 40001，并且文字里没有「次数」「超过」「上限」（实测错误的 SendKey 返回 `{"code":40001,"message":"[AUTH]错误的Key"}`）
  - `quota`：文字里有「次数」「超过」「上限」的，不管 `code` 是几
  - `limited`：HTTP 429
  - `unconfirmed`：请求发出去以后超时、断线
  - `failed`：其他
- `maskSendKey`：只露最后 4 位。

### 4. 文字 `shared/logic/pushText.ts`
- 标题最多 32 个字符（按看得见的字算，表情、组合字不能切成一半），不能有换行；放不下时截短加「…」，完整的话放正文。
- 几条合成一条：每条一行，开头只写一次「【小日子】」。超过 1500 字时，留前面的，最后写「还有 N 条，打开小日子看」。
- 任何要发出去的文字里有 `NOTIFY_BANNED_WORDS` 的词，返回「不能发」，由调用的人处理，不能悄悄发出去。
- 正文里的 `#`、`*`、`<`、`[` 等，Server酱 会当成 Markdown 或网页，要转义，日程标题写 `<img src=…>`、`[点我](网址)` 不能变成图片或链接。

### 5. 还能不能发 `worker/services/push/clawbotWindow.ts`
纯函数，不碰数据库。传入：绑定时间、最后一次说话的时间、说话以后发了几条、上次发送的结果、现在。返回：
- `needHello`：绑好以后还没说过话
- `ok`：还能发，带剩几条（每说一次话之后最多 10 条）
- `nearLimit`：剩 2 条以内，或离最后一次说话超过 20 小时
- `paused`：10 条用完；或离最后一次说话满 24 小时；或上次返回 `paused` 以后他还没说过话
- `needRebind`
数字都放一处。时间倒着走、最后说话时间在将来，都不能算出负数或一直「能发」。

### 6. 不能漏出去
令牌、会话标识、SendKey、朋友说的话、微信返回的原文，都不能出现在：抛出的错误、返回给调用者的错误文字、`console`、`JSON.stringify` 结果对象的错误部分。写一条测试把每个函数的每种失败都走一遍，抓所有输出，搜假密钥，一个字都不能有（SendKey 最后 4 位除外）。

## 五、测试

单元测试，期望值写死，时间固定。上面每一条、每一种状态都要有。另外：
- 加密：同一段话加密两次不一样；用固定钥匙和 IV 的一条已知答案（写死密文），保证以后改代码还能解开旧的。
- 地址：至少 12 个好的坏的。
- 改坏试验，逐条改坏、确认有测试失败、再还原：①去掉附加数据；②地址只查「包含 weixin.qq.com」；③没有 `message_id` 也算送到；④超时算失败（会重发）；⑤错误里带上请求地址。

## 六、完成后运行

```
npm run build
npm run check
npm run test:worker
```

再确认网页的包里没有 `ENCRYPTION_KEY`、`ilinkai`、`sctapi`（在构建结果的 `assets` 里搜）。

## 七、报告格式

1. 新建、改了哪些文件，各一句话；每个函数的输入、输出（后面的任务要用）
2. 每条命令的结果：通过、失败、跳过各几个；加了几条测试
3. 第四节每条由哪些测试管着
4. 改坏试验 5 条，各自是哪条测试抓到的
5. 没做完、没把握的；规则里没写清、你自己定的。没有就写「无」
