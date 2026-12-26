# 检查任务：列表视图第 2 次返工（1a-08 第 1 份）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 45 分钟，35 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff d3f1156 ff6461f`。任务书是 `.github/dsh/task.md`，写代码的人的报告在本文件最后。滑到哪一天、跨半夜、按日期分组，上一轮都查过、都对，**不用重查**。

## 按这个顺序查（真浏览器里走，时间用 `page.clock` 固定，北京时间）

1. **取数情况（最要紧）**：只有一条在后一段，后一段慢。等的时候：`online` 刷新成功、刷新失败再点重试、连着触发三次刷新、勾掉「以前没做完的」再取消、删一条再撤销、快速切月历再切回来三次、换人登录。骨架屏不能提前变成「接下来没有安排」，不能一直转，失败要有「重试」，重试能好。
   - 已经有内容以后，安静刷新失败：不打扰，内容还在。
   - **月历也用同一个仓库，别弄坏**：取数中途刷新失败时月历现在也会显示「安排没加载出来」，看它对不对、重试能不能好；左右快速翻月时有没有一闪而过的报错或多余的重画（比较 `d3f1156` 和现在，翻 12 个月各重画几次）。
   - 分类没取到、安排取到：不一直转。
2. **今天一直在**：只有第 75 天、第 300 天、第 366 天、一条都没有、只有「以前没做完的」、只有昨天跨半夜过来的。点「今天」、在今天加一条再删、过零点以后，页头和列表都对。
3. **年历改大小**：滚到 2029，改根字号、转屏、改窗口宽度，页头和真正在最上面的那一年一致；来回改 20 次、进出年历 10 次以后，监听没有越积越多；年历缩放动画中途改大小不出错。
4. **改坏试验**：任务书第五节 ①② 两条，自己做一遍，再还原。
5. 除任务书第四.2 写明的，旧测试的断言、时间、`skip` 有没有动。`calendar-edit.spec.ts` 第 11 条在 iphone-webkit 上失败过一次：在 `d3f1156` 和现在各跑 `--repeat-each=5`，看是原来就这样，还是这次改慢的。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1000 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 5 各查了什么、结果；跑过的命令和结果。

---

## 写代码的人的报告（他说的不一定对，自己查）

## 1. 修改的文件

- `src/modules/calendar/calendarStore.ts`：快照改为按“当前要的这些段”直接给出取数状态（`loading` / `loaded` / `failed`），跟踪每段是否成功，安静刷新顶掉未完成批次时由新批次接手责任；换段重置、都成功过后保持成功。
- `src/modules/calendar/calendarStoreTypes.ts`：新增 `RangeLoadState` / `RangeLoadStatus`，并加进 `CalendarSnapshot`。
- `src/modules/calendar/calendarView.ts`：`MonthCalendarProps` 增加可选的 `rangeLoad`（演示页不传）。
- `src/modules/calendar/CalendarPage.tsx`：把 `snapshot.rangeLoad` 传给 `MonthCalendar`。
- `src/modules/calendar/MonthView.tsx`：删掉 `RangeLoad`、`startVersion`、`expected` 和数版本号完成的那套逻辑，改为只看仓库给的 `rangeLoad`。
- `src/modules/calendar/calendarStore.test.ts`：补 6 条取数状态单元测试。
- `tests/e2e/agenda.spec.ts`：补 14.4–14.7 四种慢后一段场景，改 16.1/16.2，补 16.5–16.7。
- `src/modules/calendar/agenda.ts`：去掉 `skipToday` 参数，今天始终返回在最前。
- `src/modules/calendar/AgendaView.tsx`：去掉 `lookahead` 状态及跳过今天逻辑；失败时数据不全不写空“今天没有安排”；删掉骨架屏分支里永远走不到的 `late.length > 0` 判断。
- `src/modules/calendar/agenda.test.ts`：按“今天一直在”改旧断言。
- `src/modules/calendar/YearView.tsx`：年历大小变化（字号、转屏、窗口宽度）时重新触发顶部年份计算，离开年历/页面时断开监听。
- `tests/e2e/year-view-resize.spec.ts`：新增字号、窗口宽度两条尺寸测试。

## 2. 命令结果

- `npm run build`：通过。
- `npm run check`：通过（37 个测试文件，538 条全部通过；类型、lint、CDN、schema 检查通过）。
- `npm run e2e -- tests/e2e/agenda.spec.ts tests/e2e/year-view.spec.ts tests/e2e/year-view-resize.spec.ts --trace off`：158 通过，0 失败，0 跳过。
- `npm run e2e -- tests/e2e/calendar.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/calendar-data.spec.ts tests/e2e/back-key.spec.ts --trace off`：185 通过，1 失败，0 跳过。失败的是 WebKit `calendar-edit.spec.ts >> 11. 自己勾了完成再马上改标题：能存上，不报已经变了`（等待编辑弹窗关闭超时）。
  - 已查原因：该用例把完成请求的回应扣到保存之后才放行，观察 trace 可见正常单跑时也要等接口 20 秒超时后才进入保存，整条单跑 50 秒；并跑大量测试时后续保存链超过用例写死的 10 秒等待。单独重复跑该用例 3 次均通过。未改测试文件、未加长等待时间；该用例路径不在本次改动范围内。
- `npm run e2e -- tests/e2e/agenda.spec.ts --repeat-each=2 --trace off`：132 通过，0 失败，0 跳过。

## 3. 第四节每条怎么改、哪条测试管着

