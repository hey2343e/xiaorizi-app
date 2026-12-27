# 任务：测试里数页数，别把翻书的复印件也数进去

你是执行工程师，一次做完这一个很小的任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

- 一次性的云端机器，依赖和浏览器已经装好。不要部署，不要推送，不要连线上环境。在当前分支上直接提交，提交说明写 `[1a-04] …`，不要写「[派发DSH]」「[派发检查]」。总时间 40 分钟。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。
- **只能改** `tests/e2e/` 里的测试。不加依赖，不删文件，不改产品代码。

## 毛病
「翻页」改成翻书以后，翻的过程中页面里多出 12 条复印件（`.hd-leaf` 里面也有 `.hd-page`，没有 `data-at`）。`day-drag.spec.ts` 第 17 条数 `.hd-cal .hd-page` 要等于 3，翻的时候是 15，只能等翻完那一下才对；机器慢时已经连翻了好几个月，标题变成 4 月，就红了。

## 做什么
1. 第 17 条数页数、找页都改用 `.hd-page[data-at]`，翻第一页的过程中就能对上，马上移开边缘。原来要管的事（翻之前先补上前后两个月、翻的过程不是空的、按返回回到 12 月）一条不少。
2. 把 `tests/e2e/` 里别的数 `.hd-page`、在翻页途中找 `.hd-page` 里面东西的地方都看一遍，会被复印件影响的一起改；不受影响的不动。
3. 不加长时间，不加重跑，断言不放宽。

## 最后跑
```
npm run check
npm run e2e -- tests/e2e/day-drag.spec.ts tests/e2e/calendar.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/year-view.spec.ts tests/e2e/calendar-switch-smooth.spec.ts --trace off
npm run e2e -- tests/e2e/day-drag.spec.ts -g "17\." --repeat-each=3 --workers=1 --trace off
```
（`--repeat-each` 受账号数限制跑不了就写明。）

## 报告（不超过 300 字）
改了哪几处、为什么；看过但没改的；每条命令过几个、不过几个；没把握的，没有就写「无」。
