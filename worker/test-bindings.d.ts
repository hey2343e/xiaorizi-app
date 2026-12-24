interface TestMigration {
  name: string
  queries: string[]
}

declare global {
  namespace Cloudflare {
    interface Env {
      TEST_MIGRATIONS: TestMigration[]
    }
  }
}

export {}
