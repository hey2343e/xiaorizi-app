# 检查任务：节日装扮返工（1a-12）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- 总时间 45 分钟，35 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff 1857381 be57f43`。任务书是 `.github/dsh/task.md`，写代码的人的报告在本文件最后。跨年、日期、不该出现、挡不挡、设置页，上一轮都查过、都对，**不用重查**。

## 按这个顺序查

1. **`worker/services/prefs.ts` 的一条 SQL**（最要紧，真的本地数据库跑）：
   - 两个请求同时发 30 轮：年份和别的格子；两个都写不同的格子；`festivalNewYear` 2026 和 2027；`effects` 和 `theme` 一起。没有一格丢。
   - 每一格单独改：开关写 true、false，四个选项每一种值；改完别的格子一个不变，读出来类型还对（开关是真假，不是 0 和 1；年份是整数，不是 2027.0）。
   - 库里原来的内容：空、没有这一行、不是 JSON、数组、数字、`null`、只有旧的 3 格、年份是小数/文字/负数/很大、开关写成 0/1/"true"、选项是不认识的值。都不报错，坏的格子变默认值，好的留着。
   - 值里带单引号、很长的文字照旧被校验拦下，不会进到 SQL 里。
   - 和 `shared/schemas/effects.ts` 对一遍：格子、默认值、可选的值一个不多一个不少。以后加一格忘了改这里，有没有测试会红？没有就写进「以后修」。
2. **焦点**：真浏览器、用键盘走。选一辈子、换一个、算了、不过了、保护计划启动和退出，成功和 500 弹回各一次；设置页的「恢复正常」「退出」。焦点都不能掉到 `<body>`。**不能抢焦点**：弹回以前用键盘或手指去点导航、点提示条的「知道了」、打开别的页面，都不抢；操作完放着几十秒，中间数据刷新，焦点不乱跳；读屏用的 `aria` 没变坏。
3. **旧测试**：关掉装扮只能在准备账号里做，断言、时间、`skip` 一个没动。跑 `npm run e2e -- tests/e2e/year-view.spec.ts tests/e2e/calendar-data.spec.ts tests/e2e/calendar-edit.spec.ts --trace off`，两个浏览器。
4. **改坏试验**：任务书第五节 ①②③ 三条，自己做一遍，再还原。
5. `src/design/`、`src/modules/calendar/`、`docs/`、`shared/db/` 有没有被改（不许改）。

不用跑：全套 e2e、`npm run check`。

## 报告（不超过 1000 字）

第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面 1 到 5 各查了什么、结果；跑过的命令和结果。

---

## 写代码的人的报告（他说的不一定对，自己查）

## 1. 修改的文件

- `src/modules/festival/useFocusRestore.ts`（新增）：只负责在操作按钮消失时，把焦点交还给同一区域里最合适的按钮；用户自己把焦点移走，就不再抢回。
- `src/modules/festival/Egg.tsx`：两个彩蛋区域分别使用焦点恢复，成功和请求失败弹回时都保住焦点。
- `src/modules/festival/FestivalSettingsPage.tsx`：用它包住整页；卡片消失后，把焦点放到第一个开关或标题。
- `worker/services/prefs.ts`：`effects` 改为在数据库里用一条 SQL 合并，`festivalNewYear` 取两边的较大值；只有 `notify`、`calendar` 仍在内存里读取后合并。
- `worker/prefs.test.ts`：增加了真实本地数据库的并发、年份取大、空、无行、坏内容、不认识的格子等测试。
- `scripts/e2e-server.mjs`：新建节日装扮测试专用的 162 个账号 `festival0` 到 `festival161`，并在测试信息文件里输出 `festivalUsers`。
- `tests/e2e/festival.spec.ts`：改用节日专用账号；补充焦点回收、不抢回焦点、设置页焦点、装扮开着时日历操作的测试。
- `tests/e2e/helpers.ts`：测试用假接口的默认 `effects` 增加 `festival: false`。
- `tests/e2e/calendar.spec.ts`：显式传入 `effects` 的地方也补上 `festival: false`。
- `tests/e2e/calendar-data-helpers.ts`：给真实账号登录时先用接口登录，进页面前把 `festival: false` 存好。
- `tests/e2e/calendar-edit-helpers.ts`：去掉登录后才关闭节日装扮的那段逻辑（已由公共 `loginWith` 完成）。
- `shared/logic/festival.test.ts`：补充默认农历换算法保留闰月标记的测试，并把撞车日期的期望结果写死。

未修改 `src/design/`、`src/modules/calendar/`、`docs/`、`shared/db/`、`.github/`；没有新增依赖，也没有删除文件。

## 2. 命令结果

