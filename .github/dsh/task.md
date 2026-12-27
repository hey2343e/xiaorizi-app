# 任务：打包前，退出登录的测试不靠别的测试先跑

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[打包] …`，不要写「[派发DSH]」「[派发检查]」。
- 总时间 25 分钟，20 分钟时停手写报告。仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、毛病

Chromium 的测试服务器一开始没有管理员，登录页问过 `/api/setup/status` 就跳去 `/setup`。`festival.spec.ts` 约 1540 行「加载失败页面照常用；…」退出登录后等 `/login`，只有碰巧 `auth.spec.ts` 先建好管理员、或者碰巧赶在跳走之前看到，才会过。自动检查现在分三份跑，这一份里没有 `auth.spec.ts`，就红了。

## 三、只能改

`tests/e2e/` 里 `festival.spec.ts` 和查出来同样毛病的文件；`agenda.spec.ts`、`prefs.spec.ts`、`today.spec.ts` 除外（另一份任务在改），它们有毛病就写进报告。别的都不能改。不加依赖，不删文件。

## 四、要做的

1. `festival.spec.ts` 那条照别的测试的写法（比如 `push.spec.ts` 约 96 行）挡住 `/api/setup/status`，返回不用设置。断言、时间都不变。
2. 把所有会走到登录页的测试查一遍：在「服务器还没有管理员」和「已经有管理员」两种情况下都要能过。查法：Chromium 单独跑每份有退出登录或没登录的测试文件（不和 `auth.spec.ts` 一起）。`auth.spec.ts`、`account-recovery-*` 本来就要从没有管理员开始，不动。
3. 同一份文件里的测试，也不能靠前一条先跑。

## 五、最后跑

```
npm run check
npm run e2e -- tests/e2e/festival.spec.ts --project=android-chromium --trace off
npm run e2e -- tests/e2e/festival.spec.ts --project=android-chromium -g "加载失败页面照常用" --repeat-each=3 --trace off
```

再加第四节第 2 点里单独跑的那些。

## 六、报告（不超过 300 字）

改了哪几条；查了哪些文件、各过几个；`agenda`、`prefs`、`today` 里有没有同样的毛病；没把握的，没有就写「无」。
