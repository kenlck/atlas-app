# Atlas

Personal space and nested pages. One Docker image.

## Environment

The app is configured only by:

- `ATLAS_LOCAL_MODE` — optional. Off unless the value is exactly `1`. When it is `1`, the app stores data in SQLite and does not require sign-in. A Postgres `DATABASE_URL` is ignored so it is not opened and is not used as a filename. Set `DATABASE_URL` to a `file:` or `sqlite:` URL to choose the file; otherwise the file is `./atlas.db`. `DB_DIALECT` is ignored while this is on. Production refuses to boot when this is `1`, so a deployed site keeps its auth and database. Any other value, including unset, leaves auth and the data store unchanged.
- `DB_DIALECT` — optional. `postgres` (default) or `sqlite`. Setting `DB_DIALECT=sqlite` runs against a local SQLite file (defaults to `./atlas.db` if `DATABASE_URL` is unset). SQLite is also selected automatically when `DATABASE_URL` starts with `file:` or `sqlite:` or is `:memory:`. Sign-in still applies unless `ATLAS_LOCAL_MODE=1`.
- `DATABASE_URL` — Postgres connection string (direct URL for migrations), or a SQLite path / `file:` / `sqlite:` URL when using SQLite (optional when `DB_DIALECT=sqlite`, defaulting to `./atlas.db`).
- `BETTER_AUTH_SECRET` — auth signing secret from the environment. Production refuses to boot if it is missing or empty.
- `BETTER_AUTH_URL` — public origin, e.g. `http://localhost:3000`. This is the better-auth base URL. Production refuses to boot if it is missing or empty.
- `ADMIN_API_SECRET` — required in production (the process refuses to boot if it is missing or empty). If it is unset, empty, or shorter than 32 characters, `POST /api/admin/reset-password` returns 404.
- `TRUST_PROXY` — optional. Default off. When `1`, the client IP is the hop `TRUSTED_PROXY_HOPS` from the right of `X-Forwarded-For` (default 1, the rightmost hop). Admin reset and the auth rate limiter use that same address. Otherwise both use the TCP socket peer.
- `TRUSTED_PROXY_HOPS` — optional. Default `1` when unset. A set value must be a positive integer, or production refuses to boot.
- `AUTO_MIGRATE` — optional. Off unless the value is exactly `1`. When it is `1`, the start command applies the SQL in `drizzle/` (or `drizzle-sqlite/` in SQLite mode) and starts the server only after that exits 0. Concurrent Postgres starts take one advisory lock, so one start applies the migrations and the others wait, then continue. Any other value, including unset, execs `node .output/server/index.mjs` and does not open a migration connection.

## Local

### Local mode (SQLite, no sign-in)

```bash
pnpm install
export ATLAS_LOCAL_MODE=1
pnpm db:migrate
pnpm dev
```

Open `http://localhost:3000`. The app signs you in as a local user and stores pages in `./atlas.db`. No `BETTER_AUTH_SECRET` or `BETTER_AUTH_URL` is required. To put the file somewhere else:

```bash
export ATLAS_LOCAL_MODE=1
export DATABASE_URL=file:./data/atlas.db
pnpm db:migrate
pnpm dev
```

Unset `ATLAS_LOCAL_MODE`, or set it to anything other than `1`, to use the normal sign-in flow and the database selected by `DB_DIALECT` / `DATABASE_URL`.

### Quick start with SQLite (no Postgres required)

```bash
pnpm install
export DB_DIALECT=sqlite
export BETTER_AUTH_SECRET="local-dev-secret-at-least-32-chars"
export BETTER_AUTH_URL="http://localhost:3000"
pnpm db:migrate
pnpm dev
```

This creates `./atlas.db` (or the path in `DATABASE_URL`, e.g. `DATABASE_URL=file:./data/local.db`) and applies the migrations in `drizzle-sqlite/`.

### Local with PostgreSQL

```bash
pnpm install
pnpm db:migrate
pnpm dev
```

`pnpm db:migrate` applies the SQL in `drizzle/` to `DATABASE_URL` (or `drizzle-sqlite/` when SQLite is enabled).

## Docker

Build:

```bash
docker build -t atlas-app .
```

Migrate (documented command). Uses the same image; pass `DATABASE_URL` only. Use the direct URL, not a pooler. Local Postgres without TLS should include `sslmode=disable`; hosted Postgres should use `sslmode=require`.

```bash
docker run --rm -e DATABASE_URL atlas-app node migrate.mjs
```

Run:

```bash
docker run --rm -p 3000:3000 \
  -e DATABASE_URL \
  -e BETTER_AUTH_SECRET \
  -e BETTER_AUTH_URL \
  -e ADMIN_API_SECRET \
  atlas-app
```

The image command is `scripts/start.sh`. It honors `AUTO_MIGRATE`, then runs the server. Nitro `node-server` listens on `PORT` (default 3000).

## Admin password reset

`POST /api/admin/reset-password` with `Authorization: Bearer <ADMIN_API_SECRET>` and body `{ "email": "..." }`. The response returns a temporary password once.

Rate limiting and the audit `caller_ip` use the TCP socket peer address (`getRequestIP`) by default. Client-supplied `X-Forwarded-For` is ignored unless `TRUST_PROXY=1`, in which case the client IP is counted from the right of `X-Forwarded-For` (`TRUSTED_PROXY_HOPS`, default 1). The auth rate limiter uses that same address. Do not set `TRUST_PROXY=1` unless every hop in front of the app is a trusted reverse proxy. The reset limiter counts only failed bearer attempts: five mismatches from one IP in 15 minutes return 401, and later mismatches return 429. A matching bearer still resets after that, and a success does not count.
