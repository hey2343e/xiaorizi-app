# 任务 新包收尾 3：两条红的测试（只改测试）

你是执行工程师，一次做完这一个任务。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连线上环境。直接提交，说明写 `[修正] …`，不要写「[派发DSH]」「[派发检查]」。跑浏览器测试时带上 `PLAYWRIGHT_BROWSERS_PATH=.playwright`。
- 总时间 40 分钟，33 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥。

## 二、只能改
`tests/e2e/calendar.spec.ts`、`tests/e2e/csp.spec.ts`。产品代码一个字不动，别的人正在检查它；查出是产品代码的毛病就写进报告。

## 三、要改的
普通日历上多了小花，日历页会去取 `/api/period`（`src/modules/period/flowerMarks.ts`）。这两条测试用假接口，没有准备这一个，请求打到真服务器，控制台多一行报错就红了，安卓和苹果都红：
1. `calendar.spec.ts` 约 788 行「主包里没有农历代码，首页先显示出来再加载…」：`/api/period` 回 401。
2. `csp.spec.ts` 约 349 行「打包后的页面正常显示、图片加载出来，没有 CSP 违规和报错」：`/api/period` 回 404。

先跑一次确认多出来的报错就是 `/api/period` 这一个请求（把出错的地址打出来看），再给这两份测试的假账号补上一个正常的空回应，格式照 `periodApi.ts` 里 `PeriodListResult` 的样子。如果还有别的请求也报错，写进报告，不要一起盖住。**不许**把 401、404 或某个地址从报错检查里排除掉，原来的判断一条不少。

`csp.spec.ts` 里别的测试也用同一套假接口，会进日历页的一起受益就行，不用另外加。顺便看一眼 `tests/e2e/` 里还有没有别的测试「进日历页、用假账号、又检查控制台报错」，有同样毛病的列在报告里，不改。

## 四、最后跑
```
npm run check
npx playwright test tests/e2e/calendar.spec.ts tests/e2e/csp.spec.ts --trace off
npx playwright test tests/e2e/calendar.spec.ts:788 tests/e2e/csp.spec.ts:349 --repeat-each=5 --trace off
```
安卓和苹果都要跑。红的只重跑红的。

## 五、报告（不超过 300 字）
多出来的报错是哪个地址；改了哪里；命令结果；没把握的、自己定的，没有就写「无」。
