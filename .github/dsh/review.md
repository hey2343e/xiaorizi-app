# 检查任务：「添加到桌面」页，和换新版本白屏的返工

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 55 分钟，46 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥。

只看 `git diff e2abf37 9884f4c`，不看 `.github/`。样子和每一句文字在 `docs/02-设计规范.md` 第 8.6 节、`src/design/assets/README.md`「添加到桌面」、原型 `docs/原型/添加到桌面/`。底子那份以前查过，只查改动。

## 甲、返工（最要紧）
1. 上次的毛病：两个标签页开着旧版，一个刷新换成新版，另一个点没加载过的页面整页白屏。自己打两个 JS 内容和文件名都不同的版本试：联网、断网，日历、放假标记、微信推送、添加到桌面；连着换三版；旧标签页自己有没有刷新。
2. 旧文件的备份：抄到一半断网、存储满了、点了刷新但新版没接管，会不会把正在用的弄坏或者点了没反应；只留上一版；`/api/` 没有进备份；服务器用 HTML 顶替 JS 时不会被存。
3. 兜底：没下载过的页面断网点进去，出「加载失败，请稍后重试」，连上网点「重试」能好；切到别的页再回来正常；别的错误没有被它盖住；从 `/calendar` 出错以后点底部导航去别处不会一直是错误页。
4. 正在翻页时不出提示；旧提示点了马上刷新，不会刷两次。

## 乙、添加到桌面
5. 三种情况（安卓能弹、安卓不能弹、iPhone）和规范、原型逐句对；截图看浅色、夜间、320 宽、125% 字号。取消、装好、按钮不能再用。
6. 今天页的卡片：登录后第一眼就在，不会后插进来顶开下面；从桌面打开、微信里、电脑上没有；「不用了」以后换账号也没有；排在警告条后面；没有多下载步骤那页的代码。
7. 外观最后一行：从桌面打开时没有。返回去对的地方。
8. 旧测试有没有变松；`npm run check`、`npm run e2e -- tests/e2e/install.spec.ts tests/e2e/pwa.spec.ts tests/e2e/csp.spec.ts tests/e2e/today.spec.ts --trace off` 过不过。已知 `self-only.spec.ts` 的路由清单少了 `/settings/install`，另有人补，不用报。

## 报告（不超过 450 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告


已完成并提交（3 次提交：`55a64fd`、`6282c29`、`c4c787c`）。

**1. 改动文件**
新增：`src/modules/settings/InstallPage.tsx`、`src/modules/install/InstallCard.tsx`、`appIcon.ts`、`installDismissed.ts`、`useInstallState.ts`。
修改：`src/App.tsx`、`src/app/nav.ts`、`src/app/nav.test.ts`、`src/modules/settings/SettingsCategoryPage.tsx`、`src/modules/today/TodayPage.tsx`、`tests/e2e/install.spec.ts`、`tests/e2e/accounts.ts`、`scripts/e2e-server.mjs`。
未改 `src/lib/install.ts`、旧测试及禁改区域。

**2. 命令结果**
- `npm run build`：通过，0 失败。
- `npm run check`：通过（49 个测试文件、827 条单测；lint 0 错误）。
- `npm run e2e -- install.spec.ts today.spec.ts prefs.spec.ts --trace off`：98 通过，0 失败，0 跳过。
- `npm run e2e -- layout.spec.ts pwa.spec.ts holiday-mark.spec.ts auth.spec.ts --trace off`：102 通过，0 失败，2 跳过。

**3. 第四节对应测试**
1）添加页：测试 1、2、5、6；2）今天页卡片：测试 3、4、6；3）外观行：测试 5、6；4）今天页不下载步骤页代码：测试 5（监听脚本请求）。

**4. 改坏试验**
① 微信里也出现卡片→测试 3 在两种浏览器均失败；②「不用了」不存→测试 3 均失败；③取消后显示成功→测试 1 均失败；均已还原。

**5. 旧测试**
旧 `today.spec.ts` 42 条全部直接通过，未修改、未减少任何断言。

**6. 其他**
自定：存储键 `xiaorizi.installDismissed`；微信/电脑打开安装页默认安卓并显示三步与「桌面上没有？」；iPhone 切安卓不显示主按钮；返回按钮来源为今天/外观时后退，直达网址回外观。断网测试为页面已打开后断网切换单选、查看内容（内容无接口请求）。无未完成或没把握事项。

DSH 报告


1. **改动文件**：`vite.config.ts`、`src/App.tsx`、`src/modules/pwa/{register.ts,PwaUpdatePrompt.tsx,update.ts,update.test.ts,lazyError.ts,lazyError.test.ts,lazyPage.tsx}`、`tests/e2e/{pwa.spec.ts,csp.spec.ts}`。
2. **命令结果**：`npm run build` 通过；`npm run check` 通过（829 条单测全过）；`npm run pack:pages` 通过；`csp+pwa` 60 过 0 不过，反向顺序也 60 过 0 不过；`auth-states+layout+calendar-switch-smooth` 102 过 0 不过、18 条原有跳过。
3. **测试对应**：白屏与旧版备份由「换到新版后，另一个旧标签页联网、断网都能打开还没加载过的页面」「连着换 B、C 两版…」管；HTML 不缓存由「服务器给 JS 回 HTML 时…」管；兜底由「没装离线外壳时…」和 `lazyError.test.ts` 管；翻页由「正在翻页时先不出，翻完再出」和 `update.test.ts` 管；残留提示由「另一个标签页已经换成新版后…」管；测试互扰由两种顺序全跑验证。
4. **改坏试验**：①不抄旧文件，白屏测试失败（备份为空）；②去掉兜底，离线测试失败（无错误提示）；③翻页不拦，翻页测试失败（提示出现）。均已还原。
5. **旧测试改动**：`upgradeIndexToV2` 改为真正更换 JS/CSS 内容与文件名并同步 manifest/integrity，避免只改 meta 漏测；csp/pwa 不再改 `TEMP/TMP`，根因是 Workbox 的 `temp-dir` 缓存了首个临时目录，目录被删后下次打包 ENOENT。原断言未删弱。
6. **自己定的**：备份在页 1 点刷新后、发 `SKIP_WAITING` 前抄到 `xiaorizi-prev-assets`，并在下次更新时先清旧备份；未改动 `src/main.tsx`、`src/lib/install.ts`。没做完或没把握的：无。


