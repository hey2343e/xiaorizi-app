# 检查任务：0-12 第 6 份（省条数三项）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 60 分钟，48 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连微信、Server酱、线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff d9b2f42 163da64`，任务书是 `git show d9b2f42:.github/dsh/task.md`，写代码的人的报告在本文件最后。别的上几轮查过、都对，**不用重查**。

## 按这个顺序查

1. **会不会多发、吵人（最要紧）**：网页和定时同时收、定时两个同时跑、上一次没跑完、写库失败后重来，「回一句」「快满一天」「几条没回」各自是不是最多一次。他连发三句刷新用的话、隔很久才收到、换绑以后又收到旧消息，会不会乱回。
2. **条数**：假装连发 12 条，中间夹着测试、自动回、快满一天、改用 Server酱、分不清的，每一条后面剩几条、第几条带上那句、`{几条}` 是多少，列成表。中途把 10 改成 8、关掉再打开、说一句话重新数。
3. **时间**：洛杉矶、北京、`Asia/Kolkata`、夏令时换表那两天；说话在当地 02:30、03:10、12:00、23:30、00:10 五种，各自几点提醒，和任务书第五节 3 对。中途换时区。
4. **不漏**：他发的话，在日志、报错、接口返回、`push_log`、数据库里都搜不到。
5. **时区悄悄存**：和用户同时改别的提醒设置时不互相盖；断网、失败、换人登录；没有多余的请求和提示。
6. **页面**：和 `docs/02-设计规范.md` 第 8.5 节「省条数」逐字对；拦词、空着、满字数、插入后光标；没存上、断网；微信助理那一套没有这一节。
7. **算力和请求数**：10 个人（5 个要回、2 个要提醒）一次运行的 CPU 平均、最大，对外请求和查库次数。上限 10 毫秒、50 个。
8. **先修的三处**：iphone-webkit `--repeat-each=20` 自己跑一遍那两条。
9. **改坏试验**：「回一句」不占位、夜里按北京时间算，两条自己做一遍，再还原。旧测试的断言、时间、`skip` 有没有动。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1200 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条各查了什么、结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告

## 报告

### 1. 改了哪些文件

**共享层**
- `shared/logic/timezone.ts`：按时区换算当地日期、钟点、当地某天某点对应的时刻；支持夏令时跳过钟点后移一小时、重复钟点取第一遍，以及半小时时区；并校验 IANA 名称和读取设备时区。
- `shared/logic/timezone.test.ts`：测试时区换算、夏令时、半小时时区和日期挪动。
- `shared/logic/clawbotCare.ts`：省条数的默认文字、长度、换行、拦词、大括号替换和整组校验整理。
- `shared/logic/clawbotCare.test.ts`：测试省条数文字默认值、校验、替换和替换后再拦词。
- `shared/logic/clawbotNudge.ts`：判断快满一天提醒的纯函数，含 22:50–23:00 提前和早上 8 点补发规则。
- `shared/logic/clawbotNudge.test.ts`：测试四种说话时间、夜里、洛杉矶夏令时换表和半小时时区。
- `shared/logic/pushText.ts`：新增可保留多条完整末尾提示的合并函数，供正常提示和几条没回提示同时使用。
- `shared/schemas/notify.ts`：`notify` 增加 `clawbot`（`word`、`reply`、`ten`、`nudge`）和 `tz`；写入时做严格校验，读取时逐项回退默认，并导出相应类型。
- `shared/schemas/push.ts`：`push_log.items` 增加可选 `tenSaid`，旧数据仍可读取。
- `shared/schemas/schemas.test.ts`：默认值和读取容错断言补上 `clawbot`、`tz`。

