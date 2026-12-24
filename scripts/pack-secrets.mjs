// 解析 .dev.vars 中真正的值，并检查打包产物里是否出现这些值。
// 纯函数，不访问文件系统，pack-pages 与测试共用。

/**
 * @param {string} content .dev.vars 文件内容
 * @returns {string[]} 去掉引号和行尾注释后的真实值
 */
export function parseDevVarsValues(content) {
  const values = []
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const equals = line.indexOf('=')
    if (equals < 0) continue
    const raw = line.slice(equals + 1).trim()
    if (!raw) continue

    let value
    const quote = raw[0]
    if (quote === '"' || quote === "'") {
      let parsed = ''
      let index = 1
      let closed = false
      while (index < raw.length) {
        const char = raw[index]
        if (char === '\\' && index + 1 < raw.length) {
          const next = raw[index + 1]
          if (next === 'n') parsed += '\n'
          else if (next === 'r') parsed += '\r'
          else if (next === 't') parsed += '\t'
          else parsed += next
          index += 2
          continue
        }
        if (char === quote) {
          closed = true
          break
        }
        parsed += char
        index += 1
      }
      value = closed ? parsed : raw.slice(1)
    } else {
      const hash = raw.indexOf('#')
      value = (hash >= 0 ? raw.slice(0, hash) : raw).trim()
    }
    if (value.length > 0) values.push(value)
  }
  return values
}

/**
 * 找出包含任一密钥值的文件（返回文件路径，不返回值本身）。
 * @param {string[]} values
 * @param {Array<{ path: string; content: string }>} files
 * @returns {string[]}
 */
export function findLeakedSecretFiles(values, files) {
  const hits = new Set()
  for (const value of values) {
    if (!value) continue
    for (const file of files) {
      if (file.content.includes(value)) hits.add(file.path)
    }
  }
  return [...hits]
}
