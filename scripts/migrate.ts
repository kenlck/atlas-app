import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import postgres from 'postgres'
import { isSqlite, resolveActiveSqliteTarget } from '../src/lib/db-dialect'
import { postgresPoolOptions } from '../src/lib/postgres-options'

// Session lock held for the whole migrate() call, on its own connection.
// Keep this key fixed so concurrent starts wait on the same lock.
const MIGRATION_LOCK_KEY = '902100111420261114'

function redact(text: string) {
  return text
    .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted-url]')
    .replace(/\bpassword=[^\s&]+/gi, 'password=[redacted]')
}

function errorText(error: unknown) {
  if (error instanceof AggregateError) {
    for (const inner of error.errors) {
      if (inner instanceof Error && inner.message) return inner.message
    }
  }
  if (error instanceof Error && error.message) return error.message
  return 'migration failed'
}

function fail(message: string): never {
  console.error(redact(message))
  process.exit(1)
}

const here = dirname(fileURLToPath(import.meta.url))

if (isSqlite()) {
  const migrationsFolder = [
    join(here, 'drizzle-sqlite'),
    join(here, '..', 'drizzle-sqlite'),
  ].find((dir) => existsSync(join(dir, 'meta/_journal.json')))
  if (!migrationsFolder) fail('drizzle-sqlite journal not found')

  const target = resolveActiveSqliteTarget()
  if (target.filePath) {
    mkdirSync(dirname(target.filePath), { recursive: true })
  }

  const { createClient } = await import('@libsql/client')
  const { drizzle: drizzleLibsql } = await import('drizzle-orm/libsql')
  const { migrate: migrateLibsql } = await import('drizzle-orm/libsql/migrator')

  const client = createClient({ url: target.url })
  let code = 0
  try {
    await client.execute('PRAGMA foreign_keys = ON')
    await client.execute('PRAGMA busy_timeout = 5000')
    if (target.filePath) {
      await client.execute('PRAGMA journal_mode = WAL')
    }
    await migrateLibsql(drizzleLibsql(client), { migrationsFolder })
  } catch (error) {
    console.error(`migration failed: ${redact(errorText(error))}`)
    code = 1
  } finally {
    client.close()
  }

  if (code !== 0) process.exit(code)
  console.log('migrations applied')
  process.exit(0)
}

const url = process.env.DATABASE_URL
if (!url) fail('DATABASE_URL is required')

const migrationsFolder = [
  join(here, 'drizzle'),
  join(here, '..', 'drizzle'),
].find((dir) => existsSync(join(dir, 'meta/_journal.json')))
if (!migrationsFolder) fail('drizzle journal not found')

const options = postgresPoolOptions(url)
const lock = postgres(url, { ...options, max: 1 })
const client = postgres(url, { ...options, max: 1 })
let code = 0
let locked = false

try {
  await lock`select pg_advisory_lock(${MIGRATION_LOCK_KEY}::bigint)`
  locked = true
  await migrate(drizzle(client), { migrationsFolder })
} catch (error) {
  console.error(`migration failed: ${redact(errorText(error))}`)
  code = 1
} finally {
  if (locked) {
    try {
      await lock`select pg_advisory_unlock(${MIGRATION_LOCK_KEY}::bigint)`
    } catch (error) {
      console.error(
        `migration lock release failed: ${redact(errorText(error))}`,
      )
      code = 1
    }
  }
  await client.end({ timeout: 5 }).catch(() => undefined)
  await lock.end({ timeout: 5 }).catch(() => undefined)
}

if (code !== 0) process.exit(code)
console.log('migrations applied')
