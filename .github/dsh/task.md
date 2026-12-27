# 任务：打包前，每条测试各用各的账号

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[打包] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 40 分钟，33 分钟时停手写报告。不要跑全套 e2e。仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、毛病

自动检查时红时绿，每次红的都不一样（`agenda.spec.ts` 第 4 条、`calendar-edit.spec.ts` 第 11 条）。原因：`agenda.spec.ts` 和 `calendar-edit.spec.ts` 都用 `prepareEditUser(page, testInfo, 槽位)`，槽位号一样就是同一个账号。两条同时跑时，一条开头的 `resetCalendarData` 把另一条正在用的日程清空了：勾选存不上、改完存不上。

## 三、只能改

`tests/e2e/`、`scripts/e2e-server.mjs`（只加测试账号）。`src/`、`worker/`、`shared/`、`docs/`、`.github/` 不能改。不加依赖，不删文件。

## 四、要做的

1. 把所有 e2e 测试用的账号查一遍，不只这两份：`calendarEditUsers`、`calendarUsers`、`categoryUsers`（`back-key`、`back-key-browser`、`categories`、`today` 都在用）、`festivalUsers`、`prefsUsers`、`regenUsers`、`migrateUsers`、`day-drag` 和微信推送用的，还有直接用 `webkituser` 这类单个账号的。列成一张表：哪份测试、哪几条、用哪个账号。会改数据的，任何两条不同的测试都不能用同一个账号，`--repeat-each=3` 时也不能撞。只读、不改数据的可以共用，写明是哪几条。
2. 撞的就分开：每份测试文件一段自己的账号，不够就在 `e2e-server.mjs` 里加。`calendar-edit` 里 `prepareEditUser` 和 `prepareExtraEditUser` 也不能互相撞；第 43 条里按重复次数换槽位的写法可以一起理顺。
3. 加一道关：以后谁再写撞了，马上报错说清楚是哪两条，不要等到碰巧同时跑才红。做法你定，要可靠、不拖慢，别用会互相抢的临时文件；最好能在 `npm run check` 里就查出来。
4. 测试的断言、时间、`skip` 都不改。

## 五、自己先查

- 先重现：让第 4 条和同一槽位的那条同时跑（`--workers=2`，拖住一边），看到同样的红；改完再跑，绿。
- 故意让两条用同一个账号，看第 3 点那道关报错，再还原。

## 六、最后跑

```
npm run check
npm run e2e -- tests/e2e/agenda.spec.ts tests/e2e/calendar-edit.spec.ts --project=iphone-webkit --trace off
npm run e2e -- tests/e2e/agenda.spec.ts tests/e2e/calendar-edit.spec.ts tests/e2e/today.spec.ts tests/e2e/categories.spec.ts tests/e2e/back-key.spec.ts tests/e2e/day-drag.spec.ts --project=android-chromium --trace off
```

## 七、报告（不超过 600 字）

账号表；改了哪；怎么重现的、改完怎样；那道关怎么做的；每条命令过几个、不过几个；没做完的、没把握的、自己定的，没有就写「无」。
