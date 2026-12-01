import { defineConfig } from 'drizzle-kit'
import { isSqlite, resolveSqliteTarget } from './src/lib/db-dialect'

const sqlite = isSqlite()

function postgresUrl() {
  const url = process.env.DATABASE_URL
  if (!url) {
    throw new Error('DATABASE_URL is required')
  }
  return url
}

export default defineConfig(
  sqlite
    ? {
        schema: './src/lib/schema-sqlite.ts',
        out: './drizzle-sqlite',
        dialect: 'sqlite',
        dbCredentials: { url: resolveSqliteTarget().url },
      }
    : {
        schema: './src/lib/schema-pg.ts',
        out: './drizzle',
        dialect: 'postgresql',
        dbCredentials: { url: postgresUrl() },
      },
)
