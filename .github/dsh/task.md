# 任务 1a-05：日历月视图、点开一天、放假荧光笔

你是执行工程师，一次做完这一个任务。样子已经由用户定稿，计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-05] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次，别等到最后。
- 总时间 110 分钟。**不要跑全套 e2e**，只跑第八节列出的文件。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。
- **另一个人正在同时写数据库和接口**（`worker/`、`migrations/`、`shared/schemas/`、`shared/logic/calendarItems.ts`）。这些你都不要碰，免得合不到一起。

## 二、先读

1. `AGENTS.md`（全部遵守。第 2、3 节的派子代理和等用户确认，这次不适用）
2. `docs/02-设计规范.md` 第 7.1、7.3、7.4、**9、9.1、9.2**、11.2、11.5（只看「点开一天」）、12、13、14 节。9 开头这几节是这次的样子和文字，逐条照做
3. `src/design/assets/README.md` 的「日历页」「月历翻页」「荧光笔」「滚动条」
4. `docs/原型/日历页/calendar.tsx.txt` 和 `calendar.css.txt`：定稿的原型，结构、类名、文字、顺序照它。`.ctl`、`.phone`、`.stat`、`.scroll`、`.home`、网址参数、`setTimeout` 假装失败都是预览外壳，**不要搬**。它是压缩过的演示代码，按本仓库的风格重写，不要整段复制
5. `docs/07-测试标准答案.md` 第 3 节（格内小字、**3.1 放假安排**、3.2 周数）
6. 现有代码：`src/App.tsx`、`src/app/{nav,layouts}`、`src/modules/settings/MonthSample.tsx`（`attachMonthPager` 的用法）、`src/modules/prefs/`、`src/lib/useBrowserOnline.ts`、`src/components/ui/{List,SwipeRow,Checkbox,PageHeader,RadioOptions,IconButton,AlertBar}.tsx`、`src/design/assets/{dayOpen,monthPager,highlighter}.ts`、`shared/logic/{dateTime,lunar}.ts`、`src/design/showcase/MonthViewExample.tsx`

## 三、不能改

- `docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`、`src/design/assets/`、`src/design/tokens.css`、`worker/`、`migrations/`、`shared/schemas/`。接不上或觉得有错，写进报告，不要绕过去，也不要在别处写样式覆盖
- 不加依赖，不删文件
- 不做这些：加日程和改日程的弹窗、重复/提醒/分类的弹窗、删除确认、真的存取日程、周/日/列表/课表视图、年视图、花期按钮、「放假标记」设置页

## 四、放假数据

1. `shared/data/holidays-cn.json`，格式见 docs/04「节假日数据」，内容**一字不差**照 docs/07 第 3.1 节的表，两年都要。名字写「元旦、春节、清明、劳动节、端午、中秋、国庆」。
2. `shared/logic/holidays.ts`，纯函数：
   - `getHoliday(date)` → `{ name, day, total }`（第几天、共几天）或 `null`
   - `isMakeupWorkday(date)` → 是不是调休上班
   - 没有数据的年份一律返回 `null` / `false`，不报错
3. 载入时用一个测试核对数据本身：日期都合法、`from ≤ to`、同一年内不重叠、调休上班都是周六或周日且不在放假区间里、2026 共 33 天、2027 共 29 天。

## 五、组件（`src/modules/calendar/`）

日历的数据还没接上，所以把「画」和「数据从哪来」分开。

1. `types.ts`，**字段照抄，不要改名**（以后直接换成接口的类型）：

```ts
export type CategoryColor = 'blue' | 'sky' | 'teal' | 'green' | 'lime' | 'amber'
  | 'orange' | 'red' | 'pink' | 'purple' | 'indigo' | 'gray'

/** 某一天的一条安排。重复的日程每一次是一条。 */
export interface CalendarItem {
  eventId: string
  /** 重复日程这一次原来的日期；不重复的和 date 一样 */
  originalDate: string
  date: string
  kind: 'event' | 'deadline'
  title: string
  color: CategoryColor
  allDay: boolean
  /** HH:mm；全天是 null */
  startTime: string | null
  /** HH:mm；全天和截止是 null。比 startTime 早表示第二天 */
  endTime: string | null
  completed: boolean
  recurring: boolean
}
```

