# 任务 0-10：布局外框、底部导航、今天页、我的页、设置便利贴、「即将推出」页

你是执行工程师，一次做完这一个任务。样子已经由用户定稿，计划已经批准，不用再等确认。全程用中文写注释和报告。

## 一、环境

- 你在一次性的云端机器上，仓库已经装好依赖和浏览器（Chromium、WebKit）。不要部署，不要推送，不要连线上环境。
- 在当前分支上直接提交，提交说明写 `[0-10] …`。**提交说明里不要写「[派发DSH]」。**
- 总时间 110 分钟。**不要跑全套 e2e**，只跑第八节列出的文件。
- 仓库是公开的：代码、测试、提交说明、报告里不写任何真实姓名、网址、密钥。测试里的名字用「小满」「爱丽丝」这类假名。

## 二、先读

1. `AGENTS.md`（全部遵守。第 2、3 节的派子代理和等用户确认，这次不适用）
2. `docs/02-设计规范.md` 第 4、8、8.2、12、13、14 节
3. `src/design/assets/README.md`「今天页、我的页、『即将推出』页」和「设置便利贴」
4. `docs/原型/今天和我的/home.tsx.txt` 和 `home.css.txt`：定稿的原型，结构和类名照它搬。`.ctl`、`.phone`、`.stat`、`.home` 是预览外壳，**不要搬**；原型里「以后：有安排」的假数据也**不要搬**
5. `docs/03-页面清单.md` 第 1 节（路径）、第 3.9 节
6. 现有代码：`src/App.tsx`、`src/modules/account/`、`src/components/ui/{BottomNav,PageHeader,List,Icon,EmptyState,OfflineBar,RadioOptions,Switch}.tsx`、`src/design/themes.ts`、`shared/schemas/nav.ts`、`shared/logic/dateTime.ts`

## 三、不能改

- `docs/`、`AGENTS.md`、`CLAUDE.md`、`.github/`、`prompts/`
- `src/design/assets/` 里的一切（样式、图标、`stickyNote.ts`）。接不上或觉得有错，停下来写进报告，不要绕过去，也不要在别处写样式覆盖它
- `src/design/tokens.css`
- `worker/` 里除测试以外的文件、`migrations/`、`worker/platform/schema.ts`：这次**没有接口改动，没有数据库改动**
- 登录、忘记密码、修改密码、恢复码的逻辑。`AccountSettingsPage.tsx` 只许改标题和返回按钮（第五节第 6 条）
- 不加依赖。**不删除任何文件**（`src/modules/account/HomePage.tsx` 不再使用，但留着，在报告里写明，由用户决定删不删）
- 不做这些：设置存到服务器、自定义导航栏、样板房、推送、分类管理、任何假数据

## 四、路径和结构

### 4.1 页面

| 路径 | 页面标题 | 底部导航 | 右上角返回到 |
|---|---|---|---|
| `/` | 今天 | 有 | 没有返回 |
| `/calendar` | 日历（即将推出） | 有 | 没有返回 |
| `/study` | 学习（即将推出） | 有 | 没有返回 |
| `/social` | 社交（即将推出） | 有 | 没有返回 |
| `/me` | 我的 | 有 | 没有返回 |
| `/settings/categories` | 分类（即将推出） | 无 | `/me` |
| `/settings/appearance` | 外观 | 无 | `/me` |
| `/settings/reminders` | 提醒 | 无 | `/me` |
| `/settings/schedule` | 日历和课表 | 无 | `/me` |
| `/settings/account-data` | 账号和数据 | 无 | `/me` |
| `/admin` | 管理（仅管理员） | 无 | `/me` |
| `/settings/navigation` | 导航栏（即将推出） | 无 | `/settings/appearance` |
| `/settings/push` | 微信推送（即将推出） | 无 | `/settings/reminders` |
| `/settings/notifications` | 消息提醒（即将推出） | 无 | `/settings/reminders` |
| `/settings/semester` | 学期与作息（即将推出） | 无 | `/settings/schedule` |
| `/settings/timetable-import` | 课表导入（即将推出） | 无 | `/settings/schedule` |
| `/settings/holidays` | 放假标记（即将推出） | 无 | `/settings/schedule` |
| `/settings/account` | 账号与安全（已有的页面） | 无 | `/settings/account-data` |
| `/settings/data` | 数据导出（即将推出） | 无 | `/settings/account-data` |
| `/admin/users` | 邀请码和用户（即将推出，仅管理员） | 无 | `/admin` |

