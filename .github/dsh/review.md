# 检查任务：0-12 第 1 份，加密和微信通信

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 45 分钟，35 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，**不要连 `*.weixin.qq.com`、`*.ftqq.com`**，全部用假的 `fetch`。报告会公开：不写真实姓名、网址、密钥。

## 看什么

`git diff 701335c 0a36a3f -- shared worker eslint.config.js vitest.worker.config.ts`。原任务在 `git show bee9d52:.github/dsh/task.md`，返工任务是 `.github/dsh/task.md`。写代码的人的两份报告在本文件最后。

## 按这个顺序查

1. **加密**：自己用别的工具（如 Node 的 `crypto`）按 `v1.<iv>.<密文>` 解一次，对得上；IV 真的每次随机；换用户、换用途、改任何一段、截短、加长、`v2.` 都返回 `null`；钥匙是空、短一字节、长一字节、带空格换行、base64url 写法时怎么样；错误和日志里没有钥匙和明文。附加数据拼起来会不会有两组不同的输入变成同一段。
2. **地址**：`baseurl`、`redirect_host` 各试 20 个坏的（大小写、结尾带点、`weixin.qq.com.evil.example`、`xweixin.qq.com`、反斜杠、`@`、端口、IP、中文域名、百分号编码、换行、制表符）。带令牌的请求绝不会发到别处，也不跟随跳转。
3. **结果分得对不对**：每个函数把 200/3xx/4xx/5xx/超时/断线/非 JSON/空/数组/超过 256KB/读到一半断开，乘上有没有 `ret`、`errcode`、`message_id`，列表格跑一遍。最要紧的两条：**可能已经送到的绝不能叫调用的人重发；没送到的绝不能说成送到。** Server酱 错的 SendKey 真的返回 HTTP 400 + `code` 40001。
4. **朋友说的话**：`getUpdates` 的返回、错误、日志里一个字都没有；别人发来的不算；没有时间、时间是文字或负数的消息怎么处理。
5. **文字**：标题按看得见的字截到 32，表情、国旗、家庭表情、组合字不切半；Server酱 说的是「字符」，看截完以后按别的数法会不会超；转义以后 `<img>`、`[点我](网址)`、反引号、表格、`javascript:` 都不会变成图片或链接，平常的标点（如「1.」「-」「_」）不会多出看得见的反斜杠；拦词有没有误伤常用词。
6. **还能不能发**：把「绑定、说话、发 n 条、上次结果、现在」随机组合跑 1 万组，和自己另写的一份规则对。已知一条：`paused` 以后 5 分钟内他就说了话，现在会一直停着，下一份会改，不用再报。
7. **没有配 `ENCRYPTION_KEY`** 时整个网站照常。网页的包里搜不到 `ENCRYPTION_KEY`、`ilinkai`、`sctapi`。
8. **改坏试验**：任务书里的 5 + 3 条里挑 5 条最要紧的自己做，再还原。
9. 有没有改到不许改的文件；测试有没有靠放宽来通过；测试里有没有像真密钥的东西。

## 报告（不超过 1500 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 9 各查了什么、结果；跑过的命令和结果。

---

## 写代码的人的报告（他说的不一定对，自己查）

DSH 报告

## 1. 文件与函数接口

### 新建

- `worker/platform/crypto.ts`：AES-256-GCM 加解密，密钥从 `secrets.ts` 读取，密文绑定用户编号和用途。
- `worker/platform/crypto.test.ts`：11 条加密测试，含固定密钥、固定 IV 的已知答案。
- `worker/services/push/http.ts`：推送共用 HTTP 封装，256KB 上限、超时、不跟随跳转、错误不带原文或地址。
- `worker/services/push/clawbot.ts`：ClawBot 取二维码、查扫码状态、拉消息、发文字及地址、大整数编号解析。
- `worker/services/push/clawbot.test.ts`：28 条 ClawBot 测试。
- `worker/services/push/serverchan.ts`：Server酱 的 SendKey 检查、打码、发送。
- `worker/services/push/serverchan.test.ts`：14 条 Server酱 测试。
- `worker/services/push/clawbotWindow.ts`：纯函数，判断 ClawBot 还能不能发。
- `worker/services/push/clawbotWindow.test.ts`：10 条窗口测试。
- `worker/services/push/leak.test.ts`：1 条专项泄露测试，覆盖各函数失败路径的所有输出。
- `shared/logic/pushText.ts`：标题截短、多条合并、1500 字上限、拦词、Server酱 正文转义。
- `shared/logic/pushText.test.ts`：21 条推送文字测试。

