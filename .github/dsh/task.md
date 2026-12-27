# 任务 1a-08 第 3 份：列表的「日期在左」，和「外观 → 列表样子」

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-08] …`，不要写「[派发DSH]」「[派发检查]」。每做完一块就提交一次。
- 总时间 70 分钟，60 分钟时停手写报告。不要跑全套 e2e，只跑最后列出的。仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/02-设计规范.md` 第 8.3、9.8 节；`src/design/assets/README.md`「列表视图、今天页的日程」「今天的圈」；`docs/原型/列表和今天页/list.tsx.txt` 的 `DaySection`、`EntryRow`、`LateRows`、`ListSample`、`Look`；`src/modules/calendar/` 的 `AgendaView.tsx`、`AgendaDay.tsx`、`ItemRow.tsx`、`agenda.ts`、`CalendarPage.tsx`；外观页（`SettingsCategoryPage.tsx`、`MonthSample.tsx`）；`shared/schemas/effects.ts`；`tests/e2e/agenda.spec.ts`、`prefs.spec.ts`。

样式在 `src/design/assets/handdrawn.css` 里已经写好（`.hd-agenda[data-style="side"]`），照着用。

## 三、只能改

`shared/schemas/effects.ts` 和存设置用到它的地方、测试；`src/modules/calendar/`、`src/modules/settings/`、`src/modules/prefs/`；`tests/e2e/`。
`src/design/`、`migrations/`、`docs/`、`AGENTS.md` 不能改，不改表，不加依赖，不删文件。非动不可就停下，写进报告。

## 四、做什么

1. **`effects` 多一格** `listStyle: 'card' | 'side'`，默认 `card`，存服务器。旧数据没有这一格、值不认识，都读成 `card`，别的格不受影响。换设备登录一致，换人登录不串。
2. **列表视图照规范加「日期在左」**：
   - 左边一列：大数字 + 周几；今天画手绘圈，和月视图同一个（`todayCircle`，`which` 共用）；放假的日子涂荧光笔。
   - 安排直接写在纸上，时间在标题下面「14:00–15:30」；跨半夜、全天、截止、昨天跨到今天的，写法和卡片样子一个意思，不丢字。
   - 换月时中间一行「2027年1月」，今年的只写月份。
   - 「以前没做完的」左边放 `alert` 图标，不写日期。
   - 勾、点开修改、左滑、撤销、加长天数、存好以后滑到那天、断网、没加载出来、一条都没有，都和卡片一样能用。
   - 日期按手机当地时间，用现成的函数。
3. **换了设置马上变**：不用刷新；从外观回到列表，停在原来那一天，展开的不收起。
4. **外观页加「列表样子」**：位置和写法照 8.3 节，右边「预览 ›」点开弹窗，里面是今天、明天两天的示例，能勾，不能点开、不能左滑，不发请求。选了马上能在预览里看到。
5. **不能变慢**：第一次打开列表照旧分批画，切换月和列表时墨块照旧先滑完；「日期在左」不能多取数据。农历库不能进首页那一包（放假、节气的字照旧按现在的办法取）。

## 五、测试（两个浏览器，时间固定，期望值写死）

- `agenda.spec.ts` 里和样子有关的，两种样子各跑一遍。
- 换、刷新还在、旧数据、不认识的值、换人登录；预览里勾了不发请求；换了样子停在同一天。
- 320 宽、125% 字号、浅色和夜间，字不重叠、不出框。
- 每条测试用自己的账号，照 `tests/e2e/` 里现在的规矩领，不和别的测试共用。
- 改坏试验：①旧数据出错；②换样子后跳到别的日子；③预览里勾了发请求。各自要有测试失败，再还原。
- 旧测试的断言不删、不放宽、不加 `skip`、不加时间。

## 六、最后跑

```
npm run build
npm run check
npm run test:worker
npm run e2e -- tests/e2e/agenda.spec.ts tests/e2e/prefs.spec.ts tests/e2e/today.spec.ts tests/e2e/calendar-switch-smooth.spec.ts <新文件> --trace off
```

## 七、报告（不超过 700 字）

改了哪些文件；每条由哪条测试管着；每条命令过几个、不过几个、跳过几个；改坏试验；旧测试改了哪里；首页那一包大了多少；没把握的、自己定的，没有就写「无」。
