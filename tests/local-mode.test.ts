import { afterEach, describe, expect, it } from 'vitest'
import { saveOriginAllowed } from '../src/lib/page-save-request'

const ORIGIN = 'http://127.0.0.1:3000'

function request(origin: string | null) {
  const headers = new Headers()
  if (origin) headers.set('origin', origin)
  return new Request(`${ORIGIN}/api/pages/save`, { method: 'POST', headers })
}

describe('local mode save origin', () => {
  const previousMode = process.env.ATLAS_LOCAL_MODE
  const previousUrl = process.env.BETTER_AUTH_URL

  afterEach(() => {
    if (previousMode === undefined) delete process.env.ATLAS_LOCAL_MODE
    else process.env.ATLAS_LOCAL_MODE = previousMode
    if (previousUrl === undefined) delete process.env.BETTER_AUTH_URL
    else process.env.BETTER_AUTH_URL = previousUrl
  })

  it('still requires the configured origin when local mode is off', () => {
    delete process.env.ATLAS_LOCAL_MODE
    process.env.BETTER_AUTH_URL = ORIGIN
    expect(saveOriginAllowed(request(ORIGIN))).toBe(true)
    expect(saveOriginAllowed(request('http://evil.example'))).toBe(false)
    expect(saveOriginAllowed(request(null))).toBe(false)
  })

  it('allows only a loopback origin when local mode has no BETTER_AUTH_URL', () => {
    process.env.ATLAS_LOCAL_MODE = '1'
    delete process.env.BETTER_AUTH_URL
    expect(saveOriginAllowed(request('http://127.0.0.1:3000'))).toBe(true)
    expect(saveOriginAllowed(request('http://localhost:5173'))).toBe(true)
    expect(saveOriginAllowed(request('http://[::1]:3000'))).toBe(true)
    expect(saveOriginAllowed(request('http://evil.example'))).toBe(false)
    expect(saveOriginAllowed(request(null))).toBe(false)
  })

  it('keeps the exact origin check in local mode when BETTER_AUTH_URL is set', () => {
    process.env.ATLAS_LOCAL_MODE = '1'
    process.env.BETTER_AUTH_URL = ORIGIN
    expect(saveOriginAllowed(request(ORIGIN))).toBe(true)
    expect(saveOriginAllowed(request('http://localhost:5173'))).toBe(false)
    expect(saveOriginAllowed(request('http://evil.example'))).toBe(false)
  })
})
