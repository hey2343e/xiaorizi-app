/** 放飞：点一下空白处，从手指那里升起一个。由设计窗口维护，请不要修改数值。约定见 effect.ts。 */
import type { Art } from './art'
import { frontLayer, node, pick, rand } from './effect'
import type { Effect } from './effect'

/** 按到按钮、卡片不算，滑动也不算 */
export const release = (arts: readonly Art[]): Effect => ({
  kind: 'drift',
  start: ({ sky, page, still }) => {
    if (still) return { destroy: () => {} }
    const top = frontLayer(sky) // 画在卡片前面，看得见它飞走
    let from: { x: number; y: number } | null = null
    const press = (e: PointerEvent): void => { from = { x: e.clientX, y: e.clientY } }
    const lift = (e: PointerEvent): void => {
      const at = e.target, moved = !from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8
      from = null
      if (moved || !(at instanceof Element) || !page?.contains(at) || at.closest('a, button, input, label, .hd-card, .hd-alert, .hd-note') || top.childElementCount > 11) return
      const box = sky.getBoundingClientRect(), a = pick(arts) ?? arts[0]!, s = rand(0.95, 1.25), w = a.w * s, h = a.h * s, x = e.clientX - box.left - w / 2, y = e.clientY - box.top - h * 0.8, far = y + h + 20, side = rand(-34, 34), sway = rand(5, 10)
      const one = node('hd-fest-loose', { left: '0', top: '0', width: `${w.toFixed(1)}px`, height: `${h.toFixed(1)}px` }, a.svg)
      top.append(one)
      // 刚松手慢一点，再稳稳地升
      const frames = Array.from({ length: 13 }, (_, k): Keyframe => { const p = k / 12; return { transform: `translate(${(x + side * p + sway * Math.sin(p * 11)).toFixed(1)}px,${(y - far * p ** 1.3).toFixed(1)}px) rotate(${(5 * Math.cos(p * 11) * Math.min(1, p * 6)).toFixed(1)}deg)`, opacity: k ? 1 : 0.3 } })
      one.animate(frames, { duration: 2200 + far * 9, easing: 'linear' }).onfinish = () => one.remove()
    }
    document.addEventListener('pointerdown', press, { passive: true })
    document.addEventListener('pointerup', lift, { passive: true })
    return {
      destroy: () => {
        top.remove()
        document.removeEventListener('pointerdown', press)
        document.removeEventListener('pointerup', lift)
      },
    }
  },
})
