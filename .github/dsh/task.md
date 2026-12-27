# 任务：日视图、周视图收尾的几处小修

你是执行工程师，一次做完这一个小任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-07] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 50 分钟，42 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、只能改
`src/modules/calendar/WeekStrip.tsx`、`src/design/showcase/ComponentsSection.tsx`（只改一个名字）、`tests/e2e/day-view.spec.ts`、`tests/e2e/week-view.spec.ts`、`worker/jobs/reminders.prefilter.test.ts`。别的都不能改，不加依赖，不删文件。先读 `AGENTS.md`（第 2、3 节不适用）。

## 三、做什么
1. **补一条 e2e**（`day-view.spec.ts`，两个浏览器）：「外观 → 日视图换天」是「按钮」时，用鼠标横拖一下画布，松手后马上（不等）点「后一天」，日期要换；再拖一次马上点日期条上的另一天，也要换；拖到箭头上才松手，不换天。只用鼠标，不用模拟触摸快速横甩（浏览器自己会丢点击）。改坏试验：把 `src/design/assets/dayTimeline.ts` 临时换成 `git show 45eadc0:src/design/assets/dayTimeline.ts`，这条要失败，再还原。
2. `WeekStrip.tsx`：一周里有两段放假时，像 `MonthPage.tsx` 一样用 `holidaySegments` 分开画荧光笔，不能连成一段；加一条单元测试或 e2e。
3. `WeekStrip.tsx`：周视图没有「选中」，日期按钮不要写 `aria-pressed`；日视图照旧有。在 `week-view.spec.ts` 加断言。
4. `/design` 页里还叫「换月效果」的那处改成「翻页效果」。
5. `reminders.prefilter.test.ts` 补固定场景，期望写死：12 月 1 日「放假安排更新」开着、关着；洛杉矶 11 月拨回去那天（2027-11-07），两遍的钟点只发第一遍；单独提醒提前 0 分钟、1440 分钟，全天的 -1439；截止提前 2、3、7 天。**发现产品代码算得不对，不要改，写进报告。**

## 四、最后跑
```
npm run check
npm run test:worker
npm run e2e -- tests/e2e/day-view.spec.ts tests/e2e/week-view.spec.ts --trace off
```

## 五、报告（不超过 400 字）
每条怎么做的、哪条测试管着；每条命令过几个、不过几个；改坏试验；没做完、没把握、自己定的，没有就写「无」。