**服务器**
- `worker/services/prefs.ts`：整理省条数写入内容并拦截拦词、校验 `tz`，错误返回可读的中文提示。
- `worker/services/push/clawbot.ts`：`getUpdates` 只在内存中比对本人文字消息和刷新用的话，返回一个布尔值，不返回原文。
- `worker/services/push/service.ts`：实现刷新用的话自动回、`push_log` 占位去重、几条没回提示、快满一天提醒、批量预取设置和发送记录、InClawBot 正常状态判断、微信助理跳过逻辑。
- `worker/jobs/pollClawbot.ts`：定时查询并入用户偏好设置；新增自动回优先级分组；每轮顺便检查快满一天提醒。
- `worker/prefs.test.ts`：补省条数、时区、旧数据容错和接口校验测试。
- `worker/push.test.ts`：整条路旧测试按新定稿补上第 8 条「几条没回」断言。
- `worker/pushCare.test.ts`：省条数服务器功能总测，含时间、去重、并发、隐私、助理跳过和 10 人测量。
- `worker/services/push/assistant.ts`：`queued: true` 时即使同时有 `ok: true` 也算停了。
- `worker/services/push/assistant.test.ts`：同步更新 `ok + queued` 用例，现在期望返回 `paused`。

**前端**
- `src/modules/prefs/prefsStore.ts`：增加 `syncTimezone`：只在需要时发一个 `{notify:{tz}}` 补丁，静默失败且不先改界面。
- `src/modules/prefs/prefs.tsx`：登录后以及切回前台时（visibility、focus、pageshow）悄悄比较并保存时区。
- `src/modules/prefs/prefsStore.test.ts`：补时区静默同步、失败重试、断网不发测试。
- `src/modules/push/pushLogic.ts`：10 条提示按刷新用的话生成，区分微信助理版本，ClawBot 详情增加「是否显示省条数」。
- `src/modules/push/pushLogic.test.ts`：补 10 条文案和 `showCare` 判断，更新助理解除说明期望。
- `src/modules/push/PushShared.tsx`：`TenAlert` 接受刷新用的话参数。
- `src/modules/push/PushHomePage.tsx`：10 条提示传入当前刷新用的话，微信助理不传。
- `src/modules/push/ClawbotBindPage.tsx`：差一句话页的 10 条提示传入当前刷新用的话。
- `src/modules/push/ClawbotDetailPage.tsx`：点进 ClawBot 页加入「省条数」三行、两个弹窗和保存逻辑。
- `src/modules/push/CareSheets.tsx`：刷新用的话、几条没回提醒我、快满一天提醒我三个底部弹窗。
- `src/modules/settings/NotifyWriteShared.tsx`：抽出「自己写」共用的多行输入框、插入按钮、插入光标逻辑和「微信里会看到」卡片。
- `src/modules/settings/NotifyEditSheet.tsx`：消息提醒的「自己写」改用共用组件，行为保持不变。

**测试**
- `tests/e2e/push.spec.ts`：修测试 A 的清 `sessionStorage` 先后顺序；按定稿更新 10 条提示常量；补省条数页面、弹窗、布局、断网、保存失败测试。
- `tests/e2e/prefs.spec.ts`：补登录后和切回时悄悄存时区、失败重试、断网不发测试；调整旧测试以只允许一笔仅含 `tz` 的补丁。

---

### 2. 每条命令通过、失败、跳过几个

| 命令 | 结果 |
|---|---|
| `npm run e2e -- tests/e2e/push.spec.ts --project=iphone-webkit -g "存的 pending 坏了\|五种步骤" --repeat-each=20 --trace off` | 通过 40，失败 0，跳过 0（4.5m） |
| `npm run build` | 通过 |
| `npm run check` | 通过：42 个测试文件，608 个测试通过，失败 0，跳过 0；lint、CDN 检查、Schema 漂移检查通过 |
| `npm run test:worker` | 通过：25 个测试文件，409 个测试通过，失败 0，跳过 0 |
| `npm run pack:pages` | 通过 |
| `npm run e2e -- tests/e2e/push.spec.ts tests/e2e/prefs.spec.ts --trace off` | 通过 128，失败 0，跳过 0（4.9m） |

算力测量（`worker/pushCare.test.ts` 内 10 人、5 人自动回、2 人快满一天提醒，连跑 3 轮）：
- 耗时：平均 **27.67ms**，最大 **30ms**（本地测试环境，含 D1 和加解密开销）。
- 对外请求：3 轮分别 13、13、12 个，均 ≤ 45。
- 数据库操作：每轮 `prepare=42`、`bind=42`、`exec=23`、`batch=19`（每个实际发出的消息仍走现有 `deliver` 的写库流程；新增的设置读取已并入初始查询，快满一天的发送记录合并成一次查询）。

---

### 3. 第零、四到六节每条由哪条测试管着