| 命令 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| `npm run build` | 通过（无测试） | 0 | 0 |
| `npm run check` | 546 | 0 | 0 |
| `npm run test:worker` | 207 | 0 | 0 |
| `npm run e2e -- tests/e2e/festival.spec.ts --repeat-each=3 --trace off` | 108 | 0 | 0 |
| `npm run e2e -- tests/e2e/calendar-data.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/year-view.spec.ts tests/e2e/calendar.spec.ts tests/e2e/layout.spec.ts tests/e2e/prefs.spec.ts tests/e2e/categories.spec.ts --trace off` | 394 | 0 | 0 |

`npm run check` 还包含 ESLint、TypeScript、CDN 检查和数据库 Schema 漂移检查，均通过。

## 3. 第四节第 1 到 6 条的改法与测试

### 1）没存上弹回时，焦点跑掉
- 新增 `useFocusRestore`: 在 `data-focus-section` 对应的区域内找到最合适按钮；焦点因 DOM 替换落到 `body` 时恢复；只要焦点还在这一块里就一直盯着，支持成功和异步弹回；如果焦点真正落到外部可聚焦元素，或用户在外部按下鼠标，立即放弃，不再抢。
- `Egg.tsx`: 两个彩蛋区域分别标了 `data-focus-section="forever"` / `"solo"`；打开选项、选择一辈子、恢复正常、保护计划启动/退出都先 `arm`。
- `FestivalSettingsPage.tsx`: 整页包一层 `display: contents` 的容器；点「恢复正常」「退出」后卡片消失，焦点落到本页第一个未禁用的开关，没有开关时落到标题（`h1` 带 `tabIndex=-1`）。
- 由 `tests/e2e/festival.spec.ts` 的新增测试负责：
  - `没存上弹回时焦点留在彩蛋这一块：选一辈子（总开关开、关）、恢复正常、保护计划启动和退出`
  - `弹回之前用户自己把焦点移到别处，不抢回来`
  - `节日装扮设置页卡片的「恢复正常」「退出」存好后，焦点落到第一个开关`

### 2）两个设备同时保存时 effects 被覆盖
- `worker/services/prefs.ts`:
  - 新行或没有这一行时，`effects` 的插入值仍用“默认值 + 本次带的格子”生成。
  - 冲突更新时，`effects` 用一条 `json_object(...)` SQL 表达式，直接读取数据库里当前 `effects` 列；每个字段只在本次带了时改，否则保留现有合法值，坏了或缺失就按默认值补好；`festivalNewYear` 用 `max(...)` 取大。年份参数加 `CAST(... AS INTEGER)`，避免 SQLite 把绑定数字写成 `2027.0` 导致下次校验成非整数。
  - 只更新 `effects` 一列；`patchClientPrefs` 只在需要合并 `notify` 或 `calendar` 时才读旧行。
- 由 `worker/prefs.test.ts` 新增的 `effects 在数据库里用单条 SQL 合并` 组负责：
  - 并发写 `festivalNewYear` 与 `strike` 共 20 轮
  - 同时写 2026 和 2027 留下 2027
  - 空列、没有这一行、损坏内容（非 JSON、非对象、年份非整数）都按默认值补好再合并
  - 带了不认识的格子仍返回 400，已存内容不变
  - 既有的 `festivalNewYear 只能变大`、`PATCH 只改一格` 等测试也继续覆盖。

### 3）`festival.spec.ts` 重复跑撞账号
- `scripts/e2e-server.mjs` 增加 `FESTIVAL_USERNAMES`，共 162 个账号，单独插入用户表并输出为 `test-info.json` 的 `festivalUsers`；原有 `categoryUsers` 等列表和数量不变。
- `festival.spec.ts` 的 `usersFor` 改为读取 `festivalUsers`，索引 `slot * 3 + repeatEachIndex * 54`，重复 3 轮每轮拿到互不重叠的账号。
- 由「`festival.spec.ts` 全量 `--repeat-each=3`，两个浏览器 108 条全部通过」验证；另外在改坏试验④专门验证了撞账号时跨年两条会失败。

