import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import type {
  Client as LibsqlClient,
  createClient as CreateLibsqlClient,
} from '@libsql/client'
import type { drizzle as DrizzleLibsql } from 'drizzle-orm/libsql'
import { drizzle } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import { isSqlite, resolveActiveSqliteTarget } from './db-dialect'
import { postgresPoolOptions } from './postgres-options'
import * as pgSchema from './schema-pg'
import * as sqliteSchema from './schema-sqlite'

type Database = ReturnType<typeof drizzle<typeof pgSchema>>
type QueryDb = Pick<Database, 'select'>

// A save holds one pool connection for the whole transaction. Access checks
// that run during that transaction must reuse it, or concurrent saves deadlock.
// `open` flips off when the callback finishes, including rollback, so a timer
// started inside the transaction does not keep the finished handle.
type TxScope = { db: QueryDb; open: boolean }

const transactionDb = new AsyncLocalStorage<TxScope>()

const globalForDb = globalThis as typeof globalThis & {
  atlasSql?: ReturnType<typeof postgres>
  atlasLibsql?: LibsqlClient
  atlasDb?: Database
  atlasSqliteTxTail?: Promise<void>
}

const require = createRequire(import.meta.url)

function databaseUrl() {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new Error('DATABASE_URL is required')
  }
  return url
}

function withSqlitePragmas(
  client: LibsqlClient,
  isMemory: boolean,
): LibsqlClient {
  let init: Promise<void> | null = null
  const ensureReady = () => {
    if (!init) {
      init = (async () => {
        await client.execute('PRAGMA foreign_keys = ON')
        await client.execute('PRAGMA busy_timeout = 5000')
        if (!isMemory) {
          await client.execute('PRAGMA journal_mode = WAL')
        }
      })().catch((error: unknown) => {
        init = null
        throw error
      })
    }
    return init
  }

  return new Proxy(client, {
    get(target, prop, receiver) {
      if (
        prop === 'execute' ||
        prop === 'batch' ||
        prop === 'transaction' ||
        prop === 'executeMultiple'
      ) {
        const fn = Reflect.get(target, prop, target) as (
          ...args: unknown[]
        ) => Promise<unknown>
        return async (...args: unknown[]) => {
          await ensureReady()
          // Use IMMEDIATE write transactions by default to serialize writers cleanly.
          if (prop === 'transaction' && args.length === 0) {
            return fn.apply(target, ['write'])
          }
          return fn.apply(target, args)
        }
      }
      return Reflect.get(target, prop, receiver)
    },
  })
}

async function runSqliteTxExclusive<T>(fn: () => Promise<T>): Promise<T> {
  const previous = globalForDb.atlasSqliteTxTail ?? Promise.resolve()
  let release!: () => void
  const next = new Promise<void>((resolve) => {
    release = resolve
  })
  globalForDb.atlasSqliteTxTail = previous.then(() => next)
  await previous
  try {
    return await fn()
  } finally {
    release()
  }
}

export function getSql() {
  if (isSqlite()) {
    throw new Error('getSql() is only available when using PostgreSQL')
  }
  if (!globalForDb.atlasSql) {
    const url = databaseUrl()
    globalForDb.atlasSql = postgres(url, postgresPoolOptions(url))
  }
  return globalForDb.atlasSql
}

export function getLibsql(): LibsqlClient {
  if (!isSqlite()) {
    throw new Error('getLibsql() is only available when using SQLite')
  }
  if (!globalForDb.atlasLibsql) {
    const target = resolveActiveSqliteTarget()
    if (target.filePath) {
      mkdirSync(dirname(target.filePath), { recursive: true })
    }
    const { createClient } = require('@libsql/client') as {
      createClient: typeof CreateLibsqlClient
    }
    const raw = createClient({ url: target.url })
    globalForDb.atlasLibsql = withSqlitePragmas(raw, target.filePath === null)
  }
  return globalForDb.atlasLibsql
}

export function getDb() {
  if (!globalForDb.atlasDb) {
    if (isSqlite()) {
      const { drizzle: drizzleLibsql } = require('drizzle-orm/libsql') as {
        drizzle: typeof DrizzleLibsql
      }
      const db = drizzleLibsql(getLibsql(), {
        schema: sqliteSchema,
      }) as unknown as Database
      const run = db.transaction.bind(db)
      db.transaction = (callback, config) =>
        runSqliteTxExclusive(() =>
          run(async (tx) => {
            const scope: TxScope = { db: tx, open: true }
            try {
              return await transactionDb.run(scope, () => callback(tx))
            } finally {
              scope.open = false
            }
          }, config),
        )
      globalForDb.atlasDb = db
    } else {
      const db = drizzle(getSql(), { schema: pgSchema })
      const run = db.transaction.bind(db)
      db.transaction = (callback, config) =>
        run(async (tx) => {
          const scope: TxScope = { db: tx, open: true }
          try {
            return await transactionDb.run(scope, () => callback(tx))
          } finally {
            scope.open = false
          }
        }, config)
      globalForDb.atlasDb = db
    }
  }
  return globalForDb.atlasDb
}

export function getQueryDb(): QueryDb {
  const s = transactionDb.getStore()
  return s?.open ? s.db : getDb()
}

export function withRowLock<T>(
  query: PromiseLike<T> & {
    for: (strength: 'update' | 'key share') => PromiseLike<T>
  },
  strength: 'update' | 'key share',
): PromiseLike<T> {
  return isSqlite() ? query : query.for(strength)
}

export async function closeDb() {
  if (globalForDb.atlasSql) {
    await globalForDb.atlasSql.end({ timeout: 5 })
    globalForDb.atlasSql = undefined
  }
  if (globalForDb.atlasLibsql) {
    globalForDb.atlasLibsql.close()
    globalForDb.atlasLibsql = undefined
  }
  globalForDb.atlasDb = undefined
  globalForDb.atlasSqliteTxTail = undefined
}
