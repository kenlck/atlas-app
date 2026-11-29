import { sql } from 'drizzle-orm'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull(),
  image: text('image'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' })
    .notNull()
    .default(false),
  lastSpaceId: text('last_space_id').references(
    (): AnySQLiteColumn => space.id,
    {
      onDelete: 'set null',
    },
  ),
})

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
})

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', {
    mode: 'timestamp_ms',
  }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', {
    mode: 'timestamp_ms',
  }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
})

export const team = sqliteTable('team', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})

export const teamMember = sqliteTable(
  'team_member',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'member'] }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.userId] }),
    uniqueIndex('team_one_owner')
      .on(t.teamId)
      .where(sql`role = 'owner'`),
  ],
)

export const teamInvite = sqliteTable(
  'team_invite',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    inviteeUserId: text('invitee_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // Deleting the sender keeps the invite and clears invited_by.
    invitedBy: text('invited_by').references(() => user.id, {
      onDelete: 'set null',
    }),
    status: text('status', { enum: ['pending', 'accepted', 'declined'] })
      .notNull()
      .default('pending'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    uniqueIndex('team_invite_one_pending')
      .on(t.teamId, t.inviteeUserId)
      .where(sql`status = 'pending'`),
  ],
)

export const space = sqliteTable(
  'space',
  {
    id: text('id').primaryKey(),
    kind: text('kind', { enum: ['personal', 'team'] }).notNull(),
    teamId: text('team_id').references(() => team.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id').references(() => user.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    check(
      'space_kind_owner',
      sql`(
        (kind = 'personal' AND owner_user_id IS NOT NULL AND team_id IS NULL)
        OR
        (kind = 'team' AND team_id IS NOT NULL AND owner_user_id IS NULL)
      )`,
    ),
    uniqueIndex('space_one_personal_per_owner')
      .on(t.ownerUserId)
      .where(sql`kind = 'personal'`),
    uniqueIndex('space_one_per_team')
      .on(t.teamId)
      .where(sql`team_id IS NOT NULL`),
  ],
)

export const apiToken = sqliteTable(
  'api_token',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    prefix: text('prefix').notNull(),
    scope: text('scope', { enum: ['read', 'read_write'] }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    uniqueIndex('api_token_hash_unique').on(t.tokenHash),
    index('api_token_user_idx').on(t.userId),
  ],
)

export const page = sqliteTable('page', {
  id: text('id').primaryKey(),
  spaceId: text('space_id')
    .notNull()
    .references(() => space.id, { onDelete: 'cascade' }),
  parentId: text('parent_id'),
  title: text('title').notNull(),
  kind: text('kind', { enum: ['doc', 'whiteboard'] })
    .notNull()
    .default('doc'),
  body: text('body', { mode: 'json' }).notNull(),
  bodyText: text('body_text').notNull().default(''),
  position: integer('position').notNull(),
  createdBy: text('created_by')
    .notNull()
    .references(() => user.id),
  updatedBy: text('updated_by')
    .notNull()
    .references(() => user.id),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  // Optional attribution. updated_by stays the required version-stamp author
  // (ON DELETE NO ACTION). A deleted editor clears this column.
  lastEditedBy: text('last_edited_by').references(() => user.id, {
    onDelete: 'set null',
  }),
  lastEditedAt: integer('last_edited_at', { mode: 'timestamp_ms' }),
  archivedAt: integer('archived_at', { mode: 'timestamp_ms' }),
  lockedBy: text('locked_by').references(() => user.id, {
    onDelete: 'set null',
  }),
  lockedAt: integer('locked_at', { mode: 'timestamp_ms' }),
  updatedViaTokenId: text('updated_via_token_id').references(
    () => apiToken.id,
    {
      onDelete: 'set null',
    },
  ),
})

export const drawing = sqliteTable(
  'drawing',
  {
    id: text('id').primaryKey(),
    pageId: text('page_id')
      .notNull()
      .references(() => page.id, { onDelete: 'cascade' }),
    scene: text('scene', { mode: 'json' }).notNull(),
    version: integer('version').notNull(),
    previewSvg: text('preview_svg'),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
  },
  (t) => [index('drawing_page_idx').on(t.pageId)],
)

export const calendarEvent = sqliteTable(
  'calendar_event',
  {
    id: text('id').primaryKey(),
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    allDay: integer('all_day', { mode: 'boolean' }).notNull(),
    startAt: integer('start_at', { mode: 'timestamp_ms' }),
    endAt: integer('end_at', { mode: 'timestamp_ms' }),
    startDate: text('start_date'),
    endDate: text('end_date'),
    note: text('note'),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => user.id),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => [
    check(
      'calendar_event_shape',
      sql`(
        (
          all_day = 1
          AND start_date IS NOT NULL
          AND end_date IS NOT NULL
          AND start_at IS NULL
          AND end_at IS NULL
          AND end_date >= start_date
        )
        OR
        (
          all_day = 0
          AND start_at IS NOT NULL
          AND end_at IS NOT NULL
          AND start_date IS NULL
          AND end_date IS NULL
          AND end_at >= start_at
        )
      )`,
    ),
    index('calendar_event_team_start_at_idx').on(t.teamId, t.startAt),
    index('calendar_event_team_start_date_idx').on(t.teamId, t.startDate),
  ],
)

export const adminAudit = sqliteTable('admin_audit', {
  id: text('id').primaryKey(),
  action: text('action').notNull(),
  targetUserId: text('target_user_id')
    .notNull()
    .references(() => user.id),
  callerIp: text('caller_ip'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})
