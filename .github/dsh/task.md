# 任务 0-14 第 1 份：装到桌面的底子（图标、离线外壳、有新版本提示）

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，新依赖 `vite-plugin-pwa` 用户已经同意，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[0-14] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 90 分钟，78 分钟时停手写报告。不要跑全套 e2e。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、先读
`AGENTS.md`（第 2、3 节不适用）；`docs/02-设计规范.md` 第 8.6 节；`src/design/assets/README.md`「添加到桌面」；`docs/05` 第 10 节；`scripts/pack-pages.mjs`、`scripts/csp.mjs`、`tests/e2e/csp.spec.ts`、`tests/e2e/fixtures/static-server.ts`；`src/components/ui/UndoToast.tsx`、`src/main.tsx`、`index.html`；装好以后读 `node_modules/vite-plugin-pwa` 和 `workbox-build` 的类型和源码，不要凭记忆写选项。

## 三、只能改
- `package.json`、`package-lock.json`：只加开发依赖 `vite-plugin-pwa`，写死 `2.0.0`。它自己带进来的 workbox 可以；别的依赖不加、不升级，锁文件里原有的包版本不能变。
- `vite.config.ts`、`index.html`、`tsconfig*.json`（只为类型）、`eslint.config.*`（只为忽略生成的文件）、`scripts/pack-pages.mjs`、`scripts/csp.mjs`
- `src/main.tsx`、`src/components/ui/UndoToast.tsx`、登记图标的 `Icon.tsx` 和它的测试、新目录 `src/modules/pwa/`、新文件 `src/lib/install.ts`
- 测试：新建 `tests/e2e/pwa.spec.ts`、上面文件的单元测试；`csp.spec.ts`、`static-server.ts` 只在必须时改，不能变弱

**另一个人同时在改 `src/App.tsx`、`src/app/`、`src/modules/settings/`、`src/modules/prefs/`、`src/modules/calendar/`、`shared/`、`worker/`、`docs/`、`tests/e2e/accounts.ts`、`scripts/e2e-server.mjs`，这些你一个字都不能改。** 需要它们配合的写进报告。也不能改 `src/design/assets/`。不删文件：`public/favicon.svg` 不再引用就行，留着。

「添加到桌面」那一页、今天页的卡片、「外观」里那一行是第 2 份，这次不做。

## 四、做什么
1. **manifest**：名字、短名都是「小日子」，`display: standalone`，`id`、`start_url`、`scope` 都是 `/`，`lang: zh-CN`，竖屏，两个颜色都是 `#F4F0E6`。图标四条照 README，`any` 和 `maskable` 分开。图标只从 `src/design/assets/app-icon/` 读，不另存一份；打包后的文件名带内容哈希，以后换图、文件名不变时，manifest 里的地址要跟着变。
2. **index.html**：标签图标换成 `favicon-48.png`；加 `apple-touch-icon`、iPhone 独立窗口、标题、状态栏（`default`）的标签。原来 `theme-color` 的换法不变。
3. **离线外壳（service worker）**：用插件的 `generateSW`、`prompt` 方式。
   - 只在正式打包里有，`npm run dev` 里没有，免得影响别的测试。注册代码不能是内联脚本（CSP 不许）。页面加载完再注册，不拖慢第一次打开。
   - 预先存：`index.html`、JS、CSS、字体、manifest 和图标。不预先存 `/design` 页和看图教程的大图；带哈希的图片用到时再存，有数量上限。报告里写预先存了几个文件、多大。
   - **`/api/` 开头的一律不经过缓存，任何方法都不存、不拿旧的顶**，断网时照实失败。页面跳转断网时给 `index.html`，`/api/` 除外。
   - **存错东西要挡住**：Cloudflare 找不到文件时会用 200 回 `index.html`。给每个预先存的文件写 `integrity`（`manifestTransforms` 里按打包后的内容算，包括 `index.html`），对不上就整次安装失败、旧版照用，下次再试。先从 workbox 源码确认它真的会用 `integrity`。
   - Cloudflare 会把 `/index.html` 用 308 转到 `/`，在这种转向下也要装得上、断网打得开，`integrity` 照样查。
   - 旧版本留下的缓存要清掉。
   - `pack:pages` 打出来的 `site/` 里要有这些文件，`_worker.js`、`_headers`、`_routes.json` 不能进预存清单；`_headers` 里给 `/sw.js` 加不缓存。CSP 不放宽。
