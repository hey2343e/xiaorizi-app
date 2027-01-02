# 手绘组件样式 · 接入说明

由设计窗口维护：`handdrawn.css`、`optionMotion.ts`、`highlighter.ts`、`strike.ts`、`monthPager.ts`、`pagePaper.ts`、`dayOpen.ts`、`dayDrag.ts`、`yearView.ts`、`dayTimeline.ts`、`topsPull.ts`、`todayCircle.ts`、`stickyNote.ts`、`holiday/`（节日装扮，接法见它自己的 README）、`push/`（微信推送的截图）、`app-icon/`（桌面图标）、`flowers/`、`icons/`、`decor/`。
样子不对或接不上，停下来告诉设计窗口，不要自己改数值，也不要在组件里另写颜色和尺寸。

## 接入

`src/index.css` 里放在 Tailwind 和令牌后面：

```css
@import "tailwindcss";
@import "./design/tokens.css";
@import "./design/assets/handdrawn.css";
```

需要的令牌：02 §2 全部颜色、02 §5 的 `--text-*`（含新加的 `--text-label`，14px）、`--font-sans`。02 §2.8 的 `--hl-*`（放假荧光笔）。遮罩、间距和时长已写在样式里，不需要令牌。

- `html`：`data-paper="light|dark"`，`data-marker="yellow|pink|blue|green"`。
- 花期：`data-mode="flower"` 写在页面容器（`.hd-paper`）、底部导航、小标题栏、弹窗**自己身上**。弹窗是挂在 body 下面的，不会继承，容易漏。
- `body` 的底色要跟当前页面容器一致，否则 iPhone 回弹时会露出别的颜色。
- 切换花期时不要给底色加过渡。

## 类名和结构

图标一律是内联 SVG，颜色跟随文字。下面省略了图标内容。

| 组件 | 结构 |
|---|---|
| 页面 | `.hd-paper`，高度至少 `100dvh` |
| 文字 | `.hd-text-display / title / headline / strong / body / sub / small`；数字加 `.hd-num`；高亮加 `.hd-marker` |
| 主要按钮 | `button.hd-btn.hd-btn--primary` |
| 次要 / 危险 / 文字按钮 | `.hd-btn--secondary` / `.hd-btn--danger`（必须带 alert 图标）/ `.hd-btn--text`；占满一行加 `.hd-btn--block` |
| 图标按钮 | `.hd-icon-btn`；墨色圆形加 `--ink`，带手绘框加 `--sketch`；必须有 `aria-label` |
| 选日期、选时间的输入框 | `.hd-field` > `button.hd-input.hd-input--pick`（文字 + 日历或时钟图标） |
| 快捷按钮 | `.hd-quick` > `.hd-chip`（`data-state="on"` 为选中）；「＋ 自定义」用 `.hd-chip--add`（单独用，不加 `.hd-chip`）；可删的加 `.hd-chip--own`，里面放 `x-small` 图标；刚存好的加 `.hd-chip--new`。编辑那一行是 `.hd-quick__edit` > `p` + `div`（两个按钮） |
| 选日期 | `.hd-book` > 上个月 `.hd-icon-btn` + `.hd-pages` + 下个月 `.hd-icon-btn`，三页的写法见下面「月历翻页」。每页 `.hd-page` > `b.hd-page__title`（月份）+ `.hd-month` > 7 个 `span`（星期）+ `button.hd-day` > `b`；周末加 `data-weekend`，今天放 `.hd-cell__circle`。`.hd-month__head` 停用 |
| 自定义日期 | 编辑时用两个滚轮代替月历：`.hd-wheels` > `.hd-wheel`（1 到 30）+ 空的 `b` + `.hd-wheel`（天后、周后、个月后），下面一行居中写出算好的日期。这一块的高度和月历一样 |
| 选时间 | `.hd-wheels` > `.hd-wheel` + `b`（冒号）+ `.hd-wheel`；每格一个 `div`，高 44px，停在中间的加 `data-on`；鼠标拖动时在 `.hd-wheel` 上加 `data-dragging` |
| 输入框 | `.hd-field` > `label.hd-field__label` + `input.hd-input` + `.hd-field__error`（alert 图标 + 文字）或 `.hd-field__note` |
| 卡片 | `.hd-card`；里面是列表时加 `.hd-card--list` |
| 开关 | Radix `Switch.Root.hd-switch` > `Switch.Thumb.hd-switch__thumb` > `check-small` 图标加 `.hd-switch__on`、`x-small` 图标加 `.hd-switch__off`（两个都放） |
| 复选框 | Radix `Checkbox.Root.hd-check` > `checkbox-on` 图标。**只放这一个，没勾时样式会藏起勾**，不用 `Indicator` 和 `checkbox-off` |
| 单选组、分段切换 | Radix `RadioGroup.Root.hd-options` > `RadioGroup.Item.hd-chip` |
| 多选组 | Radix `ToggleGroup.Root.hd-options`（`type="multiple"`）> `ToggleGroup.Item.hd-chip` |
| 列表行 | `.hd-row`（设置页加 `--setting`）> `.hd-row__icon` / `.hd-row__time` / `i.hd-dot` + `.hd-row__main`（`.hd-row__title`、`.hd-row__sub`）+ `.hd-tag` 或 `.hd-row__end`。类型写 `data-type="event\|deadline\|class\|checkin"`；完成写 `data-done` |
| 左滑操作 | `.hd-swipe` > `.hd-swipe__actions`（里面放 `.hd-btn--text`，「删除」加 `text-danger`）+ `.hd-swipe__content`（里面放列表行）。位移写进 `.hd-swipe` 的 `--hd-swipe`（px，负数）；手指拖动期间加 `data-dragging`，松手去掉。过渡、底色、减少动态效果都在样式里 |
| 分割线 | 列表行之间自动出现；左滑列表里在两个 `.hd-swipe` 之间手动放 `hr.hd-divider`，会自动变淡；单独使用 `.hd-divider` |
| 页头 | `.hd-topbar` > `.hd-topbar__titles` + `.hd-topbar__tools`；滚动后的小标题 `.hd-topbar-mini`，显示时加 `data-visible` |
| 底部导航 | `nav.hd-nav` > `.hd-nav__item`（图标 + `span`），选中写 `aria-current="page"`；3–5 项自动等宽 |
| 底部弹窗 | Radix `Dialog.Overlay.hd-scrim`；`Dialog.Content.hd-sheet` > `.hd-sheet__grip`、`.hd-sheet__head`（标题用 `.hd-text-title`）、`.hd-sheet__body`、`.hd-sheet__foot` |
| 警告条 | `.hd-alert` > 图标 + `.hd-alert__text` + 文字按钮；`data-tone="warning\|info\|success"`，不写是错误；info 用 info 图标 |
| 撤销提示 | `.hd-toast[role=status]` > 文字 + `button.hd-btn`；没有底部导航的页面加 `--low`；关闭时写 `data-state="closed"` 会淡出 |
| 离线提示 | `.hd-offline` |
| 空状态 | `.hd-empty` > 插画加 `.hd-empty__art` + `.hd-text-body` + 次要按钮 |
| 骨架屏 | `.hd-skeleton`，高度按内容设置；超过 300ms 才显示 |
| 花 | `span.hd-flower`（40px）：普通是黄，花期自动变粉；固定粉色加 `--pink`；列表里加 `--row`。花按钮外面套 `button.hd-flower-btn` |
| 日期格 | `button.hd-cell` > `.hd-cell__top`（`.hd-cell__num`、`.hd-cell__lunar`、`.hd-flower.hd-flower--pink.hd-cell__flower`）+ `.hd-cell__bars`（`.hd-bar[data-cat]`、`.hd-cell__more`）。今天写 `aria-current="date"` 并在数字里放 `today-circle`（加 `.hd-cell__circle`）；选中写 `data-selected`；节气节日的农历写 `data-special` |
| 放假日期格 | `data-holiday="wide\|thin"`（用户选的画法）；调休上班不加标记，只写进 `aria-label` |
| 花期日期格 | `data-period="recorded\|predicted"`、`data-fertile`；下方 `.hd-cell__marks` > `i`（流量）或 `i[data-ovulation]` |

`data-cat`：blue sky teal green lime amber orange red pink purple indigo gray。

## 荧光笔：放假和经期

每周一行用 `.hd-week`（7 列），笔迹是日期格前面的 `svg.hd-hl`，垫在日期下面。先把这一周里连续的日子合成一段，每段一个 SVG：

```tsx
const p = highlight({ days: 4, seed: 20261001, toNext: true }, 'wide')
<svg className="hd-hl" data-ink="green" viewBox={p.viewBox} preserveAspectRatio="none" aria-hidden="true"
     style={{ '--hd-from': 3, '--hd-days': 4 } as CSSProperties}>
  <path className="hd-hl__ink" d={p.ink} /><path className="hd-hl__again" d={p.again} />
</svg>
```

