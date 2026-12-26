#!/usr/bin/env bash
# Exercise compose.staging.yaml on disposable local infrastructure. Never point it at a
# deployed server. It starts its own Compose project with throwaway secrets and removes
# that project, its volumes and its images at the end.
#
# Stand-ins for what Coolify and the mail provider supply in staging:
#   edge     TLS termination and X-Forwarded-For, like the platform proxy
#   mailpit  an smtps:// server with a throwaway certificate authority
#
#   bash infrastructure/scripts/verify-staging-compose.sh
#   KEEP_STACK=1 bash infrastructure/scripts/verify-staging-compose.sh   # leave it running
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
umask 077
work="$(mktemp -d)"
project="sv-staging-test-$(openssl rand -hex 6)"
edge_port="${STAGING_TEST_EDGE_PORT:-18443}"
mail_port="${STAGING_TEST_MAIL_PORT:-18026}"
origin="https://localhost:$edge_port"
caddy_image=caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
dc=(docker compose --project-name "$project" --project-directory "$root" --env-file "$work/settings"
  -f "$work/compose.staging.yaml" -f "$work/local.yaml")

cleanup() {
  if [[ "${KEEP_STACK:-}" == 1 ]]; then
    echo "Kept project $project; settings in $work"
    return
  fi
  "${dc[@]}" down --volumes --rmi local >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
fail() {
  echo "FAILED: $*" >&2
  exit 1
}

step "Throwaway secrets and certificates"
# Coolify-only key; plain Docker Compose rejects it.
sed '/exclude_from_hc/d' compose.staging.yaml >"$work/compose.staging.yaml"
mkdir "$work/certs"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj "/CN=StudyVerse staging test CA" \
  -keyout "$work/certs/ca.key" -out "$work/certs/ca.pem" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=mailpit" \
  -keyout "$work/certs/mail.key" -out "$work/certs/mail.csr" 2>/dev/null
printf 'subjectAltName=DNS:mailpit\n' >"$work/certs/san.ext"
openssl x509 -req -in "$work/certs/mail.csr" -CA "$work/certs/ca.pem" -CAkey "$work/certs/ca.key" \
  -CAcreateserial -days 1 -extfile "$work/certs/san.ext" -out "$work/certs/mail.pem" 2>/dev/null
chmod 0755 "$work" "$work/certs"
chmod 0644 "$work/certs/ca.pem" "$work/certs/mail.pem" "$work/certs/mail.key"
access_password="$(openssl rand -hex 16)"
access_hash="$(docker run --rm "$caddy_image" caddy hash-password --plaintext "$access_password")"
audit_key="$(openssl rand -hex 32)"
migrator_password="$(openssl rand -hex 24)"
cat >"$work/settings" <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
STUDYVERSE_MIGRATOR_PASSWORD=$migrator_password
STUDYVERSE_APP_PASSWORD=$(openssl rand -hex 24)
AUTH_AUDIT_KEY=$audit_key
AUTH_PUBLIC_ORIGIN=$origin
AUTH_SMTP_URL=smtps://mailpit:1465
AUTH_MAIL_FROM=identity@example.test
AUTH_TERMS_VERSION=staging-test
STAGING_ACCESS_USER=staging
STAGING_ACCESS_PASSWORD_HASH='$access_hash'
STAGING_ACCESS_COOKIE=$(openssl rand -hex 32)
EOF
cat >"$work/local.yaml" <<EOF
services:
  backend:
    environment:
      NODE_EXTRA_CA_CERTS: /certs/ca.pem
    volumes:
      - $work/certs/ca.pem:/certs/ca.pem:ro
    depends_on:
      mailpit:
        condition: service_started
  mailpit:
    image: axllent/mailpit:v1.27.8
    environment:
      MP_SMTP_BIND_ADDR: 0.0.0.0:1465
      MP_SMTP_TLS_CERT: /certs/mail.pem
      MP_SMTP_TLS_KEY: /certs/mail.key
      MP_SMTP_REQUIRE_TLS: "true"
    volumes:
      - $work/certs:/certs:ro
    ports:
      - "127.0.0.1:$mail_port:8025"
  edge:
    image: $caddy_image
    command: ["caddy", "reverse-proxy", "--from", "localhost:8443", "--to", "caddy:8080"]
    ports:
      - "127.0.0.1:$edge_port:8443"
    depends_on:
      caddy:
        condition: service_healthy
EOF

step "Production builds and startup ($project)"
"${dc[@]}" up --detach --build --wait --wait-timeout 420 >"$work/up.log" 2>&1 || {
  tail -40 "$work/up.log"
  fail "stack did not become healthy"
}
sql() { "${dc[@]}" exec -T postgres psql -X -U postgres -d "${2:-studyverse}" -Atqc "$1"; }
for service in postgres backend renderer frontend caddy; do
  id="$("${dc[@]}" ps -q "$service")"
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$id")" == healthy ]] || fail "$service not healthy"
  [[ "$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$id")" == unless-stopped ]] || fail "$service restart policy"
  [[ "$(docker inspect -f '{{len .HostConfig.PortBindings}}' "$id")" == 0 ]] || fail "$service publishes a host port"
  [[ "$(docker inspect -f '{{.HostConfig.Memory}}' "$id")" -gt 0 ]] || fail "$service has no memory limit"
done
[[ "$(docker inspect -f '{{.HostConfig.NetworkMode}} {{.HostConfig.Privileged}} {{.Config.User}}' "$("${dc[@]}" ps -q renderer)")" == "none false node" ]] || fail "renderer isolation"
echo "postgres, backend, renderer, frontend, caddy: healthy, restart unless-stopped, no host ports, memory limits set"
migrate="$("${dc[@]}" ps -aq migrate)"
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$migrate")" == 0 ]] || fail "migrate exit code"
[[ "$("${dc[@]}" exec -T backend printenv NODE_ENV)" == production ]] || fail "backend NODE_ENV"
echo "migrate exited 0; API runs with NODE_ENV=production"

