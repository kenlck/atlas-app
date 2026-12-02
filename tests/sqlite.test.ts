import { resolve } from 'node:path'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { handleResetPassword } from '../src/lib/admin-reset'
import { authenticateBearer, createApiToken } from '../src/lib/api-tokens'
import { createEvent, listEvents } from '../src/lib/calendar'
import { getDb, getLibsql } from '../src/lib/db'
import {
  getDbDialect,
  isSqlite,
  isUniqueViolation,
  resolveActiveSqliteTarget,
  resolveSqliteTarget,
} from '../src/lib/db-dialect'
import { isLocalMode } from '../src/lib/local-mode'
import { handleDrawingRequest } from '../src/lib/drawing-request'
import {
  archivePage,
  createPage,
  getPageView,
  listPageTree,
  movePage,
  savePage,
  setPageLock,
} from '../src/lib/pages'
import { calendarEvent, teamInvite, user } from '../src/lib/schema'
import { searchVisiblePages } from '../src/lib/search'
import { getDefaultSpace, touchLastSpace } from '../src/lib/spaces'
import {
  ALREADY_INVITED,
  acceptInvite,
  createInvite,
  createTeam,
  deleteTeam,
  listInvitations,
  lookupAccount,
} from '../src/lib/teams'
import { createUser } from './helpers'

