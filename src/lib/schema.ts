import { isSqlite } from './db-dialect'
import * as pgSchema from './schema-pg'
import * as sqliteSchema from './schema-sqlite'

type AssertEqual<TLeft, TRight> =
  (<T>() => T extends TLeft ? 1 : 2) extends <T>() => T extends TRight ? 1 : 2
    ? true
    : never

// Compile-time check ensuring PostgreSQL and SQLite schemas produce identical
// row shapes for every table.
type _SchemaParity = [
  AssertEqual<
    typeof pgSchema.user.$inferSelect,
    typeof sqliteSchema.user.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.session.$inferSelect,
    typeof sqliteSchema.session.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.account.$inferSelect,
    typeof sqliteSchema.account.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.verification.$inferSelect,
    typeof sqliteSchema.verification.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.team.$inferSelect,
    typeof sqliteSchema.team.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.teamMember.$inferSelect,
    typeof sqliteSchema.teamMember.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.teamInvite.$inferSelect,
    typeof sqliteSchema.teamInvite.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.space.$inferSelect,
    typeof sqliteSchema.space.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.apiToken.$inferSelect,
    typeof sqliteSchema.apiToken.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.page.$inferSelect,
    typeof sqliteSchema.page.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.drawing.$inferSelect,
    typeof sqliteSchema.drawing.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.calendarEvent.$inferSelect,
    typeof sqliteSchema.calendarEvent.$inferSelect
  >,
  AssertEqual<
    typeof pgSchema.adminAudit.$inferSelect,
    typeof sqliteSchema.adminAudit.$inferSelect
  >,
]
const _parity: _SchemaParity = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
]
void _parity

const active = (isSqlite()
  ? sqliteSchema
  : pgSchema) as unknown as typeof pgSchema

export const user = active.user
export const session = active.session
export const account = active.account
export const verification = active.verification
export const apiTokenScope = pgSchema.apiTokenScope
export const pageKind = pgSchema.pageKind
export const spaceKind = pgSchema.spaceKind
export const teamRole = pgSchema.teamRole
export const inviteStatus = pgSchema.inviteStatus
export const team = active.team
export const teamMember = active.teamMember
export const teamInvite = active.teamInvite
export const space = active.space
export const apiToken = active.apiToken
export const page = active.page
export const drawing = active.drawing
export const calendarEvent = active.calendarEvent
export const adminAudit = active.adminAudit

export type User = typeof pgSchema.user.$inferSelect
export type Space = typeof pgSchema.space.$inferSelect
export type Page = typeof pgSchema.page.$inferSelect
export type Drawing = typeof pgSchema.drawing.$inferSelect
export type AdminAudit = typeof pgSchema.adminAudit.$inferSelect
export type Team = typeof pgSchema.team.$inferSelect
export type TeamMember = typeof pgSchema.teamMember.$inferSelect
export type TeamInvite = typeof pgSchema.teamInvite.$inferSelect
export type CalendarEvent = typeof pgSchema.calendarEvent.$inferSelect
export type ApiToken = typeof pgSchema.apiToken.$inferSelect
