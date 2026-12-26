# 检查任务：节日装扮（1a-12）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 80 分钟。**先查最要紧的，60 分钟时开始写报告**，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

`git diff 86d1ad9 eb8118f -- shared src worker tests ':!src/design'`（图案和动画设计已经定稿，不看）。任务书是 `.github/dsh/task.md`，写代码的人的报告在本文件最后。规则在 `docs/02-设计规范.md` 第 8.4 节，接法在 `src/design/assets/holiday/README.md`。

## 按这个顺序查（真浏览器里走，时间用 `page.clock` 固定，北京时间）

1. **跨年**：12月31日 23:59 开着今天页过零点。要：旗子翻过去、放一阵、装扮没有被拆掉重挂（记下元素，前后还是同一个）、今天页日期变成 1月1日、最后写的是「Happy New Year」。停在日历页、我的页各来一遍。零点时停在登录页或设置里没有装扮的页，再回今天页：要补放一遍。
2. **每个账号每年只放一次**：放过以后刷新、换一个浏览器登录同一账号都不再放；换另一个账号会放；没存上时这次打开期间也不重放。服务器上 `festivalNewYear` 不能被改小，把旧手机的旧数据发上去试。
3. **哪天过什么节**：11 个节日的头一天、最后一天、前一天、后一天；撞在一起的规则；「单身狗保护计划」。电脑时区换成洛杉矶和伦敦各跑一遍，结果要一样。
4. **不该出现时不出现**：平常日子没有任何 `.hd-fest`，也没请求 `holiday`、`kits` 的文件；登录页、别的设置页、弹窗里没有；关掉总开关、退出登录后一个都不剩；加载很慢时离开页面、换人登录，晚到的不能挂上去；文件加载失败时页面照常用。
5. **挡不挡东西**：装扮在的时候，今天页、日历、我的页每个按钮都点得到；日历左右翻月、点开一天、加日程、年历、返回键都正常；320 宽、125% 字号没有横向滚动。
6. **设置页和便利贴后面的两个彩蛋**：每一项改了马上生效，刷新还在；断网不能点；没存上弹回去；「节日装扮」关着时选了一辈子会顺便打开；点完焦点还在那一块里。
7. **流畅**：CPU 放慢 4 倍，圣诞那天全开，在今天页停 20 秒、上下滑、切换三个页面：有没有超过 100 毫秒的长任务，定时器和动画在离开页面、切到后台后有没有停，来回切 20 次以后元素和监听有没有越积越多。「减少动态效果」打开时没有东西在动。
8. **改坏试验 6 条**：任务书第五节那 6 条，自己各做一遍，跑 `festival.spec.ts`（只跑 android-chromium）和相关单元测试看有没有抓到，再还原。
9. 旧测试有没有被删断言、放宽、跳过；`src/modules/calendar/` 有没有被改（不许改）。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1500 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 9 各查了什么、结果；改坏试验；跑过的命令和结果。

---

## 写代码的人的报告（他说的不一定对，自己查）

任务已完成并提交到当前分支，工作区干净。以下为报告。

## 1. 改了哪些文件