step "Migrations, catalogue and database roles"
expected="$(cd database/prisma/migrations && for m in */migration.sql; do
  printf '%s %s\n' "${m%/migration.sql}" "$(shasum -a 256 "$m" | cut -d' ' -f1)"
done)"
recorded="$(sql "SELECT migration_name || ' ' || checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name")"
[[ "$recorded" == "$expected" ]] || fail "recorded migrations differ: $recorded"
echo "$recorded"
[[ "$(sql "SELECT count(*) FILTER (WHERE description IS NULL) || '/' || count(*) FILTER (WHERE description IS NOT NULL) FROM permissions")" == 16/17 ]] ||
  fail "permission catalogue"
[[ "$(sql "SELECT (SELECT count(*) FROM role_permissions) + (SELECT count(*) FROM user_permissions) + (SELECT count(*) FROM invitation_permissions)")" == 0 ]] ||
  fail "unexpected permission assignments"
echo "permissions: 16 legacy + 17 Photon Exam, 0 assignments"
[[ "$(sql "SELECT string_agg(datname, ',' ORDER BY datname) FROM pg_database WHERE NOT datistemplate" postgres)" == postgres,studyverse ]] ||
  fail "unexpected databases"
echo "databases: postgres, studyverse (no shadow or test database)"
[[ "$(sql "SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname = 'studyverse_app'")" == f ]] || fail "app role privileges"
app_url="postgresql://studyverse_app:$(grep '^STUDYVERSE_APP_PASSWORD=' "$work/settings" | cut -d= -f2)@127.0.0.1:5432/studyverse"
if "${dc[@]}" exec -T postgres psql -X "$app_url" -qc "CREATE TABLE staging_probe (id int)" >/dev/null 2>&1; then
  fail "the runtime role can change the schema"
fi
echo "studyverse_app: not superuser, cannot create tables"