### 修改

- `worker/platform/secrets.ts`：新增 `getEncryptionKey`，解析 `ENCRYPTION_KEY`（base64 32 字节，不合格返回 `null`）。
- `worker/env.d.ts`：新增 `ENCRYPTION_KEY?: string`。
- `eslint.config.js`：把 `ENCRYPTION_KEY` 加入原有的“只能从 `worker/platform/secrets.ts` 读取”规则。
- `vitest.worker.config.ts`：测试环境只加了一个假 `ENCRYPTION_KEY`。

### 后续任务要用的接口

**加密（`worker/platform/crypto.ts`）**
- `getEncryptionKey(env: Pick<Env, 'ENCRYPTION_KEY'>): Uint8Array | null`
- `encryptText(key, plaintext, context: { userId: string; purpose: string }, options?: { iv?: Uint8Array }): Promise<string | null>`
  - 返回 `v1.<iv>.<密文>`（base64url）；`options.iv` 只供测试固定 IV，正式调用不传。
- `decryptText(key, encrypted, context): Promise<string | null>`
  - 附加数据为 UTF-8 的 `["v1", userId, purpose]`；任何解不开返回 `null`。
- 用途例如 `push:serverchan`、`push:clawbot`。

**推送文字（`shared/logic/pushText.ts`）**
- `fitPushTitle(raw: string): { title: string; overflow: string | null }`
- `escapePushMarkdown(raw: string): string`
- `composePushText(lines: readonly string[], options?: { escapeMarkdown?: boolean }): { ok: true; text: string } | { ok: false; error: '不能发' }`
  - 默认不转义（纯文字渠道用），传 `escapeMarkdown: true` 才转义。
- `buildPushPayload(input: { title: string; lines: readonly string[]; escapeMarkdown?: boolean }): { ok: true; title: string; desp: string } | { ok: false; error: '不能发' }`
  - 默认转义，给 Server酱 用；标题被截短或有换行时，完整标题放 `desp` 第一行。
- 常量：`PUSH_TITLE_MAX_LENGTH = 32`、`PUSH_TEXT_MAX_LENGTH = 1500`、`PUSH_BANNED_ERROR = '不能发'`。

**ClawBot（`worker/services/push/clawbot.ts`）**
- 依赖：`ClawbotDeps = { fetch: FetchLike; now: () => number; random: () => number }`（`random` 返回 0..2^32-1 的整数）。
- `requestQr(deps): Promise<{ status: 'ok'; qrcode: string; url: string } | { status: 'failed'; reason; code? }>`
- `checkQr({ qrcode, base?, verifyCode? }, deps): Promise<CheckQrResult>`
  - 状态：`waiting`（`reason: wait|timeout|network|server|unknown`）、`scanned`、`needCode`（带数字后返回时 `message: '数字不对'`）、`expired`（`reason: verifyBlocked|expired`）、`redirect`（带 `base`）、`alreadyBound`、`confirmed`（`token/userId/botId/base`）、`failed`。
- `getUpdates({ token, base?, cursor, timeoutMs?, userId }, deps): Promise<GetUpdatesResult>`
  - 成功：`{ status: 'ok', cursor, spoke, lastSpokeAt, contextToken, userId }`，或 `{ status: 'needRebind' }`，或 `{ status: 'failed', reason, code? }`。
- `sendText({ token, base?, userId, contextToken, text, clientId }, deps): Promise<SendTextResult>`
  - 状态：`sent`（带 `messageId`）、`paused`、`needRebind`、`unconfirmed`（`reason: missingMessageId|timeout|network`）、`failed`（`reason`、`code: number | null`）。
- 工具函数/常量：`normalizeWeixinBaseUrl`、`preprocessLargeIds`、`parseClawbotJson`、`CLAWBOT_PROTOCOL`、`CLAWBOT_TIMEOUTS`。

**Server酱（`worker/services/push/serverchan.ts`）**
- `checkSendKey(raw: string): string | null`：合法返回 `null`，否则返回规范 8.5 表格里的错误文字。
- `maskSendKey(raw: string): string`：返回 `****` 加末 4 位；长度不超过 4 位时返回 `****`。
- `sendServerchan({ sendKey, title, desp }, deps: { fetch, now }): Promise<SendServerchanResult>`
  - 状态：`sent`、`badKey`、`quota`、`limited`、`unconfirmed`（带 `reason`）、`failed`（带 `reason`、`code: number | null`）。
- 常量：`SENDKEY_ERRORS`、`SERVERCHAN_TIMEOUT_MS`。

