# 任务 1d-03 第 1 份：「今日记录」的界面零件（不接接口）

你是执行工程师，一次做完这一个任务。样子和规则用户已经定稿，不用再等确认。全程用中文写注释和报告。

## 一、环境
- 一次性的云端机器，依赖已经装好。不要部署，不要推送，不要连线上环境。直接提交，说明写 `[功能] …`，不要写「[派发DSH]」「[派发检查]」，每做完一块就提交一次。
- 总时间 90 分钟，80 分钟时停手写报告。工具要直接调用，不要把调用写成文字。仓库是公开的：不写真实姓名、网址、密钥，示例内容都编。
- 另一个人同时在写后台（`shared/`、`worker/`、`docs/`、`migrations/`），你一个字都别碰那几个地方。
- 先读：`AGENTS.md`、`docs/02-设计规范.md` 第 10 节（全部）和第 7 节、`src/design/assets/README.md`「月经记录」、`docs/原型/月经记录/period.tsx.txt` 和 `period.css.txt`、`src/design/assets/flowLever.ts`、`moodBloom.ts`、`src/modules/habits/Makeup.tsx`（照它的写法和加减数字、提示的用法）、`src/components/ui/` 里现成的零件、`src/design/DesignPage.tsx`。

## 二、只能改
- 新文件：`src/modules/period/` 下面（零件、类型、单元测试）、`src/design/showcase/PeriodLogSection.tsx`、`tests/e2e/period-log.spec.ts`。
- 可以改：`src/components/ui/Icon.tsx`（登记 `chart`、`minus`）和图标清单的测试、`src/design/DesignPage.tsx`（只加这一节）、`.gitignore`（只加一行）。
- **不动**：`src/design/assets/`（正式样式和动画，有毛病写进报告）、日历、设置、别的页面、`shared/`、`worker/`、`docs/`。不加依赖。
- 不做：接口、存数据、日历的花期模式、状态卡、弹窗、统计、设置页。这些下一份做。

## 三、要做的
全部是「外面给值、改了就告诉外面」的零件，自己不取数、不存。

1. **类型** `src/modules/period/logTypes.ts`。一天的记录 `DayLog`。以后会换成后台 `shared/` 里的那份，英文名可能有一两个不一样，所以英文名和中文名只能写在这一个文件里，别处都引用它：
   - `flow`: `none | light | medium | heavy | null`
   - `mood`: `happy | calm | sensitive | low | anxious | annoyed | angry | null`
   - `symptoms`: 字符串数组。内置的英文名：痛经 `cramps`、头痛 `headache`、腰酸 `backache`、乳房胀痛 `breast`、长痘 `acne`、腹胀 `bloating`、疲劳 `fatigue`、腹泻 `diarrhea`、失眠 `insomnia`；自己加的写 `custom:<id>`
   - `discharge`: `none | sticky | milky | stretchy | other | null`（无、黏稠、乳白、透明拉丝、其他）
   - `intimacy`: `none | had | null`；`protection`: `condom | pill | other` 可多选，或单独一个 `none`
   - `note`: 文字或 `null`
   - 空（`null`）是「没记」，和「无」（`none`）是两回事，显示、读屏都要分得开。
2. **流量拨杆**：包一层 `attachFlowLever`，两种把手（`bud`、`cloud`）。再点一次已选的那档变回没记，照 README。
3. **心情**：按钮加花盘。心情图**不在仓库里**：用 `import.meta.glob` 从 `src/modules/period/moods/*.webp` 找（文件名就是上面的英文名），有就显示，没有就只显示名字，不能有碎图标、不能报错、不能多发请求。`.gitignore` 加上这个目录下的图。手机返回键能关花盘，照项目里别的浮层的做法。
4. **症状**：内置九种加自己加的，「＋ 自定义」变输入框，最多 8 个字（一个表情算一个字），回车或点别处就保存并选上；空的不存；和内置的或已有的同名就选上那个；输入时自己加的带 ×，点了告诉外面删，外面负责撤销。中文输入法打字中按回车不能当保存。删掉的自定义症状，只在那天本来就选了时还显示。
5. **分泌物、房事和保护措施、备注**：照规范。房事不是「有」时保护措施收起，并告诉外面清空。备注最多 200 字，写多了自动变高；停下来 600 毫秒或离开输入框时才告诉外面；外面的值变了要跟着换，但**正在打字时不能被盖掉**；组件卸载时没交出去的字要交出去。
6. **整张卡** `DayLogForm`：收 `log`、`items`（六项开关）、`handle`、`customSymptoms`、`disabled`、`askCame`（要不要问「这天不在经期里，是来了吗？」）、`onChange(只带改了的那几样)`、`onCame`、`onAddSymptom`、`onRemoveSymptom`。关掉的项不显示。断网（`disabled`）时能看不能点，备注也不能改。同一个页面里会同时放两份（下面的今天、展开的那天），`id`、读屏的名字不能撞。
7. **加减数字** `Stepper`：按住连着变，到头停住并让按钮变灰，松手、移开、失去焦点、切到后台都要停。规范第 10.2 节「先填三样」和第 10.4 节「平时」会用它。
8. **预览页** `/design` 加一节，放一张能真的操作的「今日记录」（状态存在页面里）、两种把手、断网的样子、加减数字。

## 四、测试
单元测试：没记和「无」、同名、字数、表情、输入法回车、备注的几种情况（正在打字时外面变了、卸载时没交出去的字）、保护措施互斥、`Stepper` 各种停法。

e2e（`tests/e2e/period-log.spec.ts`，安卓和苹果两种浏览器都要过）：
1. 拨杆：拖、点刻度、方向键、删除键回到没记；拖的时候页面不跟着滚。
2. 花盘：点开再选、按住滑过去松手、选已选的变没记、Esc 和返回键关掉、关掉后焦点回到按钮、靠屏幕最边上时不超出。
3. 症状：加、选、删；断网时点不动。
4. 宽 320、360、412 三种，字放大到最大那档，都没有横向滚动、没有字被切掉。
5. 没有心情图时没有失败的请求、控制台没有报错。
6. 减少动态效果打开时花盘直接出现。

改坏试验：① 备注卸载时不交；② 没记和「无」当成一样；③ `Stepper` 失去焦点不停；各要有测试失败，再还原。

## 五、最后跑
```
npm run check
npx playwright test tests/e2e/period-log.spec.ts tests/e2e/design.spec.ts tests/e2e/step5-components.spec.ts tests/e2e/csp.spec.ts --trace off
```
红的只重跑红的。

## 六、报告（不超过 500 字）
改了哪些文件；命令结果；每条测试在哪；改坏试验；`DayLogForm` 收哪些东西（把类型贴出来）；没把握的、自己定的，没有就写「无」。
