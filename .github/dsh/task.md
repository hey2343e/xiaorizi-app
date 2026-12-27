# 任务 0-15 第 1 份返工：检查出的几处

你是执行工程师，一次做完这一个任务。计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，依赖和浏览器（Chromium、WebKit）已经装好。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[0-15] …`，不要写「[派发DSH]」「[派发检查]」。每修好一条就提交一次。
- 总时间 40 分钟，33 分钟时停手写报告。不要跑全套 e2e，只跑最后列出的。
- 仓库是公开的：不写任何真实姓名、网址、密钥。工具要直接调用，不要把调用写成文字。

## 二、只能改

`scripts/csp.mjs`、`worker/platform/csp.test.ts`、`tests/e2e/self-only.spec.ts`、`tests/e2e/csp.spec.ts`、`tests/e2e/fixtures/static-server.ts`、`src/main.tsx`（只加第 4 条那一处）。必要时可以新建一个很小的 `src/lib/` 文件放第 4 条。不加依赖，不删文件。

## 三、要修的

每一条都先写出会失败的测试，看到它失败，再修，再看到它通过。

1. **换行是 CRLF 时哈希不对。** 浏览器会先把 CRLF、单独的 CR 换成 LF 再算哈希，`csp.mjs` 是按原样算的，在 Windows 上打包，开头换主题的脚本就会被挡住。先换成 LF 再算。测试要在 Chromium 和 WebKit 里真的打开一份 CRLF 的页面，脚本跑得起来。
2. **`data-src` 被当成了 `src`。** 带 `data-src=`、`xsrc=` 的脚本不算外部脚本，照样要算哈希；只有真的叫 `src` 的才跳过，属性值里写着「 src=」的也不能认错。
3. **以后加了新路由忘了测，测试没红。** 在 `App.tsx` 里直接加一条写死的 `<Route path="…">`，`self-only.spec.ts` 照样是绿的。改成：测试里放一份固定的路由清单（每条写明怎么打开），和从代码里数出来的全部路由比，多一条、少一条都红，并说出是哪条。写成变量的、嵌套的、`index` 的也都要数得到；数不出来的写法就红，不要悄悄漏掉。
4. **zod 每次打开页面都试一次 `Function('')`，被挡住一次。** 不影响用，但测试只好把它关掉才能过。改成网页一启动就用 zod 官方的开关关掉这个探测（`z.config({ jitless: true })`，要在第一次校验以前跑到），只改网页，服务器不动。然后把 `csp.spec.ts` 里专门关它的那几行删掉，全程一次 `securitypolicyviolation` 都不能有。看一下打包后的体积变了多少，写进报告。
5. **`csp.spec.ts` 同时开 4 个工人时会撞 Vite 的锁，红一条。** 改成怎么开都不撞：每个工人用自己的缓存文件夹和输出文件夹，或者全场只打包一次、别的等着用。

## 四、自己先查

- 改坏试验：第 1、3、4 条各改坏一次，看测试红，再还原。
- 旧测试的断言、时间、`skip` 不放宽。

## 五、最后跑

```
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/self-only.spec.ts tests/e2e/csp.spec.ts --trace off
npm run e2e -- tests/e2e/csp.spec.ts --workers=4 --repeat-each=3 --trace off
npm run e2e -- tests/e2e/auth.spec.ts tests/e2e/prefs.spec.ts --trace off
```

## 六、报告（不超过 500 字）

每条：改了哪、哪条测试管着；改坏试验的结果；每条命令过几个、不过几个；没做完的、没把握的、自己定的。
