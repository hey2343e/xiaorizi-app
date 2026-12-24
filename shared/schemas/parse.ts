/** 读取数据库里的 JSON 文本或已解析的值；损坏时返回 null。 */
export function parseJsonValue(raw: unknown): unknown {
  if (raw === null || raw === undefined) return null
  if (typeof raw !== 'string') return raw
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

export function asRecord(raw: unknown): Record<string, unknown> | null {
  const value = parseJsonValue(raw)
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null
  }
  return value as Record<string, unknown>
}

export function asArray(raw: unknown): unknown[] | null {
  const value = parseJsonValue(raw)
  return Array.isArray(value) ? value : null
}