- `/login`、`/recover`、`/setup`、`/design` 不变。不认识的路径照旧回 `/`。
- 上表除登录类页面外都要登录：没登录去 `/login`（`replace`）。`/admin` 和 `/admin/users` 不是管理员时，显示现有的「没有权限」页，和 `/design` 一样。
- 路径、名字、图标、上级路径集中写在一处清单里，页面和路由都从它读，不要到处重复写字符串。

### 4.2 文件

- `src/app/`：外框、导航清单、返回逻辑、路由保护。`src/modules/today/`、`src/modules/me/`、`src/modules/settings/`：页面内容。「即将推出」页是一个共用组件。
- 外框和内容分开（02 第 8 节）：内容组件不知道自己有没有底部导航。
- 有底部导航的页面共用**同一个**外框路由（react-router 的嵌套路由加 `Outlet`），切换时导航栏不能重新挂载、不能闪。
- 导航栏和功能宫格用同一个纯函数从导航设置算出来：`BottomNav` 显示设置里的模块；「功能」显示没放进导航栏的模块，加上永远在最后的「分类」。现在传进去的就是 `DEFAULT_NAV`。`period` 不是页面，在导航栏和「功能」里都忽略。模块不在导航栏里时，它的「即将推出」页要收起底部导航，右上角返回 `/me`。
- `shared/schemas/nav.ts`：`DEFAULT_NAV` 改成 `['today','calendar','study','friends','me']`，注释同步改，相关单元测试的默认值同步改。`friends` 的页面路径是 `/social`，名字是「社交」，图标 `friends`。其余图标照原型：今天 `nav-today`、日历 `calendar`、学习 `study`、我的 `me`。
- `src/components/ui/Icon.tsx`：登记 7 个新图标：`refresh`、`tag`、`lock`、`nav-bar`、`note`、`key`、`send`。

### 4.3 外框的细节

- 整页滚动用浏览器窗口，不要自己做滚动容器。最外层是 `.hd-paper min-h-dvh`，并且 `overflow: clip`（**不能写 `hidden`**，会影响吸顶）。
- 内容最大宽度 480px 居中，左右 20px，上下间距 20px；上边距 `env(safe-area-inset-top) + 24px`；有导航时下边距 `env(safe-area-inset-bottom) + 84px + 16px`，没有导航时 `env(safe-area-inset-bottom) + 32px`。写法参考 `AccountSettingsPage.tsx`。
- 空的今天页和「即将推出」页：插画和文字在剩余高度里垂直居中，照 `home.css.txt` 里 `.main[data-center]` 的做法（下面留 88px，看起来才居中）。
- 断网时最上面显示现有的 `OfflineBar`。它自己已经留了刘海的位置，所以这时内容的上边距只留 24px。账号与安全页自己有 `OfflineBar`，不要出现两条。
- `index.html` 的 viewport 加 `viewport-fit=cover`，其余不动。加了以后检查登录、设置、忘记密码、`/design` 没有被刘海或底部横条挡住的内容。
- 点底部导航去别的页面，或点进子页面：新页面从顶部开始。点当前所在的那个导航按钮：不重复加历史记录，平滑滚回顶部；开了「减少动态效果」就直接跳到顶部。用手机返回键回去时，不要强行滚到顶部。
- 每个页面用现有的 `PageHeader`，`titleTabIndex={-1}`。恢复码页点「继续」后，焦点会移到 `#root main [data-page-title]`，现有逻辑要继续有效，所以每个页面的内容要放在 `<main>` 里，标题只有一个。

### 4.4 返回按钮

- 右上角 `IconButton icon="back" variant="sketch"`，读屏文字「返回」加上一级的名字，例如「返回外观」「返回我的」。
- 从上一级点进来的：等于手机的返回键（历史后退一步）。直接打开网址进来的：用 `replace` 去上一级。这样按几次手机返回键不会在两页之间来回跳。
- 做法：上一级的链接带一个 `state`，写明来自哪个路径；返回时看它是不是等于自己的上一级。`ListRow` 可以加一个可选的属性，把 `state` 传给 `Link`；`ListRow` 其他行为不变。

