/** 弹窗里的小工具：滚到当前最上面那一层的第一个出错输入框。 */
export function scrollToFirstFieldError(): void {
  requestAnimationFrame(() => {
    const sheets = [
      ...document.querySelectorAll<HTMLElement>('.hd-sheet'),
    ]
    const top = sheets[sheets.length - 1]
    const target =
      top?.querySelector<HTMLElement>('.hd-field__error') ??
      document.querySelector<HTMLElement>('.hd-field__error')
    target?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}
