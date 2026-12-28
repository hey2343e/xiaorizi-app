# 节日装扮 · 接入说明

由设计窗口维护，请不要修改数值。样子和规则见 docs/02 第 8.4 节，能动的原型在 `docs/原型/节日装扮/`。
样子不对或接不上，停下来告诉设计窗口。

## 接入

过节那几天、或者开了「一辈子」时，才用 `import()` 加载 `holiday.ts` 和 `kits.ts`；平常日子不下载。

```ts
const { attachHoliday, PILE_SPEED } = await import('.../holiday/holiday')
const { christmas } = await import('.../holiday/kits')
const piece = attachHoliday(el, 'air', christmas, options)
piece.celebrate() // 零点那一下，三个位置都要叫
piece.destroy()   // 换节日、换设置、卸载时
```

一页放三个空的 `div`，都写 `aria-hidden="true"`：

| 位置 | 放在哪 |
|---|---|
| `line` | `.hd-paper` 的第一个孩子 |
| `air` | `.hd-paper` 的最后一个孩子。必须是直接的孩子，`main` 也是；它自己去找这一页的卡片、便利贴和 `.hd-nav` |
| `hat` | 大标题 `h1` 里面，最后 |

- 设置改了，三个都先 `destroy()` 再重新 `attachHoliday`。
- 页面内容增减、宽度变化不用管，它自己会跟上。
- 底部导航切页面时，`air` 不用重新挂。堆积看到网址的路径变了会自己清空，从头堆；晚出来的卡片也从空的开始堆。
- `line` 占 32px 高，页面内容往下让。刘海高度默认用 `env(safe-area-inset-top)`，要改就设 `--fest-top`。

## 设置怎么对应

| 设置 | 传什么 |
|---|---|
| 节日装扮关 | 不要加载 |
| 挂饰晃动、飘动、烟花关 | `off` 里分别写 `'sway'`、`'drift'`、`'fireworks'` |
| 堆积：不堆 | `off` 里写 `'pile'` |
| 堆积：慢、正常、快 | `speed: PILE_SPEED.slow / normal / fast` |

`amount`、`over` 是出图时用的，不要传。

## 哪一套

| 节日 | `kits.ts` 里的名字 |
|---|---|
| 圣诞 | `christmas` |
| 12月30日、31日 | `newYear(今年, 明年)`，零点叫 `celebrate()`，旗子会翻到明年 |
| 元旦第一次打开 | `newYear(去年, 今年)`，过 1.1 秒叫 `celebrate()` |
| 元旦，已经放过 | `newYear(今年)` |
| 春节、元宵、情人节、儿童节 | `springFestival`、`lanternFestival`、`valentine`、`childrensDay` |
| 端午、七夕、中秋、国庆、万圣夜 | `dragonBoat`、`qixi`、`midAutumn`、`nationalDay`、`halloween` |

`newYear()` 每次叫都是新的一套，要存起来用，不要每次渲染都叫。
选「一辈子」的那一下，新的一套接上以后叫一次 `celebrate()`。

## 换和加（设计窗口做）

- 换图案：改 `art.ts`、`figures.ts` 里那一个。颜色只用 `holiday.css` 开头的 `--fest-*`，两种底色一起变。
- 加节日：在 `kits.ts` 加一套，挑几种效果拼起来。
- 换堆的时候怎么落：图案上写 `fall`，`heavy` 是沉的、颠两下坐稳，`light` 是左右荡着落，不写是匀速转着落。
- 加效果：照 `effect.ts` 的约定写一个新文件，放进要用的那一套。`kind` 决定归哪个开关管。

| 文件 | 管什么 |
|---|---|
| `drift.ts` | 飘落、翻着落、左右荡着落、往上升 |
| `release.ts` | 点空白处放飞一个 |
| `fireworks.ts` | 烟花 |
| `pile.ts` | 堆积，和手指拨 |
| `single-dog.svg` | 「单身狗保护计划」的插图，96 × 88，用 `?raw` 或 `<img>` 之外的内联方式放，颜色才会跟着变 |

## 要保证的

- 只动 `transform` 和 `opacity`，不挡点按，不出现横向滚动条。
- 「减少动态效果」时没有东西在动。
- `destroy()` 以后页面上一个 `.hd-fest` 都不剩。
- 电脑上把 CPU 放慢 4 倍量，全开约占 20%（圣诞，今天页和日历页）。真手机还没量，验收时要看。
