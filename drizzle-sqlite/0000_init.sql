CREATE TABLE "user" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "email" text NOT NULL,
  "email_verified" integer NOT NULL,
  "image" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  "must_change_password" integer NOT NULL DEFAULT 0,
  "last_space_id" text REFERENCES "space"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_unique" ON "user" ("email");
--> statement-breakpoint
CREATE TABLE "session" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" integer NOT NULL,
  "token" text NOT NULL,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE UNIQUE INDEX "session_token_unique" ON "session" ("token");
--> statement-breakpoint
CREATE TABLE "account" (
  "id" text PRIMARY KEY NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" integer,
  "refresh_token_expires_at" integer,
  "scope" text,
  "password" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" integer NOT NULL,
  "created_at" integer,
  "updated_at" integer
);
--> statement-breakpoint
CREATE TABLE "team" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_member" (
  "team_id" text NOT NULL REFERENCES "team"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "role" text NOT NULL CHECK ("role" IN ('owner', 'member')),
  "created_at" integer NOT NULL,
  PRIMARY KEY ("team_id", "user_id")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "team_one_owner" ON "team_member" ("team_id") WHERE role = 'owner';
--> statement-breakpoint
CREATE INDEX "team_member_user_idx" ON "team_member" ("user_id");
--> statement-breakpoint
CREATE TABLE "team_invite" (
  "id" text PRIMARY KEY NOT NULL,
  "team_id" text NOT NULL REFERENCES "team"("id") ON DELETE CASCADE,
  "invitee_user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "invited_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "status" text NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'accepted', 'declined')),
  "created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "team_invite_one_pending" ON "team_invite" ("team_id", "invitee_user_id") WHERE status = 'pending';
--> statement-breakpoint
CREATE INDEX "team_invite_invitee_idx" ON "team_invite" ("invitee_user_id");
--> statement-breakpoint
CREATE TABLE "space" (
  "id" text PRIMARY KEY NOT NULL,
  "kind" text NOT NULL CHECK ("kind" IN ('personal', 'team')),
  "team_id" text REFERENCES "team"("id") ON DELETE CASCADE,
  "owner_user_id" text REFERENCES "user"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "created_at" integer NOT NULL,
  CONSTRAINT "space_kind_owner" CHECK (
    (kind = 'personal' AND owner_user_id IS NOT NULL AND team_id IS NULL)
    OR
    (kind = 'team' AND team_id IS NOT NULL AND owner_user_id IS NULL)
  )
);
--> statement-breakpoint
CREATE UNIQUE INDEX "space_one_personal_per_owner" ON "space" ("owner_user_id") WHERE kind = 'personal';
--> statement-breakpoint
CREATE UNIQUE INDEX "space_one_per_team" ON "space" ("team_id") WHERE team_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "api_token" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "token_hash" text NOT NULL,
  "prefix" text NOT NULL,
  "scope" text NOT NULL CHECK ("scope" IN ('read', 'read_write')),
  "expires_at" integer,
  "last_used_at" integer,
  "revoked_at" integer,
  "created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "api_token_hash_unique" ON "api_token" ("token_hash");
--> statement-breakpoint
CREATE INDEX "api_token_user_idx" ON "api_token" ("user_id");
--> statement-breakpoint
CREATE TABLE "page" (
  "id" text PRIMARY KEY NOT NULL,
  "space_id" text NOT NULL REFERENCES "space"("id") ON DELETE CASCADE,
  "parent_id" text REFERENCES "page"("id") ON DELETE RESTRICT,
  "title" text NOT NULL,
  "kind" text NOT NULL DEFAULT 'doc' CHECK ("kind" IN ('doc', 'whiteboard')),
  "body" text NOT NULL,
  "body_text" text NOT NULL DEFAULT '',
  "position" integer NOT NULL,
  "created_by" text NOT NULL REFERENCES "user"("id"),
  "updated_by" text NOT NULL REFERENCES "user"("id"),
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  "last_edited_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "last_edited_at" integer,
  "archived_at" integer,
  "locked_by" text REFERENCES "user"("id") ON DELETE SET NULL,
  "locked_at" integer,
  "updated_via_token_id" text REFERENCES "api_token"("id") ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX "page_space_id_idx" ON "page" ("space_id");
--> statement-breakpoint
CREATE TABLE "drawing" (
  "id" text PRIMARY KEY NOT NULL,
  "page_id" text NOT NULL REFERENCES "page"("id") ON DELETE CASCADE,
  "scene" text NOT NULL,
  "version" integer NOT NULL,
  "preview_svg" text,
  "updated_at" integer
);
--> statement-breakpoint
CREATE INDEX "drawing_page_idx" ON "drawing" ("page_id");
--> statement-breakpoint
CREATE TABLE "calendar_event" (
  "id" text PRIMARY KEY NOT NULL,
  "team_id" text NOT NULL REFERENCES "team"("id") ON DELETE CASCADE,
  "title" text NOT NULL,
  "all_day" integer NOT NULL,
  "start_at" integer,
  "end_at" integer,
  "start_date" text,
  "end_date" text,
  "note" text,
  "created_by" text NOT NULL REFERENCES "user"("id"),
  "updated_by" text NOT NULL REFERENCES "user"("id"),
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  CONSTRAINT "calendar_event_shape" CHECK (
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
  )
);
--> statement-breakpoint
CREATE INDEX "calendar_event_team_start_at_idx" ON "calendar_event" ("team_id", "start_at");
--> statement-breakpoint
CREATE INDEX "calendar_event_team_start_date_idx" ON "calendar_event" ("team_id", "start_date");
--> statement-breakpoint
CREATE TABLE "admin_audit" (
  "id" text PRIMARY KEY NOT NULL,
  "action" text NOT NULL,
  "target_user_id" text NOT NULL REFERENCES "user"("id"),
  "caller_ip" text,
  "created_at" integer NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER "trg_user_personal_space"
AFTER INSERT ON "user"
FOR EACH ROW
BEGIN
  INSERT INTO "space" ("id", "kind", "owner_user_id", "name", "created_at")
  VALUES (
    lower(
      hex(randomblob(4)) || '-' ||
      hex(randomblob(2)) || '-4' ||
      substr(hex(randomblob(2)), 2) || '-' ||
      substr('89ab', abs(random()) % 4 + 1, 1) ||
      substr(hex(randomblob(2)), 2) || '-' ||
      hex(randomblob(6))
    ),
    'personal',
    NEW."id",
    NEW."name",
    CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
  );
END;
