// 只在选「在另一台」时才加载这个文件，把 qrcode-generator 拆成单独的代码块。
import { useMemo } from 'react'
import qrcode from 'qrcode-generator'

const QUIET_ZONE = 4

interface QrGeometry {
  size: number
  path: string
}

function buildQrGeometry(url: string): QrGeometry {
  const qr = qrcode(0, 'M')
  qr.addData(url)
  qr.make()
  const count = qr.getModuleCount()
  const size = count + QUIET_ZONE * 2
  let path = ''
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (!qr.isDark(row, col)) continue
      path += `M${col + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`
    }
  }
  return { size, path }
}

export function QrCode({ url }: { url: string }) {
  const geometry = useMemo(() => buildQrGeometry(url), [url])
  return (
    <svg
      viewBox={`0 0 ${geometry.size} ${geometry.size}`}
      role="img"
      aria-label="绑定微信的二维码"
    >
      <path d={geometry.path} fill="currentColor" />
    </svg>
  )
}
