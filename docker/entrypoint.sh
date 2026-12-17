#!/bin/sh
set -e

data=/app/data
db="$data/carstats.db"
pending="$data/pre-migration.db"

mkdir -p "$data/uploads"

# The snapshot keeps its fixed name until a migration succeeds, so a container
# restarting in a loop on a failing one neither overwrites it nor piles up copies.
if [ -f "$db" ] && [ ! -f "$pending" ] && ! uv run alembic current --check-heads >/dev/null 2>&1; then
    # SQLite's backup API also handles a journal left by an unclean shutdown.
    rm -f "$pending.tmp"
    uv run python - "$db" "$pending.tmp" <<'PY'
import sqlite3
import sys
from contextlib import closing

with closing(sqlite3.connect(sys.argv[1])) as src, closing(sqlite3.connect(sys.argv[2])) as dst:
    src.backup(dst)
PY
    mv "$pending.tmp" "$pending"
    echo "Database snapshotted to $pending before migrating"
fi

uv run alembic upgrade head

if [ -f "$pending" ]; then
    kept="$data/pre-migration-$(date -r "$pending" +%Y%m%d-%H%M%S).db"
    mv "$pending" "$kept"
    echo "Pre-migration snapshot kept at $kept"
    # Timestamped names sort chronologically; keep the newest five.
    ls -r "$data"/pre-migration-*.db | tail -n +6 | xargs -r rm -f
fi

exec uv run uvicorn app.main:app --host 0.0.0.0 --port 8000
