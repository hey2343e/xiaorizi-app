# 任务 0-14 第 2 份：「添加到桌面」页、今天页的卡片、外观里的一行

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[0-14] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 75 分钟，65 分钟时停手写报告。不要跑全套 e2e。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、先读
`AGENTS.md`（第 2、3 节不适用）；`docs/02-设计规范.md` 第 8.6 节（样子和每一句文字以它为准）；`src/design/assets/README.md`「添加到桌面」；原型 `docs/原型/添加到桌面/install.tsx.txt`、`install.css.txt`（README 里说了哪些是预览外壳，不要搬）；已经写好的 `src/lib/install.ts`（能不能弹安装框、哪种手机、是不是已经从桌面打开）；`HolidayMarkPage.tsx` 和它在 `App.tsx`、`nav.ts` 里怎么登记的。

## 三、只能改
- `src/App.tsx`、`src/app/nav.ts` 和它的测试、`src/modules/settings/`（新建 `InstallPage.tsx`；`SettingsCategoryPage.tsx` 加一行）、`src/modules/today/`、新目录 `src/modules/install/`
- `src/lib/install.ts`：只在真有缺口时补，已有的测试不能改弱
- 测试：新建 `tests/e2e/install.spec.ts`，账号照 `tests/e2e/accounts.ts` 的规矩领；`accounts.ts`、`scripts/e2e-server.mjs` 只许为它加账号

**别人同时在改 `src/components/ui/Input.tsx`、`BottomSheet.tsx`、`src/modules/push/`、`src/modules/calendar/`、`src/modules/categories/`、`worker/`、`shared/`、`src/modules/pwa/`，一个字都不能改。** 也不能改 `src/design/assets/`。不加依赖，不删文件。

## 四、做什么
1. **「添加到桌面」页** `/settings/install`，用到时才加载。三种情况都做：安卓能弹安装框、安卓不能弹、iPhone。单选「安卓 / iPhone」按这台手机自动选，点另一个只看步骤。「看看怎么自己加」、点了取消、装好了、按钮不能再用，照规范。电脑上直接打开这个网址也能看，默认选安卓，显示三步。
   - 在自己不是的那种手机上（比如 iPhone 上点「安卓」）不出现「添加到桌面」主按钮，只有步骤。
   - 示意图对读屏隐藏，步骤文字读得出。图标只从 `src/design/assets/app-icon/` 读。
2. **今天页的卡片**：位置、文字、什么时候出现照规范。「不用了」只记在这台手机的 `localStorage`，不跟账号走；存不了时这次打开期间不再出。装好的事件来了也不再出。点「去添加」进那一页，返回回到今天页。
   - 登录后第一眼就在，不能等别的内容出来以后才插进来把下面的顶开。
   - 只有安卓和 iPhone 的浏览器里出现；从桌面打开、微信里、电脑上都没有。
3. **「设置 › 外观」最后一行**「添加到桌面」，图标 `to-desktop`，带箭头。从桌面打开时不显示。
4. 今天页不因此多下载步骤那一页的代码。

## 五、测试
期望值写死。安装事件用假的 `beforeinstallprompt`、`appinstalled`，手机种类用浏览器的 UA。
- 三种情况每一句文字；同意、取消、按钮不能再用；安装事件只弹一次；切换单选。
- 卡片：出现和不出现的每一种情况、「不用了」以后重开和换账号都没有、装好后没有、有警告条时排在它后面。
- 外观那一行出现和不出现；返回键；断网时照样能打开（内容都在本机）。
- 320 宽、125% 字号、浅色和夜间没有横向滚动，字不被切。
- 改坏试验 3 条：①微信里也出现卡片；②「不用了」不存；③取消后显示成功。各自要有测试失败，再还原。

旧的今天页测试如果因为多了卡片而失败，先看是不是测试用的手机 UA 引起的；可以在旧测试里先设成「不用了」，但旧测试管的事一条不能少，写进报告。

## 六、最后跑
```
npm run build
npm run check
npm run e2e -- tests/e2e/install.spec.ts tests/e2e/today.spec.ts tests/e2e/prefs.spec.ts --trace off
npm run e2e -- tests/e2e/layout.spec.ts tests/e2e/pwa.spec.ts tests/e2e/holiday-mark.spec.ts tests/e2e/auth.spec.ts --trace off
```
时过时不过的先查原因，不要只重跑，也不要加长等待。

## 七、报告（不超过 600 字）
1. 改了哪些文件；2. 每条命令过几个、不过几个、跳过几个；3. 第四节每条由哪条测试管着；4. 改坏试验；5. 旧测试改了哪里、为什么没有变弱；6. 没做完、没把握的、自己定的，没有就写「无」。
