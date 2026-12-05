#!/bin/sh
# One image, one service per ALTER_ROLE. Hosts like Railway set PORT for the public service.
set -e
case "$ALTER_ROLE" in
  api)
    node packages/db/dist/migrate.js
    exec node apps/api/dist/server.js ;;
  worker)
    exec node apps/worker/dist/index.js ;;
  web)
    cd apps/web && exec ./node_modules/.bin/next start --hostname 0.0.0.0 --port "${PORT:-3000}" ;;
  migrate)
    exec node packages/db/dist/migrate.js ;;
  *)
    echo "Set ALTER_ROLE to api, worker, web or migrate" >&2; exit 1 ;;
esac
