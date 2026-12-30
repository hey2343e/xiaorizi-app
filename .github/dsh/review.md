# 检查任务：月经记录的取数、「花期」设置、统计、三个弹窗

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时脚本做完会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 50 分钟，42 分钟时开始写报告。没查完的写「没查」；没有实际跑过的，写明「只看了代码」。命令输出先截短再看。
- 不要部署，不要推送。报告会公开：不写真实姓名、网址，例子里的日期都编。
- 丢记录、存错天、看到上一个人的、数字算错、点不动、文字露出「月经」在不该出现的地方，算「必须修」；别的写进「可以以后修」。

看 `git diff 388851c 14b1acb`（不看 `.github/`）。要求全文在 `.github/dsh/task.md`，样子和规则在 `docs/02` 第 10 节。

已经知道、另有人在修的，不用再报：`worker/services/prefs.ts` 合并 `period_items` 时两个天数会变成 null；备注没打完就切后台或断网会丢字；两份 `DayLogForm` 读屏名字一样。

1. **取数** `periodStore`：自己另写一个假服务器和随机脚本（别用它的 `periodTestApi.ts`），400 组随机操作（新增、改、删、撤销、改每日记录、加减症状、晚到、乱序、断网、500、409、刷新、过零点），每组停下来以后页面上的和服务器的一样，没有请求丢了还显示成功。
2. 同一天连着改五样、第三样失败：另外四样都在，失败那样变回去并有提示。症状没存上时那天的勾一起退回。
3. 换账号：甲的请求还在路上就退出、乙登录：乙看不到甲的任何一条，甲晚到的回答不进乙的页面，甲没存完的不会存到乙名下。
4. 记录有没有进 localStorage、IndexedDB、Service Worker 的缓存、控制台日志、地址栏。
5. 没点进花期相关页面时没有 `/api/period` 请求：打开 App、日历、今天、我的、设置都看一遍。
6. **设置**：没碰过的两个天数没有存 28、5；按住加减松手后存一次，马上离开页面也存得上；关掉「用花期」记录一条不少；改花期的设置不影响别的设置（主题、提醒、日历）。
7. **统计**：`docs/07` P9、P13、P16 自己手算再看页面；一次都没有、只有一次、隔 60 天和 61 天、没记结束、还没走。线的长短和虚线。
8. **弹窗**：不到 10 天的三个选择各走一遍，看服务器收到什么；跨年；最后一天早于开始、晚于今天；重叠；「不记得哪天走的」；删除撤销，撤销回 409 时的那句话；改了没存就关会问；手机返回键先关弹窗。
9. 设置页、便利贴、地址、页面标题里没有「月经、经期」；读屏名字、焦点回到原处；宽 320、412 和字最大没有横向滚动、没有切字。
10. 只改了允许改的文件；挑三处改坏试测试管不管得住；随机测试是不是真的在比，不是空过。

跑：`npm run check`；`npx playwright test tests/e2e/period-settings.spec.ts tests/e2e/prefs.spec.ts --trace off`。红的只重跑红的。

## 报告（不超过 500 字）

第一行写：通过 / 不通过。然后：必须修（怎么做 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告





【换了备用】

1. periodStore 给页面用的类型：
```ts
PeriodSnapshot { owner, status, today, online, cycles, symptoms, logs, loadedMonths, toast }
PeriodStore { setAuth, setToday, setOnline, ensureLoaded, load, retry, refresh, ensureMonth, refreshMonth, createCycle, updateCycle, endCycle, resumeCycle, deleteCycle, updateLog, addSymptom, removeSymptom, toastAction, dismissToast, whenIdle, getSnapshot, subscribe }
```
2. 弹窗 props：CameSheet=`open,onOpenChange,today,cycles,initialDate?,disabled?,onCreate,onResume`；GoneSheet=`open,onOpenChange,today,cycle,disabled?,onSave`；CycleSheet=`open,onOpenChange,today,cycles,editingIndex,preferences?,disabled?,onSave,onDelete?`。
3. 文件：新增 `modules/period/{periodApi,periodStore,usePeriod,PeriodSessionSync,periodText,PeriodWhen,CameSheet,GoneSheet,CycleSheet,StatsPage}` 与测试；改 `logTypes`、`prefs`、`FlowerSettingsPage`、`App/nav`、`MePage`、`showcase/PeriodLogSection`、`docs/03`、`docs/06`、`tests/e2e/{accounts,self-only,period-settings.spec}`。
4. 命令：`npm run check` 1312 通过；`npm run test:worker` 785 通过；指定 e2e 首跑 130 过、2 过不了（self-only 路由清单），补清单后单跑 self-only 10 通过；新 spec 28 通过（安卓+苹果）。
5. 测试：`periodStore.test.ts`、`periodStore.random.test.ts`（300 组约 0.1 秒）、`prefsStore.test.ts`、`tests/e2e/period-settings.spec.ts`。
6. 改坏试验：晚到覆盖、存 28/5、换号不清空、60 天算平均，各有测试失败，已还原。
7. 没把握/自定：后台 `period_items` 两个天数存成 real，只改一个时另一个合并成 null；前端已把服务器确认的另一个天数一起带上绕过，未动 worker，请后台修。为 e2e 在 `/design` 发生率小样区；改了 e2e 账号登记与 self-only 路由清单。


【用量】请求 131 次；输入 290,741，命中缓存 40,534,272，输出 196,075，合计 41,021,088 token


