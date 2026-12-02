// Local mode is off unless this variable is exactly `1` (after trimming).
// `true`, `yes`, and `0` leave the current auth and database in place.
export const LOCAL_MODE_ENV = 'ATLAS_LOCAL_MODE'

export function isLocalMode(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env[LOCAL_MODE_ENV]?.trim() === '1'
}
