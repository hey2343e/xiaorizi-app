# 任务：翻页更跟手的设计代码接进组件，左滑和「今天」跟着改

你是执行工程师，一次做完这一个任务。样子和规矩用户都定了，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连微信的真接口。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 75 分钟，65 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。
- 先读：`docs/02-设计规范.md` 第 9、9.3、9.9、11.5 节，`src/design/assets/README.md`「月历翻页」和「左右滑归我们管以后」那几条，最近一次 `[设计]` 提交的改动，`src/modules/calendar/MonthView.tsx` 的 `handleToday`，`src/components/ui/SwipeRow.tsx`。
- 设计代码（`src/design/assets/`）已经合进来，**不许改**；发现它有毛病，写进报告。

## 二、只能改
`src/components/ui/SwipeRow.tsx`、`src/modules/calendar/MonthView.tsx`（只动 `handleToday` 和它必须带的）、`tests/e2e/day-drag.spec.ts`、`year-view.spec.ts`、`calendar.spec.ts`、`calendar-switch-smooth.spec.ts`、`day-view.spec.ts`、`week-view.spec.ts`、`agenda.spec.ts`、放共用小工具的测试文件。`shared/`、`worker/`、`src/modules/settings/`、`tests/e2e/prefs.spec.ts`、`festival.spec.ts` 别人在改，不要动。不改数据库结构，不加依赖。

## 三、改什么
1. **SwipeRow：左滑完马上点，点不到。** Chrome 会当成页面还在惯性滑动，约 1 秒里点哪里都没反应。认定是左右拖以后，在 `touchmove` 里 `preventDefault()`；要用 `addEventListener('touchmove', …, { passive: false })`，React 的 `onTouchMove` 拦不住。
   - 还没认定方向时、认定是上下滑时，一次都不能拦：列表照样能上下滚。
   - `cancelable` 是 false 的不拦，控制台不能多出警告。拆掉组件时监听要拆干净，严格模式下只有一份。
   - 鼠标、触控笔、拉开以后点别处收起、点「编辑」「删除」、读屏，都和现在一样。
2. **「今天」按钮**（用户 2026-12-28 定）：正看着上个月或下个月时，点「今天」照平常翻页翻一次回来，选中今天；隔两个月以上，照旧缩小再放大；在年历里照旧直接放大。做法：`handleToday` 里，不在年历、没在缩放时，先 `pager.settle()`，再看和本月差几个月，只差一个月就 `goTo(today)`，否则照旧 `zoom.toToday()`。跨年（12 月和 1 月）也算相邻。
   - 正翻到一半点、连点两三下、翻完马上点、正缩放着点、日子展开着点，最后都要停在本月、选中今天，没有卡住的纸。
   - 「翻页效果」选了平移、开了减少动态效果的，也对。

## 四、测试
1. 新加，安卓用真的触摸（CDP `Input.synthesizeScrollGesture` 或一连串 `dispatchTouchEvent`，不能只派发假的指针事件）：
   - 左滑一条以后 100 毫秒内点另一条，点得到；把 `preventDefault` 去掉要会红。
   - 从日程条上开始上下滑，列表照样滚。
   - 从上个月、下个月、跨年相邻、隔两个月点「今天」，各走哪一种；第二节列的几种乱点。
2. 跟着改的（设计已经查过原因，是规矩变了，不是毛病）：
   - `day-drag` 第 2、14 项：刚拖出来 1.5 秒内不展开，每次多等约 0.8 秒，超过 30 秒。**把一条拆成几条，不要加长超时**。再加一条：刚拖出来 1.5 秒内停在别的日子上不展开，这时松手照样挪过去。
   - `year-view` 约 1658 行：`.hd-pages` 的监听 5 变 6；后面那行 `.hd-zoom` 的数也重数，先弄清多出来的是哪一个再改，离开页面后还是要全拆掉。
   - `year-view` 约 2294、2563 行：从 1 月点「今天」现在是翻页。原来要试的是缩放，改成从隔两个月的月份点；相邻的那种另加一条。
   - `calendar.spec.ts:503` 一条里做的事太多，苹果那边偶尔超 30 秒：拆开，每一件都还在，不加长时间。
3. 别的旧测试不能变弱。因为 6px 变 2.5px 红的，先看是不是真毛病。

改坏试验：① SwipeRow 去掉 `preventDefault`；② SwipeRow 不分方向都拦；③「今天」不看隔几个月，都缩放；各要有测试失败，再还原。

## 五、最后跑
```
npm run check
npm run e2e -- tests/e2e/day-drag.spec.ts tests/e2e/year-view.spec.ts tests/e2e/calendar.spec.ts tests/e2e/calendar-switch-smooth.spec.ts tests/e2e/day-view.spec.ts tests/e2e/week-view.spec.ts tests/e2e/agenda.spec.ts --trace off
```
安卓、苹果两种都跑。红的只重跑红的那几条，写明红了几次；不许说「偶发」就放过，要写原因。时间不够时先保证改到的那几条两种都跑过，没跑的写明。

## 六、报告（不超过 400 字）
改了哪些文件；命令结果；每条测试在哪；改坏试验；没把握的、自己定的，没有就写「无」。
