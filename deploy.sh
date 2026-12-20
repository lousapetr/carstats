#!/bin/bash
# Run this on the Oracle Cloud VM to deploy the upstream branch tip once its CI has passed.
# Pulls the image CI pushed for that commit; nothing is built here.
# Usage: ./deploy.sh [--force]   (--force skips the CI check, and builds locally if the image is missing)
set -euo pipefail
cd "$(dirname "$0")"

REPO=lousapetr/carstats
IMAGE=ghcr.io/lousapetr/carstats
KEEP_IMAGES=3  # newest app images kept for rollback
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

image="$IMAGE:$target"
# Always pulled, even when HEAD has not moved: CI's weekly rebuild republishes this tag with patched base images.
if docker pull "$image"; then
  built=false
elif $force; then
  echo "WARNING: no image $image (not pushed, or the registry is unreachable); building it locally." >&2
  built=true
else
  echo "Refusing to deploy ${target:0:12}: no image $image (CI's docker job did not push it, or the registry is unreachable)." >&2
  echo "Re-run the docker job, or use --force to build on this machine." >&2
  exit 1
fi

git merge --ff-only "$target"
if $built; then
  docker build --pull -t "$image" .
fi
docker compose pull cloudflared

# Pins the tag for every later plain `docker compose` command too (backup.sh, restore.sh, manual restarts).
printf 'services:\n  app:\n    image: %s\n' "$image" > docker-compose.override.yml.tmp
mv docker-compose.override.yml.tmp docker-compose.override.yml
docker compose up -d
docker compose ps

# Old app images beyond the newest few, then untagged leftovers (earlier pulls of a republished tag).
# `image rm` refuses an image a container still uses.
docker image ls "$IMAGE" --format '{{.Tag}}' | { grep -v '^<none>$' || true; } | tail -n +$((KEEP_IMAGES + 1)) |
  while read -r tag; do docker image rm "$IMAGE:$tag" >/dev/null 2>&1 || true; done
docker image prune -f >/dev/null
