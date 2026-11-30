# Docker deployment (W1 only)

This configuration is for isolated local development and deployment engineering. **Do not
deploy this application publicly until Google authentication, backend ownership checks, and
essential production safeguards are implemented.** The current application has no user
isolation and stores model credentials in SQLite.

## Local Windows CMD

From the repository root:

```cmd
docker compose -f compose.yaml -f compose.local.yaml up --build -d
docker compose -f compose.yaml -f compose.local.yaml ps
```

Open http://127.0.0.1:3000. Only the frontend is published to localhost. FastAPI is available
to the frontend on the private Compose network and has no host-published port. The isolated
named volume `lloom_lloom_data` contains the database; this workflow does not mount the local
development database. No domain, OAuth setup, or paid provider is needed to build and view the
app. Analysis execution still requires a configured model; use offline fixtures for automated
execution tests.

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
1 adopts the existing schema idempotently and does not reset rows. Unsupported newer schema
versions fail startup. Production should initialize a clean volume. Local development databases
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

Continue using the existing root `.venv`, `python -m uvicorn app.main:app --app-dir lloom_api`
and `npm run dev` workflow. Docker uses its own named DB volume and does not change existing
development databases. Ollama remains a developer-configured option outside hosted deployment.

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