**窗口（`worker/services/push/clawbotWindow.ts`）**
- `getClawbotWindow(input: { boundAt, lastSpokeAt, sentSinceSpoke, lastSendResult, now, lastSendAt? }): ClawbotWindowResult`
  - 返回：`needHello`、`needRebind`、`paused`（带 `reason`）、`nearLimit`（带 `remaining`、`reason`）、`ok`（带 `remaining`）。
- 常量：`CLAWBOT_WINDOW`（10 条、剩 2 条提示、20 小时、24 小时）。

## 2. 命令结果与新增测试

- `npm run build`：成功，0 失败、0 跳过；有仓库原有的“chunk 超过 500 kB”提示，不影响构建。
- `npm run check`：38 个测试文件，567 条通过，0 失败，0 跳过；类型检查、ESLint、CDN 检查、Schema 漂移检查均通过。
- `npm run test:worker`：18 个测试文件，271 条通过，0 失败，0 跳过。
- 构建产物扫描：`dist/client/assets` 未发现 `ENCRYPTION_KEY`、`ilinkai`、`sctapi`。
- 共新增 6 个测试文件、85 条测试（worker 64 条，shared 21 条）。

## 3. 第四节各条对应测试

- **加密**：`worker/platform/crypto.test.ts`
  - `getEncryptionKey 读取 ENCRYPTION_KEY` 管缺省、长度、base64 合法性。
  - `encryptText / decryptText（AES-256-GCM）` 管随机 IV、已知答案、甲到乙、换用途、改字节、换钥匙、格式/版本错误不抛错不写日志、密钥/IV 长度不对。
- **ClawBot 共用**：
  - 地址：`clawbot.test.ts > 微信新地址校验`（6 个合格、20 个不合格）。
  - 大整数编号：`clawbot.test.ts > 大整数编号解析`。
  - 请求头、地址、请求体、`base_info`、只发一个请求、超时、3xx、5xx、256KB、非 JSON、字段类型：各 `requestQr / checkQr / getUpdates / sendText` 的测试块。
- **requestQr**：`requestQr 取二维码` 管请求格式、兼容 `qrcode_img_content`、url 必须 https、各类失败。
- **checkQr**：`checkQr 查扫码状态` 管 GET 地址、数字 1–8 位、12 秒超时、全部状态翻译、`数字不对`、重定向地址不合格、confirmed 缺令牌/用户、未知状态、5xx/超时/断线算 waiting。
- **getUpdates**：`getUpdates 拉消息` 管请求格式、只留绑定用户说话信息、朋友内容不返回、缺字段、`ret/errcode = -14`、其他错误号、类型错误、超时/断线/HTTP/过大。
- **sendText**：`sendText 发文字` 管请求体、ret 0/缺省且 message_id 才 sent、无 message_id 算 unconfirmed、-2/-14、其他错误号、超时/断线算 unconfirmed、HTTP/坏 JSON/类型错误算 failed、参数校验。
- **Server酱**：`worker/services/push/serverchan.test.ts`
  - `checkSendKey 格式检查` 管 trim、三种错误、长度 20–128、仅字母数字。
  - `maskSendKey 打码` 管末 4 位和短串。
  - `sendServerchan 发消息` 管表单格式、sent/badKey/quota/limited/unconfirmed/failed、字段类型、SendKey 不外泄。
- **推送文字**：`shared/logic/pushText.test.ts`
  - 标题截短、表情/组合字按 grapheme、换行处理。
  - 转义 HTML/Markdown、图片和链接攻击。
  - 多条合并、只写一次前缀、1500 字上限和“还有 N 条”。
  - 拦词（含零宽、空格、跨行、标题）返回 `不能发`。
  - `buildPushPayload` 标题 overflow 放正文、默认转义、可关闭转义。
- **窗口**：`worker/services/push/clawbotWindow.test.ts` 管固定数字、needHello、needRebind、ok 剩余数、nearLimit（数量/20 小时/刚好 20 小时）、paused（10 条/24 小时/上次 paused 未恢复）、时间倒退和未来时间。
- **不能漏出去**：`worker/services/push/leak.test.ts` 抓返回结果、`error` 字段、抛出的异常和所有 `console` 输出，搜令牌、会话标识、SendKey 前缀、朋友说的话、微信返回原文和请求地址；允许 SendKey 末 4 位出现在打码结果里。

## 4. 改坏试验结果

每条改坏后运行对应测试，确认失败，再还原；最后重新跑完整检查全部通过。