- 周数用 `.hd-weekno`，放在 `.hd-week` 左边，宽 22px，中间留 10px 空隙；字号和对齐都在样式里。跨周的笔迹会向左冲出约 7px，不留空隙会盖住周数。
- `--hd-from`：这一段从本周第几列开始（周一是 0）；`--hd-days`：占几天。
- `seed`：这一段在本行第一天的日期数字，保证每次画出来一样。
- `fromPrevious` / `toNext`：前一天 / 后一天也属于同一段、但在另一行时写 `true`。
- 放假：`data-ink` 写颜色名，画法用用户选的 `wide` 或 `thin`。花期模式里不画。
- 已记录经期：`data-ink="period"`，固定 `wide`。
- 预计经期：用 `dashedBox()`，里面放一个 `path.hd-hl__dash`，加 `vectorEffect="non-scaling-stroke"`。
- 上个月、下个月的日期留空，所以月初和月末按当月截断；但假期或经期在上个月就开始时，`fromPrevious` 仍写 `true`。

### 「放假标记」设置页

规范 02 第 9.1 节，原型 `docs/原型/放假标记/`。画法、颜色两行用 `.hd-row--pick` + `RadioOptions`，和「外观」一样；下面是小样：

```
.hd-hl-sample（role="img"，aria-label 写日期、画法、颜色）
  .hd-weekhead.hd-text-small > 7 个 span
  .hd-hl-sample__row × 2 > .hd-weekno + .hd-week（svg.hd-hl + 7 个 span.hd-cell，空的日子放空 span）
```

- 内容固定用 2026 年国庆（10月1日到11日，两行），不跟着日期变；格子是 `span`，不能点。
- 换画法或颜色时，给 `svg.hd-hl` 加 `data-draw`，并用「画法 + 颜色」做 `key`，动画才会重放。第二行写 `--hd-wait: 4`（第一行涂了 4 天）。刚进页面不加 `data-draw`。没存上变回来时也重新涂。
- 只有这一页用 `data-draw`，日历里不用。减少动态效果时直接变，样式里已处理。

## 状态

- **禁用**：用原生 `disabled` 或 Radix 的 `disabled`。
- **加载**：按钮加 `data-loading` 和 `aria-disabled="true"`（不要用 `disabled`，会丢焦点），期间自己拦住重复点击。结构：
  `<span class="hd-btn__label">保存</span><span class="hd-btn__busy">保存中<span class="hd-dots" aria-hidden="true"><i/><i/><i/></span></span>`
- **出错**：输入框写 `aria-invalid="true"`，用 `aria-describedby` 指向错误文字。
- **焦点、按下**：样式已处理，不用写。

## 选项按钮动效

```tsx
import { attachInkDrop, attachPop } from './assets/optionMotion'

useEffect(() => attachInkDrop(ref.current!), []) // 单选组、分段切换：墨滴滑动
useEffect(() => attachPop(ref.current!), [])     // 多选组：弹一下
```

`ref` 是 `.hd-options` 容器。它监听 `data-state`，点击、键盘、程序切换都会播放；「减少动态效果」时不播放；返回值就是清理函数。

## 打卡横线

```tsx
import { attachStrike } from './assets/strike'

useLayoutEffect(() => attachStrike(titleRef.current!, strikeKind), [strikeKind])
```

- `titleRef` 是 `.hd-row__title`，外面要有 `.hd-row`。它监听 `data-done`：加上就画，去掉就用橡皮擦掉。换字、换行、放大字号会自动重画。
- `strikeKind` 是用户的设置：`pen`（细笔，默认）或 `marker`（马克笔）。
- 它会在标题后面加一个 `span.hd-strike`，对读屏隐藏，React 不用管；返回值就是清理函数。
- 「减少动态效果」时线直接出现、直接消失，没有橡皮。

## 月历翻页

```tsx
const pager = attachMonthPager(pagesRef.current!, (dir) => flushSync(() => changeMonth(dir)), () => pagerKindRef.current)
pager.go(1)      // 下个月；-1 上个月
pager.settle()   // 正在翻就立刻翻完，会调用 onChange；返回后一定停稳
pager.destroy()  // 组件卸载、换成编辑滚轮时调用，会自己清干净，不调用 onChange
```

- `.hd-pages` 里始终放三页 `.hd-page`，`data-at` 是 `prev`、`now`、`next`，**用月份做 key**。不是 `now` 的两页加 `inert` 和 `aria-hidden`。
- `onChange` 返回时，新的三页必须已经在 DOM 里，所以要用 `flushSync`。
- 快捷按钮跳月份，按这个顺序，翻到一半时点也不会停错：
  1. `pager.settle()`。
  2. 读**最新的**当前月份（`onChange` 刚改过），再算和目标差几个月。相同就不用翻。
  3. 用 `flushSync` 把那一侧的页换成目标月份，再 `go()`，只翻一次。
- 键盘方向键跨月时不放动画：先 `settle()`，再直接换月份，焦点才跟得上。不用重新 `attachMonthPager`。
- 翻页（翻书）时，`monthPager.ts` 把要翻的那一页复印成 12 条，放进 `.hd-pages` 里的 `.hd-leaf`（`inert`、`aria-hidden`），翻完自己拿走。为了一动就跟手，**页面停下来 350ms 后，趁闲着先把前一页、这一页、后一页各做一叠、每叠 12 条藏着**，翻完这叠还能接着用，连着翻也不用现做；刚翻完 1 秒内只等 60ms 就开始补（`.hd-leaf[data-idle]`，里面的条没有 `data-on`，用 `content-visibility: hidden` 藏）。哪一页里有改动、大小变了，就只扔掉那一页的重做；`data-selected` 变了直接改到复印件上。点开着一天时不做。没来得及做好就开始滑，也能现做。**手指一按下，就把多半要翻的那一叠透明地摆好（`opacity: 0.01`，这时没有 `data-idle`，也还没有 `data-moving`），让手机先画出来；按住超过 90ms 再摆另一边**，手指一动不用等。只是点一下的话，松手就收走。没来得及这样备好时，手指拖的时候先拿出看得见的几条，剩下的每一帧补一条，没拿完时原来那页写 `data-leaf="half"`、裁掉弯起来的那半边；拿完后 `data-leaf` 为空、变透明，焦点还在上面。组件和测试数格子时别数到 `.hd-leaf` 里：用 `.hd-page[data-at="now"]` 找。复印件上没有 `data-at`、`id`、`data-date`。停着时 `.hd-leaf[data-idle]` 一直在（最多三叠），翻的时候另外两叠也还带着 `data-idle`，要数「翻完有没有清掉」，松手以后用 `.hd-leaf:not([data-idle])`；按类名找东西都从 `.hd-page[data-at]` 往下找。
- 复印的是翻起之前最后停稳的样子，翻的过程中页面里变了什么，翻完才看得到。
- 松手后用浏览器的动画（`element.animate`）放，不是每帧 `requestAnimationFrame`。测试要知道翻没翻，看 `.hd-pages` 上有没有 `data-moving`。
- **Chrome 内核里换成「一整页一张图」**（`pagePaper.ts`）：趁闲着把三页各拍成一张图交给显卡，翻的时候页面不动，只在上面盖一块画布 `canvas.hd-paper-flip`（用着时有 `data-on`），由显卡把那一张图弯过去；一帧只画两张图，不用拼一百多个小图层。样子和复印件一样。拍不出来、还没拍好、或不是 Chrome 内核，就自动用上面的复印件。这时停着没有 `.hd-leaf`，`data-leaf`、`data-flip` 也多半没有；只差选中哪天的旧图，接着翻时可以先用。测试里要量复印件，先让 `getContext('webgl2')` 返回 `null`。
- 页里新加了能滚动的一块，要把选择器加进 `monthPager.ts` 的 `ROLLS`，不然翻的时候会跳回最上面。
- 左右滑归我们管以后，`touchmove` 会 `preventDefault()`（日视图拖画布也一样）。不这样，Chrome 会当成页面还在惯性滑动，约 1 秒里整个页面点哪里都没反应。别处自己写左右滑（例如日程条左滑）也要这样做。
- 手指挪 2.5px 就写 `data-moving`、纸就动；一共没挪到 6px 就松手算点一下，立刻放平，点击照常送到日期。测试里要试「翻」就挪 24px 以上（或者快快一甩），要试「没滑够放回去」就慢慢挪 20px 以内、停 100ms 以上再松手。
- 翻的时候 `monthPager.ts` 在正翻着的两页上写 `data-flip`（`turn` 或 `slide`）。要给翻着的页加样式就认它，**不要写 `.hd-pages[data-moving] 里面的什么`**：那样一动，浏览器会把三页和复印件里几千个元素全查一遍，第一下就慢。
- 翻的时候点日期一律不选中，按下时在翻、松手时翻完了也一样。组件里不用再拦，也不用自己清 `style` 和 `data-moving`。
- 手指左右滑、松手后翻或弹回、滑完防误点，都已处理；上下滑仍归弹窗。
- 三页都有月份标题，对读屏隐藏；另放一个只给读屏的 `aria-live="polite"` 写当前月份。
- 背景不是 `--paper` 时，在 `.hd-book` 上写 `--hd-page`；左右留白不是 20px 时写 `--hd-side`。

## 登录、第一次设置、恢复码

整页结构（可以直接照 `docs/原型/登录页/login.tsx.txt` 搬）：