describe('db dialect resolution', () => {
  it('defaults to postgres when DB_DIALECT and DATABASE_URL are unset', () => {
    expect(getDbDialect({})).toBe('postgres')
    expect(isSqlite({})).toBe(false)
  })

  it('selects sqlite when DB_DIALECT=sqlite', () => {
    expect(getDbDialect({ DB_DIALECT: 'sqlite' })).toBe('sqlite')
    expect(getDbDialect({ DB_DIALECT: ' SQLITE ' })).toBe('sqlite')
    expect(isSqlite({ DB_DIALECT: 'sqlite' })).toBe(true)
  })

  it('selects postgres when DB_DIALECT=postgres or postgresql', () => {
    expect(
      getDbDialect({
        DB_DIALECT: 'postgres',
        DATABASE_URL: 'file:./ignored.db',
      }),
    ).toBe('postgres')
    expect(getDbDialect({ DB_DIALECT: 'postgresql' })).toBe('postgres')
  })

  it('auto-detects sqlite from DATABASE_URL scheme when DB_DIALECT is unset', () => {
    expect(getDbDialect({ DATABASE_URL: 'file:./atlas.db' })).toBe('sqlite')
    expect(getDbDialect({ DATABASE_URL: 'sqlite:./atlas.db' })).toBe('sqlite')
    expect(getDbDialect({ DATABASE_URL: 'sqlite:///tmp/atlas.db' })).toBe(
      'sqlite',
    )
    expect(getDbDialect({ DATABASE_URL: ':memory:' })).toBe('sqlite')
    expect(
      getDbDialect({ DATABASE_URL: 'postgres://atlas:atlas@127.0.0.1/atlas' }),
    ).toBe('postgres')
  })

  it('turns on only when ATLAS_LOCAL_MODE is exactly 1', () => {
    expect(isLocalMode({})).toBe(false)
    expect(isLocalMode({ ATLAS_LOCAL_MODE: '1' })).toBe(true)
    expect(isLocalMode({ ATLAS_LOCAL_MODE: ' 1 ' })).toBe(true)
    expect(isLocalMode({ ATLAS_LOCAL_MODE: 'true' })).toBe(false)
    expect(isLocalMode({ ATLAS_LOCAL_MODE: 'yes' })).toBe(false)
    expect(isLocalMode({ ATLAS_LOCAL_MODE: '0' })).toBe(false)
  })

  it('stores local mode in sqlite even when DATABASE_URL is postgres', () => {
    const postgres = 'postgres://atlas:atlas@127.0.0.1/atlas'
    expect(
      getDbDialect({
        ATLAS_LOCAL_MODE: '1',
        DB_DIALECT: 'postgres',
        DATABASE_URL: postgres,
      }),
    ).toBe('sqlite')
    expect(isSqlite({ ATLAS_LOCAL_MODE: '1', DATABASE_URL: postgres })).toBe(
      true,
    )
    expect(
      resolveActiveSqliteTarget({
        ATLAS_LOCAL_MODE: '1',
        DATABASE_URL: postgres,
      }),
    ).toEqual({
      url: 'file:./atlas.db',
      filePath: resolve('./atlas.db'),
    })
    expect(
      resolveActiveSqliteTarget({
        ATLAS_LOCAL_MODE: '1',
        DATABASE_URL: 'file:./data/local.db',
      }),
    ).toEqual({
      url: 'file:./data/local.db',
      filePath: resolve('./data/local.db'),
    })
  })

  it('leaves the dialect alone when local mode is off', () => {
    expect(
      getDbDialect({
        ATLAS_LOCAL_MODE: '0',
        DATABASE_URL: 'postgres://atlas:atlas@127.0.0.1/atlas',
      }),
    ).toBe('postgres')
    expect(
      getDbDialect({
        ATLAS_LOCAL_MODE: 'true',
        DB_DIALECT: 'postgres',
        DATABASE_URL: 'file:./ignored.db',
      }),
    ).toBe('postgres')
    expect(
      resolveActiveSqliteTarget({
        DATABASE_URL: 'file:./data/dev.db',
      }),
    ).toEqual({
      url: 'file:./data/dev.db',
      filePath: resolve('./data/dev.db'),
    })
  })

  it('rejects unsupported DB_DIALECT values', () => {
    expect(() => getDbDialect({ DB_DIALECT: 'mysql' })).toThrow(
      /Unsupported DB_DIALECT/,
    )
  })

  it('normalizes sqlite targets and defaults to ./atlas.db', () => {
    expect(resolveSqliteTarget('')).toEqual({
      url: 'file:./atlas.db',
      filePath: resolve('./atlas.db'),
    })
    expect(resolveSqliteTarget('file:./data/dev.db')).toEqual({
      url: 'file:./data/dev.db',
      filePath: resolve('./data/dev.db'),
    })
    expect(resolveSqliteTarget('sqlite:./local.db')).toEqual({
      url: 'file:./local.db',
      filePath: resolve('./local.db'),
    })
    expect(resolveSqliteTarget('sqlite:///tmp/atlas.db')).toEqual({
      url: 'file:/tmp/atlas.db',
      filePath: resolve('/tmp/atlas.db'),
    })
    expect(resolveSqliteTarget(':memory:')).toEqual({
      url: ':memory:',
      filePath: null,
    })
    expect(resolveSqliteTarget('file::memory:')).toEqual({
      url: ':memory:',
      filePath: null,
    })
  })

  it('detects both PostgreSQL and SQLite unique constraint violations', () => {
    expect(isUniqueViolation({ code: '23505' })).toBe(true)
    expect(isUniqueViolation({ cause: { code: '23505' } })).toBe(true)
    expect(isUniqueViolation({ code: 'SQLITE_CONSTRAINT_UNIQUE' })).toBe(true)
    expect(
      isUniqueViolation({
        code: 'SQLITE_CONSTRAINT',
        message: 'SQLITE_CONSTRAINT: UNIQUE constraint failed: user.email',
      }),
    ).toBe(true)
    expect(isUniqueViolation({ code: '23503', message: 'foreign key' })).toBe(
      false,
    )
  })
})