step "Gateway: privacy, indexing and routing"
code() { curl -ks -o /dev/null -w '%{http_code}' "$@"; }
[[ "$(code "$origin/")" == 401 ]] || fail "site reachable without the staging password"
[[ "$(code "$origin/api/v1/auth/session")" == 401 ]] || fail "API reachable without the staging password"
[[ "$(code -u "staging:$access_password" "$origin/")" == 200 ]] || fail "site with the staging password"
[[ "$(code "$origin/api/v1/health/ready")" == 200 ]] || fail "readiness"
curl -ks "$origin/robots.txt" | grep -qx 'Disallow: /' || fail "robots.txt"
curl -ksI -u "staging:$access_password" "$origin/" | grep -qi '^x-robots-tag: noindex, nofollow' || fail "X-Robots-Tag"
[[ "$(code -u "staging:$access_password" "$origin/api/docs")" == 404 ]] || fail "API docs exposed"
echo "401 without the staging password (site and API); 200 with it; health and robots.txt open;"
echo "noindex header; API docs disabled"

step "Institutional edition: learner features hidden, sign-up closed"
[[ "$("${dc[@]}" exec -T backend printenv AUTH_LEARNER_SIGNUP)" == closed ]] || fail "AUTH_LEARNER_SIGNUP"
for path in /courses /tests /books /books/cart /subscribe /dashboard /signup /verify-email /exam/t-demo/live /admin/courses /admin/bookstore /admin/settings; do
  [[ "$(code -u "staging:$access_password" "$origin$path")" == 404 ]] || fail "learner page $path is served"
done
for path in / /login /forgot-password /institution /institution/accept /admin/login /admin/institutions; do
  [[ "$(code -u "staging:$access_password" "$origin$path")" == 200 ]] || fail "$path is not served"
done
signup="$(curl -ks -u "staging:$access_password" -X POST "$origin/api/v1/auth/register" \
  -H "Origin: $origin" -H "X-StudyVerse-Request: 1" -H "Content-Type: application/json" \
  --data '{"email":"nobody@example.test","displayName":"Nobody"}')"
grep -q '"code":"signup_closed"' <<<"$signup" || fail "learner registration is open: $signup"
echo "learner pages answer 404, institution and admin pages 200; registration refused (signup_closed)"

step "Client address through two proxies (TRUST_PROXY=2)"
curl -ks -o /dev/null -u "staging:$access_password" -X POST "$origin/api/v1/auth/login" \
  -H "Origin: $origin" -H "X-StudyVerse-Request: 1" -H "Content-Type: application/json" \
  -H "X-Forwarded-For: 203.0.113.9" \
  --data '{"email":"nobody@example.test","password":"not-the-password","audience":"learner"}'