```tsx
<OfflineBar message="网络已断开，暂时不能登录" />
<main className="hd-cover" data-busy={busy || undefined}>
  <div className="hd-brand">…</div>
  <form className="hd-card hd-form" noValidate data-wrong={wrong || undefined}>…</form>
</main>
```

| 类名 | 写法 |
|---|---|
| `.hd-cover` | 整页容器，放得下就偏上居中，放不下就滚动。正在登录时加 `data-busy`，两朵花会轻轻摇 |
| `.hd-brand` | `span.hd-flower` + `h1.hd-brand__name`（「小日子」+ 一段马克笔 `svg`，从原型里抄）+ `span.hd-flower.hd-flower--pink`，花对读屏隐藏 |
| `.hd-form` | 和 `.hd-card` 一起用，卡片上边有一小段纸胶带。输错时加 `data-wrong`，卡片晃一下，`animationend` 时去掉，下次输错才会再晃 |
| `.hd-secret` | 密码框：`input.hd-input` + `button.hd-icon-btn`（`aria-label="显示密码"`、`aria-pressed`）。没显示用 `eye-off`，显示时用 `eye`。按钮要拦住 `pointerdown` 的默认行为，键盘才不会收起来 |
| `.hd-codes` | 恢复码：`ol.hd-codes > li`，序号自动加。窄屏或大字号时自动变一列 |
| `.hd-agree` | `label` 包住勾选框和文字，整行都能点 |

- 新图标三个：`eye`、`eye-off`、`copy`，都在 `icons/`，请加进 `Icon.tsx` 的名单。
- 提示条没有「知道了」按钮的用法：`.hd-alert` 里不放按钮就行。`AlertBar` 现在一定会带按钮，请让它在没传 `onDismiss` 时不显示。
- 锁定的倒计时放在 `<time aria-live="off">` 里，免得读屏每秒念一次。写成「还要等 2 分 32 秒」，不到 1 分钟写「还要等 10 秒」，不要写「2:32」，容易看成钟点。
- 输错只说「用户名或密码不对」。用户名不存在时，文字、锁定和响应快慢都要和密码错一样，否则别人能试出有哪些账号。
- 浏览器自动填充：登录用 `username` 和 `current-password`，设置新密码用 `new-password`，初始化口令用 `off`。不要禁止粘贴。

## 邀请码注册

样子和文字见 02 第 8.7 节，可以照 `docs/原型/邀请码注册/invite.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.scroll`、`.home` 是预览外壳，不要搬；`entry: below`、`fresh: sheet`、`reset: temp` 三个选项没有选用。没有新图标。

| 类名 | 写法 |
|---|---|
| `.hd-onecode` | `p.hd-onecode`，只给看一次的码。长按一下选中整个码。下面跟一行居中的 `.hd-text-sub` |
| `.hd-form__links` | 登录卡片最下面，包住「忘记密码」「用邀请码注册」两个文字按钮 |

- 注册页的结构、晃一下、花摇、锁定倒计时都和登录页一样；密码框用 `new-password`，邀请码用 `off` 并自动大写。
- 右边的「作废 ›」「重置密码 ›」用现有的 `.hd-row__more`，`aria-label` 写全，例如「给 dandan 重置密码」。
- 「用过和过期的」是一整行按钮，`aria-expanded`，箭头用 `chevron-down`、`chevron-up`。
- 链接里的邀请码放在 `#` 后面，浏览器不会把它发给服务器，日志里就不会有。注册成功以前不要从网址里去掉，否则从微信换到浏览器时会丢。
- 复制的文字里，网址用 `location.origin` 拼，不要写死。

## 今天页、我的页、「即将推出」页

样子见 02 第 8.2 节，整页可以照 `docs/原型/今天和我的/home.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.home` 是预览外壳，不要搬。

- 设置现在分三级，「外观」以 02 第 8.3 节和下面「习惯管理」为准，原型里的是旧的。
- 新图标七个：`refresh`（刷新）、`tag`（分类）、`lock`（账号）、`nav-bar`（导航栏）、`note`（粘住便利贴的角）、`key`（管理）、`send`（微信推送），都在 `icons/`，请加进 `Icon.tsx` 的名单。加之前图标清单的测试会失败，是正常的。

| 类名 | 写法 |
|---|---|
| `.hd-tiles` | 功能格子的外框，里面放 `Link.hd-card.hd-tile.hd-press` > 图标 + `span`（名字用 `.hd-text-strong`，「即将推出」用 `.hd-text-sub`）。只剩一个时自动占满一行 |
| `.hd-row--pick` | 列表行里放一组选项，和 `.hd-row` 一起用：名字（`.hd-text-strong`）+ `RadioOptions` |
| `.hd-empty__art` | 「即将推出」页的花：`span.hd-flower.hd-empty__art`，对读屏隐藏 |

### 设置便利贴

```tsx
const [off, setOff] = useState(0)          // 掉下来以后，露出来的那块要多高
const [again, setAgain] = useState(false)  // 贴回来时播放一次「贴上去」

useLayoutEffect(() => {
  if (!off && noteRef.current) return attachStickyNote(noteRef.current, { onFall: setOff })
}, [off])

<div className="hd-stick" data-off={off ? '' : undefined}>
  <div className="hd-behind" inert={!off} style={off ? { minHeight: off } : undefined}>
    {off ? <>…太阳、「被你发现了」、按钮…</> : <Icon name="sun-doodle" className="hd-behind__peek" />}
  </div>
  {off ? null : (
    <div className="hd-note" ref={noteRef} data-again={again || undefined} data-flat={flat ? '' : undefined}>
      <div className="hd-note__body">
        <h3 className="hd-note__title hd-text-headline">设置<svg …>下划线，从原型里抄</svg></h3>
        <ListRow setting icon="palette" title="外观" arrow href="…" />…
      </div>
    </div>
  )}
</div>
```

- 卷角、影子、胶带、拨动的按钮都由 `attachStickyNote` 加进 `.hd-note`，React 里不用写，也不要在 `.hd-note` 上写别的 `style`。返回值就是清理函数，`.hd-note` 卸载时一定要调用。
- `.hd-note` 里只放一个 `.hd-note__body`，两边的宽度跟着页面走，高度跟着内容走，变了会自动重画。
- `data-flat`：用户打开「粘住便利贴的角」时加上，随时可以切换。
- `onFall` 只调用一次，这时便利贴已经掉出屏幕，直接把它从页面里拿掉就行。然后把焦点放到「被你发现了」（`tabIndex={-1}`，`focus({ preventScroll: true })`）。
- 外面的页面容器要写 `overflow: clip`，不然便利贴掉下来时会多出一条横向滚动。不要写 `hidden`，会影响吸顶。
- 手机拉卷角时页面不会跟着滚；`.hd-note__grip` 之外照常滚动。

## 打卡横线、翻页效果、消息提醒

样子和文字见 02 第 8.3 节，整页可以照 `docs/原型/外观和提醒/settings.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.home` 是预览外壳，不要搬。没有新图标。「外观」页 2026-12-28 改成分组，看下面「习惯管理」。

- **打卡横线小样**：现有的 `ListRow`（`dot`、`type="checkin"`、`strikeKind`）+ `Checkbox`，勾选只在这一页有效，不存。
- **列表样子**（2026-12-24 加，在「翻页效果」下面）：写法和翻页效果一样，弹窗里的示例见下面「列表视图」。
- **预览 ›**：`.hd-row.hd-row--pick` > 名字 + `.hd-row__pick`（选项组 + `button.hd-row__more` > `span.hd-text-sub`「预览」+ `chevron-right` 图标）。`aria-label` 写「预览翻页效果」「预览打卡横线」。点开用 `BottomSheet`。
- **翻页小样**：`BottomSheet` 里放 `.hd-book`，三页的写法见上面「月历翻页」。日期不能选，格子用 `div.hd-day` 加 `cursor: default`，不用 `button`，也不要用 `span`（会被当成星期，颜色变淡）。
- **特殊日子的图标**是图片，不是 `Icon`：`span.hd-flower.hd-flower--pink.hd-flower--row`，对读屏隐藏，放在 `.hd-row__icon` 的位置。`ListRow` 的 `icon` 现在只收图标名，要让它也能收这个；分割线照样从文字左缘开始。
- **改时间的弹窗**：滚轮和常用时间用 `TimeField` 里的同一套，请把面板抽出来共用，不要弹窗里再开弹窗。原型里的常用时间是简化的，没有「＋ 自定义」。
- **自己写**：输入框是 `.hd-field` > `label` + `textarea.hd-input` + `.hd-field__note` 或 `.hd-field__error`，插入按钮用 `.hd-chip`。在同一个 `BottomSheet` 里换内容，不要再开一个。
- **开头和课程**（2026-12-28 加）：「【小日子】」就是输入框里的普通文字，「微信里会看到」照框里的内容显示，不要再另外加一个。日程、课程是两行，图标 `calendar`、`study`，弹窗一样，只有插入按钮和示例不同。照 `docs/原型/提醒开头和课程/opening.tsx.txt`，没有新样式、新图标。
- 没有底部导航的页面，提示条加 `.hd-toast--low`，离屏幕底边近一点。
- 确认弹窗的按钮顺序：左边「关掉」`--danger`，右边「先留着」`--primary`。

