#!/bin/bash
# Run CarStats locally and open it in Firefox. Backend and frontend both reload
# on code changes; everything listens on 127.0.0.1 only. Ctrl-C stops it all.
set -euo pipefail
cd "$(dirname "$0")"

URL=http://127.0.0.1:5173

(cd backend && uv sync --quiet && uv run alembic upgrade head)
(cd frontend && npm install --no-audit --no-fund --loglevel=error)

# kill 0 signals this script too, so ignore INT/TERM before sending it.
trap 'trap - EXIT; trap "" INT TERM; kill 0; wait; exit 0' EXIT INT TERM

# Google's callback lands on :8000; CARSTATS_FRONTEND_URL sends it on to Vite.
(cd backend && CARSTATS_FRONTEND_URL=$URL exec uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000) &
(cd frontend && exec npm run dev -- --host 127.0.0.1 --port 5173 --strictPort) &

until curl -s -o /dev/null $URL; do sleep 0.5; done
setsid -f firefox --new-tab $URL >/dev/null 2>&1

wait -n
