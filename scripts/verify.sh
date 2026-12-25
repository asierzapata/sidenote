#!/usr/bin/env bash
# Checks the whole app after a change: Rust tests, the web build, the ui-sdk rule, the story
# tests, and a
# smoke test of the production binary (API, web push and embedded web app) against a
# throwaway, seeded database. Nothing touches ./data, .verify/ or your owner key.
#
#   scripts/verify.sh            # everything
#   scripts/verify.sh --no-smoke # skip the running-server smoke test
#
# Prints one line per check and exits non-zero if any check failed.

set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
smoke=1
[ "${1:-}" = "--no-smoke" ] && smoke=0

logs="$(mktemp -d "${TMPDIR:-/tmp}/sidenote-verify.XXXXXX")"
failed=()
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup EXIT INT TERM

# run NAME COMMAND...: runs a check, keeps its output in $logs/NAME.log.
run() {
  local name="$1"; shift
  printf '%-28s' "$name"
  if (cd "$root" && "$@") >"$logs/$name.log" 2>&1; then
    echo "ok"
  else
    echo "FAILED  (log: $logs/$name.log)"
    tail -n 30 "$logs/$name.log" | sed 's/^/    /'
    failed+=("$name")
  fi
}

[ -d "$root/web/node_modules" ] || run web-install bash -c 'cd web && npm ci'

run cargo-test env RUST_BACKTRACE=0 cargo test
run web-build bash -c 'cd web && npm run build'
run ui-sdk-roles scripts/check-ui-sdk.sh
run design-tokens node scripts/design-tokens.mjs --check
run token-docs node scripts/token-docs.mjs --check
run storybook-build bash -c 'cd web && npm run build-storybook -- --quiet'
# Every story renders, runs its play function, passes axe in light and dark, and on macOS
# matches its screenshot in web/.storybook/screenshots. After a deliberate visual change, on a
# Mac: npm run test-stories -- -u
# The references are macOS renders and verify.sh requires only those. The app's fonts are
# system stacks, so Linux Chromium (a cloud session) draws other glyphs and no one image fits
# both; there vite.config.ts turns the comparison off, -u records nothing, and a visual change
# needs its references recorded on a Mac.
run story-tests bash -c 'cd web && npm run test-stories'
[ "$(uname -s)" = Darwin ] || echo "    story screenshots not compared: references are macOS renders"

if [ "$smoke" = 1 ]; then
  # The binary embeds web/dist, so build it after the web build to smoke-test what ships.
  run cargo-build cargo build
fi

if [ "$smoke" = 1 ] && [ ! -x "$root/target/debug/sidenote" ]; then
  echo "smoke                       skipped: no binary (cargo build failed)"
  failed+=("smoke")