## 微信推送

样子和文字见 02 第 8.5 节，整页可以照 `docs/原型/微信推送/push.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.scroll`、`.home` 是预览外壳。没有新图标。

- **二维码**：`.hd-card.hd-qr[data-paper="light"]` > `svg`（`role="img"`，`aria-label`「绑定微信的二维码」，颜色用 `currentColor`）。过期写 `data-old`，再放 `.hd-qr__over` > 一行字 + 次要按钮。四周留白已写在样式里，不要去掉。原型里的码是假的。用什么画二维码由规划定，要加新依赖得先问用户。
- **截图**：`figure.hd-shot` > `figcaption.hd-text-strong` + `img`。要画黄框时 `img` 外面套 `.hd-shot__pic`，里面放 `i[data-paper="light"]`（`top`、`left`、`width`、`height` 用图的百分比，写在 `style`），要标数字再放 `b`。一屏要放得下整张时加 `data-fit`。
- 图都写 `width={840} height={1867}`，弹窗打开后才加载，`alt` 照原型写。

| 文件（`push/`） | 用在 | 原型里叫 |
|---|---|---|
| `wechat-list.webp` | 「在微信里长这样」 | `list.webp` |
| `serverchan-card.webp` | 「提醒长什么样」第 1 张 | `msg.webp` |
| `serverchan-detail.webp` | 「提醒长什么样」第 2 张 | `msg2.webp` |
| `sendkey-1.webp` 到 `sendkey-6.webp` | 「怎么拿 SendKey」前六步的「看图」 | `t1.webp` 到 `t6.webp` |

- 这九张用户 2026-12-24 都同意放进公开仓库，只限这九张。以后加图、换图要重新问，二维码和 SendKey 先遮掉。
- **看图教程**（原型里的 `Guide`）：只有一个 `BottomSheet`，换步时换里面的内容，并滚回最上面，不要一步开一个弹窗。黄框的位置照原型里的 `STEPS`。
- **步骤的数字**：`ListRow` 的 `icon` 传 `span.hd-text-strong.hd-num`，要接住传进来的 `className`。
- **等待提示**：`p.hd-text-sub[role=status]` + `.hd-dots`（三个 `i`，对读屏隐藏）。
- SendKey 输入框关掉自动填充、自动大写、自动更正和拼写检查。出错时焦点回到输入框。
- 进到下一页时滚回最上面。返回回到上一层，绑好、解除以后，返回不会再回到扫码或填 SendKey 那一页。
- **由微信助理代发**：原型里 `who` 是 `me` 的那一套，只换第一行和提示文字，用同一个页面，不要另写一页。
- **省条数**：原型里的 `WordSheet`、`NudgeSheet`（两种提醒共用，`ten` 是「几条没回」），文字和规则见 02 第 8.5 节「省条数」。插入按钮用 `.hd-chip`，插到光标处，插完焦点回到输入框；拦词、「微信里会看到」和「消息提醒」的「自己写」一样，能共用就共用。没改过的提醒文字存成空的，以后换默认文字才会跟着变。
- **外面那两行一直在**：两种各有自己的状态（ClawBot：没绑、正常、停了、断开了；Server酱：没绑、正常、用不了），文字按 02 第 8.5 节的表拼，不要按组合各写一页。

## 添加到桌面

样子和文字见 02 第 8.6 节，整页可以照 `docs/原型/添加到桌面/install.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.inner`、`.stat`、`.home`、`.desk`、`.splash`、`.brow`、`.sys` 是预览外壳，不要搬。新图标 `to-desktop.svg` 要在 `Icon.tsx` 登记。

- **桌面图标**，都在 `app-icon/`：

| 文件 | 用在哪 |
|---|---|
| `icon-192.png`、`icon-512.png` | manifest，`purpose: "any"`。四角已经切圆、透明 |
| `maskable-192.png`、`maskable-512.png` | manifest，`purpose: "maskable"`。底色铺满，内容在中间 80% 的圆里 |
| `apple-touch-icon.png` | 180px，iPhone。不透明，圆角由系统切 |
| `favicon-48.png` | 浏览器标签，代替 `public/favicon.svg` |
| `source.svg` | 原图，不用加载 |

  `any` 和 `maskable` 分开写成四条，不要合成 `"any maskable"`。
- **页面里的图标**：`img.hd-app-icon`，用 `icon-192.png`；旁边有文字说明时 `alt=""`。
- **步骤**：`ol.hd-steps` > `li.hd-step` > `span.hd-step__n.hd-text-strong.hd-num`（数字）+ `p.hd-text-strong` + `p.hd-text-sub` + `div.hd-step__pic[aria-hidden="true"]`。
- **示意图**：`.hd-step__pic` > 几个 `.hd-step__line`（工具栏那种加 `--bar`）。灰条是 `<i style="width:72px">`，另有 `i[data-kind="icon|url|on"]`（小方块、网址栏、打开的开关）。要点的那个套 `.hd-step__hit`，字放 `b.hd-marker`。里面的小图形照浏览器画，只在示意图里用，不进 `icons/`，照原型搬。
- **今天页卡片**：`Card` + `.hd-app-icon` + 文字按钮、次要按钮。**有新版本**：`UndoToast`，`message="有新版本"`、`actionLabel="刷新"`、`duration={10000}`。

## 日历页

样子和文字见 02 第 9、9.2、9.4 节，可以照 `docs/原型/日历页/calendar.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.scroll`、`.home` 是预览外壳，不要搬。没有新图标。

结构（页面容器 `.hd-paper` 要是纵向 flex，`.hd-cal` 才能占满剩下的高度）：

```
.hd-cal > .hd-pages > 三页 .hd-page[data-at]（写法见「月历翻页」）
  .hd-weekhead > 7 个 span
  .hd-days（--hd-row：每行多高，px）
    .hd-weekrow（--hd-i：第几行；data-pos="up|on|down"：在选中那行的上面、就是、下面）
      .hd-weekno + .hd-week（荧光笔 + 7 个 .hd-cell，空的日子放空 span）
    section.hd-card.hd-dayview（只在 now 那页放，一直在 DOM 里）
      .hd-dayview__head > div（日期 + 小字）
      .hd-dayview__list > 每条一个 div（--hd-n：第几条，从 0 数）
```

```tsx
const day = attachDayOpen(daysRef.current!, setOpen) // now 那页的 .hd-days
day.open(week)          // 展开，week 是第几行，从 0 数
day.close()
day.snap(false)         // 不放动画直接收起：换月、跳日期之前用
day.destroy()           // 换月后 .hd-days 换了一个，要先 destroy 再重新 attach
```

- 这一页的 `main`：纵向 flex、占满高度，间距 14px，上边 12px，底部给导航留 84px（都再加安全区）。
- 展开时点同一周别的日期，只换选中的日子和卡片内容，不要再调 `open`。`.hd-dayview__list` 用日期做 `key`，入场动画才会重放。
- 展开时左右滑不会换月，已处理。手指主要往左右走时归左滑操作，卡片不动；主要往下走才收起。安排放得下时，按在哪里都能下拉；放不下时只有把手、标题和那一周能拉。
- `--hd-open`、`--hd-at`、`data-open`、`data-shown`、`data-moving`、`data-glide`、`data-fresh`、`data-scrolls`、`data-pointer` 都由它写，组件不要碰。
- `--hd-open` 每帧都变，写在每一行星期、`.hd-dayview` 和它的直接子元素上，不写在 `.hd-days` 上，也不往下继承；写在外层会让里面每个日期、每条安排每帧重算一遍，日程多就卡。要用它的新元素，先加进 `dayOpen.ts` 的 `parts()`。
- Esc 和系统返回要自己接：有弹窗开着时先关弹窗，没有才调 `day.close()`。
- `--hd-row` 用 `ResizeObserver` 量 `.hd-days` 的高度来算；放得下几条色条照原型的 `fits()`。
- `--hd-dot-x`、`--hd-dot-y` 写在 `.hd-pages` 上：页面左上角减去 `.hd-pages` 左上角，`y` 再减 14。翻页时点阵才对得齐。
- 翻页效果传用户在「外观」里选的那个，和选日期用同一个设置。
- 色条完成了加 `data-done`；截止完成后不放 `alert` 图标。
- 安排每行用 `ListRow` + `Checkbox`，外面套 `SwipeRow`。日程和截止都放勾选框，点勾选框不能打开弹窗。
- 弹窗：没填好时，要滚到第一处 `.hd-field__error`；没存上时滚到提示条。小弹窗（重复、提醒、分类、改哪几次）叠在上面，关掉后回到原来的弹窗。
- 星期几：`ToggleOptions` 加 `.hd-options--week`。分类颜色块：`span.hd-swatch[data-cat]`，对读屏隐藏。
- 放假和调休现在写在原型里，正式的数据由规划另给。

## 长按拖动

样子和规则见 02 第 9.9 节，可以照 `docs/原型/长按拖动/drag.tsx.txt` 搬（在年视图的基础上加的，搜 `drag`、`placed`、`attachDayDrag`）。没有新图标。原型的选项面板和「改哪几次」不要搬，那是给用户挑的，已经定了。

