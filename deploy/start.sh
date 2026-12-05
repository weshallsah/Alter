#!/bin/sh
# One image, one service per ALTER_ROLE: api, worker or migrate. The web runs on Vercel.
set -e
need_db() {
  if [ -z "$DATABASE_URL" ]; then
    echo "ALTER_ROLE=$ALTER_ROLE needs DATABASE_URL (on Railway: DATABASE_URL=\${{Postgres.DATABASE_URL}})." >&2
    exit 1
  fi
}
case "$ALTER_ROLE" in
  api)
    need_db
    # Also run as Railway's pre-deploy step; the advisory lock makes a second run a quick no-op.
    node packages/db/dist/migrate.js
    exec node apps/api/dist/server.js ;;
  worker)
    need_db
    exec node apps/worker/dist/index.js ;;
  migrate)
    need_db
    exec node packages/db/dist/migrate.js ;;
  *)
    echo "Set ALTER_ROLE to api, worker or migrate. The web runs on Vercel (or deploy/web.Dockerfile locally)." >&2
    exit 1 ;;
esac