describe.runIf(isSqlite())('sqlite end-to-end backend', () => {
  it('enforces PRAGMA foreign_keys = ON and auto-creates personal space via trigger', async () => {
    const fk = await getLibsql().execute('PRAGMA foreign_keys')
    expect(Number(fk.rows[0]?.foreign_keys)).toBe(1)

    const alice = await createUser('Alice SQLite')
    expect(alice.space.kind).toBe('personal')
    expect(alice.space.ownerUserId).toBe(alice.user.id)
    expect(alice.space.name).toBe('Alice SQLite')
  })

  it('supports pages CRUD, ms optimistic locking, concurrent saves, move cycles, lock, and archive', async () => {
    const alice = await createUser('Page Owner')
    const root = await createPage(alice.user.id, {
      spaceId: alice.space.id,
      title: 'Root Page',
    })
    const child = await createPage(alice.user.id, {
      spaceId: alice.space.id,
      parentId: root.id,
      title: 'Child Page',
    })

    // Cannot move root under its own descendant
    await expect(
      movePage(alice.user.id, { pageId: root.id, parentId: child.id }),
    ).rejects.toMatchObject({ status: 400 })

    // Optimistic locking with millisecond precision
    const doc = (text: string) => ({
      type: 'doc' as const,
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    })
    const saved1 = await savePage(alice.user.id, {
      pageId: root.id,
      title: 'Root Page',
      body: doc('first revision'),
      updatedAt: root.updatedAt,
    })
    const saved2 = await savePage(alice.user.id, {
      pageId: root.id,
      title: 'Root Page',
      body: doc('second revision'),
      updatedAt: saved1.updatedAt,
    })
    await expect(
      savePage(alice.user.id, {
        pageId: root.id,
        title: 'Root Page',
        body: doc('stale revision'),
        updatedAt: saved1.updatedAt,
      }),
    ).rejects.toMatchObject({ status: 409 })
    expect(JSON.stringify(saved2.body)).toContain('second revision')

    // 10 concurrent saves serialize cleanly without SQLITE_BUSY
    await Promise.all(
      Array.from({ length: 10 }, (_, idx) =>
        savePage(alice.user.id, {
          pageId: child.id,
          title: `Child ${idx}`,
          body: doc(`body ${idx}`),
        }),
      ),
    )

    // Page lock & unlock
    const locked = await setPageLock(alice.user.id, root.id, true)
    expect(locked.lockedByName).toBe('Page Owner')
    await setPageLock(alice.user.id, root.id, false)

    // Archive hides page and its children from tree and view
    await archivePage(alice.user.id, root.id)
    const tree = await listPageTree(alice.user.id, alice.space.id)
    expect(tree.tree).toEqual([])
    await expect(getPageView(alice.user.id, child.id)).rejects.toMatchObject({
      status: 404,
    })
  })

  it('searches visible pages with literal wildcard escaping, ranking, and visibility checks', async () => {
    const ada = await createUser('Ada Search')
    const bea = await createUser('Bea Search')
    const token = `sq-${crypto.randomUUID().slice(0, 8)}`

    const titled = await createPage(ada.user.id, {
      spaceId: ada.space.id,
      title: `${token} 100%_a\\b`,
    })
    const contentOnly = await createPage(ada.user.id, {
      spaceId: ada.space.id,
      title: 'Other note',
    })
    await savePage(ada.user.id, {
      pageId: contentOnly.id,
      title: 'Other note',
      body: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: `contains ${token} in body` }],
          },
        ],
      },
    })
    const archived = await createPage(ada.user.id, {
      spaceId: ada.space.id,
      title: `${token} archived`,
    })
    await archivePage(ada.user.id, archived.id)

    const hits = await searchVisiblePages(ada.user.id, token)
    expect(hits.map((h) => h.id)).toEqual([titled.id, contentOnly.id])
    expect(hits[0]?.group).toBe('title')
    expect(hits[1]?.group).toBe('content')

    // Wildcards %, _, \ match literally
    const wildcardHits = await searchVisiblePages(
      ada.user.id,
      `${token} 100%_a\\b`,
    )
    expect(wildcardHits.map((h) => h.id)).toEqual([titled.id])

    // Other user cannot see Ada's pages
    expect(await searchVisiblePages(bea.user.id, token)).toEqual([])
  })

  it('supports teams, invites, foreign key SET NULL / CASCADE, last space, calendar, whiteboards, tokens, and admin reset', async () => {
    const owner = await createUser('Team Owner')
    const member = await createUser('Team Member')
    const team = await createTeam(owner.user.id, 'SQLite Team')

    // Case-insensitive lookup + duplicate pending invite 409
    const found = await lookupAccount(
      owner.user.id,
      team.id,
      member.user.email.toUpperCase(),
    )
    expect(found.id).toBe(member.user.id)

    const invite = await createInvite(owner.user.id, team.id, member.user.id)
    await expect(
      createInvite(owner.user.id, team.id, member.user.id),
    ).rejects.toMatchObject({ status: 409, message: ALREADY_INVITED })

    const accepted = await acceptInvite(member.user.id, invite.id)
    expect(accepted.spaceId).toBe(team.spaceId)

    // touchLastSpace + getDefaultSpace
    await touchLastSpace(member.user.id, team.spaceId)
    const defSpace = await getDefaultSpace(member.user.id)
    expect(defSpace.id).toBe(team.spaceId)

    // Calendar all-day + timed events + CHECK constraint
    const allDay = await createEvent(owner.user.id, team.id, {
      title: 'Offsite',
      allDay: true,
      startDate: '2026-07-10',
      endDate: '2026-07-12',
    })
    const timed = await createEvent(owner.user.id, team.id, {
      title: 'Sync',
      allDay: false,
      startAt: '2026-07-15T14:00:00.000Z',
      endAt: '2026-07-15T15:00:00.000Z',
    })
    const july = await listEvents(owner.user.id, team.id, '2026-07', 'UTC')
    expect(july.map((e) => e.id)).toEqual([allDay.id, timed.id])

    // Database CHECK constraint rejects invalid shape directly
    await expect(
      getDb().insert(calendarEvent).values({
        id: 'bad-shape-id',
        teamId: team.id,
        title: 'Invalid',
        allDay: true,
        startAt: new Date(),
        endAt: new Date(),
        startDate: null,
        endDate: null,
        note: null,
        createdBy: owner.user.id,
        updatedBy: owner.user.id,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).rejects.toThrow()

    // Whiteboard drawing via bearer token + optimistic version conflict
    const token = await createApiToken(owner.user.id, {
      name: 'CLI',
      scope: 'read_write',
    })
    const auth = await authenticateBearer(`Bearer ${token.token}`)
    expect(auth.userId).toBe(owner.user.id)

    const board = await createPage(owner.user.id, {
      spaceId: team.spaceId,
      title: 'Board',
      kind: 'whiteboard',
    })
    const saveRes = await handleDrawingRequest(
      new Request('http://localhost:3000/api/drawings', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token.token}`,
        },
        body: JSON.stringify({
          pageId: board.id,
          version: 1,
          elements: [{ id: 'e1', type: 'text', text: 'Hello SQLite' }],
        }),
      }),
    )
    expect(saveRes.status).toBe(200)
    const staleRes = await handleDrawingRequest(
      new Request('http://localhost:3000/api/drawings', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token.token}`,
        },
        body: JSON.stringify({
          pageId: board.id,
          version: 1,
          elements: [],
        }),
      }),
    )
    expect(staleRes.status).toBe(409)

    // Deleting team cascades to space, pages, drawings, calendar events, invites
    await deleteTeam(owner.user.id, team.id)
    const remainingEvents = await getDb()
      .select()
      .from(calendarEvent)
      .where(eq(calendarEvent.teamId, team.id))
    expect(remainingEvents).toEqual([])

    // Deleting invite sender sets invited_by = NULL via ON DELETE SET NULL
    const sender = await createUser('Sender')
    const recipient = await createUser('Recipient')
    const team2 = await createTeam(sender.user.id, 'Sender Team')
    const inv2 = await createInvite(sender.user.id, team2.id, recipient.user.id)
    await getDb().delete(user).where(eq(user.id, sender.user.id))
    const invRows = await getDb()
      .select()
      .from(teamInvite)
      .where(eq(teamInvite.id, inv2.id))
    expect(invRows[0]?.invitedBy).toBeNull()
    const cards = await listInvitations(recipient.user.id)
    expect(cards[0]?.invitedByName).toBe('A former member')

    // Admin password reset works in SQLite transaction
    const resetRes = await handleResetPassword(
      new Request('http://localhost:3000/api/admin/reset-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${process.env.ADMIN_API_SECRET}`,
        },
        body: JSON.stringify({ email: recipient.user.email }),
      }),
      '127.0.0.1',
    )
    expect(resetRes.status).toBe(200)
    const resetBody = (await resetRes.json()) as { temporaryPassword: string }
    expect(resetBody.temporaryPassword.length).toBeGreaterThanOrEqual(24)
  })
})
