# LLooM API

FastAPI + SQLite backend. Projects, uploads, persistent drafts/estimates, execution,
cancellation/retry, results and exports are integrated with the frontend. Follow the
[root quick start](../README.md#get-started) for installation in the root `.venv` and
resources; [Ollama setup](LOCAL_MODELS.md) is a separate real demonstration mode.

## OpenAI demo

Use an account with access to the chosen chat model **and** `text-embedding-3-large`.
Tests and execution can incur charges. Registry membership does not guarantee current
availability/account access. UI choices are LLooM default, GPT-4o and GPT-4o mini. Default
uses mini for distill/score, GPT-4o for synthesis/review, and the embedding model above.

From the repository root, Windows CMD:

```cmd
call .venv\Scripts\activate.bat
set "PYTHONUTF8=1"
set "TIKTOKEN_CACHE_DIR=%CD%\.playwright-mcp\b4-token-cache"
set "LLM_BASE_URL="
set "OPENAI_API_KEY="
set "LLOOM_DB_PATH=%CD%\lloom_api\lloom-openai-demo.db"
set "APP_ENV=development"
set "APP_ORIGIN=http://localhost:3000"
set "SESSION_COOKIE_SECURE=false"
set "LLM_DEV_AUTH_BYPASS=true"
for /f %i in ('python -c "import secrets; print(secrets.token_urlsafe(48))"') do set "OAUTH_TRANSACTION_SECRET=%i"
for /f %i in ('python -c "import secrets,base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('='))"') do @echo MODEL_CREDENTIAL_ENCRYPTION_KEY=%i>>.env
python -m uvicorn app.main:app --app-dir lloom_api --env-file .env --host 127.0.0.1 --port 8000 --no-access-log
```

Generate and append the encryption key only once; `.env` is ignored and must be retained for
the lifetime of the named database. On later starts, omit the generation line and reuse `.env`.
Back up the key separately from the SQLite file.

macOS/Linux, from the same directory:

```bash
source .venv/bin/activate
export PYTHONUTF8=1 TIKTOKEN_CACHE_DIR="$PWD/.playwright-mcp/b4-token-cache"
unset LLM_BASE_URL OPENAI_API_KEY
export LLOOM_DB_PATH="$PWD/lloom_api/lloom-openai-demo.db"
export APP_ENV=development APP_ORIGIN=http://localhost:3000 SESSION_COOKIE_SECURE=false
export LLM_DEV_AUTH_BYPASS=true OAUTH_TRANSACTION_SECRET="$(python -c 'import secrets; print(secrets.token_urlsafe(48))')"
python -m uvicorn app.main:app --app-dir lloom_api --host 127.0.0.1 --port 8000 --no-access-log
```

This named, ignored database preserves projects across restarts. Choose another filename
for a fresh demo; never delete a database to switch providers. Start the
[frontend](../lloom_web/README.md#local-development-without-docker), open `/settings/models`, enter/save your own API key,
then Test Connection and follow the workflow described in the LLooM Web README.
The key field stays empty on retrieval; credential status is metadata only.
For the web application, model settings and API keys are user-specific. Keys are encrypted at
rest with AES-256-GCM and are never returned to the browser. Google users must configure their
own key. A developer environment fallback is available only to the explicit local development
account when `APP_ENV=development` and `LLM_DEV_AUTH_BYPASS=true`; hosted users never inherit
operator environment credentials. Existing notebook/library environment configuration remains
unchanged.

## Configuration and provider switching

Web precedence: **this user's saved settings -> explicitly enabled local developer `LLM_*` or
`OPENAI_API_KEY` fallback**. Google-authenticated users without saved credentials receive a
configuration error; provider/operator credentials are not used as fallback.

## Authentication and ownership (W2/W3)

FastAPI owns Google OIDC login and opaque, SQLite-backed seven-day sessions. For non-Docker
development, install the API project alongside the library:

```cmd
python -m pip install -e text_lloom -e "lloom_api[dev]"
```

Google credentials and the independent OAuth transaction signing secret stay server-side.
The optional local development sign-in is off unless explicitly enabled and cannot start in
production. W3 scopes projects to their owner and encrypts each user's model credentials. Legacy
projects remain unowned until explicitly adopted. W9 production safeguards are implemented;
public launch still depends on host configuration and W10B live acceptance. See the
[deployment guide](../deploy/README.md) for local and production OAuth configuration.

The browser session and CSRF cookies are HttpOnly; Next.js forwards only those auth cookies to
FastAPI. Every unsafe authenticated request also requires an exact `Origin` match and a
session-bound CSRF value whose hash is stored with the session. `/auth/me` and all resource
responses are marked `Cache-Control: no-store, private`. Google access and refresh tokens are
not stored.

- Saved web settings are OpenAI-only and scoped to the signed-in user. Blank-key saves preserve
  only that user's saved UI key, and never copy developer environment credentials into SQLite.
- Configure `MODEL_CREDENTIAL_ENCRYPTION_KEY` as a stable random 32-byte base64url value before
  saving credentials. Keep it outside SQLite, the web frontend, Docker images, and source
  control. Losing or replacing it prevents decryption; backup and rotation procedures are in
  [deployment setup](../deploy/README.md).
- Projects created before ownership migration are deliberately unowned. See deployment setup
  for the explicit local-only adoption CLI and backup requirement.
- Developer providers appear read-only as `other`, with sanitized `baseUrl`. **Configure
  OpenAI instead** does not persist until Save; saving overrides environment configuration
  for that database. Return to effective configuration discards unsaved edits.
- Draft estimates use the owner's current settings. A running execution holds an in-memory
  snapshot; changing settings does not alter that job. A retry uses the owner's then-current
  settings. Restart only for developer environment configuration changes.
- `LLOOM_DB_PATH` defaults to `lloom_api/lloom.db`; relative overrides resolve from the working
  directory. Prefer absolute paths. There is no reset-to-default model-settings endpoint;
  explicit run deletion, including draft deletion, is supported subject to lifecycle checks.
  Keep separate Ollama/OpenAI database paths and restart against the desired one; existing
  projects and credentials stay in their original database.
- `.env` is not autoloaded. The root [.env.example](../.env.example) documents developer
  variables. `--env-file .env` from the root explicitly loads an ignored file; inherited
  variables take precedence. Never load real credentials into automated tests.

## API documentation

Use [health](http://127.0.0.1:8000/health), [Swagger](http://127.0.0.1:8000/docs), or
[OpenAPI JSON](http://127.0.0.1:8000/openapi.json). Swagger reflects the running implementation.
[Architecture/contracts](../internal_docs/web-architecture.md) explain payloads, statuses,
costs, errors and the Next.js boundary.

`GET /settings/models` returns provider/model/hasKey/credentialSource, never the key. `credentialSource` distinguishes saved settings from local developer environment settings. `DELETE /settings/models` idempotently removes only the current user's saved credential; it preserves local developer fallback and hosted users remain unconfigured. Removing the key from LLooM does not revoke it with the provider. `DELETE /auth/account` removes all owned application records and sessions transactionally, clears the auth cookies, and returns 409 while any owned run or job is Pending or Running. A later Google sign-in with the same subject may create a fresh empty account. Deletion does not erase historical backups or guarantee forensic erasure from SQLite pages/WAL files; see [Account Settings](../internal_docs/account-settings.md).

A **bodyless**
`POST /settings/models/test` checks the effective configuration; a supplied body tests unsaved
OpenAI settings without persisting. The probe uses at most five chat output tokens, ten
seconds, no retries and no embedding request. It is not a full pipeline/embedding health check.
Provider failures return `ok:false` with safe text; missing configuration is 400.

Project metadata is managed by authenticated, CSRF-protected endpoints:

- `PATCH /projects/{project_id}` accepts `{ "name": "…", "description": "…" }`, trims both
  values, rejects a blank name with 422, and returns the updated project summary. It does not
  alter analysis records.
- `DELETE /projects/{project_id}` returns 204 after deleting the project's jobs, runs,
  datasets, and project row in one `BEGIN IMMEDIATE` transaction. It returns 404 for missing or
  inaccessible projects and 409 while any associated run or job is Pending or Running.
- Deletion leaves users, sessions, and model settings intact. Dataset file bytes and serialized
  result sessions are held in SQLite rows. This removes them from the live database logically;
  it does not securely overwrite freed SQLite pages or erase existing database backups.

## Testing, security and limitations

[Offline testing](../internal_docs/testing.md) is the canonical guide for isolated databases,
fake providers, network blocking, resource preparation, regression and browser commands.
Do not run automated execution tests against a demo or development database.

Issue #52 centralizes fixed failure messages and context-local SDK/transport log protection.
Errors are sanitized before persistence and again during serialization, including legacy
errors. Successful result content is preserved. [Security details](../internal_docs/web-architecture.md#security-boundary)
cover categories, client ownership and custom logging limitations.

Model credentials are encrypted at rest with the configured encryption key. Authentication,
project ownership, account deletion, upload/resource bounds, and per-user/process-global rate
limits are implemented. Public deployment still requires a configured host, HTTPS, Google OAuth,
persistent storage, protected backups, and live acceptance; these limits do not provide spending
quotas or guarantee prevention of all abuse.
Historical database backups, WAL files, freed SQLite pages, and log archives are not scrubbed.
Cancellation is cooperative; calls in flight when an attempt fails or is cancelled may incur
unrecorded charges. Read [known limitations](../internal_docs/known-limitations.md), including
incomplete scoring and result/export edge cases, before demonstrating the application.
