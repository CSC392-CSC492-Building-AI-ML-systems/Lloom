# Docker deployment

This configuration supports isolated local development and deployment engineering. **Do not
deploy this application publicly until essential W9 production safeguards are implemented.**
W3 adds project ownership and per-user encrypted model settings; account deletion and other
later-phase safeguards are still outstanding.

## Local Windows CMD

From the repository root, copy the template only if `.env` does not already exist. Edit `.env`
to configure Google OAuth locally, or set `LLM_DEV_AUTH_BYPASS=true` to use the local account.
Docker Compose loads this ignored file automatically; keep its values across restarts.

```cmd
if not exist .env copy .env.example .env
```

Open http://127.0.0.1:3000. Only the frontend is published to localhost. FastAPI is available
to the frontend on the private Compose network and has no host-published port. The isolated
named volume `lloom_lloom_data` contains the database; this workflow does not mount the local
development database. Set up the explicit local session below to sign in without Google.
Analysis execution still requires a configured model; use offline fixtures for automated
execution tests.

FastAPI has no published host port. It shares the internal-only network with Next.js and has
its own outbound bridge network so it can initiate Google OIDC and configured model-provider
requests. Next.js and Caddy do not share that outbound-only network.

### Persistent local authentication and encryption settings (Windows CMD)

The local auth bypass is disabled by default. In the root `.env`, set
`LLM_DEV_AUTH_BYPASS=true` only when you want the local development identity. For Google login,
instead fill `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and
`GOOGLE_REDIRECT_URI=http://localhost:3000/api/auth/google/callback`; register that redirect URI
and `http://localhost:3000` as the authorized origin in Google Cloud. Keep these values in the
ignored `.env`, not in frontend variables or committed files.

Generate each server secret once and append it to `.env` only if that variable is not already
present. Keep the same values for every restart and for database restore:

```cmd
for /f %i in ('python -c "import secrets; print(secrets.token_urlsafe(48))"') do @echo OAUTH_TRANSACTION_SECRET=%i>>.env
for /f %i in ('python -c "import secrets,base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('='))"') do @echo MODEL_CREDENTIAL_ENCRYPTION_KEY=%i>>.env
```

`OAUTH_TRANSACTION_SECRET` signs short-lived OAuth transaction cookies; retaining it avoids
configuration drift across local restarts. `MODEL_CREDENTIAL_ENCRYPTION_KEY` must remain stable
for the database; losing it makes saved provider credentials undecryptable. Do not regenerate
either for an existing setup. The encryption key stays outside SQLite, Next.js, image build
arguments, and committed files. Local environment/Ollama fallback is restricted to the
explicitly enabled development account; Google-authenticated users must configure their own key.

Start and stop the localhost-only stack with:

```cmd
docker compose -f compose.yaml -f compose.local.yaml up --build -d
docker compose -f compose.yaml -f compose.local.yaml ps
docker compose -f compose.yaml -f compose.local.yaml down
```

Open `http://localhost:3000` and choose **Continue with local development account**. The local
user is stored through the same hashed, seven-day SQLite session mechanism and Origin/CSRF
checks as a Google login. To disable it, set `LLM_DEV_AUTH_BYPASS=false` in `.env` and restart:

```cmd
docker compose -f compose.yaml -f compose.local.yaml down
docker compose -f compose.yaml -f compose.local.yaml up -d
```

Do not set `APP_ENV=production` with the development flag; API startup rejects that
configuration. In non-Docker development, use separate CMD windows, set these variables for
the API process, and set `APP_ENV=development`, `APP_ORIGIN=http://localhost:3000`, and
`SESSION_COOKIE_SECURE=false`. Start FastAPI with access logging disabled and run the existing
Next.js command `npm run dev` in `lloom_web`.

### Google OAuth configuration (local or production)

In Google Cloud Console, create an OAuth client of type **Web application**. Add the JavaScript
origin `http://localhost:3000` for local use and/or `https://YOUR_HOST` for production. Add the
authorized redirect URI `http://localhost:3000/api/auth/google/callback` locally and
`https://YOUR_HOST/api/auth/google/callback` in production. The callback is the public Next.js
BFF URL; FastAPI completes the code exchange using the same redirect URI. Set the resulting
values in the root `.env` for local Compose, never in Next.js public variables. The template
already contains the local origin/redirect fields; fill the Google client ID and secret there.

