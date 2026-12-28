# 检查任务：换新版的备份、月视图按月记、提醒文字里的 {备注}

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境，不要连微信的真接口。报告会公开：不写真实姓名、网址、密钥。
- 会漏提醒、丢东西、存错、打不开、用不了的，算「必须修」；别的写进「可以以后修」。

只看两段，别的都查过：
- 甲：`git diff 873a704 1c48896`（不看 `.github/`）
- 乙：`git diff d762290 b0e3899`（不看 `.github/`），规矩在 `.github/dsh/task.md`

**甲**
1. `register.ts`：两个标签页同时换新版、三个一起、其中一个写到一半失败或关掉、存储满、浏览器没有锁（`navigator.locks` 去掉）、上次剩下的临时缓存。任何时刻都至少有一份完整的备份；旧标签页还能打开没下载过的页面；备份做不成时，用户照样换得到新版；等锁不会永远卡住「刷新」。
2. `MonthView.tsx`、`calendarStore.ts`：某个月取失败、跨月重复日程、快速连翻、换人、改完日程以后重新取：失败的月份会再取，不写成「没有安排」；`fetchedMonths` 挂在结果上，会不会被缓存、复制、比较时弄丢。

**乙**
3. 默认文字：有备注、没备注，发出来和 `d762290` 一个字不差（日程、截止、全天、合成一条）。
4. `{备注}` 放最前、中间、最后、写两个、删掉，各配有无备注：换行对，没有空行和多的空格。
5. **以前自己改过文字的人**：没有记号的，发送带备注，设置里看得到，原样存一次发出来不变；在新版里删掉再存，以后一直不带；旧版页面存一次不出错。满 40 字的、只有空格的、正好等于旧默认的，都试。
6. 字数：输入框、插入按钮、服务器三处算得一样；中文输入法正在打字时、粘贴一长段时，不会吞字或把 `{备注}` 切一半。
7. 拦词：随机拼标题、文字、位置、备注几千组，只要没有备注时能发，带上备注以后就一定也能发。
8. **打不开的风险**：`shared/logic/notifyText.ts` 在文件最外层用了 `Intl.Segmenter`。这个文件会不会被首屏带进去？没有它的旧手机浏览器（把 `Intl.Segmenter` 删掉试），是整个网站白屏，还是只影响这一处？白屏算必须修。
9. 设置页：示例跟着换行，两层窗口一致；320 宽、125% 字号、夜间；读屏名对。
10. 挑两处改坏试测试管不管得住；旧测试有没有变松。

跑：`npm run check`、`npm run test:worker`、`npm run e2e -- tests/e2e/prefs.spec.ts tests/e2e/pwa.spec.ts tests/e2e/calendar-switch-smooth.spec.ts tests/e2e/layout.spec.ts --trace off`。红的先看是不是只红一次：同一条单独再跑 3 次，写明几次红。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

甲：
DSH 报告


改动：`src/modules/pwa/register.ts`、`src/modules/calendar/MonthView.tsx`、`calendarStore.ts`（额外，见下）；E2E 的 pwa、calendar-switch-smooth、day-drag、week-view、push 测试；`accounts.ts`、`scripts/e2e-server.mjs`（额外）。

原因与修法：1. 两标签共用临时缓存互删、失败也换版：用 Web Locks 串行，无锁用唯一临时名；锁内清临时缓存，等待页直接用已有完整备份；失败重试一次，仍失败也放行且旧备份不动。2. 月视图拿「有日程」当取成功，跨月重复污染失败月：仓库挂出实际成功月份，按月记录。3. 第14条：删 380ms 后日卡展开未稳，点击滚动触发左滑行关闭；等 `waitDaySettled`。第5条：请求刚发出就读服务器；改为轮询等单次改动还原。周视图第10条：快进撞上取数超时计时器；先等初次加载完。扫码测试只数 clawbot/serverchan 请求。

结果：`npm run check` 通过（835 单测）；改到的 5 个 e2e 两浏览器全跑 286 通过；点名 4 条各 `--repeat-each=10` 两浏览器 80 通过，均 `--trace off`。故意改坏第1条并发测试失败（116 对 58）、第2条跨月测试失败（未重取），已还原。

自定：月视图需真实每月结果，额外改 `calendarStore.ts`（挂非枚举 `fetchedMonths`，不破旧断言）；为 repeat-each=10 扩 dayDrag/weekView 账号到 10 轮。未发现 design/assets 错误。


【用量】请求 93 次；输入 247,114，命中缓存 22,911,616，输出 119,174，合计 23,277,904 token

乙：
DSH 报告


已提交 `4cf1330`、`b0e3899`。

改：docs/01、02、04、07；shared/logic/{notifyText,reminders}.ts；shared/schemas/notify.ts；src/modules/settings/{NotifyEditSheet,NotifyWriteShared}.tsx；worker/services/prefs.ts；以及相关单元、worker、e2e 测试。

命令结果：`npm run check` 通过（53 文件 871 项）；`npm run test:worker` 通过（33 文件 594 项）；e2e `prefs.spec.ts`、`layout.spec.ts`（安卓、苹果，`--trace off`）86 项通过。

测试位置：
- 1、2、3、5、6、8：`shared/logic/notifyText.test.ts`、`shared/logic/reminders.test.ts`、`worker/jobs/reminders.test.ts`（发送走真定时程序）
- 4：`worker/prefs.test.ts`
- 7：`notifyText.test.ts`、`tests/e2e/prefs.spec.ts`
- 界面插到光标、示例换行、删掉、存好刷新：`prefs.spec.ts`；320 宽 125% 不重叠：`layout.spec.ts`

改坏试验：①不补 `{备注}`、②不写 `noNote`、③无备注留换行，分别使单元与定时测试失败；均已还原并复测通过。

没把握的、自己定的：无。


【用量】请求 81 次；输入 172,381，命中缓存 15,698,688，输出 96,275，合计 15,967,344 token