2. `MonthCalendar`：整个日历页的内容（标题、「今天」、「+」、分段切换、月视图、点开一天）。它**不发请求**，由外面传：
   - `items: CalendarItem[]`（可以多传，自己按日期取）、`status: 'loading' | 'ready' | 'error'`、`onRetry()`
   - `onRangeChange(from, to)`：需要哪些日子的安排。范围是当前月前后各一个月，换月后再叫一次；跳到更远的月份时，那个月也要包括进去
   - `onToggle(item)`、`onEdit?(item)`、`onDelete?(item)`、`onAdd?(date)`
   - **没传 `onAdd` 就不显示「+」和「添加日程」；没传 `onEdit`、`onDelete` 就没有点开修改和左滑**。这样现在的页面上不会有点了没反应的东西
   - `online: boolean`、`today: string`、`monthTurn`、`strike`
3. `CalendarPage`：路由 `/calendar` 用它，去掉 `nav.ts` 里 calendar 的 `soon`。从 `usePrefs` 拿换月效果和打卡横线，`useBrowserOnline` 拿断网状态。现在没有数据，固定传空的 `items`、`status: 'ready'`，写一句注释说明 1a-04 会接上。
4. 今天是哪天用北京时间（`todayShanghai`）。页面开着过了半夜，或切回前台时，今天要跟着变。
5. 文件拆开：月页、一天的卡片、行高计算、小字文字各一个文件，一个文件不超过 300 行。算行高和放几条色条、算一个月的格子、拼 `aria-label`、拼一天的小字，都写成纯函数。

## 六、行为（容易做错的，逐条对）

1. 左右滑和换月效果用 `attachMonthPager`；点开一天用 `attachDayOpen`。`now` 那页换了以后要先 `destroy` 再重新接上；离开页面要全部清干净。快速连着滑几个月不能乱。
2. 换到别的月选中 1 日，回到本月选中今天。「今天」：在别的月翻一次就到本月；已经在本月、选中别的日子就收起并选中今天。
3. 展开时点同一周的别的日期，只换卡片内容；再点选中的那天就收起。
4. **Esc 和系统返回都能收起**。系统返回：展开时往历史里加一条，返回时收起、不离开日历页；自己收起时把那一条退掉，历史里不能越积越多。从展开的状态点底部导航去别的页面，再按返回，不能出现空白或卡住。写之前先看 `react-router` 和仓库里现有的弹窗是怎么处理返回的，不要互相打架。
5. 勾选框点了不能触发点开修改。勾了马上划掉（`ListRow` 的 `done`、`strikeKind`）；截止勾了以后不写「⚠ 过期了」，色条上的 `alert` 图标也去掉。
6. 排序：全天在最前，然后按开始时间；一样时按标题，再按 `eventId`，每次都一样。
7. 断网：「+」不能点，勾选框禁用，行不能点、不能左滑，日期照常看。
8. 加载中：日期照常显示，不放骨架屏、不闪。出错：上方提示条「安排没加载出来」+「重试」。
9. 荧光笔跨周、跨月的连笔照原型（`fromPrevious`、`toNext`）。画法固定宽笔、绿色。
10. 周、日、列表、课表点进去写「即将推出」，照原型的样子；再点「月」回来，月份和选中的日子还在。
11. 平时整页不滚动。320、360、390 宽，字号 100% 和 125%，高度 640 和 844，都不能横向溢出；日期格不能盖住底部导航。
12. 1900 到 2100 年以外 `lunar.ts` 会怎样先查清楚；翻到边上不能报错，停在那里。
13. 能点的地方不小于 44×44（日期格宽度在 320 宽时允许按 7 列平分）；严格模式，不用 `any`；不写死颜色。
14. 农历计算第一次慢、体积大：`/calendar` 的代码**按需加载**（像 `DesignPage` 那样），首页打开时不能加载 `lunar-javascript`。加载时用现有的加载样子。

## 七、组件展示页

