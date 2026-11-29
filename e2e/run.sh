#!/bin/bash
# Headless browser checks against the built app on a throwaway database.
#   ./e2e/run.sh [test.mjs ...]     (default: every e2e/tests/*.mjs)
# Builds the frontend, serves it with uvicorn on 127.0.0.1:$E2E_PORT and signs
# a session cookie with a one-off secret, so no Google login or .env is used.
# Drives the system Firefox (E2E_BROWSER overrides) via puppeteer-core/BiDi.
set -uo pipefail
E2E=$(cd "$(dirname "$0")" && pwd)
ROOT=$(dirname "$E2E")
PORT=${E2E_PORT:-8123}
BROWSER=${E2E_BROWSER:-$(command -v firefox)}
[ -x "$BROWSER" ] || { echo "No Firefox found; set E2E_BROWSER"; exit 1; }

if [ $# -eq 0 ]; then set -- "$E2E"/tests/*.mjs; fi
TESTS=()
for test in "$@"; do TESTS+=("$(realpath "$test")") || exit 1; done

OUT=$(mktemp -d)
echo "screenshots: $OUT"

export CARSTATS_SESSION_SECRET=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
export CARSTATS_ALLOWED_EMAILS=e2e@example.test
export CARSTATS_FRONTEND_DIST_DIR=$ROOT/frontend/dist
export CARSTATS_OAUTH_REDIRECT_URL=http://127.0.0.1:$PORT/auth/callback

LOGS=$(mktemp -d)
[ -d "$E2E/node_modules/puppeteer-core" ] ||
  (cd "$E2E" && npm install --no-audit --no-fund --loglevel=error) || exit 1
(cd "$ROOT/frontend" && npm run build >"$LOGS/build.log" 2>&1) ||
  { cat "$LOGS/build.log"; echo "frontend build failed"; exit 1; }

cd "$ROOT/backend"
COOKIE=$(uv run python -c '
import base64, json, os
from itsdangerous import TimestampSigner
data = base64.b64encode(json.dumps({"user_email": "e2e@example.test"}).encode())
print(TimestampSigner(os.environ["CARSTATS_SESSION_SECRET"]).sign(data).decode())')

SERVER=
trap '[ -n "$SERVER" ] && kill $SERVER 2>/dev/null' EXIT

status=0
for test in "${TESTS[@]}"; do
  name=$(basename "$test" .mjs)
  echo "== $name"
  # Each test gets its own empty database and server.
  work=$(mktemp -d)
  export CARSTATS_DATABASE_URL=sqlite:///$work/e2e.db CARSTATS_UPLOADS_DIR=$work/uploads
  uv run alembic upgrade head >"$work/migrate.log" 2>&1 ||
    { cat "$work/migrate.log"; echo "migration failed"; exit 1; }
  uv run uvicorn app.main:app --host 127.0.0.1 --port "$PORT" >"$work/server.log" 2>&1 &
  SERVER=$!
  for _ in $(seq 100); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 0.3; done

  # Fresh HOME and profile: Firefox must not touch the user's own.
  mkdir -p "$OUT/$name"
  HOME=$(mktemp -d) E2E_BASE=http://127.0.0.1:$PORT E2E_COOKIE=$COOKIE E2E_OUT=$OUT/$name \
    E2E_BROWSER=$BROWSER E2E_PROFILE=$(mktemp -d) \
    timeout 300 node "$test" || status=1

  kill $SERVER 2>/dev/null
  wait $SERVER 2>/dev/null
  SERVER=
  grep -q "Exception in ASGI application" "$work/server.log" && { echo "  server errors: $work/server.log"; status=1; }
done
exit $status
