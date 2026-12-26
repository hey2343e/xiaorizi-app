# 任务 1a-12 接着写：节日装扮

你是执行工程师，一次做完这一个任务。计划已经批准，样子用户已经定稿，图案和动画的代码已经写好，你只负责接上。不用再等确认。全程用中文写注释和报告。

## 〇、先看这一节：已经写了一大半

上一位执行工程师写到一半，机器断了，没写报告。写好的都在当前分支上，**接着写，不要推倒重来**：
- 纯计算 `shared/logic/festival.ts` 和测试、设置的 8 格（共享、服务器、手机三处和测试）：已提交。
- `src/modules/festival/` 的 `FestivalProvider`、`FestivalSlot`、`FestivalSettingsPage`、`Egg`、`kit`，`useShanghaiToday`，`layouts`、`nav`、`App`、`PageHeader`、`StickyNote`、`MePage`、`TodayPage` 的接入：写了，没有自己验收过。
- `tests/e2e/festival.spec.ts`：写了一千行左右，只试跑过设置那一条，还在修它（图标是 `svg.hd-row__icon`，不是它里面的 svg）。别的条没跑过。

你要做的：
1. 先对着第四节 1 到 7，把已经写的代码从头读一遍，列出哪条做到了、哪条没做到、哪里写错了，再改。不要因为写了就当作是对的。
2. 重点看：过零点时装扮有没有被拆掉重挂；加载完已经离开页面、换了人、换了节日还会不会挂上去；`festivalNewYear` 只在开始放的那一刻记；平常日子有没有请求那几个文件。
3. 把测试跑通、补齐第五节，做完改坏试验，写报告。
4. 日历部分已经并入最新的代码，`src/modules/calendar/` 仍然不能改。
5. 跨年放完写的字，用户改成了「Happy New Year」。`art.ts`、`kits.ts` 和 docs/02 已经改好并进来了，函数从 `happyYear(to)` 换成不带参数的 `happyNewYear()`。你写的代码、注释、测试里还有「Happy 2027年」或 `happyYear` 的，一起改掉；`newYear(...)` 的参数以 `kits.ts` 现在的写法为准。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-12] …`。**提交说明里不要写「[派发DSH]」。** 每做完一大块就提交一次，机器断了不会丢。
- 总时间 105 分钟。**不要跑全套 e2e**，只跑最后列出的。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。

## 二、先读

`AGENTS.md`（第 2、3 节这次不适用）；`docs/02-设计规范.md` 第 8.4 节（规则全在这里，照它做）、第 1 节第 6 条、8.2、8.3 节；`src/design/assets/holiday/README.md`（怎么接）；`src/design/assets/holiday/` 的 `holiday.ts`、`kits.ts`、`effect.ts`；原型 `docs/原型/节日装扮/holiday.tsx.txt`（`Slot`、`Deco`）和 `holiday-home.tsx.txt`（`Egg`、`Me`）；`src/app/layouts.tsx`、`nav.ts`、`src/App.tsx`；`src/components/ui/PageHeader.tsx`；`src/modules/me/StickyNote.tsx`、`MePage.tsx`；`src/modules/settings/SettingsCategoryPage.tsx`、`NotifySettingsPage.tsx`；`src/modules/prefs/prefsStore.ts`；`shared/schemas/effects.ts`；`worker/services/prefs.ts`；`shared/logic/lunar.ts`、`dateTime.ts`。

## 三、只能改

- 新建：`shared/logic/festival.ts` 和测试；`src/modules/festival/` 整个文件夹；`src/lib/useShanghaiToday.ts`（过半夜会自己变的「今天」）；`tests/e2e/festival.spec.ts`
- 改：`shared/schemas/effects.ts`、`worker/services/prefs.ts`、`src/modules/prefs/` 和它们的测试；`src/app/layouts.tsx`、`src/app/nav.ts`、`src/App.tsx`（加一个页面）和测试；`src/components/ui/PageHeader.tsx`（只加标题里那个空位置）；`src/modules/me/StickyNote.tsx`、`MePage.tsx`；`src/modules/settings/SettingsCategoryPage.tsx`；`src/modules/today/TodayPage.tsx`（只让日期过半夜自己变）
- `tests/e2e/` 的旧测试只在必须时改，不能变弱，写进报告

**不能改** `src/design/assets/`、`docs/`、`src/modules/calendar/`（别人正在改）、`migrations/`、`worker/platform/`。不改表，不加依赖，不删文件。样子不对或接不上，写进报告，不要自己改图案和数值。

## 四、做什么

### 1. 今天过什么节（纯函数）
- 输入北京时间的日期，和「单身狗保护计划」开没开，返回哪个节日或没有。11 个节日的日子照 8.4 的表。农历的换算用 `shared/logic/lunar.ts`，除夕可能是廿九或三十，按「初一的前一天」算。
- 撞在一起：今天是谁的正日子就用谁；都不是，用先开始的那个；同一天都是正日子，农历的优先。正日子：圣诞 12-25，跨年元旦 12-31 和 1-1，春节是除夕和初一，元宵是正月十五，情人节、儿童节、七夕当天，端午五月初五，中秋八月十五，国庆 10-01，万圣夜 10-31。
- 保护计划开着时，情人节和七夕当作没有，再看这天有没有别的节日。
- 农历转换做成可以传进来的参数，默认用 `lunar.ts`，这样测试能造出撞在一起的日子。超出 `lunar.ts` 范围时当作没有农历节日，不能报错。

### 2. 存什么
都放进已有的 `effects`（JSON），**平铺**成 8 格，不要套一层，这样现有的合并和「同一项只留最新的」照样管用：

| 键 | 值 | 默认 |
|---|---|---|
| `festival` | 开关 | true |
| `festivalSway`、`festivalDrift`、`festivalFireworks` | 开关 | true |
| `festivalPile` | `off`、`slow`、`normal`、`fast` | `normal` |
| `festivalForever` | `none` 或 11 个节日之一 | `none` |
| `festivalSolo` | 开关 | false |
| `festivalNewYear` | 放过零点那一阵的年份（如 2027），没有是 0 | 0 |

- 旧数据缺哪格就用默认值，坏的那格只退回它自己。服务器存 `festivalNewYear` 时只能变大，不能被旧手机改小。
- `festivalNewYear` 是悄悄存的：没存上不弹提示条，这次打开期间也不重放。

### 3. 接到页面上
- 有底部导航的页面，加上「节日装扮」设置页，三个位置照 README 放。登录页、别的设置页、弹窗里没有。在底部导航之间切换时，顶上那一串不能重新来一遍；标题上的帽子要跟到新页面的标题上。
- 平常日子不请求 `holiday.ts`、`kits.ts` 的文件。加载失败就当没有装扮，页面照常用，不能白屏。加载完时节日已经换了、页面已经离开、已经退出登录，都不能再挂上去。
- 知道是谁、设置取到以后才挂。换人登录要换成新的人的设置。
- 改了设置马上生效。拆掉以后页面上一个 `.hd-fest` 都不剩。
- 过了北京时间零点，开着的页面自己换。手机从后台切回来也要对。

### 4. 跨年
- 12月30日、31日：`newYear(今年, 明年)`，整段时间用同一个对象，不能每次渲染都新建。
- **零点那一下**：页面开着、看得见，三个位置都叫 `celebrate()`，旗子翻过去。**这时日期已经变成 1月1日，但不能因为日期变了就把装扮拆掉重挂**，要让它放完。放完以后不用换，下次进页面再换成 `newYear(今年)`。
- 零点时页面在后台、或者停在没有装扮的页面：不算放过。1月1日到3日第一次看到有装扮的页面时，用 `newYear(去年, 今年)`，过 1.1 秒叫 `celebrate()`。
- 开始放的那一刻记 `festivalNewYear`。每个账号每年只放一次。
- 「节日装扮」关着、或者选了过别的节日一辈子：不放，也不记。
- 选了过元旦一辈子：真的 12月30日到1月3日和平常一样；别的日子用 `newYear(今年)`。

### 5. 设置页「外观 → 节日装扮」
- 地址 `/settings/festival`，上一级是外观，图标 `star`，不写「即将推出」，在外观页放在「导航栏」上面，照原型 `Look`、`Deco`。
- 这一页自己就打扮着：今天过节就用今天的，不过节就用圣诞；选了一辈子就用选的那个。副标题照 8.4。
- 断网时开关和选项不能点，和别的设置页一样。没存上弹回去，提示条照旧。

### 6. 便利贴后面的两个彩蛋
照 8.4 和原型 `Egg`。11 个节日的名字照原型 `LIFE`。选的那一下，新的一套接上以后放一阵。「节日装扮」关着时选了，顺便打开。断网时按钮不能点。露出来的那一块变高时，下面的内容往下让，不能盖住。焦点不能丢：点完以后留在这一块里。

### 7. 今天页的日期
现在开着页面过半夜，「12月31日」不会自己变。换成 `useShanghaiToday`。只改这一点。

## 五、测试

期望值写死，不能用被测函数算出来。**不能自己编农历日期**：真实的农历日子只用 `docs/07` 已有的端午、中秋（2026、2027 年），别的用造出来的农历数据测规则，再用 `getFestivals` 对照 2026 到 2040 年每一年的正日子。时间全部固定，不能靠电脑真实的日期。

- 纯函数：每个节日的第一天、最后一天、前一天、后一天；除夕是廿九和三十；情人节撞春节、元宵，儿童节撞端午，中秋撞国庆，各种正日子和不是正日子；保护计划。
- 服务器和设置：8 格各自的默认、坏数据、只改一格、`festivalNewYear` 不能变小、连着快改两格都存上。
- `festival.spec.ts`（两个浏览器）：
  - 平常日子没有 `.hd-fest`，也没有请求那几个文件；12月19日没有、20日有、26日有、27日没有
  - 三个位置都在对的地方；在今天、日历、我的之间切换；登录页、别的设置页没有
  - 开着页面过零点：12月31日到1月1日旗子翻过去、放一阵、装扮没有被拆掉重挂，今天页日期变成 1月1日；1月3日到4日自己收掉
  - 零点没看的，1月1日打开放一遍；再打开不放；换一个浏览器登录同一个账号也不放；换另一个账号会放
  - 设置页每一项；关了总开关马上全没；一辈子、换一个、恢复正常；保护计划在 2月14日 的效果
  - 加载失败（把那个文件拦掉）页面照常用
  - 「减少动态效果」：没有东西在动
  - 装扮在的时候：今天页、日历页的按钮都点得到，日历照样左右翻月、点开一天、打开加日程；320 宽、125% 字号没有横向滚动
- 改坏试验，逐条改坏、确认有测试失败、再还原：①按电脑时区算日期；②过零点就拆掉重挂；③放过不记；④保护计划不管用；⑤平常日子也加载；⑥加载完页面已经离开还挂上去。

另外：现在真实日期就在圣诞那几天，没固定时间的旧测试会带着装扮跑。因为装扮失败的，先判断是不是真的挡住了东西；真的挡住就写进报告，只是测试数元素数多了，才改测试。

## 六、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run e2e -- tests/e2e/festival.spec.ts tests/e2e/layout.spec.ts tests/e2e/prefs.spec.ts tests/e2e/auth.spec.ts --trace off
npm run e2e -- tests/e2e/calendar.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/categories.spec.ts tests/e2e/back-key.spec.ts --trace off
npm run e2e -- tests/e2e/festival.spec.ts --repeat-each=2 --trace off
```

时过时不过的，先查原因，不要只重跑，也不要靠加长等待时间解决。

## 七、报告格式

1. 改了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个
3. 第四节 1 到 7 每条怎么做的、由哪条测试管着
4. 改坏试验 6 条，各自是哪条测试抓到的
5. 旧测试改了哪里，为什么没有变弱
6. 平常日子首页多下载了多少 KB；过节时多多少
7. 没做完、没把握的；规则里没写清、你自己定的。没有就写「无」