`/design`（只有管理员能看）加一节「日历页」，用 `MonthCalendar` 加原型里的示例安排（标题照原型，重复的直接展开成固定的几条，**不要引用 `shared/logic/calendarItems.ts`**），`today` 固定 `2026-12-24`。带「平时 / 没有安排 / 没加载出来 / 断网」切换，勾选能用，「+」、修改、删除点了在页面上显示一行「点了：添加 2026-12-24」这样的字，方便测试。原来的 `MonthViewExample` 不动。

## 八、测试

**单元测试**：放假数据和两个函数（每个假期的第一天、最后一天、前一天、后一天，调休上班的每一天，没数据的年份）；一个月的格子（12 月 5 行、2027 年 2 月、周一开头和周日开头的月份）；行高和色条数；`aria-label`（「12月24日 周四，今天，平安夜，4 项安排，完成 1 项」）；一天的小字（国庆第 N 天、端午一天、调休上班、今天 + 农历 + 节日 + 节气的顺序）；排序。

**e2e**，新文件 `tests/e2e/calendar.spec.ts`，两个浏览器都跑（登录和假接口用 `tests/e2e/helpers.ts` 现有的，时间固定用 Playwright 的 `page.clock`）：

1. `/calendar`：没有「+」和「添加日程」；2026-12 的格内小字和周数照 docs/07 第 3 节；2026-10 的荧光笔盖住 1 到 7 日、跨两行；10-10 的 `aria-label` 有「调休上班」。
2. 左右滑换月、翻页和平移两种效果各一次；连滑三个月停在对的月份；「今天」一次回来。
3. 点开、换同一周的别的日子、再点收起、下拉收起、Esc 收起、**系统返回收起且还在日历页**；展开收起五次后再按返回，直接回到上一个页面。
4. 展示页：色条和「+N」；勾选划掉再取消；截止过期没勾显示「过期了」、勾了消失；跨半夜写「到第二天」；点勾选框没有触发修改；左滑有「编辑」「删除」；断网时全部禁用；出错能重试。
5. 四种视图切换再回来。
6. 首页打开时没有请求到 `lunar-javascript` 所在的代码块（看请求到的 js 文件，不要写死文件名）。
7. 320、360、390 宽和字号 125% 没有横向滚动，浅色和夜间各看一次。
8. 开着「减少动态效果」时，点开、收起、换月都直接到位。
9. 没有请求外部网站。

**旧测试**：`layout.spec.ts` 等里把日历当成「即将推出」的地方，改成新的样子。**不能删断言，不能放宽，不能加 `skip`**，每处改动写进报告。

**改坏试验**，逐条改坏、确认有测试失败、再还原，结果写进报告：①国庆最后一天少一天；②周数从周日开始算；③勾选框点了也触发修改；④收起时不退掉历史那一条；⑤换月后不重新接 `attachDayOpen`；⑥截止勾了还写「过期了」；⑦断网时勾选框还能点；⑧排序不管全天；⑨首页就加载农历代码。哪条改坏了测试还通过，就补测试。

**截图**：390 宽，月视图、点开一天、10 月（有荧光笔）、夜间，各一张，存到 `/tmp/shots/`，自己看一遍和原型对不对得上，不要提交进仓库。

## 九、完成后运行

```
npm run build
npm run check
npm run e2e -- tests/e2e/calendar.spec.ts tests/e2e/layout.spec.ts --trace off
npm run e2e -- tests/e2e/design.spec.ts tests/e2e/step0-06-supplement.spec.ts tests/e2e/step5-components.spec.ts --trace off
npm run e2e -- tests/e2e/calendar.spec.ts --repeat-each=3 --trace off
```

再各跑一次你改到的其他 e2e 文件。测试时过时不过，先查原因，不要只重跑，也不要靠加长等待时间解决。同一个问题改 2 轮还不行，停下来写进报告。

## 十、报告格式

1. 改了和新建了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个，失败的贴摘要
3. 改坏试验 9 条，各自是哪条测试抓到的
4. 旧测试改了哪些地方，每处一句话说明为什么没有变弱
5. 首页和日历页各加载多少 KB（压缩后）
6. 和 02、原型、README 不一致或接不上的地方
7. 没做完、没把握的。没有就写「无」
