#!/usr/bin/env bash
# Backs up a disposable stack holding published questions with images and a finalized paper
# with a logo and its PDF documents (database and media, with the scripts in database/backup), restores both into a completely fresh stack, and
# checks the result: every media object present, questions rendering, access rules, and that
# missing or corrupted media is reported. Two throwaway Compose projects with throwaway
# secrets; never the developer project and never the real staging environment.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
work="$(mktemp -d)"
src="sv-backup-src-$(openssl rand -hex 6)"
dst="sv-backup-dst-$(openssl rand -hex 6)"
for key in POSTGRES_PASSWORD STUDYVERSE_MIGRATOR_PASSWORD STUDYVERSE_APP_PASSWORD AUTH_AUDIT_KEY; do
  printf '%s=%s\n' "$key" "$(openssl rand -hex 32)"
done >"$work/settings"
cat >>"$work/settings" <<'EOF'
STUDYVERSE_DATABASE=studyverse_test
WEB_PORT=48180
MAILPIT_PORT=48125
ADMINER_PORT=48181
EOF
compose() { docker compose --project-name "$1" --env-file "$work/settings" -f compose.yaml "${@:2}"; }
cleanup() {
  compose "$src" down --volumes --rmi local >/dev/null 2>&1 || true
  compose "$dst" down --volumes --rmi local >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
psql_in() { compose "$1" exec -T postgres psql -X -v ON_ERROR_STOP=1 -U postgres -d "$2" -Atqc "$3"; }
# The runner's own docker compose calls use these throwaway settings, never a developer .env.
playwright() {
  (cd tests/integration && COMPOSE_ENV_FILES="$work/settings" COMPOSE_PROJECT_NAME="$1" BACKUP_PHASE="$2" \
    BACKUP_STATE="$work/state.json" OWNER_SESSION_PROOF="${proof:-}" npx playwright test --config backup.config.ts)
}

step "Source stack"
compose "$src" up -d --build --wait --wait-timeout 300 >/dev/null
# An Owner session for seeding, created as the backend's integration tests do: the passkey
# enrollment flow is covered by the browser identity suite.
# A session proof has the API's format: 32 random bytes, base64url without padding.
proof="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"
proof_hash="$(printf '%s' "$proof" | shasum -a 256 | cut -d' ' -f1)"
psql_in "$src" studyverse_test "
  WITH u AS (INSERT INTO users (id, email, normalized_email, display_name, email_verified_at, updated_at)
             VALUES (gen_random_uuid(), 'restore-owner@example.test', 'restore-owner@example.test', 'Owner', now(), now()) RETURNING id),
       r AS (INSERT INTO user_roles (user_id, role_id) SELECT u.id, roles.id FROM u, roles WHERE roles.key = 'OWNER')
  INSERT INTO user_sessions (id, user_id, token_hash, administrative, expires_at, authenticated_at, last_seen_at)
  SELECT gen_random_uuid(), u.id, '$proof_hash', true, now() + interval '8 hours', now(), now() FROM u;" >/dev/null
playwright "$src" seed

step "Back up the database and the media volume (one set)"
compose "$src" exec -T postgres /opt/studyverse/backup/studyverse-backup studyverse_test restore-check
files="(SELECT storage_key FROM media_assets UNION ALL SELECT storage_key FROM institution_logos UNION ALL SELECT storage_key FROM paper_documents WHERE status = 'READY')"
recorded="$(psql_in "$src" studyverse_test "SELECT count(*) FROM $files f")"
logos="$(psql_in "$src" studyverse_test "SELECT count(*) FROM institution_logos")"
[[ "$logos" == 2 ]] || { echo "expected the two logo versions of the seeded institution, found $logos" >&2; exit 1; }
documents="$(psql_in "$src" studyverse_test "SELECT count(*) FROM paper_documents WHERE status = 'READY'")"
[[ "$documents" == 3 ]] || { echo "expected three finished documents, found $documents" >&2; exit 1; }
# The off-server copy: out of the source stack, checked, into the new one.
mkdir "$work/offsite"
for f in studyverse-restore-check.dump studyverse-restore-check.media.tar.gz studyverse-restore-check.sha256; do
  compose "$src" cp "postgres:/backups/$f" "$work/offsite/$f" >/dev/null
done
(cd "$work/offsite" && shasum -a 256 -c studyverse-restore-check.sha256)
compose "$src" down --volumes --rmi local >/dev/null

step "Restore both into a completely fresh stack"
compose "$dst" up -d --wait --wait-timeout 120 postgres >/dev/null
compose "$dst" exec -T postgres mkdir -p /backups
for f in studyverse-restore-check.dump studyverse-restore-check.media.tar.gz studyverse-restore-check.sha256; do
  compose "$dst" cp "$work/offsite/$f" "postgres:/backups/$f" >/dev/null
done
restored=studyverse_restored_test
psql_in "$dst" postgres "CREATE DATABASE $restored OWNER studyverse_migrator" >/dev/null
psql_in "$dst" postgres "REVOKE ALL ON DATABASE $restored FROM PUBLIC; GRANT CONNECT ON DATABASE $restored TO studyverse_app" >/dev/null
compose "$dst" exec -T postgres pg_restore -U postgres -d "$restored" --exit-on-error /backups/studyverse-restore-check.dump
[[ -z "$(compose "$dst" exec -T postgres ls -A /media)" ]] || { echo "the new media volume is not empty" >&2; exit 1; }
compose "$dst" exec -T postgres /opt/studyverse/backup/studyverse-restore-media /backups/studyverse-restore-check.media.tar.gz
# Restoring twice is refused rather than mixed in.
if compose "$dst" exec -T postgres /opt/studyverse/backup/studyverse-restore-media /backups/studyverse-restore-check.media.tar.gz 2>/dev/null; then
  echo "a second restore into a non-empty volume was not refused" >&2
  exit 1
fi
report="$(compose "$dst" exec -T postgres /opt/studyverse/backup/studyverse-verify-media "$restored")"
echo "$report"
grep -q "^media: $recorded recorded, 0 missing, 0 corrupted" <<<"$report"
STUDYVERSE_DATABASE="$restored" compose "$dst" up -d --build --wait --wait-timeout 300 >/dev/null
# The restored volume still belongs to the API's user: it can store new uploads.
compose "$dst" exec -T backend sh -c 'test -w "$MEDIA_STORAGE_DIR"'

step "Restored questions, images and access"
STUDYVERSE_DATABASE="$restored" playwright "$dst" verify

step "Missing and corrupted media are detected and reported"
# The verify phase stored one more image (the restored volume accepts uploads).
recorded="$(psql_in "$dst" "$restored" "SELECT count(*) FROM $files f")"
missing="$(psql_in "$dst" "$restored" "SELECT storage_key FROM media_assets ORDER BY storage_key LIMIT 1")"
corrupt="$(psql_in "$dst" "$restored" "SELECT storage_key FROM media_assets ORDER BY storage_key OFFSET 1 LIMIT 1")"
# And the earlier logo version, which only the finalized paper still uses.
logo="$(psql_in "$dst" "$restored" "SELECT storage_key FROM institution_logos l JOIN paper_snapshots s ON s.logo_id = l.id")"
document="$(psql_in "$dst" "$restored" "SELECT storage_key FROM paper_documents WHERE kind = 'KEY'")"
compose "$dst" exec -T postgres sh -c "rm '/media/$missing' '/media/$logo' '/media/$document' && printf x >>'/media/$corrupt'"
if report="$(compose "$dst" exec -T postgres /opt/studyverse/backup/studyverse-verify-media "$restored")"; then
  echo "$report"
  echo "verify-media did not fail on missing and corrupted files" >&2
  exit 1
fi
echo "$report"
grep -q "^MISSING .* $missing\$" <<<"$report"
grep -q "^MISSING .* $logo\$" <<<"$report"
grep -q "^MISSING .* $document\$" <<<"$report"
grep -q "^CORRUPTED .* $corrupt\$" <<<"$report"
grep -q "^media: $recorded recorded, 3 missing, 1 corrupted" <<<"$report"

echo
echo "Database and media backup, off-server copy, fresh restore and verification passed."
