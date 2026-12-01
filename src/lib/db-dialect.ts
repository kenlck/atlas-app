import { resolve } from 'node:path'

export type DbDialect = 'postgres' | 'sqlite'

const DEFAULT_SQLITE_PATH = './atlas.db'

export function getDbDialect(
  env: Record<string, string | undefined> = process.env,
): DbDialect {
  const rawDialect = env.DB_DIALECT?.trim().toLowerCase()
  if (rawDialect) {
    if (rawDialect === 'sqlite') return 'sqlite'
    if (rawDialect === 'postgres' || rawDialect === 'postgresql') {
      return 'postgres'
    }
    throw new Error(
      `Unsupported DB_DIALECT "${rawDialect}" (expected "postgres" or "sqlite")`,
    )
  }

  const rawUrl = env.DATABASE_URL?.trim()
  if (rawUrl) {
    const lower = rawUrl.toLowerCase()
    if (
      lower === ':memory:' ||
      lower.startsWith('file:') ||
      lower.startsWith('sqlite:')
    ) {
      return 'sqlite'
    }
  }
  return 'postgres'
}

export function isSqlite(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return getDbDialect(env) === 'sqlite'
}

export type SqliteTarget = {
  /** URL normalized for @libsql/client (e.g. `file:./atlas.db` or `:memory:`). */
  url: string
  /** Resolved local filesystem path, or `null` for an in-memory database. */
  filePath: string | null
}

export function resolveSqliteTarget(raw?: string): SqliteTarget {
  const trimmed = (raw ?? process.env.DATABASE_URL ?? '').trim()
  const value = trimmed || DEFAULT_SQLITE_PATH
  const lower = value.toLowerCase()

  if (
    lower === ':memory:' ||
    lower === 'file::memory:' ||
    lower === 'sqlite::memory:' ||
    lower === 'sqlite://:memory:'
  ) {
    return { url: ':memory:', filePath: null }
  }

  let filePart = value
  if (lower.startsWith('sqlite://')) {
    filePart = value.slice('sqlite://'.length)
  } else if (lower.startsWith('sqlite:')) {
    filePart = value.slice('sqlite:'.length)
  } else if (lower.startsWith('file://')) {
    filePart = value.slice('file://'.length)
  } else if (lower.startsWith('file:')) {
    filePart = value.slice('file:'.length)
  }

  // Strip query string (e.g. ?mode=memory) when determining filesystem path.
  const queryIndex = filePart.indexOf('?')
  const pathOnly = queryIndex >= 0 ? filePart.slice(0, queryIndex) : filePart
  if (!pathOnly || pathOnly === ':memory:') {
    return { url: ':memory:', filePath: null }
  }

  const resolved = resolve(pathOnly)
  return {
    url: `file:${filePart}`,
    filePath: resolved,
  }
}

export function isUniqueViolation(error: unknown): boolean {
  const seen = new Set<unknown>()
  let current: unknown = error
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current)
    const record = current as {
      code?: unknown
      extendedCode?: unknown
      message?: unknown
      cause?: unknown
    }
    if (record.code === '23505') return true
    if (
      typeof record.code === 'string' &&
      (record.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
        record.code === 'SQLITE_CONSTRAINT_PRIMARYKEY' ||
        (record.code === 'SQLITE_CONSTRAINT' &&
          typeof record.message === 'string' &&
          record.message.includes('UNIQUE constraint failed')))
    ) {
      return true
    }
    if (
      typeof record.message === 'string' &&
      record.message.includes('UNIQUE constraint failed')
    ) {
      return true
    }
    current = record.cause
  }
  return false
}
