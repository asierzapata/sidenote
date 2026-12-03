#!/usr/bin/env bash
# Runs a throwaway Sidenote for verifying web changes: its own database, API and Vite,
# seeded with realistic data, on ports that don't clash with the normal dev stack.
# Nothing touches ./data or your owner key. Stays in the foreground; Ctrl-C stops it.
#
#   scripts/verify-stack.sh
#
# When it's ready it writes .verify/env (SIDENOTE_VERIFY_URL, SIDENOTE_VERIFY_KEY) and
# prints READY. Each run starts from an empty database.

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
dir="$root/.verify"
api_port="${SIDENOTE_VERIFY_API_PORT:-3100}"
web_port="${SIDENOTE_VERIFY_WEB_PORT:-5174}"
api="http://127.0.0.1:$api_port"
web="http://localhost:$web_port"

for port in "$api_port" "$web_port"; do
  if lsof -iTCP:"$port" -sTCP:LISTEN -n -P >/dev/null 2>&1; then
    echo "Port $port is already in use. Is another verify stack running?" >&2
    exit 1
  fi
done

rm -rf "$dir"
mkdir -p "$dir/data"

pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
  rm -f "$dir/env"
}
trap cleanup EXIT INT TERM

cd "$root"
cargo build -q
bin="$root/target/debug/sidenote"

key="$("$bin" --data-dir "$dir/data" init | grep -o 'sn_[A-Za-z0-9_-]*' | head -n 1)"
[ -n "$key" ] || { echo "init printed no key" >&2; exit 1; }

"$bin" --data-dir "$dir/data" serve --bind "127.0.0.1:$api_port" &
pids+=($!)

# --bypass-lock: Vite allows one dev server per project, and the normal one may be running.
(cd "$root/web" && SIDENOTE_API="$api" exec npx vite --port "$web_port" --strictPort --bypass-lock) &
pids+=($!)

wait_for() {
  for _ in $(seq 1 100); do
    curl -s -o /dev/null "$1" && return 0
    for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null || { echo "A server exited during startup" >&2; exit 1; }; done
    perl -e 'select(undef,undef,undef,0.2)'
  done
  echo "$1 didn't come up" >&2
  exit 1
}
wait_for "$api/api/v1/docs/filing.md"
wait_for "$web/"

SIDENOTE_URL="$api" SIDENOTE_OWNER_KEY="$key" node "$root/scripts/seed.mjs" >"$dir/seed.log"

cat >"$dir/env" <<EOF
SIDENOTE_VERIFY_URL=$web
SIDENOTE_VERIFY_KEY=$key
EOF

echo
echo "READY  $web  (owner key in .verify/env)"
wait
