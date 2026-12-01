# LLooM Web deployment and operations

This guide describes the supported single-instance Docker Compose deployment defined by [`compose.yaml`](../compose.yaml), [`Dockerfile.api`](../Dockerfile.api), [`Dockerfile.web`](../Dockerfile.web), and [`Caddyfile`](Caddyfile). It is intended for the developer responsible for W10B deployment. No hosting provider is selected here.

## Supported architecture

```text
Internet → Caddy (80/443, HTTPS) → Next.js web (3000) → FastAPI API (8000) → SQLite on /data
```

Caddy is the only service publishing host ports. Web and API communicate over the private internal Compose network. FastAPI also joins a separate outbound bridge network to contact Google OAuth and the configured model provider. The API has no public host port. The API runs one Uvicorn process with one in-process analysis worker; this is a single-instance design, not a multi-replica deployment. SQLite serializes writes and the job queue is in memory. An API restart marks interrupted jobs Failed; jobs do not resume automatically.

SQLite is the persistent application store. The named `lloom_data` volume is mounted at `/data`, where Compose sets `LLOOM_DB_PATH=/data/lloom.db`. Uploaded CSV/JSON bytes and serialized analysis sessions are in the database. Caddy certificate/config state is in `caddy_data` and `caddy_config`. Preserve all three named volumes when updating or restarting.

## Host and sizing

Use a Linux host with Docker Engine and the Docker Compose v2 plugin, a stable public IP, and a DNS name you control. Permit inbound TCP 80 and 443 (and UDP 443 for HTTP/3 if desired) plus restricted administrative SSH. Allow outbound connections for image retrieval, certificate issuance/renewal, Google OAuth, and configured model APIs.

W9's provisional starting allocations are **2 vCPU / 2 GiB RAM minimum** and **4 vCPU / 4 GiB RAM comfortable**. These are planning recommendations, not guarantees. W9 sampled API process RSS around 505 MiB idle, 627 MiB during a 1,000-row upload, and peaks of 732 MiB and 793 MiB in mocked-provider 100-row and 1,000-row analyses. Process RSS is not total deployment memory; the web process, Caddy, OS, buffers and concurrent activity need additional memory. The 1,000-row mocked analysis took about 15.2 seconds locally under a 2-vCPU cap; it excludes real provider latency, network time, and provider resource use.

The API Docker image's displayed cumulative size changed from 1.92 GB to 1.48 GB. Those rounded cumulative layer sizes are not compressed registry transfer sizes or unique disk use. The 1,000-document / 5,000-score results response was about 1.03 MB (1,033,479 bytes) and took 266 ms locally. That is a single measured response, not a maximum-size guarantee; no cap was added for serialized result response size. Maximum configured workloads, near-limit uploads, concurrent analysis load, multi-instance behavior, and real provider consumption remain unbenchmarked. Reassess on the selected host before setting final capacity. Render is one possible host, not a requirement; this application is not retrofitted for a provider-specific platform.

Persistent storage is preferred. Ephemeral storage is acceptable only for a disposable demonstration: replacing/restarting the instance may lose the database, projects, uploads, accounts, results, and encrypted credentials. It is not an acceptable production backup strategy.

## Prepare a production host

Clone the repository, then check out the approved deployment commit or release selected by the deployment owner. W10A does not select a host or release. Once this documentation branch is reviewed and merged, `develop` can be used as the source branch if that is the approved deployment point:

```sh
git clone https://github.com/CSC392-CSC492-Building-AI-ML-systems/Lloom.git lloom
cd lloom
git checkout develop
git pull --ff-only origin develop
```

Point the domain's A/AAAA record to the host. Ensure external DNS resolves before starting Caddy. Copy the example and restrict permissions:

```sh
cp .env.production.example .env.production
chmod 600 .env.production
```

Edit `.env.production`. Set `SITE_ADDRESS` to the public DNS name, `ACME_EMAIL` to a monitored address, and `APP_ORIGIN` to `https://<your-domain>`. Do not include a trailing slash in `APP_ORIGIN`.

