# 任务 1a-07 补：拿掉「转交点击」

你是执行工程师，一次做完这一个小任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-07] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 30 分钟，25 分钟时停手写报告。不要跑全套 e2e。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、为什么
短横线点击范围的样式刚改过：不再往上放大，盖不住最下面那条和「+2」；按在短横线上的手势由 `src/design/assets/topsPull.ts` 自己接完。`TimeView.tsx` 里为此加的绕路代码不需要了。

## 三、只能改
`src/modules/calendar/TimeView.tsx`，和 `tests/e2e/tops-pull.spec.ts`、`week-view.spec.ts`。`src/design/assets/` 不能改。

## 四、做什么
1. 接 `attachTopsPull` 的那个 `useLayoutEffect` 里，拿掉两段：转交点击的（`mode`、`spill`、`onDown`、`onMoveUp`、`onClick`）和 `guard`，连同它们全部的 `addEventListener`、`removeEventListener`。只留 `attachTopsPull`、`topsRef.current = tops` 和清理。注释跟着改对。
2. `attachTopsPull` 必须接在 `attachTimeline` 前面（README 里写了原因），现在就是这个顺序，别弄反。
3. 核对测试管住了这三件，没有就补，期望值写死：日视图最后一条，在它正中间点一下能点开、点勾选框能勾；周视图「+2」在 393 和 320 宽正中间点一下能进日视图；按住短横线拖，画布不跟着滚、不翻页、不改日程。

## 五、最后跑
```
npm run build
npm run check
npm run e2e -- tests/e2e/tops-pull.spec.ts tests/e2e/day-view.spec.ts tests/e2e/week-view.spec.ts --trace off
```
红了先查原因，不要只重跑，也不要加长等待。

## 六、报告（不超过 300 字）
改了哪些文件；每条命令过几个、不过几个；第三条的三件各由哪条测试管着；没把握的，没有就写「无」。
