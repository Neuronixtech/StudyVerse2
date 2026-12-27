# Coolify staging deployment

This guide deploys StudyVerse to **https://staging.photoneducare.com** as a Git-based Docker Compose application on the existing self-hosted Coolify instance. It also covers backups, restores and recovery after a failed migration.

The production domain, photoneducare.com, is out of scope. It gets its own resource, secrets and database later.

Staging is private. The whole site is behind a browser password and sends `noindex` headers. Use synthetic examination content and test accounts only, and never invite real learners.

## Contents

1. [What gets deployed](#1-what-gets-deployed)
2. [Before you start](#2-before-you-start)
3. [Generate staging secrets](#3-generate-staging-secrets)
4. [Create the DNS record in Hostinger](#4-create-the-dns-record-in-hostinger)
5. [Create the Coolify application](#5-create-the-coolify-application)
6. [Configure environment variables](#6-configure-environment-variables)
7. [Configure the domain and HTTPS](#7-configure-the-domain-and-https)
8. [Check persistent storage](#8-check-persistent-storage)
9. [First deployment](#9-first-deployment)
10. [Verify health, migrations and isolation](#10-verify-health-migrations-and-isolation)
11. [Bootstrap the Owner](#11-bootstrap-the-owner)
12. [Register the Owner passkey](#12-register-the-owner-passkey)
13. [Test authentication and Staff permission management](#13-test-authentication-and-staff-permission-management)
14. [Configure and test Google sign-in](#14-configure-and-test-google-sign-in)
15. [Configure backups](#15-configure-backups)
16. [Restore a backup](#16-restore-a-backup)
17. [Recover from a failed migration](#17-recover-from-a-failed-migration)
18. [Rollback limitations](#18-rollback-limitations)
19. [Redeploy later changes](#19-redeploy-later-changes)
20. [Environment variable reference](#20-environment-variable-reference)
21. [Staging and production isolation](#21-staging-and-production-isolation)
22. [Local verification](#22-local-verification)
23. [Open items before the first deployment](#23-open-items-before-the-first-deployment)

## 1. What gets deployed

[`compose.staging.yaml`](../../compose.staging.yaml) defines six services. They reuse the Dockerfiles and build targets of the local stack:

```
Browser ──HTTPS──▶ Coolify proxy (TLS, Let's Encrypt)
                     │  routes staging.photoneducare.com to caddy:8080
                     ▼
                   caddy ── staging password, noindex, one origin for site and /api
                     ├── /api/*  ──▶ backend:3001  (NestJS, NODE_ENV=production)
                     └── /*      ──▶ frontend:3000 (Next.js standalone build)
                   backend ──▶ postgres:5432 as studyverse_app (rows only)
                   backend ──▶ renderer (a socket file in a shared volume; the renderer has no network)
                   migrate ──▶ postgres:5432 as studyverse_migrator (runs once per deploy)
```

| Service | Image | Role |
|---|---|---|
| `postgres` | PostgreSQL 18.7 with [`database/init`](../../database/init/01-roles-and-databases.sh) baked in | Stores data in the `postgres-data` volume. Creates the two roles and the `studyverse` database on first start only. |
| `migrate` | backend `migrator` target | Runs `prisma migrate deploy` with the owner role, then exits. The API starts only after it succeeds. |
| `backend` | backend `runtime` target | Production API. Runs as a non-root user on a read-only filesystem with all capabilities dropped. |
| `renderer` | [`renderer.Dockerfile`](../../infrastructure/docker/renderer.Dockerfile) | Prints finished pages as PDF with Chromium, one document at a time. No network, non-root, read-only filesystem, all capabilities dropped, Chromium's own sandbox on. |
| `frontend` | [`frontend.Dockerfile`](../../infrastructure/docker/frontend.Dockerfile) | Production Next.js build in gateway mode. Same-origin `/api`. |
| `caddy` | Caddy with [`Caddyfile.staging`](../../infrastructure/caddy/Caddyfile.staging) baked in | The only routed service. It applies the access gate, robots rules and security headers, and trusts `X-Forwarded-For` only from private addresses. |

Design notes:

- **No service publishes a host port.** PostgreSQL, the API and the frontend are reachable only inside the stack's network. Mailpit and Adminer are not part of staging.
- **The renderer needs a system call filter.** Compose reads [`renderer-seccomp.json`](../../infrastructure/docker/renderer-seccomp.json) from the repository checkout when it creates the container. If the browser's sandbox cannot start, the renderer stops with an explanation in its log, and the rest of the application keeps working. Never answer that with a privileged container or an unrestricted filter.
- **No custom networks.** Coolify creates an isolated network for each resource and asks Compose files not to declare their own. Every service shares that network, so isolation relies on publishing no ports. The local development stack keeps its internal database network.
- **Initialization files are baked into images.** The database init script and the Caddyfile are copied into their images. Nothing depends on repository files being present on the server, so "Preserve repository during deployment" is not needed.
- **Restart policies and limits.** Long-running services restart `unless-stopped` and have CPU and memory limits, which you can override with variables. `migrate` never restarts and is excluded from health status (`exclude_from_hc`, a Coolify extension).
- **Different from local.** The local [`compose.yaml`](../../compose.yaml) is unchanged and still the development stack. The one shared change is that the init script skips the shadow and test databases when `STUDYVERSE_DEV_DATABASES=false`. Staging sets this; local and CI keep the default.

## 2. Before you start

You need:

- **Coolify access.** Admin access to the Coolify instance, which must be able to read the private GitHub repository `Neuronixtech/StudyVerse2` (GitHub App or deploy key).
- **Server ports.** The Coolify server's public IPv4 address. Ports 80 and 443 must be open to the internet. Port 5432 must **not** be open.
- **Server capacity.** At least 4 GB of RAM plus swap, because the Next.js and NestJS images build on the server. The running limits add up to about 4.7 GB, 2 GB of them for the renderer, so 4 GB is not enough once PDF documents are deployed. Plan for 8 GB, and 3 GB of free disk for the renderer image and its build.
- **Hostinger DNS.** Access to `photoneducare.com` in Hostinger's hPanel. The domain uses Hostinger's nameservers (`athena.dns-parking.com`, `apollo.dns-parking.com`), so DNS records are managed there.
- **Mail (required).** The Hostinger Business Email mailbox `no-reply@photoneducare.com` and its password (section 6). The domain already publishes SPF, DKIM and DMARC records for Hostinger mail. Hostinger has no sandbox mode, so staging can email any address: test only with addresses you control.
- **Google sign-in (optional).** A separate Google OAuth client for staging. Without it, Google sign-in stays disabled.
- **A password manager** for the staging secrets, the Owner password, the setup code and the recovery code.

## 3. Generate staging secrets

Generate each value once and store it in the password manager under "StudyVerse staging". Do not reuse any of them in production.

```bash
openssl rand -hex 24   # POSTGRES_PASSWORD
openssl rand -hex 24   # STUDYVERSE_MIGRATOR_PASSWORD
openssl rand -hex 24   # STUDYVERSE_APP_PASSWORD
openssl rand -hex 32   # AUTH_AUDIT_KEY (exactly 64 hex characters)
openssl rand -hex 32   # STAGING_ACCESS_COOKIE
openssl rand -base64 24  # staging access password, which you share with testers
```

Hash the staging access password for Caddy. Leave a space at the start of the line so bash does not save it in history:

```bash
 docker run --rm caddy:2-alpine caddy hash-password --plaintext 'THE-STAGING-ACCESS-PASSWORD'
```

The output starts with `$2a$14$`. It is `STAGING_ACCESS_PASSWORD_HASH`.

Hex passwords avoid URL-encoding problems, because the database passwords are placed inside connection URLs. If the SMTP user name or password contains `@ : / ? # %`, URL-encode it in `AUTH_SMTP_URL`.

## 4. Create the DNS record in Hostinger

`photoneducare.com` uses Hostinger's nameservers, so the record is created in Hostinger. In hPanel, open **Domains → photoneducare.com → DNS / Nameservers → DNS records** and add:

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `staging` | the Coolify server's public IPv4 | 300 |
| AAAA (only if the server has public IPv6) | `staging` | the server's IPv6 | 300 |

- **Leave the mail records alone.** Do not change the MX, SPF (`TXT @`), DKIM (`hostingermail-*._domainkey`) or DMARC (`_dmarc`) records. Identity email depends on them.
- **No proxy hop.** Hostinger DNS only resolves the name and does not proxy traffic. The proxy chain stays at the two hops that `TRUST_PROXY=2` assumes: the Coolify proxy and the caddy gateway.
- **Certificates.** Coolify obtains the Let's Encrypt certificate directly. The domain has no CAA records today. If you add some later, they must allow `letsencrypt.org`.

Before deploying, check that `dig +short staging.photoneducare.com @1.1.1.1` returns the server address. A short TTL lets you correct a mistake quickly. Raise it once staging is stable.

## 5. Create the Coolify application

1. In Coolify, open the target **Project**. Create a separate **Environment** named `staging`, which keeps staging resources apart from the future production resource.
2. Select **+ New → Private Repository** (with the GitHub App) or **Private Repository (with deploy key)**, then choose `Neuronixtech/StudyVerse2`.
3. Fill in the source settings:
   - **Branch:** `feature/client-exam`
   - **Build Pack:** `Docker Compose`
   - **Base Directory:** `/`
   - **Docker Compose Location:** `/compose.staging.yaml`
4. Save. Coolify reads the file and lists the five services. Do not add `ports:` or custom networks in the UI.
5. Under **General**, leave **Preserve repository during deployment** off. No repository files are bind-mounted.
6. Under **Advanced**, turn **Auto Deploy** off for now. Each staging deployment runs migrations, so deploy deliberately with **Deploy** after taking a backup (see [section 19](#19-redeploy-later-changes)).

## 6. Configure environment variables

Open **Environment Variables**. Coolify lists every variable from the Compose file. Those marked with `:?` are required, and Coolify blocks deployment while any is empty.

Fill them in from the template [`infrastructure/coolify/staging.env.example`](../../infrastructure/coolify/staging.env.example), or paste the template into the **Developer view** and complete it. Every variable is described in [section 20](#20-environment-variable-reference).

| Required variable | Value |
|---|---|
| `POSTGRES_PASSWORD` | from section 3 |
| `STUDYVERSE_MIGRATOR_PASSWORD` | from section 3 |
| `STUDYVERSE_APP_PASSWORD` | from section 3 |
| `AUTH_PUBLIC_ORIGIN` | `https://staging.photoneducare.com` (exact, no trailing slash) |
| `AUTH_AUDIT_KEY` | from section 3 |
| `AUTH_SMTP_URL` | `smtps://no-reply%40photoneducare.com:URL_ENCODED_PASSWORD@smtp.hostinger.com:465` (see "Hostinger SMTP" below). Mark it as a secret. |
| `AUTH_MAIL_FROM` | `no-reply@photoneducare.com` |
| `AUTH_MAIL_FROM_NAME` | `Photon Educare` (optional; this is also the default) |
| `STAGING_ACCESS_USER` | e.g. `photon-staging` |
| `STAGING_ACCESS_PASSWORD_HASH` | the `$2a$14$…` hash. **Set Interpolation to "Literal (keep $ characters as-is)".** |
| `STAGING_ACCESS_COOKIE` | from section 3 (64 hex characters). Mark it as a secret. |

Leave `AUTH_GOOGLE_CLIENT_ID` and `AUTH_GOOGLE_SECRET` empty unless you created the staging OAuth client. Section 14 explains how to create the client and which URIs it needs.

Leave `STUDYVERSE_EDITION` and `AUTH_LEARNER_SIGNUP` unset. Their defaults, `institution` and `closed`, are the Photon Exam institutional release: learner courses, tests, bookstore, cart, dashboards and self-registration are hidden. See [Product edition](#product-edition).

### Hostinger SMTP

| Setting | Value |
|---|---|
| Host and port | `smtp.hostinger.com`, port `465` |
| Security | Implicit TLS, which is the `smtps://` scheme. Port 587 with STARTTLS is not accepted in production mode. |
| User name | `no-reply@photoneducare.com`, written `no-reply%40photoneducare.com` inside the URL |
| Sender | `AUTH_MAIL_FROM` must be the same mailbox. Hostinger can reject a sender that differs from the signed-in account. |
| Display name | `AUTH_MAIL_FROM_NAME=Photon Educare`. Recipients see `Photon Educare <no-reply@photoneducare.com>`. |

URL-encode the password if it contains any of `@ : / ? # % & + $` or spaces. This prints the encoded form without echoing what you type:

```bash
read -rsp 'Mailbox password: ' P; echo
printf %s "$P" | python3 -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.stdin.read(), safe=""))'
unset P
```

If the encoded password contains `$`, set the variable's interpolation to Literal, as for the access gate hash.

After the deployment, check the sign-in without sending an email. In Coolify, open a terminal in the `backend` container and run:

```bash
node -e 'require("nodemailer").createTransport(process.env.AUTH_SMTP_URL).verify().then(()=>console.log("SMTP login OK"),e=>{console.error("SMTP failed:",e.code,e.responseCode??"");process.exit(1)})'
```

It prints only the result and never the URL or the password.

Messages are sent as HTML with a plain-text alternative. They carry no images, web fonts or tracking. Their subjects are "Verify your Photon Educare account", "Reset your Photon Educare password" and "You're invited to join Photon Educare". The link expires after 24 hours for verification, 30 minutes for a password reset, and 24 hours from when a Staff invitation is sent or re-sent. The email states the remaining time.

Leave the optional tuning variables at their defaults.

Coolify scopes variables to both build and runtime by default. Only `STUDYVERSE_EDITION` is used at build time: it is passed to the frontend image as a build argument and fixed in that image. No secret is needed at build time, and none is baked into an image.

## 7. Configure the domain and HTTPS

1. Open **Domains** (or each service's domain field in the service list).
2. Add the domain to the **caddy** service only, with the internal port suffix: `https://staging.photoneducare.com:8080`. The `:8080` is the container port Coolify routes to. Visitors still use the normal port 443.
3. Leave **backend**, **frontend**, **postgres** and **migrate** without domains.
4. Because the domain starts with `https://`, Coolify's proxy requests and renews a Let's Encrypt certificate and redirects HTTP to HTTPS. This needs the DNS record from section 4 and port 80 reachable.

## 8. Check persistent storage

The Compose file declares four named volumes. Coolify creates them with its resource prefix and shows them under **Persistent Storage**:

| Volume | Mounted at | Holds |
|---|---|---|
| `postgres-data` | `postgres:/var/lib/postgresql` | All staging data |
| `postgres-backups` | `postgres:/backups` | `pg_dump` files from section 15 |
| `question-media` | `backend:/var/lib/studyverse/media`, `postgres:/media` | Question bank images (Phase 5), institution logos under `logos/<institution id>/`, and PDF documents under `documents/<institution id>/`. The database keeps only their metadata; the backup set in section 15 covers both. |
| `renderer-socket` | `backend:/run/renderer`, `renderer:/run/renderer` | One socket file, no data. It needs no backup. |

They survive redeploys, restarts and image rebuilds. They are lost only if the volumes are deleted, for example by deleting the resource with **Delete volumes** checked. Never do that to staging.

The PostgreSQL superuser and role passwords are applied **only when the data volume is first initialized**. Changing `STUDYVERSE_*_PASSWORD` later does not change the roles inside an existing database (see [section 20](#20-environment-variable-reference)).

## 9. First deployment

Select **Deploy** and follow the deployment log. Expect:

1. Four images build: `postgres`, `migrate`/`backend` (one Dockerfile), `frontend` and `caddy`. The frontend build takes the longest.
2. `postgres` becomes healthy. On this first start its log shows `studyverse roles and databases created`.
3. `migrate` applies the pending migrations and exits with code 0. On a new database that is all six:
   - `20261125070533_init`
   - `20261130000000_auth_identity`
   - `20261214000000_photon_exam_permissions`
   - `20261215120000_academic_taxonomy`
   - `20261219000000_institution_access`
   - `20261220000000_question_bank`
4. `backend` and `frontend` become healthy, then `caddy`.
5. The resource status shows running. `migrate` shows as exited, which is expected.

If `migrate` fails, the API does not start; see [section 17](#17-recover-from-a-failed-migration). If the deployment stops with a missing-variable message, complete section 6.

## 10. Verify health, migrations and isolation

**From your computer:**

```bash
curl -s https://staging.photoneducare.com/api/v1/health/ready      # 200 {"status":"ok",...}
curl -s -o /dev/null -w '%{http_code}\n' https://staging.photoneducare.com/          # 401
curl -s https://staging.photoneducare.com/robots.txt                # Disallow: /
curl -sI -u 'photon-staging:THE-PASSWORD' https://staging.photoneducare.com/ | grep -i x-robots-tag
curl -sI -u 'photon-staging:THE-PASSWORD' https://staging.photoneducare.com/ | grep -ci '^set-cookie: __Host-studyverse-staging='   # 1
curl -s -o /dev/null -w '%{http_code}\n' -H 'Cookie: __Host-studyverse-staging=wrong' https://staging.photoneducare.com/   # 401
nc -vz -w 5 staging.photoneducare.com 5432                          # must fail (port closed)
```

**Migrations.** In Coolify, open **Terminal**, choose the `postgres` container and run:

```bash
psql -U postgres -d studyverse -c "SELECT migration_name, checksum, finished_at IS NOT NULL AS applied, rolled_back_at FROM _prisma_migrations ORDER BY migration_name;"
psql -U postgres -d studyverse -Atc "SELECT count(*) FILTER (WHERE description IS NULL) AS legacy, count(*) FILTER (WHERE description IS NOT NULL) AS photon FROM permissions;"
```

Expect six applied rows whose checksums match the list in [`.github/workflows/backend-tests.yml`](../../.github/workflows/backend-tests.yml):

| Migration | sha256 |
|---|---|
| `20261125070533_init` | `9a1419ebce1d2cd3ff754a58acd295e0cc2aff4f712f0e3f6b41dd56431d0f1b` |
| `20261130000000_auth_identity` | `d0672d17a260c1eeca64a97f6889c906e7ad50609060787400764b78b1c859b0` |
| `20261214000000_photon_exam_permissions` | `d7472c1381c4cd06c107b284ce61efa574c579a6fe4cf53663c60d298e1a2034` |
| `20261215120000_academic_taxonomy` | `c045eb7a7916b7c19f72250ed219421dfb96aad2e03879b8fe5a3f68ce37e3f2` |
| `20261219000000_institution_access` | `ba29a81f1389866330805a67974d06795cb8e0693046c71fa95264e01d439ab7` |
| `20261220000000_question_bank` | `d341f8b4e80c9c4fcb017bdfcf87b42f0f69f33e6b06ac676a5c0a3f07b0ed7b` |

The permissions query should return `16|17`.

**Exposed ports.** On the server, over SSH:

```bash
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -E '^(postgres|backend|frontend|caddy|migrate)-'
```

The `Ports` column must not show any `0.0.0.0:` or `:::` mapping for these services.

**PDF renderer.** Do this on the first deployment that contains it, before anyone uses PDF documents. On the server, over SSH:

```bash
free -m; nproc; df -h /var/lib/docker                    # at least 2.5 GB available memory
cat /proc/sys/user/max_user_namespaces                   # must not be 0
cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null   # 1 can stop the sandbox
r=$(docker ps -q --filter name=^renderer-)
docker inspect -f '{{.HostConfig.NetworkMode}} {{.HostConfig.Privileged}} {{.Config.User}} {{.HostConfig.ReadonlyRootfs}} {{.HostConfig.Memory}} {{.HostConfig.CapDrop}}' "$r"
                                                         # none false node true 2147483648 [ALL]
docker inspect -f '{{.State.Health.Status}} {{.RestartCount}}' "$r"      # healthy 0
docker logs "$r" | head                                  # "ready", with the versions of browser and fonts
```

- The renderer reports `ready` only after it has printed a page with the sandbox on. `not_started` in its log means that the server does not allow the sandbox. Leave the application running, keep the log and solve the cause on the server. Do not weaken the container.
- If Coolify shows another network mode than `none`, the application uses an old version of its Compose parser. Stop the `renderer` service and recreate the application in Coolify.
- Then prepare the three documents of a finalized test paper on its page and open them.

**Browser.** In a fresh private window, open the site, enter the staging password once and browse several pages. The password dialog must not appear again until the browser session ends. If it does, check that `STAGING_ACCESS_COOKIE` is set (at least 32 characters) and that the browser accepts cookies for the site.

## 11. Bootstrap the Owner

This runs **once** per database. The command refuses if an Owner was ever provisioned.

- Use a staging-only mailbox, for example `owner+staging@…`, different from the future production Owner.
- The password must be 15 to 128 characters.
- The email address is not verified by mail, so make sure the mailbox is under your control.

In Coolify **Terminal**, choose the `backend` container, then run:

```bash
bash
read -rsp 'Owner password: ' OWNER_PASSWORD; echo
printf '%s\n' "$OWNER_PASSWORD" | node dist/identity/bootstrap-owner.js \
  --email 'owner-staging@photoneducare.com' --name 'Staging Owner' \
  --enrollment-file /tmp/owner-enrollment
unset OWNER_PASSWORD
cat /tmp/owner-enrollment     # the one-time setup code: copy it to the password manager
rm /tmp/owner-enrollment
exit
```

- Expect `Owner provisioned.`
- The password is read without echo and passed on stdin. The command refuses an interactive terminal on stdin.
- `/tmp` is memory-backed in the read-only container, so the setup code is not written to disk.
- If the command prints "Owner provisioning refused", an Owner already exists, the file already exists, or the database settings are wrong.

## 12. Register the Owner passkey

1. Open `https://staging.photoneducare.com/admin/login` and enter the staging access user and password when the browser asks.
2. Enter the Owner email, the password, and the setup code in **Setup or recovery code**. Select **Admin console**.
3. Approve the passkey prompt with a platform authenticator or a security key.
4. The page shows **Passkey registered** and a **recovery code**. Save the recovery code in the password manager; it is shown once.
5. Sign out and sign in again with email, password and the passkey (no code). You should reach `/admin`.

The passkey is bound to `staging.photoneducare.com` (the relying party ID comes from `AUTH_PUBLIC_ORIGIN`), so it will never work on production, and the production passkey will never work here.

## 13. Test authentication and Staff permission management

Use test addresses that you control and that the mail account is allowed to deliver to.

| Check | Expected result |
|---|---|
| Learner pages: `/signup`, `/courses`, `/books`, `/dashboard` | Each answers 404 (institutional release). The header and footer do not link to them. |
| Owner: **Institutions**, **New institution**, then **Send invitation** | "Set up your institution's Photon Educare account" arrives from `Photon Educare <no-reply@photoneducare.com>`. The button and the fallback link both start with `https://staging.photoneducare.com/institution/accept`. |
| Open the link and choose a password | "Your institution account is ready." Opening the same link again shows it is invalid or has expired. |
| Sign in at `/login` with the institution's email | Lands on `/institution` showing **No active subscription**. |
| Owner: tick one category with a published syllabus, **Save categories**, add a period starting today | The institution's page lists that category only and opens its syllabus. Other categories show "Category not available". |
| Owner: **Cancel period**, then add a new one | Content disappears at once while signed in, then returns with the renewal. |
| Owner: **Suspend**, then **Reactivate** | The institution is signed out at once and cannot sign in; reactivation restores sign-in. |
| Gmail, **Show original** on that email | SPF, DKIM and DMARC all show PASS. The email is not in Spam. |
| Password reset at `/forgot-password` | A reset mail arrives and the new password works. |
| Admin console as Owner, Admins & staff | Invite a test Staff address with, e.g., "Courses & lessons" and "Browse questions (no answers)". |
| Accept the invitation from the email (`/admin/invite`) | Choose a password. Save the one-time setup code shown. |
| Staff first login at `/admin/login` with the setup code | The Staff passkey is registered and the recovery code is shown. |
| Owner: tick an unrelated permission and save | The Staff member keeps "Browse questions (no answers)". Effective badges update. |
| Owner: grant "View answer keys and solutions" | A confirmation dialog appears first. |
| Suspend, then reactivate the Staff member | Their sessions end on suspension. Reactivation restores access. |
| Sign out everywhere | Session endpoint returns 401. |

Record which checks passed in the deployment notes. If mail does not arrive, check the provider's logs and the backend log (`LOG_LEVEL=info`).

## 14. Configure and test Google sign-in

Google sign-in is optional. Without credentials, the API reports Google as disabled and the login and sign-up pages show no Google button. Email and password sign-in works either way.

In the institutional release (`STUDYVERSE_EDITION=institution`, `AUTH_LEARNER_SIGNUP=closed`), the sign-in page shows no Google button. The API refuses to create an account from a first-time Google sign-in (`/login?google=closed`), and institution accounts can never use Google. The checks below apply to a learner-edition build.

### Rules that do not change

- **Learners only.** Owner and Staff accounts never sign in with Google. They use a password and a passkey at `/admin/login`.
- **No automatic linking.** If an email already has a password account, Google sign-in is refused. The learner signs in with the password and links Google from **Profile & settings**.
- **Verified Google email only.** Google accounts with an unverified email are refused.
- **Terms.** A first-time learner accepts the current `AUTH_TERMS_VERSION` by continuing with Google. The version and time are recorded on the account.

### Use separate OAuth clients

Create one OAuth client per environment. Never reuse the staging client locally or in production, and never commit the client secret.

| Environment | Authorized JavaScript origin | Authorized redirect URI |
|---|---|---|
| Staging | `https://staging.photoneducare.com` | `https://staging.photoneducare.com/api/v1/auth/google/callback` |
| Local Compose stack (`compose.yaml`) | `http://localhost:8080` | `http://localhost:8080/api/v1/auth/google/callback` |
| Local dev server (`next dev` with `AUTH_PUBLIC_ORIGIN=http://localhost:3000`) | `http://localhost:3000` | `http://localhost:3000/api/v1/auth/google/callback` |

The redirect URI is always `AUTH_PUBLIC_ORIGIN` followed by `/api/v1/auth/google/callback`. It must match exactly: scheme, host, port and path, with no trailing slash. If you change `WEB_PORT` in the local stack, change the port in both URIs.

### Create the client in Google Cloud

1. In the Google Cloud console, create or choose a project for Photon Educare staging.
2. Open **Google Auth Platform**, then **Branding** (the OAuth consent screen). Set the app name, a support email and the authorized domain `photoneducare.com`.
3. Under **Audience**, choose **External** and leave the publishing status as **Testing**. Add the Google accounts of the people who will test as **Test users**. In Testing mode, nobody else can complete Google sign-in, which keeps staging closed.
4. Under **Data access**, the app needs only the `openid`, `email` and `profile` scopes. Do not add other scopes.
5. Under **Clients**, create an OAuth client ID of type **Web application**. Enter the JavaScript origin and redirect URI for the environment from the table above.
6. Copy the client ID and secret straight into the environment (next step). Do not paste them into tickets, chat or the repository.

### Set the environment variables

| Variable | Value |
|---|---|
| `AUTH_GOOGLE_CLIENT_ID` | The client ID, ending in `.apps.googleusercontent.com`. |
| `AUTH_GOOGLE_SECRET` | The client secret. In Coolify, mark it as a secret. |

Set both or neither. The backend refuses to start with only one of them.

- **Staging.** Add both in Coolify (section 6) and redeploy. A restart is enough when only these values change.
- **Local Compose stack.** Add both to the git-ignored root `.env`, then recreate the backend with `docker compose up -d backend`. If the local images predate the Google sign-in changes, rebuild with `docker compose up -d --build backend frontend`.
- **Local dev server.** Add both to the git-ignored `backend/.env` and restart the backend.

Check the result with `curl -s https://staging.photoneducare.com/api/v1/auth/options -u <gate user>`. It should report `"google":true`. Locally, use `http://localhost:8080/api/v1/auth/options`.

### Verify manually

Use only synthetic test accounts listed as test users. In staging, pass the access gate in the browser first. The browser resends the gate credentials when Google returns to the callback.

| Check | Expected result |
|---|---|
| `/login` and `/signup` with Google configured | Each page shows one **Continue with Google** button with the Google logo, plus "By continuing with Google, you agree to our Terms of Use." **Terms of Use** opens `/terms`. There is no checkbox. Check both the light and dark themes. |
| The same pages without credentials | No Google button and no consent line. |
| `/admin/login` | No Google button. |
| First-time Google account from `/signup` or `/login` | Google asks for consent, then you land on `/dashboard`. The account exists with the Learner role and the current terms version. |
| Open `/login?next=/courses`, then continue with Google | You land on `/courses` after sign-in. |
| Sign out, then continue with Google again | Signs in to the same account. No terms prompt, and no duplicate account. |
| Google account whose email already has a password account | Back on `/login` with "An account with this email already exists…". No session, and password sign-in still works. |
| Signed in with a password: **Profile & settings**, **Link Google** | Returns to `/dashboard/profile`. Google sign-in now works for this account. |
| **Cancel** on Google's consent screen | Back on `/login` with "Google sign-in was cancelled…". |
| Wait more than 10 minutes on Google's screen, then continue | "Your Google sign-in took too long and has expired…". |
| Use the browser's back button to replay the callback | "We could not confirm that Google sign-in response…", and no session. |
| Google account with the email of a Staff member or the Owner | Refused with the same "account already exists" message as any existing account. No session, and nothing reveals the role. Staff and Owner keep signing in at `/admin/login`. |

### What a failed callback shows

The callback sends the browser back with one allowlisted code and never puts tokens, authorization codes, error descriptions or account details in the URL. The page shows a fixed message for each code and ignores anything else.

| Code (`?google=`) | Meaning |
|---|---|
| `cancelled` | The learner cancelled at Google. |
| `account_exists` | The email belongs to an existing account that has not linked Google. |
| `expired` | The 10-minute sign-in window passed, or the browser lost its sign-in cookie. |
| `invalid` | The state did not match this browser, or the flow was already used. |
| `terms` | A new account was attempted without accepting the current terms. |
| `unavailable` | Google could not be reached or reported a temporary error. |
| `failed` | Any other refusal, such as an unverified email or an administrative account. |

The backend logs each failure at `warn` level with the code only, under the `GoogleSignIn` context.

### Return destinations

`next` is honoured only for internal learner pages: the path must start with a single `/`, and must not lead to `/admin`, `/api` or a sign-in page. Anything else falls back to `/dashboard`. The backend checks the destination again before redirecting.

## 15. Configure backups

A backup is a **set** of three files, all written to the `postgres-backups` volume by one command, plus a copy kept off the server:

| File | Holds |
|---|---|
| `studyverse-<label>.dump` | The database (`pg_dump` custom format) |
| `studyverse-<label>.media.tar.gz` | Every question image, institution logo and PDF document, under its original storage path (`<category id>/<asset id>.<ext>`, `logos/<institution id>/<logo id>.png`, `documents/<institution id>/<document id>-<attempt>.pdf`) |
| `studyverse-<label>.sha256` | Checksums of both files |

The database alone is not enough: question images, institution logos and PDF documents live in the `question-media` volume, and the database stores only their metadata. Always keep, copy and restore a whole set.

The commands are baked into the `postgres` image (see [`database/backup/`](../../database/backup)). The `postgres` container mounts the media volume at `/media` for them. Nothing refers to a Docker volume by name, so they work with whatever prefix Coolify gives the volumes.

**Consistency during uploads.** No upload pause is needed:
- The command dumps the database first and only then archives the media.
- The file of an image, logo or document is written before its database row is committed, and is never changed or deleted afterwards. Replaced and removed logos stay too, because finalized papers still print them. The one exception repairs damage: when an institution uploads a logo again whose stored file is missing or damaged, the same content is written once more. Every image the dump references is therefore already on disk when the archive is made.
- Uploads still in progress (temporary `.upload-*` files) are skipped. A file that appears during archiving belongs to no row in that dump and is harmless.
- Do not archive the media separately, or before the dump, and do not mix files from different sets.

**Scheduled backup.** In the application, open **Scheduled Tasks → Add**:

| Field | Value |
|---|---|
| Name | `postgres-backup` |
| Container / service | `postgres` |
| Frequency | `0 2 * * *` (daily, 02:00 server time) |
| Command | see below |

```sh
sh -c '/opt/studyverse/backup/studyverse-backup studyverse && find /backups -name "studyverse-*" -mtime +14 -delete'
```

- The command keeps 14 days of backup sets. It deletes only old backup files, never a database or an image in use.
- If you switch databases with `STUDYVERSE_DATABASE` (section 16), change `studyverse` to match.

Run the task once by hand and check the result:

```sh
ls -l /backups
cd /backups && sha256sum -c "$(ls -t studyverse-*.sha256 | head -1)"
pg_restore --list "$(ls -t /backups/studyverse-*.dump | head -1)" | head
/opt/studyverse/backup/studyverse-verify-media studyverse    # every recorded image present and intact
```

**Manual backup before a deployment.** In the `postgres` Terminal:

```sh
/opt/studyverse/backup/studyverse-backup studyverse predeploy-$(date -u +%Y%m%dT%H%M%SZ)
```

**Off-server copy.** At least weekly, and before any risky change, copy whole sets from your computer:

```bash
ssh SERVER 'docker volume ls --format "{{.Name}}" | grep postgres-backups'   # find the volume name
scp 'SERVER:/var/lib/docker/volumes/<volume-name>/_data/studyverse-<label>.*' ./studyverse-staging-backups/
(cd ./studyverse-staging-backups && shasum -a 256 -c studyverse-<label>.sha256)   # both files arrived intact
```

Use a user that can read Docker volumes, or copy through `sudo`.

**Protect the copies.** A set contains staging accounts, password hashes, audit data and question content, including answer keys, solution images and PDF documents with answers.
- Keep the copies on encrypted storage. To encrypt a set before moving it elsewhere, use `gpg --symmetric --cipher-algo AES256 <file>` and keep the passphrase in your password manager, never next to the files.
- Database role passwords are not in a set; they belong to the server and to Coolify's environment variables (section 20).
- The backup files are created readable by `root` only (`umask 077`).

## 16. Restore a backup

A restore never overwrites the current database or images. You restore the database into a **new** database, check it, then point the stack at it. The previous database stays untouched until you decide to drop it yourself.

1. Choose a set: `ls -l /backups` in the `postgres` Terminal. To use an off-server copy, upload all three files of the set into the volume first. Check the set with `cd /backups && sha256sum -c studyverse-<label>.sha256`.
2. In the `postgres` Terminal, create and fill the new database:

   ```sh
   NEW=studyverse_restored_$(date -u +%Y%m%d)
   psql -U postgres -c "CREATE DATABASE $NEW OWNER studyverse_migrator"
   psql -U postgres -c "REVOKE ALL ON DATABASE $NEW FROM PUBLIC; GRANT CONNECT ON DATABASE $NEW TO studyverse_app"
   pg_restore -U postgres -d $NEW --exit-on-error /backups/studyverse-<label>.dump
   psql -U postgres -d $NEW -c "SELECT count(*) AS users FROM users; SELECT migration_name FROM _prisma_migrations ORDER BY 1;"
   echo $NEW
   ```

   The dump carries table ownership, grants and the default privileges for `studyverse_app`. Only the database-level `CONNECT` grant is added by hand.
3. Restore the images:
   - **Fresh environment** (a new server or resource, so an empty `question-media` volume):

     ```sh
     /opt/studyverse/backup/studyverse-restore-media /backups/studyverse-<label>.media.tar.gz
     ```

     It checks the archive's checksum, keeps every file's name, content and owner, and refuses a volume that is not empty.
   - **Same server:** the volume still holds every image, because images are never deleted. Skip this step, or add anything missing with `--merge`, which never replaces an existing file.
4. Check that every image the restored database records is present and intact:

   ```sh
   /opt/studyverse/backup/studyverse-verify-media $NEW
   ```

   It lists each `MISSING` or `CORRUPTED` image or logo (its id and storage path) and fails if there is any. Every logo version counts, not only the current one. Restore the media from an intact set before going on.
5. In Coolify, set `STUDYVERSE_DATABASE` to the new name and **Deploy**. `migrate` brings the restored database up to the deployed migrations (it reports no pending migrations if the dump was current), and the API reconnects.
6. Verify as in section 10, sign in as the Owner and open a question with images.
7. Update the backup task's database argument to the new database name.
8. Keep the old database until you are sure. Dropping it is a separate, manual decision:

   ```sh
   psql -U postgres -c 'DROP DATABASE "<old name>"'
   ```

Data and images added after the set was taken are not in the restore.

[`infrastructure/scripts/verify-backup-restore.sh`](../../infrastructure/scripts/verify-backup-restore.sh) rehearses this procedure on disposable local stacks. It publishes questions with images in stems, options, passages and solutions, then backs up, copies the set off the stack and restores it into a completely fresh stack. It also finalizes a paper with a logo and then replaces that logo. It then checks every image, both logo versions, the finalized paper, rendering and access, and that missing and corrupted files are reported.

## 17. Recover from a failed migration

`migrate` runs `prisma migrate deploy`, which applies only committed migrations, never resets, and records each attempt in `_prisma_migrations`. When a migration fails, `migrate` exits non-zero and the new `backend` does not start. Nothing is reset or deleted automatically.

1. **Read the failure.** Open the `migrate` container log in the deployment log. Then, in the `postgres` Terminal:

   ```sh
   psql -U postgres -d studyverse -c "SELECT migration_name, started_at, finished_at, rolled_back_at, left(logs, 300) AS logs FROM _prisma_migrations ORDER BY started_at;"
   ```

   A failed migration has a `started_at` and no `finished_at`.
2. **Decide whether it changed anything.**
   - The Photon Exam permissions migration is a single atomic statement, so a failure leaves no rows behind. Its typical failure is "Existing permission definitions differ from the approved catalogue: <keys>".
   - For any other migration, check the objects it touches before continuing.
3. **Fix the cause.** For a definition conflict, correct or remove the conflicting manually created permission row. Never edit a committed migration file; its checksum is verified.
4. **Mark the attempt as rolled back,** using a one-off migrator container on the server over SSH:

   ```bash
   PG=$(docker ps --format '{{.Names}}' | grep '^postgres-' | head -1)        # confirm it is the staging one
   NET=$(docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$PG" | awk '{print $1}')
   IMG=$(docker inspect -f '{{.Config.Image}}' "$(docker ps -a --format '{{.Names}}' | grep '^migrate-' | head -1)")
   read -rsp 'Migrator password: ' MP; echo
   docker run --rm --network "$NET" -e DATABASE_MIGRATION_URL="postgresql://studyverse_migrator:$MP@postgres:5432/studyverse" \
     "$IMG" node_modules/.bin/prisma migrate status
   docker run --rm --network "$NET" -e DATABASE_MIGRATION_URL="postgresql://studyverse_migrator:$MP@postgres:5432/studyverse" \
     "$IMG" node_modules/.bin/prisma migrate resolve --rolled-back <migration_name>
   unset MP
   ```

5. **Deploy again.** `migrate` reapplies the migration. Confirm as in section 10.

Never run `prisma migrate reset`, `prisma db push` or `migrate dev` against staging.

If a migration cannot be fixed forward, restore the pre-deployment backup into a new database (section 16) and deploy the previous commit.

## 18. Rollback limitations

- **Migrations go forward only.** Redeploying an older commit, or using Coolify's rollback, replaces the containers but does **not** undo applied migrations. The older code then runs against the newer schema.
- **Today's six migrations are additive.** `20261220000000_question_bank` adds the question bank tables, rules and a search projection. Its only change to an existing table is to `question_bank_items`: new nullable columns, a `cohort` column defaulting to `LEGACY`, and dropping `NOT NULL` from the unused legacy `type` and `prompt` columns. Existing rows stay valid, and code from before it ignores the new tables.
  - `20261219000000_institution_access` only adds the institution tables and the `INSTITUTION` role. Code from before it ignores them and still starts.
  - The latest one only adds 17 permission rows, so code from before Phase 3B still starts against it.
  - That older code has the Staff-screen defect, which drops permissions it has no label for when you save. Do not edit Staff permissions while running a pre-Phase 3B build.
- **Do not run Phase 6C code over a database that holds finalized papers.** `20261226000000_paper_lifecycle` (Phase 6D) lets institutions finalize papers. Earlier code does not know that status and shows those papers as editable drafts. The database refuses every change to them, so saving and discarding fail. Before returning to an earlier commit, run `SELECT count(*) FROM exam_papers WHERE status <> 'DRAFT'`:
  - If the result is `0`, earlier code works with the migrated database.
  - Otherwise fix forward with a newer commit. The only alternative is to restore the backup taken before the migration, which loses everything written since, including the finalized papers.
  - Deploy the backend and the frontend of Phase 6D together. An editor left open from before is asked to correct the maximum marks until the page is reloaded.
- **Phase 6D code runs on the Phase 6E database, with two limits.** `20261227000000_paper_sets_and_history` only adds columns.
  - Phase 6D code ignores the choice to leave out used questions, also when it finalizes a paper.
  - It shows only set A, and the database refuses to finalize a draft with several sets. List such drafts with `SELECT count(*) FROM exam_papers WHERE status = 'DRAFT' AND set_count > 1`.
  - Deploy the backend and the frontend of Phase 6E together.
- **Phase 6E code runs on the database with institution branding, but without logos.** `20261228000000_institution_branding` adds one table and two columns that may be empty, and replaces one function.
  - Phase 6E code shows no logo, also for papers finalized with one. Nothing is lost: the logo returns with the newer code.
  - Papers finalized by Phase 6E code have no logo and get the old platform footer, and keep both forever. Do not finalize papers while running it.
  - Its backup check looks at question images only. The backup itself still contains the logos.
  - Deploy the backend and the frontend of the branding release together.
- **Code of the branding release runs on the database with PDF documents.** `20261229000000_paper_documents` adds one table and changes nothing else.
  - That code shows no documents. Nothing is lost: they return with the newer code. Its backup check does not look at them, but the backup contains them.
  - Documents that were waiting are made as soon as the newer code runs again.
  - Deploy the backend, the frontend, the renderer and the database image together.
- **`20261230000000_printable_questions` belongs to the same release.** It adds one column to the search rows of published questions and fills it in. The questions themselves do not change.
  - Older code ignores the column, and the database keeps it right for questions published meanwhile. That code draws questions in every language again.
  - After the deployment, `SELECT language, printable, count(*) FROM question_search GROUP BY 1, 2 ORDER BY 1, 2` shows how many questions papers can use. English questions with `printable = false` contain a character that cannot be printed; correct them in the question bank.
- **`20261231000000_formula_characters` corrects the one before.** It adds one function, replaces another and marks questions as not printable when a formula uses `\char`. Older code runs on it unchanged.
- **A restore is the only way to undo a schema change.** Restoring a pre-migration backup (section 16) loses every change made after that backup.
- **Back up before every migrating deployment.** Take a manual backup immediately before deploying any commit that adds a migration.
- **Applied migrations are immutable.** Changing an applied migration file makes Prisma report a checksum mismatch. Fix forward with a new migration.

## 19. Redeploy later changes

1. Merge or push the change to `feature/client-exam`. Later, switch the branch in Coolify when staging should follow `develop`.
2. Check the commit adds no unreviewed migration. Look under `database/prisma/migrations/` and at the CI checksum list.
3. Take a manual backup (section 15).
4. In Coolify, select **Deploy** and watch the log as in section 9.
5. Run the health and migration checks of section 10, and the parts of section 13 that the change touches.

When a new migration is added, update every inventory together: the CI checksum list, `infrastructure/scripts/verify-compose.sh`, and the schema tests. The local [staging verification](#22-local-verification) compares recorded checksums with the files.

Configuration changes, such as variables or the domain, need a redeploy to take effect. Re-enable Auto Deploy only if every push to the branch should reach staging, migrations included.

## 20. Environment variable reference

Names are exactly those the code and Compose file read: [backend configuration](../../backend/src/config/app-config.ts), [identity configuration](../../backend/src/identity/auth-config.ts) and [`compose.staging.yaml`](../../compose.staging.yaml).

### Database credentials

| Variable | Used by | Notes |
|---|---|---|
| `POSTGRES_PASSWORD` | postgres | Superuser. Used only inside the container, for init, backups and restores. |
| `STUDYVERSE_MIGRATOR_PASSWORD` | postgres (init), migrate | Owner of the database. Only `migrate` connects with it, through `DATABASE_MIGRATION_URL`. |
| `STUDYVERSE_APP_PASSWORD` | postgres (init), backend | Runtime role: reads and writes rows only. It cannot create or alter tables (verified), and it is not a superuser. |
| `STUDYVERSE_DATABASE` | migrate, backend | Defaults to `studyverse`. Change it only to switch to a restored database. |
| `DATABASE_URL`, `DATABASE_MIGRATION_URL` | backend, migrate | Built by the Compose file from the values above. Do not set them in Coolify. |

The role passwords are set in PostgreSQL only when the volume is first initialized. To rotate one later:

1. In the `postgres` Terminal, run `psql -U postgres -c "ALTER ROLE studyverse_app PASSWORD '<new>'"`.
2. Update the variable in Coolify.
3. Redeploy.

Do the same for `studyverse_migrator`.

### Application origin, cookies, CSRF and sessions

| Variable | Notes |
|---|---|
| `AUTH_PUBLIC_ORIGIN` | Exact `https://` origin. With `NODE_ENV=production` any other scheme is refused at startup. |

Everything below follows from `AUTH_PUBLIC_ORIGIN`:

- **Cookies.** Session cookies are `__Host-studyverse_*`: host-only, `Secure`, `HttpOnly`, `SameSite=Lax`, path `/`. They are therefore bound to `staging.photoneducare.com` and never sent to `photoneducare.com`.
- **CSRF and trusted origins.** State-changing browser requests must carry `Origin` equal to `AUTH_PUBLIC_ORIGIN`, the `X-StudyVerse-Request` header and a JSON body. A cross-site `Sec-Fetch-Site` is rejected.
- **Passkeys (WebAuthn).** The relying party ID is the origin's host name, `staging.photoneducare.com`, and the expected origin is `AUTH_PUBLIC_ORIGIN`.
- **Mail links and the Google callback.** Both are built from this origin.
- **Session lifetimes.** These are fixed in code: administrative sessions last at most 8 hours with a 30-minute idle limit; learner sessions last 14 days with a 1-day idle limit.

There are no separate cookie, CSRF or session variables.

`CORS_ORIGINS` stays unset. The site and the API share one origin through the gateway, and an empty list means same-origin only.

### Mail

| Variable | Notes |
|---|---|
| `AUTH_SMTP_URL` | `smtps://no-reply%40photoneducare.com:URL_ENCODED_PASSWORD@smtp.hostinger.com:465`. `NODE_ENV=production` accepts only `smtps:`. URL-encode credentials. |
| `AUTH_MAIL_FROM` | A bare address, the mailbox `AUTH_SMTP_URL` signs in as: `no-reply@photoneducare.com`. A value with a display name is refused. |
| `AUTH_MAIL_FROM_NAME` | Optional display name, at most 100 characters, with no line breaks or angle brackets. Default `Photon Educare`. |
| `AUTH_TERMS_VERSION` | Recorded when learners accept the terms. Default `staging-v1`. |

### Product edition

| Variable | Read | Values | Notes |
|---|---|---|---|
| `STUDYVERSE_EDITION` | **Build time** (frontend image build argument) | `institution` (default), `learner` | `institution` is the Photon Exam release: learner pages answer 404 and are not linked. Fixed in the image: changing it needs a rebuild, not a restart. Any other value fails the build. |
| `AUTH_LEARNER_SIGNUP` | Runtime (API start-up) | `closed` (default), `open` | `closed` refuses learner registration, verification and first-time Google accounts. Existing accounts and data are kept. Any other value stops the API from starting. Use `open` only with a `learner` build. |

### Google OAuth (optional)

| Variable | Notes |
|---|---|
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_SECRET` | Set both or neither. Use a staging-only client with the redirect URI from section 14. |

### Audit and keys

| Variable | Notes |
|---|---|
| `AUTH_AUDIT_KEY` | 64 hex characters. It keys the hashes of client addresses, email addresses and rate-limit buckets. A different key in production keeps staging hashes unlinkable to production. Changing it later makes older hashes incomparable; it does not lock anyone out. |

### Owner bootstrap

There are no variables. The Owner is created once with the command in section 11, which reads the password from stdin and writes the setup code to a file you name.

### Reverse proxy

| Variable | Notes |
|---|---|
| `TRUST_PROXY` | Default `2`: the Coolify proxy and the caddy gateway. It decides which `X-Forwarded-For` entry is the client, and so what rate limits and audit hashes see. Caddy trusts forwarded headers only from private addresses. Hostinger DNS adds no proxy hop (section 4). Change it only if a proxying CDN is ever placed in front of the server, together with a firewall limited to that CDN. |

### Logging and redaction

| Variable | Notes |
|---|---|
| `API_LOG_LEVEL` | `info` by default. `debug` is for short investigations only. |

API logs are structured JSON, one line per request. They record method, path without the query string, status, duration and request ID. Cookie, authorization and CSRF headers, `Set-Cookie`, and any `password` or `token` field are redacted, and bodies and query strings are never logged. Coolify keeps container logs on the server; treat them as staging-confidential.

### Staging access gate

| Variable | Notes |
|---|---|
| `STAGING_ACCESS_USER`, `STAGING_ACCESS_PASSWORD_HASH` | Browser password for the whole site. Health endpoints and `robots.txt` stay open. The hash must be marked **Literal** in Coolify. |
| `STAGING_ACCESS_COOKIE` | Secret for the `__Host-studyverse-staging` cookie (HttpOnly, Secure, SameSite=Lax, ends with the browser session) that the gateway sets after a correct staging password and accepts in its place. Without it, Chrome and Edge forget the staging password whenever the app answers 401 (for example the signed-out session check) and ask again on the next page. Use `openssl rand -hex 32`; values under 32 characters are never accepted. The gateway removes the cookie before requests reach the site or API. Changing it makes every browser enter the staging password again. |

### Tuning and limits (optional)

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_POOL_MAX` | 10 | API connection pool. |
| `AUTHZ_TX_MAX_WAIT_MS`, `AUTHZ_TX_TIMEOUT_MS`, `AUTHZ_LOCK_TIMEOUT_MS`, `AUTHZ_STATEMENT_TIMEOUT_MS`, `AUTHZ_IDLE_TIMEOUT_MS` | 3000, 10000, 2000, 5000, 5000 | Transaction limits from Phase 3B. These are starting values measured by contention tests, not production load. |
| `POSTGRES_CPUS`, `POSTGRES_MEMORY` | 1.0, 1g | Container limits. |
| `BACKEND_CPUS`, `BACKEND_MEMORY` | 1.0, 768m | |
| `FRONTEND_CPUS`, `FRONTEND_MEMORY` | 1.0, 768m | |
| `RENDERER_CPUS`, `RENDERER_MEMORY` | 1.0, 2g | One document at a time. With less memory, large papers with many pictures fail. |

`NODE_ENV`, `HOST`, `PORT`, `SWAGGER_ENABLED=false` and `STUDYVERSE_DEV_DATABASES=false` are fixed in the Compose file.

## 21. Staging and production isolation

- **Separate resources.** Production gets its own Coolify resource and environment, with its own volumes and database.
- **Never copy data between them.** Do not copy a staging dump into production or the reverse.
- **Separate secrets.** Every secret differs between environments, including the database passwords, `AUTH_AUDIT_KEY`, the access gate and the Google OAuth client. Staging uses the `no-reply@photoneducare.com` mailbox for now. Consider a separate mailbox for production so the two can be rotated independently.
- **Separate identities.** Passkeys and cookies are already bound to each host name by `AUTH_PUBLIC_ORIGIN`. Use different Owner mailboxes in each environment.
- **Staging stays private.** It keeps the access gate, `X-Robots-Tag: noindex` and `robots.txt` disallow.
- **No search indexing.** Do not submit the staging host to search consoles.
- **Synthetic data only.** Use made-up questions and test accounts. Never upload real learner data or invite learners to staging.
- **Contained mail.** Restrict staging mail to approved test recipients where the provider allows it.

## 22. Local verification

[`infrastructure/scripts/verify-staging-compose.sh`](../../infrastructure/scripts/verify-staging-compose.sh) runs this Compose file on disposable local infrastructure. It uses throwaway secrets, an HTTPS edge standing in for the Coolify proxy, and an `smtps://` Mailpit with a throwaway certificate authority. Afterwards it removes its own project, volumes and images.

```bash
bash infrastructure/scripts/verify-staging-compose.sh
```

It checks:

- production builds, health, restart policies, the absence of host ports, and memory limits
- `NODE_ENV=production`
- every migration with its checksum, and the 16 + 17 permission keys with no assignments
- the institutional release: `AUTH_LEARNER_SIGNUP=closed`, learner pages answer 404, institution and admin pages answer 200, and registration is refused
- only the `studyverse` database exists, and the runtime role cannot change the schema
- the access gate (401 without the password, for both site and API), open health endpoints, `robots.txt`, `noindex`, and disabled API docs
- client address handling through two proxies: a forged `X-Forwarded-For` is not trusted
- the Owner bootstrap exactly as in section 11
- the browser identity suite through the gateway:
  - the institution journey: invitation over `smtps`, acceptance, licensed category, cancellation, renewal, suspension
  - one staging password prompt across browsing, a refused sign-in and a password-reset request
  - Owner passkey enrollment and reuse
  - the Staff permission regression
- backup, restore into a new database and switch
- persistence across restart and down/up

The script runs Compose with a copy of the file without `exclude_from_hc`, which plain Docker Compose rejects. The browser suite uses [`tests/integration/staging.config.ts`](../../tests/integration/staging.config.ts), which refuses any origin other than `https://localhost:<port>`.

## 23. Open items before the first deployment

| Item | Status | Action |
|---|---|---|
| Mail account | Hostinger mailbox `no-reply@photoneducare.com` exists, with SPF, DKIM and DMARC published. | Enter the URL-encoded password in `AUTH_SMTP_URL` in Coolify (section 6). Check SPF, DKIM and DMARC alignment on the first real email (section 13). |
| Coolify-specific behavior | Verified only locally with stand-ins. | On the first deployment, confirm in Coolify: routing to `caddy:8080`, Let's Encrypt issuance, `migrate` shown as exited without degrading status, no host ports (section 10), and that the Scheduled Task runs in the `postgres` container. |
| PDF renderer on the server | Verified only on local Docker. | Check memory, processor, disk, user namespaces and the sandbox on the server itself (section 10) before using it. |
| Off-server backups | Manual (section 15). | Decide on automated off-server storage, such as S3-compatible storage, before staging holds anything worth keeping. |
| DNS record | `staging.photoneducare.com` does not exist yet. | Create it in Hostinger DNS once the server address is known (section 4). |
| Owner identity | Not chosen. | Pick the staging Owner mailbox and name. |
| Google sign-in | Optional, disabled until configured. | Create a staging OAuth client in Testing mode (section 14). |
| Terms of Use text | `/terms` is a placeholder that states no terms. It is not indexed. | The client supplies the approved Terms of Use. Raise `AUTH_TERMS_VERSION` when they are published. |
| Content Security Policy for the frontend | The API sends Helmet's CSP. The gateway adds no CSP for pages. | Review a frontend CSP before production. |
| Phase 3B release gates | Unchanged. See the [Phase 3B report](../architecture/photon-exam/AUTHORIZATION_PHASE_3B_REPORT.md#10-limitations-latent-defects-and-release-gates). | The production load test for transaction limits is still needed before production workloads. |