### Required production values

- `SITE_ADDRESS`: public DNS name served by Caddy.
- `ACME_EMAIL`: certificate account contact used by Caddy.
- `APP_ORIGIN`: public HTTPS origin, for example `https://lloom.example.org`.
- `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`: server-side OAuth web-client credentials.
- `GOOGLE_REDIRECT_URI`: exactly `https://<your-domain>/api/auth/google/callback`.
- `OAUTH_TRANSACTION_SECRET`: high-entropy secret used to sign short-lived OAuth transaction cookies.
- `MODEL_CREDENTIAL_ENCRYPTION_KEY`: stable 32-byte base64url key used to encrypt model credentials saved by users.
- `SESSION_COOKIE_SECURE=true`, `APP_ENV=production`, and `LLM_DEV_AUTH_BYPASS=false`.

The production example includes the required settings and all W9 limit defaults. Compose supplies defaults for the `LLOOM_*` values, so changing them is optional. Keep Caddy's request body limit (`LLOOM_MAX_REQUEST_BODY_BYTES`) aligned with the API value. Do not expose secrets through `NEXT_PUBLIC_*`, frontend variables, source control, image build arguments, or logs.

Generate the two independent secrets once using Python (installed on the deployment host):

```sh
python3 -c 'import secrets; print(secrets.token_urlsafe(48))'
python3 -c 'import secrets,base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("="))'
```

Put the first value in `OAUTH_TRANSACTION_SECRET` and the second in `MODEL_CREDENTIAL_ENCRYPTION_KEY`. Store a protected copy of the encryption key separately from the database backup. Do not regenerate it for an existing database: saved credentials cannot be decrypted with a replacement key. If the key is lost, credentials must be re-entered. Replacing the key alone is not key rotation.

### Google OAuth and HTTPS

In Google Cloud Console, create an OAuth client of type **Web application**. Add the authorized JavaScript origin:

```text
https://<your-domain>
```

Add this exact authorized redirect URI:

```text
https://<your-domain>/api/auth/google/callback
```

The callback is served by the Next.js same-origin route, which completes the server-side exchange with FastAPI. Register no localhost origin for production unless separately needed for local development. Store the client secret only in `.env.production` or a protected secret manager. Caddy obtains and renews HTTPS certificates automatically when DNS and ports are correct; its state is persisted in `caddy_data` and `caddy_config`.

## Start, inspect, and stop

The first start builds both production images and starts the `production` profile, which includes Caddy:

```sh
docker compose --env-file .env.production --profile production up --build -d
docker compose --env-file .env.production --profile production ps
```

Check API liveness and readiness through the service network:

```sh
docker compose --env-file .env.production --profile production exec -T api python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/health').read().decode()); print(urllib.request.urlopen('http://127.0.0.1:8000/ready').read().decode())"
```

`/health` reports process liveness. `/ready` also verifies that the configured SQLite database can be queried. Compose waits for API readiness before starting web and for web health before starting Caddy. API cold start was about 45 seconds in W9's Docker Desktop sample; allow for the configured 90-second API healthcheck start period. This is an observation, not a startup guarantee.

View logs and follow service startup:

```sh
docker compose --env-file .env.production --profile production logs --tail=200 api web caddy
docker compose --env-file .env.production --profile production logs -f api
```

Stop services while preserving volumes:

```sh
docker compose --env-file .env.production --profile production down
```

Do not use `down -v` on a deployment with data. To restart services, use `docker compose ... restart` with the same env file/profile. After changing environment values, recreate services with `up -d`; Compose does not apply changed environment to already-running containers without recreation.

## Updates

Before an update, take and verify a database backup and preserve the encryption key. Review release notes for schema changes. From the repository checkout:

```sh
git fetch origin
git checkout <approved-release-or-branch>
git pull --ff-only
docker compose --env-file .env.production --profile production up --build -d
docker compose --env-file .env.production --profile production ps
```

