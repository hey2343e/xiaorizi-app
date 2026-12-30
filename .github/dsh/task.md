# 任务 新包收尾 1：备注两处会丢字，和几条红的测试

你是执行工程师，一次做完这一个任务。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连线上环境。直接提交，说明写 `[修正] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 75 分钟，65 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥，例子里的日期都编。
- 先读：`AGENTS.md`、`docs/02` 第 10.1 节、`src/modules/period/` 里的 `NoteField.tsx`、`noteController.ts`、`DayLogForm.tsx`、`Symptoms.tsx`、`Stepper.tsx`、`stepperHold.ts`、取数的 `periodStore`，和它们的测试。

## 二、只能改
上面这几个文件（`periodStore` 只在第 2 条确实需要时，写明为什么）、它们的测试、`tests/e2e/period-log.spec.ts`、`src/design/showcase/PeriodLogSection.tsx`；第五节点名的几份测试（那里只改测试，不改产品代码）。花期月历的页面另一个人正在写，别碰日历的文件。不动 `shared/`、`worker/`、`src/design/assets/`，不加依赖。

## 三、必须修（检查的人实测出来的）
1. 打完字不到 600 毫秒就切到后台或关掉页面，这几个字没存（切后台 50 毫秒内提交 0 次，`pagehide` 时也是）。改成 `visibilitychange` 变成隐藏和 `pagehide` 时马上存，只存一次；关页面时请求也要送得出去（看 `src/lib/api.ts` 和偏好现在怎么做的，照同样办法）。
2. 正打着字时断网：600 毫秒的计时到点把草稿当成存过了，接着没存上、变回旧的，打的字就没了。改成：没存上时打的字一直留在框里，写「没存上」，联网后再存；外面的旧值不能盖掉没存上的草稿。换到另一天时，草稿跟着原来那一天，不能存到新的一天。

## 四、顺带
3. 同一页放两份 `DayLogForm` 时读屏名字全一样（「流量」「备注」「心情」）。不用外面传 `label` 就分得开，带上日期。
4. 症状删掉以后，提示「删掉了 · 撤销」，5 秒内能撤销，撤销后原来那天的勾也回来。删掉以后又加同名的，不能出现两个。
5. `Stepper` 按住连着变时失去焦点要停下存一次：现在把 `onBlur` 改坏，没有一条测试发现。补一条。

## 五、几条红的测试（只改测试；要是查出来是产品代码的毛病，写进报告，别改）
6. `tests/e2e/layout.spec.ts:276`：「我的」页多了「花期」一行，4 行变 5 行，照实际改，并写死这 5 行的名字和顺序。
7. `tests/e2e/layout.spec.ts:330`（苹果，便利贴键盘拨 5 次掉下来）：自动检查里红过一次，加「花期」以前是绿的。先查清是便利贴变高了还是偶尔慢，写明原因再改。
8. `tests/e2e/page-flip.spec.ts:1234`：等的是老翻法的动画，却没有先关掉 webgl2。补上 `disableWebgl2`，再看 817、961 附近还有没有同样漏了的，一起补。原来的判断一条不许少。
9. `tests/e2e/page-flip.spec.ts:2060`：连翻三页以后图还没拍好就开始拖，那一次按设计用复印件。在开始拖以前加 `await waitPaperIdle(page)`。
10. `worker/push.test.ts:3585` 那条在自动检查的机器上两次超过 5 秒。先看慢在哪；能拆就拆成几条，不能拆只给这一条加长时间。
第 6 到 9 条改完各用 `--repeat-each=3` 跑一遍，都要绿。

## 六、第三、四节的测试
第 1、2、4 条各有单元测试和 e2e（安卓和苹果），看的是「服务器收到了什么、哪一天的、几次」，不只看屏幕。改坏试验：① 去掉 `pagehide` 和隐藏时的存；② 没存上时用旧值盖掉草稿；③ 去掉 `Stepper` 的 `onBlur`；各要有测试失败，再还原。

## 七、最后跑
```
npm run check
npx vitest run --config vitest.worker.config.ts worker/push.test.ts
npx playwright test tests/e2e/period-log.spec.ts tests/e2e/period-settings.spec.ts tests/e2e/layout.spec.ts tests/e2e/page-flip.spec.ts --trace off
```
红的只重跑红的。

## 八、报告（不超过 400 字）
改了哪些文件；命令结果；测试在哪；改坏试验；没把握的、自己定的，没有就写「无」。
