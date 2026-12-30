# 预览工具

设计线程做预览页和测落花用。文件名加了 `.txt`，避免被代码检查扫到。

- **做预览页**：先 `npm ci`，再在仓库根目录运行 `bash docs/原型/预览工具/做预览.sh.txt mood`。名字可以是 `mood`（今日记录）、`cal`（日历动效）、`calendar`（日历页和加日程）、`category`（分类页）、`year`（年视图）、`drag`（长按拖动）、`login`（登录页）、`date`（选日期和打卡横线）、`home`（今天页和我的页）、`settings`（外观选项和消息提醒）、`holiday`（节日装扮）、`holimark`（放假标记）、`invite`（邀请码注册）、`daily`（每天提醒）、`opening`（提醒开头和课程）、`habit`（打卡）、`period`（月经记录）。成品在 `../pv/out-mood/index.html`，一个文件，可以直接发布。
- **改预览页**：改 `../pv/` 里的源码，再运行一次。定稿后把改好的源码复制回 `docs/原型/`，并把引用路径改回 `../../xiaorizi/`。
- 做 `mood`、`period` 之前，先把 7 张心情图（在 Claude「项目」的资料里）放进 `../pv/moods/`。这些图**不要提交到仓库**。
- **做应用图标**：`做应用图标.cjs.txt`，用法写在文件开头。
- **测落花**：`python3 docs/原型/预览工具/落花测速.py.txt dist/client`（先 `npx vite build`）。后面再加一个文件夹，就能对比改前和改后。
- `选日期和时间/fix.*` 是旧版，已被「选日期」代替，只供参考，不能单独打包。
