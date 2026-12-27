# 任务 0-15 第 1 份：网页只许加载自己网站的东西

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

为什么做：用的人在国内，网页只要去连一次国外的网站（字体、脚本、统计），就可能卡住打不开；被人塞进别的脚本也很危险。所以两道防线：测试里发现一次对外请求就红；正式网站的响应头告诉浏览器，不是自己网站的一律不加载。**页面的样子和用法一点都不变。** 0-15 的提示条、断网提示、切回前台刷新这次都不做。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[0-15] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 60 分钟，50 分钟时停手写报告。不要跑全套 e2e。
- 仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`scripts/pack-pages.mjs`；`index.html`；`src/main.tsx`、`src/App.tsx` 里的路由；`scripts/e2e-server.mjs`；`tests/e2e/helpers.ts`、`tests/e2e/layout.spec.ts`、`tests/e2e/push.spec.ts`（怎么模拟接口）；`.github/workflows/check.yml`。

## 三、只能改

`scripts/pack-pages.mjs`；新建 `scripts/csp.mjs` 和它的单元测试（放在现有测试能跑到的地方，照 `pack-secrets.test.ts` 的做法）；新建 `tests/e2e/self-only.spec.ts`、`tests/e2e/csp.spec.ts`；测试要用的小服务器可以新建在 `tests/e2e/fixtures/`。
`src/`、`worker/services/`、`shared/`、`docs/`、`.github/`、`index.html`、`playwright.config.ts` 都不能改。不加依赖，不删文件。发现产品代码里真的在连外面，或非改不可，就停下写进报告，不要自己改。

## 四、要做的

1. **`scripts/csp.mjs`**：一个函数，给它打包后的 `index.html` 的内容，返回 `Content-Security-Policy` 的值：
   - `default-src 'none'`；`script-src 'self'` 加上每一段写在 `index.html` 里的脚本的 `'sha256-…'`；`style-src 'self' 'unsafe-inline'`；`img-src 'self' data:`；`font-src 'self'`；`connect-src 'self'`；`manifest-src 'self'`；`worker-src 'self'`；`base-uri 'none'`；`form-action 'self'`；`frame-ancestors 'none'`。
   - 脚本里**不许**有 `'unsafe-inline'`、`'unsafe-eval'`、`*`。如果现在的页面真的还要用到 `blob:` 或 `data:` 字体，先找出是哪个文件用的，只加那一样，写进报告。
   - 脚本的哈希从打包后的文件现算，不写死。哈希按浏览器的算法：`<script>` 和 `</script>` 之间的每个字，包括换行和空格。带 `src` 的不算。找不到开头那段换主题的脚本就报错停下。
2. **`scripts/pack-pages.mjs`**：`_headers` 的 `/*` 下面多写这一行，别的行不动。Cloudflare 的 `_headers` 一行最多 2000 个字，超了就报错停下。
3. **`tests/e2e/self-only.spec.ts`**：打开每一个页面（没登录的和登录后的，路由从代码里数，一个不漏；日历的月、列表、年，设置里的每一页，微信推送的绑定页和看图教程的图都点开），记下浏览器发出的每个请求。不是测试网站自己的（协议、主机、端口都一样才算自己；`data:`、`blob:` 不算请求），就红，并写出是哪个页面、连了谁。以后加了新路由忘了测，测试也要红。节日装扮开着的那几天也测一次（时间固定）。
4. **`tests/e2e/csp.spec.ts`**：测真正打包出来的文件。先打包（放进临时文件夹，不动 `dist/`），起一个只给这个测试用的小服务器，响应头和 `_headers` 里的一模一样（用同一个函数算），接口照现有做法模拟。Chromium 和 WebKit 都跑：
   - 第一次设置、登录、今天、日历（月、列表、年）、设置的外观和消息提醒、微信推送（二维码、教程的图）、节日装扮、花朵模式：都正常显示，图片真的加载出来了（`naturalWidth > 0`），开头那段换主题的脚本真的跑了（深色时 `data-paper` 是 `dark`）。
   - 从头到尾没有一次 `securitypolicyviolation`，控制台没有报错。
   - 反过来：往页面里塞一段写在页面里的脚本、一张外面网址的图、一次对外面网址的 `fetch`，三样都被挡住（外面的网址用 `https://example.invalid`，不真的连出去）。
   - 打包别超时：`beforeAll` 单独给够时间，同一个浏览器只打包一次。

## 五、自己先查

- 改坏试验：在 `index.html` 里临时加一个外面的字体网址，第 3 条要红；把 CSP 里的哈希改掉一个字，第 4 条要红。都还原。
- 旧测试的断言、时间、`skip` 不放宽。

## 六、最后跑

```
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/self-only.spec.ts tests/e2e/csp.spec.ts --trace off
```
跑完 `pack:pages` 把 `dist-pages/site/_headers` 的内容原样贴进报告。

## 七、报告（不超过 700 字）

每条：做了什么、哪条测试管着；CSP 多加了什么、为什么；测了哪些页面；改坏试验的结果；每条命令过几个、不过几个、跑了多久；没做完的、没把握的、自己定的。
