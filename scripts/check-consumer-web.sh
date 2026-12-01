#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

preview="$(mktemp -d)"
server_pid=
cleanup() {
  if [[ -n "$server_pid" ]]; then
    kill "$server_pid" 2>/dev/null || true
    wait "$server_pid" 2>/dev/null || true
  fi
  rm -rf "$preview"
}
trap cleanup EXIT

port="${SAVOU_TEST_PORT:-8142}"
export SAVOU_TEST_URL="http://127.0.0.1:$port"
# Release builds require HTTPS. Playwright intercepts this reserved test origin.
export EXPO_PUBLIC_SAVOU_API_URL="https://savou-test.invalid"
export EXPO_PUBLIC_SAVOU_VEHICLES=0
export SAVOU_TEST_VEHICLES=0
npx --no-install expo export --platform web --output-dir "$preview"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$preview" > "$preview/server.log" 2>&1 &
server_pid=$!
for ((attempt=0; attempt<30; attempt++)); do
  if ! kill -0 "$server_pid" 2>/dev/null; then
    cat "$preview/server.log" >&2
    exit 1
  fi
  if curl -fsS "$SAVOU_TEST_URL" >/dev/null 2>&1; then
    node tests/consumer-quality.mjs
    exit
  fi
  sleep 1
done
cat "$preview/server.log" >&2
exit 1
