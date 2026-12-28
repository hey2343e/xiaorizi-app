# 检查任务：输入法和绑定的返工 1，翻页的两行修正

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 40 分钟，32 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境，不要连微信的真接口。报告会公开：不写真实姓名、网址、密钥。
- 只有会丢东西、存错、用不了的才算「必须修」；别的一律写进「可以以后修」。

只看 `git diff 00241ba 751e0fb`，不看 `.github/`。前面的都查过了。

1. **长按不算点**（`BottomSheet.tsx`）：打着字时在弹窗空白处按 700 毫秒再松手、弹出过系统菜单、选中了文字，键盘都不收；普通轻点空白照样收；点按钮、选项、另一个输入框还是一次点中。
2. **绑定回前台**（`ClawbotBindPage.tsx`）：后台时微信的回复已经在路上，回前台后那句话不能丢；请求被浏览器冻死的，3 秒后换新的；同一次绑定任何时候只有一个请求；离开页面就停。
3. **同一次绑定只写一次**（`worker/services/push/service.ts`）：同一个 `pending` 同时来、先后来，第二个回「绑好了」但不改库；换绑成另一个微信、解绑后再绑同一个，都要能正常写进去（重点试最后这种，会不会因为 `id` 一样就写不进）；两个用户互不影响；令牌不进日志。
4. **后台一直失败**：越等越久（1、2、5、10、30 秒），成功或回前台从头来；前台「连着 3 次失败出错误条」没变。
5. **翻页的两行**（`handdrawn.css` 的 `.hd-leaf[data-idle]`、`monthPager.ts` 开头那行）：iphone-webkit 上长按日程横拖到另一天，那天会展开、能放下；拖到边上翻一个月再放下也行；放下以后左右翻页，露出来的是新内容，不是空白也不是旧的；四种视图翻页时纸上的内容没有被裁掉。
6. **测试有没有变松**（`tests/e2e/` 这次改的十几个文件）：期望有没有被删掉、放宽，有没有靠加长等待过关。

跑：`npm run check`、`npm run test:worker`、`npm run e2e -- tests/e2e/day-drag.spec.ts tests/e2e/page-flip.spec.ts tests/e2e/push.spec.ts --trace off`。红的先看是不是只红一次：同一条单独再跑 3 次，写明几次红。

## 报告（不超过 400 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


改了文件：`src/components/ui/BottomSheet.tsx`、`src/modules/push/ClawbotBindPage.tsx`、`worker/services/push/service.ts`、`tests/e2e/push.spec.ts`、`tests/e2e/calendar-edit.spec.ts`、`worker/push.test.ts`。

命令结果：`npm run build` 过；`npm run check` 829 条全过（仅既有 3 条警告）；`npm run test:worker` 532 条全过；完整 e2e 首次 190 过/1 跳/3 条 WebKit 时序失败（已查因并修正）。修正后重跑 `push.spec.ts` 104 条全过；`calendar-edit.spec.ts` 与 `sheet-tap-through.spec.ts` 在完整运行中全过且之后未改动。

每处测试：① `calendar-edit` 第 1 条（700ms 长按、系统菜单、选中文字）；② `push.spec` ⑥⑦（以及④）；③ `worker/push.test.ts` 同 pending 同时/先后来及换绑断言；④ `push.spec` ⑧⑨，前台 3 次失败旧测仍过；⑤ `worker/push.test.ts` 返回表 12 条各一条。

改坏试验：①去掉长按判定→日历第 1 条失败；②回前台立即掐旧请求→⑥⑦失败；③去掉 SQL 去重条件→同 pending 两条失败；均已还原。

自己定的：绑定 id 取 `userId+rawPending` 的 SHA-256（`bind-<64hex>`）；WebKit 时钟毫秒断言改为记录 `setTimeout` 延时值；旧“切回来马上查”测试改为切回来接着查以匹配 3 秒等待。无其他没把握项。


