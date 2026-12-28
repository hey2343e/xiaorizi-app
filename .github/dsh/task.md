# 任务：翻页跟手合进来以后，把测试跟上

你是执行工程师，一次做完这一个小任务。计划已经批准，不用再等确认。全程用中文写注释和报告。总时间 60 分钟，50 分钟时停手写报告。

## 环境
一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。直接在当前分支提交，说明写 `[测试] …`，不要写「[派发DSH]」「[派发检查]」。不要跑全套 e2e。工具要直接调用。仓库是公开的：不写真实姓名、网址、密钥。

## 起因
`src/design/assets/monthPager.ts`、`dayTimeline.ts` 换成了跟手的写法：停下来以后，会先把下次要翻的纸做好藏着（`.hd-leaf[data-idle]`），测试按旧选择器会多数到。规范在 `docs/02-设计规范.md` 第 7.3 节，接法在 `src/design/assets/README.md`。

## 只能改
`tests/e2e/`（只改下面说的）。`src/`、`worker/`、`shared/` 一个字都不能改；发现是产品的毛病就写进报告，不要绕开。不加依赖，不删文件。

## 做什么
1. 把 `.github/dsh/翻页测试.diff` 用到 `tests/e2e/`（`git apply --3way`），逐处看过：只换选择器，断言和期望一条不少。用不上的地方照同样意思手改。
2. `self-only.spec.ts` 的固定路由清单加上 `/settings/install`，并照清单里别的路由一样真的打开检查。
3. 别的 e2e 里还有没有会数到藏着的纸的写法（`.hd-cell`、`.hd-page`、按文字找日期、数笔画），有就改成从 `.hd-page[data-at]` 往下找。
4. 新加一条：在月视图按住往左、往右各慢慢拖 20、60、120 像素，纸边和手指走的距离相差不超过 10 像素；拖一点就松手会弹回，日期没有变；停下来以后藏着的纸读屏读不到、点不到、按 Tab 到不了。
5. 藏着的纸做好以后，日程改了、放假笔迹换了、换了主题、过了零点，再翻时看到的是新的。每种各一条。不对就写进报告，那是产品的毛病。

## 最后跑（两个浏览器）
```
npm run check
npm run e2e -- tests/e2e/page-flip.spec.ts tests/e2e/day-view.spec.ts tests/e2e/week-view.spec.ts tests/e2e/datetime-pickers.spec.ts --trace off
npm run e2e -- tests/e2e/step0-06-supplement.spec.ts tests/e2e/self-only.spec.ts tests/e2e/day-drag.spec.ts tests/e2e/holiday-mark.spec.ts tests/e2e/calendar.spec.ts tests/e2e/calendar-switch-smooth.spec.ts --trace off
```
时过时不过的先查原因，不要只重跑，也不要加长等待。

## 报告（不超过 500 字）
改了哪些测试文件、每处为什么没有变弱；命令结果；第 4、5 条结果；产品的毛病（怎么做 → 看到什么 → 应该是什么）；没把握的。
