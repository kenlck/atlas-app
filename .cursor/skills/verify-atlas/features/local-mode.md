# Local mode

`ATLAS_LOCAL_MODE=1` stores data in SQLite and opens the app without sign-in. Any other value leaves sign-in and the current database in place. Production refuses to boot when the flag is `1`.

## Sub-features

- `local-open` serves the personal space with no session cookie.
- `local-persist` keeps a created page in the SQLite file across a restart.
- `local-off` still redirects a signed-out visit to `/sign-in`.

## How to get to it (user POV)

- Export `ATLAS_LOCAL_MODE=1`, run `pnpm db:migrate`, then `pnpm dev`.
- Open `http://localhost:3000`.
- Choose `+ New page`, then `Page`.

## Driving it with Playwright

Preconditions:

- `ATLAS_LOCAL_MODE` is exactly `1`.
- Migrations have been applied to the SQLite file (`./atlas.db`, or the `file:` URL in `DATABASE_URL`).
- The server is the local dev server, not a production boot.

- **Open.** Open `/` with no cookie. The heading `No pages yet` appears. `Sign in` does not.
- **Persist.** Create a page, set `#page-title`, and wait until the sidebar shows that title. Stop the server and start it again with the same file. The title is still in the sidebar.
- **Flag off.** Start again without `ATLAS_LOCAL_MODE`. Open `/` with no cookie. The response redirects to `/sign-in`.

## Gotchas

- `true` and `yes` do not enable local mode. Only `1` does.
- A Postgres `DATABASE_URL` is not opened while local mode is on.
- `DB_DIALECT=sqlite` without the flag still requires sign-in.
- Personal API tokens and `POST /api/admin/reset-password` keep their own checks.
- Production (`NODE_ENV=production`) exits when the flag is `1`.
