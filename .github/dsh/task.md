# 任务 1a-04 第 1 份：日历接上真数据，勾完成、删除和撤销

你是执行工程师，一次做完这一个任务。样子已经由用户定稿，计划已经批准，不用再等确认。全程用中文写注释和报告。加日程、改日程的弹窗是第 2 份，这次不做。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-04] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次，别等到最后。
- 总时间 110 分钟。**不要跑全套 e2e**，只跑第八节列出的文件。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。
- **另一个人正在同时改**：`src/components/ui/BottomSheet.tsx`、`src/modules/categories/`、`src/lib/api.ts`、`src/app/nav.ts`、`src/App.tsx`、`tests/e2e/layout.spec.ts`、`tests/e2e/categories.spec.ts`。`BottomSheet` 只用不改；`api.ts` 只许改 `calendar` 那两行类型；`layout.spec.ts` 只许加一行调用（见第七节）；别的都不要碰。

## 二、先读

1. `AGENTS.md`（全部遵守。第 2、3 节的派子代理和等用户确认，这次不适用）
2. `docs/02-设计规范.md` 第 9.1、9.2 节，第 9.4 节「保存、关闭、删除」（「删哪几次？」那几行文字），第 9.5 节最后一条，第 13、14 节
3. `src/design/assets/README.md` 的「日历页」；`docs/原型/日历页/calendar.tsx.txt` 里删除和撤销的部分
4. `docs/04-数据设计.md` 的 events、event_overrides；`docs/07-测试标准答案.md` 第 2.1 节 E23
5. 现有代码：`src/modules/calendar/` 全部、`shared/schemas/{event,category,calendar}.ts`、`shared/logic/calendarItems.ts`、`worker/routes/events.ts`、`worker/services/{events,categories,prefs}.ts`、`src/lib/api.ts`、`src/modules/prefs/`、`src/modules/settings/NotifySettingsPage.tsx`、`src/components/ui/{UndoToast,SwipeRow,AlertBar,BottomSheet,RadioOptions}.tsx`、`tests/e2e/{calendar.spec,prefs.spec,helpers}.ts`、`scripts/e2e-server.mjs`

## 三、不能改

- `docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`、`src/design/assets/`、`src/design/tokens.css`、`migrations/`、`worker/platform/schema.ts`、`src/modules/account/`、`shared/logic/{eventSeries,recurrence}.ts`、`worker/services/{events,categories}.ts`
- 日程和分类接口的行为。发现接口有错，写进报告，不要自己改
- 不加依赖，不删文件

## 四、数据怎么取

1. 日程的接口函数放新文件 `src/modules/calendar/calendarApi.ts`，用 `apiFetch`，类型用 `shared/schemas` 的；没有的返回类型写在这里。取日程、取分类、勾完成、删除、撤销都要；新建和修改也一起写好，第 2 份用。
2. 数据放在一个不依赖 React 的小仓库里（写法参考 `src/modules/prefs/prefsStore.ts`），界面用 hook 读。第 2 份的弹窗也要用它，所以要有「把接口返回的日程放进来」「悄悄重取」这类方法。
3. 按 `onRangesChange` 给的每一段各取一次（一次最多 400 天）。它有时会连着给两次一样的范围，每次都是新数组，要按内容比，不要重复去要。取到的原始日程和单次改动按 id 合起来，用 `expandCalendar` 展开，加上分类颜色，交给 `MonthCalendar`。分类找不到（已删除、为空）就用「其他」（`isDefault`）的颜色。
4. 只展开屏幕上要用的月份；没变的月份不重新画（`MonthPage` 用 `memo`，每个月拿到的数组内容没变就用同一个）。
5. 换月时先显示已经有的，新的到了再换，不闪、不清空。旧的回应晚到，不能盖掉新的。重取回来后，那段范围里已经没有的日程要去掉；被单次改动挪进来的也要对。切回前台、重新联网时悄悄再取一次。
6. 第一次没取到：现有的「安排没加载出来 · 重试」。悄悄重取失败：不提示，留着原来的。
7. 换人登录、退出、登录过期后，前一个人的日程一条都不能留在屏幕上或内存里；还没回来的请求要作废，回来了也不能放进去。

## 五、勾完成、删除、撤销

1. **勾完成**：先改界面再发请求。没存上就改回来，用现有提示条写「没存上，已经改回来了 · 知道了」。同一条连着点几下，请求一个一个按顺序发（中间的可以省掉），最后的状态和最后一次点的一样。悄悄重取时，不能把还没存完的勾冲掉。重复的只划掉那一次。
2. 接口对同一条日程会比对更新时间，勾完成、删除之间有先后：同一条日程的写请求排队发，不要同时发。409「这条安排已经变了」时悄悄重取，再按最新的状态试一次，还不行才弹回来。
3. **删除**（左滑）：不重复的直接删。重复的先问「删哪几次？」：只这一次（默认）、这次和以后、全部，下面那行小字跟着选的变，照 02 第 9.4 节的表，写成纯函数。改日程的弹窗第 2 份也要用这个组件，所以做成不依赖日历页的独立组件，改和删两种都支持。
4. 删掉马上从月历和那天里消失，出现「已删除 · 撤销」。三种范围都能撤销，撤销后和删除前一样：完成的、单独改过的都在，中间别人改过的也不会丢。没删成就放回来，并用提示条写「没删掉，已经放回来了」。没撤销成写「没撤销成，再试一次」，「撤销」还能点。
5. 删除时没收到回应：重新取一次，真的没了就当作删好了，照样能撤销。连着删两条，第一条的撤销没了，第二条的还在，两条都不能弄错。
6. 断网时不能勾、不能删（现有的样子），撤销也不能点。

