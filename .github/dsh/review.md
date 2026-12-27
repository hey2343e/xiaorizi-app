# 检查任务：1a-07 第 2 份（周视图，加日视图漏掉的「分类 · 备注」）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**（通过没有、怎么确认的、哪一行），再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告，没查完的写「没查」，不要编。没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

## 看什么

只看 `git diff c077b66 0e71075`，不看 `.github/`。任务书是 `git show c077b66:.github/dsh/task.md`；样子以 `docs/02-设计规范.md` 第 9.7、9.6、7.1 节和 `src/design/assets/README.md`「日视图、周视图」「今天的圈」为准，原型在 `docs/原型/日视图和周视图/day.tsx.txt`。

## 按这个顺序查

1. **会不会改错日程（最要紧）**：跨半夜的两段点开都是开始那天的那一次；重复的点开是点的那一次；周视图里不能勾；点空白加的日期和钟点对不对（每一列、跨月、跨年）。
2. **时间**：全部按手机当地时间。换时区（北京、洛杉矶、伦敦）、夏令时那一周、过零点、过周日换周；记住的那一周太远、过了零点再回来对不对。
3. **画出来的**：页头三种写法（一般、跨月、跨年，标题是星期四所在的月份）；周一开头；色条一天最多两条、多了一条加「+2」的数目；两条并排；三条及以上（连环重叠也算，只挨着的不算）画竖线，读屏念全；勾了的样子；现在的线今天一段墨色、别的日子淡灰。
4. **去日视图再回来**：点日期、「+2」、竖线去那一天；返回键回到同一周、同一个钟点；来回几次历史记录不乱。
5. **换周**：跟「翻页效果」，不跟「日视图换天」；连着快滑；本周和别的周打开时停在哪。
6. **取数据**：前后各一周跨月跨年都取到；换视图不闪；没取到、断网、空的一周写什么。
7. **流畅**：放大缩小、翻页、每分钟动现在的线，有没有整页重新渲染；改一条重新渲染了几天。
8. **日视图「分类 · 备注」**：没备注、备注有换行、很长、分类被删了、高度不够、两条并排时。
9. **没弄坏别的**：日视图、月视图、年历、列表、长按拖动。`monthPager.ts` 和 `handdrawn.css` 翻页部分不该改。旧测试有没有变松、加时间、加 `skip`。
10. 320 宽、125% 字号、浅色和夜间：没有页面横向滚动，字看得清。截图和原型对。
11. 报告里的改坏试验挑 2 个自己再做一次。

e2e 只在要确认某一条时跑 `week-view.spec.ts` 里的那几条，带 `--trace off`，不跑全套。

## 报告（不超过 700 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


## 1. 修改的文件
- 日视图补第三行：`types.ts`、`calendarData.ts`、`calendarText.ts`、`calendarView.ts`、`TimePage.tsx`、`TimeView.tsx`、`MonthView.tsx`、`CalendarPage.tsx`。
- 周视图：新建 `WeekPage.tsx`；修改 `timeline.ts`、`calendarSession.ts`、`calendarText.ts`、`calendarView.ts`、`TimeView.tsx`、`MonthView.tsx`、`CalendarPage.tsx`；单元测试 `timeline.test.ts`。
- 端到端测试：新建 `tests/e2e/week-view.spec.ts`；`accounts.ts`、`scripts/e2e-server.mjs` 仅新增 `weekViewUsers`。
- 旧端到端测试：`calendar.spec.ts`、`year-view.spec.ts`、`calendar-switch-smooth.spec.ts`。
未修改 `monthPager.ts`、`handdrawn.css`、`src/design/assets/`、`docs/`、`worker/`、`shared/`；未新增依赖、未删除文件。

## 2. 命令结果
- `npm run build`：通过。
- `npm run check`：804 个单元测试全部通过，0 失败；lint 0 个错误、3 个警告。
- `npm run test:worker`：433 个通过，0 失败。
- 第一组 e2e：210 个通过，0 失败，0 跳过。
- 第二组 e2e：238 个通过，0 失败，0 跳过。
- `week-view.spec.ts --repeat-each=2`：60 个通过，0 失败，0 跳过。

## 3. 第四节对应测试
0：`timeline.test`“色块第三行”＋`week-view` 1；1：`week-view` 2/3/4/12；2：`timeline.test` 页头三种＋`week-view` 2；3：`timeline.test` `weekTopBars`＋`week-view` 2；4：`timeline.test` `weekLay`＋`week-view` 3；5：`week-view` 2/3；6：`week-view` 4；7：`timeline.test` `weekSelectionFor`＋`week-view` 5；8：`week-view` 12/11；9：`week-view` 7/8/9/10/11＋纯计算夏令时/会话测试；10：`week-view` 15。

## 4. 失败注入试验（5 条均按预期失败）
①三条也画色块 → 测试 3 失败（`.hd-block` 为 4 个）；②第二天带当天日期打开 → 测试 4 失败（日期：12月25日）；③周视图改用 `dayTurn` → 测试 5 失败（moving 为 turn 非 slide）；④取数 effect 去掉 `selected` → 测试 13 失败（无 `2027-01-01..2027-02-28` 请求）；⑤`more` 写成总数 → 测试 2 失败（显示 +3）。

## 5. 旧测试改动
仅把“周＝即将推出、页头写日历”的旧断言改成真实周视图（月份标题、`.hd-cal[data-kind="week"]`、无空占位）；课表仍断言“即将推出”，并保留切换后月份与选中状态检查，未弱化。

## 6. 自行决定与未定事项
- `types.ts`、`calendarData.ts` 不在允许清单内，但必须由共享条目带出 `note/categoryId`，只做了最小字段透传。
- 备注换行替换为空格并去除首尾空白，超过 30 字截断加“…”；分类找不到时回退默认分类。
- `TimePage.tsx` 新增一条 react-refresh lint 警告（导出共用点空白辅助函数）；`npm run check` 仍通过。
- 其余无。


