import { config as loadEnv } from 'dotenv'
import { fileURLToPath } from 'node:url'
import { defineConfig, env } from 'prisma/config'

const projectRootUrl = new URL('./', import.meta.url)

// The uncommitted local file wins, while .env.example lets a clean checkout
// generate and typecheck Prisma artifacts without a live database connection.
loadEnv({ path: fileURLToPath(new URL('.env', projectRootUrl)), quiet: true })
loadEnv({ path: fileURLToPath(new URL('.env.example', projectRootUrl)), quiet: true })

export default defineConfig({
  schema: 'packages/database/prisma/schema.prisma',
  migrations: { path: 'packages/database/prisma/migrations' },
  datasource: {
    url: env('DATABASE_URL'),
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
})
