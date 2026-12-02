import { and, eq } from 'drizzle-orm'
import { getDb } from './db'
import { isUniqueViolation } from './db-dialect'
import { newId } from './ids'
import { space, user } from './schema'
import type { User } from './schema'

// A fixed identity for the unsigned-in local session. Not a credential.
export const LOCAL_USER_ID = 'local'
export const LOCAL_USER_EMAIL = 'local@localhost'
export const LOCAL_USER_NAME = 'Local'

let localUserPromise: Promise<User> | null = null

export function resetLocalUserCache() {
  localUserPromise = null
}

export function ensureLocalUser(): Promise<User> {
  if (!localUserPromise) {
    localUserPromise = insertLocalUser().catch((error: unknown) => {
      localUserPromise = null
      throw error
    })
  }
  return localUserPromise
}

async function insertLocalUser(): Promise<User> {
  const db = getDb()
  const now = new Date()
  try {
    await db
      .insert(user)
      .values({
        id: LOCAL_USER_ID,
        name: LOCAL_USER_NAME,
        email: LOCAL_USER_EMAIL,
        emailVerified: true,
        image: null,
        createdAt: now,
        updatedAt: now,
        mustChangePassword: false,
      })
      .onConflictDoNothing()
  } catch (error) {
    if (missingTable(error)) {
      throw new Error(
        'Local mode needs SQLite migrations. Run `pnpm db:migrate` with ATLAS_LOCAL_MODE=1.',
      )
    }
    throw error
  }

  const rows = await db
    .select()
    .from(user)
    .where(eq(user.id, LOCAL_USER_ID))
    .limit(1)
  const row = rows[0]
  if (!row) {
    throw new Error('Local user was not created')
  }

  const spaces = await db
    .select({ id: space.id })
    .from(space)
    .where(and(eq(space.kind, 'personal'), eq(space.ownerUserId, row.id)))
    .limit(1)
  if (!spaces[0]) {
    try {
      await db.insert(space).values({
        id: newId(),
        kind: 'personal',
        ownerUserId: row.id,
        teamId: null,
        name: row.name,
        createdAt: now,
      })
    } catch (error) {
      if (!isUniqueViolation(error)) throw error
    }
  }
  return row
}

function missingTable(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('no such table')
}
