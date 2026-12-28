# 任务：定时程序改用服务绑定找微信助理

你是执行工程师，一次做完这一个小任务。计划已经批准，不用再等确认。全程用中文写注释和报告。总时间 45 分钟。

## 环境
一次性的云端机器，依赖已装好。不要部署，不要推送，不要连线上环境。直接在当前分支提交，说明写 `[修] …`，不要写「[派发DSH]」「[派发检查]」。仓库是公开的：不写真实姓名、网址、密钥。

## 起因
网站（Pages）发测试能到微信助理，定时程序 `xiaorizi-cron` 发日程提醒就失败，改走 Server酱。推断：两个 Worker 在同一个账号的 `workers.dev` 下，全局 `fetch` 互相访问会被 Cloudflare 拦（错误 1042，HTTP 404），除非加兼容性标志，而用户在网页后台加不上。官方的办法是服务绑定。

## 只能改
`worker/cron.ts`、`worker/env.d.ts`、`worker/platform/secrets.ts`、`worker/services/push/assistant.ts`、`worker/services/push/service.ts`、`worker/jobs/`、`wrangler.cron.jsonc` 和它们的测试。不改数据库结构、不加依赖、不改页面。

## 做什么
1. 环境里多一个可选的服务绑定 `ASSISTANT`（`Fetcher`）。定时程序有它时，发微信助理走 `env.ASSISTANT.fetch`，网址、密钥、标头、正文、超时、读多少、不跟随跳转都和现在一样；没有时照旧走全局 `fetch`。只有发微信助理这一个请求走它，ClawBot 和 Server酱 照旧。
   - 绑定了 `ASSISTANT`，但 `ASSISTANT_SEND_URL` 或 `ASSISTANT_SEND_KEY` 没填，照旧当成没配。
   - 请求数照旧算进 `RequestBudget`。
2. `wrangler.cron.jsonc` 加兼容性标志 `global_fetch_strictly_public`（以后用命令部署时有用）。不要写进服务绑定，免得别人没有微信助理时部署不了。
3. 失败时分清是「助理出错」还是「没连上」：HTTP 404 而且不是微信助理自己的 JSON，改用 Server酱 时最后那句写「没连上微信助理，看一下 xiaorizi-cron 的绑定。」；别的失败那句不变。日志只记类别和 HTTP 状态码数字，不记网址、密钥、正文、响应原文。

## 测试
期望值写死：有绑定走绑定而且全局 `fetch` 没被用来发微信助理；没绑定照旧；404 的 HTML、401 的 JSON、`queued: true`、超时各写哪一句；ClawBot 和 Server酱 不走绑定。改坏试验 2 条：①有绑定还走全局；②404 写成「助理出错」。

## 最后跑
`npm run build`、`npm run check`、`npm run test:worker`、`npm run pack:pages`。

## 报告（不超过 300 字）
改了哪些文件；命令结果；改坏试验；自己定的、没把握的，没有就写「无」。
