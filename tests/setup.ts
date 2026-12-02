import { mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import { assertLocalDatabaseUrl } from '../scripts/verify-local'
import { isSqlite, resolveSqliteTarget } from '../src/lib/db-dialect'
import { isLocalMode } from '../src/lib/local-mode'
import { testDatabaseUrl } from './db-url'

process.env.BETTER_AUTH_SECRET =
  process.env.BETTER_AUTH_SECRET || 'test-better-auth-secret-32-chars-min'
process.env.BETTER_AUTH_URL =
  process.env.BETTER_AUTH_URL || 'http://localhost:3000'
process.env.ADMIN_API_SECRET =
  process.env.ADMIN_API_SECRET || 'test-admin-api-secret-32-chars-minx'

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..')

if (isSqlite()) {
  const raw = process.env.DATABASE_URL?.trim() ?? ''
  const lower = raw.toLowerCase()
  const sqliteLike =
    lower === ':memory:' ||
    lower.startsWith('file:') ||
    lower.startsWith('sqlite:')
  // Local mode must not open a Postgres URL as a SQLite filename.
  if (!raw || (isLocalMode() && !sqliteLike)) {
    process.env.DATABASE_URL = `file:${join(tmpdir(), `atlas-test-${process.pid}.db`)}`
  }
  const target = resolveSqliteTarget(process.env.DATABASE_URL)
  if (target.filePath) {
    mkdirSync(dirname(target.filePath), { recursive: true })
    rmSync(target.filePath, { force: true })
    rmSync(`${target.filePath}-wal`, { force: true })
    rmSync(`${target.filePath}-shm`, { force: true })
  }
  const { createClient } = await import('@libsql/client')
  const { drizzle: drizzleLibsql } = await import('drizzle-orm/libsql')
  const { migrate: migrateLibsql } = await import('drizzle-orm/libsql/migrator')
  const client = createClient({ url: target.url })
  try {
    await client.execute('PRAGMA foreign_keys = ON')
    await client.execute('PRAGMA busy_timeout = 5000')
    if (target.filePath) {
      await client.execute('PRAGMA journal_mode = WAL')
    }
    await migrateLibsql(drizzleLibsql(client), {
      migrationsFolder: join(rootDir, 'drizzle-sqlite'),
    })
  } finally {
    client.close()
  }
} else {
  process.env.DATABASE_URL = testDatabaseUrl()
  const url = assertLocalDatabaseUrl(process.env.DATABASE_URL)
  const client = postgres(url, { max: 1, onnotice: () => {} })
  await client.unsafe('DROP SCHEMA IF EXISTS public CASCADE')
  await client.unsafe('CREATE SCHEMA public')
  await client.unsafe('DROP SCHEMA IF EXISTS drizzle CASCADE')
  const migrationsFolder = join(rootDir, 'drizzle')
  await migrate(drizzle(client), { migrationsFolder })
  await client.end()
}