| 文件 | 做了什么 |
|---|---|
| `shared/logic/festival.ts` | 11 个节日的日期范围、正日子、撞车优先级、保护计划、可注入农历换算；补了闰腊月不春节的边界。 |
| `shared/logic/festival.test.ts` | 覆盖每个节日的首尾与前后一天、除夕廿九/三十、撞车、保护计划、docs/07 端午中秋、2026–2040 对照。 |
| `shared/schemas/effects.ts` | `effects` 里平铺 8 格、默认值、坏数据逐格回退，并把节日枚举单独定义，避免主包静态带入农历库。 |
| `shared/schemas/schemas.test.ts` | 8 格默认值与坏数据回退测试。 |
| `worker/services/prefs.ts` | 合并补丁、两条写入路径都保证 `festivalNewYear` 只增不减。 |
| `worker/prefs.test.ts` | 接口层默认、坏数据、只改一格、年份不变小测试。 |
| `worker/services/userPrefs.test.ts` | 完整写入路径的 `festivalNewYear` 只增测试。 |
| `src/modules/prefs/prefsStore.ts` | 每格单独排队保存；`festivalNewYear` 失败静默且本次不回退。 |
| `src/modules/prefs/prefsStore.test.ts` | 8 格、连续快改两格、静默失败、换人测试。 |
| `src/modules/festival/kit.ts` | 跨年阶段/一辈子/设置页兜底/ `pinned` 记住，按 key 缓存 `newYear` 对象；公历快速判断和农历日期窗口。 |
| `src/modules/festival/meta.ts` | 不依赖农历库的节日名称和选项常量。 |
| `src/modules/festival/FestivalProvider.tsx` | 判断谁、页面、花期、设置；按需加载文件；防止迟到加载挂错；跨年零点/首次打开/记年份；农历逻辑按窗口动态加载。 |
| `src/modules/festival/FestivalSlot.tsx` | 三个空位置挂载与销毁，拆掉即不留 `.hd-fest`。 |
| `src/modules/festival/FestivalSettingsPage.tsx` | 「节日装扮」设置页：副标题、总开关、效果开关、堆积档位、一辈子/保护计划卡片、断网禁用。 |
| `src/modules/festival/Egg.tsx` | 便利贴后两个彩蛋、11 个节日选项、选时放一阵、断网禁用、焦点留块内、小狗按需加载。 |
| `src/lib/useShanghaiToday.ts` | 北京时间「今天」：过零点、从后台切回、focus/pageshow 都会更新。 |
| `src/app/layouts.tsx` | 页面外框放 `line` 和 `air` 两个位置，底部导航页面共用外框不重挂。 |
| `src/app/nav.ts` | 加 `/settings/festival` 页面，图标 `star`，上级外观，排在外观页「导航栏」上面。 |
| `src/App.tsx` | 挂 `FestivalProvider`、设置页路由。 |
| `src/components/ui/PageHeader.tsx` | `h1` 里最后加帽子位置。 |
| `src/modules/me/StickyNote.tsx` | 掉落后留出露出的高度，支持彩蛋作为 `behind`。 |
| `src/modules/me/MePage.tsx` | 把两个彩蛋放进便利贴后面。 |
| `src/modules/today/TodayPage.tsx` | 日期改用 `useShanghaiToday`。 |
| `tests/e2e/festival.spec.ts` | 节日装扮两个浏览器的 e2e；固定时间、洛杉矶时区验证按北京时间算。 |
| `tests/e2e/calendar-edit-helpers.ts` | 日历编辑旧用例准备时关掉节日装扮，避免 32px 顶线改变月视图格子高度。 |

## 2. 每条命令的结果

- `npm run build`：通过。
- `npm run check`：通过；tsc、eslint、Vitest 37 个文件 / 545 条全过、CDN 与 schema 漂移检查通过。
- `npm run test:worker`：通过；13 个文件 / 203 条全过。
- `npm run e2e -- festival layout prefs auth --trace off`：116 条，**114 通过 / 2 跳过 / 0 失败**（2 条为旧测试原本跳过的）。
- `npm run e2e -- calendar calendar-edit categories back-key --trace off`：222 条，**222 通过 / 0 失败 / 0 跳过**。
- `npm run e2e -- festival --repeat-each=2 --trace off`：56 条，**56 通过 / 0 失败**。

## 3. 第四节 1 到 7 怎么做的、由哪条测试管着