### 4）旧测试在 GitHub 上红了 9 条
- 假接口：`createFakePrefs` 默认返回的 `effects` 是 `{...DEFAULT_EFFECTS, festival: false}`；`calendar.spec.ts` 唯一显式传 `effects` 的地方也补了 `festival: false`。
- 真账号：`calendar-data-helpers.ts` 的 `loginWith` 改成先用接口登录，再在 `page.goto` 之前 `PATCH` 关闭节日装扮；测试 16 和所有日历编辑测试都走这里。`calendar-edit-helpers.ts` 里登录后再 `PATCH` 的旧逻辑已删除。
- 把所有相关测试过了一遍：`calendar-data`、`calendar-edit`、`year-view`、`calendar`、`layout` 的固定节日时间都覆盖到；`auth-states`、`datetime-pickers`、`step0-06-supplement`、`design` 用到的固定日期都在登录页或 `/design`，这两个页面本身不挂装扮，未改断言。
- **第 16 条为什么红**：第 16 条依赖“点开一天产生的返回备用历史 + reload 后立即按返回”的清理时序。旧 helper 是登录进页面以后才 `PATCH`，所以准备阶段会先在 12 月 24 日挂上装扮并加载节日代码，之后还要靠测试里的整页跳转才真正关掉；在较慢的 WebKit CI 上，这段额外的装扮加载/卸载和较长的 UI 登录准备流程会放大返回历史清理的时序竞态/拖慢用例。本地用旧 helper 重复 3 次也能通过（说明不是确定性逻辑错），但改成进页面前用接口存好关闭装扮后，准备阶段第一帧就没有装扮，整包两个浏览器均通过。

### 5）装扮开着时苹果浏览器里日历是否真慢
- 在 `tests/e2e/festival.spec.ts` 新增 `圣诞装扮开着：日历翻月、点开一天收起、进年历点月份回来、按返回，每步都停稳、不横向滚动，最后今天页还有装扮`，两个浏览器都跑；覆盖左右翻月、开合一天、进年历、点月份回来、页面返回、最终回到今天页且装扮仍在，并检查无横向滚动和动画属性停稳。测试通过。
- `FestivalProvider` / `FestivalSlot` 检查后未发现反复拆挂或重复渲染：`options` 由 `useMemo` 依赖有限字段，页面框架上的挂饰/飘动槽在切页时保持同一实例，只在换节日/改设置/离开有装扮页面时 destroy。因此没有改设计的代码。
- 性能数据和判断见第 4 节。

### 6）小的：节日逻辑测试
- `shared/logic/festival.test.ts`:
  - 新增 `默认农历换算保留闰月标记：闰五月初四不算端午`，用真实 `lunar.ts` 的 `2028-06-26`（闰五月初四）验证 `getFestival` 返回 `null` 且 `getLunarDay` 带 `isLeapMonth: true`。
  - 把 2026–2040 年循环里原来的 `not.toThrow()` 改成实际断言：非正日子撞车的 7 个日期写死期望：`2028-10-02/2028-10-04/2031-10-02/2039-10-03 -> moon`，`2036-10-02/03/05 -> nation`；并断言新出现的多节日重叠日期必须在映射表里，单节日/无节日也分别断言具体结果。

## 4. 第 5 条测量结果

先执行了 `npm run build` 且成功；尝试用预览服务器复用 e2e 环境时，预览 worker 没拿到 e2e 的 `SESSION_PEPPER`/`SETUP_TOKEN`，接口返回 503，因此下表**量的是开发版（Vite dev + 本地 D1，和 e2e 同一套）**，不是打包产物。

每个组合各跑 3 次，单位：每秒帧数 / 进年历毫秒：

| 浏览器 | 设置 | 每秒帧数（3 次） | 进年历毫秒（3 次） |
|---|---|---|---|
| android-chromium | 全开 | 60.0 / 60.1 / 60.1 | 914.7 / 896.6 / 881.4 |
| android-chromium | 全关 | 60.4 / 60.2 / 60.4 | 881.8 / 881.7 / 882.0 |
| android-chromium | 只关挂饰晃动 | 60.1 / 60.2 / 60.2 | 898.2 / 898.3 / 898.6 |
| android-chromium | 只关飘动 | 60.1 / 60.1 / 60.1 | 879.8 / 881.7 / 898.5 |
| android-chromium | 只关堆积 | 60.1 / 60.1 / 60.1 | 898.5 / 898.4 / 898.0 |
| iphone-webkit | 全开 | 50.1 / 60.0 / 60.0（第一次最大帧间隔 691ms） | 2223 / 1613 / 1625 |
| iphone-webkit | 全关 | 60.0 / 60.0 / 60.0 | 899 / 899 / 899 |
| iphone-webkit | 只关挂饰晃动 | 60.0 / 60.0 / 60.1 | 1551 / 1533 / 1535 |
| iphone-webkit | 只关飘动 | 60.2 / 60.1 / 60.0 | 1450 / 1499 / 1454 |
| iphone-webkit | 只关堆积 | 60.0 / 60.0 / 60.0 | 1660 / 1630 / 1564 |

环境信息：Chromium 的 WebGL 是 `ANGLE ... SwiftShader`（纯软件渲染，没有硬件显卡），WebKit 报 `Apple GPU`（Linux 无头环境里实际也不能当作有真硬件加速）。