要在原来的结构上加这些：

| 放在哪 | 加什么 |
|---|---|
| 每个 `.hd-cell` | `data-date="2026-12-19"` |
| `.hd-dayview` | `data-date`：开着的是哪天 |
| `.hd-dayview__list` 里每条外面的 `div` | `data-event`（日程编号，断网时不写，就拿不起来）、`data-cat`、`data-title` |
| 正在拖的那条，还在原来那天 | 列表的 `div` 和月历上的 `.hd-bar` 都加 `data-lifted`。重复的只加拖的那一次 |
| 展开的那天，会放在这里的那条 | 按时间插进列表，加 `data-ghost`。`key` 不能和那天本来就有的同一个安排重复 |
| 刚放下的那条 | 列表的 `div` 和 `.hd-bar` 都加 `data-placed`，拿起下一条时去掉 |

```tsx
useLayoutEffect(() => attachDayDrag(calRef.current!, {     // .hd-cal，只在月视图接；返回的函数用来拆掉
  day: () => dayRef.current,                               // 现在的 attachDayOpen 结果
  onLift: (id, from) => setDrag({ id, from, shown: false }),
  onShow: (date) => flushSync(() => { setSel(date); setDrag((d) => d && { ...d, shown: true }) }),
  onTurn: (dir) => pagerRef.current?.go(dir),
  onDrop: (id, from, to) => flushSync(() => { setDrag(null); setSel(to); move(id, from, to) }),
  onCancel: (from, here) => (here ? setDrag(null) : backTo(from)),
  text: (from, to) => …,                                   // 小纸片第二行，三种写法见 9.9
}), [])
```

- 回调里要读最新的数据（用 ref），这个 effect 不要跟着数据重新跑，不然拖到一半会断。
- `onShow`、`onDrop` 返回时，新内容必须已经在 DOM 里，所以用 `flushSync`。`onShow` 之后它自己会调 `day.open()`，不要再调。
- `backTo(from)`：先 `pager.settle()`、`day.snap(false)`，再用 `flushSync` 换回原来的月份和日子，最后 `day.open(那一周)`。照原型的 `back()`。
- `move` 只改日期：不重复的改 `date`；重复的只改这一次。先在界面上挪，存不上再挪回来。
- `wait`、`canTurn`、`quick` 是预览里换着试用的，不用传。
- 小纸片、`data-dragging`、`data-turns`、`data-edge`、`data-over`、`data-holding`，和 `<html>` 上的 `data-picking`（拖着时让底部的提示条不挡手指）都由它写，组件不要碰。
- 左滑、下拉、滚动、翻月都不受影响，已处理。前提是 `SwipeRow` 用 `onPointerDownCapture`（日历分支里已经是）。
- 长按以后松手不会触发「改日程」；拖着时按 Esc 只取消拖动，不会收起或关掉别的。

## 年视图

样子见 02 第 9.3、11.5 节，可以照 `docs/原型/年视图/year.tsx.txt` 搬（在日历页的基础上加的）。没有新图标。

```
main.hd-zoom（日历页原来的 main）
  PageHeader：标题放两份，写 data-when="month"（12月）和 data-when="year"（2026年，用 attachYearTitle 报的年份），显示哪份由样式管
    小字只有 button.hd-back > back 图标 + 「2026年」，在年历里样式会把它藏起来，不要自己拿掉
  .hd-zoom__stage
    .hd-zoom__month（月、周、日那一排，和「没加载出来」的提示条）
    .hd-cal（原来的月历，不变）
    .hd-year > 每年一个 section
      h2.hd-year__title（年份 + 干支生肖）
      .hd-year__months > 12 个 button.hd-mini[data-ym="2026-5"]（不补零）> b（月份名）+ canvas
```

```tsx
const minis = attachMiniMonths(yearRef.current!, (y, m) => ({ holidays: [1, 2, 3], today: 24 }), () => inkRef.current)
minis.redraw()   // 换了放假颜色、过了零点、放假数据更新后。样子没变的不会重画，多调几次也不慢
minis.destroy()  // 年份范围变了，要先 destroy 再重新 attach

// 还在月历里、252 个小月历建好以后：趁空闲先画好，第一次进年历才不卡。后面两个参数和 attachMiniMonths 传一样的
const stop = prepareMiniMonths(yearRef.current!, info, ink, ['2026-12', '2026-12']) // 正在看的月份、本月
stop()           // 进年历、离开页面时停下

const offTitle = attachYearTitle(yearRef.current!, setTopYear) // 滚到哪一年就报哪一年，页头和读屏播报用它
offTitle()       // 年份范围变了，要先拆掉再重新接

const zoom = attachYearZoom(mainRef.current!, {
  current: () => '2026-12',                                  // 现在是哪个月，读最新的值
  show: (y, m) => flushSync(() => changeMonth(y, m)),        // 返回时新的月份必须在 DOM 里
  before: () => { pager.settle(); day.close() },
  onView: (view) => setInYear(view === 'year'),
})
zoom.toYear()               // 「‹ 2026年」、Esc
zoom.toToday(2026, 12)      // 「今天」：在年历里，或和本月隔两个月以上时。已经在本月就不用它；在上个月、下个月时用 pager.go() 翻回来
zoom.destroy()              // 换到周、日等别的视图时
```

- 点小月历、两指捏合都已处理，组件里不要再加 `onClick`。键盘回车也能进。
- `inYear` 时给 `.hd-zoom__month`、`.hd-cal` 加 `inert`；不是时给 `.hd-year` 加 `inert`。
- `data-top`（section 上）由 `attachYearTitle` 写：正在看的那一年，小标题只留干支生肖。
- 最后一年下面会空出一截，是样式补的，这样它才能滚到最上面、页头才会写到它。`.hd-year` 里最后一个子元素要是 `section`。
- `data-view`、`data-near`、`data-zooming` 由它写，组件不要碰。缩放时它还会把 `opacity`、`transform`、`visibility` 直接写在大标题、`.hd-zoom__month`、`.hd-weekhead`、`.hd-days`、`.hd-year` 和里面的年份、小月历上，停稳就清掉；这些元素不要在组件里写这三样的内联样式。
- 不要把每一帧都变的值写成根上的 CSS 变量，下面所有格子会跟着重算，手机上会卡。
- 画过的小月历记在画布上，拆掉再接上也不用重画，所以 `canvas` 不要换新的（`key` 用年份和月份）。
- `prepareMiniMonths` 在年历没露出来时调用；换了底色、放假颜色、过了零点再调一次，画过、样子没变的会跳过。它画那两个月所在的年份和前后各一年。
- 只有月视图放 `.hd-year`，换到别的视图就拿掉。
- 年历里没有要去的那个月时，会直接切换，不放动画。所以年份范围一定要包含正在看的月份。

## 今天的圈

日历的月、周、日、列表视图都用它，代替 `today-circle` 图标。选日期的面板（`DateField`）、外观里的小样、年视图不换。

```tsx
const [which, setWhich] = useState(() => nextCircle())   // 打开日历时抽一个
setWhich((n) => nextCircle(n))                           // 切换视图、点「今天」时换一个，不会和现在的一样

<svg className="hd-cell__circle" data-drawn="" viewBox={CIRCLE_VIEW_BOX} aria-hidden="true">
  <path d={todayCircle(20261224, which)} />
</svg>
```

- 数字是今天的日期。`which` 放在日历页最外面，几种视图共用。翻页、勾选、滚动时不换；过了零点日期变了，圈自己会变。
- 日视图日期条里正在看的别的日子：同样的 `svg`，再加 `data-viewing=""`，`d` 用 `viewingCircle(20261226)`。
- `.hd-cell__circle` 放在 `.hd-cell__num` 里面。

## 日视图、周视图

样子和文字见 02 第 9.6、9.7 节，可以照 `docs/原型/日视图和周视图/day.tsx.txt` 搬（`entriesOf`、`lay`、`Block`、`DayTops`、`WeekRow`、`TimePage`、`TimeView`、`weekText`、`dayText`）。没有新图标。

