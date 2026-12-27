# 检查任务：0-15 第 1 份（网页只许加载自己网站的东西）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 35 分钟，27 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff f95cbb7 5a3322f`，不看 `.github/`。任务书是 `git show f499a46:.github/dsh/task.md`。

## 上一次查到一半断了，已经知道的（不用重查）

- `pack:pages` 能跑通，产物里 `_headers` 的哈希和另外算的一致。
- 有一个疑点要实测：浏览器会先把 `<script>` 里的 CRLF 换成 LF 再算哈希，`csp.mjs` 是按原样算的；还有 `\bsrc=` 会不会把 `data-src=` 也当成 `src`。现在的产物两样都没有。

## 按这个顺序查

1. **真打包、真打开，会不会弄坏网站（最要紧）**：跑 `npm run pack:pages`，用 `dist-pages/site` 里的文件和**它自己写出来的 `_headers`**（不要重新算）起一个小服务器，Chromium 和 WebKit 都打开：每个页面、日历三种视图来回切、加日程、改日程、分类、节日装扮的每一种节日（时间固定）、花朵模式、深浅色、微信推送的二维码、教程的每一张图、点图放大。看有没有东西没显示、样式乱了、按钮没反应、控制台报错、`securitypolicyviolation`。
2. **打包后的哈希对不对**：自己用另一种办法算一遍 `index.html` 里那段脚本的 sha256，和 `_headers` 里的比。`index.html` 有回车换行（CRLF）时、脚本改一个字时、多一段写在页面里的脚本时，结果对不对。
3. **zod 那次探测**：写代码的人说 zod 会用 `Function('')` 试一下，被挡住但不影响。去掉测试里关探测的那几行，看线上真的样子：每次打开会报几次 `securitypolicyviolation`，控制台有没有红字，校验还对不对（表单填错照样拦、接口返回照样能读），WebKit 也一样吗。
4. **外面的东西真的挡得住**：外面的脚本、样式、字体、图、`fetch`、`WebSocket`、`<iframe>`、`<form>` 提交到外面，各试一次（用 `https://example.invalid`）。被别的网站嵌进去打不开。
5. **正常的跳转没被误伤**：页面里点了会去外面的链接（打开微信、Server酱 的网址等）照样能打开；复制按钮、返回键照旧。
6. **`self-only.spec.ts` 靠得住吗**：临时加一条新路由不加测试，要红；临时让某个弹窗里去连外面，要红。对外请求只认自己网站，端口不一样也算外面。
7. 新测试慢不慢：两份各跑几分钟，写出来。`csp.spec.ts` 同时开几个工人时会不会抢同一个文件夹或端口。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 700 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告

## 报告

**已完成（分 3 次提交，提交说明均以 `[0-15]` 开头）**
- `scripts/csp.mjs`：根据打包后的 `index.html` 实时计算内联脚本的 sha256 哈希（带 `src` 的脚本不计入，缺少用于切换主题的内联脚本就报错），并生成完整 CSP。没有额外放行 `blob:`、`data:`；页面字体没有外部文件，只有 `img-src` 已包含 `data:`。`scripts/pack-pages.mjs` 把 CSP 写入 `_headers`，并检查每一行是否不超过 2000 个字符。由 `worker/platform/csp.test.ts` 的 5 条测试覆盖。
- `tests/e2e/self-only.spec.ts`：从 `nav.ts`、`App.tsx`、`PushPage.tsx` 中数出 29 条路由，覆盖未登录状态和登录后逐页打开、日历的月、列表、年视图、所有设置页、微信推送的绑定二维码、六张教程图和预览图、花期模式，以及固定为圣诞日期的节日装扮。由该文件覆盖。
- `tests/e2e/csp.spec.ts` 和 `fixtures/static-server.ts`：在临时目录中打包（不触碰 `dist/`），响应头用同一个 CSP 函数计算；在 Chromium 和 WebKit 中测试首次设置、登录、今天、日历、外观、消息提醒、推送二维码和教程图、节日装扮、花期（`naturalWidth > 0`）和深色主题脚本，并验证内联脚本、外部图片、外部 `fetch` 都被拦截。由该文件覆盖。

**自己定的 / 风险**：zod 默认用 `Function('')` 探测 `eval`，在严格 CSP 下即使异常被捕获，也会触发 `securitypolicyviolation`；任务禁止改 `src`，因此测试中按 zod 官方提供的 `jitless` 开关初始化关闭探测。线上仍会有一次被吞掉的探测，功能不受影响；建议后续在共享 schema 初始化时关闭。

**改坏试验**：在 `index.html` 加入外部字体网址后，`self-only` 测试如预期失败（报出页面和 URL）；把 CSP 哈希改掉一个字符后，`csp` 测试如预期失败（报告 inline `securitypolicyviolation`）。两处均已还原。

**命令结果**：`check` 42 个文件、613 条全过（51.8 秒）；`test:worker` 26 个文件、428 条全过（20.2 秒）；`pack:pages` 通过（15.0 秒）；`e2e` 16 条全过（1 分 46 秒）。未跑全套 e2e；无未完成项。

```
/*
  X-Robots-Tag: noindex, nofollow
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: same-origin
  Content-Security-Policy: default-src 'none'; script-src 'self' 'sha256-aHuYztr9L4jXfDY5CT4uPbh33JPlhkW1YNxMDEYN650='; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'
```