## 五、每一页

1. **今天页**：标题「今天」，副标题是北京时间的日期，写成「12月24日 周四」。日期用 `shared/logic/dateTime.ts` 的北京时间函数算，格式化写成纯函数并测试；不能用手机本地时区。页面从后台切回来时，如果日期变了要更新。内容只有现有的 `EmptyState`：太阳和「今天很轻松」。**现在没有刷新按钮，没有「添加」按钮**，也没有加载中（还没有数据可以加载）。
2. **我的页**：照原型。头像 60px + 昵称（昵称为空就用用户名，太长换行，不省略）；管理员下面多一行「管理员」。「功能」两列小卡片，只剩一个时占满一行（样式已经写好）。「设置」是便利贴，只有大类：外观 `palette`、提醒 `bell`、日历和课表 `calendar`、账号和数据 `lock`、管理 `key`（仅管理员）。每行用 `ListRow setting icon title arrow href`，是真正的链接。
3. **设置便利贴**：照 README 和原型接 `attachStickyNote`。
   - `.hd-note` 卸载时必须调用返回的清理函数；开发模式下 React 会执行两遍，不能多出卷角。
   - 掉下来以后：露出太阳、「被你发现了」（`tabIndex={-1}`，焦点移过去，`preventScroll`）、不能点的按钮「开发者模式（先留着）」（真正的 `disabled`，不接任何功能，不写任何入口路径）、文字按钮「把便利贴贴回去」。露出来的一块和便利贴一样高。
   - 贴回去以后，焦点不能丢到页面最外面：移到便利贴的标题「设置」。
   - 离开「我的」页再回来，便利贴恢复原样，次数重新数。
4. **大类页**（外观、提醒、日历和课表、账号和数据、管理）：照原型的 `CatPage`。每行的内容和顺序照 02 第 8.2 节的表和原型。没做好的右边写「即将推出」，点进去是「即将推出」页；「账号与安全」去 `/settings/account`；「组件展示页」去 `/design`。
5. **外观页**：
   - 「底色」「马克笔」直接在这一页选，点一下整个应用立刻变，刷新后还在，存在现有的 `xiaorizi.theme` 里。`themes.ts` 里加一个保存并应用的函数，不要绕开它自己写属性。不能影响 `/design` 的「只预览、离开后恢复」。
   - 「粘住便利贴的角」开关：默认关，存在浏览器 `localStorage`，键 `xiaorizi.noteFlat`，读写失败时当作关，不能报错。打开后「我的」页的便利贴带 `data-flat`。0-11 会改成存服务器，所以读写集中在一个小文件里。
6. **账号与安全**：现有的 `/settings/account`。标题从「账号设置」改成「账号与安全」，返回按钮按 4.4 返回「账号和数据」。登录页提示里的「登录后去账号设置里重新生成」改成「登录后去账号与安全里重新生成」。其他一个字都不动。退出登录现在只在这一页，今天页和我的页都没有。
7. **「即将推出」页**：标题是模块名；中间是黄花（`span.hd-flower.hd-empty__art`，对读屏隐藏）+「即将推出」+「××还在做，做好就能用」。

## 六、通用要求

- 只用现有组件和 `src/design/assets/` 的类名。不写死颜色，不自己画图标，不用 emoji。间距用 Tailwind 的间距或规范写明的数值。
- 所有能点的地方不小于 44×44。360、390、412 宽和系统字号 125% 都不能横向溢出，5 个导航按钮的文字不能被截断。
- 信息不只靠颜色。当前导航项有 `aria-current="page"`。
- TypeScript 严格模式，不用 `any`。`src/components/ui` 不用默认导出。
- 普通用户的页面里不能出现「管理」的入口，连隐藏的也不要渲染。

## 七、测试

**先改旧测试。**临时首页没有了，很多 e2e 靠「你好，某某」和首页的「退出登录」。改法只有下面这些，**不能删掉断言，不能放宽，不能加 `skip`**：