```
.hd-cal.hd-time[data-kind="day|week"]（放在 .hd-zoom__stage 里，和月历的 .hd-cal 同一个位置）
  .hd-pages.hd-strip（只有日视图：日期条，三页是前一周、这一周、后一周）> .hd-page > .hd-weekhead + .hd-weekrow
  .hd-pages > 三页 .hd-page[data-at]，用日期（周视图用周一）做 key
    （周视图在这里放 .hd-weekhead + .hd-weekrow）
    .hd-fold > .hd-tops（.hd-fold 每一页都要有，里面空的也要）
      日视图：每条 .hd-top > .hd-tops__label + .hd-block，全部放进去，不要只放前几条
      周视图：写 data-week，7 格，每格 button > .hd-bar + .hd-cell__more（data-n：没露的几条），空的放空 span
    .hd-frame > hr.hd-divider + button.hd-grip（最上面有东西才放）> i + span（空着）
    .hd-frame > .hd-scroll（tabIndex=0）> .hd-hours
      25 个 .hd-hour（--hd-h：0 到 24；离现在太近、会和小标签叠在一起的写 data-near-now，没有今天的那一页也要写）
      .hd-cols（--hd-now 现在是第几分钟、--hd-days 几列；有今天写 data-now=""，没有今天写 data-now="away"；日视图再写 --hd-lanes，有安排写 data-busy）
        .hd-col（--hd-col：第几列，从 0 数；今天写 data-today）
          日视图 div.hd-block > button.hd-block__main + Checkbox；周视图 button.hd-block > span
          周视图三条以上：button.hd-lines > 每条一个 i
          button.hd-slot（点空白冒出来的框）
          每一页、每一列都放 i.hd-now__line；只有今天那一列放 i.hd-now__dot
      .hd-now > b（小标签，--hd-from：现在是第几分钟；没有今天的那一页写 data-away）
    button.hd-chip.hd-beyond[data-to="up|down"]（一条都看不见时，和三页并排放）
  .hd-turner（只有日视图选「按钮」时）> 两个 IconButton（variant="sketch"，chevron-right，第一个由样式翻过来）
```

最上面那几条往上收、往下拉（`topsPull.ts`）：

```tsx
const tops = attachTopsPull(rootRef.current!, {        // root 是 .hd-time
  height: saved ?? DEFAULT_TOPS_HEIGHT,                // 日视图第一次用 DEFAULT_TOPS_HEIGHT（三条）；周视图第一次用 null（全露）
  onHeight: (h) => { save(h); time.sync() },           // 数字或 null，日、周视图分开存在这台设备上。null 是「全露」，和「没存过」要分得开
})
tops.sync()                 // 每次渲染后都调一次，放在 time.sync() 前面
tops.destroy()
```

- `DEFAULT_TOPS_HEIGHT` 的意思是「三条」：字调大了，它自己按三条算高度。字号、屏幕大小变了会自己重算。
- 要在 `attachTimeline` 之前接上。按在短横线上的手势都由它接走，组件里不用再拦，也不用转交点击。
- 短横线里的字、`aria-label`、`aria-expanded` 和 `--hd-fold` 都由它写，组件不要碰；`.hd-grip` 不要加 `onClick`。
- 找「现在的线」和小标签时，前后两页也有。只要正在看的那一页，从 `.hd-page[data-at="now"]` 往下找。
- `.hd-turner` 必须放在 `.hd-pages` 外面，不然正在翻的时候点击会被吃掉，连点两下只算一下。
- 每条安排写 `--hd-from`、`--hd-to`（从 0 点起第几分钟）、`--hd-lane`（第几列，从 0 数）、`--hd-lanes`（这一组几列）、`data-cat`、`data-part="whole|head|tail"`，完成了写 `data-done`；再写 `data-from`、`data-to`，数看不见的要用。最上面那几条不写位置。
- `.hd-lines` 的 `--hd-from`、`--hd-to` 是整组的；里面每个 `i` 的从整组开始那一分钟数起，`data-from`、`data-to` 仍从 0 点数起。
- 高度全部由样式按 `--hd-hour` 算，放大缩小时不要重新渲染。只有并排（`lay` 的 `least`）和 `data-near-now` 跟停稳后的那一档走。

```tsx
const pager = attachMonthPager(pagesRef.current!, (dir) => flushSync(() => change(dir)), () => kindRef.current)
const strip = attachMonthPager(stripRef.current!, (dir) => flushSync(() => changeWeek(dir)), () => 'slide') // 只有日视图
const time = attachTimeline(rootRef.current!, {        // root 是 .hd-time
  hour: 54,                                            // 上次用的那一档，从 HOUR_HEIGHTS 里取，没有就用 DEFAULT_HOUR_HEIGHT
  onHour: saveHour,                                    // 停在新的一档，存在这台设备上
  before: () => pager.settle(),
  swipe: () => dayTurnRef.current !== 'button',        // 日视图选翻页或平移时返回 true；周视图用不到
  onHidden: (above, below) => setHidden([above, below]),
})
time.scrollTo(860)          // 打开时停在哪一分钟；scrollTo(m, true) 是滑过去；第三个参数 0 = 停在最上面
time.reveal(1)              // 「下面还有 3 个」；-1 是上面
time.sync()                 // 每次渲染后都调一次（useLayoutEffect，不写依赖）
time.destroy()
```

- 日视图的 `kindRef`：选「按钮」时用「翻页效果」的值，选翻页或平移时用选的那个。周视图一直用「翻页效果」。
- 设置多存一项「日视图换天」：`button`（默认）、`turn`、`slide`，和「翻页效果」存在一起。「翻页效果」只改显示的名字，存的键不变。
- 日视图和周视图互换时换 `key`，重新接一遍；页头、分段切换和月视图共用，不要重新挂载。
- 点空白：只认点在 `.hd-col` 自己身上的，按半个钟头取整，最晚 23:30。算法见原型的 `tap`，点在安排右边时要写 `data-beside` 和 `--hd-x`。
- 左右拖画布、捏完和拖完不算点，都已处理，组件里不要再拦。
- `--hd-dot-x`、`--hd-dot-y` 两个 `.hd-pages` 都要写，算法同「日历页」。
- `--hd-hour`、`--hd-rows` 由 `attachTimeline` 写，组件不要碰。

## 列表视图、今天页的日程

样子和文字见 02 第 9.8、8.2 节，可以照 `docs/原型/列表和今天页/list.tsx.txt` 搬（`EntryRow`、`LateRows`、`DaySection`、`Agenda`、`Today`、`ListSample`）。没有新图标。

```
.hd-cal.hd-agenda[data-style="card|side"]（放在 .hd-zoom__stage 里，和月历的 .hd-cal 同一个位置）
  hr.hd-divider
  .hd-agenda__scroll（只有它滚，tabIndex=0）
    section.hd-agenda__day[data-day="2026-12-24"]
      card：h2.hd-agenda__head > b.hd-text-headline + span.hd-text-sub，下面 Card list
      side：.hd-agenda__date > （放假时 svg.hd-hl）+ b（数字，今天加今天的圈）+ span（周几）
            div > p.hd-text-sub.hd-agenda__note + 安排
    h2.hd-agenda__month（只有 side：换月时）
    p.hd-agenda__end
```

- 安排每行：`SwipeRow` > `ListRow` + `Checkbox`，行和行之间手动放 `hr.hd-divider`。和「点开一天」是同一种行，请抽成一个组件共用；「外观」小样里的行不套 `SwipeRow`、不能点开。
- `data-style` 跟用户在「外观 → 列表样子」里选的，默认 `card`，换设备登录也要一致。
- 「以前没做完的」在 side 里，左边那一列放 `alert` 图标，不写日期。
- 勾、改、删都用那一次的日期（`at`），不是「今天」：以前没做完的、昨天跨过半夜的，日期都不是今天。
- 正在看哪个月：滚动时找第一个底边还在列表顶边 24px 以下的 `[data-day]`。加长天数时，已有的日子用日期做 `key`，位置不会跳。
- 滑到某一天：没列到那么远时先加长，再滚过去；「减少动态效果」时直接跳。
- 今天的手绘圈用 `todayCircle.ts` 画（原型里还是旧的图标），写法见「今天的圈」，放在 `b` 里，不用加 `hd-cell__circle`。

顺带修了两处，已经在用的列表也会变：能左滑的列表卡片上下多留 6px，不再盖住手绘框弯下来的一角；`.hd-swipe` 改成 `overflow: clip`，点勾选框时整行不会再往左挪 11px。

## 习惯管理

学习页的打卡、习惯管理、补打卡、今天页的打卡，和「做完的放哪」。样子和文字见 02 第 9.10、8.2、8.3 节，可以照 `docs/原型/打卡/habit.tsx.txt` 搬（`HabitRow`、`Settle`、`Study`、`Yesterday`、`Makeup`、`CardSheet`、`Manage`、`HabitSheet`、`Looks`）。原型里 `.ctl`、`.phone`、`.stat`、`.home` 是预览外壳，`Me` 只是示意，都不要搬；选项里的「排在上面」「写字」「直接列出来」没有选用。

新图标五个：`flame`（火苗）、`grip`（三条线）、`pencil`（生活记录）、`tomato`（番茄钟）、`ticket`（补打卡），都在 `icons/`，请加进 `Icon.tsx` 的名单。加之前图标清单的测试会失败，是正常的。

**一行习惯**：`ListRow type="checkin"`，学习页不加 `dot`，今天页加。小火苗放在 `tag`：

```
span.hd-streak[data-lit][data-still] > svg flame + span.sr-only「连续 」+「13 天」
```

- `data-lit`：今天打了。`data-still`：这一行出现时就已经打了，不跳；取消过一次以后去掉。
- 补打卡的张数是同一个结构，图标换成 `ticket`，有卡时写 `data-lit`，一直写 `data-still`。
- 整行可点和勾选框是同一件事，读屏只念勾选框那一个：点行用 `ListRow` 的 `onClick`，别再给行加名字。昨天和更早的，勾选框的 `aria-label` 前面写日子，例如「昨天：刷题」。
- 小节标题右边有「管理 ›」：`.hd-listhead` > `h2` + `button.hd-row__more`。

