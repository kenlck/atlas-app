import { getRequestHeaders } from '@tanstack/react-start/server'
import { getAuth } from './auth'
import { assertApiSession } from './gate'
import { unauthorized } from './http'
import { isLocalMode } from './local-mode'
import { ensureLocalUser } from './local-user'

const localSessionToken = crypto.randomUUID()

export async function readSession() {
  if (isLocalMode()) {
    const row = await ensureLocalUser()
    const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    return {
      session: {
        id: 'local-session',
        userId: row.id,
        expiresAt,
        token: localSessionToken,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ipAddress: null,
        userAgent: null,
      },
      user: {
        id: row.id,
        name: row.name,
        email: row.email,
        emailVerified: true,
        image: row.image,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        mustChangePassword: false,
      },
    }
  }
  const auth = getAuth()
  return auth.api.getSession({ headers: getRequestHeaders() })
}

export async function requireSession() {
  const session = await readSession()
  if (!session) unauthorized()
  return session
}

export async function requireUnlockedSession() {
  const session = await requireSession()
  const extra = session.user as { mustChangePassword?: boolean }
  assertApiSession({
    hasSession: true,
    mustChangePassword: Boolean(extra.mustChangePassword),
  })
  return session
}
