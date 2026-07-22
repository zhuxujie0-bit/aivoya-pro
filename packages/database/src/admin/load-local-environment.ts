import { config as loadEnv } from 'dotenv'
import { fileURLToPath } from 'node:url'

const projectRootUrl = new URL('../../../../', import.meta.url)

/**
 * Local operator commands must work from a clean checkout. Existing process
 * variables win, then an uncommitted .env, then the committed development
 * defaults in .env.example fill any remaining gaps.
 */
export function loadLocalEnvironment(): void {
  loadEnv({ path: fileURLToPath(new URL('.env', projectRootUrl)), quiet: true })
  loadEnv({ path: fileURLToPath(new URL('.env.example', projectRootUrl)), quiet: true })
}
