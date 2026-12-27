import { z } from 'zod'

// zod 默认会用 Function('') 探测能否 eval；严格 CSP 会挡住它并发出
// securitypolicyviolation。用官方开关关掉探测，在第一次校验之前生效。
z.config({ jitless: true })