For production, use `.env.production` (ignored by Git), set `APP_ENV=production`, HTTPS
`APP_ORIGIN` and redirect URI, `SESSION_COOKIE_SECURE=true`, `LLM_DEV_AUTH_BYPASS=false`, and
independent random Google and OAuth transaction secrets. Set `MODEL_CREDENTIAL_ENCRYPTION_KEY`
once using the generated 32-byte base64url value and retain it in protected host secret storage.
The API receives it at runtime only; never put it in the Next.js service or image. Keep
`.env.production` readable only by the deployment operator. Restart API and web after changing
environment variables. The
API validates production settings during startup and rejects an insecure cookie, HTTP origin,
missing/short transaction secret, or enabled development login. Never place either secret in a
`NEXT_PUBLIC_*` variable or frontend image build argument.

The matching encryption key is required to restore encrypted model settings. Missing, malformed,
or incorrect keys fail closed when encrypted credentials exist. Preserve the key separately from
database backups. Future rotation must decrypt and re-encrypt each credential in a maintenance
migration; replacing the key alone is not rotation.

Stop without deleting data:

```cmd
docker compose -f compose.yaml -f compose.local.yaml down
```

To deliberately remove this isolated local Docker data after review (destructive):

```cmd
docker compose -f compose.yaml -f compose.local.yaml down -v
```

## Production configuration (not yet safe for public launch)

Build/run on a single VPS after authentication and safeguards land. Point DNS at the VPS, copy
`.env.production.example` to an ignored `.env.production`, and set `SITE_ADDRESS` and
`ACME_EMAIL`. Restrict host firewall ingress to TCP 80/443 and administrative SSH. Start:

```cmd
docker compose --env-file .env.production --profile production up --build -d
```

Caddy obtains/renews HTTPS certificates and persists ACME state in `caddy_data`; config state
is persisted in `caddy_config`. The API is not published on a host port. Production requires
runtime secrets and further auth/credential policy not supplied by W1; do not expose the site
until those controls are implemented.

## Database migrations

The API applies ordered migrations during startup using SQLite `PRAGMA user_version`. Migration
1 adopts the existing schema idempotently and does not reset rows; migration 2 adds users,
hashed sessions, CSRF hashes, and short-lived OAuth transaction records. Migration 3 adds
nullable project ownership, same-project run/dataset integrity triggers, and per-user encrypted
model settings. Existing projects remain unowned and inaccessible until explicitly adopted.
Unsupported newer versions and inconsistent legacy project/dataset/run relationships fail
startup without rewriting those resources.
Production should initialize a clean volume. Local development databases
are preserved and are never mounted by Compose. The initial migration mechanism deliberately
uses SQLite/Python only; add each future schema change as a new numbered migration.

Run migration tests from the repo root in the Python environment:

```cmd
set "PYTHONPATH=%CD%\lloom_api"
python -m pytest -q lloom_api\tests\test_migrations_backup.py
```

## Backup and restore (Windows CMD)

Online backup, using Python SQLite's backup API against the live database:

```cmd
call deploy\backup.cmd lloom-backup.sqlite
docker compose cp api:/data/lloom-backup.sqlite .\lloom-backup.sqlite
```

For local stack, use the same `-f compose.yaml -f compose.local.yaml` arguments on both Docker
commands (the helper currently targets the default Compose project; set `COMPOSE_FILE` to the
two filenames before invoking it if required). Keep backup files encrypted and access
restricted: they contain uploaded documents, serialized analysis sessions, user profile data,
and encrypted model credentials. Store the matching encryption key separately. Historical
backups, WAL files, and previously freed SQLite pages may still contain legacy plaintext
credentials from before migration 3; migration does not erase every historical copy.

Restore a verified backup while services are stopped:

