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
python -m uvicorn app.main:app --app-dir lloom_api --host 127.0.0.1 --port 8000
```

macOS/Linux, from the same directory:

```bash
source .venv/bin/activate
export PYTHONUTF8=1 TIKTOKEN_CACHE_DIR="$PWD/.playwright-mcp/b4-token-cache"
unset LLM_BASE_URL OPENAI_API_KEY
export LLOOM_DB_PATH="$PWD/lloom_api/lloom-openai-demo.db"
python -m uvicorn app.main:app --app-dir lloom_api --host 127.0.0.1 --port 8000
```

This named, ignored database preserves projects across restarts. Choose another filename
for a fresh demo; never delete a database to switch providers. Start the
[frontend](../lloom_web/README.md#setup), open `/settings/models`, enter/save your own API key,
then Test Connection and follow the [UI walkthrough](../README.md#real-ui-walkthrough).
The key field stays empty on retrieval; **Credential configured** is metadata only.
Alternatively supply `OPENAI_API_KEY` through a private process environment or ignored file;
do not run the clearing commands above if deliberately using that alternative.

## Configuration and provider switching

Precedence: **saved UI settings -> developer `LLM_*` -> `OPENAI_API_KEY` default mix**.
An invalid existing configuration fails instead of silently falling through.

- Saved settings are OpenAI-only and global to that SQLite database. Blank-key saves preserve
  an existing stored UI key, but cannot copy environment credentials into SQLite.
- Developer providers appear read-only as `other`, with sanitized `baseUrl`. **Configure
  OpenAI instead** does not persist until Save; saving overrides environment configuration
  for that database. Return to effective configuration discards unsaved edits.
- Saved settings affect subsequent operations; restart for environment changes. Estimates,
  execution and retries can therefore use different effective model configurations.
- `LLOOM_DB_PATH` defaults to `lloom_api/lloom.db`; relative overrides resolve from the working
  directory. Prefer absolute paths. There is no settings-reset or draft-delete endpoint.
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

`GET /settings/models` returns provider/model/hasKey, never the key. A **bodyless**
`POST /settings/models/test` checks the effective configuration; a supplied body tests unsaved
OpenAI settings without persisting. The probe uses at most five chat output tokens, ten
seconds, no retries and no embedding request. It is not a full pipeline/embedding health check.
Provider failures return `ok:false` with safe text; missing configuration is 400.

## Testing, security and limitations

[Offline testing](../internal_docs/testing.md) is the canonical guide for isolated databases,
fake providers, network blocking, resource preparation, regression and browser commands.
Do not run automated execution tests against a demo or development database.

Issue #52 centralizes fixed failure messages and context-local SDK/transport log protection.
Errors are sanitized before persistence and again during serialization, including legacy
errors. Successful result content is preserved. [Security details](../internal_docs/web-architecture.md#security-boundary)
cover categories, client ownership and custom logging limitations.

Credentials are stored in plaintext SQLite for this prototype. There is no authentication,
per-user isolation, public-service abuse protection or old-schema migration. Historical
records/log archives are not scrubbed. Cancellation is cooperative; failed attempts may incur
unrecorded charges. Read [known limitations](../internal_docs/known-limitations.md), including
incomplete scoring and result/export edge cases, before demonstrating the application.