1. **今天过什么节**：`festival.ts` 先收公历和农历范围，农历默认用 `lunar.getLunarDay`、超范围/抛错返回没有农历节日；除夕在腊月里向后找 4 天内初一、按前一天算；正日子优先，其次开始早的，同为正日子农历优先；保护计划先去掉情人节/七夕再选。测试：`shared/logic/festival.test.ts` 全部 23 条。
2. **存什么**：8 格平铺进 `effects`，`parseEffects` 逐格容错；服务器 `mergeEffects` 和 `updateUserPrefs` 都用 `Math.max` 保 `festivalNewYear` 单调不减；`prefsStore.updateEffects` 按格入队，`festivalNewYear` 失败静默不回退。测试：`schemas.test.ts`、`worker/prefs.test.ts`、`worker/services/userPrefs.test.ts`、`prefsStore.test.ts`。
3. **接到页面上**：只在 `line/air/hat` 三个位置挂；有底部导航的页面加节日设置页；`TabLayout` 共用外框所以切底部导航时 `line` 不重挂，帽子随新 `PageHeader` 挂到新标题；`plan` 为空时不动态 import `holiday/kits`；加载失败 `catch` 当没有；失败/离开/换节日/换人/退出都用 `cancelled`、`userKey`、`kitKey`、`eligible` 拦住；设置变更重新生成 options 立即拆挂；`useShanghaiToday` 管零点换日。测试：`tests/e2e/festival.spec.ts` 的边界、三位置、加载失败与四个迟到场景、换人、切页、开关项、断网、320 宽 125% 字号等用例；`calendar.spec` 首页不加载农历代码块。
4. **跨年**：`kit.ts` 分 `before/afterFirst/afterPlayed/pinned/plain`，同 key 用缓存对象；`FestivalProvider` 零点可见时三个位置 `celebrate()` 并立刻悄悄记年份，页面隐藏或不在装扮页不算；1 月 1–3 日第一次看到装扮页 1.1 秒后放；记过悄悄失败本次不重放；零点和首次打开都靠 `pin` 保同一套 DOM，播完不换，离开当前页或换页再回来换成 `newYear(今年)`；选「过元旦一辈子」真 12/30–1/3 正常，其他日子 `newYear(今年)`。测试：e2e「开着页面过零点」「1月3日到4日自己收掉」「元旦没看零点…」「选了过元旦一辈子…」，以及纯函数元旦范围测试。
5. **设置页**：`nav.ts` 定义 `/settings/festival`、`parent: appearance`、图标 `star`、外观分类里排在「导航栏」前；`FestivalSettingsPage` 用 provider 的当前展示节日做副标题，今天过节用今天、不过节用圣诞、一辈子用选的；总开关关掉隐藏下面并拆装扮；断网禁用开关/选项/按钮；失败回退并弹条。测试：e2e「外观 → 节日装扮…」「设置没存上弹回去并提示…」及保护计划/一辈子卡片相关断言。
6. **两个彩蛋**：`Egg` 用 11 个节日名称，选了一辈子后新套接上 350ms 放一阵；总开关关着时选节日顺便打开；断网全部禁用；点选后焦点留在彩蛋块内；后台块变高时 flex 流式下推不遮盖；小狗图按需加载内联。初始间距按原型 `.hd-behind` 的 10px 对齐，旧便利贴高度测试原样通过。测试：e2e「便利贴后面两个彩蛋…」「单身狗保护计划…」及 `layout.spec` 便利贴旧测试；并加强断言：选节日后前景层变 2 层、小狗 SVG 在小狗状态块内。
7. **今天页日期**：`TodayPage` 改用 `useShanghaiToday`；e2e 过零点用例验证「12月31日 周四」变「1月1日 周五」，加载失败用例通过时钟改日+`visibilitychange` 验证日期跟着变。

## 4. 改坏试验 6 条

| 改坏 | 改法 | 抓到的测试 |
|---|---|---|
| ① 按电脑时区算日期 | `useShanghaiToday` 改用本地 `Date` 年月日 | `festival.spec.ts`「平常日子不请求节日代码；12月19日、20日、26日、27日的边界」失败（洛杉矶时区下 12/20 00:30 被算成前一天，装扮不出现） |
| ② 过零点就拆掉重挂 | 把 `pin` 清理条件改回只认 `pinned` | 「开着页面过零点…」失败：`.hd-fest-turn[data-turned]` 找不到（套被换掉重挂） |
| ③ 放过不记 | 去掉 `updateEffects({ festivalNewYear })` | 「开着页面过零点…」失败：服务器 `festivalNewYear` 期望 2027 实收 0 |
| ④ 保护计划不管用 | `festival.ts` 忽略 `options.solo` | 单元测试「单身狗保护计划：情人节和七夕当作没有…」失败；e2e「单身狗保护计划…」失败（2/14 出现 10 个 `.hd-fest`、2 个节日文件请求） |
| ⑤ 平常日子也加载 | effect 依赖加 `userKey` 并去掉 plan 判断直接 import | 「平常日子…边界」失败：12/19 请求数期望 0 实收 2 |
| ⑥ 加载完页面已经离开还挂上去 | 去掉 `cancelled` 拦截并把 `active` 放宽为只看 `loaded` | 「加载失败页面照常用；加载完成时页面已经离开或节日已经换了…」失败：切到「外观」释放加载后出现 11/12 个 `.hd-fest` |