## 六、常用日期

`PATCH /api/prefs` 的 `calendar` 现在只收 `customTimes`，加上可选的 `customDates`（用现有的 `customDatesSchema`），GET 也返回。只带一个时另一个原样留着，两个都不带要 400。`prefsStore` 加上 `customDates`，和 `customTimes` 一样：先改界面、按顺序存、没存上弹回来、换人清掉。这次没有界面用它。

## 七、测试

**单元测试**：仓库的先后顺序、换人、去掉没有的、挪进来的；勾完成的排队和 409；「删哪几次」「改哪几次」的小字，02 第 9.4 节表里每一种；`customDates`。

**e2e**，新文件 `tests/e2e/calendar-data.spec.ts`，两个浏览器都跑。主要的走真服务器：在 `scripts/e2e-server.mjs` 给两套各预置普通用户（不能是管理员，名字用 `calendar0` 这样的，加在 `EXPIRE_B_USERNAMES` 相关那几行前面，不要放在文件其他改动多的地方），日程用接口先放好。出错的情况用拦截。

1. 日程、截止、全天、跨半夜、每周重复，在月历和点开那天都显示对，颜色对；刷新还在；换月后对。
2. 勾一次只划掉一次；刷新还在；没存上弹回来；连点三下最后是勾上的，而且服务器上也是；勾到一半切回前台重取，勾还在。
3. 删除三种范围各一次，再撤销，完成和单独改过的都回来；刷新后也对。第一次那天删「只这一次」，别的都在。
4. 删除没存上放回来；回应丢了当作删好；撤销失败能再点；连着删两条。
5. 没加载出来能重试；换月很快、旧的回应最后才到，显示的还是对的。
6. 退出换另一个人登录，看不到前一个人的；前一个人的请求拖到后一个人登录后才回来，也看不到。
7. 断网时不能勾、不能删；恢复后能。
8. 点开一天后左滑一条安排，手指往下斜 15 度也能滑开「编辑、删除」，卡片不跟着动；安排放得下时，按在某一条安排上往下拉能收起（触摸）。
9. 半夜跨月：12 月 31 日 23:59 过 0 点，标题是「1月」，圈在 1 日。顺手修：正在翻页时刚好过 0 点会多翻一个月，那时换日只换选中的日子，不换月份（`useTodayRollover.ts`）。
10. 320、360 宽和字号 125% 没有横向滚动，浅色和夜间各看一次。

另外量一次：每天塞 5 条安排，放慢 4 倍 CPU，换月和点开一天，报告里写最长的一帧多少毫秒。

**旧测试**：不能删断言，不能放宽，不能加 `skip`。假登录的旧测试会多出 `/api/events`、`/api/categories` 请求：在 `tests/e2e/helpers.ts` 加一个 `mockCalendarApi(page)`，需要的文件里各加一行调用。

**改坏试验**，逐条改坏、确认有测试失败、再还原，结果写进报告：①勾完成失败不弹回；②连点时请求不排队；③重取把没存完的勾冲掉；④旧的回应盖掉新的；⑤换人不清数据；⑥换人后旧请求回来还放进去；⑦重取后不去掉已经没有的日程；⑧撤销「这次和以后」不带原来的规则；⑨回应丢了当作没删掉；⑩`customDates` 单独存时把 `customTimes` 清掉。哪条改坏了测试还通过，就补测试。

## 八、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run e2e -- tests/e2e/calendar-data.spec.ts tests/e2e/calendar.spec.ts --trace off
npm run e2e -- tests/e2e/layout.spec.ts tests/e2e/prefs.spec.ts tests/e2e/design.spec.ts tests/e2e/components.spec.ts --trace off
npm run e2e -- tests/e2e/calendar-data.spec.ts --repeat-each=3 --trace off
```

再各跑一次你改到的其他 e2e 文件。测试时过时不过，先查原因，不要只重跑，也不要靠加长等待时间解决。同一个问题改 2 轮还不行，停下来写进报告。

通用：严格模式，不用 `any`；一个文件不超过 400 行；只用现有组件和 `src/design/assets/` 的类名；不写死颜色。

## 九、报告格式

1. 改了和新建了哪些文件，各一句话；仓库和「哪几次」组件怎么用，各给一小段例子（第 2 份要用）
2. 每条命令的结果：通过、失败、跳过各几个，失败的贴摘要
3. 改坏试验 10 条，各自是哪条测试抓到的
4. 旧测试改了哪些地方，每处一句话说明为什么没有变弱
5. 最长一帧的时间；接不上的地方；接口的错
6. 没做完、没把握的。没有就写「无」