The API initializes SQLite and applies ordered migrations at startup using `PRAGMA user_version`; current schema version is 3. The migrations do not reset data. Existing projects created before ownership support remain unowned and inaccessible until explicitly adopted with the local administrative CLI. Do not attempt a schema reset or delete the volume to fix migration errors. Back up first and use the documented migration/adoption procedure. Future schema changes must be added as numbered migrations.

## Persistent data, backup, and restore

The database lives in the `lloom_data` Docker volume at `/data/lloom.db`. Use SQLite's online backup API; do not copy a live SQLite file directly from its volume. Backups contain personal data, uploaded text, serialized results, and encrypted provider credentials. Encrypt backup storage and restrict access. The encryption key is not included in a database backup and must be preserved separately. Deleted data may remain in backups, WAL files, snapshots, or freed SQLite pages.

### Linux backup

Run from the repository root with the production env file/profile:

```sh
backup_name="lloom-backup-$(date -u +%Y%m%dT%H%M%SZ).sqlite"
docker compose --env-file .env.production --profile production exec -T api python -c "import sqlite3; src=sqlite3.connect('/data/lloom.db'); dst=sqlite3.connect('/data/${backup_name}'); src.backup(dst); dst.close(); src.close()"
docker compose --env-file .env.production --profile production cp "api:/data/${backup_name}" "./${backup_name}"
```

Move the backup to encrypted, access-controlled storage and verify it before relying on it. Do not put backups in a public web directory.

### Windows CMD backup

From the repository root, the supplied helper uses the default Compose project. Ensure it targets the intended deployment, then run:

```cmd
call deploy\backup.cmd lloom-backup.sqlite
docker compose cp api:/data/lloom-backup.sqlite .\lloom-backup.sqlite
```

For a non-default Compose project, set `COMPOSE_PROJECT_NAME` consistently in the same CMD window before both commands. The helper script targets the running `api` service; do not run it against a different development stack by mistake.

### Restore

Restore only a verified backup, with the matching encryption key configured, and while the services are stopped. Preserve a copy of the current database first. Linux/macOS, from the repository root:

```sh
docker compose --env-file .env.production --profile production stop web api
docker compose --env-file .env.production --profile production cp ./lloom-backup.sqlite api:/data/restore.sqlite
docker compose --env-file .env.production --profile production run --rm --no-deps --entrypoint python api -c "import sqlite3; src=sqlite3.connect('/data/restore.sqlite'); dst=sqlite3.connect('/data/lloom.db'); src.backup(dst); dst.close(); src.close()"
docker compose --env-file .env.production --profile production start api web
```

The supplied `deploy/restore.cmd <backup-file>` performs the equivalent flow for the default Compose project. Verify `/ready`, sign in, inspect known projects/results, and confirm credential status. If encrypted credentials cannot be read, stop and check the exact encryption key; do not overwrite it with a newly generated value.

## W9 resource and rate limits

Defaults are listed in [`.env.production.example`](../.env.production.example) and passed into FastAPI by Compose. The main configurable boundaries are:

| Environment variable | Default | Meaning |
|---|---:|---|
| `LLOOM_MAX_UPLOAD_FILE_BYTES` | 8 MiB | Maximum individual upload file |
| `LLOOM_MAX_REQUEST_BODY_BYTES` | 20 MiB | Maximum request body; keep Caddy aligned |
| `LLOOM_MAX_UPLOAD_FILES` | 5 | Files per upload request |
| `LLOOM_MAX_DATASET_ROWS` / `LLOOM_MAX_DATASET_COLUMNS` | 10,000 / 50 | Parsed dataset shape |
| `LLOOM_MAX_DOCUMENT_CHARS` / `LLOOM_MAX_DATASET_TEXT_BYTES` | 8,000 / 32 MiB | Per-document and aggregate selected text |
| `LLOOM_MIN_TARGET_CONCEPTS` / `LLOOM_MAX_TARGET_CONCEPTS` | 1 / 20 | Draft target concepts |
| `LLOOM_MAX_SEED_PHRASE_CHARS` / `LLOOM_MAX_NAME_CHARS` | 500 / 120 | Text field bounds |
| `LLOOM_MAX_RATE_LIMIT_KEYS` | 10,000 | Tracked limiter keys per process |
| `LLOOM_MAX_CONCURRENT_UPLOADS` / `LLOOM_MAX_CONCURRENT_DRAFTS` | 1 / 1 | Concurrent bounded work per API process |

