#!/bin/bash
# Run this on the Oracle Cloud VM to deploy the upstream branch tip once its CI has passed.
# Usage: ./deploy.sh [--force]   (--force skips the CI check)
set -euo pipefail
cd "$(dirname "$0")"

REPO=lousapetr/carstats
force=false
case "${1-}" in
  "") ;;
  --force) force=true ;;
  *) echo "Usage: $0 [--force]" >&2; exit 2 ;;
esac

git fetch
target=$(git rev-parse '@{u}') ||
  { echo "Current branch has no upstream; check out a tracking branch." >&2; exit 1; }
git merge-base --is-ancestor HEAD "$target" ||
  { echo "Local HEAD is not an ancestor of ${target:0:12} (local commits?); resolve by hand." >&2; exit 1; }

if $force; then
  echo "WARNING: --force given, deploying ${target:0:12} without checking CI." >&2
else
  command -v python3 >/dev/null || { echo "python3 is required for the CI check (or use --force)." >&2; exit 1; }
  runs=$(curl -fsS -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$REPO/commits/$target/check-runs?per_page=100") ||
    { echo "Could not query GitHub for CI status (retry, or use --force)." >&2; exit 1; }
  python3 -I -c '
import json, sys
runs = json.load(sys.stdin)["check_runs"]
for r in runs:
    print("  %s: %s / %s" % (r["name"], r["status"], r["conclusion"] or "-"))
# Skipped/neutral jobs did not fail, but at least one job must actually succeed.
passed = (all(r["status"] == "completed" and r["conclusion"] in ("success", "skipped", "neutral") for r in runs)
          and any(r["conclusion"] == "success" for r in runs))
sys.exit(0 if passed else 1)
' <<<"$runs" || {
    echo "Refusing to deploy ${target:0:12}: CI has not passed (no runs yet, still running, or failed)." >&2
    echo "Re-run once CI is green, or use --force." >&2
    exit 1
  }
  echo "CI passed for ${target:0:12}."
fi

git merge --ff-only "$target"
docker compose pull --ignore-buildable
docker compose build --pull
docker compose up -d
docker compose ps