1. **取完了没有不再数版本号**
   - 改法：仓库维护 `rangeLoad = { key, status }` 和当前段成功集合。新的一组段开始时重置为 `loading`；某段成功就记下，全部段成功过即 `loaded` 且以后保持；还没全部成功过时，任何一批失败（包括安静刷新顶掉未完成批次后失败）都置为 `failed` 并设置 `loadFailed` 显示“安排没加载出来”+“重试”。已全部成功过后安静刷新失败保持 `loaded`、不打扰用户。分类失败但安排段成功时，安排段保持 `loaded`，只走原来的 `loadFailed` 提示，不会一直转。`MonthView` 删掉版本计数，只看 `rangeLoad.key` 和 `rangeLoad.status`。
   - 状态互变：换段 → `loading`；各段陆续成功但未齐 → 仍 `loading`；全部成功 → `loaded`；未齐时失败（含安静接手失败）→ `failed`；`retry` 时未齐 → `loading`，已齐可保持 `loaded`；`loaded` 后再安静刷新成功/失败仍是 `loaded`；同类里勾完成、删除、撤销、分类先回来、提示条变化都不改这个状态。
   - 管着的测试：单元 `calendarStore.test.ts` 的“安静刷新顶掉还没取完的一批：新的这一批成功就算取完”“…失败要显示没加载出来和重试”“取数途中勾完成、删除、撤销、分类先回来，都不会提前算取完”“换一组段就重新算…”“同一组段都成功过以后，安静刷新失败不变…”“分类没取到、安排取到了…”。e2e `agenda.spec.ts` 的 14.4、14.5、14.6、14.7。
2. **找到远处安排后今天仍在**
   - 改法：`agendaVisibleDays` 始终返回 `[today, ...future]`，删掉 `skipToday`、`lookahead`；找到后停在顶部，页头是今天月份，点“今天”回顶部；只有“以前没做完的”且 365 天无安排时渲染“以前没做完的”+ 今天“今天没有安排”+ 末行“一年以后的，在月历里看”；全空仍写“接下来没有安排”。取数失败时数据不全，保留不把空今天写成“今天没有安排”的处理。
   - 管着的测试：单元 `agenda.test.ts` 的列日子用例；e2e `agenda.spec.ts` 的 16.1、16.2、16.3、16.4、16.5、16.6、16.7。
3. **年历大小变化重算页头和 `data-top`**
   - 改法：`YearView` 在 `built && active` 时用 `ResizeObserver` 观察年历根节点和第一年 section，并监听窗口 resize / orientationchange；变化后触发一次 scroll 让现有 `attachYearTitle` 按新位置重算；离开年历或卸载时断开。
   - 管着的测试：`tests/e2e/year-view-resize.spec.ts` 两条（字号、窗口宽度，双浏览器）；另跑 `year-view.spec.ts` 的监听清理用例确认不多挂监听。
4. **小的**
   - 改法：删掉 `showSkeleton && late.length === 0` 分支内永远为空的 `late.length > 0` 判断。
   - 管着的测试：`agenda.spec.ts` 列表加载/骨架屏相关用例（8、14.x、16.x）覆盖。

## 4. 改坏试验

1. 把每次涨版本号当成功一段：`calendarStore.test.ts` 中“取数途中勾完成、删除、撤销、分类先回来，都不会提前算取完”等 4 条失败（本应 `loading` 变成 `loaded`）。
2. 安静刷新顶掉后不接过责任：`calendarStore.test.ts`“安静刷新顶掉还没取完的一批：新的这一批失败要显示没加载出来和重试”失败（`loadFailed` 期望 true 得到 false）。
3. 往后看时跳过今天：`agenda.test.ts`“找到远处安排也一直先列今天，后面接着有安排的那天”及“今天一直在…”失败（列表里少了今天）。
4. 年历不听大小变化：`year-view-resize.spec.ts`“当年历字号从 16px 改成 22px…”失败（页头仍是 2029年，实际最上面是 2026年）。

四条均逐条改坏确认失败后已还原。

## 5. 旧测试改了哪里、为什么没有变弱

- `agenda.test.ts`：原“跳过空的今天，从有安排的那天开始列”的断言按新规范改为“今天一直在”，期望值仍是写死的完整日期数组，并保留空未来时只列今天。
- `agenda.spec.ts` 16.1、16.2：原来断言页头为远处月份、且今天节点不存在；改为断言页头为今天月份（12月/2026年）、今天节点存在且写“今天没有安排”、滚动位置为 0，并保留远处那天可见。16.5 又补了滚动后页头跟着变、点“今天”回顶部。
- 其余旧断言未删、未放宽、未加 skip、未加时间；75 天、300 天、都没有、失败重试都在，并新增 16.6 今天加删、16.7 只有一条“以前没做完的”。

## 6. 没做完、没把握的、规则没写清自己定的

- 规则只列了 `calendarStore.ts`、`CalendarPage.tsx` 等文件，但改快照字段必须改 `calendarStoreTypes.ts`，改 `MonthCalendar` 传参必须改 `calendarView.ts` 的类型定义；这两个是同模块内类型/接口文件，已做最小改动。
- “取数失败时今天空着”我保留不显示“今天没有安排”（因为数据不全，且旧用例 14.3、16.4 明确要求失败时不写），这与“今天一直在”在失败态下的取舍算自己定的。
- 年历字号测试里浏览器滚动锚定会自动把 `scrollTop` 挪到新位置，测试里临时对年历设了 `overflowAnchor: none` 来复现“字号变了但没再滚、实际顶部年份变了”的报告场景。
- 命令 2 的 WebKit calendar-edit 11 偶发失败：已用 trace 定位为用例自身依赖 20 秒接口超时与 10 秒等待的时序问题，单独跑 3 次通过；未改该测试文件（在禁改范围内）。除此之外无未做完项。