**做完的放哪**：`rowSettle.ts`，打卡和今天页的日程共用。

```tsx
import { SETTLE_WAIT, settleRows } from './assets/rowSettle'

const t = setTimeout(() => settleRows(card.current!, () => flushSync(() => setSunk(now))), SETTLE_WAIT)
```

- `card` 是 `div.hd-card.hd-card--list.hd-settle`，直接的子元素是一行一行的；收起来的那一行是 `button.hd-row[data-fold][aria-expanded]`，影子朝它淡掉。
- `sunk` 是「已经沉下去的」，和真的做没做完分开记：做完先划掉，等 `SETTLE_WAIT` 再改 `sunk`。期间又点了就清掉计时器重新等。
- 所有行、分隔线和收起来的那一行**放在同一个数组里、都写 `key`**。分成两个 `.map` 放的话，React 会重建那一行，动画就变成闪一下。
- 日程的行外面有 `SwipeRow`，分隔线是手动放的 `hr.hd-divider`：`key` 跟着下面那一行（`hr` + 那一行的 key），挪的时候一起走。日程的 key 用那一次的（编号 + 日期），重复的才不会撞。
- 选「留在原处」时不等、不挪。减少动态效果时 `settleRows` 直接换。
- 换天、刷新、别的设备改过数据，重新拿到列表时直接按新的放，不用动画。

**排序**：`rowSort.ts`。

```tsx
import { attachRowSort } from './assets/rowSort'

useLayoutEffect(() => attachRowSort(card.current!, { onSort: (from, to) => flushSync(() => move(from, to)) }), [])
```

- `card` 是 `.hd-card.hd-card--list`，每行里有一个 `button.hd-handle`（里面是 `grip` 图标），`aria-label`「挪动 背单词，按上下键」。日周视图已经用了 `.hd-grip`，不是一回事。
- 鼠标、手指、键盘上下键都行，Esc 取消；拖到边上自己滚。`onSort` 返回时新的顺序必须已经在页面上。挪完用 `aria-live` 念「背单词，挪到第 3 个」。
- 返回值是清理函数，卸载时必须调用。

**要存的**（都不加表、不改列）：`effects` 里多两样，「打完的卡」`fold`（默认）/ `sink`，「今天页做完的日程」`fold`（默认）/ `sink` / `stay`。以前存过的没有这两样，读出来用默认。

**补打的当天要留着能取消**：昨天那一行留不留，看那条打卡记录的 `created_at` 是不是今天（按手机的时间），不要只记在页面里，不然换页回来就没了。

**外观分三级**：「颜色」「做完以后」「日历样子」是三个新的子页面，上一级都是「外观」，在 `nav.ts` 里登记。原来「外观」里的选项整个搬过去，「预览」弹窗跟着走。

**补打卡**多一张表（用户 2026-12-28 同意加），一张卡一行：

- 谁的、怎么得的（做完一件事 / 连着打满）、哪天得的、连着打满的是哪个习惯，用在哪个习惯的哪一天。还没用的就是剩下的张数，刚开时 0 张。
- 做完一件事：一人一天最多 1 张。连着打满：同一个习惯同一天最多 1 张，按 `computeStreak` 的当前天数能被设的天数整除时给。取消今天的打卡时，这一张还没用就收回，用掉了就不动。
- 用卡和补打要一起成功或一起不成功；取消补打，卡变回没用。张数由服务器数，不信手机传来的。
- 开关和设置（做什么、多久、几天送、能补几天）放进 `effects`，关掉再开都还在。
- 开了以后「只能补前一天」要放宽到设的天数；没开还是只能补前一天，不用卡。能不能补由服务器再查一遍。

## 课表

课表视图、加课改课、课表导入、学期与作息、设置。样子、文字和规则见 02 第 9.11、9.12、8.2、8.3 节，可以照 `docs/原型/课表/class.tsx.txt` 搬。原型里 `.ctl`、`.phone`、`.stat`、`.home`、`.scroll`、`.main`、`.top` 是预览外壳，`Today`、`Month`、`DonePage` 里别的内容只是示意，不要搬。

```
div.hd-cal（attachTableZoom 接在这里）> div.hd-pages（attachMonthPager 照用）> div.hd-page[data-at] ×3
.hd-page > div.hd-tt__head[--tt-n] > svg.hd-hl（放假）+ div.hd-tt__day[data-today] > span「三」（补课加 em「补三」）+ b 日期
         + div.hd-frame > div.hd-scroll.hd-tt__scroll > div.hd-tt__grid[--tt-n --tt-now --tt-past][data-n][data-cut][data-tight]
.hd-tt__grid > .hd-tt__no[data-now] + i.hd-tt__line 或 span.hd-tt__cut（am、线、pm）
             + div.hd-tt__now[data-away] > b 几点 + span > i[--tt-i]
             + button.hd-lesson[data-cat][data-ghost][data-thin] > i.hd-lesson__now[data-today] + em + b + small
             + button.hd-tt__add
```

- `--tt-n`（几天）必须写在 `.hd-tt__head`、`.hd-tt__grid` 上，不能写在 `.hd-page` 外面：翻页时拍的图只带 `.hd-page` 里的东西，写外面会错位。
- 每节一行，行的名字是 `s1…e1`，算法照原型的 `rowsCss`。`data-n` 是几节，`data-cut` 是上午几节（没有分开是 0）。`data-tight` 在 7 列时写。
- 现在的线：`--tt-now` 是第几节带小数，`--tt-past` 是过了中午那条线多少，照原型的 `spot`。课里面那一段单独画，位置照 `Lesson`。
- 一格放几行字照 `room` 算，一节多高由 `onRow` 报回来。

**放大缩小**：`tableZoom.ts`。

```tsx
const t = attachTableZoom(box, { zoom, onZoom: 存在这台设备, onRow: setRow, before: () => pager.settle() })
useLayoutEffect(() => t.sync())   // 每次渲染后都要调
t.toNow(true)                     // 点「今天」
t.destroy()
```

- `--tt-row` 由它写，React 里不要写。要比 `.hd-pages` 高一层，才能先接到两指。

**算法照搬这些函数**（正式的请写进 `shared/logic/` 并加测试）：`matesOf`（换着上）、`clashOf`（撞课）、`turnTag`（单周、9周起）、`joinHalves`（一人半格的并成整格）、`halves`（要不要问）、`offOf`、`srcOf`（放假、补课）、`calendarOf`（校历两种行）、`refStart`（参考开学日）、`dayCount`、`lay`。

| 类名 | 写法 |
|---|---|
| `.hd-weekpick` | 页头能点的标题 |
| `.hd-weeks`、`.hd-weeks--go` | 一格一周：选哪几周、去第几周 |
| `.hd-wheels--slots` | 从第几节到第几节 |
| `.hd-tt--mini`、`.hd-lesson[data-stack]` | 导入时的小课表；上下分一格的写 `--tt-at`、`--tt-of` |
| `.hd-impstep`、`.hd-prompt` | 导入的两张卡片、要发给 AI 的话 |
| `.hd-bad`、`.hd-raw`、`.hd-why` | 没认出来的行、原文、哪里不对 |
| `.hd-hint` | 参考开学日那一行 |

今天页的课程用现成的 `SettleList`，`word` 是「上完的」。课程绿点的颜色要改 `tokens.css` 的 `--type-class`（三处：浅色 `#12A150`，夜间两处 `#3DDB85`），文字色不动。

**要存的**：三张新表 `semesters`、`class_slots`、`courses`（用户 2027-01-02 同意加）。放假和补课放在 `semesters` 里多一列 JSON。显示方式放进已有的偏好，不加列。

## 月经记录

花期的月历、今日记录、来了和走了、统计、「花期」设置。样子、文字和规则见 02 第 10 节，可以照 `docs/原型/月经记录/period.tsx.txt` 搬（`Bloom`、`Lever`、`Symptoms`、`Form`、`Status`、`Num`、`Setup`、`CameSheet`、`GoneSheet`、`CycleSheet`、`Stats`、`Setting`、`Calendar`）。原型里 `.ctl`、`.phone`、`.stat`、`.home`、`.scroll`、`.main`、`.top` 是预览外壳，`Me` 只是示意，都不要搬。选项里的「放月历下面」（`at` 是 `low`）没有选用。原型里的 `calc` 只是示意，正式的用 `shared/logic/period.ts`。

新图标两个：`chart`（统计）、`minus`（减），都在 `icons/`，请加进 `Icon.tsx` 的名单。加之前图标清单的测试会失败，是正常的。

**整页**：

```
div.hd-flowerpage（data-mode="flower" 写在它外面的页面容器上）
  标题（PageHeader）
  div.hd-above   > section.hd-card.hd-status
  div.hd-cal     > .hd-pages（和普通月历一样，attachMonthPager 照用）
  div.hd-below   > .hd-legend、今日记录、List、免责声明
```