1. **去掉附加数据**：`crypto.test.ts` 失败 3 条——`固定钥匙和 IV 的已知答案…`、`甲用户的密文放到乙用户名下解不开`、`换个用途解不开`。
2. **地址只查“包含 weixin.qq.com”**：`clawbot.test.ts > 微信新地址校验 > 不合格地址都拒绝，共 20 个` 失败（同时 `checkQr`、`sendText` 的 base 校验测试也失败）。
3. **没有 `message_id` 也算送到**：`clawbot.test.ts > sendText 发文字 > ret 0 但没有 message_id 算 unconfirmed，不自动重发` 失败。
4. **超时算失败（会重发）**：`clawbot.test.ts > sendText 发文字 > 超时、断线算 unconfirmed；3xx、4xx、5xx、坏 JSON、过大、字段类型不对算 failed` 失败。
5. **错误里带上请求地址**：`leak.test.ts > 密钥和私密内容不能漏出去 > 每个函数的每种失败都不把…请求地址带出去` 失败；`clawbot.test.ts > requestQr 取二维码 > 3xx、5xx、超时、断线、非 JSON、超过 256KB 都失败` 也失败。

## 5. 没做完、没把握的；规则未写清、我自己定的

没有未完成项；按任务要求没有接数据库、接口、页面，没有跑 e2e，也没有连接真实微信或 Server酱。

规则没写清、我自行确定的地方：

- **`getUpdates` 输入增加了必传的 `userId`**：原任务只列了 token/base/cursor/timeoutMs，但“只认 `from_user_id` 等于绑定的那个人”必须知道绑定用户编号。
- **`getUpdates` 的超时、断线、3xx/4xx/5xx、非 JSON、类型错误按 `failed` 返回**并带 `reason`；任务只明确了成功字段和 `-14 → needRebind`。
- **`getUpdates` 的最新 `context_token`**：优先取匹配消息中 `create_time_ms` 最大的一条；没有时间时按数组顺序取最后一条非空值。`lastSpokeAt` 取匹配消息时间的最大值。
- **`requestQr` 返回包了一层状态**：`{ status: 'ok', qrcode, url }` 或 `{ status: 'failed', reason }`；响应兼容 `url` 和 `qrcode_img_content` 两个字段名。
- **`checkQr` 的确认缺 `ilink_bot_id` 不算失败**：`botId` 返回空串；缺 `bot_token` 或 `ilink_user_id` 才失败。`baseurl`/`redirect_host` 必须带 `https://`，裸主机名拒绝。非 2xx 中 5xx 算 waiting，3xx 失败，其他 4xx 失败。
- **`sendText` 的 `failed` 统一带 `reason` 和 `code: number | null`**：服务端 `ret`/`errcode`、HTTP 状态码填数字；本地校验、非 JSON、字段类型错误没有服务端错误号时 `code: null`。另外也识别 `errcode` 的 -14/-2，和 `ret` 同等对待。
- **Server酱**：本地格式不合格的 SendKey 不发请求直接返回 `badKey`；`title`/`desp` 类型不对返回 `failed invalidInput`；非 429 的 3xx/4xx/5xx 不读正文，直接 failed（3xx 为 `redirectStatus`，其余 `http` 带 HTTP 状态码）。
- **`maskSendKey`**：返回 `****` + 末 4 位；长度不超过 4 位时返回 `****`。
- **文字处理**：`composePushText` 默认不转义（给 ClawBot 纯文字用），`buildPushPayload` 默认转义（给 Server酱 用）。标题 overflow 放在正文第一行；合并时会去掉各行已有的 `【小日子】`，保证只出现一次。超过 1500 字时，首条自身放不下会保留首条开头，`还有 N 条` 的 N 按未完整保留的条数计算。
- **窗口判断**：增加可选 `lastSendAt` 来判断“上次 paused 后有没有再说话”；不传时按未恢复处理，宁可先暂停。时间倒退或最后说话时间在将来直接返回 `paused: clock`；负发送数按 0、超过 10 按 10 处理，不出现负数。
- **`now` 参数**：按任务要求放进 ClawBot/ServerHang 依赖对象，但当前协议请求本身不带时间字段，所以目前没有参与计算。
- **测试环境配置**：只在 `vitest.worker.config.ts` 的 miniflare bindings 里加了假 `ENCRYPTION_KEY`，没有改 `.dev.vars.example`；未配置时现有功能照常。

---
DSH 报告

已完成任务 0-12 第 1 份返工，并在当前分支提交：`0a36a3f [0-12] 修正 4xx 正文识别、换地址主机名与钟差容差`。

