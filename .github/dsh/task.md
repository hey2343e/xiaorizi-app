# 任务 1a-13 返工 2：长按拖动剩下的两处，和两条不稳的测试

你是执行工程师，一次做完这一个任务。计划已经批准，样子和手势用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 这条分支是长按拖动和微信推送合在一起的，准备打包给用户试。在当前分支上直接提交，提交说明写 `[1a-13] …`，不要写「[派发DSH]」「[派发检查]」。每修好一条就提交一次。
- 总时间 50 分钟，42 分钟时停手写报告。不要跑全套 e2e，只跑最后列出的。
- 仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`src/design/assets/dayDrag.ts`（只读）；`src/modules/calendar/` 的 `MonthView.tsx`、`calendarStore.ts`、`calendarDelete.ts`、`calendarMove.ts`、`calendarToggle.ts`、`useCalendarEditing.tsx`；`src/components/` 里的 `UndoToast.tsx`（只读）；`tests/e2e/day-drag.spec.ts`、`tests/e2e/calendar-edit.spec.ts`。

## 三、只能改

`src/modules/calendar/` 和里面的单元测试；`tests/e2e/day-drag.spec.ts`、`tests/e2e/calendar-edit.spec.ts`。`src/design/`、`src/lib/`、`src/components/`、`worker/`、`shared/`、`docs/` 不能改。不加依赖，不删文件。非动不可就停下，写进报告。

## 四、要修的

每一条都先写出会失败的测试，看到它失败，再修，再看到它通过。

1. **拖着按系统返回以后松手，会点开「改日程」。** WebKit 用鼠标：长按 24 日的一条，拖到 21 日停着、还没展开，按一次系统返回，卡片在手指下面重新打开，这时松手，冒出「改日程」。原因：`MonthView.tsx` 的 `backTo` 先 `setDrag(null)`，出了 `flushSync` 才重新点开那天，中间有一次「没点开、也没在拖」，`dragAttached` 变成假，`attachDayDrag` 被拆掉重挂，里面记着的「刚取消，松手不算点」就没了。改成：**从拿起来到手指离开，手势一次都不拆**。放下、取消、Esc、切后台、断网、放回原处、翻过月再取消，都一样不能中途拆挂。没点开日子、也没在拖时照旧不多挂监听，开关 20 次不越积越多。测试：上面每一种取消以后再松手，在 WebKit 鼠标和 Chromium 触摸下都不冒出弹窗、不勾选、不发请求；再按两次返回正好离开日历；2 秒以后正常点一下照样能点开修改。
2. **两条都没存上时，前一条的提示丢了。** 甲挪动没存上、正等着乙的「撤销」收起来；这时乙也没删掉，底部换成「没删掉，已经放回来了」，点「知道了」以后，甲的「没存上，已经改回来了」再也不出来。原因：`calendarStore.ts` 的 `pendingToast` 只有一格，乙自己的失败提示会把它清空。改成排队：
   - 等着的提示一条都不丢，按先后一条一条出来；一模一样的字只留一条；退出登录、换人登录时清空。
   - 点了乙的「撤销」，**等乙真的找回来或真的失败以后**，才轮到甲的提示；乙撤销失败时先出「没撤销成，再试一次」，它收起来以后再出甲的。
   - 现在正放着的失败提示（只有「知道了」的）被新的「撤销」顶掉时，如果它放了不到 1 秒，也放回队里；放够 1 秒的算看过了。
   - 新的「撤销」照旧马上出来，不排队；「撤销」自己放多久、怎么收起来都不变。
   - 勾没存上的提示走同一条路。

## 五、两条不稳的测试（自动检查各红过一次，都是慢机器上测试没等对）

- `day-drag.spec.ts` 第 4 条「停在边上翻两个月再放下」（约 591 行）：看到「2月」才把鼠标移开，机器慢时已经又往下翻了一个月，标题成了 3 月。这条以前「修稳」过一次，没修好。改成不靠手快：比如用能暂停的时钟推着翻，翻到 2 月就停；或者翻到哪个月就用哪个月，再翻回 2 月放下。断言一条不少。
- `calendar-edit.spec.ts` 第 16 条「点开一天后去别的页面再回来、刷新：按一次返回就离开」（约 1126 行，iPhone）：收起以后历史记录还没退完就按了返回。和 `day-drag.spec.ts` 第 10 条是同一个原因，用同样的办法等（`waitHistoryBase`），断言不变。看一下这个文件里还有没有别的 `goBack` 也是这样，有就一起改。
- 不能加长等待时间，不能加重跑，不能放宽断言。

## 六、自己先查

- 改坏试验：第四节两条各改坏一次，看测试红，再还原。
- 旧测试的断言、时间、`skip` 不放宽。

## 七、最后跑

```
npm run check
npm run e2e -- tests/e2e/day-drag.spec.ts --repeat-each=2 --trace off
npm run e2e -- tests/e2e/day-drag.spec.ts -g "4\. 停在边上" --repeat-each=10 --trace off
npm run e2e -- tests/e2e/calendar-edit.spec.ts --project=iphone-webkit -g "16\. " --repeat-each=15 --trace off
npm run e2e -- tests/e2e/calendar-edit.spec.ts tests/e2e/back-key.spec.ts --trace off
```

## 八、报告（不超过 700 字）

每条：原因、改了哪、哪条测试管着；改坏试验的结果；每条命令过几个、不过几个；没做完的、没把握的、自己定的。