elif [ "$smoke" = 1 ]; then
  bin="$root/target/debug/sidenote"
  data="$logs/data"
  port="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
  base="http://127.0.0.1:$port"

  key="$("$bin" --data-dir "$data" init 2>&1 | grep -o 'sn_[A-Za-z0-9_-]*' | head -n 1)"
  "$bin" --data-dir "$data" serve --bind "127.0.0.1:$port" >"$logs/server.log" 2>&1 &
  pids+=($!)

  up=0
  for _ in $(seq 1 100); do
    curl -s -o /dev/null "$base/api/v1/docs/filing.md" && { up=1; break; }
    kill -0 "${pids[0]}" 2>/dev/null || break
    sleep 0.2
  done

  if [ -z "$key" ] || [ "$up" = 0 ]; then
    echo "smoke                       FAILED: server didn't start (log: $logs/server.log)"
    tail -n 30 "$logs/server.log" | sed 's/^/    /'
    failed+=("smoke")
  else
    run seed env SIDENOTE_URL="$base" SIDENOTE_OWNER_KEY="$key" node scripts/seed.mjs
    # The real web-push path, against a local fake push service (see the script's header).
    run push-e2e node --no-warnings scripts/push-e2e.mjs "$base" "$key" "$data/sidenote.db"

    # expect NAME STATUS PATH [GREP]: GET PATH as the owner, check the status and, if given,
    # that the body contains GREP.
    expect() {
      local name="$1" status="$2" path="$3" pattern="${4:-}" auth=(-H "authorization: Bearer $key")
      [ "$status" = 401 ] && auth=()
      local body got
      body="$(curl -s -w '\n%{http_code}' ${auth[@]+"${auth[@]}"} "$base$path")"
      got="${body##*$'\n'}"
      body="${body%$'\n'*}"
      printf '%-28s' "$name"
      if [ "$got" != "$status" ]; then
        echo "FAILED  GET $path: expected $status, got $got"
        echo "$body" | head -c 600 | sed 's/^/    /'; echo
        failed+=("$name")
      elif [ -n "$pattern" ] && ! grep -q -- "$pattern" <<<"$body"; then
        echo "FAILED  GET $path: body lacks '$pattern'"
        echo "$body" | head -c 600 | sed 's/^/    /'; echo
        failed+=("$name")
      else
        echo "ok"
      fi
    }

    today="$(date -u +%F)"
    expect api-unauthenticated 401 /api/v1/home
    expect api-me              200 /api/v1/me '"owner"'
    expect api-home            200 /api/v1/home '"date"'
    expect api-entries         200 /api/v1/entries '"id"'
    expect api-search          200 "/api/v1/search?q=caching" '"entries"'
    expect api-trash           200 "/api/v1/search?deleted=true" '"entries"'
    expect api-day             200 "/api/v1/days/$today"
    expect api-calendar        200 "/api/v1/calendar?month=${today:0:7}" '"days"'
    expect api-labels          200 /api/v1/labels
    expect api-agents          200 /api/v1/agents 'daily-brief'
    agent=$(curl -s -H "Authorization: Bearer $key" "$base/api/v1/agents" | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)
    [ -n "$agent" ] && expect api-scorecard 200 "/api/v1/agents/$agent/scorecard" '"filed"'
    expect api-destinations    200 /api/v1/destinations '"channel":"push"'
    expect api-docs            200 /api/v1/docs/api.md
    expect oauth-resource      200 /.well-known/oauth-protected-resource/mcp '"authorization_servers"'
    expect oauth-server        200 /.well-known/oauth-authorization-server '"token_endpoint"'
    expect web-consent-route   200 "/oauth/authorize?client_id=x" '<div id="root">'
    expect api-context         200 /api/v1/context '"section"'
    expect api-context-md      200 /api/v1/context.md '## Working with me'
    expect api-context-preview 200 /api/v1/context/preview '"html"'
    expect api-observations    200 /api/v1/observations '"seen_count"'
    expect web-context-route   200 /context '<div id="root">'
    expect web-destinations    200 /destinations '<div id="root">'

    # The live stream never ends: read its first event, then hang up.
    printf '%-28s' api-live
    live="$(curl -s -N --max-time 2 -H "authorization: Bearer $key" "$base/api/v1/live")"
    if grep -q '^event: ready' <<<"$live"; then echo "ok"; else echo "FAILED  GET /api/v1/live sent no ready event"; failed+=("api-live"); fi

    id="$(curl -s -H "authorization: Bearer $key" "$base/api/v1/entries" | grep -o '"id":[0-9]*' | head -n 1 | cut -d: -f2)"
    if [ -n "$id" ]; then
      expect api-entry         200 "/api/v1/entries/$id" '"title"'
      expect api-entry-history 200 "/api/v1/entries/$id/history"
      event="$(curl -s -H "authorization: Bearer $key" "$base/api/v1/entries/$id/history" | grep -o '"id":[0-9]*' | head -n 1 | cut -d: -f2)"
      [ -n "$event" ] && expect api-event      200 "/api/v1/events/$event" '"action"'
    fi

    expect web-index           200 / '<div id="root">'
    expect web-client-route    200 /days '<div id="root">'
    asset="$(curl -s "$base/" | grep -o '/assets/[^"]*\.js' | head -n 1)"
    if [ -n "$asset" ]; then expect web-asset 200 "$asset"; else echo "web-asset                   FAILED: index.html links no JS asset"; failed+=("web-asset"); fi

    printf '%-28s' server-log
    if grep -qiE 'panicked|ERROR' "$logs/server.log"; then
      echo "FAILED  errors in $logs/server.log"
      grep -iE 'panicked|ERROR' "$logs/server.log" | head -n 10 | sed 's/^/    /'
      failed+=("server-log")
    else
      echo "ok"
    fi
  fi
fi

echo
if [ "${#failed[@]}" -eq 0 ]; then
  echo "PASS  logs in $logs"
else
  echo "FAIL  ${failed[*]}  (logs in $logs)"
  exit 1
fi
