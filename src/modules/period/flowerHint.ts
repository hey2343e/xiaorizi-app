// 「点点小花」首次提示：按人记在手机上，点过一次小花的账号以后不再出现。
const KEY_PREFIX = 'xiaorizi.period.flowerHint.'

export function flowerHintStorageKey(username: string | null): string {
  return `${KEY_PREFIX}${username ?? ''}`
}

export function hasSeenFlowerHint(username: string | null): boolean {
  if (username === null || username === '') return true
  try {
    return window.localStorage.getItem(flowerHintStorageKey(username)) === '1'
  } catch {
    return false
  }
}

export function markFlowerHintSeen(username: string | null): void {
  if (username === null || username === '') return
  try {
    window.localStorage.setItem(flowerHintStorageKey(username), '1')
  } catch {
    // 存不了就这次打开期间先记住，下次再说。
  }
}
