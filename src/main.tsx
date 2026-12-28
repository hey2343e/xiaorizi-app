// 必须最先加载：在第一次 zod 校验前关掉 eval 探测，避免触发 CSP 违规。
import './lib/zodJitless.ts'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import App from './App.tsx'
import { initTheme } from './design/themes'
import { initInstall } from './lib/install.ts'
import { PwaUpdatePrompt } from './modules/pwa/PwaUpdatePrompt.tsx'

// 最早接住 beforeinstallprompt 和 appinstalled，别等页面渲染完。
initInstall()

// 在第一帧渲染前应用与 index.html 同步脚本完全一致的解析结果。
initTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
      <PwaUpdatePrompt />
    </BrowserRouter>
  </StrictMode>,
)