**第零节**
- A 清 `sessionStorage` 顺序：`tests/e2e/push.spec.ts`「五种步骤各自刷新都接着走…」「存的 pending 坏了…」
- B 微信助理出错解除 Server 酱说明：`src/modules/push/pushLogic.test.ts`「微信助理 3 × 3 = 9 格…」
- C `queued: true` 优先算停：`worker/services/push/assistant.test.ts`「queued=true 不管状态码…」「同时带 ok=true 和 queued=true…」

**第四节**
- `word` / `reply` / `ten` / `nudge` / `tz` 默认值、长度、换行、8/9/10、IANA 校验：`worker/pushCare.test.ts`、`worker/prefs.test.ts`「省条数和时区」、`shared/logic/clawbotCare.test.ts`、`shared/schemas/schemas.test.ts`
- 逐项损坏回退默认：`worker/prefs.test.ts`「旧数据缺 clawbot/tz 给默认…」、`shared/schemas/schemas.test.ts`「notify 缺字段用默认值…」
- 四处拦词、大括号只认两种、换完再拦：`shared/logic/clawbotCare.test.ts`、`worker/prefs.test.ts`、`tests/e2e/push.spec.ts`「省条数三行和三个弹窗…」
- 时区换算、夏令时、半小时时区：`shared/logic/timezone.test.ts`
- 登录后/切回悄悄存时区、只改时区、断网不发、失败下次再试：`src/modules/prefs/prefsStore.test.ts`「悄悄存时区」、`tests/e2e/prefs.spec.ts`「时区悄悄存…」

**第五节**
1. 刷新用的话、自动回、去重、多句、图片语音表情、定时优先级：`worker/pushCare.test.ts`「刷新用的话和自动回」「选人：停了的在前…」
2. 几条没回：`worker/pushCare.test.ts`「几条没回提醒我」（第 8 条、改条数/文字、Server 酱不带也不算、快满一天不接、1500 字完整）
3. 快满一天：`shared/logic/clawbotNudge.test.ts`、`worker/pushCare.test.ts`「快满一天提醒」（发/不发各边界、不改用 Server 酱不重试、并发去重、夜间时区、夜里才开、时区时刻表）
4. 微信助理跳过且接口能存：`worker/pushCare.test.ts`「管理员由微信助理代发时，定时跳过；接口照样能存」及原有助理测试
5. 算力/请求数/日志不泄露：`worker/pushCare.test.ts`「定时 Worker 一次运行里…」及隐私断言

**第六节**
- 三行、三个弹窗全部选项、10 条提示跟 `word` 变、取消不存、确定才存、没改存空：`tests/e2e/push.spec.ts`「省条数三行和三个弹窗…」
- 320/390 宽、浅色/夜间、125% 字号、断网点不开、没存上回升提示：`tests/e2e/push.spec.ts`「省条数：320/390 宽…」
- 「自己写」共用：`tests/e2e/prefs.spec.ts`「自己写：插入、40 字、拦词…」及新 `NudgeSheet`
- 停了也能改、断开没有这一节：`src/modules/push/pushLogic.test.ts`「断开或没绑时不放省条数…」及原有详情页 E2E
- 微信助理那一套另一句：`tests/e2e/push.spec.ts`「微信助理 9 格…」及 `src/modules/push/pushLogic.test.ts`

---

### 4. 四种说话时间各自几点提醒的表

以 Store 的时区为准、该地没有夏令时跳变的普通日子（上海/北京、洛杉矶普通日、加尔各答当地钟点结果相同）：

| 最后一次说话（当地） | 20 小时后的当地钟点 | 实际提醒（当地） | 原因 |
|---|---|---|---|
| 02:30 | 同日 22:30 | 同日 **22:30** | 不在夜里，到点就发 |
| 03:10 | 同日 23:10 | 同日 **22:50** | 20 小时落在夜里，提前到 22:50–23:00 |
| 12:00 | 次日 08:00 | 次日 **08:00** | 08:00 不属于 23:00–8:00 夜间 |
| 23:30 | 次日 19:30 | 次日 **19:30** | 不在夜里，到点就发 |

补充：洛杉矶 2026-03-08 换夏令时那天，2026-03-07 12:00 说话，20 小时后当地是次日 **09:00**（钟点跳过一小时），测试已覆盖；夜里才打开开关的情况，早上 8 点还不到 24 小时就 8 点发，否则不发。

