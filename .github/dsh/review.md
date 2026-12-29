# 检查任务：今天页做完的日程放哪，「外观」分成三级

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。命令输出先截短再看，不要把整份日志、整个大文件读进来。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。
- 会丢东西、存错、点了没反应、看到别人的、用不了、和定稿的样子明显不一样的，算「必须修」；别的写进「可以以后修」。

看 `git diff f8627d9cbda665b729084fef66d811c2ab16807d 676b770ec425d1baf78831f0dc9d55924feac93c`（不看 `.github/`）。要求全文在工作区的 `.github/dsh/task.md`，规矩在 `docs/02` 第 8.2 节「做完的放哪」、第 8.3 节，接法在 `src/design/assets/README.md`「习惯管理」。重点是 `src/components/ui/SettleList.tsx`、`settleList.ts`、`TodaySchedule.tsx`、`SettingsCategoryPage.tsx`、`worker/services/prefs.ts`。用真的浏览器试，安卓、苹果两种都试。

1. **不提前跳、不乱跳**：勾一个以后服务器很慢（3 秒）、很快、回错、重新拿列表的顺序乱掉，行都是最后一次点完 1.3 秒才挪；连着点 5 个一起挪；1.3 秒里取消；没存上弹回留在上面。挪完以后屏幕上没有半透明、错位、留着 `transform` 的行。
2. **手指按着、左滑开着、弹窗开着**时不挪，松开以后会挪，不会永远不挪；被系统打断的触摸（`pointercancel`、`touchcancel`）、切到后台再回来、弹窗里删掉那一条，之后还能正常挪。
3. **一样的日程**：重复的、跨夜的、同名同时间的、每天提醒的截止、「以前没做完的」，勾、取消、左滑删除、撤销、点开改，在三种放法下都对；收起来展开以后也对。写一个笨办法算顺序，随机 300 组和真的比。
4. **页头的数**、「今天没有安排」一类的字，勾完、收起来以后和以前一样。
5. **焦点和读屏**：键盘勾完，焦点不丢；收起来的那一行 `aria-expanded` 对；收着的行键盘和读屏碰不到。
6. **留在原处**和 `f8627d9cbda665b729084fef66d811c2ab16807d` 的行为一模一样；减少动态效果没有动画。
7. **设置**：老用户没有这两样、坏值、旧手机页面不带新字段去改别的，都不丢；两台手机同时改不同的都留下；断网、没存上弹回；改了回今天页马上生效。
8. **外观三级**：原来「外观」里的每个选项都还在，没有少、没有变默认；系统返回和右上角返回一级一级退，不会退出 App；直接打开第三级的网址、刷新都行；320 宽、125% 字号、夜间不出格。
9. 离开页面、换天时计时器清掉；一直来回勾 100 次不越来越慢、没有报错。
10. 挑三处改坏试测试管不管得住；改了期望的旧测试逐条看，有没有变松。

跑：`npm run check`；`npm run e2e -- tests/e2e/done-place.spec.ts tests/e2e/appearance-levels.spec.ts tests/e2e/today.spec.ts --trace off`；`npm run test:worker` 只跑设置那份。红的只重跑红的。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告





【换了备用】

已完成并提交 3 次（021d1ea、45b74a9、676b770）。

- 改动文件：`shared/schemas/effects.ts` 及其测试；新增 `src/components/ui/SettleList.tsx`、`settleList.ts` 及其测试；修改 `TodayPage.tsx`、`TodaySchedule.tsx`、`SettingsCategoryPage.tsx`、`nav.ts`/`App.tsx`/`Icon.tsx`、`docs/03`、`docs/04`、`worker/services/prefs.ts`（用于合并 `doneHabits`/`doneToday` 两项设置）及 `worker/prefs.test.ts`；此外还修改了多个 e2e 文件，并新增 `done-place.spec.ts`、`appearance-levels.spec.ts`。
- 共用组件：`SettleList` 接收 `items/itemKey/done/mode/word/lines/renderRow/immediateKey` 这些参数；今天页日程传入 `agendaEntryKey` 和 `lines`，打卡场景以后可不传 `lines`。
- 第四节测试：`done-place.spec.ts` 第 1～8 条分别覆盖折叠与排序、改坏后的延迟判断、防提前跳、松手/左滑/弹窗、焦点、重复 key、留在原处与减少动态效果、清计时器与换天；`appearance-levels.spec.ts` 覆盖三级的进入、修改、刷新、返回、窄屏下的夜间显示和无障碍。
- 命令结果：`npm run check` 的 1149 项测试通过；`npm run test:worker` 的 709 项测试通过；e2e 主命令 112 项通过、其余改到的文件 240 项通过、新测试双端 22 项通过。
- 改坏试验：分别把“提前跳”“不等松手”“key 碰撞”三处代码改坏，对应测试均按预期失败，之后已全部还原。
- 自行决定：新页面路径选用 `/settings/colors`、`/settings/done-place`、`/settings/calendar-look`；另外，为让服务端保存这两项设置，必须修改 `worker/services/prefs.ts` 的合并逻辑。


【用量】请求 112 次；输入 295,618，命中缓存 30,162,944，输出 148,320，合计 30,606,882 token