```cmd
docker compose stop web api
docker compose cp .\lloom-backup.sqlite api:/data/restore.sqlite
docker compose run --rm --no-deps --entrypoint python api -c "import sqlite3; s=sqlite3.connect('/data/restore.sqlite'); d=sqlite3.connect('/data/lloom.db'); s.backup(d); d.close(); s.close()"
docker compose start api web
```

`deploy\restore.cmd` is a convenience wrapper for a default production Compose project. Never
restore over a live database or use a development DB as a Docker source.

## Local development remains supported

Continue using the existing root `.venv`, `python -m uvicorn app.main:app --app-dir lloom_api
--host 127.0.0.1 --port 8000 --no-access-log` and `npm run dev` workflow. Docker uses its own
named DB volume and does not change existing development databases. Ollama remains a
developer-configured option outside hosted deployment.

## Explicit legacy adoption (local administration only)

Migration 3 never assigns existing projects to any user automatically. Before adoption, stop
writers and make and verify an online backup as described above. Set the matching encryption key
in the shell. List users and unowned projects:

```cmd
set "MODEL_CREDENTIAL_ENCRYPTION_KEY=your-persistent-32-byte-base64url-key"
set "PYTHONPATH=%CD%\lloom_api"
python -m app.legacy_adoption --database lloom_api\lloom.db list
```

To load the existing value from the root `.env` into this CMD window before running those
commands:

```cmd
for /f "tokens=1,* delims==" %a in ('findstr /b "MODEL_CREDENTIAL_ENCRYPTION_KEY=" .env') do set "MODEL_CREDENTIAL_ENCRYPTION_KEY=%b"
```

Adopt only named unowned project IDs after confirming the intended target:

```cmd
python -m app.legacy_adoption --database lloom_api\lloom.db adopt-projects --user-id GOOGLE_USER_UUID --project-ids PROJECT_UUID --confirm "BACKUP VERIFIED; ADOPT PROJECTS GOOGLE_USER_UUID PROJECT_UUID"
```

Credential adoption is a separate explicit action:

```cmd
python -m app.legacy_adoption --database lloom_api\lloom.db adopt-credentials --user-id GOOGLE_USER_UUID --confirm "BACKUP VERIFIED; ADOPT LEGACY CREDENTIALS GOOGLE_USER_UUID"
```

Run these commands from the repository root in the installed Python environment. The CLI is not
exposed through HTTP, requires the exact `BACKUP VERIFIED` confirmation phrase, rejects invalid
users and project reassignment, and never adopts model credentials as a side effect of project
adoption. Credential adoption also refuses to overwrite existing per-user model settings.

For the Docker named volume, first make and verify the backup, then stop the API so the CLI is
the only writer. Run the commands in a one-shot API container; Compose supplies the stable key
from `.env`:

```cmd
docker compose stop api
docker compose run --rm --no-deps --entrypoint python api -m app.legacy_adoption --database /data/lloom.db list
docker compose run --rm --no-deps --entrypoint python api -m app.legacy_adoption --database /data/lloom.db adopt-projects --user-id GOOGLE_USER_UUID --project-ids PROJECT_UUID --confirm "BACKUP VERIFIED; ADOPT PROJECTS GOOGLE_USER_UUID PROJECT_UUID"
docker compose run --rm --no-deps --entrypoint python api -m app.legacy_adoption --database /data/lloom.db adopt-credentials --user-id GOOGLE_USER_UUID --confirm "BACKUP VERIFIED; ADOPT LEGACY CREDENTIALS GOOGLE_USER_UUID"
docker compose start api
```

## Health and restart behavior

`/health` reports process liveness. `/ready` opens the configured SQLite database and returns
503 if it cannot be queried. Compose waits for API readiness before starting the frontend. One
Uvicorn worker preserves the in-process `JobManager`; after API restart, Pending/Running jobs
are marked Failed by existing startup logic and are not automatically rerun.

During W1 manual acceptance testing, cold API startup took approximately 70–84 seconds before
the service became ready. This is an observed performance limitation for future investigation;
it is not addressed by this deployment change.

## Deferred W9 dependency review

The current `lloom_web/package-lock.json` reports seven moderate npm audit findings during
`npm ci`. They were not automatically upgraded during W1; review and triage them in W9.
