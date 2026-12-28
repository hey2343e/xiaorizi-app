# 检查任务：装到桌面的底子（图标、离线外壳、有新版本提示）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 55 分钟，46 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

只看 `git diff 345c1ee 0b2e2fe`，不看 `.github/`。任务在 `.github/dsh/task.md`（以里面第四节为准），样子在 `docs/02-设计规范.md` 第 8.6 节。

**这份最怕的是手机上永远卡在坏的或旧的版本，或者把别人的数据存进缓存。** 按这个顺序查：

1. **接口不进缓存**：`/api/` 的 GET、POST、PATCH、DELETE，带参数的，断网时，全部不经过缓存、不回 `index.html`。退出登录、换人以后，缓存里搜不到任何人的数据。
2. **坏包装不上**：自己打两个版本（A 旧、B 新），起一个照 Cloudflare 的静态服务器（`/index.html` 308 到 `/`、找不到的 200 回 `index.html`）。试：B 的一个 JS 回的是 HTML；B 的 `index.html` 还是 A 的；下到一半断网；`sw.js` 本身回了 HTML。每种都是 A 照常能用，恢复以后 B 能装上。`integrity` 是真的在 workbox 里起作用，不只是写在清单里。
3. **换新版本**：不点不刷新；点了只刷新这一页；两个标签页同时开着，另一页不刷新，**另一页接着点没加载过的页面（比如日历）会不会白屏**；全部关掉再开是新版；连着发 B、C 两版。点了刷新、新版没接管，5 秒后刷新，不会反复刷。
4. **提示什么时候出**：弹窗开着、正在打字、正在拖动或翻页、撤销提示在显示时都不出，结束后出；10 秒收起，手指按着不收；同一版只出一次；第一次装不出；没有底部导航的页面位置低一点。
5. 首次打开：注册放在加载完以后，不拖慢；预存 1.5 MB 里有没有不该有的（`_worker.js`、`/design`、教程图、source map）；没网装到一半会不会影响正在用的页面。
6. manifest、图标、`index.html` 的标签和规范一致；图标只从 `app-icon/` 读；换图后地址变。
7. `src/lib/install.ts`：安卓 Edge、Chrome、iPhone Safari、iPad、微信里、电脑分得对不对；安装事件只用一次；从桌面打开认得出。
8. `pack:pages` 打出来的 `_headers`、CSP 没放宽；`package-lock.json` 原有的包版本没变，新增的只在开发时用、没有进网页的代码。
9. 旧测试有没有变松（`csp.spec.ts` 加了 `serviceWorkers: 'block'`，看有没有少管东西）；`npm run check`、`npm run pack:pages`、`npm run e2e -- tests/e2e/pwa.spec.ts tests/e2e/csp.spec.ts --trace off` 过不过。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


1. 改 package.json/lock（仅加 vite-plugin-pwa@2.0.0；锁新增 vite-plugin-pwa、workbox、@rollup、@babel 等 280 条；原有包版本未变）、vite.config.ts、index.html、pack-pages.mjs、Icon.tsx 及测试、main.tsx、modules/pwa/*、lib/install.ts 及测试、pwa.spec.ts、csp.spec.ts。

2. 全过：build；check 821（49 文件，0/0）；worker 509（30 文件）；pack:pages；e2e 108+78（0/0）。WebKit SW 可用。

3. pwa.spec 18 条管 manifest/标签、离线壳/35 文件 1535.09 KiB/无 DesignPage 与教程大图、integrity/308/旧缓存/图片上限 40、API、更新提示全部要求；install.test.ts 管 install.ts；Icon/manifest 测试管图标。

4. 改坏均失败后还原：①API 缓存→API 测；②去 integrity→完整性测；③skipWaiting→出提示测；④不避阻挡→弹窗测；⑤图标写死→manifest 测。

5. csp.spec.ts 仅加 serviceWorkers:'block'（WebKit 下 SW 绕过 page.route）；CSP 未改 12 条过；SW 下 CSP 归 pwa.spec；Icon.test 只加 to-desktop。

6. 装过此版再传无 SW 旧包：旧 SW 仍控制，导航用缓存新版 index，仍显示新版；旧包首页不出现，sw.js 更新失败也不注销，只能清站点数据或等浏览器清理。

7. 无。