6 条都已逐条还原，最终代码无残留。

## 5. 旧测试改了哪里，为什么没有变弱

- 只改了 `tests/e2e/calendar-edit-helpers.ts`：`prepareEditUser` / `prepareExtraEditUser` 登录并清数据后，PATCH 把 `effects.festival` 设为 `false`。
- 原因：这些旧测试固定在北京时间 12 月 24 日，装扮的 32px 顶线会让 iPhone 视口的月视图格子少显示一条安排（实现上确实会变矮，不是点击被挡）；日历编辑断言本身没有改动。
- 没有修改 `layout.spec.ts`（便利贴高度断言仍原样保留，通过把 `Egg` 初始间距对齐原型 10px 解决）；没有修改 `calendar.spec.ts`（首页不加载农历代码块靠把农历逻辑改为窗口内动态加载解决）；`prefs/auth/categories/back-key` 旧测试未改。

## 6. 下载体积

以本任务开始前的客户端构建为基线（保留其它已并入任务的最新代码）：

- **平常日子首页**：主包 JS 从 732.99 kB 增到 746.50 kB（gzip 228.09 → 232.60），CSS 从 92.47 kB 增到 92.67 kB（gzip 18.79 → 18.85）；合计多 **约 13.7 kB（gzip 约 4.6 kB）**。平常日子不请求 `holiday/kits/effect/single-dog` 文件，也不请求农历块（圣诞、跨年日期都只走公历快速判断）。
- **过节时**（圣诞、跨年等不依赖农历的节日）：额外加载 `holiday.js` 2.66 kB（gzip 1.40）、`effect.js` 0.92（0.54）、`kits.js` 41.55（15.72）、`holiday.css` 4.99（1.72），合计多 **约 50.1 kB（gzip 约 19.4 kB）**。
- **农历节日或农历窗口日期**：还会加载 `festival.js` 2.48 kB（1.17）和 `lunar.js` 309.75 kB（102.90），合计再多 **约 312 kB（gzip 约 104 kB）**。
- 进入单身狗保护计划并打开便利贴后面时，另加 `single-dog.js` 1.74 kB（gzip 0.76）。

## 7. 没做完、没把握的；自己定的

- **农历加载窗口是自己定的折中**：为了满足旧测试「首页不加载农历代码块」且不把 310 kB 农历库塞进主包，客户端只在公历日期可能落在农历节日的窗口（1/15–3/12、5/15–10/20）里动态加载 `shared/logic/festival.ts` 和 `lunar.ts`，其它日子不加载；因此这些窗口里的平常日子访问装扮页也会下载农历库（约 104 kB gzip），这是目前发现的最大体积代价。若要平常日子任何一天都不下载农历库，需要另做服务端/预计算方案。
- **花期模式**：按设计接入说明监听 `.hd-paper` 和 `nav.hd-nav` 的 `data-mode="flower"` 来停掉装扮；当前分支的日历页代码里没找到会写这个属性的入口，所以只有代码层接入，没有单独的花期模式 e2e。
- **零点在后台切回**：代码用 `visibilitychange/focus/pageshow` 判断，并在 1 月 1 日首次打开用例里论证了首次播放与不重放；没有单独伪造 `document.visibilityState = 'hidden'` 的零点用例。
- 为了不把农历库带进主包，节日名称/选项在 `src/modules/festival/meta.ts` 留了一份界面用常量，`shared/schemas/effects.ts` 也单独留了 `FESTIVAL_FOREVER_VALUES`；和 `shared/logic/festival.ts` 保持一致，UI 选项由 e2e 断言核对，schema 由单测核对。

