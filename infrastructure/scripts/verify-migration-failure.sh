#!/usr/bin/env bash
# Exercise a failed migration on an empty tmpfs database. Never use the developer project.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
work="$(mktemp -d)"
project="sv-migration-test-$(openssl rand -hex 8)"
for key in POSTGRES_PASSWORD STUDYVERSE_MIGRATOR_PASSWORD STUDYVERSE_APP_PASSWORD AUTH_AUDIT_KEY; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
done >"$work/settings"
cat >"$work/failure.yaml" <<'YAML'
services:
  postgres:
    volumes:
      - type: tmpfs
        target: /var/lib/postgresql
  migrate:
    environment:
      DATABASE_MIGRATION_URL: postgresql://studyverse_migrator:invalid-test-password@postgres:5432/studyverse_test
YAML
dc=(docker compose --project-name "$project" --env-file "$work/settings" -f compose.yaml -f "$work/failure.yaml")
cleanup() {
  # This throwaway project's own volumes only (the backend's media volume).
  "${dc[@]}" down --volumes
  rm -f "$work/settings" "$work/failure.yaml"
  rmdir "$work"
}
trap cleanup EXIT
if "${dc[@]}" up --build --detach backend; then
  echo "The backend started despite invalid migration credentials" >&2
  exit 1
fi
migrate="$("${dc[@]}" ps -aq migrate)"
[[ "$(docker inspect -f '{{.State.Status}}' "$migrate")" == exited ]]
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$migrate")" != 0 ]]
"${dc[@]}" logs --no-color migrate | grep -q 'P1000'
backend="$("${dc[@]}" ps -aq backend)"
if [[ -n "$backend" ]]; then
  [[ "$(docker inspect -f '{{.State.Status}}' "$backend")" == created ]]
fi
echo "Migration authentication failed as expected and the backend never started."
