// 懒加载页面下载失败时浏览器给出的错误信息不一样，统一在这里认。
// 只认「模块文件下载不到」这一类，别的错误要照原样抛出去。
const MODULE_LOAD_ERROR_PATTERNS: readonly RegExp[] = [
  /failed to fetch dynamically imported module/i,
  /error loading dynamically imported module/i,
  /failed to load module script/i,
  /importing a module script failed/i,
  /unable to preload css/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
]

export function isModuleLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error.name === 'ChunkLoadError') return true
  return MODULE_LOAD_ERROR_PATTERNS.some((pattern) =>
    pattern.test(error.message),
  )
}
