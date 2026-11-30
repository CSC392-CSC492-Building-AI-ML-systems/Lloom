# Docker deployment (W1 only)

This configuration supports isolated local development and deployment engineering. **Do not
deploy this application publicly until W3 ownership checks and essential W9 production
safeguards are implemented.** W2 authentication does not yet isolate existing projects,
datasets, runs, results, or global model settings among signed-in users.

## Local Windows CMD

From the repository root:

```cmd
docker compose -f compose.yaml -f compose.local.yaml up --build -d
docker compose -f compose.yaml -f compose.local.yaml ps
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

### Local development authentication (Windows CMD)

The bypass is disabled by default. In the same CMD window where Docker Compose will run, set
the development flag and generate a random, transient OAuth-cookie signing key (do not commit
or save this value):

```cmd
set "LLM_DEV_AUTH_BYPASS=true"
for /f %i in ('python -c "import secrets; print(secrets.token_urlsafe(48))"') do set "OAUTH_TRANSACTION_SECRET=%i"
docker compose -f compose.yaml -f compose.local.yaml up --build -d
```

Open `http://localhost:3000` and choose **Continue with local development account**. The local
user is stored through the same hashed, seven-day SQLite session mechanism and Origin/CSRF
checks as a Google login. To disable it, stop the stack and clear both variables before the
next start:

```cmd
docker compose -f compose.yaml -f compose.local.yaml down
set "LLM_DEV_AUTH_BYPASS="
set "OAUTH_TRANSACTION_SECRET="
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
values only in the server environment, never in Next.js public variables:

```cmd
set "APP_ENV=development"
set "APP_ORIGIN=http://localhost:3000"
set "GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com"
set "GOOGLE_CLIENT_SECRET=your-client-secret"
set "GOOGLE_REDIRECT_URI=http://localhost:3000/api/auth/google/callback"
set "SESSION_COOKIE_SECURE=false"
set "LLM_DEV_AUTH_BYPASS=false"
for /f %i in ('python -c "import secrets; print(secrets.token_urlsafe(48))"') do set "OAUTH_TRANSACTION_SECRET=%i"
```

For production, use `.env.production` (ignored by Git), set `APP_ENV=production`, HTTPS
`APP_ORIGIN` and redirect URI, `SESSION_COOKIE_SECURE=true`, `LLM_DEV_AUTH_BYPASS=false`, and
independent random Google and OAuth transaction secrets. Keep `.env.production` readable only
by the deployment operator. Restart API and web after changing environment variables. The
API validates production settings during startup and rejects an insecure cookie, HTTP origin,
missing/short transaction secret, or enabled development login. Never place either secret in a
`NEXT_PUBLIC_*` variable or frontend image build argument.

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
1 adopts the existing schema idempotently and does not reset rows; migration 2 adds only users,
hashed sessions, CSRF hashes, and short-lived OAuth transaction records. Existing analysis rows
remain untouched and unowned until W3. Unsupported newer schema versions fail startup.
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
restricted: they contain uploaded documents, result sessions and currently plaintext model
credentials.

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
