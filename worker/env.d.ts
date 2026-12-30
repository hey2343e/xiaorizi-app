// 密钥只放在 .dev.vars（本地）与 Cloudflare Secrets（线上），类型上允许缺省：
// 缺省时 /api/ 返回 503。这里的声明与 wrangler 生成的 worker-configuration.d.ts 合并。
export {}

declare global {
  interface Env {
    SESSION_PEPPER?: string
    SETUP_TOKEN?: string
    ENCRYPTION_KEY?: string
    ASSISTANT_SEND_URL?: string
    ASSISTANT_SEND_KEY?: string
    /** 定时程序可选的服务绑定：只用于发微信助理，别的请求照旧走全局 fetch。 */
    ASSISTANT?: Fetcher
    ASSETS?: Fetcher
    /** 自动备份与备份状态用的 KV；没绑时定时任务照常跑，只是不备份。 */
    BACKUP?: KVNamespace
  }
  namespace Cloudflare {
    interface Env {
      /** 测试与定时程序里的 KV 绑定。 */
      BACKUP?: KVNamespace
    }
  }
}
