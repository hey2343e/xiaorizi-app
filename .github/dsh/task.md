# 任务 1a-01 第 2 次返工：不碰屏幕连按返回，不能退出小日子

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-01] …`。**提交说明里不要写「[派发DSH]」。** 做完一块就提交一次。
- 总时间 70 分钟。**不要跑全套 e2e**，只跑第六节列出的文件。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。
- 另一个人正在同时改 `src/modules/calendar/`，你不要碰。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）、`docs/02-设计规范.md` 第 7.2 节「弹窗和系统返回键」那一行（刚改过）、`src/lib/backLayers.ts`、`src/components/ui/BottomSheet.tsx`、`src/modules/categories/`、`tests/e2e/back-key.spec.ts`。

## 三、不能改

`docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`、`src/design/`、`src/modules/calendar/`、`src/modules/account/`、`worker/`、`shared/`、`migrations/`。不加依赖，不删文件。

## 四、要修的

1. **安卓上按返回关掉弹窗后，不碰屏幕再按一次返回，会直接退出整个小日子**；写了字的，字也没了。
   - **原因**：Chrome 防网页困住人：用户没碰过页面时，网页自己 `pushState` 加历史记录，浏览器的返回键会把这个网页的记录全部跳过。现在 `handlePopState` 一收到返回就马上补一条，正好碰上。
   - **改法（我在真的 Chromium 里试过，有效）**：换成「先备好，用一条少一条」。
     - 第一层打开时（用户刚点过屏幕），一次备好 6 条记录。每按一次返回用掉一条，让最上面那层请求关闭，**当场不补**。
     - 有层开着、记录不满 6 条时，等用户下次真的碰屏幕或键盘（`click`、`keydown`），再补满到 6 条。上面再叠一层时，还有记录就不补，只有一条都不剩才补。
     - 所有层都关掉以后，用 `history.go(-剩下几条)` 一次退掉（脚本退记录不受那条规矩影响），之后按一次返回就正常离开这一页。
     - 记录条数和层数不再一样了，要自己记住当前在第几条，用它分清「用户按了返回」「用户按了前进」和「我们自己退记录」。按前进不能重开弹窗，也不能关弹窗。
     - 层不肯关（问「写的不要了？」、正在保存、正在删除）照旧不关，也不离开。6 条都用完、一直没碰屏幕，再按才离开，这是浏览器的限制。
   - `registerBackLayer`、`useBackLayer` 的用法不变，别的地方已经在用。
   - 刷新时多出来的记录要退干净；开着弹窗时退出登录、改密码、登录过期、换页面，不能被带回来，也不用多按返回；React 严格模式、很快地开关、关了马上再开都要对。
2. **改名、删除没收到回应，然后不改了**（取消、不要了、先留着）：关掉弹窗时也叫一次 `onStale()`，列表悄悄重取。
3. **网络慢时，新建要等「打开弹窗时先取一次列表」回来才开始存**，最坏多等 20 秒。那次取列表最多等 2 秒，过时就用页面上已有的列表。

## 五、测试

1. `page.goBack()` 不走 Chrome 那条规矩，测不出第 1 条。另写 `tests/e2e/back-key-browser.spec.ts`，**只在 android-chromium 跑**，按下面做：
   - 用 `chromium.launchPersistentContext('', { headless: false, args: ['--headless=new', '--no-sandbox', '--disable-extensions-except=<目录>', '--load-extension=<目录>'] })` 打开完整的 Chromium，装一个只有 `manifest.json`（`manifest_version` 3、`permissions: ["tabs"]`、后台脚本）和空的后台脚本的小扩展，放 `tests/e2e/fixtures/back-extension/`。
   - 从 `context.serviceWorkers()` 或 `waitForEvent('serviceworker')` 拿到后台脚本，在里面用 `chrome.tabs.goBack(tabId)` 按返回，用 `chrome.tabs.get` 看网址。
   - **两次返回之间不能在页面里执行任何命令**（`evaluate`、`locator`、`expect(locator)` 都会被当成用户碰过页面）。只隔固定的半秒，按完以后才去看页面。为了看清每一步，每一步各跑一遍：按 1 次后看、按 2 次后看……
   - 路线「今天 → 我的 → 分类 → 新分类」，要测：没写字按 2 次回到「我的」；写了字按 1 次出询问、按 2 次询问关掉字还在、按 6 次还在分类页而且字还在；正在保存时按 3 次弹窗还在；按返回关掉后点一下屏幕再按，回到「我的」；用「取消」关掉后按 1 次，回到「我的」。
   - 先在改代码之前跑，确认「没写字按 2 次」「写了字按 2 次」会失败，写进报告。
   - 起不来就写明原因和报错，不要改成 `page.goBack()` 充数。
2. `back-key.spec.ts` 里跟记录条数有关的断言可以跟着新做法改，每处写进报告；页面行为的断言不能删，不能放宽，不能加 `skip`。
3. `categories.spec.ts` 补：改名、删除的回应丢了再取消，列表变成服务器上的样子；取列表卡 6 秒时点「保存」，3 秒内新建请求已经发出去。

**改坏试验**，逐条改坏、确认有测试失败、再还原：①收到返回当场补记录；②只备 1 条；③全关掉后不退剩下的记录；④点屏幕后不补满；⑤按前进当成返回；⑥改名回应丢了不叫 `onStale()`；⑦取列表不设 2 秒。

## 六、完成后运行

```
npm run build
npm run check
npm run e2e -- tests/e2e/back-key-browser.spec.ts tests/e2e/back-key.spec.ts tests/e2e/categories.spec.ts --trace off
npm run e2e -- tests/e2e/back-key-browser.spec.ts tests/e2e/back-key.spec.ts --repeat-each=3 --trace off
npm run e2e -- tests/e2e/prefs.spec.ts tests/e2e/datetime-pickers.spec.ts tests/e2e/layout.spec.ts --trace off
```

时过时不过的，先查原因，不要只重跑，也不要靠加长等待时间解决。

## 七、报告格式

1. 改了和新建了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个
3. 新的浏览器返回测试：改之前、改之后各是什么结果
4. 改坏试验 7 条，各自是哪条测试抓到的
5. 旧测试改了哪里，为什么没有变弱
6. 没做完、没把握的。没有就写「无」