- 「登录后看到首页」：改成看到标题「今天」和底部导航。原来还验证了用户名的地方，再去「我的」页确认名字，至少在 `auth.spec.ts` 的两个浏览器流程里各保留一次。
- 「退出登录」：在 `tests/e2e/helpers.ts` 写一个共用函数，像真人一样点「我的 → 账号和数据 → 账号与安全 → 退出登录」。
- 「首页点账号设置」：同样改成一步步点进去。
- 恢复码页「继续」后焦点在页面标题：断言照旧，标题换成新的。
- 依赖历史记录后退、前进的用例：按新的路径改期望的网址，原来要验证的事（恢复码不丢、确认后看不到）必须仍然被验证到。

**新的单元测试**：导航清单和「功能」的计算（默认 5 项时「功能」只有分类；去掉社交后「功能」是社交、分类，社交页收起导航；含 `period` 时忽略；「我的」永远最后）；日期文字（北京时间跨零点：同一时刻在 UTC 和北京是不同日期）；粘住便利贴的读写（坏值、存储不可用时都是关）；主题保存。

**新的 e2e**，写在 `tests/e2e/layout.spec.ts`，两个浏览器都跑，用现有的方法拦截 `/api/auth/me` 假装登录：

1. 5 个导航按钮的顺序、名字、网址、`aria-current`；切换时导航栏元素是同一个（没有重新挂载）。
2. 表 4.1 的每个路径都能直接打开，标题正确，有没有底部导航正确。没登录打开其中几个会去 `/login`。
3. 普通用户的「我的」页没有「管理」；直接打开 `/admin`、`/admin/users` 是「没有权限」。
4. 返回：从「我的 → 外观 → 导航栏」点两次返回回到「我的」，再按浏览器后退不会又进到外观；直接打开 `/settings/push` 点返回到「提醒」，再点到「我的」。
5. 便利贴：用键盘回车拨 4 次还在，第 5 次掉下来；焦点在「被你发现了」；「开发者模式（先留着）」不能点；贴回去后恢复，设置能点；整个过程没有横向滚动。另外用鼠标拖一次卷角，算一次。「减少动态效果」下拨 5 次直接露出背后。
6. 离开「我的」页时动画正在进行，不报错，页面里没有残留的卷角元素。
7. 粘住：外观里打开开关，回「我的」页，卷角按钮不可见、点不了；刷新后还在；关掉后恢复。
8. 外观里换底色和马克笔，`html` 的 `data-paper`、`data-marker` 立刻变，刷新后还在；从 `/design` 预览别的颜色再离开，仍是外观里选的。
9. 内容滚到底时，最后一行不被底部导航挡住；点当前导航按钮回到顶部；360 宽和字号 125% 没有横向滚动；超长昵称换行。
10. 断网提示只有一条。

**改坏试验**：测试写好后，逐条把下面的代码故意改坏，确认有测试失败，再还原，把结果写进报告：①普通用户也显示「管理」；②`/admin` 不检查身份；③返回按钮改成总是新增一条历史；④便利贴卸载时不清理；⑤「功能」不看导航设置；⑥日期改用本地时区；⑦粘住开关不保存。哪条改坏了测试还通过，就补测试。

## 八、完成后运行

```
npm run build
npm run check
npm run test:worker
npm run pack:pages
npm run e2e -- tests/e2e/layout.spec.ts tests/e2e/auth.spec.ts tests/e2e/auth-states.spec.ts tests/e2e/account-recovery-webkit.spec.ts tests/e2e/account-recovery-chromium.spec.ts tests/e2e/example.spec.ts
```

再各跑一次你改到的其他 e2e 文件（`helpers.ts` 改了离开展示页的断言，所以至少包括 `step6-feedback-examples.spec.ts`、`step7-flower-mode.spec.ts`、`design-flower-transition.spec.ts` 里用到它的用例）。

测试时过时不过，先查原因，不要只重跑，也不要靠加长等待时间解决。同一个问题改 2 轮还不行，停下来写进报告。

## 九、报告格式

1. 改了和新建了哪些文件，各一句话
2. 每条命令的结果：通过几个、失败几个，失败的贴摘要
3. 改坏试验 7 条，各自是哪条测试抓到的
4. 旧测试改了哪些地方，每处一句话说明为什么没有变弱
5. 和 02、原型、README 不一致或接不上的地方
6. 没做完、没把握的。没有就写「无」
