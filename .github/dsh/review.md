# 检查任务：补打卡先藏起「自己挣」，只留「坚持送」

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时脚本做完会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 25 分钟，20 分钟时开始写报告。没查完的写「没查」；没有实际跑过的，写明「只看了代码」。命令输出先截短再看。
- 不要部署，不要推送。报告会公开：不写真实姓名、网址。
- 还能领到卡、以前的卡或设置丢了、该送没送、多送，算「必须修」；别的写进「可以以后修」。

看 `git diff origin/main 6a9805b`（不看 `.github/`；没有 origin/main 就用 0120e48）。要求全文在 `.github/dsh/task.md`，规则在 `docs/02` 第 9.10 节、`docs/07` 第 4 节。

1. 关着时：直接调领卡的接口、旧页面（没刷新的）点「做完了」，都领不到，提示说得通，页面不坏。
2. 界面上哪里都没有「自己写一件事」「做完了」「不送」：设置弹窗、学习页、习惯管理、第一次打开补打卡时。去掉以后没有空洞、多余的分隔线、说不通的话。
3. 以前存的「不送」：服务器和界面都当 7 天，连着打满 7 天真的送到；没有一开就补送一堆；以前存 14、21、30 的不变。
4. 存过「那件事」的人，改「能补多久」「多少天送」后，库里那件事还在。
5. 以前领的卡照样能用、能还；一天补几次、取消，张数都对。
6. 开关只有一处；开着时（测试里）原来 C1 到 C15 一条没少、没变松。
7. 只改了允许改的文件；挑两处改坏试测试管不管得住。

跑：`npm run check`；`npm run test:worker`；`npx playwright test tests/e2e/makeup.spec.ts --trace off`。红的只重跑红的。

## 报告（不超过 400 字）

第一行写：通过 / 不通过。然后：必须修（怎么做 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告





【换了备用】

改动：`shared/schemas/makeup.ts` 新增 `MAKEUP_TASK_OPEN=false`，并把旧「不送」读成 7 天；`effects.ts`、`Makeup.tsx`、`MakeupSheet.tsx`、`makeupLogic.ts`、`habitsStore.ts` 隐藏「自己挣」和「不送」；`worker/services/makeup.ts` 关闭领卡时返回 400「现在先靠坚持打卡送卡」；`habits.ts` 按 7 天送卡；相关测试与 e2e 同步更新。表、迁移、docs 未动。

命令：`npm run check` 通过（72 文件、1233 测试）；`npm run test:worker` 通过（42 文件、761 测试）；`PLAYWRIGHT_BROWSERS_PATH=.playwright npx playwright test tests/e2e/makeup.spec.ts tests/e2e/checkin.spec.ts tests/e2e/habits.spec.ts --trace off` 通过（118 测试）。

测试在哪里：新增 `worker/makeupClosed.test.ts`、`src/modules/habits/makeupStoreClosed.test.ts`；更新 `shared/schemas/makeup.test.ts`、`makeupLogic.test.ts`、`tests/e2e/makeup.spec.ts`；C1–C15 仍在 `worker/makeup.test.ts`，测试里把开关打开跑。

改坏试验：①服务器不看开关，关闭测试失败（期望 400 得 200）；②「不送」不当 7 天，单元与 worker 测试失败（期望 7 得 0）；③存设置时清掉那件事，e2e 测试 1 失败；均已还原。

没把握的、自己定的：无。已提交 `6a9805b`。


【用量】请求 75 次；输入 180,066，命中缓存 13,230,720，输出 71,639，合计 13,482,425 token


