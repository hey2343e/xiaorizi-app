import {
  DEFAULT_THEME,
  STORAGE_KEY,
  isMarker,
  parseStoredTheme,
  resolvePaper,
} from '../../shared/logic/theme'
import type { Base, Marker, StoredTheme } from '../../shared/logic/theme'

export interface PreviewTheme {
  marker: Marker
  base: Base
}

let currentMarker: Marker = DEFAULT_THEME.marker
let currentBase: Base = DEFAULT_THEME.base
let mode: 'stored' | 'preview' = 'stored'
let systemListenerReady = false
let flowerMode = false

export function getSystemDark(): boolean {
  try {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    )
  } catch {
    return false
  }
}

function setThemeColor(color: string): void {
  let metas: HTMLMetaElement[]
  try {
    metas = Array.from(
      document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]'),
    )
  } catch {
    metas = []
  }
  if (metas.length === 0) {
    try {
      const meta = document.createElement('meta')
      meta.setAttribute('name', 'theme-color')
      meta.setAttribute('content', color)
      document.head.appendChild(meta)
    } catch {
      // 无 DOM（测试环境）时忽略
    }
    return
  }
  for (const meta of metas) {
    meta.setAttribute('content', color)
  }
}

function getThemeColor(): string {
  const varName = flowerMode ? '--flower-paper' : '--paper'
  let color: string
  try {
    color = getComputedStyle(document.documentElement)
      .getPropertyValue(varName)
      .trim()
  } catch {
    color = ''
  }
  if (!color) {
    let dark: boolean
    try {
      dark = document.documentElement.getAttribute('data-paper') === 'dark'
    } catch {
      dark = false
    }
    if (flowerMode) {
      color = dark ? '#2A2124' : '#F8EAED'
    } else {
      color = dark ? '#22211E' : '#F4F0E6'
    }
  }
  return color
}

function syncThemeColor(): void {
  setThemeColor(getThemeColor())
}

/** 页面级花期状态切换时调用：theme-color 改用 --flower-paper 或恢复 --paper。 */
export function setFlowerMode(active: boolean): void {
  flowerMode = active
  syncThemeColor()
}

function applyPaperAttributes(marker: Marker, paper: 'light' | 'dark'): void {
  const root = document.documentElement
  root.setAttribute('data-paper', paper)
  root.setAttribute('data-marker', marker)
  syncThemeColor()
}

function ensureSystemListener(): void {
  if (systemListenerReady) return
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return
  }
  systemListenerReady = true

  const media = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = (): void => {
    if (mode !== 'stored' || currentBase !== 'system') return
    applyPaperAttributes(currentMarker, resolvePaper('system', media.matches))
  }
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', onChange)
  } else if (typeof media.addListener === 'function') {
    media.addListener(onChange)
  }
}

/** 读取 localStorage 中的主题；任何异常或非法内容都安全回退。 */
export function loadTheme(): StoredTheme {
  try {
    return parseStoredTheme(localStorage.getItem(STORAGE_KEY))
  } catch {
    return { ...DEFAULT_THEME }
  }
}

/** 保存主题；存储不可用时静默忽略。 */
export function saveTheme(theme: StoredTheme): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme))
  } catch {
    // localStorage 不可用（如隐私模式、配额满），忽略
  }
}

/** 保存并立即应用到当前文档（设置页选底色、马克笔时用）。 */
export function saveAndApplyTheme(theme: StoredTheme): void {
  saveTheme(theme)
  applyTheme(theme)
}

/** 应用用户存储的主题（读取后不写回存储）。 */
function applyTheme(theme: StoredTheme): void {
  mode = 'stored'
  currentMarker = theme.marker
  currentBase = theme.base
  applyPaperAttributes(currentMarker, resolvePaper(currentBase, getSystemDark()))
  ensureSystemListener()
}

/** 应用服务器或缓存里的用户主题；正在展示页预览时不要盖掉预览。 */
export function applyUserTheme(theme: StoredTheme): void {
  if (mode === 'preview') return
  applyTheme(theme)
}

/** 初始化：读取并应用主题，返回当前主题。不写回存储。 */
export function initTheme(): StoredTheme {
  const theme = loadTheme()
  applyTheme(theme)
  return theme
}

/** 展示页预览：只改当前文档的属性，不写存储。 */
export function applyPreviewTheme(
  preview: PreviewTheme,
  systemDark: boolean = getSystemDark(),
): void {
  mode = 'preview'
  currentMarker = preview.marker
  currentBase = preview.base
  applyPaperAttributes(
    preview.marker,
    resolvePaper(preview.base, systemDark),
  )
}

/** 离开展示页或预览结束时，恢复到用户存储的主题（不写存储）。 */
export function restoreStoredTheme(): void {
  applyTheme(loadTheme())
}

/** 解析 /design 的网址参数；非法值忽略，base 保留 system/light/dark。 */
export function resolvePreviewTheme(
  search: string,
  stored: StoredTheme,
): PreviewTheme {
  const params = new URLSearchParams(search)
  const markerParam = params.get('marker')
  const baseParam = params.get('base')
  const base: Base =
    baseParam === 'system' || baseParam === 'light' || baseParam === 'dark'
      ? baseParam
      : stored.base
  return {
    marker: isMarker(markerParam) ? markerParam : stored.marker,
    base,
  }
}
