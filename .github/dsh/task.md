# 任务：「翻页」改成翻一本真的书，收尾和测试

你是执行工程师，一次做完这一个小任务。计划已经批准，样子用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[1a-04] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 70 分钟，60 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、先读
`AGENTS.md`（第 2、3 节不适用）；`docs/02-设计规范.md` 第 7.3、11.1、11.2 节；`src/design/assets/README.md`「月历翻页」；`src/design/assets/monthPager.ts`（设计写好的，**不改**）；`src/modules/calendar/` 里用到翻页的地方；`tests/e2e/calendar-switch-smooth.spec.ts`。

## 三、只能改
`tests/e2e/` 里因为新翻页要改的地方；接口对不上时，`src/modules/calendar/` 里调用翻页的那几行。不能改 `src/design/assets/`、`docs/`、`worker/`、`shared/`。别人正在同时写周视图，日历页面能不动就不动。不加依赖，不删文件。

## 四、做什么
1. **修那条测试**：`calendar-switch-smooth.spec.ts`「墨块还在时跳去别的月」靠 `requestAnimationFrame` 判断翻页开始，新翻页松手后用的是 `element.animate`，所以等不到。改成在 `Element.prototype.animate` 第一次被叫到时记下，测完还原；数页数改用 `.hd-page[data-at]`，因为翻的时候里面有复印件。断言不能变松。
2. **补测试**（新建 `tests/e2e/page-flip.spec.ts`，账号照 `tests/e2e/accounts.ts` 的规矩领）：
   - 月视图和日视图选「翻页」时：翻完以后复印件全部清掉，只剩该有的页；翻的过程中点不到复印件，读屏也念不到（复印件不在读屏和 Tab 的顺序里，`id` 不重复）；
   - 翻到一半松手会弹回，日期没变、没有多出历史记录；连着快滑 4 次，停在对的月份；翻的时候按返回键、切换视图、过零点，不留下复印件；
   - 系统设了「减少动态效果」时照 02 第 11 节；选「平移」时一切照旧；
   - 日视图翻完以后停在原来的钟点，不跳回最上面。
3. 两个浏览器都跑。**WebKit 上翻页有毛病的，不要改 `monthPager.ts`，把现象、怎么重现、猜的原因写进报告。**

## 五、最后跑
```
npm run check
npm run e2e -- tests/e2e/page-flip.spec.ts tests/e2e/calendar-switch-smooth.spec.ts tests/e2e/calendar.spec.ts tests/e2e/day-view.spec.ts --trace off
npm run e2e -- tests/e2e/day-drag.spec.ts tests/e2e/prefs.spec.ts tests/e2e/list-style.spec.ts tests/e2e/back-key.spec.ts tests/e2e/festival.spec.ts --trace off
```
时过时不过的先查原因，不要只重跑，也不要加长等待。

## 六、报告（不超过 500 字）
改了什么；每条命令过几个、不过几个；第四节每条由哪条测试管着；改坏试验 2 条（不清复印件、复印件能被读屏念到，用临时改 `monthPager.ts` 的办法，试完还原）；WebKit 上看到的；没做完、没把握、自己定的，没有就写「无」。
