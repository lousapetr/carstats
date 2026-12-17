#!/bin/bash
# Print the app's recent warnings and errors from the journal; silent when there are none.
# Usage: ./recent_errors.sh [since]   (default: '7 days ago')
since=${1:-7 days ago}

# The journald driver stores stderr as priority err. Info lines and traceback
# bodies go there too, so keep only the summary lines.
lines=$(journalctl -q CONTAINER_NAME=carstats-app-1 -p err --since "$since" \
  -o short-iso --no-hostname --grep '^(?!INFO|Traceback|\s|$)' | tail -n 20)

if [[ -n $lines ]]; then
  echo "CarStats warnings and errors since $since (latest 20):"
  echo "$lines"
fi
