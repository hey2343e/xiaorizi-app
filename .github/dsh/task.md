# 任务：拆掉一层绕过去的包装，改一条测试

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连微信的真接口。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」。总时间 35 分钟。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。
- 只能改：`src/modules/calendar/dayOpen.ts`（删）、`MonthView.tsx`、`src/modules/calendar/` 里碰到它的测试、`tests/e2e/step0-06-supplement.spec.ts`、`tests/e2e/day-drag.spec.ts`、`tests/e2e/calendar-edit.spec.ts`。`src/design/assets/` 不动。旧测试不能变弱。

1. **拆包装**：`src/design/assets/dayOpen.ts` 已经在新按下时清掉 350 毫秒的屏蔽，`src/modules/calendar/dayOpen.ts` 那层包装不要了：删掉，`MonthView.tsx` 换回直接用 `../../design/assets/dayOpen`。补一条测试（安卓用真的触摸，苹果用鼠标）：把日程左右、上下拖一下松手，50 毫秒内点那一行，弹窗出来；同一次拖动松手带出来的点击，仍然不算点。把设计文件里清零那一行临时去掉，这条要红，再还原。
2. **补一条测试**：刚打开日历，手指按在今天那格的农历小字上，松手前格子里的字被换掉（数据到了），仍然展开那一天。临时把 `handdrawn.css` 里这次加的「格子里的东西不接点按」去掉，苹果要红，再还原。
3. **`step0-06-supplement.spec.ts` 505 行**：「没滑够」那一下，苹果上 17px 滑 160 毫秒算「轻轻一甩」，本来就该翻（docs/02 第 7.3 节）。改成慢慢挪不到 20px，停 120 毫秒再松手（像 `page-flip.spec.ts` 的 `waitBeforeUp`）；另补一句：同样的距离快甩，会翻。

最后跑：
```
npm run check
npm run e2e -- tests/e2e/day-drag.spec.ts tests/e2e/step0-06-supplement.spec.ts tests/e2e/calendar-edit.spec.ts --trace off
```
安卓、苹果都跑；苹果 day-drag 第 11 条另外连跑 10 次。红的只重跑红的，写明红了几次和原因。

报告不超过 250 字：每条怎么改的、测试在哪；命令结果；没把握的，没有就写「无」。