recorded_ip_hash="$(sql "SELECT ip_hash FROM auth_events WHERE type = 'LOGIN_FAILED' ORDER BY created_at DESC LIMIT 1")"
ip_of() { docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$("${dc[@]}" ps -q "$1")"; }
hmac() { printf 'ip\0%s' "$1" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$audit_key" | awk '{print $NF}'; }
[[ -n "$recorded_ip_hash" ]] || fail "no failed-login event recorded"
for candidate in 203.0.113.9 $(ip_of edge) $(ip_of caddy); do
  [[ "$recorded_ip_hash" != "$(hmac "$candidate")" ]] || fail "API recorded $candidate as the client"
done
echo "recorded client is neither the forged address nor a proxy"

step "Owner bootstrap (as documented for the Coolify terminal)"
owner_password="$(openssl rand -hex 24)"
printf '%s\n' "$owner_password" | "${dc[@]}" exec -T backend node dist/identity/bootstrap-owner.js \
  --email owner@example.test --name "Staging Owner" --enrollment-file /tmp/owner-enrollment
"${dc[@]}" exec -T backend cat /tmp/owner-enrollment >"$work/owner-enrollment"
"${dc[@]}" exec -T backend rm /tmp/owner-enrollment

step "Browser suite through the staging gateway (smtps mail, passkeys, Staff permissions, institutions)"
(
  cd tests/integration
  AUTH_PUBLIC_ORIGIN="$origin" TEST_MAILPIT="http://127.0.0.1:$mail_port" \
    AUTH_MAIL_FROM=identity@example.test AUTH_MAIL_FROM_NAME="Photon Educare" \
    STAGING_ACCESS_USER=staging STAGING_ACCESS_PASSWORD="$access_password" \
    TEST_OWNER_EMAIL=owner@example.test TEST_OWNER_PASSWORD="$owner_password" \
    TEST_OWNER_SETUP_FILE="$work/owner-enrollment" \
    npx playwright test --config staging.config.ts --project staging-gate
  # Every request arrives from this one address, and the API allows 240 a minute per
  # address (a fixed window). Let the gate suite's window close so the identity suite
  # starts with the budget a single client would have, rather than raising the limit.
  echo "waiting 61s for the per-address request window to reset"
  sleep 61
  AUTH_PUBLIC_ORIGIN="$origin" TEST_MAILPIT="http://127.0.0.1:$mail_port" \
    AUTH_MAIL_FROM=identity@example.test AUTH_MAIL_FROM_NAME="Photon Educare" \
    STAGING_ACCESS_USER=staging STAGING_ACCESS_PASSWORD="$access_password" \
    TEST_OWNER_EMAIL=owner@example.test TEST_OWNER_PASSWORD="$owner_password" \
    TEST_OWNER_SETUP_FILE="$work/owner-enrollment" \
    npx playwright test --config staging.config.ts --project identity
)

step "Backup, restore into a new database, and switch"
users="$(sql "SELECT count(*) FROM users")"
dump="/backups/studyverse-verify.dump"
"${dc[@]}" exec -T postgres pg_dump -U postgres -d studyverse --format=custom --file="$dump"
"${dc[@]}" exec -T postgres pg_restore --list "$dump" >/dev/null
sql "CREATE DATABASE studyverse_restored OWNER studyverse_migrator" postgres
sql "REVOKE ALL ON DATABASE studyverse_restored FROM PUBLIC; GRANT CONNECT ON DATABASE studyverse_restored TO studyverse_app" postgres
"${dc[@]}" exec -T postgres pg_restore -U postgres -d studyverse_restored --exit-on-error "$dump"
[[ "$(sql "SELECT count(*) FROM users" studyverse_restored)" == "$users" ]] || fail "restored user count"
printf 'STUDYVERSE_DATABASE=studyverse_restored\n' >>"$work/settings"
"${dc[@]}" up --detach --wait --wait-timeout 180 >"$work/switch.log" 2>&1 || {
  tail -20 "$work/switch.log"
  fail "stack did not start on the restored database"
}
[[ "$(sql "SELECT count(*) FROM pg_stat_activity WHERE usename = 'studyverse_app' AND datname = 'studyverse_restored'" postgres)" -gt 0 ]] ||
  fail "API is not using the restored database"
[[ "$(code "$origin/api/v1/health/ready")" == 200 ]] || fail "readiness after restore"
[[ "$(sql "SELECT count(*) FROM users" studyverse)" == "$users" ]] || fail "original database changed"
echo "restored $users users into studyverse_restored; API switched; original database kept"

step "Restart and redeploy persistence"
"${dc[@]}" restart postgres >/dev/null
"${dc[@]}" down >/dev/null
"${dc[@]}" up --detach --wait --wait-timeout 300 >/dev/null
[[ "$(sql "SELECT count(*) FROM users" studyverse_restored)" == "$users" ]] || fail "data lost after down/up"
[[ "$(code "$origin/api/v1/health/ready")" == 200 ]] || fail "readiness after redeploy"
echo "data kept across restart and down/up (named volume)"

printf '\nStaging Compose verification passed.\n'
