# 检查任务：「放假标记」设置页

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，37 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

只看 `git diff 85487c5 ca541ae`，不看 `.github/`。任务在 `.github/dsh/task.md`，样子在 `docs/02-设计规范.md` 第 9.1 节末尾、`src/design/assets/README.md`「『放假标记』设置页」、原型 `docs/原型/放假标记/`。

1. **存**：旧数据没有这两格、只有一格、值不对，都读成默认；只改一格别的不变；老版本手机发来的修改（没有这两格）不冲掉已经存的；反过来，**新字段会不会让老版本手机读设置时出错**。
2. **设置页**：和规范、原型逐条对。截图看浅色、夜间、320 宽、125% 字号：文字、间距、小样的星期和周数、细笔时农历的字色。刚进来不涂；换一次重涂一遍，第二行接着第一行；快点几次停在最后选的；没存上变回来并提示；断网两行都不能选。
3. **日历跟着变**：月视图、日视图和周视图的日期条、列表「日期在左」、年历（只换颜色）。五种颜色、两种笔都看。年历先打开过一次、去设置换颜色、再回来，是不是新颜色；放大进月、缩小回来也看。有没有漏掉还写死绿色或宽笔的地方（包括翻书时的复印件、长按拖动时、选日期面板）。
4. **设置还没下载好时**，日历会不会先闪一下绿色宽笔再变。会的话写下来，别的设置（比如「日期在左」）现在是怎么处理的也写。
5. 页面改成用到时才加载：第一次点进去、断网点进去、返回键、读屏标题对不对，首页下载有没有变大。
6. 换笔迹只重画荧光笔，翻月、切视图没有多渲染。
7. 默认值时，月、周、日、列表、年历和 85487c5 的截图比，一个像素都不该变。
8. 旧测试有没有变松；`npm run check`、`npm run test:worker`、`npm run e2e -- tests/e2e/holiday-mark.spec.ts tests/e2e/year-view.spec.ts tests/e2e/week-view.spec.ts --trace off` 过不过。

## 报告（不超过 400 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


**1. 改动文件**
`shared/schemas/effects.ts`、`worker/services/prefs.ts`、`docs/04-数据设计.md`；`src/modules/prefs/prefsStore.test.ts`、`shared/schemas/schemas.test.ts`、`worker/prefs.test.ts`；`src/modules/settings/HolidayMarkPage.tsx`、`ListSample.tsx`、`SettingsCategoryPage.tsx`；`src/app/nav.ts`、`src/App.tsx`；`src/modules/calendar/{calendarView,CalendarPage,MonthView,MonthPage,AgendaView,AgendaDay,TimeView,WeekPage,WeekStrip,YearView}`；`tests/e2e/holiday-mark.spec.ts`、`accounts.ts`、`scripts/e2e-server.mjs`。共 5 次提交，提交说明均为 `[1a-06] …`。

**2. 命令结果**
- `npm run build`：通过，0 失败。
- `npm run check`：通过，47 个文件、819 条测试全过。
- `npm run test:worker`：通过，30 个文件、510 条全过。首次与 build/check 并行跑时 `worker/push.test.ts` 一条超时；查明是同时跑重任务抢 CPU，单独跑通过，未加等待。
- e2e 第一组：184 过、0 失败、0 跳过。
- e2e 第二组：186 过、0 失败、0 跳过。首次 2 条失败：设置页提前引入农历代码导致首页被拦截脚本卡住；改为设置页懒加载后通过。

**3. 第四节对应测试**
- 存储、旧数据、老客户端不冲掉：3 个单元测试文件 + e2e 9。
- 设置页、小样、断网、存失败、连点、动画、读屏、响应式：e2e 1–6、10。
- 日历月/日/周/列表、年历重画、花期：e2e 7、8、11 及旧日历用例。
- 流畅：e2e 8 的 DOM 变更监测（换色只改荧光笔）+ 旧 `year-view`/`day-view`/`week-view` 不重渲染用例。
- 默认值不变：e2e 11 及旧 `calendar`/`agenda`/`week-view`/`year-view` 用例。
- 选日期面板无放假笔迹，规范未写，未改。

**4. 改坏试验（均已还原，Chromium 和 WebKit 均失败）**
① WeekStrip 写回绿色 → e2e 7 日期条期望 blue 实得 green；② 细笔仍写 `data-holiday="wide"` → e2e 7 找不到 7 个 thin；③ 年历去掉重画依赖 → e2e 8 蓝色像素 0；④ 存失败不还原 → e2e 4 宽笔未重新选中。

**5. 旧测试改动**
只更新 effects 完整相等断言，补上两格默认值；e2e 旧测试未改，未变弱。

**6. 备用说明**
花期模式目前只在展示页，展示页保持不画；细笔 `data-holiday="thin"`；列表“日期在左”沿用原结构仅改笔迹。截图：`/tmp/holiday-mark-light.png`、`/tmp/holiday-mark-dark.png`（390 宽）。


