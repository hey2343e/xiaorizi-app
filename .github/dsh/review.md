# 检查任务：0-15 第 1 份返工（网页只许加载自己网站的东西）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 25 分钟，18 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff dcc6fcf 2d9f46f`，任务书是 `git show dcc6fcf:.github/dsh/task.md`（第三节 5 条）。别的上一轮查过，不用重查。

## 按这个顺序查

1. **真打包真打开**：`npm run pack:pages`，用 `dist-pages/site` 和它自己写出来的 `_headers` 起小服务器，Chromium 和 WebKit 打开登录、今天、日历、设置、微信推送：没有一次 `securitypolicyviolation`，控制台没有报错；表单填错照样拦，接口返回的坏数据照样认得出来（关了 zod 的快速模式，校验结果要和以前一样）。
2. **哈希**：LF、CRLF、单独 CR 三种，两个浏览器里脚本都跑得起来；`data-src`、`xsrc`、大写 `SRC`、没有值的 `src`、属性值里有「 src=」，各认得对不对。
3. **漏路由会红**：在 `App.tsx` 里各加一条写死的、写成变量的、嵌套的路由，各跑一次 `self-only.spec.ts`，都要红并说出是哪条；删掉清单里一条也要红。做完还原。
4. **并发**：`npm run e2e -- tests/e2e/csp.spec.ts --workers=4 --repeat-each=2 --trace off`。
5. 旧测试的断言、时间、`skip` 有没有放宽。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


**报告**

1. `scripts/csp.mjs`：算哈希前先把 CRLF、单独 CR 转成 LF。`csp.test.ts` 验证 CRLF/LF 同哈希；`csp.spec.ts` 在 Chromium、WebKit 真开 CRLF 页面，脚本执行通过。改坏试验：单测和 E2E 都红，已还原。
2. `scripts/csp.mjs`：按属性解析只跳过真 `src`。`csp.test.ts` 覆盖 `data-src`、`xsrc`、属性值内 ` src=`。
3. `self-only.spec.ts`：固定 29 条路由清单（每条写打开方式），用 TS AST 从 `App.tsx` 数出变量、嵌套、`index`、列表展开路由，认不出写法报错。改坏试验：临时加 `/mutation-check` 红并点名，已还原。
4. `src/main.tsx` 最先导入新 `src/lib/zodJitless.ts` 调 `z.config({ jitless: true })`；删 `csp.spec.ts` 专用 initScript。改坏试验：去掉配置后报 `eval` 违规变红，已还原。体积：index JS 756667→756668 字节（+1B），gzip 236.09→236.16kB（+70B），全站 JS +1B。
5. `csp.spec.ts` 改用 Vite Node API 打包，每工人独立 cacheDir、outDir、TEMP/TMP；修复前并发报 Vite 锁，修复后 `--workers=4 --repeat-each=3` 36/36 过。

命令：`check` 613/613 过；`test:worker` 429/429 过；`pack:pages` 过；self-only+csp 22/22 过；csp 并发 36/36 过；auth+prefs 46 过、2 跳过（原有 skip 未动）、0 失败。

未完成/没把握：无。自定：复用现有 typescript 做 AST（未加依赖）；跳过数仍为原有。


