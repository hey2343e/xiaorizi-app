# 任务 1a-06：「放假标记」设置页

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-06] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 90 分钟，78 分钟时停手写报告。不要跑全套 e2e。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、先读
`AGENTS.md`（第 2、3 节不适用）；`docs/02-设计规范.md` 第 9.1 节（全部）、9.3 节、8.3 节；`src/design/assets/README.md`「荧光笔：放假和经期」「『放假标记』设置页」；原型 `docs/原型/放假标记/`；`src/design/assets/highlighter.ts`；`SettingsCategoryPage.tsx` 里「外观」的选项怎么存、断网和没存上怎么处理。

## 三、只能改
- `shared/schemas/effects.ts`、`worker/services/prefs.ts`、`src/modules/prefs/`、它们的测试
- `src/modules/settings/`（新建 `HolidayMarkPage.tsx`；`ListSample.tsx`）、`src/app/nav.ts` 和路由登记的地方
- `src/modules/calendar/` 里画放假荧光笔、画年历小月历的那几处
- `src/design/showcase/` 只为类型能过
- `docs/04-数据设计.md` 只补 effects 的两个字段
- 测试：新建 `tests/e2e/holiday-mark.spec.ts`，账号照 `tests/e2e/accounts.ts` 的规矩领；`accounts.ts`、`scripts/e2e-server.mjs` 只许为它加账号；别的旧测试只在必须时改，不能变弱

不能改 `src/design/assets/`、数据库结构。不加依赖，不删文件。

## 四、做什么
1. **存哪里**：`effects` 多两格 `holidayPen: 'wide' | 'thin'`（默认 `wide`）、`holidayInk: 'green' | 'blue' | 'yellow' | 'orange' | 'purple'`（默认 `green`）。和 `dayTurn` 一样：存服务器，旧数据没有时读成默认，不改表；老版本手机发来没有这两格的修改时，不能把已经存的冲掉。
2. **设置页** `/settings/holidays`：从「即将推出」换成真页面，样子、文字、小样、断网、没存上、重新涂的动画，全部照 02 第 9.1 节末尾和 README。放假笔迹用 `highlighter.ts` 生成，不自己画。刚进来不涂；连着快点几次，最后停在最后选的那个。
3. **日历跟着变**：现在写死 `'wide'` 和 `data-ink="green"`、`data-holiday="wide"` 的地方（`MonthPage.tsx`、`WeekStrip.tsx`、`AgendaDay.tsx`、`ListSample.tsx`）都改成读设置；选细笔时 `data-holiday` 不能写 `wide`，不然农历的字色不对，照 README 写。年历的小月历只跟着换颜色，换了以后要重画（包括已经画好存着的）。日历里直接换，不重新涂。花期模式里照旧不画。选日期面板里有没有放假笔迹，看一下，规范没写就不动，写进报告。
4. **流畅**：换设置只重画荧光笔；翻月、切视图不比以前多渲染。
5. 默认值时，所有页面和现在一模一样。

## 五、测试
期望值写死，不能用被测函数算出来。
- 单元：旧数据没有两格、只有一格、值不对，都读成默认；只改一格，别的格不变；老客户端发来的修改不冲掉。
- e2e 两个浏览器：选细笔和蓝色 → 小样、月视图、日视图和周视图的日期条、列表「日期在左」都变，年历只变颜色；重新打开、换一个浏览器登录还在；断网两行都不能选；存失败变回来并提示；连点；减少动态效果时没有动画；刚进来没有 `data-draw`；读屏文字写着日期、画法、颜色；320 宽、125% 字号、浅色和夜间没有横向滚动。
- 改坏试验 4 条：①`WeekStrip` 写回绿色；②选细笔时 `data-holiday` 还写 `wide`；③年历换颜色不重画；④存失败不变回来。各自要有测试失败，再还原。

## 六、最后跑
```
npm run build
npm run check
npm run test:worker
npm run e2e -- tests/e2e/holiday-mark.spec.ts tests/e2e/prefs.spec.ts tests/e2e/list-style.spec.ts tests/e2e/year-view.spec.ts --trace off
npm run e2e -- tests/e2e/calendar.spec.ts tests/e2e/agenda.spec.ts tests/e2e/day-view.spec.ts tests/e2e/week-view.spec.ts --trace off
```
时过时不过的先查原因，不要只重跑，也不要加长等待。

## 七、报告（不超过 700 字）
1. 改了哪些文件；2. 每条命令过几个、不过几个、跳过几个；3. 第四节每条由哪条测试管着；4. 改坏试验；5. 旧测试改了哪里、为什么没有变弱；6. 没做完、没把握的、自己定的，没有就写「无」。