---

### 5. 改坏试验的结果

每次只改坏一处，跑对应测试确认失败，再用 `git checkout` 还原：

1. **每次收到都回**：把 `result.refreshMatched === true` 改成 `true` → `worker/pushCare.test.ts`「说的不是刷新用的话、或没有文字…都不回」失败（收到 `【小日子】收到`）。
2. **改用 Server 酱时也带那句**：在 Server 酱正文强制追加几条没回提示 → `worker/pushCare.test.ts`「那一条改用 Server 酱 时不带这句…」失败。
3. **夜里按北京时间算**：把快满一天判断的时区固定成 `Asia/Shanghai` → `worker/pushCare.test.ts`「存着的时区决定几点提醒…」失败（洛杉矶 03:10 应 22:50 时没有发）。
4. **提醒每分钟都发**：把快满一天 `dedupe_key` 从带上说话时间改成只带当前分钟 → `worker/pushCare.test.ts`「发不出去不改用 Server 酱，也不再试」失败（下一分钟又发了一次）。
5. **存时区时把别的设置盖掉**：时区补丁里多带 `master: false` → `src/modules/prefs/prefsStore.test.ts`「悄悄存时区」失败（补丁体不符）。

---

### 6. 旧测试改了哪里，为什么没有变弱

- `tests/e2e/push.spec.ts`：0A 只调整清 `sessionStorage` 与离开页面的先后顺序，断言未动；`TEN_NORMAL`/`TEN_SPARE`/`TEN_NORMAL_ALONE` 改成定稿后含「，不想聊就发「/」」和「。建议两种都绑上」，微信助理区域改用没有这句话的助理版本；都是精确文本断言，没有放宽。
- `worker/push.test.ts`：整条路测试里第 8 条现在按新定稿带默认「连着 8 条没回了…」，第 9/10 条仍是精确的「还能再发」提示；仍逐条 `toBe` 精确比对，没有删断言。
- `shared/schemas/schemas.test.ts`：两个精确对象断言补上新增的 `clawbot`、`tz` 默认值，原有字段仍逐字相等。
- `src/modules/push/pushLogic.test.ts`：微信助理出错时解除 Server 酱的期望改成了 8.5 节新文案；另补了 10 条文案和 `showCare` 测试。
- `tests/e2e/prefs.spec.ts`：四处 `patchesForB` 改成「只允许最多一笔且只能含 `notify.tz`，任何其他补丁仍算失败」，原来的「旧用户设置不能替新用户保存」仍被严格检查；另外新增时区悄悄存测试。
- `worker/services/push/assistant.test.ts`：原来 `2xx ok=true + queued=true` 期望 `sent`，按第零 C 条改成期望 `paused`，并补了 202 状态码用例。

没有删除旧断言、没有加 `skip`、没有加等待时间，也没有放宽原有判断。

---

### 7. 没把握的、自己定的

- 存储形状定为 `notify.clawbot = { word, reply, ten: { enabled, at, text? }, nudge: { enabled, text? } }` 和 `notify.tz`；没改过或等于默认的提醒文字按现有 `notify` 文本习惯省略 `text`（读取和服务器都当作空/用默认），没有存默认文字。若验收要求必须存成 `text: ""` 字符串，这里需要再对齐。
- 时区同步在登录时如果本地还没取过偏好，会先 `GET /api/prefs` 拿到存的时区，再在不一样时发一笔只带 `{notify:{tz}}` 的 `PATCH`。我把「只发一次请求」理解为「保存只发一次 PATCH」；如果要求登录同步总共只能有一次 HTTP 请求，需要把存着的时区随登录响应带回来，旧接口形状会变。
- 切回前台时比较的是当前页面已取到的偏好；如果期间别的设备改了时区而本页没刷新，本页不会发现，刷新或重新登录后才会同步。
- 算力在本地测到平均 27.67ms、最大 30ms，高于免费版 10ms 的说法；对外请求满足 ≤45。数据库方面新增的设置读取和快满一天记录查询已合并，但每条实际发出的消息仍沿用原有 `deliver` 的逐人写库路径，10 人 7 条发送量下 `prepare=42`。若 10ms 是硬性上限，还需要进一步合并发送写库。


