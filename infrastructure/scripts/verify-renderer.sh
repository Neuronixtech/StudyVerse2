#!/usr/bin/env bash
# Checks the PDF renderer in containers locked down exactly as in compose.yaml: Chromium's
# sandbox, isolation from network and files, limits, and recovery from crashes. It uses
# throwaway containers and volumes only, and no other service. Run from the repository root.
set -euo pipefail
cd "$(dirname "$0")/../.."
name="sv-renderer-$(openssl rand -hex 4)"
image="$name"
cleanup() {
  docker rm -f "$name" "$name-small" "$name-slow" >/dev/null 2>&1 || true
  docker volume rm "$name" "$name-small" "$name-slow" >/dev/null 2>&1 || true
  docker rmi "$image" >/dev/null 2>&1 || true
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }

# The same restrictions as the service in compose.yaml and compose.staging.yaml.
locked=(--network none --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 256
  --tmpfs /tmp:size=256m,mode=1777 --cpus 1 -v "$PWD/renderer/test:/test:ro"
  -v "$PWD/backend/src/papers/printable.ts:/printable.ts:ro")
filter=(--security-opt "seccomp=infrastructure/docker/renderer-seccomp.json")
start() { # name, options...
  local n=$1; shift
  docker run -d --name "$n" "${locked[@]}" -v "$n:/run/renderer" "$@" "$image" >/dev/null
  for _ in $(seq 100); do
    docker logs "$n" 2>&1 | grep -q '"event":"ready"' && return
    sleep 0.3
  done
  docker logs "$n"; fail "$n did not become ready"
}
# send <container> <javascript expression for the HTML>: prints the status and the pages.
send() {
  docker exec -i "$1" node -e '
    const html = eval(process.argv[1]);
    const req = require("http").request({ socketPath: "/run/renderer/print.sock", method: "POST", path: "/print" }, (res) => {
      res.resume().on("end", () => console.log(res.statusCode, res.headers["x-pages"] ?? "-"));
    });
    req.on("error", (e) => console.log(e.code, "-"));
    req.end(html);' "$2"
}
clean() { # nothing of a document stays behind
  docker exec "$1" sh -c '! cat /proc/[0-9]*/comm 2>/dev/null | grep -q ^chrome && [ -z "$(ls -A /tmp)" ]' || fail "$1: a process or file remains"
}
heavy='"<!doctype html>" + "<table><tr><td>cell<td>cell<td>cell</table>".repeat(60000)'

step "Build"
docker build -q -f infrastructure/docker/renderer.Dockerfile -t "$image" . >/dev/null

step "Without its system call filter, Chromium's sandbox cannot start and neither does the service"
if docker run --rm "${locked[@]}" --memory 2g "$image" >/dev/null 2>&1; then fail "it started without the sandbox"; fi

step "Documents, isolation and limits"
start "$name" "${filter[@]}" --memory 2g --memory-swap 2g -e PLATFORM_SECRET=left-behind
docker exec -w /test "$name" node --test --test-reporter=spec /test/renderer.test.mjs
[ "$(docker inspect -f '{{.HostConfig.Privileged}} {{.Config.User}} {{.HostConfig.NetworkMode}}' "$name")" = "false node none" ] || fail "container settings"

step "Settings that a platform adds reach no process that prints"
send "$name" "$heavy" >/dev/null &
sent=$!
for _ in $(seq 100); do docker exec "$name" sh -c 'cat /proc/[0-9]*/comm 2>/dev/null | grep -q ^chrome' && break; sleep 0.1; done
# Only processes of the service count: those of `docker exec` and the health check have no parent here.
seen="$(docker exec "$name" sh -c 'for p in /proc/[0-9]*; do
  name=$(cat $p/comm 2>/dev/null) || continue
  [ "$p" = /proc/1 ] || [ "$(sed -n "s/^PPid:[[:space:]]*//p" $p/status 2>/dev/null)" != 0 ] || continue
  case $name in tini|node|chrome*) ;; *) continue;; esac
  settings=$(tr "\0" "\n" 2>/dev/null <$p/environ) || continue
  [ -n "$settings" ] || continue
  case $settings in *PLATFORM_SECRET*) echo "$name holds it";; *) echo "$name clean";; esac
done' 2>/dev/null | sort | uniq -c)"
echo "$seen"
for process in tini node chrome; do grep -q "$process.* clean" <<<"$seen" || fail "$process was not checked"; done
! grep -q "holds it" <<<"$seen" || fail "a process holds a setting of the platform"
wait "$sent"

step "A browser that is killed fails its document alone"
send "$name" "$heavy" >"/tmp/$name.out" &
sent=$!
for _ in $(seq 100); do docker exec "$name" sh -c 'cat /proc/[0-9]*/comm 2>/dev/null | grep -q ^chrome' && break; sleep 0.1; done
sleep 1
docker exec "$name" sh -c 'for p in /proc/[0-9]*; do grep -q ^chrome $p/comm 2>/dev/null && kill -9 ${p#/proc/} 2>/dev/null; done; true'
wait "$sent"
answer="$(cat "/tmp/$name.out")"; rm -f "/tmp/$name.out"; echo "$answer"
[ "$answer" = "500 -" ] || fail "expected a failure"
clean "$name"
[ "$(send "$name" '"<!doctype html><p>next"')" = "200 1" ] || fail "the next document did not print"

step "The service restarts after it is killed, and works again"
docker update --restart unless-stopped "$name" >/dev/null
docker exec "$name" sh -c 'for p in /proc/[0-9]*; do [ "$(cat $p/comm 2>/dev/null)" = node ] && kill -9 ${p#/proc/}; done; true' || true
for _ in $(seq 100); do [ "$(send "$name" '"<!doctype html><p>back"' 2>/dev/null || true)" = "200 1" ] && back=1 && break; sleep 0.3; done
[ "${back:-}" = 1 ] || fail "it did not come back"
clean "$name"

limited() { # name, expected reason in the log, options...
  local n=$1 reason=$2 answer; shift 2
  start "$n" "${filter[@]}" "$@"
  answer="$(send "$n" "$heavy")"
  docker logs "$n" 2>&1 | tail -1
  [ "$answer" = "500 -" ] || fail "expected a failure, not $answer"
  docker logs "$n" 2>&1 | tail -1 | grep -q "$reason" || fail "it failed for another reason"
  clean "$n"
  [ "$(send "$n" '"<!doctype html><p>next"')" = "200 1" ] || fail "the next document did not print"
}
step "A document that needs too much memory fails alone"
limited "$name-small" crash --memory 400m --memory-swap 400m
step "A document that takes too long fails alone"
limited "$name-slow" "time limit" --memory 2g --memory-swap 2g -e RENDERER_TIMEOUT_MS=1000

echo
echo "The renderer is sandboxed, isolated and limited, and recovers."
