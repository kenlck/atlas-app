import { trustedProxyHops } from './client-ip'
import { isLocalMode } from './local-mode'

const REQUIRED_IN_PRODUCTION = [
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_URL',
  'ADMIN_API_SECRET',
] as const

export function assertProductionEnv() {
  // globalThis keeps this a runtime read. Nitro replaces process.env.NODE_ENV
  // with the literal "production" and would otherwise drop the guard.
  const nodeEnv = (globalThis as { process?: { env?: { NODE_ENV?: string } } })
    .process?.env?.NODE_ENV
  if (nodeEnv !== 'production') return
  if (isLocalMode()) {
    throw new Error('ATLAS_LOCAL_MODE cannot be enabled in production')
  }
  for (const name of REQUIRED_IN_PRODUCTION) {
    const value = process.env[name]
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`${name} is required`)
    }
    if (name === 'BETTER_AUTH_SECRET' && value.length < 32) {
      throw new Error('BETTER_AUTH_SECRET must be at least 32 characters')
    }
  }
  trustedProxyHops()
}
