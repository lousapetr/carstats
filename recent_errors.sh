#!/bin/bash
# Print the app's recent warnings and errors from the journal, or a green check when there are none.
# Usage: ./recent_errors.sh [since]   (default: '30 days ago')
since=${1:-30 days ago}
app_log=(journalctl -q CONTAINER_NAME=carstats-app-1 --since "$since")

# No lines at all means the journal is unreadable or the app is not logging to it.
if [[ -z $("${app_log[@]}" -n 1) ]]; then
  printf '\e[33m?\e[0m CarStats: no logs found since %s\n' "$since"
  exit
fi

# The journald driver stores stderr as priority err. Info lines and traceback
# bodies go there too, so keep only the summary lines.
lines=$("${app_log[@]}" -p err -o short-iso --no-hostname \
  --grep '^(?!INFO|Traceback|\s|$)' | tail -n 20)

if [[ -n $lines ]]; then
  printf '\e[31m✗\e[0m CarStats warnings and errors since %s (latest 20):\n%s\n' "$since" "$lines"
else
  printf '\e[32m✓\e[0m CarStats: no warnings or errors since %s\n' "$since"
fi