Default sliding-window rate rules are 5 user / 30 global draft requests per 60 seconds; 3 / 12 run starts per 600 seconds; 3 / 30 model tests per 600 seconds; and 5 / 30 upload requests per 60 seconds. Each rule has `*_RATE_WINDOW_SECONDS`, `*_USER_RATE_LIMIT`, and `*_GLOBAL_RATE_LIMIT` environment settings, as listed in the production example. Inspect Compose and `lloom_api/app/limits.py` before changing values. Global limits and in-memory rate state are per API process; they are not shared across instances. Keep Caddy's request limit synchronized with the API body limit.

Admission permits at most one globally Running and one Pending job, with at most one Pending/Running job per user. This and the queue depend on the single API process. Rate limits and workload boundaries reduce risk but do not impose provider spending quotas or guarantee availability under abuse.

## Troubleshooting

| Symptom | Checks |
|---|---|
| Caddy cannot obtain a certificate | Confirm public DNS points to this host, ports 80/443 are reachable, `SITE_ADDRESS` matches DNS, and `ACME_EMAIL` is valid. Inspect Caddy logs. |
| Web/API unhealthy during startup | Allow for API import/startup time; inspect `api` and `web` logs. Verify `.env.production` values and that Compose reports the expected services/volumes. |
| OAuth callback or state error | Ensure `APP_ORIGIN`, `GOOGLE_REDIRECT_URI`, Google authorized origin and callback match exactly, including HTTPS and host. Keep `OAUTH_TRANSACTION_SECRET` stable across restarts. |
| Login loops or insecure-cookie startup error | Production requires `APP_ENV=production`, `SESSION_COOKIE_SECURE=true`, HTTPS `APP_ORIGIN`, and `LLM_DEV_AUTH_BYPASS=false`. |
| Saved model credentials unavailable | Confirm the original `MODEL_CREDENTIAL_ENCRYPTION_KEY` is present and unchanged. Restore the matching key with the database. |
| Upload rejected | Check file, body, row, column, document-text and aggregate-text boundaries. Ensure Caddy and API body limits agree. |
| Analysis stops after restart | Startup marks interrupted work Failed; retry from the application. Jobs do not resume automatically. |
| Database not ready or migration fails | Inspect API logs and `/ready`; verify the volume is mounted and writable. Back up the DB before any repair; do not delete or reset it. |

## Production acceptance checklist

- DNS, firewall, HTTPS certificate issuance/renewal, and public origin verified.
- Google login and logout work with the registered production callback; local bypass is disabled.
- API has no host-published port; only Caddy publishes 80/443.
- Separate test accounts cannot access one another's projects, datasets, runs, results, or model settings.
- User-supplied model credentials are encrypted at rest and no operator key is inherited by hosted users.
- CSV/JSON upload, configuration review, results, details, and exports work on the deployed application using a controlled mock where feasible.
- If real-provider acceptance is required, obtain explicit approval for provider, workload, and spend before making the request; no provider call is required by W10A.
- Representative upload/rate/admission limits return expected rejection responses.
- Persistent volume survives service/container recreation.
- Backup is exported, protected, and restored into an isolated target; database and encryption key are paired.
- Readiness, logs, restart behavior, and operational ownership are understood; resource sizing is reviewed on the target host.

For application architecture, test procedures, and current limitations, see [architecture](../internal_docs/web-architecture.md), [testing](../internal_docs/testing.md), and [known limitations](../internal_docs/known-limitations.md).