判断：**在这台测试机上，WebKit 开着装扮确实变慢，不只是“机器没有显卡”。** 依据：
- Chromium 明确是 SwiftShader 软件渲染，但全开和全关都是 60fps、进年历都在约 880–900ms，装扮开着几乎不增加耗时，说明没有硬件显卡本身不必然造成这个现象。
- WebKit 全关 = 60fps、进年历约 899ms，与 Chromium 接近；全开后进年历变成约 1613–1625ms（首次还有 691ms 单帧长停顿），耗时增加约 70%–80%。
- 分项关掉时，“只关飘动”降得最多（约 1450–1499ms），“只关挂饰晃动”次之（约 1533–1551ms），“只关堆积”基本不降（约 1564–1660ms），说明开销来自正在跑的动画/绘制（主要是飘动和挂饰）在 WebKit 无头软件渲染路径上的合成/重绘，而不是堆积或 `FestivalProvider` 反复拆挂。
- 这不能直接推出真 iPhone 有硬件合成时也慢；在真实手机上还有硬件加速，需要真机再确认。

## 5. 改坏试验结果

| 改坏内容 | 抓到的测试 |
|---|---|
| ① 焦点恢复只做一次，弹回时不管焦点（恢复后清掉 pending） | `tests/e2e/festival.spec.ts`「没存上弹回时焦点留在彩蛋这一块…」：失败，`我要过 xx 节日一辈子！` 未获焦。 |
| ② `worker/services/prefs.ts` 改回先读旧 row、内存合并后整列写回 | `worker/prefs.test.ts`「同时写 festivalNewYear 和 strike 20 轮，两个格子都在」：第 1 轮年份期望 2027 实得 0。 |
| ③ `festivalNewYear` 去掉取大，改为本次带年份就直接覆盖 | `worker/prefs.test.ts` 和 `worker/services/userPrefs.test.ts` 的「festivalNewYear 只能变大」：期望 2027 实得 2026。 |
| ④ `festival.spec.ts` 改回 `categoryUsers` 和旧公式，跑 `--repeat-each=3`（跨年两条） | 6 条里 2 条失败：`开着页面过零点…` 和 `元旦没看零点…` 的 repeat2（与 repeat0 撞同一账号）。 |
| ⑤ `shared/logic/festival.ts` 的默认农历换算丢掉 `isLeapMonth` | `shared/logic/festival.test.ts`「默认农历换算保留闰月标记：闰五月初四不算端午」：期望 `null` 实得 `'boat'`。 |

每次改坏后都已还原，工作树干净。

## 6. 旧测试改了哪里，为什么没有变弱

- 假接口只改了准备数据：`createFakePrefs` 默认 `effects.festival = false`，`calendar.spec.ts` 显式传 effects 的那一处也同时关掉装扮。断言、等待时间、跳过逻辑都没有改；换月效果测试仍然显式验证 `monthTurn: 'slide'`，只是不再顺带挂上 12 月 24 日的圣诞装扮。
- 真账号只改了准备方式：`loginWith` 改为接口登录，并在 `page.goto` 之前把 `festival: false` 存进服务器，页面从第一帧起就是无装扮状态；测试里的页面导航、点开一天、返回、刷新和断言全部原样保留。
- 没有把任何断言改松、没有加 `timeout`、没有加 `skip`；日历相关测试仍覆盖原有日期、按钮和返回行为。装扮和日历一起使用的场景由 `festival.spec.ts` 的新测试独立覆盖，没有被关掉。
- 登录方式在日历辅助函数里从“页面填表登录”改成“接口登录”，但该 helper 只用于日历/日历编辑（不是登录页测试），登录页本身的测试未改。

## 7. 没做完、没把握或自己定的

- **量的是开发版**：已执行 `npm run build`，但没能让构建产物的预览 worker 拿到 e2e 环境变量，所以性能表来自开发版 Vite 服务器；报告和判断已按开发版写明。
- **第 16 条的本地复现**：用旧 helper 在本地 WebKit 重复跑 3 次也能通过，无法在本地复现 GitHub 慢环境下的失败；上述原因是结合代码路径、测试的历史返回逻辑和修复后整包通过做出的判断，仍有一定不确定性。
- **自己定的规则**：
  - 节日测试专用账号定为 162 个（每个 repeat 预留 54 个槽位），并把新增测试也放进同一批账号。
  - 设置页卡片消失后的焦点目标顺序为“本页第一个未禁用开关，否则页面标题”。
  - 焦点恢复在用户把焦点落到本块以外的可聚焦元素，或在本块外按下指针时放弃。
  - 改坏试验④只跑了跨年的 2 条测试并 `--repeat-each=3`（6 条），没有重跑全部 108 条以节省时间；失败已复现并确认是账号重合导致。
