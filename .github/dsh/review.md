# 检查任务：输入法收键盘、同一台手机上绑 ClawBot

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 40 分钟，32 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境，不要连微信的真接口。报告会公开：不写真实姓名、网址、密钥。

只看 `git diff 06f7104 6fb4b5c`，不看 `.github/`。任务在 `.github/dsh/task.md`。

1. **点弹窗空白收键盘**（`BottomSheet.tsx`，全部弹窗共用，最怕连累别处）：点按钮、选项、开关、滚轮、日期、另一个输入框，都是一次点中，键盘不先收再弹；滑动、滚动、选文字、长按不算点；不会顺带关弹窗、不会触发「要不要放弃」；弹窗里再开弹窗时也对；鼠标、触摸、键盘操作都对；读屏和焦点圈住弹窗的行为没坏。
2. **「完成」键**（`Input.tsx`，全部单行框共用）：拼音没选字按回车不收、不丢字；选完再按才收。登录、恢复、SendKey、自定义文字这些框的行为和 06f7104 一样，没有多收或少提交。加日程、改日程、加分类、改分类都有效，不保存、不改内容。
3. **绑定**：任务第三节第 2 条逐条对。自己写假微信：没消息等满才回空结果和新进度；进度为空时只给请求开始以后的消息。试：后台点同意、后台说话；浏览器冻住请求再回来；断网再连；过期；离开页面；连点返回再进；两次结果同时回来。有没有一次绑定写两遍、退出后还在发请求、后台一直发个没完（最多到什么时候停）。
4. 38 秒的等待会不会影响别的接口、定时程序，或者让 Cloudflare 那边先断（免费版对外请求没有时间上限，但手机端和服务器两头谁先超时要对）。`getUpdates` 别处的等待时间没变。
5. 旧测试有没有变松（`push.spec.ts` 原来的「切到后台就停」改成了接着查，看改得对不对）；`npm run check`、`npm run test:worker`、`npm run e2e -- tests/e2e/push.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/categories.spec.ts --trace off` 过不过。

## 报告（不超过 400 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


1. 改的文件：
- 输入法：`src/components/ui/Input.tsx`、`BottomSheet.tsx`、`src/modules/categories/CategorySheet.tsx`
- ClawBot：`src/modules/push/ClawbotBindPage.tsx`、`src/lib/api.ts`、`shared/schemas/push.ts`、`worker/services/push/clawbot.ts`、`worker/routes/push.ts`
- 测试：`tests/e2e/calendar-edit.spec.ts`、`categories.spec.ts`、`push.spec.ts`、`worker/push.test.ts`
已分两次提交：`[修] 输入法完成键和点弹窗空白处收键盘`、`[修] 绑定页后台继续查并等满微信收消息时间`。

2. 最终命令结果：
- `npm run build`：通过
- `npm run check`：通过，47 个测试文件、819 条全过；eslint 0 错（3 条原有警告）
- `npm run test:worker`：通过，30 个文件、511 条全过
- `npm run e2e -- push.spec.ts categories.spec.ts --trace off`：158 过、0 不过、0 跳过
- `npm run e2e -- calendar-edit.spec.ts sheet-tap-through.spec.ts auth.spec.ts --trace off`：91 过、0 不过、3 跳过（原有跳过）

3. 对应测试：
- 完成键、拼音 `isComposing`/`keyCode 229`、点空白、滑动不收回、一次点中选项/保存、多行备注：calendar-edit 测试 1 与 categories「名字校验」
- 后台续查、一确认立刻收、等满 38 秒存新进度、请求被掐不算失败、两结果只处理一次、离开停：push 新增 ①～⑤
- 服务端 38 秒、check 12 秒、停了轮询 12 秒、空进度保存/超时保留旧进度：worker/push.test.ts

4. 改坏试验：①去掉拼音判断→calendar-edit 测试 1 失败；②后台就停→push ①失败；③等待改回 12 秒→worker 等待测试失败；④空结果不存新进度→push ②失败；均已还原。

5. 旧测试改动：push 原「切到后台就停」改为「也接着查」并断言后台请求增加；worker 原「12 秒」测试改为 check/停了轮询 12 秒、hello 38 秒并校验不会提前结束；categories 路由通配扩到计数 PATCH。均只增强/按新需求调整，没有删断言。

6. 若微信真不补给之前的话：两次请求之间（含 1 秒间隔）、断网/页面被冻结期间、或请求刚发出就被掐掉时说的话仍可能漏。

7. 未连真微信，按假微信验证；自定客户端超时 45 秒、停止轮询 12 秒常量；并发写入由前端只处理一次、服务端沿用单行 upsert。


