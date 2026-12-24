# 任务 0-10 返工（第 1 轮）

你是执行工程师。0-10 的代码已经在当前分支上，审查发现下面几处要修。只修这些，不顺手改别的。全程用中文写注释和报告。计划已经批准，不用再等确认。

## 环境

- 一次性的云端机器，依赖和浏览器已装好。不部署，不推送。在当前分支提交，提交说明写 `[0-10] …`，**里面不要写「[派发DSH]」**。
- 先读 `AGENTS.md` 和 `docs/02-设计规范.md` 第 8.2 节。原来的任务可以用 `git show HEAD~2:.github/dsh/task.md` 看（如果不对，用 `git log -- .github/dsh/task.md` 找上一版），里面的规定仍然有效，除非下面写了例外。
- 不能改：`docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`、`src/design/assets/`、`src/design/tokens.css`、`worker/`、`migrations/`、`shared/`。不加依赖，不删文件，不加 `skip`，不放宽断言，不加长等待时间。

## 一、要修的代码

1. **「没有权限」页套了两层外框。** `src/App.tsx` 把 `RequireAdmin` 放在 `PlainLayout` 里面，而 `ForbiddenView` 自己就是整页，所以普通用户打开 `/admin`、`/admin/users` 时有两个 `<main>`，卡片比 `/design` 的窄 40px、低 24px，整页还多出 56px 能滚。改成先检查身份，再进 `PlainLayout`（`RequireAdmin` 做成包在外面的路由，写法和 `RequireAuth` 一致）。改完后三个网址的「没有权限」页要一模一样。
2. **网址末尾有斜杠时没有底部导航。** `/me/`、`/calendar/` 能打开，但导航栏不见了，因为 `pageByPath` 按字面比较。让它和路由的匹配规则一致（忽略末尾斜杠和大小写），当前导航项的 `aria-current`、「点当前按钮回到顶部、不加历史记录」、返回按钮用的来源路径也要一起对。
3. **账号与安全页断网时，标题上面多留了一次刘海。** 断网条自己已经留了 `safe-area-inset-top`。`AccountSettingsPage.tsx` 断网时上边距只留 `1.5rem`，和 `src/app/layouts.tsx` 的做法一样。这一页**只许改这个上边距**，其他不动。

## 二、要修的旧测试

`tests/e2e/step0-06-supplement.spec.ts`「随机操作 40 步」里 `action === 'pick'` 那一段：先 `count()` 数当前月有几天，再点第 N 个。翻页动画正好在中间结束时，会从 31 天的月换到 30 天的月，第 31 天永远等不到，测试超时。GitHub 上已经失败过一次。

把「找当前月、数、选、点」放进**同一次** `dialog.evaluate` 里做完，随机数在外面先取好传进去。上面 `quick` 那一段也是先数再点，同样处理，`actionInfo` 照旧记录。步数、种子、最后的一致性断言都不变。

验证：在旧写法的「数」和「点」之间临时加 350 毫秒，确认会失败；新写法在取随机数之后、`evaluate` 之前加同样的 350 毫秒，确认能过；然后把临时等待删掉。

## 三、要补的测试

现在代码是对的，但改坏了测试抓不到。写进 `tests/e2e/layout.spec.ts`，两个浏览器都跑：

1. 直接打开 `/settings/push`，点返回到「提醒」，再按浏览器后退，**不能**回到「微信推送」。前面先打开一个别的页面垫一层历史，才有得退。
2. 在「我的」页往下滚一段（用矮屏幕），点进一个大类：新页面 `scrollY` 是 0。新页面本身要够高、能滚，不然改坏了也测不出来：用足够矮的屏幕高度，并断言它确实能滚。
3. 接着按浏览器后退回到「我的」：没有被强行滚到顶部，回到原来的位置附近。
4. 今天页的日期：手机时区设成洛杉矶，用 Playwright 的 `page.clock` 把时间定在北京零点前一点，页面显示前一天的日期；把时间拨过北京零点，触发一次切回前台，日期变成后一天。选的时刻要让洛杉矶日期和北京日期不同，这样改成本地时区也能抓到。
5. 普通用户打开 `/admin`、`/admin/users`、`/design`：都只有一个 `<main>`，「没有权限」卡片的位置和大小三页相同，390×844 下没有多余的上下滚动。
6. `/me/`、`/calendar/` 有底部导航，`aria-current` 正确。
7. 账号与安全页断网时，标题上面的空隙和「我的」页断网时一样（比较断网条底部到标题顶部的距离）。Playwright 里刘海是 0，所以再检查 `<main>` 的行内 `padding-top` 不含 `safe-area-inset-top`。

**改坏试验**，逐条改坏、确认有测试失败、再还原，结果写进报告：①直接打开时返回改成新增历史；②去掉 `ScrollManager`；③`ScrollManager` 在后退时也滚到顶；④今天页改用本地时区；⑤今天页去掉切回前台的更新；⑥把 `RequireAdmin` 放回 `PlainLayout` 里面；⑦`pageByPath` 改回按字面比较。

## 四、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/layout.spec.ts tests/e2e/auth.spec.ts tests/e2e/auth-states.spec.ts tests/e2e/account-recovery-webkit.spec.ts tests/e2e/account-recovery-chromium.spec.ts
npm run e2e -- tests/e2e/step0-06-supplement.spec.ts
npm run e2e -- tests/e2e/step0-06-supplement.spec.ts -g "随机操作 40 步" --repeat-each=3
```

不要跑全套 e2e。同一个问题改 2 轮还不行，停下来写进报告。

## 五、报告格式

1. 改了哪些文件，各一句话
2. 每条命令的结果：通过、失败、跳过各几个
3. 改坏试验 7 条，各自是哪条测试抓到的
4. 第二节那个旧测试，加 350 毫秒后新旧写法的结果
5. 没做完、没把握的。没有就写「无」