4. **有新版本提示**：组件放 `src/modules/pwa/`，挂在 `main.tsx` 里（在 `BrowserRouter` 里面、`App` 旁边）。样子、文字、停多久、什么时候先不出，照 02 第 8.6 节「有新版本」。
   - 点「刷新」才换新版本、刷新这一页。**没点的任何页面都不能自己刷新，包括同时开着的另一个标签页**：插件自带的注册方式可能会让别的标签页一起刷新，先看源码，会的话就自己写注册。
   - 第一次装上（以前没有旧版本）不提示。
   - 页面一直开着不关：从后台回来、离上次查超过 30 分钟，就查一次有没有新版本。查失败不报错。
   - 「弹窗开着、正在填写、正在拖动、撤销提示在显示」都要能认出来，结束后再出；点了刷新没反应（新版本没接管）时不能一直卡着，5 秒后直接刷新这一页。
5. **`src/lib/install.ts`**（给第 2 份用，不显示任何东西）：在 `main.tsx` 最早处接住 `beforeinstallprompt` 和 `appinstalled`；提供：现在能不能弹安装框、弹出并返回接受还是取消（一个事件只能用一次）、是不是已经从桌面打开、是安卓 / iPhone / 电脑 / 微信里（iPad 装成电脑的也算 iPhone 那一类）、变了会通知。能用 React 的 `useSyncExternalStore` 接。
6. 登记图标 `to-desktop.svg`。

## 五、测试
期望值写死，不能用被测函数算出来。e2e 照 `csp.spec.ts` 的做法自己打包、自己起静态服务器，要照 Cloudflare 的样子：`/index.html` 308 到 `/`、找不到的文件 200 回 `index.html`、带 `_headers` 里的头。WebKit 里 service worker 用不了的话写明，至少跑 manifest、标签、不报错。
- manifest 每一格；图标地址能打开、尺寸对；换图后地址变。
- 装上以后断网：重新打开 `/`、`/calendar`、`/settings/look` 都能出外壳；没有 CSP 报错。
- `/api/` 的 GET 和 POST：缓存里搜不到，断网时失败，不会拿到 `index.html`。
- 预存的 JS 被换成 HTML、`index.html` 是旧版：新版装不上，旧版照常能用。
- 换新版本：出一次提示；不点不刷新；10 秒收起；点了换成新的；两个标签页只刷新点的那个；弹窗、输入框、撤销提示时先不出；重新打开就是新版。
- 第一次装不提示。
- 改坏试验 5 条：①`/api/` 也缓存；②去掉 `integrity`；③新版本自己接管；④不避开弹窗；⑤图标地址写死。各自要有测试失败，再还原。

## 六、最后跑
```
npm run build
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/pwa.spec.ts tests/e2e/csp.spec.ts tests/e2e/self-only.spec.ts tests/e2e/theme.spec.ts --trace off
npm run e2e -- tests/e2e/step6-feedback-examples.spec.ts tests/e2e/today.spec.ts --trace off
```
时过时不过的先查原因，不要只重跑，也不要加长等待。

## 七、报告（不超过 800 字）
1. 改了哪些文件，锁文件里新增了哪些包；2. 每条命令过几个、不过几个、跳过几个；3. 第四节每条由哪条测试管着；4. 改坏试验；5. 旧测试改了哪里、为什么没有变弱；6. 装过这个版本的手机，再传回没有 service worker 的旧包会怎样，你查到什么；7. 没做完、没把握的、自己定的，没有就写「无」。