## 1. 改了什么，由哪条测试管着

1. **Server酱 4xx 读取正文**
   - 在 `http.ts` 中增加 `read4xxBody` 选项：开启后，除 429 外的 4xx 也会读取正文（最多 256KB）；正文读不出来时，仍按原 HTTP 错误返回。3xx、5xx 和 429 照旧不读正文。
   - 在 `serverchan.ts` 中，对 4xx 正文按原有规则识别 `quota`（含次数、超过或上限字样）和 `badKey`（`code` 为 40001）；其余情况一律返回 `failed http`，即使 `code` 为 0 也不算 `sent`。
   - 相关测试：`serverchan.test.ts` 中「HTTP 400 带真实错误正文：认出 code 40001 是 badKey」「HTTP 4xx 正文有次数/超过/上限也是 quota（429 除外）」「HTTP 4xx 认不出的都是 failed http，code 是 0 也不能算 sent」「HTTP 5xx 和 3xx 照旧不读正文：5xx 带 40001 也算 failed http」。
   - `leak.test.ts` 中补充了 `serverchan:http400WithBody`，用于确认 HTTP 400 带正文时也不会泄露密钥或响应原文。

2. **ClawBot `redirect_host` 接受光秃秃的主机名**
   - 在 `clawbot.ts` 中新增 `normalizeWeixinRedirectHost`：对于不带协议的主机名，先补上 `https://`，再按同一套地址规则校验；已经带 `https://` 的完整地址也接受。主机名中若含路径、端口、`@`、空格、换行、`#`、`?`，则一律拒绝。`baseurl` 仍然必须自带 `https://`。
   - 相关测试：`clawbot.test.ts` 中「光秃秃的主机名补上 https://，已经带 https:// 的也收」「带路径、端口、@、空格、换行、#、? 的主机名都拒绝」，以及 `checkQr` 的「微信状态逐个翻译」「confirmed 缺令牌或用户、baseurl 不合格都失败」。

3. **ClawBot 窗口判断允许 5 分钟钟差**
   - 在 `clawbotWindow.ts` 中把 `clockToleranceMs: 5 * 60 * 1000` 放入 `CLAWBOT_WINDOW`。`lastSpokeAt` 与 `now` 相差不超过 5 分钟时，按同一时刻处理：如果它落在将来，就当作现在；如果它早于 `boundAt` 但相差不超过 5 分钟，就当作绑定那一刻。超过 5 分钟仍按原规则处理。判断 `paused` 后用户是否又说过话时也使用同一容差，只有 `lastSpokeAt` 比 `lastSendAt` 晚超过 5 分钟才算说过。
   - 相关测试：`clawbotWindow.test.ts` 中「10 条、剩 2 条提示、20 小时、24 小时」「钟差在 5 分钟以内当成同一刻：绑定时慢几秒不算没说话，快几秒不算将来」「上次返回 paused 以后还没说话：paused；再说过话就恢复」「时间倒着走、最后说话时间在将来：不出现负数，也不一直能发」。

## 2. 命令结果

- `npm run check`：通过。类型检查、ESLint、CDN 检查、schema 漂移检查全部通过；Vitest 通过 567 个、失败 0 个、跳过 0 个（38 个测试文件）。
- `npm run test:worker`：通过。通过 278 个、失败 0 个、跳过 0 个（18 个测试文件）。

## 3. 改坏试验

1. **4xx 不读正文**：在 `serverchan.ts` 中临时去掉 `read4xxBody: true` 后，`serverchan.test.ts` 的「HTTP 400 带真实错误正文：认出 code 40001 是 badKey」和「HTTP 4xx 正文有次数/超过/上限也是 quota（429 除外）」失败（2 条失败），已还原。
2. **主机名不加 `https://`**：在 `clawbot.ts` 中临时去掉补上的 `https://` 后，`clawbot.test.ts` 的「光秃秃的主机名补上 https://，已经带 https:// 的也收」和「checkQr 查扫码状态 > 微信状态逐个翻译」失败（2 条失败），已还原。
3. **容差改成 0**：把 `clawbotWindow.ts` 的 `clockToleranceMs` 临时改为 0 后，`clawbotWindow.test.ts` 的「10 条、剩 2 条提示、20 小时、24 小时」「钟差在 5 分钟以内当成同一刻：绑定时慢几秒不算没说话，快几秒不算将来」「上次返回 paused 以后还没说话：paused；再说过话就恢复」失败（3 条失败），已还原。

三处都已还原并重新运行，全部测试通过。

## 4. 没做完、没把握的

无。
