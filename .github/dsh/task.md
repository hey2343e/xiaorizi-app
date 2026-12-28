# 任务：翻页跟手，跟上新手感的测试，翻完那一下别再顿

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连微信的真接口。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 80 分钟，70 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。
- 先读：`docs/02-设计规范.md` 第 7.3 节、第 11 节；`src/design/assets/README.md`「月历翻页」；`src/design/assets/monthPager.ts`；`src/modules/calendar/` 里的 `MonthPage.tsx`、`MonthView.tsx`、`TimePage.tsx`、`TimeView.tsx`、`calendarStore.ts`。

## 二、只能改
`src/modules/calendar/`（`deadlineDaily.ts`、加日程弹窗那几个文件除外）、它们的测试、`tests/e2e/page-flip.spec.ts`、必要时 `tests/e2e/calendar-switch-smooth.spec.ts`。`src/design/assets/`、`shared/`、`worker/`、`src/modules/settings/` 不动。样子、动画快慢、接口一样都不变。不加依赖。旧测试不能变弱。

## 三、要做的
1. **测试跟上新手感**（设计 2026-12-28 定稿：手指一按就先把纸画好，起步就掀，松手马上翻完）。照下面这份补丁改 `tests/e2e/page-flip.spec.ts`，已经跑过；打不上就按意思手工改：

```diff
diff --git a/tests/e2e/page-flip.spec.ts b/tests/e2e/page-flip.spec.ts
index 9229953..c07e4d7 100644
--- a/tests/e2e/page-flip.spec.ts
+++ b/tests/e2e/page-flip.spec.ts
@@ -617,10 +617,10 @@ test('翻到一半松手弹回不改日期也不多历史；连滑 4 次停在
   await expect(selected).toHaveAttribute('data-selected', '')
   const historyBefore = await page.evaluate(() => window.history.length)
 
-  // 只拖两成，停一会儿再松手：没滑够，弹回去
+  // 只拖一点点（不到 24px），停一会儿再松手：没滑够，弹回去
   await swipe(page, mainPagesRoot(page), 'left', {
     startFrac: 0.82,
-    endFrac: 0.62,
+    endFrac: 0.78,
     waitBeforeUp: 120,
   })
   await waitSettled(page)
@@ -1087,15 +1087,22 @@ test('翻页跟手：按住往左往右各慢慢拖 20、60、120 像素纸边
     for (const distance of [20, 60, 120]) {
       const info = await holdDrag(page, direction, distance)
       const edge = await activePaperRightEdge(page, info.y)
+      // 起步时纸多走一截，赶到手指底下（docs/02 §7.3）：离纸边多远就多走七成，最多 150px
+      const gap =
+        direction === 'left'
+          ? nowBox.x + nowBox.width - info.startX
+          : info.startX - nowBox.x
+      const lift =
+        Math.min(150, 0.7 * gap) * (1 - Math.exp(-(distance - 3) / 12))
       const expected =
         direction === 'left'
-          ? nowBox.x + nowBox.width - distance
-          : nowBox.x + distance
+          ? nowBox.x + nowBox.width - distance - lift
+          : nowBox.x + distance + lift
       expect(
         Math.abs(edge - expected),
         `${direction === 'left' ? '往左' : '往右'}拖 ${distance}px，纸边在 ${edge.toFixed(1)}，应在 ${expected.toFixed(1)} 附近`,
       ).toBeLessThanOrEqual(10)
-      if (distance < 120) {
+      if (distance < 24) {
         // 拖一点慢慢松手：没滑够，弹回原处，日期不变
         await releaseDrag(page)
         await expect(monthHeading(page)).toHaveText('12月')
```

   另外补两条：手指按下还没挪时，纸已经备好、但看不见，按一下就松开（点日期）照常打开那天，不翻页、不多历史；按住不动一会儿再拖，第一帧就跟着走。
2. **翻完那一下别再顿**：翻完以后组件重画整个月，电脑放慢 4 倍时要 100 到 200 毫秒，紧接着再翻时会顿一下。先量清楚花在哪（React 重画、装三个月的格子、算农历和放假、读本机存的东西、写历史记录……），再改：没变的格子和周不重画、算过的不再算、不急的事挪到翻完以后空闲时做、分几次做。目标：放慢 4 倍时最长的一段任务不超过 50 毫秒；做不到就写清还剩什么。日视图、周视图一样看一遍。
   - 不能因为往后挪，让翻完马上点日期没反应、点到上个月的日子、返回键少一步、日程晚出来或闪一下。
   - 翻得很快（连着 5 下）停在对的那个月，日程、放假标记、今天的圈都对。
   - 登录换人、改字号、换装扮、过零点、别的地方新加日程，记住的旧结果都要作废。
3. 每条都要有先红后绿的测试。第 2 条的测试别靠死的毫秒数：数重画了几个格子、几次农历计算这类不受机器快慢影响的；毫秒只写进报告。

## 四、最后跑
```
npm run check
npm run e2e -- tests/e2e/page-flip.spec.ts tests/e2e/calendar-switch-smooth.spec.ts tests/e2e/day-drag.spec.ts tests/e2e/tops-pull.spec.ts <碰到月、周、日视图的其他 e2e 文件> --trace off
```
安卓、苹果都跑。红的只重跑红的，写明红了几次和原因。

## 五、报告（不超过 400 字）
改了哪些文件；放慢 4 倍时翻完那一下改前改后的毫秒（最长一段、总共，各量 10 次取中位）；命令结果；没把握的、自己定的，没有就写「无」。