- `.hd-above`、`.hd-cal`、`.hd-below` 必须是 `.hd-flowerpage` 直接的子元素。整页滚动，不要像普通月历那样定高。
- 每行固定 3.4rem：`--hd-row` 不要按 `.hd-days` 的高度算，不然展开时行高会变。
- 标题：`{月}月` + `span.hd-flowertitle`「· 花期」。提示「点点小花」用 `span.hd-flowerhint`，外面的标题栏要 `position: relative`。
- 图例的图形是 `i[data-kind]`：`recorded`、`predicted`、`fertile`、`ovulation`。

**点开一天**：`dayOpen.ts` 照用，再加 `dayRoom.ts` 腾地方。

```tsx
import { attachDayRoom } from './assets/dayRoom'

useLayoutEffect(() => { const r = attachDayRoom(page.current!); room.current = r; return () => { r.destroy(); room.current = null } }, [flower])
attachDayOpen(days, (open) => { room.current?.set(open); setOpen(open) })
```

- `data-day`、`data-room`、`--hd-room` 和 `.hd-above`、`.hd-below` 的 `inert` 都由它写，React 里不要写。先调 `set`，再改 React 的状态。
- 卡片里放的是和下面同一个今日记录组件，读写同一份数据。备注输入框自己留了一份正在打的字，外面的值变了要跟着换。

**流量拨杆**：`flowLever.ts`。

```tsx
const lever = attachFlowLever(track, { words: ['无', '少', '中', '多'], value, onChange })
lever.set(value)   // 外面的值变了
lever.destroy()    // 卸载时
```

```
div.hd-lever[inert 断网时] > span「无」 + div.hd-lever__track[role=slider][tabindex=0][aria-label=流量] + span「多」
.hd-lever__track > svg.hd-lever__rail + svg.hd-lever__rail[data-fill] + i.hd-lever__tick[style=--i:0/⅓/⅔/1] ×4
                 + span.hd-lever__knob > svg.hd-knob + span.hd-lever__tip[hidden][aria-hidden]
```

- `-1` 是没记。`aria-value*`、`--p`、`data-none`、`data-zero` 和气泡都由它写，React 里不要写。
- 不要给它写 React 的 `onPointerDown`：点开的那一天会把按下拦住，React 收不到。它自己用的是原生事件，并且不往外传，拖花时卡片不会跟着掉下来。
- 两种把手的 svg 从原型的 `HANDLE` 抄。换把手只换 svg，不用重新接。

**心情花盘**：`moodBloom.ts`。

```tsx
attachMoodButton(button, (x, y, held) => setAt({ ...placeBloom(x, y, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }), held }))
attachMoodBloom(bloom, { onPick, onClose }, at.held)   // 花盘出现以后，用 useLayoutEffect 接
```

- 结构照原型的 `Bloom`，放到 `body` 下面，`.hd-bloom` 自己写 `data-mode="flower"`。花瓣按顺序放，`--a` 是 `i * 360 / 片数`，`--hd-petal` 用 `petalWidth(片数)`。
- 选中的写 `aria-pressed`；正指着的由它写 `data-hot`。选了已经选的那片，当作变回没记。关掉以后焦点回到按钮。手机的返回键也要能关。
- 心情的表情换了才写 `data-pop`（弹一下），刚打开时不写。
- **7 张心情图不能进这个公开仓库**（用户没同意公开）。图不在时界面要照常能用，只显示名字，自动检查才能过；打包时由「规划执行」放进去。

**别的类名**

| 类名 | 写法 |
|---|---|
| `.hd-status` | 状态卡：`section.hd-card.hd-status` > `.hd-status__row`（文字 + 按钮）、`.hd-warnline`（图标 + 一行小字）、`.hd-status__more`（多几个按钮）。大字用 `.hd-status__big` |
| `.hd-status[data-setup]` | 先填三样：标题 + `DateField` + 两行 `.hd-steprow` + 预计 + `.hd-status__end`（左「先不填」，右「填好了」） |
| `.hd-stepper` | 加减数字：两个 `IconButton`（`minus`、`plus`，描边）中间夹 `output > b`。按住连着变的写法看原型的 `Num` |
| `.hd-steprow` | 左边名字右边加减，放不下自动换行。设置里和 `.hd-row` 一起用 |
| `.hd-log` | 今日记录：`.hd-log__row`（内容会换行的加 `data-top`）> `b.hd-log__name` + 操作。流量的档位写在名字里的 `em`，没记加 `data-none` |
| `.hd-rechead`、`.hd-log__ask`、`.hd-log__tip` | 「今日记录 12月16日」那一行、「是来了吗？」那一行、症状下面的小字 |
| `.hd-addchip`、`.hd-chip--own` | 「＋ 自定义」（`button`）和输入框（`input`）、能删的自己加的症状 |
| `.hd-unfold` | 往下展开：里面只放一个 `div`，打开写 `data-open`，关着写 `inert`。保护措施和关掉花期都用它 |
| `.hd-grow` | 跟着内容变高的输入框：`.hd-grow[data-v=文字] > textarea.hd-input` |
| `.hd-nums`、`.hd-cycle` | 统计的大数字、每一次那一行。线用 `highlight(…, 'thin')`，`--l`、`--d` 的算法看原型的 `Stats` |

**要存的**：三张新表（用户 2026-12-29 同意加），见 docs/04 第 5 节。`end_date` 可以不止一条是空的：最近一次是「还没走」，更早的是「没记哪天走的」。设置都放进已有的偏好，不加列：「用花期」、填的「多久来一次、一次来几天」、「经期那几天放小花」、记哪些、把手。

## 每天提醒，直到截止

样子、文字和怎么发见 02 第 9.4、8.2 节，可以照 `docs/原型/每天提醒/daily.tsx.txt` 搬（`DailySheet`、`plan`、`dailyText`、`RepeatSheet` 里 `dead` 那几处、`Today` 里的 `soon`）。全部用现有组件，没有新图标、新样式。

- 开关那张卡片：`List` > `ListRow setting`（`bell`，`control` 放 `Switch`）+ `hr.hd-divider` + `ListRow setting`（`clock`，带箭头）。开、关时第二行直接出现和消失，不加动画。
- 「改成每天提醒」那张：`.hd-card`，里面 `hd-text-body` 一句 + `Button variant="secondary" block`，间距 12px。
- 今天页那一行就是平常的安排行，`time` 传「4 天后」。勾、改都用截止那天的日期，不是今天。
- 原型里 `where`、`today` 两个选项和 `Wechat` 是给用户比较用的，不要搬。`TODAY`、`NOW` 写死了，正式的按手机的时间。

## 分类页

样子和文字见 02 第 9.5 节，可以照 `docs/原型/分类页/category.tsx.txt` 搬。没有新图标。

- 列表行：`ListRow` 的 `icon` 传 `span.hd-swatch[data-cat]`，要接住传进来的 `className`（会加上 `.hd-row__icon`，变成大方块）。
- 选颜色：Radix `RadioGroup.Root.hd-colors` > `RadioGroup.Item.hd-color[data-cat]` > `i`（对读屏隐藏，里面放 `check-small`）+ 颜色名。`check-small` 一直放着，没选中时样式会藏起来。不要用 `RadioOptions`，也不要加墨滴动效。
- 「新分类」弹窗在分类页和添加日程里是同一个组件。

## 滚动条

电脑上的样子已经写在样式里，全站自动生效，组件里不要另写。手机用系统自己的。

## 弹窗里的两个变量

- 键盘弹出：把键盘高度写进 `--hd-keyboard`（用 `visualViewport` 计算），写在 `.hd-sheet` 上。
- 下滑关闭跟手：把位移写进 `--hd-drag`（px），**拖动期间在 `.hd-sheet` 上加 `data-dragging`**；松手时先去掉它再写回 `0px`，就会平滑弹回。

## 怎么换素材

| 素材 | 怎么换 | 注意 |
|---|---|---|
| 图标、装饰（icons/、decor/） | 用同名 SVG 覆盖 | 画布大小（viewBox）不变；线条用 `currentColor`，否则夜间不会变色 |
| 单朵花（flower-pink / flower-yellow） | 用同名 WebP 覆盖 | 正方形、透明底，花占满画面；边长 192px 以上 |
| 动画图集（flowers-pink / flowers-yellow） | 用同名 WebP 覆盖 | 一行正方形格子，花在前、花瓣在后。边长会自动识别；格数变了，改 flowerTransition.ts 里的 `FLOWER_CELLS` 和 `PETAL_CELLS` |
| 桌面图标（app-icon/） | 用 `docs/原型/预览工具/做应用图标.cjs.txt` 从一张图重新生成，覆盖同名文件 | 正方形、底色铺满不透明、边长 1024 以上，要紧的内容在中间 80% 的圆里。已经装到桌面的不一定会变：iPhone 要删掉重新添加，安卓可能过几天自己换，也可能要重新添加 |
| 颜色 | 改 docs/02 §2 和 tokens.css | 改之前先算对比度（02 §2.7） |
| 手绘边框、墨滴、荧光笔 | 不是图片，是代码画的 | 找设计窗口改 |

- 粉、黄两张要一起换，格子顺序一致。
- 文件名不变，就不用改任何组件代码。换完重新部署即可，用户的手机会自动拿到新图。
- 每朵花的画面里不要有半透明的大片阴影，缩小后会发灰。
