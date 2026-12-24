# 花期切换动画 · 接入说明

`flowerTransition.ts` 是定稿代码，由设计窗口维护。**直接使用，不要重写、不要改数值。**
TypeScript 严格模式通过；没有第三方依赖；不发起网络请求，只加载传入的两张本地图集。

展示页 `/design` 已接入（0-06）；日历页在花期模式的任务里接。两处用法相同。

## 启动

```ts
import { preloadFlowers, playFlowerTransition, cancelFlowerTransition } from './flowerTransition';
import pink from './flowers-pink.webp';
import yellow from './flowers-yellow.webp';

preloadFlowers({ pink, yellow }); // 进入日历页时，可重复调用

void playFlowerTransition({
  toFlower: next,                    // true = 进入花期
  layers: [pageElement, navElement], // 要定格的旧画面，从下到上
  onSwitch: () => flushSync(() => setMode(next)), // 真正切换模式
});
```

`playFlowerTransition` 返回 Promise，最后一片花瓣落完（约 3.6 秒）或被中止时完成。**画面在 1.35 秒时已经切换完，不要等 Promise 才让用户操作。**`onSwitch` 每次调用一定执行，且只执行一次；它抛出的错误会原样抛出。

## 中途停止

`cancelFlowerTransition()`：立刻停在新画面，可重复调用。离开日历页（组件卸载）时必须调用。

## 结束后清理什么

正常结束、中途停止、转屏、过慢时都会自动清理：两个临时元素（带 `data-flower-transition`）、requestAnimationFrame、resize 监听。
内存里会保留两张图集和缩好的小图，供下次使用。页面自身的样式、滚动位置和焦点都不改动。

## 已处理的情况

| 情况 | 结果 |
|---|---|
| 减少动态效果 | 直接切换，不创建临时元素 |
| 连续快速点击 | 上一次立刻结束，播放新的一次；最终模式正确 |
| canvas 不可用、图片没加载好、复制旧画面失败 | 直接切换 |
| 掉帧（平均低于约 28 帧） | 先把画布像素比降到 1，还慢就只画一半的花；总时长不变 |
| 严重卡顿（平均每帧超过 80ms） | 提前结束，停在新画面 |
| 读屏 | 旧画面副本是 aria-hidden + inert，并去掉 id、name、for、data-testid、aria-live，里面的控件不能获得焦点；读屏只有一份内容 |
| 转屏 | 立刻结束 |

## 为什么不卡

旧画面副本只画一次。渐变边固定不变，动画只移动它的位置，里面的画面反方向移动，看起来就不动。**不要改回每帧改 `mask-image` 的写法**：那样每帧都要重画旧画面，手绘边框多的地方会明显卡（2026-12-22 用户在手机上发现）。

## 为什么点了不会顿

- 只复制屏幕里看得到的部分，页面再长也不会更慢。图集在图片加载好以后趁空闲切好，不等到点按钮。
- 剩下的停顿是 `onSwitch` 本身：页面换颜色、重新渲染要多久，就停多久。所以 `onSwitch` 里只做切换，不要请求数据、不要读 `getComputedStyle`；页面里跟模式无关的部分不要跟着重新渲染。
- 固定在屏幕上的元素（底部导航、悬浮按钮）要单独放进 `layers`，不要放在会滚出屏幕的容器里，否则可能不会被复制到。

## 接入时必须注意

1. **onSwitch 返回时新画面必须已在 DOM 里。** React 用 `flushSync`，或返回一个更新完成后才完成的 Promise。
2. **花期模式的 class / data 属性要加在 layers 的元素自己身上，** 不能只加在 html 或 body 上，否则旧画面的副本会跟着变色。做不到就停下来问设计窗口。body 的底色由代码自动记录，不受影响。
3. 切换瞬间，关掉 layers 和 body 的颜色 transition。
4. 不要用 `#id` 写 layers 里面的样式，副本没有 id。
5. 临时元素的层级是 1000 和 1001。如果项目里导航或弹窗比它更高，告诉设计窗口。
6. 读屏提示由页面负责：「已切换到花期模式」/「已回到普通日历」。

## 建议 DSH 写的测试

- 减少动态效果、图片未加载、canvas 返回 null：onSwitch 执行一次，没有残留元素。
- 连点 5 次：onSwitch 执行 5 次，结束后没有残留元素。
- 1.35 秒后只剩花瓣（一个临时元素），约 3.6 秒后全部移除。
- 播放中取消或卸载：没有残留元素，Promise 完成。
- 播放中读屏树里没有重复内容。

真机验收：390 宽，25% / 50% / 75% 各截一张，进入和返回共 6 张，给设计窗口；用户在 Redmi Turbo 4 + Edge 连点 5 次。
