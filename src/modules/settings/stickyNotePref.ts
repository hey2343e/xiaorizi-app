/** 「粘住便利贴的角」偏好，先存浏览器本地；0-11 再改成存服务器。 */
export const STICKY_NOTE_FLAT_KEY = 'xiaorizi.noteFlat'

/** 只有明确的开才是开，其他坏值、空值都当作关。 */
export function parseNoteFlat(raw: string | null): boolean {
  return raw === '1'
}

export function loadNoteFlat(): boolean {
  try {
    return parseNoteFlat(localStorage.getItem(STICKY_NOTE_FLAT_KEY))
  } catch {
    return false
  }
}

export function saveNoteFlat(flat: boolean): void {
  try {
    localStorage.setItem(STICKY_NOTE_FLAT_KEY, flat ? '1' : '0')
  } catch {
    // 存储不可用时静默当作关闭，不报错
  }
}
