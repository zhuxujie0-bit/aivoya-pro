import type { AuthContext } from '../auth/auth-context.js'
import type { SessionPrincipal } from '../auth/session-principal.js'

declare global {
  namespace Express {
    interface Request {
      principal?: SessionPrincipal
      auth?: AuthContext
      requestId?: string
      sessionToken?: string
    }
  }
}

export {}
