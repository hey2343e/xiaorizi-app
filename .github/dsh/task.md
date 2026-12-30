# 任务 1d-02 第 1 份：月经记录的取数、「花期」设置、统计、三个弹窗

你是执行工程师，一次做完这一个任务。样子和规则用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连线上环境。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 95 分钟，85 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥，例子里的日期都编。
- 后台、计算、「今日记录」的零件都已经在这个分支里。先读：`AGENTS.md`、`docs/02` 第 10 节（全部）和第 8.2 节便利贴、`src/design/assets/README.md`「月经记录」、`docs/原型/月经记录/period.tsx.txt`（`When`、`CameSheet`、`GoneSheet`、`CycleSheet`、`Stats`、`Setting`）、`shared/schemas/period.ts`、`shared/schemas/period-items.ts`、`shared/logic/period.ts`、`worker/routes/period.ts`、`src/modules/period/`、`src/modules/habits/habitsStore.ts` 和 `useHabits.ts`（**取数照它的写法，它踩过的坑都写在注释和测试里**）、`src/modules/prefs/`、`src/modules/settings/SettingsCategoryPage.tsx`。

## 二、只能改
- `src/modules/period/`（新文件随便加，已有的零件只在接上时改）、`src/modules/prefs/`（加这几样设置）、`src/modules/settings/` 和「我的」页（只加「花期」这一行和它的页）、路由表、`src/design/showcase/PeriodLogSection.tsx`（换类型时跟着改）、对应的测试和 `tests/e2e/` 新的一份 `period-settings.spec.ts`；别的 e2e 只有因为多了请求或多了一行才跟着改，一处一处写进报告。`docs/03` 的路径表两行、`docs/06` 1d-05 那一行（写「代码写完，等检查」）。
- **不动**：`shared/`、`worker/`、`src/design/assets/`、日历的任何文件（花期模式是下一份）。不加依赖。有毛病写进报告。

## 三、要做的
1. **类型合成一份**：`src/modules/period/logTypes.ts` 里和 `shared/schemas/period.ts` 重复的删掉，用后台那份（乳房胀痛的英文名以后台为准）。
2. **取数** `periodStore`：周期、自定义症状、每日记录（按月取，翻过的留着）、新增、改、删、撤销、改某天的某几样。先显示后保存；没存上就变回原来的，写「没存上，已经改回来了」。必须做到：
   - 晚到的旧回答不能盖掉刚点的；同一天连着改几样，都留住，最后以最新的为准；每样只送改了的。
   - 加一个症状并选上，是两步：症状没存上时，那天的勾一起退回。
   - 删除、加一次、走了以后 5 秒内能撤销；撤销时回 409 就写服务器那句话。
   - 没登录、登录过期、退出、换账号：不提前取数，换账号后看不到上一个人的，正在路上的回答丢掉。
   - 断网能看已经取到的，不能改。切回前台、过零点要刷新。
   - 记录不写进浏览器的长期存储、不写进日志（照习惯的做法）。
   - **没点进花期相关页面以前一次都不请求**（下一份要在普通日历上放小花时再说）。
3. **设置**：偏好里加 `period_items` 整组和 `calendar.showPeriodDots`，接口后台已有。改一样存一样，加减按住连着变时合起来存一次，离开页面时没存的要存掉。
4. **「花期」设置页** `/settings/flower`，照 `docs/02` 第 10.4 节。「我的」便利贴「日历和课表」下面加一行「花期」，图标 `calendar-flower`。关掉「用花期」下面收起，记录一条不删。没填过的两个天数显示 28 和 5，但**没碰过就不存**，不能把默认的 28、5 当成用户填的。
5. **统计页** `/calendar/flower-stats`，照第 10.3 节：两个大数字、每一次、点开改、补记、删除撤销、一次都没有时的样子、不规律的提示。返回回到上一页。
6. **三个弹窗**，照第 10.2、10.3 节，做成给值就能用的零件，下一份的状态卡也要用：
   - 月经来了：今天、昨天、前天、别的日子；「离上次开始 N 天」；不到 10 天先问「是不是点错了？」三个选择。「上次还没走完，接着记」是把上一次的最后一天改回没记。
   - 月经走了：不能早于开始、不能晚于今天，写「一共 N 天」。
   - 改这一次：哪天来的、最后一天、「不记得哪天走的」、删除；重叠不能存，不到 10 天先问「填对了吗？」。改了没存就关，照习惯弹窗问一句。
   - 判断都用 `shared/logic/period.ts` 里现成的函数（`isStartTooSoon`、`hasCycleOverlap`、`createFirstCycle`、`periodStats` 等；排除正在改的那条用下标），不许另写一份。
7. 文字：设置页、便利贴、地址里不出现「月经」；统计页、弹窗照规范写。

## 四、测试
单元（`periodStore`）：上面第 2 条每一点一组；另写随机对比：300 组随机操作（改、加、删、撤销、断网、晚到、报错）以后，页面上的和假服务器的一样，种子写死，1 分钟内跑完。

e2e（安卓和苹果）：设置每一样改了刷新还在；没碰过天数时没有存 28、5；关掉再打开记录还在；统计的数字用 `docs/07` 的 P9、P13、P16 三组写死；补记、改、重叠被拦、删除再撤销；三个弹窗的各种选择；断网不能点；宽 320 和 412、字最大没有横向滚动；没点进花期页面时没有 `/api/period` 请求。

改坏试验：① 晚到的回答直接盖上去；② 把 28、5 存进去；③ 换账号不清空；④ 隔 60 天以上的算进平均；各要有测试失败，再还原。

## 五、最后跑
```
npm run check
npx playwright test tests/e2e/period-settings.spec.ts tests/e2e/period-log.spec.ts tests/e2e/prefs.spec.ts tests/e2e/appearance-levels.spec.ts tests/e2e/auth-states.spec.ts tests/e2e/self-only.spec.ts --trace off
```
红的只重跑红的。

## 六、报告（不超过 500 字）
`periodStore` 给页面用的东西（类型贴出来）；三个弹窗收什么；改了哪些文件；命令结果；测试在哪；改坏试验；没把握的、自己定的，没有就写「无」。
