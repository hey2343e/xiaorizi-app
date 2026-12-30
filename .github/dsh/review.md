# 检查任务：「今日记录」的界面零件（还没接接口）

你是检查的人，没有参与写这段代码。**只看、只试、只报告，不修产品代码。** 临时改坏的、临时脚本，做完都会被丢掉，不用提交。全程用中文。

- **每查完一条，马上把结论追加到仓库根目录的 `检查报告.md`**，再查下一条。工具要直接调用，不要把调用写成文字。
- 自己一个人查，不开子代理。总时间 45 分钟，36 分钟时开始写报告。没查完的写「没查」，不要编；没有实际跑过的，写明「只看了代码」。命令输出先截短再看，不要把整份日志、整个大文件读进来。
- 不要部署，不要推送，不要连线上环境。报告会公开：不写真实姓名、网址、密钥，例子都编。
- 会丢掉写的东西、记错、点不了、关不掉、挡住别的，算「必须修」；别的写进「可以以后修」。

看 `git diff 1945db4 3c47e52`（不看 `.github/`）。要求全文在工作区的 `.github/dsh/task.md`。样子和规则在 `docs/02` 第 10.1 节、`src/design/assets/README.md`「月经记录」、`docs/原型/月经记录/`。在 `/design` 那一节里真的点，安卓、苹果两种浏览器都试。

1. **没记和「无」**：每一项从没记到有、再点一次变回没记，显示、读屏、告诉外面的值三处一致。
2. **流量拨杆**：拖、点刻度、方向键、删除键；拖到一半手指移出、来电话那种中断（pointercancel）、两根手指；拖的时候页面不滚，拨杆外面照常能滚；外面的值变了跟着变，正在拖时不打架；两种把手互换。
3. **心情花盘**：点开再选、按住滑过去松手、滑到「取消」、Esc、返回键（返回键只关花盘，不离开页面；连开关 5 次再按返回，历史记录没乱）；四个角落都不出屏幕；开着时外面的值变了、组件被拿掉，没有留下的东西和报错；没有图时没有碎图和失败的请求，放一张假图进去能显示、`git status` 看不到它。
4. **症状**：中文输入法打字中按回车不保存；回车紧跟着失去焦点只加一次；空的、只有空格、9 个字、8 个表情、和内置的同名、和已有的同名、和删掉的同名；删掉的只在当天选过时显示；`onAddSymptom` 要求马上返回新的一项，说说以后接网络时失败会怎样。
5. **备注**：打字中外面的值变了不盖掉；600 毫秒内关掉页面、切后台、组件卸载，写的都交出去，而且只交一次；改了又改回原样；200 个字和 200 个表情；粘贴超长的；断网时不能改，断网那一下正在打的字不丢。
6. **房事**：改掉「有」以后保护措施清空；「没有」和别的互斥。
7. **加减数字**：按住连着变，到头停；松手、移开、失去焦点、切后台、按钮变灰的那一下都停；键盘能用；外面的值中途变了不跳。
8. **两份同时放**：`id`、读屏名字不撞，一份在拖不影响另一份。
9. 宽 320、360、412，字最大那档，浅色深色：没有横向滚动、没有切字、能点的都不小于 44px。减少动态效果时花盘直接出现。
10. 只动了允许动的文件；没有多加依赖；没改 `src/design/assets/`。
11. 挑三处改坏试测试管不管得住。

跑：`npm run check`、`npx playwright test tests/e2e/period-log.spec.ts tests/e2e/design.spec.ts tests/e2e/components.spec.ts tests/e2e/csp.spec.ts --trace off`，两个不要同时跑。红的先单独再跑 3 次，写明几次红。

## 报告（不超过 500 字）

全部查完以后的最后一次回答就是报告。第一行写：通过 / 不通过。然后：必须修（怎么做会出错 → 看到什么 → 应该是什么 → 哪一行 → 怎么确认的）；可以以后修，一句一条；上面每条的结果；跑过的命令和结果。

---

写代码的人的报告：

DSH 报告
【换了备用】
**文件**：新增 `src/modules/period/`（`logTypes.ts`、`logLogic.ts`、`noteController.ts`、`stepperHold.ts`、`FlowLever/MoodBloom/Symptoms/NoteField/Stepper/DayLogForm.tsx`、3 个单测）、`src/design/showcase/PeriodLogSection.tsx`、`tests/e2e/period-log.spec.ts`；修改 `Icon.tsx`/`Icon.test.ts`、`DesignPage.tsx`、`.gitignore`。已分 3 次 `[功能]` 提交。
**命令结果**：`npm run check` 通过（1262 条单测；3 条既有 warning）；指定 e2e 72 条通过（android-chromium、iphone-webkit；需 `PLAYWRIGHT_BROWSERS_PATH=.playwright`）。
**测试位置**：单测 `logLogic.test.ts`（没记/无、同名、字数表情、输入法、保护措施）、`noteController.test.ts`（备注）、`stepperHold.test.ts`（各停法）、`Icon.test.ts`；e2e `period-log.spec.ts`（拨杆、花盘及边/返回/减少动态/无图无报错、症状与断网、320/360/412 大字、双表单 id 名）。
**改坏试验**：① `destroy()` 不提交→备注卸载测试失败；② `flowLabel(null)` 返回「无」→没记/无测试失败；③ `blur` 不停→Stepper 测试失败；均已还原。
**DayLogForm 入参**：
```ts
{
  log: DayLog; items: LogItems; handle: FlowHandle;
  customSymptoms: readonly CustomSymptom[];
  disabled?: boolean; askCame?: boolean;
  onChange: (patch: Partial<DayLog>) => void;
  onCame?: () => void;
  onAddSymptom: (name: string) => CustomSymptom;
  onRemoveSymptom: (id: string) => void;
  id?: string; label?: string;
}
```
**自己定的/风险**：`CustomSymptom` 为 `{id,name,deleted?}`，`onAddSymptom` 返回新项；额外加可选 `id/label` 以区分同页两份表单的读屏名字。素材 `handdrawn.css` 的 `.hd-grow` 镜像与输入框边框/内边距差 2px，多行时 textarea `scrollHeight` 比 `clientHeight` 多 2px（未见字形被切；未改素材，测试留 2px 容差）。
【用量】请求 78 次；输入 182,760，命中缓存 15,964,416，输出 128,422，合计 16,275,598 token

