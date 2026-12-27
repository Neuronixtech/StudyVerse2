#!/usr/bin/env bash
# Exercise a running, fresh local CI stack. Never provision an Owner on a developer DB.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${COMPOSE_PROJECT_NAME:?select the isolated test project}"
dc=(docker compose)
database="$("${dc[@]}" exec -T backend node -p 'new URL(process.env.DATABASE_URL).pathname')"
[[ "$database" == /studyverse_test ]]
web="http://$("${dc[@]}" port caddy 8080)"
curl -fsS "$web/api/v1/health/live" >/dev/null
curl -fsS "$web/api/v1/health/ready" >/dev/null
curl -fsS "$web/file.svg" >/dev/null

sql() { "${dc[@]}" exec -T postgres psql -X -U postgres -d studyverse_test -Atqc "$1"; }
migrate="$("${dc[@]}" ps -aq migrate)"
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$migrate")" == 0 ]]
[[ "$(sql "SELECT string_agg(migration_name, ',' ORDER BY migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")" == "20261125070533_init,20261130000000_auth_identity,20261214000000_photon_exam_permissions,20261215120000_academic_taxonomy,20261219000000_institution_access,20261220000000_question_bank,20261221000000_paper_builder,20261224000000_paper_generation,20261225000000_exam_blueprints,20261226000000_paper_lifecycle,20261227000000_paper_sets_and_history,20261228000000_institution_branding,20261229000000_paper_documents,20261230000000_printable_questions,20261231000000_formula_characters" ]]
for service in frontend backend renderer; do
  id="$("${dc[@]}" ps -q "$service")"
  [[ "$(docker inspect -f '{{.State.Health.Status}}' "$id")" == healthy ]]
  [[ "$(docker inspect -f '{{.Config.User}}' "$id")" == node ]]
  image="$(docker inspect -f '{{.Image}}' "$id")"
  [[ -z "$(docker run --rm --network none --entrypoint sh "$image" -c 'find / -xdev -name node_modules -prune -o -name ".env*" -print 2>/dev/null; true')" ]]
  if docker image inspect -f '{{json .Config.Env}}' "$image" | grep -Eq 'DATABASE_URL|PASSWORD|AUTH_AUDIT_KEY|AUTH_GOOGLE_SECRET'; then
    echo "Credential setting in $service image" >&2
    exit 1
  fi
done
# Question images: the only writable path is the media volume, owned by the app user.
"${dc[@]}" exec -T backend sh -c 'test "$MEDIA_STORAGE_DIR" = /var/lib/studyverse/media && test -w "$MEDIA_STORAGE_DIR" && ! test -w /app'
"${dc[@]}" exec -T backend node --input-type=module -e 'import argon2 from "argon2"; import fs from "node:fs"; if(fs.existsSync("/app/node_modules/prisma") || !(await argon2.verify(await argon2.hash("fixture"),"fixture"))) process.exit(1)'

renderer="$(docker inspect -f '{{.HostConfig.NetworkMode}} {{.HostConfig.Privileged}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{len .HostConfig.CapAdd}} {{.HostConfig.CapDrop}}' "$("${dc[@]}" ps -q renderer)")"
[[ "$renderer" == "none false true 2147483648 0 [ALL]" ]] || { echo "renderer settings: $renderer" >&2; exit 1; }

umask 077
work="$(mktemp -d)"
export TEST_OWNER_SETUP_FILE="$work/enrollment"
export TEST_OWNER_EMAIL=compose-owner@example.test
TEST_OWNER_PASSWORD="$(openssl rand -hex 24)"
export TEST_OWNER_PASSWORD
enrollment="/tmp/enrollment-$(openssl rand -hex 12)"
trap 'rm -f "$TEST_OWNER_SETUP_FILE"; rmdir "$work"' EXIT
printf '%s\n' "$TEST_OWNER_PASSWORD" | "${dc[@]}" exec -T backend node dist/identity/bootstrap-owner.js --email "$TEST_OWNER_EMAIL" --name Owner --enrollment-file "$enrollment"
"${dc[@]}" exec -T backend cat "$enrollment" >"$TEST_OWNER_SETUP_FILE"
"${dc[@]}" exec -T backend rm "$enrollment"
npm --prefix tests/integration run test:compose
# The browser suite made documents, or it only saw that this stack cannot.
[[ "$(sql "SELECT count(*) FROM paper_documents WHERE status = 'READY'")" -ge 6 ]] || { echo "no PDF documents were made" >&2; exit 1; }
[[ "$("${dc[@]}" exec -T postgres /opt/studyverse/backup/studyverse-verify-media studyverse_test)" == *" 0 missing, 0 corrupted"* ]]
paper_snapshot() {
  sql "SELECT row_to_json(p),row_to_json(s),row_to_json(q)
       FROM exam_papers p JOIN paper_sections s ON s.paper_id=p.id
       JOIN paper_placements q ON q.paper_id=p.id AND q.section_position=s.position
       WHERE p.title='Compose restart specimen' ORDER BY p.id,s.position,q.position"
}
# What finalizing froze and recorded: every snapshot and every use of a question.
finalized_papers() {
  sql "SELECT p.status,row_to_json(s),(SELECT json_agg(u ORDER BY u.item_id) FROM question_usages u WHERE u.paper_id=p.id)
       FROM exam_papers p JOIN paper_snapshots s ON s.paper_id=p.id ORDER BY p.id"
}
paper_before="$(paper_snapshot)"
[[ -n "$paper_before" ]]
finalized_before="$(finalized_papers)"
[[ -n "$finalized_before" ]]
before="$(sql 'SELECT count(*) FROM users')"
[[ "$before" -ge 2 ]]
backend="$("${dc[@]}" ps -q backend)"
"${dc[@]}" stop --timeout 15 backend
[[ "$(docker inspect -f '{{.State.ExitCode}}' "$backend")" == 0 ]]
"${dc[@]}" restart postgres
"${dc[@]}" up -d --wait --wait-timeout 180
[[ "$(sql 'SELECT count(*) FROM users')" == "$before" ]]
[[ "$(paper_snapshot)" == "$paper_before" ]]
[[ "$(finalized_papers)" == "$finalized_before" ]]
curl -fsS "$web/api/v1/health/ready" >/dev/null
echo "Compose routing, identity, migration, restart persistence and graceful shutdown passed."
